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
type State = { phase: string; pending?: { chooserSeat: string; resume?: { flow?: string } } | null; conflicts: Array<{ id: string; status: string } & Record<string, unknown>> };
const TARGET_KEYS = ["targetFactionSeat", "targetLocationId", "targetCardId", "targetRace", "targetConflictId", "multilateralTargets", "pairTargets", "civicTargets", "warTargetsRace", "worldTargetRaces"];
const targetOf = (c: Record<string, unknown>) => JSON.stringify(Object.fromEntries(TARGET_KEYS.filter(k => c[k] !== undefined && c[k] !== null).map(k => [k, c[k]])));

if (out) {
  mkdirSync(dirname(out), { recursive: true });
  const original = Engine.prototype.apply;
  Engine.prototype.apply = function (this: Engine, actor: string, command: MatchCommand): CommandResult {
    const state = this.state as unknown as State;
    const flow = state.pending?.resume?.flow;
    // Any choice in the Conflict Round, whatever its flow: a hit is a choice after which a still-declared
    // conflict carries a target it did not carry before. `listed` says whether the fixed flow list knew it.
    const watch = command.kind === "submitChoice" && state.phase === "conflict";
    const before = watch ? new Map(state.conflicts.map(c => [c.id, targetOf(c)])) : undefined;
    const result = original.call(this, actor, command);
    if (before && result.ok) {
      const named = (this.state as unknown as State).conflicts.filter(c => c.status === "declared" && targetOf(c) !== "{}" && before.get(c.id) !== targetOf(c));
      if (named.length) {
        const test = expect.getState();
        appendFileSync(out, JSON.stringify({ file: test.testPath, test: test.currentTestName, flow, listed: flow !== undefined && FLOWS.has(flow), actor, stack: new Error().stack?.split("\n").slice(2, 8).map(l => l.trim()) }) + "\n");
      }
    }
    return result;
  };
}
