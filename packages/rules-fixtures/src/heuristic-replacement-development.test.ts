import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HeuristicAgent, type Engine, currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, startAction, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor } from "./passive-wave-fixtures";

const catalog = catalogMap();
const definition = (name: string) => [...catalog.values()].find(c => c.name === name)!;
const agent = (engine: Engine) => new HeuristicAgent(engine["deps"].catalog.values());
function pending(engine: Engine) {
  const observation = engine.project(HUMAN);
  return { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
}
function request(engine: Engine, only: string[]) {
  engine.state.phase = "action"; engine.state.passMarks = [];
  engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN); engine["promptAction"](false);
  engine.state.pending!.options = engine.state.pending!.options.filter(o => o.id === "pass" || only.includes(o.id));
  return pending(engine);
}
function setup() {
  const engine = startAction(), seat = factionOf(engine, HUMAN);
  seat.influenceRating = 30; seat.appliedInfluence = 0; factionOf(engine, NARN).influenceRating = 40;
  const host = engine.state.instances[seat.ambassadorInstanceId!];
  return { engine, seat, host };
}

describe("named replacement policy", () => {
  for (const [oldName, newName, recruit] of [["Neroon", "Alyt Neroon", "Warleader's Fleet"], ["Lord Refa", "Prime Minister Refa", "Lord Mollari"]]) {
    it(`values ${newName}, pays the quoted price and retains attachments and marks`, async () => {
      const { engine, seat, host } = setup();
      host.definitionId = definition(oldName).id; seat.race = definition(oldName).printedRace!;
      host.marks.destiny = 1;
      const incoming = injectCard(engine, HUMAN, definition(newName), "hand");
      const attached = injectCard(engine, HUMAN, definition("Be Seeing You"), "support"); attached.attachedTo = host.id;
      engine.state.submittedDeckLists![HUMAN].cards = [{ definitionId: definition(recruit).id, count: 4 }];
      const id = `replace:${host.id}:${incoming.id}`, input = request(engine, [id]);
      const quote = input.decision.options.find(o => o.id === id)!.replacement!;
      expect(quote.fullyModeled).toBe(true);
      expect(quote.influenceCost).toBe(engine["replacementInfluenceCost"](host, incoming));
      expect((await agent(engine).decide(input)).command.args.optionIds).toEqual([id]);
      must(engine.apply(HUMAN, (await agent(engine).decide(input)).command));
      expect(engine.state.instances[incoming.id].zone).toBe("innerCircle");
      expect(engine.state.instances[attached.id].attachedTo).toBe(incoming.id);
      expect(engine["markTotal"](engine.state.instances[incoming.id], "destiny")).toBeGreaterThanOrEqual(1);
      expect(seat.appliedInfluence).toBe(quote.influenceCost);
    });
  }
  it("preserves a character's current conflict duty and avoids unmodeled transfers", () => {
    const { engine, host } = setup(); host.definitionId = definition("Neroon").id;
    const incoming = injectCard(engine, HUMAN, definition("Alyt Neroon"), "hand");
    engine.state.submittedDeckLists![HUMAN].cards = [{ definitionId: definition("Warleader's Fleet").id, count: 4 }];
    conflictFor(engine, host.id);
    const id = `replace:${host.id}:${incoming.id}`, input = request(engine, [id]);
    expect(agent(engine).rank(input).find(o => o.id === id)!.score).toBeLessThan(0);
    input.decision.options.find(o => o.id === id)!.replacement!.fullyModeled = false;
    expect(agent(engine).rank(input).find(o => o.id === id)!.score).toBe(-100);
  });
});

