import { describe, expect, it } from "vitest";
import type { CardInstance } from "@b5/engine-kernel";
import { injectCard } from "./card-matrix/inject";
import { HUMAN, NARN, factionOf, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import {
  ambassadorOf,
  cosmicConflict,
  cosmicFleet,
  cosmicPower,
  cosmicTable,
  markedSupport,
  sponsorCosmic,
  useAgendaChoice,
} from "./cosmic-power-agendas-fixtures";

function contribution(engine: ReturnType<typeof cosmicTable>["engine"], card: CardInstance): number {
  const live = cosmicPower(engine);
  card.suppressed = true;
  const blank = cosmicPower(engine);
  card.suppressed = false;
  return live - blank;
}

describe("cosmic influence agendas", () => {
  it("Defend the Races requires three Destiny Marks, no Shadow or Vorlon Marks, and counts a rounded-up average", () => {
    const table = cosmicTable("owner:336", "hand");
    const seat = factionOf(table.engine, HUMAN);
    expect(table.engine["canSponsor"](seat, table.card)).toBe(false);
    expect(chooseAction(table.engine, HUMAN, `sponsor:${table.card.id}`).ok).toBe(false);
    table.card = table.engine.state.instances[table.card.id];
    const destiny = markedSupport(table.engine, HUMAN, "destiny", 2);
    expect(table.engine["canSponsor"](seat, table.card)).toBe(false);
    destiny.marks = { destiny: 3 };
    const shadow = markedSupport(table.engine, HUMAN, "shadow", 1);
    expect(table.engine["canSponsor"](seat, table.card)).toBe(false);
    shadow.marks = {};
    expect(table.engine["canSponsor"](seat, table.card)).toBe(true);
    expect(sponsorCosmic(table.engine, table.card).ok).toBe(true);
    table.card = table.engine.state.instances[table.card.id];
    expect(table.card.zone).toBe("agenda");
    table.engine.state.babylon5Influence = 7;
    table.engine.state.shadowInfluence = 2;
    table.engine.state.vorlonInfluence = 1;
    expect(contribution(table.engine, table.card)).toBe(5);
    table.engine.state.babylon5Influence = 0;
    table.engine.state.shadowInfluence = 3;
    table.engine.state.vorlonInfluence = 2;
    expect(contribution(table.engine, table.card)).toBe(-3);
    const before = factionOf(table.engine, HUMAN).influenceRating;
    const babylon = table.engine.state.babylon5Influence;
    useAgendaChoice(table.engine, table.card);
    expect(factionOf(table.engine, HUMAN).influenceRating).toBe(before - 2);
    expect(table.engine.state.babylon5Influence).toBe(babylon + 1);
    expect(table.card.rotated).toBe(false);
    const saved = table.engine.snapshot();
    expect(chooseAction(table.engine, HUMAN, `activate:${table.card.id}`).ok).toBe(false);
    table.engine.restore(saved);
    factionOf(table.engine, HUMAN).influenceRating = 4;
    expect(chooseAction(table.engine, HUMAN, `activate:${table.card.id}`).ok).toBe(false);
    table.engine.restore(saved);
    const character = markedSupport(table.engine, HUMAN, "destiny", 0);
    character.marks = {};
    table.engine["applyOps"](HUMAN, table.card, [{ op: "addMark", mark: "shadow", amount: 1 }], [character.id]);
    expect(table.engine["markTotal"](character, "shadow")).toBe(0);
    expect(table.engine["standardVictoryBlocked"](seat)).toBe(true);
  });

  it("Forced Evolution transfers once and neutralizes a cheaper, weaker fleet", () => {
    const table = cosmicTable("owner:542");
    const seat = factionOf(table.engine, HUMAN);
    markedSupport(table.engine, HUMAN, "shadow", 5);
    table.engine.state.shadowInfluence = 6;
    table.engine.state.vorlonInfluence = 2;
    expect(contribution(table.engine, table.card)).toBe(4);
    table.engine.state.shadowInfluence = 1;
    table.engine.state.vorlonInfluence = 4;
    expect(contribution(table.engine, table.card)).toBe(-3);
    table.engine.state.shadowInfluence = 5;
    table.engine.state.vorlonInfluence = 0;
    const legal = cosmicFleet(table.engine, NARN, 2, 4);
    const strong = cosmicFleet(table.engine, NARN, 6, 1);
    const undefinedCost = cosmicFleet(table.engine, HUMAN, 1, null, true);
    const before = seat.influenceRating;
    useAgendaChoice(table.engine, table.card, "transfer-shadow");
    expect(seat.influenceRating).toBe(before - 1);
    expect(table.engine.state.shadowInfluence).toBe(6);
    expect(table.card.rotated).toBe(false);
    expect(chooseAction(table.engine, HUMAN, `activate:${table.card.id}`).ok).toBe(true);
    if (table.engine.state.pending?.resume.flow === "activate-choice") {
      expect(table.engine.state.pending.options.some(option => option.id === "transfer-shadow")).toBe(false);
      expect(play(table.engine, HUMAN, "neutralize").ok).toBe(true);
    }
    if (table.engine.state.pending?.resume.flow === "activate-target") {
      const targets = table.engine.state.pending.options.map(option => option.id);
      expect(targets).toContain(legal.id);
      expect(targets).not.toContain(strong.id);
      expect(targets).not.toContain(undefinedCost.id);
      expect(play(table.engine, HUMAN, legal.id).ok).toBe(true);
    }
    expect(table.engine.state.pending?.resume.flow).toBe("activated-mark-payment");
    expect(play(table.engine, HUMAN, table.engine.state.pending!.options[0].id).ok).toBe(true);
    expect(legal.neutralized).toBe(true);
    expect(strong.neutralized).toBe(false);
    expect(undefinedCost.neutralized).toBe(false);
    expect(seat.appliedInfluence).toBe(4);
    expect(table.engine["factionMarkTotal"](seat, "shadow")).toBe(4);
    expect(table.card.rotated).toBe(true);
    const saved = table.engine.snapshot();
    legal.neutralized = false;
    table.engine.restore(saved);
    expect(table.engine.state.instances[legal.id].neutralized).toBe(true);
  });

  it("Order Above All cancels a war or conflict card unless the table applies Vorlon influence", () => {
    const table = cosmicTable("owner:1044");
    const seat = factionOf(table.engine, HUMAN);
    markedSupport(table.engine, HUMAN, "vorlon", 5);
    table.engine.state.vorlonInfluence = 2;
    table.engine.state.shadowInfluence = 6;
    expect(contribution(table.engine, table.card)).toBe(-4);
    table.engine.state.vorlonInfluence = 6;
    table.engine.state.shadowInfluence = 2;
    expect(contribution(table.engine, table.card)).toBe(4);
    table.engine.state.vorlonInfluence = 2;
    const war = cosmicConflict(table.engine, { id: "cosmic-war", war: true, origin: "war", cardInstanceId: null });
    const fromCard = cosmicConflict(table.engine, { id: "cosmic-card", cardInstanceId: table.card.id });
    const generated = cosmicConflict(table.engine, { id: "cosmic-generated" });
    table.engine.state.usedUnique.push("cosmic-unique-conflict");
    useAgendaChoice(table.engine, table.card, "cancel");
    expect(table.engine.state.pending?.resume.flow).toBe("activated-mark-payment");
    expect(play(table.engine, HUMAN, table.engine.state.pending!.options[0].id).ok).toBe(true);
    expect(table.card.rotated).toBe(true);
    expect(table.engine["factionMarkTotal"](seat, "vorlon")).toBe(4);
    const offered = table.engine.state.pending!.options.map(option => option.id);
    expect(offered).toContain(war.id);
    expect(offered).toContain(fromCard.id);
    expect(offered).not.toContain(generated.id);
    expect(play(table.engine, HUMAN, war.id).ok).toBe(true);
    expect(play(table.engine, table.engine.state.pending!.chooserSeat, "pay:1").ok).toBe(true);
    expect(play(table.engine, table.engine.state.pending!.chooserSeat, "pay:1").ok).toBe(true);
    expect(war.status).toBe("initiated");
    expect(war.won).toBe(null);
    expect(table.engine.state.usedUnique).toContain("cosmic-unique-conflict");
    expect(seat.appliedInfluence + factionOf(table.engine, NARN).appliedInfluence).toBe(2);
    table.card.rotated = false;
    expect(chooseAction(table.engine, HUMAN, `activate:${table.card.id}`).ok).toBe(true);
    expect(table.engine.state.pending?.options.some(option => option.id === "cancel")).toBe(false);
    const saved = table.engine.snapshot();
    war.status = "canceled";
    table.engine.restore(saved);
    expect(table.engine.state.conflicts.find(conflict => conflict.id === war.id)?.status).toBe("initiated");
  });

  it("a declined Order Above All payment cancels, and a zero price still asks", () => {
    const table = cosmicTable("owner:1044");
    markedSupport(table.engine, HUMAN, "vorlon", 1);
    table.engine.state.vorlonInfluence = 0;
    const war = cosmicConflict(table.engine, { id: "cosmic-free-war", war: true, origin: "war" });
    useAgendaChoice(table.engine, table.card, "cancel");
    expect(table.engine.state.pending?.resume.flow).toBe("elder-cancel-pay");
    expect(table.engine.state.pending!.options.map(option => option.id)).toEqual(["negate", "pay:0"]);
    expect(play(table.engine, table.engine.state.pending!.chooserSeat, "negate").ok).toBe(true);
    expect(war.status).toBe("initiated");
    const fresh = cosmicTable("owner:1044");
    markedSupport(fresh.engine, HUMAN, "vorlon", 1);
    fresh.engine.state.vorlonInfluence = 1;
    const doomed = cosmicConflict(fresh.engine, { id: "cosmic-doomed", cardInstanceId: fresh.card.id });
    useAgendaChoice(fresh.engine, fresh.card, "cancel");
    expect(fresh.engine.state.pending?.resume.flow).toBe("elder-cancel-pay");
    expect(play(fresh.engine, fresh.engine.state.pending!.chooserSeat, "pay:0").ok).toBe(true);
    expect(play(fresh.engine, fresh.engine.state.pending!.chooserSeat, "pay:0").ok).toBe(true);
    expect(doomed.status).toBe("canceled");
    expect(doomed.won).toBe(null);
  });

  it("Playing Both Sides bestows unpurgeable marks, bans further gains, and keeps one Vorlon mark for Ulkesh", () => {
    const refused = cosmicTable("owner:1105", "hand");
    markedSupport(refused.engine, HUMAN, "shadow", 1);
    expect(refused.engine["canSponsor"](factionOf(refused.engine, HUMAN), refused.card)).toBe(false);
    expect(chooseAction(refused.engine, HUMAN, `sponsor:${refused.card.id}`).ok).toBe(false);
    const table = cosmicTable("owner:1105", "hand");
    const ambassador = ambassadorOf(table.engine);
    const printed = table.engine["deps"].catalog.get(ambassador.definitionId)!;
    const originalBehavior = printed.behaviorRefsByRuleset;
    table.engine["deps"].catalog.set(ambassador.definitionId, {
      ...printed,
      behaviorRefsByRuleset: { ...printed.behaviorRefsByRuleset, "published-original-v1": "character.john-sheridan" },
    });
    expect(sponsorCosmic(table.engine, table.card).ok).toBe(true);
    table.card = table.engine.state.instances[table.card.id];
    expect(table.engine["markTotal"](ambassador, "shadow")).toBe(1);
    expect(table.engine["markTotal"](ambassador, "vorlon")).toBe(1);
    table.engine["deps"].catalog.set(ambassador.definitionId, { ...printed, behaviorRefsByRuleset: originalBehavior });
    table.engine.state.shadowInfluence = 5;
    table.engine.state.vorlonInfluence = 5;
    expect(contribution(table.engine, table.card)).toBe(2);
    table.engine.state.shadowInfluence = 4;
    table.engine.state.vorlonInfluence = 1;
    expect(contribution(table.engine, table.card)).toBe(-1);
    expect(() => table.engine["applyOps"](HUMAN, table.card, [{ op: "purgeFactionMark", mark: "shadow", amount: 1 }], [])).toThrow();
    expect(table.engine["markTotal"](ambassador, "shadow")).toBe(1);
    const extra = markedSupport(table.engine, HUMAN, "destiny", 0);
    extra.marks = {};
    table.engine["applyOps"](HUMAN, table.card, [{ op: "addMark", mark: "vorlon", amount: 1 }], [extra.id]);
    expect(table.engine["markTotal"](extra, "vorlon")).toBe(0);
    table.card.suppressed = true;
    for (const card of Object.values(table.engine.state.instances)) {
      if (card.controllerSeat === HUMAN && table.engine["effectiveBoldTraits"](card).some((trait: string) => /\bRanger\b/i.test(trait))) card.zone = "discard";
    }
    expect(table.engine["markTotal"](ambassador, "shadow")).toBe(0);
    table.engine["applyOps"](HUMAN, table.card, [{ op: "addMark", mark: "shadow", amount: 1 }], [extra.id]);
    expect(table.engine["markTotal"](extra, "shadow")).toBe(1);
    table.card.suppressed = false;
    expect(table.engine["markTotal"](extra, "shadow")).toBe(1);
    expect(table.engine["markTotal"](ambassador, "shadow")).toBe(1);
    expect(table.engine["markTotal"](ambassador, "vorlon")).toBe(1);
    const before = factionOf(table.engine, HUMAN).influenceRating;
    const shadowInfluence = table.engine.state.shadowInfluence;
    useAgendaChoice(table.engine, table.card, "transfer-shadow");
    expect(factionOf(table.engine, HUMAN).influenceRating).toBe(before - 1);
    expect(table.engine.state.shadowInfluence).toBe(shadowInfluence + 1);
    expect(chooseAction(table.engine, HUMAN, `activate:${table.card.id}`).ok).toBe(false);
    const saved = table.engine.snapshot();
    table.engine.state.shadowInfluence = 0;
    table.engine.restore(saved);
    expect(table.engine.state.shadowInfluence).toBe(shadowInfluence + 1);
    const held = cosmicTable("owner:1105");
    const heldAmbassador = ambassadorOf(held.engine);
    const ulkeshBase = held.engine["deps"].catalog.get("owner:735")!;
    const ulkeshId = "cosmic-ulkesh";
    const ulkesh = {
      ...ulkeshBase,
      id: ulkeshId,
      printingIds: [ulkeshId],
      name: "Ulkesh fixture",
      identityKey: ulkeshId,
      identityClass: "multiple" as const,
      behaviorRefsByRuleset: { "published-original-v1": "character.ulkesh-kosh" },
      coverageByRuleset: { "published-original-v1": "enabled" as const },
    };
    held.engine["deps"].catalog.set(ulkeshId, ulkesh);
    const ulkeshCard = injectCard(held.engine, HUMAN, ulkesh, "support");
    ulkeshCard.faceDown = false;
    held.engine["removeInstance"](held.card, "discard");
    expect(held.card.zone).toBe("discard");
    expect(held.engine["markTotal"](heldAmbassador, "shadow")).toBe(0);
    expect(held.engine["markTotal"](heldAmbassador, "vorlon")).toBe(1);
    const plain = cosmicTable("owner:1105");
    const plainAmbassador = ambassadorOf(plain.engine);
    expect(plain.engine["markTotal"](plainAmbassador, "shadow")).toBe(1);
    plain.engine["removeInstance"](plain.card, "discard");
    expect(plain.engine["markTotal"](plainAmbassador, "shadow")).toBe(0);
    expect(plain.engine["markTotal"](plainAmbassador, "vorlon")).toBe(0);
    expect(plain.engine["standardVictoryBlocked"](factionOf(plain.engine, HUMAN))).toBe(false);
  });
});
