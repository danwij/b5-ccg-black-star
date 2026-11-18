import { expect } from "vitest";
import type { CardDefinition, CardType } from "@b5/rules-api";
import type { CardInstance, Engine, FactionState } from "@b5/engine-kernel";
import { injectCard } from "./card-matrix/inject";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";

const RULESET = "published-original-v1";

export const sponsorshipDiscountRefs: Record<string, string> = {
  "owner:136": "conflict.black-market",
  "owner:290": "conflict.court-the-rebellious",
  "owner:696": "conflict.information-control",
  "owner:1633": "conflict.vorlon-dreams",
};

export function enableSponsorshipDiscounts(engine: Engine): void {
  const catalog = engine["deps"].catalog;
  for (const [id, behaviorId] of Object.entries(sponsorshipDiscountRefs)) {
    const printed = catalog.get(id);
    if (!printed) throw new Error(`Missing sponsorship discount conflict ${id}.`);
    catalog.set(id, {
      ...printed,
      coverageByRuleset: { ...printed.coverageByRuleset, [RULESET]: "enabled" },
      behaviorRefsByRuleset: { ...printed.behaviorRefsByRuleset, [RULESET]: behaviorId },
    });
  }
}

export function discountTable(): Engine {
  const engine = startAction();
  enableSponsorshipDiscounts(engine);
  for (const seat of [HUMAN, NARN]) {
    factionOf(engine, seat).influenceRating = 30;
    factionOf(engine, seat).appliedInfluence = 0;
    factionOf(engine, seat).unrest = 1;
  }
  return engine;
}

export function ambassador(engine: Engine, seat = HUMAN): CardInstance {
  const card = engine.state.instances[factionOf(engine, seat).ambassadorInstanceId ?? ""];
  if (!card) throw new Error("Missing ambassador.");
  return card;
}

export function declareDiscount(engine: Engine, ownerId: string): CardInstance {
  const printed = engine["deps"].catalog.get(ownerId);
  if (!printed) throw new Error(`Missing ${ownerId}.`);
  const card = injectCard(engine, HUMAN, printed, "hand");
  engine.state.phase = "conflict";
  engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
  factionOf(engine, HUMAN).conflictDeclared = false;
  engine.state.pending = null;
  engine["promptConflict"]();
  return card;
}

export function findDiscountConflict(engine: Engine, card: CardInstance) {
  const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === card.id);
  if (!conflict) throw new Error(`Missing conflict for ${card.id}.`);
  return conflict;
}

export function scoreDiscount(engine: Engine, card: CardInstance, support: number, opposition = 0) {
  const conflict = findDiscountConflict(engine, card);
  engine.state.pending = null;
  conflict.status = "initiated";
  conflict.faceDown = false;
  const source = engine.state.instances[card.id];
  if (source) source.faceDown = false;
  conflict.initiationAutomaticSupport = support;
  conflict.automaticOpposition = opposition;
  engine.state.phase = "resolution";
  engine["scoreConflict"](conflict);
  return engine.state.instances[card.id];
}

export function winDiscount(engine: Engine, ownerId: string, margin = 6): CardInstance {
  const card = declareDiscount(engine, ownerId);
  if (!engine.state.pending?.options.some(option => option.id === `declare:${card.id}`)) throw new Error(`${ownerId} was not offered.`);
  must(play(engine, HUMAN, `declare:${card.id}`));
  for (let guard = 0; guard < 4 && engine.state.pending?.resume.flow === "declare"; guard++) must(play(engine, engine.state.pending.chooserSeat, "decline"));
  return scoreDiscount(engine, card, margin);
}

function humanSeat(engine: Engine): FactionState {
  return factionOf(engine, HUMAN);
}

export function sponsorQuote(engine: Engine, definition: CardDefinition, sponsorId?: string): number | "illegal" {
  return engine["sponsorCost"](humanSeat(engine), definition, undefined, sponsorId);
}

export function promotionQuote(engine: Engine, card: CardInstance, sponsorId?: string): number {
  return engine["promotionCost"](humanSeat(engine), card, sponsorId);
}

