import {describe, expect, it} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {HeuristicAgent, type Engine} from "@b5/engine-kernel";
import {startAction, HUMAN, NARN, factionOf, must, play} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {conflictFor} from "./passive-wave-fixtures";
import {exportPublicWorld, restorePublicWorld} from "../../engine-kernel/src/public-world-state";

const catalog = catalogMap();
const definition = (name: string) => [...catalog.values()].find(card => card.name === name)!;
function setup() {
  const engine = startAction(), seat = factionOf(engine, HUMAN);
  seat.race = "Non-Aligned"; seat.influenceRating = 12; seat.appliedInfluence = 0;
  const leader = engine.state.instances[seat.ambassadorInstanceId!];
  leader.definitionId = definition("Kalika Qwal'mizra").id;
  const assistant = injectCard(engine, HUMAN, definition("Fashar"), "support");
  const species = injectCard(engine, HUMAN, definition("Kullenbrak"), "innerCircle");
  const supporting = injectCard(engine, HUMAN, definition("Lethke Zum Bartrado"), "support");
  const foreign = injectCard(engine, NARN, definition("Vizak"), "innerCircle");
  return {engine, seat, leader, assistant, species, supporting, foreign};
}
function input(engine: Engine) {
  const observation = engine.project(HUMAN);
  return {observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: {maxSteps: 1, deadlineMs: 1000}};
}
function action(engine: Engine) {
  engine.state.phase = "action"; engine.state.passMarks = [];
  engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
  engine["promptAction"](false);
  return input(engine);
}
function option(s: ReturnType<typeof setup>, target = s.species, mode = "abilities") {
  return action(s.engine).decision.options.find(o => o.id.startsWith(`assist:${s.assistant.id}:${mode}`) && o.assistant?.ambassadorRef === target.id)!;
}
function ability(engine: Engine, id: string, name: "diplomacy" | "intrigue" = "diplomacy") {
  return engine.project(HUMAN).cards.find(card => card.viewRef === id)!.abilities![name] ?? 0;
}