describe("agenda activation policy", () => {
  function growth() {
    const s = setup(), { engine, host } = s;
    const source = injectCard(engine, HUMAN, definition("Growth in Chaos"), "agenda"); host.marks.shadow = 4;
    const fleet = injectCard(engine, HUMAN, engine["deps"].catalog.get("fixture.human.cruiser")!, "support");
    host.leaderOf = fleet.id; host.rotated = true;
    const c = conflictFor(engine, fleet.id, "military"); c.commitments[0].role = "support";
    c.automaticOpposition = currentAbility(engine.state, fleet, engine["def"](fleet), "military", engine["deps"].catalog) + 1;
    return { ...s, source, fleet, c };
  }
  it("uses Growth in Chaos to cross a military margin, through a legal character target", async () => {
    const { engine, source, fleet } = growth(), id = `activate:${source.id}`;
    const before = currentAbility(engine.state, fleet, engine["def"](fleet), "military", engine["deps"].catalog);
    const input = request(engine, [id]), saved = JSON.stringify(engine.snapshot());
    expect(input.decision.options.find(o => o.id === id)!.development!.targets.some(t => t.targetRef === fleet.id && t.amount > 0)).toBe(true);
    expect((await agent(engine).decide(input)).command.args.optionIds).toEqual([id]);
    expect(JSON.stringify(engine.snapshot())).toBe(saved);
    must(engine.apply(HUMAN, (await agent(engine).decide(input)).command));
    if (engine.state.pending?.kind === "target") must(engine.apply(HUMAN, (await agent(engine).decide(pending(engine))).command));
    expect(currentAbility(engine.state, engine.state.instances[fleet.id], engine["def"](fleet), "military", engine["deps"].catalog)).toBeGreaterThan(before);
  });
  it("does not invent a benefit when leadership is ignored or the margin is unreachable", () => {
    const { engine, source, fleet, c } = growth(), id = `activate:${source.id}`;
    c.automaticOpposition += 100;
    expect(agent(engine).rank(request(engine, [id])).find(o => o.id === id)!.score).toBeLessThan(0);
    c.automaticOpposition -= 100;
    fleet.combatRestrictions = [{ id: "ignore-leader", kind: "ignore-leader-military", generation: fleet.entryGeneration, untilTurn: engine.state.turn }];
    expect(request(engine, [id]).decision.options.find(o => o.id === id)!.development!.targets.every(t => t.amount === 0)).toBe(true);
  });
  it("boosts zero Leadership, then takes the newly legal lead action to cross the margin", async () => {
    const { engine, source, fleet, host, c } = growth();
    host.leaderOf = null; host.rotated = false;
    host.printedDelta.leadership = -currentAbility(engine.state, host, engine["def"](host), "leadership", engine["deps"].catalog);
    c.automaticOpposition = currentAbility(engine.state, fleet, engine["def"](fleet), "military", engine["deps"].catalog) + 1;
    const id = `activate:${source.id}`, lead = `lead:${host.id}:${fleet.id}`;
    expect(request(engine, [lead]).decision.options.some(o => o.id === lead)).toBe(false);
    const input = request(engine, [id]), saved = JSON.stringify(engine.snapshot());
    const target = input.decision.options.find(o => o.id === id)!.development!.targets.find(t => t.followupLeaderRef === host.id)!;
    expect(target.alternativeAmount).toBe(0); expect(target.amount).toBeGreaterThan(1);
    expect((await agent(engine).decide(input)).command.args.optionIds).toEqual([id]);
    expect(JSON.stringify(engine.snapshot())).toBe(saved);
    must(engine.apply(HUMAN, (await agent(engine).decide(input)).command));
    if (engine.state.pending?.kind === "target") must(engine.apply(HUMAN, (await agent(engine).decide(pending(engine))).command));
    const next = request(engine, [lead]);
    expect((await agent(engine).decide(next)).command.args.optionIds).toEqual([lead]);
    must(engine.apply(HUMAN, (await agent(engine).decide(next)).command));
    expect(engine.state.instances[host.id].leaderOf).toBe(fleet.id);
    expect(engine["conflictStrength"](engine.state.conflicts.find(x => x.id === c.id)!).support).toBeGreaterThan(c.automaticOpposition);
  });
  it("does not boost when leading alone suffices, or plan with a rotated or same-turn neutralized leader", () => {
    const { engine, source, fleet, host, c } = growth(); host.leaderOf = null; host.rotated = false;
    const id = `activate:${source.id}`;
    c.automaticOpposition = currentAbility(engine.state, fleet, engine["def"](fleet), "military", engine["deps"].catalog);
    expect(agent(engine).rank(request(engine, [id])).find(o => o.id === id)!.score).toBeLessThan(0);
    host.rotated = true;
    expect(request(engine, [id]).decision.options.find(o => o.id === id)!.development!.targets.some(t => t.followupLeaderRef === host.id)).toBe(false);
    host.rotated = false; host.neutralizedAtTurn = engine.state.turn;
    expect(request(engine, [id]).decision.options.find(o => o.id === id)!.development!.targets.some(t => t.followupLeaderRef === host.id)).toBe(false);
  });
  it("spends a surplus odd mark for Servants, then preserves the remaining power pair", async () => {
    const { engine, host } = setup();
    const source = injectCard(engine, HUMAN, definition("Servants of Order"), "agenda"); source.marks = {}; host.marks.vorlon = 3 - engine["factionMarkTotal"](factionOf(engine, HUMAN), "vorlon");
    for (const c of engine["hand"](HUMAN)) engine["moveZone"](c, "discard");
    engine.state.submittedDeckLists![HUMAN].cards = [{ definitionId: definition("Servants of Order").id, count: 2 }];
    const card = injectCard(engine, HUMAN, definition("Servants of Order"), "deck"); engine.state.deckOrder[HUMAN].unshift(card.id);
    const id = `activate:${source.id}`, input = request(engine, [id]);
    expect((await agent(engine).decide(input)).command.args.optionIds).toEqual([id]);
    must(engine.apply(HUMAN, (await agent(engine).decide(input)).command));
    expect(engine.state.pending!.resume.flow).toBe("activated-mark-payment");
    must(engine.apply(HUMAN, (await agent(engine).decide(pending(engine))).command));
    expect(engine.state.instances[card.id].zone).toBe("hand");
    expect(agent(engine).rank(request(engine, [id])).find(o => o.id === id)!.score).toBeLessThan(0);
  });
  it("declines Servants for empty decks and broken prerequisites without revealing hidden deck order", () => {
    const { engine, host } = setup();
    const source = injectCard(engine, HUMAN, definition("Servants of Order"), "agenda"); source.marks = {}; host.marks.vorlon = 3 - engine["factionMarkTotal"](factionOf(engine, HUMAN), "vorlon");
    for (const c of engine["hand"](HUMAN)) engine["moveZone"](c, "discard");
    engine.state.submittedDeckLists![HUMAN].cards = [{ definitionId: definition("Order Maintained").id, count: 3 }];
    injectCard(engine, HUMAN, definition("Order Maintained"), "hand");
    const id = `activate:${source.id}`, input = request(engine, [id]);
    expect(agent(engine).rank(input).find(o => o.id === id)!.score).toBeLessThan(0);
    input.observation.ownDeckList!.cards = [{ definitionId: source.definitionId, count: 2 }]; input.observation.deckCounts[HUMAN] = 0;
    expect(agent(engine).rank(input).find(o => o.id === id)!.score).toBeLessThan(0);
    const quote = request(engine, [id]).decision.options.find(o => o.id === id)!.markSearch;
    engine.state.deckOrder[HUMAN].reverse();
    expect(request(engine, [id]).decision.options.find(o => o.id === id)!.markSearch).toEqual(quote);
    expect(engine.project(NARN).pending?.decision?.options).toEqual([]);
    const concealed = injectCard(engine, NARN, definition("Growth in Chaos"), "agenda"); concealed.faceDown = true;
    expect(request(engine, [id]).decision.options.find(o => o.id === id)!.markSearch).toBeUndefined();
  });
  it("values a search from a clogged hand but protects a held prerequisite and exhausted public composition", () => {
    const { engine, host } = setup();
    const source = injectCard(engine, HUMAN, definition("Servants of Order"), "agenda"); source.marks = {};
    host.marks.vorlon = 3 - engine["factionMarkTotal"](factionOf(engine, HUMAN), "vorlon");
    for (const c of engine["hand"](HUMAN)) engine["moveZone"](c, "discard");
    for (let n = 0; n < 8; n++) injectCard(engine, HUMAN, definition("Administrator Drake"), "hand");
    engine.state.submittedDeckLists![HUMAN].cards = [{ definitionId: definition("You Are Not Ready").id, count: 2 }];
    const id = `activate:${source.id}`, input = request(engine, [id]);
    const scored = agent(engine).rank(input).find(o => o.id === id)!;
    expect(scored.score).toBeGreaterThan(0); expect(scored.factors!.entryGateLoss).toBe(-10);
    injectCard(engine, HUMAN, definition("You Are Not Ready"), "hand");
    expect(agent(engine).rank(request(engine, [id])).find(o => o.id === id)!.factors!.entryGateLoss).toBe(-45);
    for (const c of engine["hand"](HUMAN)) if (engine["def"](c).name === "You Are Not Ready") engine["moveZone"](c, "discard");
    injectCard(engine, HUMAN, definition("You Are Not Ready"), "discard");
    expect(agent(engine).rank(request(engine, [id])).find(o => o.id === id)!.factors!.expectedAcquisition).toBe(0);
  });
  it("preserves surplus marks when the hand already contains several usable recruits", () => {
    const { engine, host } = setup();
    const source = injectCard(engine, HUMAN, definition("Servants of Order"), "agenda"); source.marks = {};
    host.marks.vorlon = 5 - engine["factionMarkTotal"](factionOf(engine, HUMAN), "vorlon");
    for (const c of engine["hand"](HUMAN)) engine["moveZone"](c, "discard");
    const recruits = ["Michael Garibaldi", "Stephen Franklin", "Susan Ivanova", "Marcus Cole"].map(name => injectCard(engine, HUMAN, definition(name), "hand"));
    engine.state.submittedDeckLists![HUMAN].cards = [{ definitionId: definition("Servants of Order").id, count: 2 }];
    const id = `activate:${source.id}`, input = request(engine, [id, ...recruits.map(c => `sponsor:${c.id}`)]);
    expect(input.decision.options.filter(o => o.id.startsWith("sponsor:")).length).toBe(4);
    const score = agent(engine).rank(input).find(o => o.id === id)!;
    expect(score.factors!.expectedAcquisition).toBe(10); expect(score.score).toBeLessThan(0);
  });
});