export function handCharacter(engine: Engine, definitionId: string): CardInstance {
  for (const existing of Object.values(engine.state.instances)) {
    if (existing.definitionId === definitionId && ["support", "innerCircle", "hand", "agenda"].includes(existing.zone)) existing.zone = "discard";
  }
  const printed = engine["deps"].catalog.get(definitionId);
  if (!printed) throw new Error(`Missing ${definitionId}.`);
  const card = injectCard(engine, HUMAN, printed, "hand");
  card.faceDown = false;
  return card;
}

export function mediaDiplomat(engine: Engine): CardDefinition {
  const base = engine["deps"].catalog.get("fixture.narn.diplomat");
  if (!base) throw new Error("Missing Narn diplomat.");
  const printed: CardDefinition = { ...base, id: "fixture.media.diplomat", name: "Media Diplomat", boldTraits: ["Media."], identityKey: "fixture-media-diplomat", personalityKey: "fixture-media-diplomat" };
  engine["deps"].catalog.set(printed.id, printed);
  return printed;
}

function settleOptional(engine: Engine): void {
  for (let guard = 0; guard < 8 && engine.state.pending; guard++) {
    const pending = engine.state.pending;
    if (pending.resume.flow === "action" || pending.kind === "action" || pending.resume.flow === "declare") return;
    const decline = pending.options.find(option => option.id === "decline" || option.id === "none");
    if (!decline) return;
    must(play(engine, pending.chooserSeat, decline.id));
  }
}

/** Complete a sponsorship and return the influence actually applied. */
export function paySponsor(engine: Engine, card: CardInstance, sponsor: CardInstance, vorlonHolderId?:string,hostId?:string): number {
  const before = humanSeat(engine).appliedInfluence;
  engine.state.phase = "action";
  engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
  must(chooseAction(engine, HUMAN, `sponsor:${card.id}`));
  if(engine.state.pending?.resume.flow==="sponsor-enhancement-host")must(play(engine,HUMAN,hostId??engine.state.pending.options[0].id));
  if (engine.state.pending?.resume.flow === "sponsor-pick") must(play(engine, HUMAN, sponsor.id));
  if(engine.state.pending?.resume.flow === "vorlon-dream-mark") must(play(engine,HUMAN,vorlonHolderId??"decline"));
  for(let n=0;n<8 && engine.state.pending && ["enhance-faction","attach-enhancement","sponsor-faction-target","sponsor-host","sponsor-attach","sponsor-target","sponsor-faction"].includes(String(engine.state.pending.resume.flow));n++)must(play(engine,engine.state.pending.chooserSeat,hostId&&engine.state.pending.options.some(o=>o.id===hostId)?hostId:engine.state.pending.options[0].id));
  settleOptional(engine);
  if (engine.state.pending?.resume.flow === "action") return humanSeat(engine).appliedInfluence - before;
  if (engine.state.pending) throw new Error(`Sponsorship stopped at ${String(engine.state.pending.resume.flow)}.`);
  return humanSeat(engine).appliedInfluence - before;
}

