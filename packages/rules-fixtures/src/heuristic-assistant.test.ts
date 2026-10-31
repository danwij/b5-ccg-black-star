import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HeuristicAgent, LegalPassAgent } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, command, must, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";

function setup(conflict = false) {
  const engine = startAction(conflict ? { humanThird: "fixture.conflict.diplomacy", declareHuman: true } : undefined);
  const assistant = cards(engine.state, HUMAN, "fixture.human.diplomat")[0];
  assistant.definitionId = "owner:1437"; assistant.zone = "support"; assistant.faceDown = false;
  const ambassador = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
  const seat = engine.state.factions.find(seat => seat.seatId === HUMAN)!;
  seat.influenceRating = 10;
  const recruit = Object.values(engine.state.instances).find(card => card.ownerSeat === HUMAN && card.definitionId === "fixture.human.diplomat" && card.zone === "deck")!;
  recruit.zone = "hand";
  engine["promptAction"](false);
  return { engine, assistant, ambassador, recruit, seat };
}
function input(engine: ReturnType<typeof setup>["engine"], seat = HUMAN) {
  const observation = engine.project(seat);
  return { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
}
const policy = () => new HeuristicAgent(catalogMap().values());
async function act(engine: ReturnType<typeof setup>["engine"], agent = policy()) {
  const seat = engine.state.pending!.chooserSeat;
  const answer = await (seat === HUMAN ? agent : new LegalPassAgent()).decide(input(engine, seat));
  must(command(engine, seat, "submitChoice", answer.command.args));
  return answer.command.args.optionIds as string[];
}

describe("assistant planning", () => {
  it("uses Susan's discount and then chooses the cheaper ambassador over faction sponsorship", async () => {
    const { engine, assistant, ambassador, recruit, seat } = setup();
    injectCard(engine, HUMAN, [...catalogMap().values()].find(card => card.behaviorRefsByRuleset["published-original-v1"] === "agenda.build-infrastructure")!, "agenda");
    engine["promptAction"](false);
    const before = engine.snapshot(), first = await policy().decide(input(engine));
    expect(engine.snapshot()).toEqual(before);
    expect(first.command.args.optionIds).toEqual([`assist:${assistant.id}:discount`]);
    must(command(engine, HUMAN, "submitChoice", first.command.args));
    for (let i = 0; i < 8 && engine.state.pending?.kind !== "sponsor-pick"; i++) await act(engine);
    expect(engine.state.pending?.kind).toBe("sponsor-pick");
    const request = input(engine), quotes = request.decision.options;
    const faction = quotes.find(option => option.id === "faction")!;
    const ambassadorQuote = quotes.find(option => option.id === ambassador.id)!;
    expect(ambassadorQuote.influenceCost).toBe(faction.influenceCost! - 1);
    const applied = seat.appliedInfluence, saved = engine.snapshot();
    engine.restore(saved);
    expect(await act(engine)).toEqual([ambassador.id]);
    expect(engine.state.instances[recruit.id].zone).toBe("support");
    expect(engine.state.factions.find(seat => seat.seatId === HUMAN)!.appliedInfluence - applied).toBe(ambassadorQuote.influenceCost);
  });

  it("prefers direct participation when ordinary assistance offers no greater strength", async () => {
    const { engine, assistant } = setup(true);
    const request = input(engine), conflict = request.observation.conflicts[0];
    conflict.currentStrength!.requiredMargin = 1;
    request.decision.options = request.decision.options.filter(option => option.id === "pass" || option.id.startsWith("assist:") || option.id === `support:${assistant.id}:${conflict.id}`);
    expect((await policy().decide(request)).command.args.optionIds).toEqual([`support:${assistant.id}:${conflict.id}`]);
  });

  it("uses improved assistance when it reaches a margin direct participation cannot", async () => {
    const { engine, assistant, ambassador } = setup(true);
    const dedicated = injectCard(engine, HUMAN, catalogMap().get("owner:324")!, "support");
    dedicated.attachedTo = assistant.id;
    const base = engine.project(HUMAN).cards.find(card => card.viewRef === ambassador.id)!.abilities!.diplomacy!;
    engine.state.conflicts[0].rewardMargin = base + 2;
    engine["promptAction"](false);
    const preview = input(engine).decision.options.find(option => option.id === `assist:${assistant.id}:abilities`)!.assistant!;
    expect(preview.abilityBonuses.diplomacy).toBe(2);
    expect(await act(engine)).toEqual([`assist:${assistant.id}:abilities`]);
    expect(engine.project(HUMAN).cards.find(card => card.viewRef === ambassador.id)!.abilities!.diplomacy).toBe(base + 2);
  });

  it("does not spend the assistant discount without an offered useful saving", () => {
    const { engine, assistant } = setup();
    const request = input(engine);
    request.decision.options = request.decision.options.filter(option => !option.id.startsWith("sponsor:"));
    expect(policy().rank(request).find(option => option.id === `assist:${assistant.id}:discount`)!.score).toBeLessThan(0);
  });

  it("retains both characters when they are needed for an unresolved conflict", () => {
    const { engine, assistant } = setup(true);
    engine.state.conflicts[0].rewardMargin = 10; engine["promptAction"](false);
    expect(policy().rank(input(engine)).find(option => option.id === `assist:${assistant.id}:discount`)!.score).toBeLessThan(0);
  });

  it("preserves faction sponsorship on equal prices", async () => {
    const { engine, ambassador } = setup();
    const request = input(engine);
    request.decision.kind = "sponsor-pick";
    request.decision.options = [{ id: ambassador.id, label: "ignored", influenceCost: 3 }, { id: "faction", label: "ignored", influenceCost: 3 }];
    expect((await policy().decide(request)).command.args.optionIds).toEqual(["faction"]);
  });

  it("is invariant under hidden opponent hand and deck order changes", () => {
    const { engine } = setup();
    const before = input(engine);
    Object.values(engine.state.instances).find(card => card.ownerSeat === NARN && card.zone === "hand")!.definitionId = "fixture.event.power";
    engine.state.deckOrder[NARN].reverse();
    engine["promptAction"](false);
    expect(policy().rank(input(engine))).toEqual(policy().rank(before));
  });
});