describe("conspiracy mark development", () => {
  it("buys Badge & Gloves toward a held Drake gate, selects an own Psi Corps host, and retains the mark", async () => {
    const { engine, host } = setup(); host.definitionId = [...catalog.values()].find(c => c.name === "Bester" && c.printedCost === null)!.id;
    factionOf(engine, HUMAN).psiCorps = true; // Bester leads the Corps faction in this setup.
    const badge = [...catalog.values()].find(c => c.behaviorRefsByRuleset["published-original-v1"] === "enhancement.badge-gloves")!;
    const source = injectCard(engine, HUMAN, badge, "hand");
    injectCard(engine, HUMAN, definition("Administrator Drake"), "hand");
    const id = `sponsor:${source.id}`, input = request(engine, [id]);
    const quotes = input.decision.options.find(o => o.id === id)!.markDevelopmentChoices!;
    expect(quotes.some(q => q.targetRef === host.id && q.amount === 1)).toBe(true);
    expect((await agent(engine).decide(input)).command.args.optionIds).toEqual([id]);
    must(engine.apply(HUMAN, (await agent(engine).decide(input)).command));
    for (let n = 0; n < 5 && engine.state.pending?.resume.flow !== "action"; n++) must(engine.apply(HUMAN, (await agent(engine).decide(pending(engine))).command));
    expect(engine.state.instances[source.id].attachedTo).toBe(host.id);
    expect(engine["markTotal"](engine.state.instances[host.id], "conspiracy")).toBeGreaterThan(0);
  });
  it("values Be Seeing You's legal own participant mark without treating its optional veto as a penalty", async () => {
    const { engine, host } = setup();
    const source = injectCard(engine, HUMAN, definition("Be Seeing You"), "hand");
    injectCard(engine, HUMAN, definition("Administrator Drake"), "hand");
    const c = conflictFor(engine, host.id, "intrigue"); c.commitments[0].role = "support"; c.won = true; c.status = "resolved";
    engine.state.resolvingConflictId = c.id;
    const quotes = engine["attachedMarkPreviews"](HUMAN, source, undefined, c)!;
    expect(quotes.some(q => q.targetRef === host.id && q.amount === 1)).toBe(true);
    engine.state.phase = "resolution"; engine.state.aftermathMarks = []; engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
    engine["promptAftermath"]();
    const input = pending(engine);
    expect((await agent(engine).decide(input)).command.args.optionIds).toEqual([`aftermath:${source.id}`]);
    const bad = structuredClone(input);
    bad.decision.options.find(o => o.id === `aftermath:${source.id}`)!.markDevelopmentChoices!.forEach(q => q.amount = 0);
    expect(agent(engine).rank(bad).find(o => o.id === `aftermath:${source.id}`)!.score).toBeLessThan(0);
    const noPlan = structuredClone(input); noPlan.observation.hand = []; noPlan.observation.ownDeckList!.cards = [];
    expect(agent(engine).rank(noPlan).find(o => o.id === `aftermath:${source.id}`)!.score).toBeLessThan(0);
    const elder = structuredClone(input); elder.observation.globals.vorlonInfluence = 20;
    expect(agent(engine).rank(elder).find(o => o.id === `aftermath:${source.id}`)!.score).toBe(agent(engine).rank(input).find(o => o.id === `aftermath:${source.id}`)!.score);
    must(engine.apply(HUMAN, (await agent(engine).decide(pending(engine))).command));
    if (engine.state.pending?.kind === "aftermath-target") must(engine.apply(HUMAN, (await agent(engine).decide(pending(engine))).command));
    expect(engine.state.instances[source.id].attachedTo).toBe(host.id);
  });
});
