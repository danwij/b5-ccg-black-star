import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import { isAbsolute } from "node:path";
import { catalogMap } from "@b5/card-catalog";
import { Engine, type MatchState } from "@b5/engine-kernel";
import type { CardDefinition, CardPlacementPreview, CommandResult, MatchCommand, PublicStateReconstruction } from "@b5/rules-api";
import type { NativePlacement } from "./visual-placement";

export type MatchAuthority = ((engine: Engine, actor: string, command: MatchCommand) => CommandResult) & {
  /** The planning packet a computer seat reads. */
  capture?: (state: MatchState, recipient: string) => PublicStateReconstruction;
};

type Applied = { result: CommandResult; state: MatchState; offers: unknown };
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
  // The translated engine, one command per call: the state goes in and comes back.
  const run = loadStateless(path, catalogMap());
  // The engine's performer records live beside a state object and end when it is replaced.
  const offers = new WeakMap<MatchState, unknown>();

  const authority: MatchAuthority = (engine, actor, command) => {
    const state = engine.state;
    const reject = (code: string, message: string): CommandResult => ({
      ok: false, commandId: command.commandId, version: state.version, error: { code, message }, events: [],
    });
    if (command.matchId !== state.matchId) return reject("match", "Match mismatch.");
    if (!command.commandId.includes("-") || /[^a-z0-9-]/i.test(command.commandId)) {
      return reject("illegal", "Invalid command ID.");
    }
    const outcome = run<NativeReply<Applied> & { unsupported?: boolean }>("structural-apply", state,
      { actor, command, offers: offers.get(state) });
    if (!outcome.ok) {
      if (!outcome.unsupported) throw new Error(outcome.error);
      return reject("unsupported", `This command is outside the Rust match engine's current coverage (${outcome.error}).`);
    }
    const applied = outcome.value;
    // The typed model writes keys in its own order; recording recovery compares the manifest as text.
    if (isDeepStrictEqual(applied.state.manifest, state.manifest)) applied.state.manifest = state.manifest;
    engine.restore(applied.state);
    offers.set(engine.state, applied.offers);
    return applied.result;
  };
  authority.capture = loadRustReconstruction(path).capture;
  return authority;
}
