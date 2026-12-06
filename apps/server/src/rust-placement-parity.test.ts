import { catalogMap } from "@b5/card-catalog";
import type { VisualPlacementRequest } from "@b5/rules-api";
import { describe, expect, it } from "vitest";
import { loadRustPlacement } from "./rust-match-authority";
import { visualPlacement } from "./visual-placement";

const addon = process.env.B5_RUST_KERNEL_ADDON;

// Every printing in hand against one shared table, on both engines. A Rust refusal for an untranslated
// engine path is coverage, counted apart from divergences.
describe.skipIf(!addon)("Rust placement preview parity", () => {
  it("answers as TypeScript does for every catalog printing", () => {
    const native = loadRustPlacement(addon!);
    const diverged: string[] = [];
    const unsupported = new Map<string, number>();
    let matched = 0;
    for (const definitionId of catalogMap().keys()) {
      const request: VisualPlacementRequest = { sourceId: "source", cards: [
        { id: "source", definitionId, seat: "player", zone: "hand" },
        { id: "own", definitionId: "fixture.human.diplomat", seat: "player", zone: "table", ambassador: true },
        { id: "own2", definitionId: "fixture.human.diplomat", seat: "player", zone: "table" },
        { id: "fleet", definitionId: "fixture.human.cruiser", seat: "player", zone: "table" },
        { id: "enemy", definitionId: "fixture.narn.diplomat", seat: "opponent", zone: "table", ambassador: true },
        { id: "enemy-fleet", definitionId: "fixture.narn.cruiser", seat: "opponent", zone: "table" },
      ] };
      const expected = visualPlacement(request);
      try {
        const actual = visualPlacement(request, native);
        if (JSON.stringify(actual) === JSON.stringify(expected)) matched += 1;
        else diverged.push(`${definitionId}: ${JSON.stringify(expected)} != ${JSON.stringify(actual)}`);
      } catch (error) {
        const message = (error as Error).message;
        if (!message.startsWith("not translated yet")) diverged.push(`${definitionId}: ${message}`);
        unsupported.set(message, (unsupported.get(message) ?? 0) + 1);
      }
    }
    console.log({ matched, unsupported: Object.fromEntries(unsupported) });
    expect(diverged.slice(0, 20)).toEqual([]);
    expect(diverged).toHaveLength(0);
  }, 600_000);
});
