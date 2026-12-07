import { expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, startAction, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor } from "./passive-wave-fixtures";

function setup() {
  const engine = startAction();
  for (const faction of engine.state.factions) engine.state.preferences[faction.seatId] = { autoDeclineOptional: false };
  const host = injectCard(engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
  const source = injectCard(engine, HUMAN, catalogMap().get("owner:247")!, "hand");
  const conflict = conflictFor(engine, host.id, "military");
  conflict.commitments[0]!.role = "support";
  conflict.commitments[0]!.entryGeneration = host.entryGeneration;
  conflict.won = true; conflict.status = "resolved"; conflict.support = 10; conflict.opposition = 0;
  engine.state.phase = "resolution"; engine.state.substep = "aftermath";
  engine.state.resolvingConflictId = conflict.id; engine.state.resolutionQueue = [conflict.id];
  engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
  engine.state.aftermathMarks = []; engine.state.pending = null;
  return { engine, host, source, conflict };
}

it("Combat Experience improves a current participant after a won Military conflict", () => {
  const s = setup(); s.engine["promptAftermath"]();
  const leadership = () => currentAbility(s.engine.state, s.engine.state.instances[s.host.id]!, s.engine["def"](s.host), "leadership", catalogMap());
  const before = leadership();
  expect(s.engine.project(HUMAN).legalActions.some(action => action.id === `aftermath:${s.source.id}`)).toBe(true);
  must(play(s.engine, HUMAN, `aftermath:${s.source.id}`));
  expect(leadership()).toBe(before + 1);
  expect(s.engine.state.aftermathPlays.find(play => play.definitionId === s.source.definitionId)?.targets).toEqual([s.host.id]);
});

it.each(["discard", "hand", "removed", "new-entry"])("does not offer Combat Experience to a participant now in %s", zone => {
  const s = setup();
  if (zone === "new-entry") s.host.entryGeneration++;
  else s.engine["moveZone"](s.host, zone as "discard" | "hand" | "removed");
  expect(s.engine["aftermathTargets"](HUMAN, s.conflict, "any-participant", undefined, s.engine["behavior"](s.source)!.aftermath)).not.toContain(s.host.id);
  expect(s.engine["aftermathLegal"](HUMAN, s.source, s.conflict)).toBe(false);
});

it("rejects a formerly offered aftermath after its participant is discarded without consuming it", () => {
  const s = setup(); s.engine["promptAftermath"]();
  s.engine["moveZone"](s.host, "discard");
  const before = s.engine.snapshot();
  expect(play(s.engine, HUMAN, `aftermath:${s.source.id}`).ok).toBe(false);
  expect(s.engine.state.version).toBe(before.version);
  expect(s.engine.state.instances).toEqual(before.instances);
  expect(s.engine.state.pending).toEqual(before.pending);
  expect(s.engine.state.aftermathPlays).toEqual(before.aftermathPlays);
  expect(s.engine.state.operations).toEqual(before.operations);
});

it("does not offer a Military Participant aftermath after an Intrigue conflict", () => {
  const s = setup(); s.conflict.type = "intrigue";
  expect(s.engine["aftermathLegal"](HUMAN, s.source, s.conflict)).toBe(false);
});
