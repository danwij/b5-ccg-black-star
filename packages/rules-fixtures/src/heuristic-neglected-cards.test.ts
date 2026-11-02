import { expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HeuristicAgent, type Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, startAction, factionOf, must, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";

const catalog = catalogMap();
const definition = (name: string) => [...catalog.values()].find(c => c.name === name)!;
const agent = () => new HeuristicAgent(catalog.values());
function request(engine: Engine, actor = HUMAN, only?: string[]) {
  engine.state.phase = "action"; engine.state.passMarks = [];
  engine.state.cursor = engine["turnOrder"]().indexOf(actor);
  engine["promptAction"](false);
  if (only) engine.state.pending!.options = engine.state.pending!.options.filter(o => o.id === "pass" || only.includes(o.id));
  const observation = engine.project(actor);
  return { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
}
function pending(engine: Engine, actor = HUMAN) {
  const observation = engine.project(actor);
  return { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
}

it("recruits Diplomatic Corps for the submitted diplomacy plan, not just held conflicts", async () => {
  const engine = startAction(); factionOf(engine, HUMAN).influenceRating = 12;
  const corps = injectCard(engine, HUMAN, definition("Diplomatic Corps"), "hand");
  engine.state.submittedDeckLists![HUMAN].cards = [{ definitionId: "fixture.conflict.diplomacy", count: 8 }];
  const input = request(engine, HUMAN, [`sponsor:${corps.id}`]);
  input.observation.hand = input.observation.hand.filter(c => c.primaryType !== "conflict");
  expect((await agent().decide(input)).command.args.optionIds).toEqual([`sponsor:${corps.id}`]);
  must(engine.apply(HUMAN, (await agent().decide(input)).command));
  if (engine.state.pending?.kind === "sponsor-pick") must(engine.apply(HUMAN, (await agent().decide(pending(engine))).command));
  expect(engine.state.instances[corps.id].zone).toBe("support");
});

it("does not buy an expensive diplomacy group for an unrelated deck", () => {
  const engine = startAction(); factionOf(engine, HUMAN).influenceRating = 12;
  const corps = injectCard(engine, HUMAN, definition("Diplomatic Corps"), "hand");
  engine.state.submittedDeckLists![HUMAN].cards = [{ definitionId: "fixture.conflict.military", count: 8 }];
  const input = request(engine, HUMAN, [`sponsor:${corps.id}`]);
  expect(agent().rank(input).find(o => o.id === `sponsor:${corps.id}`)!.score).toBeLessThan(0);
});

it("plays Contact with Shadows for Growth in Chaos and completes legal target selection", async () => {
  const engine = startAction(); factionOf(engine, HUMAN).influenceRating = 12;
  const contact = injectCard(engine, HUMAN, definition("Contact with Shadows"), "hand");
  injectCard(engine, HUMAN, definition("Growth in Chaos"), "agenda");
  const ambassador = engine.state.instances[factionOf(engine, HUMAN).ambassadorInstanceId!];
  ambassador.marks.shadow = 1;
  const input = request(engine, HUMAN, [`play:${contact.id}`]);
  const quote = input.decision.options.find(o => o.id === `play:${contact.id}`)!.markDevelopmentChoices!;
  expect(quote.some(q => q.amount > 0)).toBe(true);
  must(engine.apply(HUMAN, (await agent().decide(input)).command));
  if (engine.state.pending?.kind === "target") must(engine.apply(HUMAN, (await agent().decide(pending(engine))).command));
  expect(engine.state.instances[contact.id].zone).toBe("discard");
  expect(engine.state.shadowInfluence).toBeGreaterThan(0);
});

it("uses the deck's future mark plan, but declines Contact without a payoff or a legal mark gain", () => {
  const engine = startAction();
  const contact = injectCard(engine, HUMAN, definition("Contact with Shadows"), "hand");
  const input = request(engine, HUMAN, [`play:${contact.id}`]);
  expect(agent().rank(input).find(o => o.id === `play:${contact.id}`)!.score).toBeLessThan(0);
  input.observation.ownDeckList = { ...input.observation.ownDeckList!, cards: [...input.observation.ownDeckList!.cards, { definitionId: definition("Growth in Chaos").id, count: 1 }] };
  expect(agent().rank(input).find(o => o.id === `play:${contact.id}`)!.score).toBeGreaterThan(0);
  input.observation.globals.shadowInfluence = 19;
  expect(agent().rank(input).find(o => o.id === `play:${contact.id}`)!.score).toBeLessThan(0);
  input.observation.globals.shadowInfluence = 0;
  input.decision.options.find(o => o.id === `play:${contact.id}`)!.markDevelopmentChoices!.forEach(q => q.amount = 0);
  expect(agent().rank(input).find(o => o.id === `play:${contact.id}`)!.score).toBeLessThan(0);
});

it("reverses a rival's influence gain using the native public receipt and legal command", async () => {
  const engine = startAction(); factionOf(engine, HUMAN).influenceRating = 10;
  factionOf(engine, NARN).influenceRating = 10;
  const reversal = injectCard(engine, HUMAN, definition("Not Meant to Be"), "hand");
  const windfall = injectCard(engine, NARN, catalog.get("fixture.event.gain-one")!, "hand");
  must(chooseAction(engine, NARN, `play:${windfall.id}`));
  const input = request(engine, HUMAN, [`play:${reversal.id}`]);
  expect(input.decision.options.find(o => o.id === `play:${reversal.id}`)!.reversalChoices).toEqual(expect.arrayContaining([
    expect.objectContaining({ fullyModeled: true, effects: expect.arrayContaining([expect.objectContaining({ kind: "influence", seatId: NARN, amount: -1 })]) }),
  ]));
  expect((await agent().decide(input)).command.args.optionIds).toEqual([`play:${reversal.id}`]);
  must(engine.apply(HUMAN, (await agent().decide(input)).command));
  if (engine.state.pending?.kind === "target") must(engine.apply(HUMAN, (await agent().decide(pending(engine))).command));
  expect(factionOf(engine, NARN).influenceRating).toBe(10);
  expect(engine.state.instances[reversal.id].zone).toBe("discard");
});

it("does not reverse our benefit, unknown effects, or an unaffordable event", () => {
  const engine = startAction(); factionOf(engine, NARN).influenceRating = 10;
  const reversal = injectCard(engine, HUMAN, definition("Not Meant to Be"), "hand");
  const windfall = injectCard(engine, NARN, catalog.get("fixture.event.gain-one")!, "hand");
  must(chooseAction(engine, NARN, `play:${windfall.id}`));
  const input = request(engine, HUMAN, [`play:${reversal.id}`]);
  const quote = input.decision.options.find(o => o.id === `play:${reversal.id}`)!.reversalChoices![0];
  quote.effects.forEach(e => e.seatId = HUMAN);
  expect(agent().rank(input).find(o => o.id === `play:${reversal.id}`)!.score).toBeLessThan(0);
  quote.effects.forEach(e => e.seatId = NARN); quote.fullyModeled = false;
  expect(agent().rank(input).find(o => o.id === `play:${reversal.id}`)!.score).toBeLessThan(0);
  quote.fullyModeled = true; quote.influenceCost = 100;
  expect(agent().rank(input).find(o => o.id === `play:${reversal.id}`)!.score).toBeLessThan(0);
});

it("understands reversing Contact with Shadows without treating shared elder influence as rival power", async () => {
  const engine = startAction(); factionOf(engine, HUMAN).influenceRating = 10;
  factionOf(engine, NARN).influenceRating = 19;
  injectCard(engine, NARN, definition("Growth in Chaos"), "agenda");
  const target = engine.state.instances[factionOf(engine, NARN).ambassadorInstanceId!];
  target.marks.shadow = 1;
  const contact = injectCard(engine, NARN, definition("Contact with Shadows"), "hand");
  const reversal = injectCard(engine, HUMAN, definition("Not Meant to Be"), "hand");
  const beforeShadow = engine.state.shadowInfluence;
  must(chooseAction(engine, NARN, `play:${contact.id}`));
  if (engine.state.pending?.kind === "target") {
    must(play(engine, NARN, target.id));
  }
  const input = request(engine, HUMAN, [`play:${reversal.id}`]);
  const preview = input.decision.options.find(o => o.id === `play:${reversal.id}`)!.reversalChoices![0];
  expect(preview.fullyModeled).toBe(true);
  expect(preview.effects.map(e => e.kind)).toEqual(["elder", "mark"]);
  expect((await agent().decide(input)).command.args.optionIds).toEqual([`play:${reversal.id}`]);
  must(engine.apply(HUMAN, (await agent().decide(input)).command));
  expect(engine.state.instances[target.id].marks.shadow).toBe(1);
  expect(engine.state.shadowInfluence).toBe(beforeShadow);
});

it("selects a recorded reversible effect instead of an empty receipt, then respects expiry", async () => {
  const engine = startAction(); factionOf(engine, HUMAN).influenceRating = 10;
  factionOf(engine, NARN).influenceRating = 18;
  const reversal = injectCard(engine, HUMAN, definition("Not Meant to Be"), "hand");
  const surge = injectCard(engine, NARN, catalog.get("fixture.event.power")!, "hand");
  const windfall = injectCard(engine, NARN, catalog.get("fixture.event.gain-one")!, "hand");
  must(chooseAction(engine, NARN, `play:${surge.id}`));
  must(chooseAction(engine, NARN, `play:${windfall.id}`));
  const input = request(engine, HUMAN, [`play:${reversal.id}`]);
  const gainPlay = engine.state.eventPlays.find(p => p.definitionId === windfall.definitionId)!;
  must(engine.apply(HUMAN, (await agent().decide(input)).command));
  expect(engine.state.pending!.kind).toBe("target");
  const targetChoice = await agent().decide(pending(engine));
  expect(targetChoice.command.args.optionIds).toEqual([gainPlay.id]);
  must(engine.apply(HUMAN, targetChoice.command));
  expect(factionOf(engine, NARN).powerBonus).toBe(3);
  expect(factionOf(engine, NARN).influenceRating).toBe(18);
  const second = injectCard(engine, HUMAN, definition("Not Meant to Be"), "hand");
  engine.state.lastChanceSequence[HUMAN] = engine.state.nextSerial + 10000;
  expect(request(engine).decision.options.some(o => o.id === `play:${second.id}`)).toBe(false);
});

it("keeps reversal previews and policy invariant under private opponent hand/deck changes", () => {
  const engine = startAction(); factionOf(engine, NARN).influenceRating = 10;
  const reversal = injectCard(engine, HUMAN, definition("Not Meant to Be"), "hand");
  const windfall = injectCard(engine, NARN, catalog.get("fixture.event.gain-one")!, "hand");
  must(chooseAction(engine, NARN, `play:${windfall.id}`));
  const before = request(engine, HUMAN, [`play:${reversal.id}`]);
  const hidden = Object.values(engine.state.instances).find(c => c.ownerSeat === NARN && c.zone === "hand")!;
  hidden.definitionId = "fixture.event.power"; engine.state.deckOrder[NARN].reverse();
  const after = request(engine, HUMAN, [`play:${reversal.id}`]);
  expect(after.decision.options).toEqual(before.decision.options);
  expect(agent().rank(after)).toEqual(agent().rank(before));
  expect(engine.project(NARN).pending!.decision!.options).toEqual([]);
});
