import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import { catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import type { Engine, MatchState } from "@b5/engine-kernel";
import type { CommandResult, MatchCommand } from "@b5/rules-api";

export type MatchAuthority = (engine: Engine, actor: string, command: MatchCommand) => CommandResult;

type Admission = { status: "needs-gameplay" } | { status: "recorded"; result: CommandResult };
type NativeReply<T> = { ok: true; value: T } | { ok: false; error: string };

export function loadRustMatchAuthority(path: string): MatchAuthority {
  if (!isAbsolute(path)) throw new Error("B5_RUST_KERNEL_ADDON must be an absolute path to the compiled .node file.");
  const { abi, residentRequest } = createRequire(import.meta.url)(path);
  if (abi !== 2 || typeof residentRequest !== "function") {
    throw new Error("Rust match authority requires the resident addon API. Rebuild with npm run build:kernel:rust.");
  }
  const catalog = catalogMap();
  const request = <T>(value: Record<string, unknown>): T => {
    const result = JSON.parse(residentRequest(JSON.stringify(value))) as NativeReply<T>;
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };

  return (engine, actor, command) => {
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
}
