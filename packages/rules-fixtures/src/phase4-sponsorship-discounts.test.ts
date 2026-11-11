import { describe, expect, it } from "vitest";
import type { CardInstance } from "@b5/engine-kernel";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
import { OWNER_POOL } from "@b5/card-catalog";
import {
  ambassador,
  declareDiscount,
  discountTable,
  findDiscountConflict,
  handCharacter,
  mediaDiplomat,
  paySponsor,
  probeSponsorshipDiscountCore,
  probeSponsorshipDiscountMechanism,
  probeSponsorshipDiscountProperty,
  probeSponsorshipDiscountType,
  promotionQuote,
  sponsorQuote,
  sponsorshipDiscountRefs,
  winDiscount,
} from "./sponsorship-discount-fixtures";

describe("faction sponsorship discount probes", () => {
  it.each(Object.keys(sponsorshipDiscountRefs))("%s completes its core and illegal-neighbor probes", (id) => {
    const card = OWNER_POOL.find(entry => entry.id === id);
    if (!card) throw new Error(`Missing ${id}.`);
    probeSponsorshipDiscountCore(card);
    probeSponsorshipDiscountMechanism(card);
    probeSponsorshipDiscountProperty(card);
    const table = discountTable();
    const character = table["deps"].catalog.get("fixture.narn.diplomat");
    const fleet = table["deps"].catalog.get("fixture.human.cruiser");
    if (!character || !fleet) throw new Error("Missing fixture peers.");
    probeSponsorshipDiscountType(card, character, "character");
    probeSponsorshipDiscountType(card, fleet, "fleet");
  });
});

