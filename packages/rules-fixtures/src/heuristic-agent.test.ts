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
  it("defers income-development declarations below ten even with an income-rich submitted deck", async () => {
    const view = startAction().project(HUMAN), own = view.factions.find(f => f.seatId === HUMAN)!;
    view.hand = [{ ...view.hand[0], viewRef: "income", definitionId: "owner:39", primaryType: "conflict" }];
    view.cards.push({ ...view.cards[0], viewRef: "diplomat", controllerSeat: HUMAN, zone: "support", rotated: false, neutralized: false, abilities: { diplomacy: 30 } });
    own.influenceRating = 8;
    view.ownDeckList = { factionRace: own.race, cards: [
      { definitionId: "owner:39", count: 3 }, { definitionId: "owner:38", count: 3 },
      { definitionId: "owner:1553", count: 3 }, { definitionId: "owner:1473", count: 3 },
      { definitionId: "owner:660", count: 3 },
    ] };
    const input = request(view, ["declare:income", "decline"], "declare");
    expect(await choice(input)).toEqual(["decline"]);
    view.ownDeckList = { factionRace: own.race, cards: [{ definitionId: "owner:39", count: 1 }, { definitionId: "owner:660", count: 3 }] };
    expect(await choice(input)).toEqual(["decline"]);
    delete view.ownDeckList;
    expect(await choice(input)).toEqual(["decline"]);
    own.influenceRating=10;own.availableInfluence=10;own.power=10;
    expect(await choice(input)).toEqual(["declare:income"]);
  });

  it("prepares a favorable war for a military deck and follows through on the target", async () => {
    const view = startAction().project(HUMAN), own = view.factions.find(f => f.seatId === HUMAN)!;
    const rival = view.factions.find(f => f.seatId === NARN)!;
    const definition = (behavior: string) => [...catalogMap().values()].find(c => c.behaviorRefsByRuleset[view.manifest.rulesetId] === behavior)!.id;
    const raid = { ...view.hand[0], viewRef: "raid", definitionId: definition("conflict.border-raid"), primaryType: "conflict" } as PublicCard;
    const war = { ...raid, viewRef: "war-event", definitionId: definition("event.declaration-of-war"), primaryType: "event" } as PublicCard;
    view.hand = [raid, war];
    view.ownDeckList = { factionRace: own.race, cards: [
      { definitionId: "owner:512", count: 3 }, { definitionId: "owner:650", count: 3 },
      { definitionId: definition("agenda.total-war"), count: 2 }, { definitionId: war.definitionId!, count: 3 },
    ] };
    own.influenceRating = 4; own.power = 4; rival.power = 4;
    const fleet = { ...raid, viewRef: "fleet", primaryType: "fleet", controllerSeat: HUMAN, zone: "support", rotated: false, neutralized: false, abilities: { military: 15 } } as PublicCard;
    view.cards.push(fleet);
    view.tensions = [{ from: own.race, to: rival.race, value: 4 }];
    expect(await choice(request(view, ["declare:raid", "decline"], "declare"))).toEqual(["declare:raid"]);
    delete view.ownDeckList;
    expect(await choice(request(view, ["declare:raid", "decline"], "declare"))).toEqual(["decline"]);
    rival.power = 10; // Containing an advancing rival is independently useful.
    expect(await choice(request(view, ["declare:raid", "decline"], "declare"))).toEqual(["declare:raid"]);
    view.tensions[0].value = 3;
    expect(await choice(request(view, ["declare:raid", "decline"], "declare"))).toEqual(["decline"]);
    view.tensions[0].value = 5;
    expect(await choice(request(view, ["play:war-event", "build", "pass"]))).toEqual(["play:war-event"]);
    const target = request(view, [`seat:${NARN}`], "target"); target.decision.sourceRef = war.viewRef;
    expect(agent().rank(target)[0].score).toBeGreaterThan(0);
    fleet.hidden = true;
    expect(await choice(request(view, ["play:war-event", "build", "pass"]))).toEqual(["build"]);
    fleet.hidden = false; fleet.abilities = { military: 2 };
    expect(await choice(request(view, ["play:war-event", "build", "pass"]))).toEqual(["build"]);
  });

  it("projects only the owner's frozen submitted composition, independent of draw order and restarts", () => {
    const engine = startAction();
    const original = engine.project(HUMAN).ownDeckList!;
    expect(original.cards.length).toBeGreaterThan(0);
    expect(engine.project(NARN).ownDeckList!.factionRace).toBe("Narn");
    expect(engine.project("spectator").ownDeckList).toBeUndefined();
    engine.state.deckOrder[HUMAN].reverse();
    engine.restore(engine.snapshot());
    expect(engine.project(HUMAN).ownDeckList).toEqual(original);
    original.cards[0].count = 99;
    expect(engine.project(HUMAN).ownDeckList!.cards[0].count).not.toBe(99);
    delete engine.state.submittedDeckLists;
    expect(engine.project(HUMAN).ownDeckList).toBeUndefined();
  });

  it("saves income conflicts below ten even with ample spending capacity and strength", async () => {
    const view = startAction().project(HUMAN), own = view.factions.find(f => f.seatId === HUMAN)!;
    view.hand.push({ ...view.hand[0], viewRef: "income", definitionId: "owner:39", primaryType: "conflict" });
    view.cards.push({ ...view.cards[0], viewRef: "diplomat", controllerSeat: HUMAN, zone: "support", rotated: false, neutralized: false, abilities: { diplomacy: 30 } });
    own.availableInfluence = 20;
    for (const rating of [4, 8, 9]) {
      own.influenceRating = rating;
      const input = request(view, ["declare:income", "decline"], "declare");
      expect(await choice(input)).toEqual(["decline"]);
      expect(agent().rank(input).find(o => o.id === "declare:income")!.factors!.earlyIncomeConservation).toBeLessThan(0);
    }
    own.influenceRating = 10;
    expect(await choice(request(view, ["declare:income", "decline"], "declare"))).toEqual(["declare:income"]);
  });

  it("can spend an early income conflict for a plausible finish, but not merely to tie a rival", async () => {
    const view = startAction().project(HUMAN), own = view.factions.find(f => f.seatId === HUMAN)!;
    view.hand.push({ ...view.hand[0], viewRef: "income", definitionId: "owner:39", primaryType: "conflict" });
    own.influenceRating = 9;
    own.power = view.manifest.victoryPower - 1;
    expect(await choice(request(view, ["declare:income", "decline"], "declare"))).toEqual(["declare:income"]);
    view.factions.find(f => f.seatId === NARN)!.power = view.manifest.victoryPower;
    expect(await choice(request(view, ["declare:income", "decline"], "declare"))).toEqual(["decline"]);
  });

  it("allows early income for a new agenda power mark but not redundant marks", async () => {
    const view = startAction().project(HUMAN), own = view.factions.find(f => f.seatId === HUMAN)!;
    const definition = [...catalogMap().values()].find(card => card.behaviorRefsByRuleset[view.manifest.rulesetId] === "agenda.as-it-was-meant-to-be")!;
    view.hand.push({ ...view.hand[0], viewRef: "income", definitionId: "owner:39", primaryType: "conflict" });
    view.cards.push({ ...view.cards[0], viewRef: "agenda", definitionId: definition.id, controllerSeat: HUMAN, zone: "agenda", primaryType: "agenda" });
    own.influenceRating = 4;
    const ambassador = view.cards.find(card => card.viewRef === own.ambassadorViewRef)!;
    ambassador.marks = {};
    expect(await choice(request(view, ["declare:income", "decline"], "declare"))).toEqual(["declare:income"]);
    ambassador.marks.destiny = 1;
    expect(await choice(request(view, ["declare:income", "decline"], "declare"))).toEqual(["decline"]);
  });

  it("keeps catalog-derived scores isolated from later caller mutations", () => {
    const source = structuredClone([...catalogMap().values()][0]);
    const definition = {...source, printedAbilities: {...source.printedAbilities}, behaviorRefsByRuleset: {...source.behaviorRefsByRuleset}};
    const policy = new HeuristicAgent([definition]);
    const input = request(startAction().project(HUMAN), ["catalog-choice"], "list");
    input.decision.cardSearch = {stage: "select", candidates: [{optionId: "catalog-choice", definitionId: definition.id}]};
    const expected = policy.rank(input);
    definition.printedAbilities.military = 10000;
    definition.printedCost = 0;
    definition.behaviorRefsByRuleset["published-original-v1"] = "missing.test-behavior";
    expect(policy.rank(input)).toEqual(expected);
    expect(new HeuristicAgent([definition]).rank(input)).not.toEqual(expected);
  });

  it("chooses a new Pawn and the stronger offered participation ability", async () => {
    const view=startAction().project(HUMAN);
    const input=request(view,["existing","new"],"target");
    input.decision.options[0].pawnTarget={alreadyPawn:true};input.decision.options[1].pawnTarget={alreadyPawn:false};
    expect(await choice(input)).toEqual(["new"]);
    const card=view.cards.find(c=>c.controllerSeat===HUMAN)!;card.abilities={intrigue:2,psi:6};
    const abilities=request(view,["intrigue:intrigue:full","psi:psi:full"],"list");abilities.decision.sourceRef=card.viewRef;
    expect(await choice(abilities)).toEqual(["psi:psi:full"]);
    const spent=request(view,["drakh-pawn-conflict:agenda:1","pass"]);spent.decision.options[0].targetRefs=[];
    expect(await choice(spent)).toEqual(["pass"]);
  });

  it("weighs conversion cost and refuses to sacrifice a near standard victory", async () => {
    const view=startAction().project(HUMAN),own=view.factions.find(f=>f.seatId===HUMAN)!;
    const def=catalogMap().get("owner:286")!;
    view.hand=[{...view.hand[0],viewRef:"convert",definitionId:def.id,primaryType:"character",printedCost:7,abilities:def.printedAbilities}];
    own.availableInfluence=10;own.influenceRating=10;own.power=10;
    const input=request(view,["drakh:convert","pass"]);
    input.decision.options[0].sponsorshipQuotes=[{sponsorRef:"sponsor",cost:7}];
    expect(await choice(input)).toEqual(["drakh:convert"]);
    own.power=19;
    expect(await choice(input)).toEqual(["pass"]);
  });

  it("chooses only offered search identities and values a missing Drakh victory agenda", async () => {
    const view=startAction().project(HUMAN);view.factions.find(f=>f.seatId===HUMAN)!.designations=["drakh"];
    const input=request(view,["none","agenda","ambassador"],"list");
    input.decision.cardSearch={stage:"select",candidates:[{optionId:"agenda",definitionId:"owner:1508"},{optionId:"ambassador",definitionId:"owner:1607"}]};
    expect(await choice(input)).toEqual(["agenda"]);
    input.decision.cardSearch=undefined;
    expect(await choice(input)).toEqual(["none"]);
  });

  it("holds an unsupported military conflict instead of counting a location's defensive Military", async () => {
    const view = startAction().project(HUMAN);
    view.factions.find(faction => faction.seatId === HUMAN)!.influenceRating = 10;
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
    view.factions.find(faction => faction.seatId === HUMAN)!.influenceRating = 10;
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

  it("values Rise's outgoing tension and owned fleet bonuses",()=>{
    const view=startAction().project(HUMAN),own=view.factions.find(f=>f.seatId===HUMAN)!;
    const agenda={...view.hand[0],viewRef:"rise",primaryType:"agenda",definitionId:"owner:1253",printedCost:0} as PublicCard;
    view.hand=[agenda];view.cards=[];view.tensions=[{from:own.race,to:"Narn",value:2},{from:"Narn",to:own.race,value:5}];
    const score=()=>agent().rank(request(view,["sponsor:rise","pass"])).find(row=>row.id==="sponsor:rise")!;
    expect(score().factors!.readyPower).toBe(48);
    view.tensions[0].value=4;expect(score().factors!.readyPower).toBe(96);
    view.cards.push({...agenda,viewRef:"fleet",primaryType:"fleet",controllerSeat:HUMAN,zone:"support",neutralized:false});
    expect(score().factors!.fleetDefense).toBe(4);
  });

  it("prepares a held major agenda through recruitment without treating it as active or ignoring cost", async () => {
    const view = startAction().project(HUMAN);
    const definition = [...catalogMap().values()].find(card => card.behaviorRefsByRuleset[view.manifest.rulesetId] === "agenda.as-it-was-meant-to-be")!;
    const plan = { ...view.hand[0], viewRef: "plan", definitionId: definition.id, primaryType: "agenda", printedCost: 0 } as PublicCard;
    const plain = { ...view.hand[0], viewRef: "plain", primaryType: "character", printedCost: 2, abilities: { diplomacy: 4 }, marks: {} } as PublicCard;
    const marked = { ...plain, viewRef: "marked", marks: { destiny: 1 } };
    view.hand = [plain, marked, plan];
    const input = () => request(view, ["sponsor:plain", "sponsor:marked", "pass"]);
    const score = () => agent().rank(input()).find(row => row.id === "sponsor:marked")!;
    expect(await choice(input())).toEqual(["sponsor:marked"]);
    expect(score().factors!.agendaPreparation).toBe(12);
    view.hand.push({ ...plan, viewRef: "duplicate-plan" });
    expect(score().factors!.agendaPreparation).toBe(12);
    marked.printedCost = 20;
    expect(await choice(input())).toEqual(["sponsor:plain"]);
    marked.printedCost = 2;
    view.hand = [plain, marked];
    expect(score().factors!.agendaPreparation).toBe(0);
    expect(await choice(input())).toEqual(["sponsor:plain"]);
    // A public opposing agenda is not our plan.
    view.cards.push({ ...plan, controllerSeat: NARN, zone: "agenda" });
    expect(score().factors!.agendaPreparation).toBe(0);
    view.cards.push({ ...plan, viewRef: "active-plan", controllerSeat: HUMAN, zone: "agenda" });
    expect(score().factors!.agendaPreparation).toBe(24);
    view.cards.pop();
    view.cards.push({ ...plan, viewRef: "unknown-incumbent", definitionId: "owner:176", controllerSeat: HUMAN, zone: "agenda" });
    view.hand.push(plan);
    expect(score().factors!.agendaPreparation).toBe(0);
    expect(Object.values(score().factors!).reduce((sum, value) => sum + value, 0)).toBe(score().score);
  });

  it("plays or holds the same major agenda according to development, standard-route cost and a possible finish", async () => {
    const view = startAction().project(HUMAN);
    const definition = [...catalogMap().values()].find(card => card.behaviorRefsByRuleset[view.manifest.rulesetId] === "agenda.as-it-was-meant-to-be")!;
    const agenda = { ...view.hand[0], viewRef: "plan", definitionId: definition.id, primaryType: "agenda", printedCost: 0 } as PublicCard;
    view.hand = [agenda];
    const diplomat = { ...view.cards[0], viewRef: "diplomat", controllerSeat: HUMAN, primaryType: "character", zone: "innerCircle", rotated: false, neutralized: false, abilities: { diplomacy: 10 }, marks: {} } as PublicCard;
    view.cards = [diplomat];
    const own = view.factions.find(faction => faction.seatId === HUMAN)!;
    const rival = view.factions.find(faction => faction.seatId === NARN)!;
    own.power = 10; rival.power = 12;
    const input = () => request(view, ["sponsor:plan", "pass"]);
    expect(await choice(input())).toEqual(["pass"]);
    diplomat.marks = { destiny: 1 };
    view.hand.push(...["one", "two"].map(viewRef => ({ ...agenda, viewRef, definitionId: "owner:39", primaryType: "conflict" as const })));
    expect(await choice(input())).toEqual(["sponsor:plan"]);
    expect(agent().rank(input())[0].factors!.ongoingDevelopment).toBe(24);
    view.hand = [agenda];
    diplomat.marks = { destiny: 1 };
    expect(await choice(input())).toEqual(["pass"]);
    const held = agent().rank(input()).find(row => row.id === "sponsor:plan")!;
    expect(held.factors!.majorCommitment).toBe(-12);
    const extra = { ...diplomat, viewRef: "second-marked" };
    view.cards.push(extra);
    expect(await choice(input())).toEqual(["sponsor:plan"]);
    view.hand.push({ ...agenda, viewRef: "ordinary", definitionId: "owner:16" });
    expect(agent().rank(input()).find(row => row.id === "sponsor:plan")!.factors!.majorCommitment).toBeLessThan(-12);
    view.hand = [agenda];
    view.cards.pop();
    own.power = view.manifest.victoryPower - 1;
    rival.power = own.power;
    expect(await choice(input())).toEqual(["pass"]);
    rival.power = view.manifest.victoryPower - view.manifest.majorMargin;
    expect(await choice(input())).toEqual(["sponsor:plan"]);
    expect(agent().rank(input())[0].factors!.plausibleMajorFinish).toBe(260);
    // Losing incumbent power must not be counted as retained in a finishing play.
    view.cards.push({ ...agenda, viewRef: "incumbent", controllerSeat: HUMAN, zone: "agenda" });
    expect(await choice(input())).toEqual(["pass"]);
    expect(agent().rank(input()).find(row => row.id === "sponsor:plan")!.factors!.majorCommitment).toBe(0);
    view.cards.pop();
    const expensive = input();
    expensive.decision.options[0].sponsorshipQuotes = [{ sponsorRef: "faction", cost: 100 }];
    expect(await choice(expensive)).toEqual(["pass"]);
  });

  it("weighs agenda power, readiness and replacement losses instead of treating all agendas alike", async () => {
    const view = startAction().project(HUMAN), definitions = [...catalogMap().values()];
    const make = (ref: string, behavior: string): PublicCard => ({ ...view.hand[0], viewRef: ref, controllerSeat: HUMAN, zone: "hand", primaryType: "agenda", printedCost: 0, definitionId: definitions.find(card => card.behaviorRefsByRuleset[view.manifest.rulesetId] === behavior)!.id });
    const rising = make("rising", "agenda.a-rising-power"), never = make("never", "agenda.never-again");
    const fleetDefinition = definitions.find(card => card.primaryType === "fleet" && (card.printedAbilities.military ?? 0) > 4)!;
    const fleet = { ...view.cards[0], viewRef: "fleet", controllerSeat: HUMAN, primaryType: "fleet", definitionId: fleetDefinition.id, zone: "support", rotated: false, neutralized: false } as PublicCard;
    view.cards = [fleet, { ...fleet, viewRef: "diplomat", primaryType: "character", abilities: { diplomacy: 30 } }];
    view.hand = [never, rising];
    const input = request(view, ["sponsor:never", "sponsor:rising", "pass"]);
    expect(await choice(input)).toEqual(["sponsor:rising"]);
    view.cards[1].rotated = true;
    expect(await choice(input)).toEqual(["sponsor:never"]);
    view.cards.push({ ...never, zone: "agenda", viewRef: "active" });
    expect(await choice(request(view, ["sponsor:rising", "pass"]))).toEqual(["pass"]);
    view.cards[1].rotated = false;
    expect(await choice(request(view, ["sponsor:rising", "pass"]))).toEqual(["sponsor:rising"]);
    const priced = request(view, ["sponsor:rising", "pass"]);
    priced.decision.options[0].sponsorshipQuotes = [{ sponsorRef: "faction", cost: 20 }];
    expect(await choice(priced)).toEqual(["pass"]);
    const ranked = agent().rank(input).find(row => row.id === "sponsor:rising")!;
    expect(ranked.factors!.lostAgendaValue).toBeLessThan(0);
    expect(Object.values(ranked.factors!).reduce((sum, value) => sum + value, 0)).toBe(ranked.score);
    const before = agent().rank(request(view, ["sponsor:rising", "pass"]))[0];
    view.hand.push({ ...rising, viewRef: "plan", primaryType: "conflict", definitionId: "owner:39" });
    const after = agent().rank(request(view, ["sponsor:rising", "pass"]))[0];
    expect(after.factors!.heldConflictSupport).toBeGreaterThan(before.factors!.heldConflictSupport);
    // An unknown incumbent cannot be valued as though its effects were zero.
    view.cards[2].definitionId = "owner:176";
    expect(await choice(request(view, ["sponsor:rising", "pass"]))).toEqual(["pass"]);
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

  it("uses sufficient opposition, denies reachable bonuses, and preserves participants when neither reward can be stopped", async () => {
    const view = startAction().project(HUMAN);
    view.factions.find(faction => faction.seatId === NARN)!.power = 19;
    const small = { ...view.cards[0], viewRef: "small", controllerSeat: HUMAN, abilities: { diplomacy: 3 } };
    const large = { ...small, viewRef: "large", abilities: { diplomacy: 12 } };
    view.cards = [small, large];
    const current = { basis: "current-phase" as const, support: 7, opposition: 0, requiredMargin: 5, bonusMargin: 10 };
    view.conflicts = [{ id: "rival", initiatorSeat: NARN, type: "diplomacy", faceDown: false, status: "initiated", resolveFirst: false, support: 0, opposition: 0, sides: {}, won: null, rewardThresholdMet: null, contested: null, currentStrength: current }];
    const input = () => request(view, ["oppose:large:rival", "oppose:small:rival", "pass"]);
    expect(await choice(input())).toEqual(["oppose:small:rival"]);
    // Neither participant alone can stop the win, but their combined strength can.
    current.support = 17;
    expect(await choice(input())).toEqual(["oppose:large:rival"]);
    // Win denial needs 18; bonus denial needs only 13, reachable together.
    current.support = 22;
    expect(await choice(input())).toEqual(["oppose:large:rival"]);
    current.support = 25;
    expect(await choice(input())).toEqual(["pass"]);
    current.support = 7;
    view.conflicts.push({ ...view.conflicts[0], id: "own", initiatorSeat: HUMAN, currentStrength: { ...current, support: 0, requiredMargin: 1 } });
    const competing = request(view, ["oppose:large:rival", "oppose:small:rival", "support:small:own", "pass"]);
    expect(await choice(competing)).toEqual(["oppose:large:rival"]);
    const row = agent().rank(competing).find(entry => entry.id === "oppose:small:rival")!;
    expect(row.factors!.ownConflictOpportunity).toBe(-30);
    expect(Object.values(row.factors!).reduce((sum, value) => sum + value, 0)).toBe(row.score);
    view.conflicts[0].faceDown = true;
    expect(await choice(input())).toEqual(["pass"]);
  });

  it("opposes a rival from four power short of victory, not earlier (0.69.0)", async () => {
    const view = startAction().project(HUMAN), rival = view.factions.find(faction => faction.seatId === NARN)!;
    view.cards = [{ ...view.cards[0], viewRef: "large", controllerSeat: HUMAN, abilities: { diplomacy: 12 } }];
    const current = { basis: "current-phase" as const, support: 7, opposition: 0, requiredMargin: 5, bonusMargin: 10 };
    view.conflicts = [{ id: "rival", initiatorSeat: NARN, type: "diplomacy", faceDown: false, status: "initiated", resolveFirst: false, support: 0, opposition: 0, sides: {}, won: null, rewardThresholdMet: null, contested: null, currentStrength: current }];
    const input = () => request(view, ["oppose:large:rival", "pass"]);
    rival.power = view.manifest.victoryPower - 4;
    expect(await choice(input())).toEqual(["oppose:large:rival"]);
    rival.power = view.manifest.victoryPower - 5;
    expect(await choice(input())).toEqual(["pass"]);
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
    expect(await choice(request(view, ["decline", "declare:treaty"], "declare"))).toEqual(["decline"]);
    view.factions.find(faction => faction.seatId === HUMAN)!.influenceRating = 10;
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