export function probeSponsorshipDiscountCore(card: CardDefinition, engine = discountTable()): void {
  if (card.id === "owner:696") ambassador(engine).marks = { ...ambassador(engine).marks, conspiracy: 2 };
  if (card.id === "owner:1633") ambassador(engine).marks = { ...ambassador(engine).marks, vorlon: 4 };
  const source = winDiscount(engine, card.id, card.id === "owner:290" ? 5 : 1);
  expect(source.convertedCardType).toBe("enhancement");
  expect(source.enhancedFactionSeat).toBe(HUMAN);
  if (card.id === "owner:136") {
    expect(ambassador(engine).marks.doom ?? 0).toBeGreaterThanOrEqual(1);
    const recruit = handCharacter(engine, "fixture.narn.diplomat");
    const sponsor = ambassador(engine);
    sponsor.rotated = false;
    const bare = withBlank(engine, source, () => sponsorQuote(engine, engine["def"](recruit), sponsor.id));
    const live = sponsorQuote(engine, engine["def"](recruit), sponsor.id);
    expect(live).toBe(Math.max(0, Number(bare) - 1));
    expect(paySponsor(engine, recruit, sponsor)).toBe(live);
    expect(recruit.zone).toBe("support");
  } else if (card.id === "owner:290") {
    factionOf(engine, NARN).unrest = 4;
    const recruit = handCharacter(engine, "fixture.narn.diplomat");
    const bare = withBlank(engine, source, () => sponsorQuote(engine, engine["def"](recruit), "faction"));
    const live = sponsorQuote(engine, engine["def"](recruit), "faction");
    expect(live).toBe(Math.max(0, Number(bare) - 4));
    expect(paySponsor(engine, recruit, ambassador(engine))).toBe(live);
  } else if (card.id === "owner:696") {
    const printed = mediaDiplomat(engine);
    const recruit = injectCard(engine, HUMAN, printed, "hand");
    const bare = withBlank(engine, source, () => sponsorQuote(engine, printed, "faction"));
    const live = sponsorQuote(engine, printed, "faction");
    expect(live).toBe(Math.max(0, Number(bare) - 2));
    expect(paySponsor(engine, recruit, ambassador(engine))).toBe(live);
  } else {
    const extra = handCharacter(engine, "fixture.human.diplomat");
    extra.zone = "support";
    extra.marks = { ...extra.marks, vorlon: 2 };
    ambassador(engine).marks = { ...ambassador(engine).marks, vorlon: 2 };
    const recruit = handCharacter(engine,"fixture.narn.diplomat");
    const bare = Number(sponsorQuote(engine,engine["def"](recruit),ambassador(engine).id));
    expect(paySponsor(engine,recruit,ambassador(engine),extra.id)).toBe(Math.max(0,bare-3));
    expect(engine.state.instances[extra.id].marks.vorlon).toBe(1);
    expect(engine.state.instances[source.id].turnSponsorDiscount).toEqual({turn:engine.state.turn,generation:source.entryGeneration,amount:3});
    expect(recruit.zone).toBe("support");
  }
}

export function probeSponsorshipDiscountMechanism(card: CardDefinition): void {
  const engine = discountTable();
  if (card.id === "owner:136") {
    const declared = declareDiscount(engine, card.id);
    must(play(engine, HUMAN, `declare:${declared.id}`));
    for (let guard = 0; guard < 4 && engine.state.pending?.resume.flow === "declare"; guard++) must(play(engine, engine.state.pending.chooserSeat, "decline"));
    expect(ambassador(engine).marks.doom ?? 0).toBeGreaterThanOrEqual(1);
    const lost = scoreDiscount(engine, declared, 0, 5);
    expect(lost.convertedCardType).toBeUndefined();
    const support = cardsInSupport(engine);
    const recruit = handCharacter(engine, "fixture.minbari.diplomat");
    expect(sponsorQuote(engine, engine["def"](recruit), support.id)).toBe(sponsorQuote(engine, engine["def"](recruit), "faction"));
    return;
  }
  if (card.id === "owner:290") {
    const source = winDiscount(engine, card.id, 4);
    expect(source.convertedCardType).toBeUndefined();
    factionOf(engine, NARN).unrest = 6;
    const own = handCharacter(engine, "fixture.human.diplomat");
    const neutral = handCharacter(engine, "fixture.neutral.mercenary");
    const won = winDiscount(engine, card.id, 5);
    const narn = handCharacter(engine, "fixture.narn.diplomat");
    expect(sponsorQuote(engine, engine["def"](own), "faction")).toBe(withBlank(engine, won, () => sponsorQuote(engine, engine["def"](own), "faction")));
    expect(sponsorQuote(engine, engine["def"](neutral), "faction")).toBe(withBlank(engine, won, () => sponsorQuote(engine, engine["def"](neutral), "faction")));
    const bare = withBlank(engine, won, () => sponsorQuote(engine, engine["def"](narn), "faction"));
    expect(sponsorQuote(engine, engine["def"](narn), "faction")).toBe(Math.max(0, Number(bare) - 6));
    return;
  }
  if (card.id === "owner:696") {
    const missing = declareDiscount(engine, card.id);
    expect(engine.state.pending?.options.some(option => option.id === `declare:${missing.id}`)).toBe(false);
    ambassador(engine).marks = { conspiracy: 2 };
    const source = winDiscount(engine, card.id, 1);
    const ordinary = handCharacter(engine, "fixture.narn.diplomat");
    expect(sponsorQuote(engine, engine["def"](ordinary), "faction")).toBe(withBlank(engine, source, () => sponsorQuote(engine, engine["def"](ordinary), "faction")));
    return;
  }
  const missing = declareDiscount(engine, card.id);
  expect(engine.state.pending?.options.some(option => option.id === `declare:${missing.id}`)).toBe(false);
  ambassador(engine).marks = { vorlon: 3 };
  engine["promptConflict"]();
  expect(engine.state.pending?.options.some(option => option.id === `declare:${missing.id}`)).toBe(false);
}