describe("faction sponsorship discounts", () => {
  it("counts each Inner Circle character rotated for Black Market, and restores the Doom grant", () => {
    const engine = discountTable();
    const source = winDiscount(engine, "owner:136", 1);
    const recruit = handCharacter(engine, "fixture.minbari.diplomat");
    const definition = engine["def"](recruit);
    const inner = ambassador(engine);
    inner.rotated = false;
    const assistant = handCharacter(engine, "fixture.human.diplomat");
    assistant.zone = "innerCircle";
    assistant.rotated = false;
    const supporting = injectCard(engine, HUMAN, engine["deps"].catalog.get("fixture.centauri.diplomat")!, "support");
    const factionPrice = sponsorQuote(engine, definition, "faction");
    const innerPrice = sponsorQuote(engine, definition, inner.id);
    const supportPrice = sponsorQuote(engine, definition, supporting.id);
    expect(innerPrice).toBe(Math.max(0, Number(factionPrice) - 1));
    expect(supportPrice).toBe(factionPrice);
    engine.state.acolyteUses = [{ sourceId: assistant.id, sourceGeneration: assistant.entryGeneration, discardId: recruit.id, discardGeneration: recruit.entryGeneration, discardKey: "assistant" }];
    expect(sponsorQuote(engine, definition, inner.id)).toBe(Math.max(0, Number(factionPrice) - 2));
    engine.state.acolyteUses = [];
    const saved = engine.snapshot();
    expect(paySponsor(engine, recruit, inner)).toBe(innerPrice);
    expect(recruit.zone).toBe("support");
    expect(inner.rotated).toBe(true);
    ambassador(engine).marks.doom = 0;
    engine.restore(saved);
    expect(ambassador(engine).marks.doom ?? 0).toBeGreaterThanOrEqual(1);
    expect(engine.state.instances[source.id].convertedCardType).toBe("enhancement");
    expect(engine.state.instances[recruit.id].zone).toBe("hand");
  });

  it("uses the highest unrest of the sponsored character's race and does not stack a second copy", () => {
    const engine = discountTable();
    const first = winDiscount(engine, "owner:290", 5);
    const second = winDiscount(engine, "owner:290", 8);
    expect(first.convertedCardType).toBe("enhancement");
    expect(second.convertedCardType).toBeUndefined();
    factionOf(engine, NARN).unrest = 5;
    const extra = structuredClone(factionOf(engine, NARN));
    extra.seatId = "seat-narn-copy";
    extra.unrest = 2;
    extra.eliminated = false;
    engine.state.factions.push(extra);
    const recruit = handCharacter(engine, "fixture.narn.diplomat");
    const bare = blanked(engine, first, () => sponsorQuote(engine, engine["def"](recruit), "faction"));
    expect(sponsorQuote(engine, engine["def"](recruit), "faction")).toBe(Math.max(0, Number(bare) - 5));
    engine.state.factions.pop();
    first.suppressed = true;
    expect(sponsorQuote(engine, engine["def"](recruit), "faction")).toBe(bare);
  });

  it("asks before a foreign Media character participates or attacks, and treats the initiator's own order as permission", () => {
    const engine = discountTable();
    ambassador(engine).marks = { conspiracy: 2 };
    const source = winDiscount(engine, "owner:696", 1);
    const printed = mediaDiplomat(engine);
    const foreign = injectCard(engine, NARN, printed, "support");
    ready(foreign);
    const conflict = openConflict(engine);
    engine.state.phase = "action";
    engine.state.cursor = engine["turnOrder"]().indexOf(NARN);
    must(chooseAction(engine, NARN, `oppose:${foreign.id}:${conflict.id}`));
    expect(engine.state.pending?.resume.flow).toBe("media-participation");
    expect(engine.state.pending?.chooserSeat).toBe(HUMAN);
    must(play(engine, HUMAN, "deny"));
    expect(foreign.rotated).toBe(false);
    expect(conflict.commitments.some(entry => entry.instanceId === foreign.id)).toBe(false);
    must(chooseAction(engine, NARN, `oppose:${foreign.id}:${conflict.id}`));
    must(play(engine, HUMAN, "allow"));
    expect(conflict.commitments.some(entry => entry.instanceId === foreign.id)).toBe(true);
    const own = injectCard(engine, HUMAN, printed, "support");
    ready(own);
    const applied = factionOf(engine, HUMAN).appliedInfluence;
    must(chooseAction(engine, HUMAN, `support:${own.id}:${conflict.id}`));
    expect(engine.state.pending?.resume.flow).not.toBe("media-participation");
    expect(conflict.commitments.some(entry => entry.instanceId === own.id)).toBe(true);
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(applied);
    const attacker = injectCard(engine, NARN, printed, "support");
    ready(attacker);
    attacker.printedDelta = { diplomacy: 4 };
    must(chooseAction(engine, NARN, `attack:${attacker.id}:${own.id}:${conflict.id}`));
    expect(engine.state.pending?.resume.flow).toBe("media-participation");
    must(play(engine, HUMAN, "deny"));
    expect(attacker.rotated).toBe(false);
    source.suppressed = true;
    const released = injectCard(engine, NARN, printed, "support");
    ready(released);
    must(chooseAction(engine, NARN, `oppose:${released.id}:${conflict.id}`));
    expect(engine.state.pending?.resume.flow).not.toBe("media-participation");
    expect(conflict.commitments.some(entry => entry.instanceId === released.id)).toBe(true);
  });

  it("purges during one promotion and permits another use on the next turn", () => {
    const engine=discountTable();
    ambassador(engine).marks={vorlon:4};
    const source=winDiscount(engine,"owner:1633",1);
    const promoted=handCharacter(engine,"fixture.minbari.diplomat");promoted.zone="support";ready(promoted);
    const bare=promotionQuote(engine,promoted,ambassador(engine).id),before=factionOf(engine,HUMAN).appliedInfluence;
    engine.state.phase="action";
    must(chooseAction(engine,HUMAN,`promote:${promoted.id}`));
    if(engine.state.pending?.resume.flow==="sponsor-pick")must(play(engine,HUMAN,ambassador(engine).id));
    expect(engine.state.pending?.resume.flow).toBe("vorlon-dream-mark");
    must(play(engine,HUMAN,ambassador(engine).id));
    expect(factionOf(engine,HUMAN).appliedInfluence-before).toBe(Math.max(0,bare-3));
    expect(promoted.zone).toBe("innerCircle");
    expect(ambassador(engine).marks.vorlon).toBe(3);
    expect(source.turnSponsorDiscount?.turn).toBe(engine.state.turn);
    engine.state.turn++;
    ambassador(engine).rotated=false;
    const next=handCharacter(engine,"fixture.narn.diplomat");
    expect(paySponsor(engine,next,ambassador(engine),ambassador(engine).id)).toBe(Math.max(0,Number(sponsorQuote(engine,engine["def"](next),"faction"))-2));
    expect(ambassador(engine).marks.vorlon).toBe(2);
  });
});

function ready(card: CardInstance): void {
  card.faceDown = false;
  card.rotated = false;
  card.neutralized = false;
  card.normalDamage = 0;
  card.severeDamage = 0;
}

function blanked<T>(engine: ReturnType<typeof discountTable>, source: CardInstance, read: () => T): T {
  const live = engine.state.instances[source.id];
  const prior = live.suppressed;
  live.suppressed = true;
  try { return read(); }
  finally { live.suppressed = prior; }
}

function openConflict(engine: ReturnType<typeof discountTable>) {
    const declared = declareDiscount(engine, "fixture.conflict.diplomacy");
  if (!engine.state.pending?.options.some(option => option.id === `declare:${declared.id}`)) throw new Error("Military conflict was not offered.");
  must(play(engine, HUMAN, `declare:${declared.id}`));
  for (let guard = 0; guard < 4 && engine.state.pending?.resume.flow === "declare"; guard++) must(play(engine, engine.state.pending.chooserSeat, "decline"));
  const conflict = findDiscountConflict(engine, declared);
  conflict.status = "initiated";
  conflict.faceDown = false;
  declared.faceDown = false;
  return conflict;
}