describe("R1 p27: Non-Aligned assistance within the same faction", () => {
  it("offers the faction leader and other own Species Ambassadors, including supporting characters", () => {
    const s = setup(), offered = action(s.engine).decision.options.filter(o => o.id.startsWith(`assist:${s.assistant.id}:`));
    expect(new Set(offered.map(o => o.assistant!.ambassadorRef))).toEqual(new Set([s.leader.id, s.species.id, s.supporting.id]));
    expect(offered).toHaveLength(6);
    expect(offered.some(o => o.id === `assist:${s.assistant.id}:abilities`)).toBe(true);
    expect(offered.find(o => o.assistant!.ambassadorRef === s.species.id)!.label).toContain("Kullenbrak");
    expect(s.seat.ambassadorInstanceId).toBe(s.leader.id);
  });

  it("applies Fashar's bonus only to the chosen supporting Species Ambassador and replays identically", () => {
    const s = setup(), chosen = option(s, s.supporting);
    const base = ability(s.engine, s.supporting.id), leaderBase = ability(s.engine, s.leader.id);
    const before = s.engine.snapshot(), command = {matchId: s.engine.state.matchId, commandId: "na-assist-replay", expectedVersion: s.engine.state.version,
      kind: "submitChoice", args: {decisionId: s.engine.state.pending!.decisionId, optionIds: [chosen.id]}};
    must(s.engine.apply(HUMAN, command));
    expect(ability(s.engine, s.supporting.id)).toBe(base + 2);
    expect(ability(s.engine, s.leader.id)).toBe(leaderBase);
    expect(s.assistant.rotated).toBe(true);
    const after = s.engine.snapshot(); s.engine.restore(before); must(s.engine.apply(HUMAN, command));
    expect(s.engine.snapshot()).toEqual(after);
    expect(factionOf(s.engine, HUMAN).ambassadorInstanceId).toBe(s.leader.id);
  });

  it.each(["control", "departure", "generation", "title"])("revalidates a %s change before rotating or granting a bonus", change => {
    const s = setup(), chosen = option(s);
    if (change === "control") s.species.controllerSeat = NARN;
    if (change === "departure") s.species.zone = "discard";
    if (change === "generation") s.species.entryGeneration++;
    if (change === "title") s.species.suppressedBoldTraits = [...definition("Kullenbrak").boldTraits, "Species Ambassador"];
    const before = s.engine.snapshot();
    expect(play(s.engine, HUMAN, chosen.id).ok).toBe(false);
    expect({...s.engine.snapshot(), receipts: before.receipts}).toEqual(before);
  });

  it("does not borrow another faction's Non-Aligned assistant or use the exception for another faction race", () => {
    const s = setup(); factionOf(s.engine, NARN).race = "Non-Aligned";
    expect(s.engine["canAssist"](NARN, s.assistant)).toBe(false);
    s.assistant.controllerSeat = NARN;
    expect(action(s.engine).decision.options.some(o => o.id.startsWith(`assist:${s.assistant.id}:`))).toBe(false);
    s.assistant.controllerSeat = HUMAN; s.seat.race = "Human";
    expect(action(s.engine).decision.options.some(o => o.id.startsWith(`assist:${s.assistant.id}:`))).toBe(false);
  });

  it("limits the discount to the chosen species sponsor and consumes it on that sponsorship", () => {
    const s = setup(), recruit = injectCard(s.engine, HUMAN, definition("Human Agent"), "hand");
    const base = s.engine["sponsorCost"](s.seat, definition("Human Agent"), undefined, s.species.id);
    const leaderBase = s.engine["sponsorCost"](s.seat, definition("Human Agent"), undefined, s.leader.id);
    const factionBase = s.engine["sponsorCost"](s.seat, definition("Human Agent"), undefined, "faction");
    must(play(s.engine, HUMAN, option(s, s.species, "discount").id));
    expect(s.engine["sponsorCost"](s.seat, definition("Human Agent"), undefined, s.species.id)).toBe(Number(base) - 1);
    expect(s.engine["sponsorCost"](s.seat, definition("Human Agent"), undefined, s.leader.id)).toBe(leaderBase);
    expect(s.engine["sponsorCost"](s.seat, definition("Human Agent"), undefined, "faction")).toBe(factionBase);
    const world = exportPublicWorld(s.engine.state);
    expect(world.factions.find(f => f.seatId === HUMAN)!.assistantDiscounts[0].anySponsor).toBe(true);
    s.seat.assistantDiscounts = []; restorePublicWorld(s.engine.state, world);
    expect(s.engine["sponsorCost"](s.seat, definition("Human Agent"), undefined, s.species.id)).toBe(Number(base) - 1);
    const saved = s.engine.snapshot(); s.engine.restore(saved);
    action(s.engine); must(play(s.engine, HUMAN, `sponsor:${recruit.id}`));
    expect(s.engine.state.pending?.resume.flow).toBe("sponsor-pick");
    const quote = input(s.engine).decision.options.find(o => o.id === s.species.id)!;
    expect(quote.influenceCost).toBe(Number(base) - 1);
    const applied = factionOf(s.engine, HUMAN).appliedInfluence;
    must(play(s.engine, HUMAN, s.species.id));
    expect(factionOf(s.engine, HUMAN).appliedInfluence - applied).toBe(Number(base) - 1);
    expect(factionOf(s.engine, HUMAN).assistantDiscounts?.some(g => g.ambassadorId === s.species.id && !g.consumed)).toBe(false);
    expect(s.engine["assistantSponsorshipDiscount"](factionOf(s.engine,HUMAN),s.species.id)).toBe(0);
    expect(s.engine.state.instances[recruit.id].zone).toBe("support");
  });

  it("lets the computer choose the species recipient that closes an Intrigue deficit", async () => {
    const s = setup(), conflict = conflictFor(s.engine, s.foreign.id, "intrigue");
    conflict.commitments = []; conflict.automaticOpposition = 3;
    const agent = new HeuristicAgent(catalog.values()), offered = action(s.engine);
    const chosen = offered.decision.options.find(o => o.id.startsWith(`assist:${s.assistant.id}:abilities:`) && o.assistant?.ambassadorRef === s.species.id)!;
    const before = s.engine.snapshot(), ranked = agent.rank(offered);
    expect(ranked[0].id).toBe(chosen.id);
    injectCard(s.engine, NARN, definition("Meditation"), "hand"); s.engine.state.deckOrder[NARN].reverse();
    expect(agent.rank(input(s.engine))).toEqual(ranked);
    s.engine.restore(before);
    const decision = await agent.decide(input(s.engine));
    must(s.engine.apply(HUMAN, {...decision.command, matchId: s.engine.state.matchId}));
    expect(ability(s.engine, s.species.id, "intrigue")).toBe(4);
    action(s.engine);
    const participation = await agent.decide(input(s.engine));
    expect(participation.command.args.optionIds).toEqual([`support:${s.species.id}:${conflict.id}`]);
    must(s.engine.apply(HUMAN, {...participation.command, matchId: s.engine.state.matchId}));
  });

  it("lets the computer arrange and use a cheaper sponsorship by a non-leader Species Ambassador", async () => {
    const s = setup(), recruit = injectCard(s.engine, HUMAN, definition("Human Agent"), "hand");
    s.leader.rotated = true;
    injectCard(s.engine, HUMAN, catalog.get("fixture.human.diplomat")!, "innerCircle");
    const agent = new HeuristicAgent(catalog.values());
    action(s.engine);
    // Isolate this recruitment opportunity from unrelated build/promote actions.
    s.engine.state.pending!.options = s.engine.state.pending!.options.filter(o =>
      o.id === "pass" || o.id === `sponsor:${recruit.id}` || o.id.startsWith(`assist:${s.assistant.id}:`));
    const expected = input(s.engine).decision.options.find(o => o.id.startsWith(`assist:${s.assistant.id}:discount:`) && o.assistant?.ambassadorRef === s.species.id)!;
    const choice = await agent.decide(input(s.engine));
    expect(choice.command.args.optionIds).toEqual([expected.id]);
    must(s.engine.apply(HUMAN, {...choice.command, matchId: s.engine.state.matchId}));
    action(s.engine); must(play(s.engine, HUMAN, `sponsor:${recruit.id}`));
    const sponsor = await agent.decide(input(s.engine));
    expect(sponsor.command.args.optionIds).toEqual([s.species.id]);
    must(s.engine.apply(HUMAN, {...sponsor.command, matchId: s.engine.state.matchId}));
    expect(s.engine.state.instances[recruit.id].zone).toBe("support");
  });
});
