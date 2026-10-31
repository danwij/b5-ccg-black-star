import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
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
  it("holds an unsupported military conflict instead of counting a location's defensive Military", async () => {
    const view = startAction().project(HUMAN);
    const definition = [...catalogMap().values()].find(card => card.behaviorRefsByRuleset[view.manifest.rulesetId] === "conflict.annex-neutral-world")!;
    const conflict = { ...view.hand[0], viewRef: "plan", primaryType: "conflict", definitionId: definition.id } as PublicCard;
    const fleet = { ...conflict, viewRef: "fleet", primaryType: "fleet", abilities: { military: 9 }, printedCost: 10 } as PublicCard;
    view.hand = [conflict, fleet];
    view.cards = [{ ...fleet, viewRef: "homeworld", primaryType: "location", controllerSeat: HUMAN, zone: "support", abilities: { military: 25 }, rotated: false, neutralized: false }];
    view.factions.find(faction => faction.seatId === HUMAN)!.availableInfluence = 10;
    expect(await choice(request(view, ["declare:plan", "decline"], "declare"))).toEqual(["decline"]);
    // Keeping the conflict preserves the reason to buy its missing participant.
    expect(await choice(request(view, ["sponsor:fleet", "pass"]))).toEqual(["sponsor:fleet"]);
    view.cards.push({ ...fleet, viewRef: "ready-fleet", controllerSeat: HUMAN, zone: "support", rotated: false, neutralized: false });
    expect(await choice(request(view, ["declare:plan", "decline"], "declare"))).toEqual(["declare:plan"]);
  });

  it("recruits beyond three fleets against a larger force and stops paying for unnecessary strength", async () => {
    const view = startAction().project(HUMAN);
    view.factions.find(faction => faction.seatId === HUMAN)!.availableInfluence = 10;
    const fleet = { ...view.hand[0], viewRef: "fleet", primaryType: "fleet", abilities: { military: 6 }, printedCost: 5 } as PublicCard;
    view.hand = [fleet];
    view.cards.push(...["first", "second", "third", "fourth", "fifth"].map(viewRef => ({ ...fleet, viewRef, controllerSeat: HUMAN, zone: "support" as const })));
    expect(await choice(request(view, ["sponsor:fleet", "pass"]))).toEqual(["pass"]);
    const enemy = { ...fleet, viewRef: "enemy", controllerSeat: NARN, zone: "support" as const, abilities: { military: 50 }, hidden: false };
    view.cards.push(enemy);
    expect(await choice(request(view, ["sponsor:fleet", "pass"]))).toEqual(["sponsor:fleet"]);
    enemy.hidden = true;
    expect(await choice(request(view, ["sponsor:fleet", "pass"]))).toEqual(["pass"]);
    enemy.hidden = false;
    view.factions.find(faction => faction.seatId === HUMAN)!.power = 20;
    expect(await choice(request(view, ["sponsor:fleet", "pass"]))).toEqual(["pass"]);
  });

  it("values the fleet that crosses a bonus threshold and discounts rewards existing support can already reach", async () => {
    const view = startAction().project(HUMAN);
    const small = { ...view.hand[0], viewRef: "small", primaryType: "fleet", abilities: { military: 2 }, printedCost: 1 } as PublicCard;
    const large = { ...small, viewRef: "large", abilities: { military: 6 }, printedCost: 5 };
    view.hand = [small, large];
    view.factions.find(faction => faction.seatId === HUMAN)!.availableInfluence = 10;
    view.conflicts = [{ id: "war", initiatorSeat: HUMAN, type: "military", faceDown: false, status: "initiated", resolveFirst: false, support: 0, opposition: 0, sides: {}, won: null, rewardThresholdMet: null, contested: null,
      currentStrength: { basis: "current-phase", support: 3, opposition: 0, requiredMargin: 1, bonusMargin: 8 } }];
    const input = request(view, ["sponsor:small", "sponsor:large", "pass"]);
    expect(await choice(input)).toEqual(["sponsor:large"]);
    const ranked = agent().rank(input), big = ranked.find(option => option.id === "sponsor:large")!;
    expect(big.factors!.currentConflictRewards).toBeGreaterThan(ranked.find(option => option.id === "sponsor:small")!.factors!.currentConflictRewards);
    expect(Object.values(big.factors!).reduce((sum, value) => sum + value, 0)).toBe(big.score);
    view.cards.push({ ...large, viewRef: "ready", controllerSeat: HUMAN, zone: "support" });
    const covered = agent().rank(request(view, ["sponsor:large", "support:ready:war", "pass"])).find(option => option.id === "sponsor:large")!;
    expect(covered.factors!.currentConflictRewards).toBe(0);
  });

  it("weighs fleet spending against available influence and the opportunity to build", () => {
    const view = startAction().project(HUMAN);
    const own = view.factions.find(faction => faction.seatId === HUMAN)!;
    const fleet = { ...view.hand[0], viewRef: "fleet", primaryType: "fleet", abilities: { military: 6 }, printedCost: 4 } as PublicCard;
    view.hand = [fleet];
    own.availableInfluence = 5;
    const rank = (ids: string[]) => agent().rank(request(view, ids)).find(option => option.id === "sponsor:fleet")!;
    const reserve = rank(["sponsor:fleet", "build", "pass"]);
    const noBuild = rank(["sponsor:fleet", "pass"]);
    expect(reserve.score).toBeLessThan(noBuild.score);
    own.availableInfluence = 12;
    expect(rank(["sponsor:fleet", "build", "pass"]).score).toBeGreaterThan(reserve.score);
    const quoted = request(view, ["sponsor:fleet", "pass"]);
    quoted.decision.options[0].sponsorshipQuotes = [{ sponsorRef: "faction", cost: 1 }];
    expect(agent().rank(quoted).find(option => option.id === "sponsor:fleet")!.score).toBeGreaterThan(rank(["sponsor:fleet", "pass"]).score);
  });

  it("values held conflict bonuses and ongoing agenda power without a fleet-count gate", () => {
    const view = startAction().project(HUMAN), definitions = [...catalogMap().values()];
    const military = definitions.find(card => card.behaviorRefsByRuleset[view.manifest.rulesetId] === "conflict.annex-neutral-world")!;
    const agenda = definitions.find(card => getBehavior(card.behaviorRefsByRuleset[view.manifest.rulesetId])?.agenda?.powerPerReadyFleetUnmodifiedAbove !== undefined)!;
    const definition = definitions.find(card => card.primaryType === "fleet" && (card.printedAbilities.military ?? 0) > 4)!;
    const fleet = { ...view.hand[0], viewRef: "fleet", definitionId: definition.id, primaryType: "fleet", abilities: { military: 6 }, printedCost: 3 } as PublicCard;
    view.hand = [fleet, { ...fleet, viewRef: "conflict", definitionId: military.id, primaryType: "conflict" }];
    view.cards.push({ ...fleet, viewRef: "existing", controllerSeat: HUMAN, zone: "support", abilities: { military: 5 } });
    const score = () => agent().rank(request(view, ["sponsor:fleet", "pass"])).find(option => option.id === "sponsor:fleet")!;
    const planned = score();
    expect(planned.factors!.plannedConflictRewards).toBeGreaterThan(0);
    view.cards.push({ ...fleet, viewRef: "agenda", definitionId: agenda.id, controllerSeat: HUMAN, primaryType: "agenda", zone: "agenda" });
    expect(score().factors!.agendaPower).toBeGreaterThan(0);
    expect(score().score).toBeGreaterThan(planned.score);
  });

  it("can prefer an urgent reward-reaching fleet over building, while otherwise developing influence", async () => {
    const view = startAction().project(HUMAN), own = view.factions.find(faction => faction.seatId === HUMAN)!;
    own.influenceRating = 6; own.availableInfluence = 10;
    const fleet = { ...view.hand[0], viewRef: "fleet", primaryType: "fleet", abilities: { military: 6 }, printedCost: 5 } as PublicCard;
    view.hand = [fleet];
    const ids = ["sponsor:fleet", "build", "pass"];
    expect(await choice(request(view, ids))).toEqual(["build"]);
    view.conflicts = [{ id: "war", initiatorSeat: HUMAN, type: "military", faceDown: false, status: "initiated", resolveFirst: false, support: 0, opposition: 0, sides: {}, won: null, rewardThresholdMet: null, contested: null,
      currentStrength: { basis: "current-phase", support: 0, opposition: 0, requiredMargin: 1, bonusMargin: 6 } }];
    expect(await choice(request(view, ids))).toEqual(["sponsor:fleet"]);
  });

  it.each(["conflict.border-raid", "conflict.show-the-colors", "conflict.saber-rattling"])("recognizes military income outside simple onWin effects: %s", async behaviorId => {
    const view = startAction().project(HUMAN);
    const definition = [...catalogMap().values()].find(card => card.behaviorRefsByRuleset[view.manifest.rulesetId] === behaviorId)!;
    const fleet = { ...view.hand[0], viewRef: "fleet", primaryType: "fleet", abilities: { military: 8 }, printedCost: 5 } as PublicCard;
    view.hand = [fleet, { ...fleet, viewRef: "conflict", primaryType: "conflict", definitionId: definition.id }];
    const ranked = agent().rank(request(view, ["sponsor:fleet", "pass"]));
    expect(ranked.find(option => option.id === "sponsor:fleet")!.factors!.plannedConflictRewards).toBeGreaterThan(0);
    view.cards = [{ ...fleet, viewRef: "ready", controllerSeat: HUMAN, zone: "support", rotated: false, neutralized: false }];
    expect(await choice(request(view, ["declare:conflict", "decline"], "declare"))).toEqual(["declare:conflict"]);
  });

  it("considers favorable fleet attacks but prefers useful support and avoids unknown combat", async () => {
    const view = startAction().project(HUMAN);
    const fleet = { ...view.cards[0], viewRef: "attacker", primaryType: "fleet", controllerSeat: HUMAN, abilities: { military: 8 }, neutralized: false, hidden: false } as PublicCard;
    const target = { ...fleet, viewRef: "target", controllerSeat: NARN, abilities: { military: 3 } };
    view.cards.push(fleet, target);
    view.conflicts = [{ id: "war", initiatorSeat: HUMAN, type: "military", faceDown: false, status: "initiated", resolveFirst: false, support: 0, opposition: 3, sides: {}, won: null, rewardThresholdMet: null, contested: null,
      currentStrength: { basis: "current-phase", support: 0, opposition: 3, requiredMargin: 1 } }];
    const attack = "attack:attacker:target:war";
    expect(await choice(request(view, [attack, "pass"]))).toEqual([attack]);
    expect(await choice(request(view, [attack, "support:attacker:war", "pass"]))).toEqual(["support:attacker:war"]);
    target.abilities.military = 6;
    expect(await choice(request(view, [attack, "pass"]))).toEqual(["pass"]);
    target.abilities.military = 3;
    target.hidden = true;
    expect(await choice(request(view, [attack, "pass"]))).toEqual(["pass"]);
    target.hidden = false;
    expect(await choice(request(view, ["attack:attacker:target:special", "pass"]))).toEqual(["pass"]);
    view.conflicts[0].initiatorSeat = NARN;
    view.factions.find(faction => faction.seatId === NARN)!.power = 10;
    expect(await choice(request(view, [attack, "pass"]))).toEqual(["pass"]);
    view.factions.find(faction => faction.seatId === NARN)!.power = 19;
    expect(await choice(request(view, [attack, "pass"]))).toEqual([attack]);
  });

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
