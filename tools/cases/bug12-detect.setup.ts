// Bug 12 detector (vitest setup file): logs every answer to a declaration-time target prompt after which
// its conflict is still `declared`, i.e. another seat declares before reveal. Those answers must move to
// initiation. Works for case steps, fixture setups and legacy .test.ts code alike. Output: one JSON line
// per hit to B12_DETECT_OUT, or <B12_RECORD_OUT>/detected.jsonl during the recorder run.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect } from "vitest";
import { Engine } from "@b5/engine-kernel";
import type { CommandResult, MatchCommand } from "@b5/rules-api";

const out = process.env.B12_DETECT_OUT ?? (process.env.B12_RECORD_OUT ? join(process.env.B12_RECORD_OUT, "detected.jsonl") : undefined);
const FLOWS = new Set(["faction-conflict-target", "fleet-conflict-target", "location-conflict-target", "character-conflict-target", "agenda-conflict-target", "discard-character-conflict-target", "any-in-play-conflict-target", "faction-pair-conflict-target", "multilateral-targets", "war-target", "race-conflict-target", "printed-conflict-target", "time-jump-target", "bluff-target", "arms-race-target"]);
type State = { phase: string; pending?: { chooserSeat: string; resume?: { flow?: string } } | null; conflicts: Array<{ id: string; status: string }> };

if (out) {
  mkdirSync(dirname(out), { recursive: true });
  const original = Engine.prototype.apply;
  Engine.prototype.apply = function (this: Engine, actor: string, command: MatchCommand): CommandResult {
    const state = this.state as unknown as State;
    const flow = state.pending?.resume?.flow;
    const watch = command.kind === "submitChoice" && state.phase === "conflict" && flow !== undefined && FLOWS.has(flow);
    const before = watch ? new Set(state.conflicts.map(c => c.id)) : undefined;
    const result = original.call(this, actor, command);
    if (before && result.ok) {
      const made = (this.state as unknown as State).conflicts.filter(c => !before.has(c.id));
      if (made.some(c => c.status === "declared")) {
        const test = expect.getState();
        appendFileSync(out, JSON.stringify({ file: test.testPath, test: test.currentTestName, flow, actor, stack: new Error().stack?.split("\n").slice(2, 8).map(l => l.trim()) }) + "\n");
      }
    }
    return result;
  };
}
