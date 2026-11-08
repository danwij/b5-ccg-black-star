import { describe, expect, it } from "vitest";
import { Engine } from "@b5/engine-kernel";
import { turnActionPrompt } from "./turn-action-prompt";
import { markSetup, begin, play, HUMAN, NARN, must, injectCard, chooseAction } from "../../../packages/rules-fixtures/src/mark-offer-fixtures";
import { powerSetup } from "../../../packages/rules-fixtures/src/power-basis-card-fixtures";
import { drawSetup, beginDraw, rotateForCycle } from "../../../packages/rules-fixtures/src/draw-services-five-fixtures";
import { fatherSetup } from "../../../packages/rules-fixtures/src/requested-five-fixtures";

function expectSource(engine: Engine, sourceId: string) {
  const pending = engine.state.pending!;
  expect(pending, "a real question remains pending").toBeDefined();
  const observation = engine.project(pending.chooserSeat);
  const name = engine["deps"].catalog.get(engine.state.instances[sourceId].definitionId)!.name;
  expect(observation.pending?.decision, String(pending.resume.flow)).toMatchObject({ sourceCardRef: sourceId, sourceCardName: name });
  expect(turnActionPrompt(observation)?.source, String(pending.resume.flow)).toEqual({ viewRef: sourceId, name });
}
function restore(engine: Engine) {
  return new Engine(engine.state.matchId, engine.state.manifest, [], 1, { catalog: engine["deps"].catalog }, engine.snapshot());
}
function printing(s: ReturnType<typeof powerSetup>, name: string) {
  const definition = [...s.catalog.values()].find(card => card.name.toLowerCase() === name.toLowerCase());
  expect(definition, name).toBeDefined(); return definition!;
}

