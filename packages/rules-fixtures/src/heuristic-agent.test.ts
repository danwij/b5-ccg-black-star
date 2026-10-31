import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HeuristicAgent, runSeatAgents, LegalPassAgent } from "@b5/engine-kernel";
import type { LegalDecisionDescription, PublicCard, SeatObservation } from "@b5/rules-api";
import { HUMAN, NARN, startAction } from "./helpers";

const agent = () => new HeuristicAgent(catalogMap().values());
function request(view: SeatObservation, ids: string[], kind = "action", min = 1, max = 1) {
  const decision: LegalDecisionDescription = { decisionId: "heuristic-test", chooserSeat: HUMAN, kind, min, max, optional: min === 0, prompt: "Choose", options: ids.map(id => ({ id, label: "Labels are not policy inputs" })) };
  view.pending = { decisionId: decision.decisionId, chooserSeat: HUMAN, youAreChooser: true, publicPrompt: "Choose", decision };
  return { observation: view, decision, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
}
const choice = async (input: ReturnType<typeof request>) => (await agent().decide(input)).command.args.optionIds;

describe("heuristic player", () => {
  it("develops influence rather than spending an early action passing", async () => {
    const view = startAction().project(HUMAN);
    expect(await choice(request(view, ["pass", "build"]))).toEqual(["build"]);
  });

  it("preserves a visible winning lead rather than rotating another character", async () => {
    const view = startAction().project(HUMAN);
    view.factions.find(faction => faction.seatId === HUMAN)!.power = 20;
    expect(await choice(request(view, ["build", "pass"]))).toEqual(["pass"]);
  });

  it("does not treat 20 power as a standard win during the Shadow War", async () => {
    const view = startAction().project(HUMAN);
    view.globals.shadowWar = true;
    view.factions.find(faction => faction.seatId === HUMAN)!.power = 20;
    view.factions.find(faction => faction.seatId === NARN)!.power = 15;
    expect(await choice(request(view, ["build", "pass"]))).toEqual(["build"]);
  });

  it("prefers useful affordable recruitment over an equally useful expensive body", async () => {
    const view = startAction().project(HUMAN);
    const cheap = { ...view.hand[0], viewRef: "cheap", primaryType: "character", abilities: { diplomacy: 4 }, printedCost: 3 } as PublicCard;
    view.hand = [cheap, { ...cheap, viewRef: "expensive", printedCost: 10 }];
    expect(await choice(request(view, ["sponsor:expensive", "pass", "sponsor:cheap"]))).toEqual(["sponsor:cheap"]);
  });

  it("does not replace an existing agenda just to use another card", async () => {
    const view = startAction().project(HUMAN);
    view.cards.push({ ...view.hand[0], viewRef: "active", controllerSeat: HUMAN, zone: "agenda", primaryType: "agenda", definitionId: "owner:16" });
    view.hand.push({ ...view.hand[0], viewRef: "replacement", primaryType: "agenda", definitionId: "owner:176" });
    expect(await choice(request(view, ["sponsor:replacement", "pass"]))).toEqual(["pass"]);
  });

  it("supports its own losing conflict, but preserves readiness once ahead", async () => {
    const view = startAction().project(HUMAN);
    const participant = { ...view.cards[0], viewRef: "participant", controllerSeat: HUMAN, abilities: { diplomacy: 4 } };
    view.cards.push(participant);
    view.conflicts = [{ id: "conflict", initiatorSeat: HUMAN, type: "diplomacy", faceDown: false, status: "initiated", resolveFirst: false, support: 0, opposition: 3, sides: {}, won: null, rewardThresholdMet: null, contested: null }];
    view.conflicts[0].currentStrength = { basis: "current-phase", support: 0, opposition: 3, requiredMargin: 1 };
    expect(await choice(request(view, ["pass", "support:participant:conflict"]))).toEqual(["support:participant:conflict"]);
    view.conflicts[0].currentStrength.support = 4;
    expect(await choice(request(view, ["support:participant:conflict", "pass"]))).toEqual(["pass"]);
  });

  it("does not spend participants helping a near-victory rival", async () => {
    const view = startAction().project(HUMAN);
    view.factions.find(faction => faction.seatId === NARN)!.power = 19;
    view.cards.push({ ...view.cards[0], viewRef: "participant", abilities: { diplomacy: 4 } });
    view.conflicts = [{ id: "conflict", initiatorSeat: NARN, type: "diplomacy", faceDown: false, status: "initiated", resolveFirst: false, support: 3, opposition: 0, sides: {}, won: null, rewardThresholdMet: null, contested: null }];
    view.conflicts[0].currentStrength = { basis: "current-phase", support: 3, opposition: 0, requiredMargin: 1 };
    expect(await choice(request(view, ["support:participant:conflict", "pass", "oppose:participant:conflict"]))).toEqual(["oppose:participant:conflict"]);
  });

  it("preserves a small remaining deck instead of buying to exhaustion", async () => {
    const view = startAction().project(HUMAN);
    view.deckCounts[HUMAN] = 4;
    expect(await choice(request(view, ["buy", "decline"], "buy"))).toEqual(["decline"]);
    view.deckCounts[HUMAN] = 20;
    expect(await choice(request(view, ["decline", "buy"], "buy"))).toEqual(["buy"]);
  });

  it("retains required cardinality for unmodeled nested choices", async () => {
    const view = startAction().project(HUMAN);
    expect(await choice(request(view, ["one", "two", "three"], "unknown-choice", 2, 2))).toEqual(["one", "two"]);
    expect(await choice(request(view, [], "unknown-choice", 0, 0))).toEqual([]);
  });

  it("recognizes treaty rewards through behavior metadata without a deck-specific card list", async () => {
    const view = startAction().project(HUMAN);
    view.hand.push({ ...view.hand[0], viewRef: "treaty", definitionId: "owner:1553", primaryType: "conflict" });
    expect(await choice(request(view, ["decline", "declare:treaty"], "declare"))).toEqual(["declare:treaty"]);
  });

  it("saves a temporary power boost until it can reach a visible winning total", async () => {
    const view = startAction().project(HUMAN);
    view.hand.push({ ...view.hand[0], viewRef: "boost", definitionId: "fixture.event.power", primaryType: "event" });
    expect(await choice(request(view, ["play:boost", "pass"]))).toEqual(["pass"]);
    view.factions.find(faction => faction.seatId === HUMAN)!.power = 19;
    expect(await choice(request(view, ["pass", "play:boost"]))).toEqual(["play:boost"]);
    view.globals.shadowWar = true;
    view.factions.find(faction => faction.seatId === NARN)!.power = 15;
    expect(await choice(request(view, ["play:boost", "pass"]))).toEqual(["pass"]);
  });

  it("leaves the observation untouched when ranking and choosing", async () => {
    const input = request(startAction().project(HUMAN), ["pass", "build"]), before = structuredClone(input);
    const policy = agent();
    const ranked = policy.rank(input);
    expect(ranked[0].reason.length).toBeGreaterThan(0);
    await policy.decide(input);
    expect(input).toEqual(before);
  });

  it("has identical choices when actual opponent hand identities differ", async () => {
    const a = startAction(), b = startAction();
    Object.values(b.state.instances).find(card => card.ownerSeat === NARN && card.zone === "hand")!.definitionId = "fixture.event.power";
    expect(a.project(HUMAN)).toEqual(b.project(HUMAN));
    expect(await choice(request(a.project(HUMAN), ["pass", "build"]))).toEqual(await choice(request(b.project(HUMAN), ["pass", "build"])));
  });

  it("rejects a rules profile for which it has no strategic support", async () => {
    const view = startAction().project(HUMAN);
    view.manifest.rulesetId = "future-profile";
    await expect(choice(request(view, ["pass"]))).rejects.toThrow("published-original-v1");
  });

  it("uses normal commands to grow influence in a live engine", async () => {
    const engine = startAction(), before = engine.project(HUMAN).factions.find(faction => faction.seatId === HUMAN)!.influenceRating;
    const report = await runSeatAgents(engine, { [HUMAN]: agent(), [NARN]: new LegalPassAgent() }, { maxSteps: 1, deadlineMs: 1000 }, 12);
    expect(report.decisions).toBe(12);
    expect(engine.project(HUMAN).factions.find(faction => faction.seatId === HUMAN)!.influenceRating).toBeGreaterThan(before);
  });
});
