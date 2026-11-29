import { expect, it, vi } from "vitest";
import { decisionCommand, HeuristicAgent, TurnPlanningAgent } from "@b5/engine-kernel";
import { homeCard, homeSetup, enterHome, HUMAN, must, play, injectCard } from "./home-assistant-fixtures";

function setup() {
  const s = homeSetup("owner:1181", homeCard("owner:332"));
  s.sponsor.definitionId = "owner:982";
  s.seat.race = "Minbari";
  for (const card of Object.values(s.engine.state.instances)) {
    if (card.ownerSeat === HUMAN && card.zone === "hand" && card.id !== s.subject.id) card.zone = "deck";
  }
  const bot = new TurnPlanningAgent(s.engine["deps"].catalog.values());
  const request = () => {
    const observation = s.engine.project(HUMAN);
    return { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
  };
  const action = () => {
    s.engine.state.cursor = s.engine["turnOrder"]().indexOf(HUMAN);
    s.engine["promptAction"](false);
    return request();
  };
  return { ...s, bot, request, action };
}

it("sets up an idle Quartermaster on Deeron and pays the host-discounted price", async () => {
  const s = setup();
  injectCard(s.engine, HUMAN, homeCard("owner:909"), "support");
  const input = s.action();
  // The rest of the turn has no competing development or participation.
  input.decision.options = input.decision.options.filter(o => ["pass", `sponsor:${s.subject.id}`].includes(o.id));
  const answer = await s.bot.decide(input);
  expect(answer.command.args.optionIds).toEqual([`sponsor:${s.subject.id}`]);
  const paid = s.seat.appliedInfluence;
  must(play(s.engine, HUMAN, `sponsor:${s.subject.id}`));
  expect(s.engine.state.pending?.kind).toBe("target");
  expect((await s.bot.decide(s.request())).command.args.optionIds).toEqual([s.host.id]);
  must(play(s.engine, HUMAN, s.host.id));
  if (s.engine.state.pending?.kind === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
  expect(s.subject.attachedTo).toBe(s.host.id);
  expect(s.seat.appliedInfluence - paid).toBe(0);
});

it("rotates the assistant only when it unlocks a fleet, then spends the grant through Neroon", async () => {
  const s = setup();
  enterHome(s);
  s.sponsor.rotated = false;
  const fleet = injectCard(s.engine, HUMAN, homeCard("owner:513"), "hand");
  const cost = s.engine["sponsorInstanceCost"](s.seat, fleet, undefined, s.sponsor.id);
  if (typeof cost !== "number") throw Error("Expected a legal fleet sponsorship");
  s.seat.influenceRating = 12;
  const price = (available: number) => { s.seat.appliedInfluence = 12 - available; return s.action(); };
  const sponsor = `sponsor:${fleet.id}`, assist = `assist:${s.host.id}:discount`;
  for (const available of [cost, cost - 2]) {
    const input = price(available);
    expect(input.decision.options.find(o => o.id === assist)?.assistant?.unlockedFleetRefs).toBeUndefined();
    expect((await s.bot.decide(input)).command.args.optionIds).not.toEqual([assist]);
  }
  const input = price(cost - 1);
  expect(input.decision.options.some(o => o.id === sponsor)).toBe(false);
  expect(input.decision.options.find(o => o.id === assist)?.assistant?.unlockedFleetRefs).toContain(fleet.id);
  expect((await s.bot.decide(input)).command.args.optionIds).toEqual([assist]);
  const turn = s.engine.state.turn, before = s.seat.appliedInfluence;
  must(play(s.engine, HUMAN, assist));
  expect((await s.bot.decide(s.action())).command.args.optionIds).toEqual([sponsor]);
  must(play(s.engine, HUMAN, sponsor));
  expect(fleet.zone).toBe("support");
  expect(s.engine.state.turn).toBe(turn);
  expect(s.seat.appliedInfluence - before).toBe(cost - 1);
});

it("keeps the sponsor and influence available when a fleet is already affordable", async () => {
  const s = setup(), fleet = injectCard(s.engine, HUMAN, homeCard("owner:513"), "hand");
  const input = s.action();
  expect(input.decision.options.some(o => o.id === `sponsor:${fleet.id}`)).toBe(true);
  // Reproduce the initial pass on seed 19 with both sponsorships still legal.
  const pass = vi.spyOn(HeuristicAgent.prototype, "choose").mockReturnValueOnce(decisionCommand(input.observation, "pass"));
  try {
    expect((await s.bot.decide(input)).command.args.optionIds).toEqual(["pass"]);
  } finally {
    pass.mockRestore();
  }
});