export function probeSponsorshipDiscountProperty(card: CardDefinition): void {
  const engine = discountTable();
  const saved = engine.snapshot();
  probeSponsorshipDiscountCore(card, engine);
  const views = [engine.project(HUMAN), engine.project(NARN)];
  engine.restore(engine.snapshot());
  expect([engine.project(HUMAN), engine.project(NARN)]).toEqual(views);
  engine.restore(saved);
  probeSponsorshipDiscountCore(card, engine);
  expect([engine.project(HUMAN), engine.project(NARN)]).toEqual(views);
}

export function probeSponsorshipDiscountType(card: CardDefinition, peer: CardDefinition, interactType: CardType): void {
  expect(peer.primaryType).toBe(interactType);
  const engine = discountTable();
  if (card.id === "owner:696") ambassador(engine).marks = { conspiracy: 2 };
  if (card.id === "owner:1633") ambassador(engine).marks = { vorlon: 4 };
  factionOf(engine, NARN).unrest = 3;
  const source = winDiscount(engine, card.id, 5);

  const sponsor = peer.id==="owner:1510"?injectCard(engine,HUMAN,engine["deps"].catalog.get("owner:1454")!,"innerCircle"):ambassador(engine);
  sponsor.rotated = false;
  // Satisfy the actual sampled printing's admission rules before claiming a legal payment.
  // Psi Corps quota also governs Star Chamber and Nobody Can Stop Us.
  sponsor.marks.conspiracy=Math.max(peer.id==="owner:34"?4:2,sponsor.marks.conspiracy??0);
  if(peer.id==="owner:1440")humanSeat(engine).psiCorps=true; // Syria Planum requires the Psi Corps faction.
  if(peer.id==="owner:336")sponsor.marks.destiny=3; // Defend the Races explicitly requires three Destiny Marks.
  if(peer.id==="owner:1505")engine.state.isa={...engine.state.isa,exists:true,founderSeat:HUMAN,members:[HUMAN,NARN]}; // The Rangers must be sponsored by an ISA member.
  if(peer.id==="owner:1573")sponsor.marks.vorlon=Math.max(1,sponsor.marks.vorlon??0); // Ulkesh needs an already-marked destination faction.
  if(peer.id==="owner:1001")factionOf(engine,NARN).unrest=4; // No Alternatives: unrest 4 or 5.
  if(peer.id==="owner:1502"){humanSeat(engine).homeFaction=true;sponsor.definitionId="owner:1692";} // Clark, a Home Faction Ambassador.
  if(peer.id==="owner:1012")for(const [suffix,definitionId] of [["drazi","fixture.na.drazi"],["vree","fixture.na.vree"]]){
    const seatId=`sample-na-${suffix}`,seat={...structuredClone(factionOf(engine,NARN)),seatId,race:"Non-Aligned",originalRace:"Non-Aligned",unrest:0};
    const na=injectCard(engine,seatId,engine["deps"].catalog.get(definitionId)!,"innerCircle");seat.ambassadorInstanceId=na.id;engine.state.factions.push(seat);
  } // Non-Aligned Fanatic requires two Non-Aligned factions.
  const researchHost=peer.id==="owner:1237"?injectCard(engine,HUMAN,engine["deps"].catalog.get("owner:427")!,"support"):undefined; // Research Station requires a location host.
  const fleetHost=["owner:1232","owner:1528"].includes(peer.id)?injectCard(engine,HUMAN,engine["deps"].catalog.get("fixture.human.cruiser")!,"support"):undefined; // Repeating Lasers requires an actual fleet host.
  const characterHost=peer.id==="owner:315"?injectCard(engine,HUMAN,engine["deps"].catalog.get("owner:792")!,"support"):undefined;
  const subject = injectCard(engine, HUMAN, peer, "hand");
  subject.faceDown = false;
  if(["owner:1513","owner:298"].includes(peer.id)){const before=humanSeat(engine).appliedInfluence;expect(chooseAction(engine,HUMAN,`sponsor:${subject.id}`).ok).toBe(false);expect(subject.zone).toBe("hand");expect(humanSeat(engine).appliedInfluence).toBe(before);return;}
  const bare = withBlank(engine, source, () => sponsorQuote(engine, peer, sponsor.id));
  const live = sponsorQuote(engine, peer, sponsor.id);
  const expected = card.id === "owner:1633" ? 0 : expectedSponsorDiscount(card, peer);
  expect(live).toBe(typeof bare === "number" ? Math.max(0, bare - expected) : "illegal");
  if (typeof live === "number") {
    const paymentDiscount = card.id === "owner:1633" ? expectedSponsorDiscount(card,peer) : 0;
    const paid=paySponsor(engine, subject, sponsor, paymentDiscount?ambassador(engine).id:undefined,characterHost?.id??fleetHost?.id??researchHost?.id);expect(paid).toBe(Math.max(0,live-paymentDiscount));
    if(fleetHost)expect(subject.attachedTo).toBe(fleetHost.id);
    if(researchHost){expect(subject.attachedTo).toBe(researchHost.id);if(["owner:136","owner:696"].includes(card.id))expect(paid).toBe(card.id==="owner:136"?3:4);}
    expect(subject.zone).toBe(peer.primaryType==="agenda"?"agenda":"support");
  } else {
    const before=humanSeat(engine).appliedInfluence;
    expect(chooseAction(engine,HUMAN,`sponsor:${subject.id}`).ok).toBe(false);
    expect(subject.zone).toBe("hand");
    expect(humanSeat(engine).appliedInfluence).toBe(before);
  }
  if (card.id === "owner:1633" && interactType === "character") {
    subject.zone = "support";
    subject.rotated = false;
    subject.neutralized = false;
    const promotedBare = withBlank(engine, source, () => promotionQuote(engine, subject, sponsor.id));
    const promoted = promotionQuote(engine, subject, sponsor.id);
    expect(promoted).toBe(promotedBare); // Sponsorship already spent the single use; promotion has no residual discount.
  }
}

