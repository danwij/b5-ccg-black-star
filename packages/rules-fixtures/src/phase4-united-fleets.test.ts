import { describe, expect, it } from "vitest";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, factionOf, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { fleetPiece, markFaction, militaryConflict, offer, refresh, sponsorUnited, submitFleets, unitedTable } from "./united-fleets-fixtures";

describe("United Fleets", () => {
  it.each(["owner:520", "owner:1291", "owner:1529"])("%s remains sponsorable with nineteen fleets and a valid two-fleet cost", cardId => {
    const table = unitedTable(cardId);
    const human = fleetPiece(table.engine, HUMAN, "Human", 8);
    const narn = fleetPiece(table.engine, HUMAN, "Narn", 7);
    const extras = Array.from({ length: 17 }, () => fleetPiece(table.engine, HUMAN, "Human", 0));
    sponsorUnited(table, [human.id, narn.id]);
    expect(refresh(table).zone).toBe("support");
    expect(human.zone).toBe("discard");
    expect(narn.zone).toBe("discard");
    expect(extras.every(fleet => fleet.zone === "support")).toBe(true);
  });

  it.each(["one-race", "short-military"])("still rejects nineteen fleets with %s", mode => {
    const table = unitedTable();
    fleetPiece(table.engine, HUMAN, "Human", 8);
    fleetPiece(table.engine, HUMAN, mode === "one-race" ? "Human" : "Narn", mode === "one-race" ? 7 : 6);
    for (let i = 0; i < 17; i++) fleetPiece(table.engine, HUMAN, "Human", 0);
    offer(table);
    expect(table.engine.state.pending?.options.some(option => option.id === `united-fleet:${table.card.id}`)).toBe(false);
    expect(table.card.zone).toBe("hand");
  });

  it("sponsors for no influence and no rotation when two races have 15 current Military", () => {
    const table = unitedTable("owner:520");
    const human = fleetPiece(table.engine, HUMAN, "Human", 8);
    const narn = fleetPiece(table.engine, HUMAN, "Narn", 7);
    const leader = injectCard(table.engine, HUMAN, table.engine["deps"].catalog.get("fixture.human.diplomat")!, "support");
    leader.leaderOf = human.id;
    leader.printedDelta = { leadership: 5 };
    const bystander = fleetPiece(table.engine, HUMAN, "Minbari", 6);
    militaryConflict(table.engine, bystander.id);
    const influence = factionOf(table.engine, HUMAN).appliedInfluence;
    const rating = factionOf(table.engine, HUMAN).influenceRating;
    offer(table);
    expect(table.engine.state.pending?.options.some(option => option.id === `sponsor:${table.card.id}`)).toBe(false);
    expect(table.engine.state.pending?.options.some(option => option.id === `united-fleet:${table.card.id}`)).toBe(true);
    const snap = table.engine.snapshot();
    sponsorUnited(table, [human.id, narn.id]);
    expect(refresh(table).zone).toBe("support");
    expect(refresh(table).rotated).toBe(false);
    expect(refresh(table).lastEntryMethod).toBe("sponsor");
    expect(table.engine.state.instances[human.id].zone).toBe("discard");
    expect(table.engine.state.instances[narn.id].zone).toBe("discard");
    const released = table.engine.state.instances[leader.id];
    expect(released.zone).not.toBe("discard");
    expect(released.neutralized).toBe(false);
    expect(released.leaderOf).toBeNull();
    expect(table.engine.state.instances[bystander.id].zone).toBe("support");
    expect(table.engine.state.instances[bystander.id].neutralized).toBe(false);
    expect(factionOf(table.engine, HUMAN).appliedInfluence).toBe(influence);
    expect(factionOf(table.engine, HUMAN).influenceRating).toBe(rating);
    table.engine.restore(snap);
    expect(table.engine.state.instances[table.card.id].zone).toBe("hand");
    expect(table.engine.state.instances[human.id].zone).toBe("support");
    expect(table.engine.state.instances[leader.id].leaderOf).toBe(human.id);
  });

  it("rejects one race, neutral, same species, short current Military, and either elder mark", () => {
    const table = unitedTable("owner:1291");
    const human = fleetPiece(table.engine, HUMAN, "Human", 10);
    const same = fleetPiece(table.engine, HUMAN, "Human", 10);
    const neutral = fleetPiece(table.engine, HUMAN, "Neutral", 10);
    const drazi = fleetPiece(table.engine, HUMAN, "Non-Aligned", 8, ["Drazi"]);
    const abbai = fleetPiece(table.engine, HUMAN, "Non-Aligned", 8, ["Abbai"]);
    const plain = fleetPiece(table.engine, HUMAN, "Non-Aligned", 8);
    const ready = table.engine.snapshot();
    const reject = (ids: string[]) => {
      table.engine.restore(ready);
      offer(table);
      expect(play(table.engine, HUMAN, `united-fleet:${table.card.id}`).ok).toBe(true);
      expect(() => submitFleets(table.engine, HUMAN, ids)).toThrow(/15 current Military|two different races/);
      expect(table.engine.state.instances[table.card.id].zone).toBe("hand");
    };
    reject([human.id, same.id]);
    reject([human.id, neutral.id]);
    reject([plain.id, drazi.id]);
    table.engine.restore(ready);
    offer(table);
    expect(play(table.engine, HUMAN, `united-fleet:${table.card.id}`).ok).toBe(true);
    submitFleets(table.engine, HUMAN, [drazi.id, abbai.id]);
    expect(refresh(table).zone).toBe("support");
    const again = unitedTable("owner:1529");
    const wounded = fleetPiece(again.engine, HUMAN, "Human", 8);
    wounded.normalDamage = 2;
    const narnFleet = fleetPiece(again.engine, HUMAN, "Narn", 8);
    fleetPiece(again.engine, HUMAN, "Centauri", 15);
    expect(currentAbility(again.engine.state, wounded, again.engine["def"](wounded), "military", again.engine["deps"].catalog)).toBe(6);
    offer(again);
    expect(play(again.engine, HUMAN, `united-fleet:${again.card.id}`).ok).toBe(true);
    expect(() => submitFleets(again.engine, HUMAN, [wounded.id, narnFleet.id])).toThrow(/15 current Military/);
    const marked = unitedTable("owner:520");
    fleetPiece(marked.engine, HUMAN, "Human", 8);
    fleetPiece(marked.engine, HUMAN, "Narn", 8);
    markFaction(marked.engine, HUMAN, "shadow", 1);
    offer(marked);
    expect(marked.engine.state.pending?.options.some(option => option.id.startsWith("united-fleet:"))).toBe(false);
  });

  it("counts Babylon 5 and United as races and uses a leader's current Military", () => {
    const table = unitedTable("owner:520");
    const babylon = fleetPiece(table.engine, HUMAN, null, 8, [], ["Babylon 5"], "Babylon 5 Fighters");
    const shadow = fleetPiece(table.engine, HUMAN, "Shadow", 7);
    offer(table);
    expect(play(table.engine, HUMAN, `united-fleet:${table.card.id}`).ok).toBe(true);
    submitFleets(table.engine, HUMAN, [babylon.id, shadow.id]);
    expect(refresh(table).zone).toBe("support");
    const second = unitedTable("owner:1291");
    const united = fleetPiece(second.engine, HUMAN, null, 15, [], [], "First United Fleet");
    second.engine["deps"].catalog.set(united.definitionId, {
      ...second.engine["deps"].catalog.get(united.definitionId)!,
      behaviorRefsByRuleset: { "published-original-v1": "fleet.first-united-fleet" },
    });
    const minbari = fleetPiece(second.engine, HUMAN, "Minbari", 0);
    offer(second);
    expect(play(second.engine, HUMAN, `united-fleet:${second.card.id}`).ok).toBe(true);
    submitFleets(second.engine, HUMAN, [united.id, minbari.id]);
    expect(refresh(second).zone).toBe("support");
  });

  it("stops Shadow and Vorlon fleet participation only while First United Fleet is an unneutralized participant", () => {
    const table = unitedTable("owner:520");
    const human = fleetPiece(table.engine, HUMAN, "Human", 8);
    const narn = fleetPiece(table.engine, HUMAN, "Narn", 8);
    sponsorUnited(table, [human.id, narn.id]);
    const shadow = fleetPiece(table.engine, NARN, "Shadow", 5);
    const ordinary = fleetPiece(table.engine, NARN, "Centauri", 5);
    const conflict = militaryConflict(table.engine, refresh(table).id);
    expect(table.engine["canParticipate"](shadow, table.engine.state.conflicts[0], "oppose")).toBe(false);
    expect(table.engine["canParticipate"](ordinary, table.engine.state.conflicts[0], "oppose")).toBe(true);
    expect(play(table.engine, NARN, `oppose:${shadow.id}:${conflict}`).ok).toBe(false);
    refresh(table).neutralized = true;
    expect(table.engine["canParticipate"](shadow, table.engine.state.conflicts[0], "oppose")).toBe(true);
    refresh(table).neutralized = false;
    refresh(table).suppressed = true;
    expect(table.engine["canParticipate"](shadow, table.engine.state.conflicts[0], "oppose")).toBe(true);
  });

  it("lets only the ambassador lead Second United Fleet, using Diplomacy without rewriting Leadership", () => {
    const table = unitedTable("owner:1291");
    const human = fleetPiece(table.engine, HUMAN, "Human", 8);
    const narn = fleetPiece(table.engine, HUMAN, "Narn", 8);
    sponsorUnited(table, [human.id, narn.id]);
    const ambassador = table.engine.state.instances[factionOf(table.engine, HUMAN).ambassadorInstanceId!]!;
    ambassador.printedDelta = { ...(ambassador.printedDelta ?? {}), diplomacy: 4, leadership: -20 };
    ambassador.rotated = false;
    ambassador.neutralized = false;
    const fleet = refresh(table);
    const diplomacy = currentAbility(table.engine.state, ambassador, table.engine["def"](ambassador), "diplomacy", table.engine["deps"].catalog);
    expect(currentAbility(table.engine.state, ambassador, table.engine["def"](ambassador), "leadership", table.engine["deps"].catalog)).toBe(0);
    expect(diplomacy).toBeGreaterThan(0);
    expect(table.engine["fleetLeaderAdmissionAllowed"](ambassador, fleet)).toBe(true);
    table.engine["lead"](HUMAN, ambassador.id, fleet.id);
    expect(table.engine.state.instances[ambassador.id].leaderOf).toBe(fleet.id);
    expect(currentAbility(table.engine.state, fleet, table.engine["def"](fleet), "military", table.engine["deps"].catalog)).toBe(15 + diplomacy);
    expect(currentAbility(table.engine.state, ambassador, table.engine["def"](ambassador), "leadership", table.engine["deps"].catalog)).toBe(0);
    const other = injectCard(table.engine, HUMAN, table.engine["deps"].catalog.get("fixture.human.diplomat")!, "support");
    other.printedDelta = { diplomacy: 7, leadership: -20 };
    other.rotated = false;
    expect(table.engine["fleetLeaderAdmissionAllowed"](other, fleet)).toBe(false);
    fleet.suppressed = true;
    expect(table.engine["fleetLeaderAdmissionAllowed"](ambassador, fleet)).toBe(false);
    expect(currentAbility(table.engine.state, fleet, table.engine["def"](fleet), "military", table.engine["deps"].catalog)).toBe(15);
  });

  it("adds the other fleet's Shadow and Vorlon marks to Third United Fleet attack damage", () => {
    const table = unitedTable("owner:1529");
    const human = fleetPiece(table.engine, HUMAN, "Human", 8);
    const narn = fleetPiece(table.engine, HUMAN, "Narn", 8);
    sponsorUnited(table, [human.id, narn.id]);
    const target = fleetPiece(table.engine, NARN, "Human", 30);
    markFaction(table.engine, NARN, "shadow", 2);
    markFaction(table.engine, NARN, "vorlon", 1);
    const conflict = militaryConflict(table.engine, target.id);
    table.engine.state.conflicts[0].commitments[0].seatId = NARN;
    table.engine.state.conflicts[0].commitments[0].sideSeat = NARN;
    const attack = `attack:${refresh(table).id}:${target.id}:${conflict}`;
    expect(table.engine["unitedFleetAttackBonus"](refresh(table), target)).toBe(3);
    const character = Object.values(table.engine.state.instances).find(card => card.controllerSeat === NARN && table.engine["def"](card).primaryType === "character")!;
    expect(table.engine["unitedFleetAttackBonus"](refresh(table), character)).toBe(0);
    refresh(table).suppressed = true;
    expect(table.engine["unitedFleetAttackBonus"](refresh(table), target)).toBe(0);
    refresh(table).suppressed = false;
    offer(table);
    expect(table.engine.state.pending?.options.some(option => option.id === attack)).toBe(true);
    expect(play(table.engine, HUMAN, attack).ok).toBe(true);
    expect(table.engine.state.instances[target.id].normalDamage).toBe(18);
  });
});
