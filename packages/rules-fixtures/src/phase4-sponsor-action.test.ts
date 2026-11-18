import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { spendable } from "../../engine-kernel/src/stats";
import { injectCard } from "./card-matrix/inject";
import {
  actionSetup, addCharacter, answer, diplomacyDiscount, pending, playEvent, probeSponsorAction, sponsorActionIds, sponsorThrough,
  type ActionSetup, HUMAN, NARN, must, chooseAction, factionOf, statPeer,
} from "./sponsor-action-fixtures";

const wire = (value: unknown) => JSON.parse(JSON.stringify(value));

function reverseLatest(s: ActionSetup) {
  const playRecord = [...s.engine.state.eventPlays].reverse().find(entry => entry.playerSeat === HUMAN && !entry.reversed)!;
  const reversal = [...s.catalog.values()].find(card => card.behaviorRefsByRuleset["published-original-v1"] === "event.not-meant-to-be")! as CardDefinition;
  factionOf(s.engine, NARN).influenceRating = 30;
  factionOf(s.engine, NARN).appliedInfluence = 0;
  const source = injectCard(s.engine, NARN, reversal, "hand");
  must(chooseAction(s.engine, NARN, `play:${source.id}`));
  if (pending(s)?.resume.flow === "target") answer(s, playRecord.id);
  expect(playRecord.reversed).toBe(true);
}