function expectedSponsorDiscount(card: CardDefinition, peer: CardDefinition): number {
  if (card.id === "owner:136") return 1;
  if (card.id === "owner:290") return peer.primaryType === "character" && peer.printedRace === "Narn" ? 3 : 0;
  if (card.id === "owner:696") return peer.boldTraits.some(trait => /\bmedia\b/i.test(trait)) ? 2 : 0;
  if (card.id === "owner:1633") return peer.primaryType === "character" && !!peer.printedRace && peer.printedRace !== "Human" && peer.printedRace !== "Neutral" ? 3 : 0;
  return 0;
}

function withBlank<T>(engine: Engine, source: CardInstance, read: () => T): T {
  const live = engine.state.instances[source.id];
  live.suppressed = true;
  try { return read(); }
  finally { live.suppressed = false; }
}

function cardsInSupport(engine: Engine): CardInstance {
  const existing = Object.values(engine.state.instances).find(entry => entry.controllerSeat === HUMAN && entry.zone === "support" && engine["def"](entry).primaryType === "character");
  if (existing) return existing;
  const printed = engine["deps"].catalog.get("fixture.centauri.diplomat");
  if (!printed) throw new Error("Missing a supporting character.");
  const card = injectCard(engine, HUMAN, printed, "support");
  card.faceDown = false;
  return card;
}
