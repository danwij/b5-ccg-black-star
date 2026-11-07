import { expect } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";

export function utilitySetup(definition: CardDefinition, counterpart?: CardDefinition) {
  const engine = startAction();
  const event = getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.event!;
  const subject = injectCard(engine, HUMAN, definition, "hand");
  const seat = factionOf(engine, HUMAN);
  seat.influenceRating = 30; seat.appliedInfluence = 0;
  const firstSource = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
  const secondSource = injectCard(engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
  if (event.purgeMarkCost) {
    firstSource.marks[event.purgeMarkCost] = 1;
    secondSource.marks[event.purgeMarkCost] = 1;
  }
  const retrieval = event.ops.some((op) => op.op === "retrieveDiscardToHand");
  const targetDef = counterpart ?? catalogMap().get(event.target === "discard-event" ? "fixture.event.gain-one" : "fixture.narn.diplomat")!;
  const target = injectCard(engine, retrieval ? HUMAN : NARN, targetDef, retrieval ? "discard" : "support");
  const purge = event.ops.find((op) => op.op === "purgeMark");
  if (purge?.op === "purgeMark") target.marks[purge.mark] = 2;
  engine.state.shadowInfluence = 2; engine.state.vorlonInfluence = 3; engine.state.babylon5Influence = 4;
  engine.state.pending = { decisionId: "utility-action", chooserSeat: HUMAN, kind: "action", optional: false,
    visibility: "public", prompt: "Play", publicPrompt: "Play", options: [{ id: `play:${subject.id}`, label: definition.name }],
    min: 1, max: 1, resume: { flow: "action" } };
  return { engine, event, subject, target, firstSource, secondSource };
}

export function finishUtility(setup: ReturnType<typeof utilitySetup>, reveal = false) {
  const { engine, subject, target, secondSource } = setup;
  must(play(engine, HUMAN, `play:${subject.id}`));
  for (let i = 0; i < 20 && engine.state.pending; i++) {
    const pending = engine.state.pending;
    if (pending.resume.flow === "action") break;
    const id = pending.kind === "event-mark-cost" ? secondSource.id
      : pending.kind === "response" ? (reveal ? pending.options.find((entry) => entry.id.startsWith("reveal:"))?.id : undefined) ?? "decline"
      : target.id;
    must(play(engine, pending.chooserSeat, id));
  }
}

export function probeUtilityEvent(definition: CardDefinition, counterpart?: CardDefinition) {
  const setup = utilitySetup(definition, counterpart);
  const blocked = counterpart ? getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.character?.blockPurgeMarksWhileInPlay ?? [] : [];
  if ((setup.event.purgeMarkCost && blocked.includes(setup.event.purgeMarkCost)) || setup.event.ops.some(op => op.op === "purgeMark" && blocked.includes(op.mark))) {
    let result = play(setup.engine, HUMAN, `play:${setup.subject.id}`);
    for (let guard = 0; result.ok && guard < 10 && setup.engine.state.pending && setup.engine.state.pending.resume.flow !== "action"; guard++) {
      const pending = setup.engine.state.pending;
      result = play(setup.engine, pending.chooserSeat, pending.kind === "event-mark-cost" ? setup.secondSource.id : setup.target.id);
    }
    expect(result.ok).toBe(false);
    expect(setup.engine.state.instances[setup.subject.id].zone).toBe("hand");
    expect(factionOf(setup.engine, HUMAN).appliedInfluence).toBe(0);
    return;
  }
  finishUtility(setup);
  const { engine, event, subject, target, firstSource, secondSource } = setup;
  expect(subject.zone).toBe("discard");
  expect(factionOf(engine, HUMAN).appliedInfluence).toBe(event.influenceCost);
  if (event.purgeMarkCost) {
    expect(firstSource.marks[event.purgeMarkCost]).toBe(1);
    expect(secondSource.marks[event.purgeMarkCost]).toBe(0);
  }
  if (event.ops.some((op) => op.op === "retrieveDiscardToHand")) {
    expect(target.zone).toBe("hand");
    expect(target.faceDown).toBe(true);
    expect(engine.state.pendingDiscardRetrieval).toBeUndefined();
    expect(engine.project(NARN).cards.some((card) => card.viewRef === target.id)).toBe(false);
    expect(engine.state.events.some((entry) => entry.summary.includes(`reveals ${targetDefName(target.definitionId)}`))).toBe(true);
  }
  const purge = event.ops.find((op) => op.op === "purgeMark");
  if (purge?.op === "purgeMark") expect(target.marks[purge.mark]).toBe(1);
  if (definition.name === "Light Shines") expect(engine.state.vorlonInfluence).toBe(4);
  if (definition.name === "Shadows Fall") expect(engine.state.shadowInfluence).toBe(3);
  if (definition.name === "The Greater Good") {
    expect([engine.state.babylon5Influence, engine.state.shadowInfluence, engine.state.vorlonInfluence]).toEqual([5, 1, 2]);
  }
}
function targetDefName(id: string) { return catalogMap().get(id)!.name; }
