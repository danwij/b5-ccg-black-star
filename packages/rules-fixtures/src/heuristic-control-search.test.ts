import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HeuristicAgent, Engine } from "@b5/engine-kernel";
import type { LegalDecisionDescription, SeatObservation } from "@b5/rules-api";
import { startAction, HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { fatherSetup, fatherSponsor, fatherActivate } from "./requested-five-fixtures";

const catalog = catalogMap();
const definition = (name: string) => [...catalog.values()].find(c => c.name.toLowerCase() === name.toLowerCase())!;
const agent = () => new HeuristicAgent(catalog.values());
function input(engine: Engine, seat = HUMAN) {
  const observation = engine.project(seat);
  return { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
}
function request(view: SeatObservation, options: string[]) {
  const decision: LegalDecisionDescription = { decisionId: "test", chooserSeat: HUMAN, kind: "action", min: 1, max: 1,
    optional: false, prompt: "Choose", options: options.map(id => ({id, label: id})) };
  view.pending = { decisionId: "test", chooserSeat: HUMAN, youAreChooser: true, publicPrompt: "Choose", decision };
  return { observation: view, decision, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
}

describe("search prerequisite previews", () => {
  it("keeps Drake searchable but chooses an accessible Psi Cop, then values Drake after meeting the gate", async () => {
    const s = fatherSetup();
    const drake = injectCard(s.engine, HUMAN, definition("Administrator Drake"), "deck");
    const kelsey = injectCard(s.engine, HUMAN, definition("Kelsey"), "deck");
    s.engine.state.deckOrder[HUMAN].push(drake.id, kelsey.id);
    fatherSponsor(s); fatherActivate(s);
    must(play(s.engine, HUMAN, s.agenda.id));
    for (const c of Object.values(s.engine.state.instances)) if (c.controllerSeat === HUMAN && ["support", "innerCircle", "agenda"].includes(c.zone)) c.marks = {};
    const ambassador = s.engine.state.instances[s.seat.ambassadorInstanceId!]; ambassador.marks.conspiracy = 1;
    const before = JSON.stringify(s.engine.snapshot());
    const first = input(s.engine), offered = first.decision.cardSearch!;
    expect(offered.destination).toBe("hand");
    expect(offered.candidates.find(c => c.optionId === drake.id)?.sponsorship).toMatchObject({requirementsMet: false, marks: {mark: "conspiracy", required: 4, available: 1}});
    expect(offered.candidates.find(c => c.optionId === kelsey.id)?.sponsorship?.requirementsMet).toBe(true);
    expect(JSON.stringify(s.engine.snapshot())).toBe(before);
    const ranking = agent().rank(first);
    expect(ranking.find(c => c.id === drake.id)!.score).toBeLessThan(ranking.find(c => c.id === kelsey.id)!.score);
    expect(s.engine.project(NARN).pending?.decision?.cardSearch).toBeUndefined();
    expect(s.engine.project("spectator").pending?.decision?.cardSearch).toBeUndefined();
    // Hidden deck order is neither exposed nor used as a prerequisite.
    s.engine.state.deckOrder[HUMAN].reverse();
    expect(agent().rank(input(s.engine))).toEqual(ranking);
    ambassador.marks.conspiracy = 4;
    const eligible = input(s.engine);
    expect(eligible.decision.cardSearch!.candidates.find(c => c.optionId === drake.id)?.sponsorship?.requirementsMet).toBe(true);
    expect(agent().rank(eligible).find(c => c.id === drake.id)!.factors!.entryPrerequisites).toBe(0);
    must(s.engine.apply(HUMAN, (await agent().decide(eligible)).command));
  });

  it("keeps the ranking for a mandatory search when every candidate scores below zero", async () => {
    const view = startAction().project(HUMAN);
    view.factions.find(f => f.seatId === HUMAN)!.influenceRating = 12;
    view.hand = [{...view.hand[0], viewRef: "held", definitionId: definition("Kelsey").id, controllerSeat: HUMAN}];
    const req = request(view, ["blocked", "duplicate"]); req.decision.kind = "list";
    req.decision.cardSearch = {stage: "select", destination: "hand", candidates: [
      {optionId: "blocked", definitionId: definition("Administrator Drake").id, sponsorship: {requirementsMet: false, marks: {mark: "conspiracy", required: 4, available: 1}}},
      {optionId: "duplicate", definitionId: definition("Kelsey").id, sponsorship: {requirementsMet: true}},
    ]};
    expect(agent().rank(req).every(o => o.score < 0)).toBe(true);
    expect((await agent().decide(req)).command.args.optionIds).toEqual(["duplicate"]);
    req.decision.options.push({id: "none", label: "Take nothing"});
    expect((await agent().decide(req)).command.args.optionIds).toEqual(["none"]);
  });

  it("does not disclose concealed in-play prerequisites, and never treats direct entry as sponsorship", () => {
    const s = fatherSetup(); fatherSponsor(s); fatherActivate(s);
    const direct = input(s.engine);
    expect(direct.decision.cardSearch!.destination).toBe("play");
    expect(direct.decision.cardSearch!.candidates.every(c => c.sponsorship === undefined)).toBe(true);
    must(play(s.engine, HUMAN, s.agenda.id));
    const hidden = injectCard(s.engine, NARN, definition("Growth in Chaos"), "agenda"); hidden.faceDown = true;
    const first = input(s.engine);
    expect(first.decision.cardSearch!.candidates.every(c => c.sponsorship === undefined)).toBe(true);
    hidden.definitionId = definition("Servants of Order").id;
    expect(agent().rank(input(s.engine))).toEqual(agent().rank(first));
  });
});

describe("control conflict policy", () => {
  for (const name of ["Attacking Pawns", "Forced Impairment", "Sponsor Rebels", "Telepathic Scan", "Blackmail", "Psi Attack"]) {
    it(`declares ${name} for a reachable useful rival target and follows the legal target prompt`, async () => {
      const engine = startAction(), own = factionOf(engine, HUMAN);
      own.influenceRating = 12; own.appliedInfluence = 0;
      const source = injectCard(engine, HUMAN, definition(name), "hand");
      const body = injectCard(engine, HUMAN, catalog.get("fixture.human.ambassador")!, "support");
      body.printedDelta = {intrigue: 40, psi: 40};
      injectCard(engine, HUMAN, definition("Kelsey"), "support");
      const victim = injectCard(engine, NARN, definition("Administrator Drake"), "support");
      injectCard(engine, NARN, [...catalog.values()].find(c => c.primaryType === "location" && c.printedRace === "Narn")!, "support");
      engine.state.phase = "conflict"; own.conflictDeclared = false;
      engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN); engine["promptConflict"]();
      const initial = input(engine);
      const option = initial.decision.options.find(o => o.id === `declare:${source.id}`)!;
      expect(option).toBeDefined(); expect(option.targetRefs?.length).toBeGreaterThan(0);
      expect(agent().rank(initial).find(o => o.id === option.id)!.score).toBeGreaterThan(0);
      // No speculative benefit when all legal targets are unknown or unavailable.
      option.targetRefs = [];
      expect(agent().rank(initial).find(o => o.id === option.id)!.score).toBeLessThan(0);
      must(play(engine, HUMAN, `declare:${source.id}`));
      const targeting = input(engine);
      // The engine auto-resolves a singleton target without asking the controller.
      if (targeting.decision.kind === "action") {
        const conflict = engine.state.conflicts.find(c => c.cardInstanceId === source.id)!;
        expect(conflict).toBeDefined();
        if (["Attacking Pawns", "Psi Attack"].includes(name)) expect(conflict.targetCardId).toBe(victim.id);
        if (name === "Telepathic Scan") expect(conflict.targetFactionSeat).toBe(NARN);
        return;
      }
      expect(targeting.decision.sourceRef, JSON.stringify(engine.state.pending)).toBe(source.id);
      const chosen = await agent().decide(targeting);
      const selected = (chosen.command.args.optionIds as string[])[0];
      expect(targeting.decision.options.some(o => o.id === selected)).toBe(true);
      if (["Blackmail", "Psi Attack", "Forced Impairment", "Attacking Pawns"].includes(name)) expect(selected).toContain(victim.id);
      must(engine.apply(HUMAN, chosen.command));
    });
  }

  it("does not declare removal into overwhelming defense, or blank a textless friendly body", () => {
    const engine = startAction(); factionOf(engine, HUMAN).influenceRating = 12;
    const source = injectCard(engine, HUMAN, definition("Attacking Pawns"), "hand");
    const victim = injectCard(engine, NARN, definition("Administrator Drake"), "support"); victim.printedDelta.intrigue = 100;
    engine.state.phase = "conflict"; factionOf(engine, HUMAN).conflictDeclared = false;
    engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN); engine["promptConflict"]();
    expect(agent().rank(input(engine)).find(o => o.id === `declare:${source.id}`)!.score).toBeLessThan(0);
    const view = input(engine); const option = view.decision.options.find(o => o.id === `declare:${source.id}`)!;
    const card = view.observation.hand.find(c => c.viewRef === source.id)!; card.definitionId = definition("Forced Impairment").id;
    option.targetRefs = [view.observation.factions.find(f => f.seatId === HUMAN)!.ambassadorViewRef!];
    expect(agent().rank(view).find(o => o.id === option.id)!.score).toBeLessThan(0);
    const target = view.observation.cards.find(c => c.viewRef === victim.id)!; target.hidden = true; option.targetRefs = [victim.id];
    expect(agent().rank(view).find(o => o.id === option.id)!.score).toBeLessThan(0);
    // A hand-edited observation has no native Hate Crime outcome quote.
    // Keep the conservative fallback rather than guessing its global cost.
    card.definitionId = definition("Hate Crime").id; target.hidden = false; target.abilities = {intrigue: 1};
    const ourAmbassador = view.observation.cards.find(c => c.viewRef === view.observation.factions.find(f => f.seatId === HUMAN)!.ambassadorViewRef)!;
    ourAmbassador.abilities = {intrigue: 100}; ourAmbassador.rotated = false;
    expect(agent().rank(view).find(o => o.id === option.id)!.score).toBeLessThan(0);
  });
});

describe("Thought Police opposition", () => {
  it("pursues a reachable loss and majority share, conserving readiness once earned or unreachable", async () => {
    const view = startAction().project(HUMAN);
    view.cards.push({...view.cards[0], viewRef: "cop", controllerSeat: HUMAN, abilities: {psi: 6}, rotated: false, neutralized: false});
    const current = { basis: "current-phase" as const, support: 5, opposition: 0, requiredMargin: 5,
      oppositionBySeat: {} as Record<string, number>, oppositionPowerSeats: [HUMAN] };
    view.conflicts = [{id: "rival", initiatorSeat: NARN, type: "psi", faceDown: false, status: "initiated", resolveFirst: false,
      support: 0, opposition: 0, sides: {}, won: null, rewardThresholdMet: null, contested: null, currentStrength: current}];
    const pick = async () => (await agent().decide(request(view, ["oppose:cop:rival", "pass"]))).command.args.optionIds;
    expect(await pick()).toEqual(["oppose:cop:rival"]); // rival is far below victory
    current.support = 9;
    expect(await pick()).toEqual(["pass"]); // denying the reward at margin 5 is not causing a loss
    current.support = 0; current.opposition = 12;
    expect(await pick()).toEqual(["pass"]); // already losing, but cannot supply half the opposition
    current.oppositionBySeat[HUMAN] = 4;
    expect(await pick()).toEqual(["oppose:cop:rival"]); // four more reaches half
    current.oppositionBySeat[HUMAN] = 6;
    expect(await pick()).toEqual(["pass"]); // reward already covered
    current.support = 5; current.opposition = 0; current.oppositionBySeat = {}; current.oppositionPowerSeats = [];
    expect(await pick()).toEqual(["pass"]); // absent/blanked agenda
    current.oppositionPowerSeats = [HUMAN]; view.conflicts[0].faceDown = true;
    expect(await pick()).toEqual(["pass"]);
  });

  it("projects authoritative public contributions but withholds them with concealed sources", () => {
    const engine = startAction();
    injectCard(engine, HUMAN, definition("Thought Police"), "agenda");
    const source = injectCard(engine, NARN, catalog.get("fixture.conflict.diplomacy")!, "support");
    const conflict = engine["addConflict"]({origin: "card", initiatorSeat: NARN, type: "diplomacy", cardInstanceId: source.id,
      behaviorId: "conflict.diplomacy", faceDown: false, resolveFirst: false, rewardMargin: null, multiSide: false, war: false, automaticOpposition: 3});
    conflict.status = "initiated";
    const before = JSON.stringify(engine.snapshot());
    expect(engine.project(HUMAN).conflicts.find(c => c.id === conflict.id)!.currentStrength).toMatchObject({opposition: 3, oppositionBySeat: {}, oppositionPowerSeats: [HUMAN]});
    expect(JSON.stringify(engine.snapshot())).toBe(before);
    const hidden = injectCard(engine, NARN, definition("Growth in Chaos"), "agenda"); hidden.faceDown = true;
    expect(engine.project(HUMAN).conflicts.find(c => c.id === conflict.id)!.currentStrength).toBeUndefined();
  });
});