describe("Sponsor and promote action window / R1 sponsorship and Drakh events; R2:p30:e7, p105:e2-e4", () => {
  for (const id of sponsorActionIds) {
    it(`${id}: matrix probe accepts the printed action`, () => { probeSponsorAction(catalogMap().get(id)!); });
  }

  it("Acolyte discounts only a Minbari character and can be declined", () => {
    const s = actionSetup("owner:30");
    s.subject.zone = "support";
    s.subject.faceDown = false;
    const target = addCharacter(s, "Minbari", "hand", 6);
    const extra = addCharacter(s, "Human", "hand", 1);
    const before = s.seat.appliedInfluence;
    must(sponsorThrough(s, target.id, "use", extra.id));
    expect(target.zone).toBe("support");
    expect(extra.zone).toBe("discard");
    expect(s.subject.rotated).toBe(true);
    expect(s.sponsor.rotated).toBe(true);
    expect(s.seat.appliedInfluence - before).toBe(4);

    const again = actionSetup("owner:30");
    again.subject.zone = "support";
    again.subject.faceDown = false;
    const kept = addCharacter(again, "Minbari", "hand", 6);
    const spare = addCharacter(again, "Human", "hand", 1);
    const start = again.seat.appliedInfluence;
    must(sponsorThrough(again, kept.id, "decline"));
    expect(spare.zone).toBe("hand");
    expect(again.subject.rotated).toBe(false);
    expect(again.seat.appliedInfluence - start).toBe(6);
  });

  it("Acolyte does not discount another race, a blanked source, or a hand with nothing else to discard", () => {
    const s = actionSetup("owner:30");
    s.subject.zone = "support";
    s.subject.faceDown = false;
    const human = addCharacter(s, "Human", "hand", 4);
    must(sponsorThrough(s, human.id));
    expect(s.subject.rotated).toBe(false);
    expect(pending(s)).toBeUndefined();

    const blank = actionSetup("owner:30");
    blank.subject.zone = "support";
    blank.subject.faceDown = false;
    blank.subject.suppressed = true;
    const minbari = addCharacter(blank, "Minbari", "hand", 6);
    const spare = addCharacter(blank, "Human", "hand", 1);
    must(sponsorThrough(blank, minbari.id));
    expect(spare.zone).toBe("hand");
    expect(blank.seat.appliedInfluence).toBe(6);

    const alone = actionSetup("owner:30");
    alone.subject.zone = "support";
    alone.subject.faceDown = false;
    for (const card of Object.values(alone.engine.state.instances)) if (card.zone === "hand" && card.id !== alone.subject.id) card.zone = "discard";
    const only = addCharacter(alone, "Minbari", "hand", 6);
    must(sponsorThrough(alone, only.id));
    expect(alone.subject.rotated).toBe(false);
    expect(alone.seat.appliedInfluence).toBe(6);
  });

  it("Acolyte is required when the discount is the only way to afford the character", () => {
    const s = actionSetup("owner:30");
    s.subject.zone = "support";
    s.subject.faceDown = false;
    s.seat.influenceRating = 4;
    const second = { ...s.catalog.get("owner:30")!, id: "fixture-second-acolyte", identityKey: "fixture-second-acolyte", identityClass: "multiple" as const, personalityKey: null };
    s.catalog.set(second.id, second);
    const other = injectCard(s.engine, HUMAN, second, "support");
    other.faceDown = false;
    const target = addCharacter(s, "Minbari", "hand", 6);
    const extra = addCharacter(s, "Human", "hand", 1);
    must(chooseAction(s.engine, HUMAN, `sponsor:${target.id}`));
    if (pending(s)?.resume.flow === "sponsor-pick") answer(s, s.sponsor.id);
    const choice = pending(s);
    expect(choice?.resume.flow).toBe("acolyte-use");
    expect(choice?.options.some(option => option.id === "decline")).toBe(false);
    answer(s, s.subject.id);
    answer(s, extra.id);
    if (pending(s)?.resume.flow === "acolyte-use") answer(s, "decline");
    expect(target.zone).toBe("support");
    expect(s.seat.appliedInfluence).toBe(4);
  });

  it("Acolyte also discounts promotion and replays the discard choice from a snapshot", () => {
    const s = actionSetup("owner:30");
    s.subject.zone = "support";
    s.subject.faceDown = false;
    const target = addCharacter(s, "Minbari", "support", 5);
    const extra = addCharacter(s, "Human", "hand", 1);
    must(chooseAction(s.engine, HUMAN, `promote:${target.id}`));
    if (pending(s)?.resume.flow === "sponsor-pick") answer(s, s.sponsor.id);
    expect(pending(s)?.resume.flow).toBe("acolyte-use");
    const snap = wire(s.engine.snapshot());
    const choice = s.engine.state.pending!;
    const cmd = { matchId: s.engine.state.matchId, commandId: "acolyte-replay", expectedVersion: s.engine.state.version, kind: "submitChoice" as const, args: { decisionId: choice.decisionId, optionIds: [s.subject.id] } };
    must(s.engine.apply(HUMAN, cmd));
    const after = wire({ state: s.engine.snapshot(), human: s.engine.project(HUMAN), narn: s.engine.project(NARN) });
    s.engine.restore(snap);
    must(s.engine.apply(HUMAN, cmd));
    expect(wire({ state: s.engine.snapshot(), human: s.engine.project(HUMAN), narn: s.engine.project(NARN) })).toEqual(after);
    answer(s, extra.id);
    expect(s.engine.state.instances[target.id].zone).toBe("innerCircle");
    expect(s.engine.state.instances[extra.id].zone).toBe("discard");
  });

  it("Affirm Alliance rotates the ambassador, pays half current Diplomacy once, and reverses cleanly [R2:p30:e7]", () => {
    const s = actionSetup("owner:37");
    s.sponsor.printedDelta.diplomacy = 5;
    const target = addCharacter(s, "Human", "hand", 8);
    const other = addCharacter(s, "Minbari", "innerCircle", 3);
    other.rotated = false;
    const discount = diplomacyDiscount(s);
    expect(discount).toBeGreaterThan(0);
    const before = s.seat.appliedInfluence;
    must(playEvent(s));
    answer(s, `sponsor:${target.id}`);
    expect(target.zone).toBe("support");
    expect(s.sponsor.rotated).toBe(true);
    expect(other.rotated).toBe(false);
    expect(s.subject.zone).toBe("discard");
    expect(s.seat.appliedInfluence - before).toBe(8 - discount);
    const spent = s.seat.appliedInfluence;
    reverseLatest(s);
    expect(target.zone).toBe("hand");
    expect(s.sponsor.rotated).toBe(false);
    expect(s.seat.appliedInfluence).toBe(spent - (8 - discount));
  });

  it("Affirm Alliance still doubles a foreign character before the Diplomacy discount and rejects a rotated ambassador", () => {
    const s = actionSetup("owner:37");
    const foreign = addCharacter(s, "Narn", "hand", 4);
    must(playEvent(s));
    const before = s.seat.appliedInfluence;
    answer(s, `sponsor:${foreign.id}`);
    expect(s.seat.appliedInfluence - before).toBe(Math.max(0, 8 - diplomacyDiscount(s)));
    const blocked = actionSetup("owner:37");
    blocked.sponsor.rotated = true;
    addCharacter(blocked, "Human", "hand", 3);
    expect(blocked.engine["eventPlayLegal"](HUMAN, blocked.subject)).toBe(false);
  });

  it("Seductive Arguments waives the Inner Circle rotation and the foreign double cost, but no other reduction [R2:p105:e2-e4]", () => {
    const s = actionSetup("owner:1311");
    s.sponsor.rotated = true;
    s.seat.bankedSponsorshipDiscount = 4;
    s.seat.unrest = 2;
    s.engine.state.turnRules = [{ id: "unrest-rule", kind: "unrest-play-surcharge", sourceId: s.subject.id, startTurn: s.engine.state.turn, endTurn: s.engine.state.turn, targetSeat: HUMAN, passedSeats: [] }];
    const foreign = addCharacter(s, "Centauri", "hand", 5);
    addCharacter(s, "Narn", "hand", 5);
    const own = addCharacter(s, "Human", "hand", 5);
    must(playEvent(s));
    const choice = pending(s)!;
    expect(choice.options.some(option => option.id === `sponsor:${foreign.id}`)).toBe(true);
    expect(choice.options.some(option => option.id === `sponsor:${own.id}`)).toBe(false);
    const before = s.seat.appliedInfluence;
    answer(s, `sponsor:${foreign.id}`);
    expect(foreign.zone).toBe("support");
    expect(s.sponsor.rotated).toBe(true);
    // The all-card surcharge applies to the granting event (2) and character (5+2).
    expect(s.seat.appliedInfluence - before).toBe(9);
    const event=s.engine.state.eventPlays.find(entry=>entry.sourceInstanceId===s.subject.id)!;
    // The completed combined event records its actual event2 plus sponsorship7 application.
    expect(event.influencePaid).toBe(9);
    expect(event.applicationContext?.amount).toBe(9);
    const receipt=event.operationIds.map(id=>s.engine.state.operations.find(op=>op.id===id)!).find(op=>op.kind==="sponsorAction")!;
    expect(receipt.ordinaryApplied).toBe(7);
    expect(event.influencePaid-receipt.ordinaryApplied!).toBe(2);
    expect(s.seat.bankedSponsorshipDiscount).toBe(4);
    expect(s.engine["nextSponsorDiscount"](HUMAN)).toBe(0);
  });

  it("Seductive Arguments leaves a pending Chaos discount for a later sponsor and reverses the character entry", () => {
    const s = actionSetup("owner:1311");
    s.seat.drakh = true;
    s.seat.sponsorActionGrants = [{ id: "grant-1", kind: "next-discount", amount: 4, turn: s.engine.state.turn }];
    const foreign = addCharacter(s, "Narn", "hand", 6);
    addCharacter(s, "Centauri", "hand", 6);
    must(playEvent(s));
    const before = s.seat.appliedInfluence;
    answer(s, `sponsor:${foreign.id}`);
    expect(s.seat.appliedInfluence - before).toBe(6);
    expect(s.engine["nextSponsorDiscount"](HUMAN)).toBe(4);
    reverseLatest(s);
    expect(foreign.zone).toBe("hand");
    expect(s.seat.appliedInfluence).toBe(before);
    expect(s.engine["nextSponsorDiscount"](HUMAN)).toBe(4);
  });

  it("Crawling Chaos is Drakh-only, discounts only the next sponsor or promote, and restores an unused discard", () => {
    const human = actionSetup("owner:294");
    human.seat.drakh = false;
    expect(human.engine["eventPlayLegal"](HUMAN, human.subject)).toBe(false);

    const s = actionSetup("owner:294");
    const holder = statPeer(s, "Human", "character", 1, HUMAN);
    const other = statPeer(s, "Narn", "character", 1, HUMAN);
    holder.chaos = 2;
    other.chaos = 1;
    must(playEvent(s));
    answer(s, "2");
    if (pending(s)?.resume.flow === "chaos-source") answer(s, holder.id);
    if (pending(s)?.resume.flow === "chaos-source") answer(s, holder.id);
    answer(s, "decline");
    expect(holder.chaos).toBe(0);
    expect(other.chaos).toBe(1);
    const first = addCharacter(s, "Human", "hand", 5);
    const paid = s.seat.appliedInfluence;
    must(sponsorThrough(s, first.id));
    expect(s.seat.appliedInfluence - paid).toBe(1);
    expect(s.engine["nextSponsorDiscount"](HUMAN)).toBe(0);
    s.sponsor.rotated = false;
    const second = addCharacter(s, "Human", "hand", 5);
    const again = s.seat.appliedInfluence;
    must(sponsorThrough(s, second.id));
    expect(s.seat.appliedInfluence - again).toBe(5);

    const fresh = actionSetup("owner:294");
    const token = statPeer(fresh, "Human", "character", 1, HUMAN);
    token.chaos = 3;
    must(playEvent(fresh));
    answer(fresh, "3");
    answer(fresh, "decline");
    expect(fresh.engine["nextSponsorDiscount"](HUMAN)).toBe(6);
    reverseLatest(fresh);
    expect(token.chaos).toBe(3);
    expect(fresh.engine["nextSponsorDiscount"](HUMAN)).toBe(0);

    const promoted = actionSetup("owner:294");
    const pile = statPeer(promoted, "Human", "character", 1, HUMAN);
    pile.chaos = 1;
    const character = addCharacter(promoted, "Human", "support", 3);
    must(playEvent(promoted));
    answer(promoted, "1");
    answer(promoted, "decline");
    const inner = promoted.engine["promotionCost"](promoted.seat, character) as number;
    must(chooseAction(promoted.engine, HUMAN, `promote:${character.id}`));
    if (pending(promoted)?.resume.flow === "sponsor-pick") answer(promoted, promoted.sponsor.id);
    expect(character.zone).toBe("innerCircle");
    expect(promoted.seat.appliedInfluence).toBe(Math.max(0, inner));
    expect(promoted.engine["nextSponsorDiscount"](HUMAN)).toBe(0);
  });

  it("Crawling Chaos can draw for 3 influence and does not refund a discount that was already used", () => {
    const s = actionSetup("owner:294");
    const holder = statPeer(s, "Human", "character", 1, HUMAN);
    holder.chaos = 1;
    const drawn = addCharacter(s, "Human", "hand", 1);
    drawn.zone = "deck";
    drawn.faceDown = true;
    s.engine.state.deckOrder[HUMAN] = [drawn.id, ...(s.engine.state.deckOrder[HUMAN] ?? []).filter(id => id !== drawn.id)];
    must(playEvent(s));
    answer(s, "0");
    const before = s.seat.appliedInfluence;
    answer(s, "draw");
    expect(drawn.zone).toBe("hand");
    expect(s.seat.appliedInfluence - before).toBe(3);
    reverseLatest(s);
    expect(drawn.zone).toBe("deck");
    expect(s.seat.appliedInfluence).toBe(before);

    const used = actionSetup("owner:294");
    const tokens = statPeer(used, "Human", "character", 1, HUMAN);
    tokens.chaos = 1;
    must(playEvent(used));
    answer(used, "1");
    answer(used, "decline");
    const recruit = addCharacter(used, "Human", "hand", 4);
    must(sponsorThrough(used, recruit.id));
    expect(tokens.chaos).toBe(0);
    reverseLatest(used);
    expect(tokens.chaos).toBe(0);
    expect(recruit.zone).toBe("support");
  });

  it("Hindsight readies only sponsor or promote rotations and lets supporting characters sponsor, not build", () => {
    const s = actionSetup("owner:643");
    s.sponsor.rotated = true;
    s.sponsor.rotationPurpose = { turn: s.engine.state.turn, action: "sponsor" };
    const attacker = addCharacter(s, "Human", "innerCircle", 3);
    attacker.rotated = true;
    const support = addCharacter(s, "Human", "support", 3);
    must(playEvent(s));
    expect(s.sponsor.rotated).toBe(false);
    expect(attacker.rotated).toBe(true);
    s.sponsor.rotated = true;
    const target = addCharacter(s, "Human", "hand", 4);
    const before = s.seat.appliedInfluence;
    must(sponsorThrough(s, target.id));
    expect(target.zone).toBe("support");
    expect(support.rotated).toBe(true);
    expect(s.seat.appliedInfluence - before).toBe(4);
    expect(s.engine["canBuild"](s.seat)).toBe(false);
    expect(spendable(factionOf(s.engine, HUMAN))).toBeGreaterThan(0);
  });
});