describe("card question source attribution", () => {
  it("keeps Cheat Fate through character, amount and token choices, including reconnect", () => {
    const s = markSetup("owner:230"); s.host.marks = { destiny: 2, doom: 4 };
    begin(s); expectSource(s.engine, s.subject.id);
    must(play(s.engine, HUMAN, s.host.id)); expectSource(s.engine, s.subject.id);
    const reconnected = restore(s.engine); expectSource(reconnected, s.subject.id);
    must(play(reconnected, HUMAN, "1")); expectSource(reconnected, s.subject.id);
    expect(turnActionPrompt(reconnected.project(HUMAN))?.source?.viewRef).not.toBe(s.host.id);
  });

  it.each(["owner:1681", "owner:1686"])("identifies the offered event when %s asks another player", id => {
    const s = markSetup(id); begin(s); expectSource(s.engine, s.subject.id);
    must(play(s.engine, HUMAN, "decline"));
    expect(s.engine.state.pending?.chooserSeat).toBe(NARN);
    expectSource(s.engine, s.subject.id);
    expectSource(restore(s.engine), s.subject.id);
  });

  it("identifies Efficiency's queued effect and clears its name when the original draw resumes", () => {
    const s = drawSetup(); beginDraw(s); rotateForCycle(s);
    expectSource(s.engine, s.subject.id); expectSource(restore(s.engine), s.subject.id);
    s.engine["moveZone"](s.subject, "discard"); expectSource(s.engine, s.subject.id);
    must(play(s.engine, HUMAN, s.card.id));
    expect(s.engine.state.pending?.resume.flow).toBe("discard");
    expect(turnActionPrompt(s.engine.project(HUMAN))?.source).toBeUndefined();
  });

  it("keeps Find Focus as the source of its deck selection after the event is discarded", () => {
    const s = powerSetup("owner:508");
    injectCard(s.engine, HUMAN, s.catalog.get("owner:1643")!, "deck");
    injectCard(s.engine, HUMAN, s.catalog.get("owner:91")!, "deck");
    must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`));
    expect(s.engine.state.pending?.resume.flow).toBe("find-focus-agenda");
    expect(s.subject.zone).toBe("discard"); expectSource(s.engine, s.subject.id);
    expectSource(restore(s.engine), s.subject.id);
  });

  it("keeps The Corps is Father through agenda, character and group searches", () => {
    const s = fatherSetup(); s.seat.influenceRating = 20;
    s.engine["moveZone"](s.subject, "support"); s.subject.attachedTo = s.mother.id;
    s.engine["beginFatherSearch"](HUMAN, s.subject);
    let stages = 0;
    while (s.engine.state.pending?.resume.flow === "corps-father-deck" && stages < 5) {
      expectSource(s.engine, s.subject.id); expectSource(restore(s.engine), s.subject.id);
      const pending = s.engine.state.pending;
      must(play(s.engine, pending.chooserSeat, pending.options[0].id)); stages++;
    }
    expect(stages).toBe(3);
  });

  it("retains Something in the Air after its accepted offer is removed from the queue", () => {
    const s = powerSetup(), source = injectCard(s.engine, HUMAN, printing(s, "Something in the Air"), "support");
    s.seat.appliedInfluence = 1; s.engine.state.pending = null;
    s.engine.state.airRestorationOffers = [{ sourceId: source.id, generation: source.entryGeneration, recipient: HUMAN, turn: s.engine.state.turn }];
    s.engine["afterAction"](HUMAN, true);
    expect(s.engine.state.airRestorationOffers).toEqual([]); expectSource(s.engine, source.id);
    expectSource(restore(s.engine), source.id);
  });

  it("labels Dark Legacy's influence question with the enhancement, not the card being played", () => {
    const s = powerSetup(), source = injectCard(s.engine, HUMAN, printing(s, "Dark Legacy"), "support");
    source.enhancedFactionSeat = HUMAN;
    const definition = [...s.catalog.values()].find(card => card.primaryType !== "agenda" && /shadow\s+influence/i.test(card.effectiveTextByRuleset["published-original-v1"] ?? card.printedText))!;
    const played = injectCard(s.engine, HUMAN, definition, "hand");
    expect(s.engine["prepareDarkLegacy"](HUMAN, played, "play", `play:${played.id}`)).toBe(true);
    expectSource(s.engine, source.id);
  });

  it("does not inherit a completed card question into an unrelated action menu", () => {
    const s = markSetup("owner:230"); s.host.marks = { destiny: 2, doom: 4 }; begin(s);
    expectSource(s.engine, s.subject.id);
    s.engine["promptAction"](false);
    expect(turnActionPrompt(s.engine.project(HUMAN))?.source).toBeUndefined();
  });

  it("can still inspect a known source returned to a hidden zone, without exposing its new location or key", () => {
    const s = powerSetup("owner:508");
    injectCard(s.engine, HUMAN, s.catalog.get("owner:1643")!, "deck");
    injectCard(s.engine, HUMAN, s.catalog.get("owner:91")!, "deck");
    must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`));
    s.engine["moveZone"](s.subject, "deck"); s.subject.secretKey = "new-hidden-source-key";
    expectSource(s.engine, s.subject.id); expectSource(restore(s.engine), s.subject.id);
    const face = s.engine.project(HUMAN).pending?.decision?.sourceCard;
    expect(face?.zone).toBe("hand");
    expect(JSON.stringify(face)).not.toContain("new-hidden-source-key");
  });

  it("does not reveal a hidden opponent's source merely because a target choice is public", () => {
    const s = powerSetup(), secret = injectCard(s.engine, NARN, s.catalog.get("owner:876")!, "hand");
    const question = s.engine["choice"]({ questionSourceId: secret.id, chooserSeat: HUMAN, kind: "list", optional: false,
      visibility: "public", prompt: "Choose a target.", publicPrompt: "Choose a target.",
      options: [{id:"yes",label:"Yes"},{id:"no",label:"No"}], min:1, max:1, resume:{flow:"hidden-source-fixture",targetId:s.host.id} });
    s.engine["prompt"](question);
    const decision = s.engine.project(HUMAN).pending?.decision;
    expect(decision?.sourceCard).toBeUndefined(); expect(decision?.sourceCardRef).toBeUndefined();
    expect(turnActionPrompt(s.engine.project(HUMAN))?.source).toBeUndefined();
  });

  it("keeps existing snapshots inspectable when their continuation already names the source", () => {
    const s = markSetup("owner:230"); s.host.marks = {destiny:2,doom:4}; begin(s);
    delete s.engine.state.pending!.questionSourceId;
    delete s.engine.state.pending!.resume.questionSourceId;
    delete s.engine.state.pending!.resume.questionSourceIdentity;
    expectSource(restore(s.engine), s.subject.id);
  });
});
