import { expect, it } from "vitest";
import { TurnPlanningAgent } from "@b5/engine-kernel";
import { factionStatCard, factionStatSetup, statPower } from "./faction-stat-fixtures";
import { factionOf, HUMAN, NARN, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";

function setup(influence: number) {
  const match = factionStatSetup("owner:1055");
  const { engine, seat, sponsor, subject } = match;
  for (const card of Object.values(engine.state.instances)) {
    if (card.controllerSeat === HUMAN && card.zone === "hand" && card.id !== subject.id) {
      engine["moveZone"](card, "discard");
    }
  }
  seat.influenceRating = influence;
  sponsor.definitionId = "owner:731"; // Sinclair, 4 Diplomacy
  const senator = injectCard(engine, HUMAN, factionStatCard("owner:1318"), "support");
  const payer = injectCard(engine, HUMAN, factionStatCard("owner:661"), "innerCircle");
  injectCard(engine, HUMAN, factionStatCard("owner:16"), "agenda"); // A Rising Power
  const bot = new TurnPlanningAgent(engine["deps"].catalog.values());
  const request = () => {
    const packet = engine.observeWithPlanningState(HUMAN);
    return { ...packet, decision: packet.observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 192, deadlineMs: 1000 } };
  };
  const action = () => {
    engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
    engine["promptAction"](false);
    return request();
  };
  return { ...match, bot, senator, payer, request, action };
}

it.each([12, 15])("sponsors Oversight Committee to reach %i power and keeps Sinclair ready", async goal => {
  const s = setup(goal - 1);
  expect(statPower(s)).toBe(goal - 1);
  const offer = s.action();
  const option = "sponsor:" + s.subject.id;
  expect(offer.decision.options.map(o => o.id)).toContain(option);
  expect((await s.bot.decide(offer)).command.args.optionIds).toEqual([option]);
  must(play(s.engine, HUMAN, option));
  expect((await s.bot.decide(s.request())).command.args.optionIds).toEqual([s.payer.id]);
  must(play(s.engine, HUMAN, s.payer.id));
  expect(s.subject.zone).toBe("support");
  expect(s.sponsor.rotated).toBe(false);
  expect(statPower(s)).toBe(goal);
});

it("passes up a legal Committee when it gives Sinclair no power", async () => {
  const s = setup(11);
  s.engine["moveZone"](s.senator, "discard");
  const offer = s.action(), option = "sponsor:" + s.subject.id;
  expect(offer.decision.options.map(o => o.id)).toContain(option);
  expect((await s.bot.decide(offer)).command.args.optionIds).not.toEqual([option]);
});

it.each([9, 15])("preserves the normal plan at %i influence outside the milestone window", async influence => {
  const s = setup(influence);
  const offer = s.action(), option = "sponsor:" + s.subject.id;
  expect(offer.decision.options.map(o => o.id)).toContain(option);
  expect((await s.bot.decide(offer)).command.args.optionIds).not.toEqual([option]);
});

it("declines a global Senate bonus when the rival gains the same power", async () => {
  const s = setup(11);
  const rival = factionOf(s.engine, NARN);
  s.engine.state.instances[rival.ambassadorInstanceId!].definitionId = "owner:731";
  injectCard(s.engine, NARN, factionStatCard("owner:1318"), "support");
  injectCard(s.engine, NARN, factionStatCard("owner:16"), "agenda");
  const offer = s.action(), option = "sponsor:" + s.subject.id;
  expect(offer.decision.options.map(o => o.id)).toContain(option);
  expect((await s.bot.decide(offer)).command.args.optionIds).not.toEqual([option]);
});

it("accounts for a rotating sponsor and realizes the Senate bonus when that sponsor readies", async () => {
  const s = setup(14);
  s.payer.rotated = true;
  const offer = s.action(), option = "sponsor:" + s.subject.id;
  expect((await s.bot.decide(offer)).command.args.optionIds).toEqual([option]);
  must(play(s.engine, HUMAN, option));
  if (s.engine.state.pending?.kind === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
  expect(s.subject.zone).toBe("support");
  expect(s.sponsor.rotated).toBe(true);
  expect(statPower(s)).toBe(14);
  s.sponsor.rotated = false;
  expect(statPower(s)).toBe(15);
});
