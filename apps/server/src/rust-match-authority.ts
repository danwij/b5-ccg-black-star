import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import { catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { Engine, type MatchState } from "@b5/engine-kernel";
import type { CardDefinition, CardPlacementPreview, CommandResult, MatchCommand, PublicStateReconstruction } from "@b5/rules-api";
import type { NativePlacement } from "./visual-placement";

export type MatchAuthority = ((engine: Engine, actor: string, command: MatchCommand) => CommandResult) & {
  /** The planning packet a computer seat reads. */
  capture?: (state: MatchState, recipient: string) => PublicStateReconstruction;
};

type Admission = { status: "needs-gameplay" } | { status: "recorded"; result: CommandResult };
type NativeReply<T> = { ok: true; value: T } | { ok: false; error: string };

function loadResidentRequest(path: string) {
  if (!isAbsolute(path)) throw new Error("B5_RUST_KERNEL_ADDON must be an absolute path to the compiled .node file.");
  const { abi, residentRequest } = createRequire(import.meta.url)(path);
  if (abi !== 2 || typeof residentRequest !== "function") {
    throw new Error("Rust match authority requires the resident addon API. Rebuild with npm run build:kernel:rust.");
  }
  return <T>(value: Record<string, unknown>): T => {
    const result = JSON.parse(residentRequest(JSON.stringify(value))) as NativeReply<T>;
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };
}

/** Session-less addon operations over the full catalog, registered once. */
function loadStateless(path: string, definitions: ReadonlyMap<string, CardDefinition>) {
  const request = loadResidentRequest(path);
  let catalog: number | undefined;
  return <T>(op: string, snapshot: MatchState, value: Record<string, unknown>): T => {
    // The addon keeps a catalog per key; the content hash keeps unlike catalogs apart.
    catalog ??= request<number>({ op: "register-catalog", eventCatalog: Object.fromEntries(definitions),
      key: createHash("sha256").update(JSON.stringify([...definitions])).digest("hex") });
    return request<T>({ op, catalog, snapshot, ...value });
  };
}

export function loadRustPlacement(path: string): NativePlacement {
  const run = loadStateless(path, catalogMap());
  return (state, input) => run<CardPlacementPreview>("preview-placement", state, { input });
}

export function loadRustReconstruction(path: string, definitions: ReadonlyMap<string, CardDefinition> = catalogMap()) {
  const run = loadStateless(path, definitions);
  return {
    capture: (state: MatchState, recipient: string) =>
      run<PublicStateReconstruction>("capture-public-state", state, { recipient }),
    reconstruct: (packet: PublicStateReconstruction, expected: PublicStateReconstruction["binding"]) => {
      // Match setup stays in TypeScript: the packet's factions seed a fresh state.
      const fresh = new Engine("public-state-analysis", packet.manifest, packet.factions.map(f => ({
        seatId: f.seatId as string, factionId: f.factionId as string, race: f.race as string,
        displayName: f.displayName as string, designations: [...f.designations as string[]],
      })), 1, { catalog: new Map(definitions) }).state;
      return run<MatchState>("reconstruct-public-state", fresh, { packet, expected });
    },
  };
}

export function loadRustMatchAuthority(path: string): MatchAuthority {
  const request = loadResidentRequest(path);
  const catalog = catalogMap();

  const authority: MatchAuthority = (engine, actor, command) => {
    const state = engine.state;
    const reject = (code: string, message: string): CommandResult => ({
      ok: false, commandId: command.commandId, version: state.version, error: { code, message }, events: [],
    });
    if (command.matchId !== state.matchId) return reject("match", "Match mismatch.");
    if (!command.commandId.includes("-") || /[^a-z0-9-]/i.test(command.commandId)) {
      return reject("illegal", "Invalid command ID.");
    }

    const ids = new Set(Object.values(state.instances).map(card => card.definitionId));
    if (command.kind === "submitDeck") {
      const deck = command.args.deck as { cards?: unknown } | undefined;
      if (Array.isArray(deck?.cards)) {
        for (const card of deck.cards) {
          if (typeof card?.definitionId === "string") ids.add(card.definitionId);
        }
      }
    }
    const completeCatalog = state.sinclairAssumedReplaced === true || [...ids].some(id => {
      const reference = catalog.get(id)?.behaviorRefsByRuleset[state.manifest.rulesetId];
      const behavior = getBehavior(reference);
      return behavior?.character?.assumesSinclairReplacement === true
        || behavior?.aftermath?.resolutionChange === "better-place";
    });
    const catalogIds = completeCatalog ? [...catalog.keys()] : [...ids].filter(id => catalog.has(id));
    const deckCatalogOrder = catalogIds.sort((a, b) => a.localeCompare(b));
    const eventCatalog = completeCatalog ? Object.fromEntries(catalog)
      : Object.fromEntries(deckCatalogOrder.map(id => [id, catalog.get(id)]));
    const handle = request<number>({ op: "open", snapshot: state, eventCatalog, deckCatalogOrder, completeCatalog });
    let result: Admission;
    let next: MatchState | undefined;
    try {
      result = request<Admission>({ op: "apply", handle, actor, command });
      if (result.status === "recorded" && !Object.hasOwn(state.receipts, command.commandId)) {
        next = request<MatchState>({ op: "snapshot", handle });
      }
    } finally {
      request<null>({ op: "close", handle });
    }
    if (result.status === "needs-gameplay") {
      return reject("unsupported", "This command is outside the Rust match engine's current coverage.");
    }
    if (next) engine.restore(next);
    return result.result;
  };
  authority.capture = loadRustReconstruction(path).capture;
  return authority;
}
