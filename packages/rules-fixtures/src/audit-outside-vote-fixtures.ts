import { expect } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { auditChoice, auditMenu, restartAudit } from "./audit-protection-fixtures";

export function outsideVoteSetup(definition: CardDefinition, peer?: CardDefinition) {
  const engine = startAction();
  const source = injectCard(engine, HUMAN, definition, "hand");
  const outside = injectCard(engine, HUMAN, peer ?? catalogMap().get("fixture.event.gain-one")!, "outside");
  injectCard(engine, HUMAN, catalogMap().get("fixture.event.lose-two")!, "outside");
  return { engine, sourceId: source.id, outsideId: outside.id };
}

/** Secrets of Success: strict majority of players; tied votes fail, R1 Player Votes. */
export function runOutsideVote(s: ReturnType<typeof outsideVoteSetup>, votes = ["yes", "yes"], restart = false) {
  auditMenu(s.engine);
  const paid = factionOf(s.engine, HUMAN).appliedInfluence;
  expect(s.engine.state.pending!.options.some(o => o.id === `play:${s.sourceId}`)).toBe(true);
  must(auditChoice(s.engine, `play:${s.sourceId}`));
  if (restart) s.engine = restartAudit(s.engine);
  expect(s.engine.state.pending!.options.some(o => o.id === s.outsideId)).toBe(true);
  must(auditChoice(s.engine, s.outsideId));
  for (const vote of votes) {
    expect(s.engine.state.pending?.kind).toBe("vote");
    if (restart) s.engine = restartAudit(s.engine);
    must(auditChoice(s.engine, vote));
  }
  const passed = votes.filter(v => v === "yes").length > votes.filter(v => v === "no").length;
  expect(s.engine.state.instances[s.outsideId].zone).toBe(passed ? "hand" : "outside");
  if (passed) {
    expect(s.engine.state.instances[s.outsideId].faceDown).toBe(true);
    expect(s.engine.project(NARN).cards.some(c => c.viewRef === s.outsideId)).toBe(false);
  }
  expect(s.engine.state.instances[s.sourceId].zone).toBe("discard");
  expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(paid);
  expect(s.engine.state.playerVoteEffect).toBeNull();
  expect(s.engine.state.eventPlays.find(p => p.sourceInstanceId === s.sourceId)?.irreversibleReason).toBeTruthy();
  return s;
}

export function probeOutsideVote(definition: CardDefinition, peer?: CardDefinition) {
  return runOutsideVote(outsideVoteSetup(definition, peer), ["yes", "yes"], true);
}
