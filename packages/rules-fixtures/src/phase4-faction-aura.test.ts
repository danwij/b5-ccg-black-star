import { describe, expect, it } from "vitest";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import {
  auraTable,
  declareAura,
  findAuraConflict,
  fleetStrike,
  grantVorlonMarks,
  military,
  placeFleet,
  placeLocation,
  scoreAura,
} from "./faction-aura-fixtures";

describe("faction aura conflicts", () => {
  it("charges Babylon 5 for a fleet attack even when Establish Base fails", () => {
    const engine = auraTable();
    const before = engine.state.babylon5Influence;
    const declared = declareAura(engine, "owner:460");
    const conflict = findAuraConflict(engine, declared);
    conflict.status = "initiated";
    conflict.faceDown = false;
    const attacker = placeFleet(engine, NARN);
    const target = placeFleet(engine, HUMAN);
    fleetStrike(engine, attacker, target, conflict.id);
    scoreAura(engine, declared, 0, 8);
    expect(findAuraConflict(engine, declared).won).toBe(false);
    expect(engine.state.babylon5Influence).toBe(before - 2);
    expect(engine.state.instances[declared.id].convertedCardType).toBeUndefined();
  });

  it("adds the second Military only while a Military conflict targets that faction", () => {
    const engine = auraTable();
    const fleet = placeFleet(engine, HUMAN);
    const declared = declareAura(engine, "owner:460");
    scoreAura(engine, declared, 5);
    const base = military(engine, fleet);
    engine.state.conflicts.push({
      id: "military-target", origin: "card", initiatorSeat: NARN, type: "military", cardInstanceId: null, revealedCardId: null,
      behaviorId: "conflict.military", faceDown: false, status: "initiated", resolveFirst: false, rewardMargin: null,
      multiSide: false, war: false, automaticOpposition: 0, targetLocationId: null, targetFactionSeat: HUMAN, targetCardId: null, alternateOppositionAbilities: [], halfAlternateOppositionAbilities: [],
      alternateParticipationAbilities: [], participantHalfDamageSeats: [], commitments: [],
      won: null, rewardThresholdMet: null, contested: null, support: 0, opposition: 0, sides: {}, declarationOrder: 1,
      immediateAftermaths: [], selectedFilter: null, locationsCapturedIds: [], locationsNeutralizedIds: [],
    });
    expect(military(engine, fleet)).toBe(base + 1);
    engine.state.instances[declared.id].suppressed = true;
    expect(military(engine, fleet)).toBe(base - 1);
  });

  it("lets a second Technological Espionage name a different race and adds damage only against that race's fleets", () => {
    const engine = auraTable();
    const first = declareAura(engine, "owner:1455");
    must(play(engine, HUMAN, "Narn"));
    scoreAura(engine, first, 6);
    findAuraConflict(engine, first).status = "resolved";
    const second = declareAura(engine, "owner:1455");
    must(play(engine, HUMAN, "Human"));
    scoreAura(engine, second, 6);
    expect(engine.state.instances[second.id].convertedCardType).toBe("enhancement");
    expect(engine.state.instances[second.id].designatedRace).toBe("Human");
    const attacker = placeFleet(engine, HUMAN);
    const narn = placeFleet(engine, NARN);
    const attackMilitary = military(engine, attacker);
    expect(fleetStrike(engine, attacker, narn)).toBe(attackMilitary + 1);
    const returnStrike = placeFleet(engine, NARN);
    const defender = placeFleet(engine, HUMAN);
    const returnMilitary = military(engine, returnStrike);
    const defenderMilitary = military(engine, defender);
    expect(fleetStrike(engine, returnStrike, defender)).toBe(returnMilitary);
    expect(returnStrike.normalDamage + returnStrike.severeDamage).toBe(defenderMilitary + 1);
    const humanAttacker = placeFleet(engine, HUMAN);
    const foreignHuman = placeFleet(engine, NARN, "fixture.human.cruiser");
    const humanMilitary = military(engine, humanAttacker);
    expect(fleetStrike(engine, humanAttacker, foreignHuman)).toBe(humanMilitary + 1);
    engine.state.instances[first.id].suppressed = true;
    engine.state.instances[second.id].suppressed = true;
    const quiet = placeFleet(engine, NARN);
    const plain = placeFleet(engine, HUMAN);
    const plainMilitary = military(engine, plain);
    expect(fleetStrike(engine, plain, quiet)).toBe(plainMilitary);
  });

  it("follows the current Vorlon influence and leaves another faction's locations unchanged", () => {
    const engine = auraTable();
    grantVorlonMarks(engine, 5);
    engine.state.vorlonInfluence = 1;
    const location = placeLocation(engine, HUMAN);
    const foreign = placeLocation(engine, NARN);
    const declared = declareAura(engine, "owner:1637");
    scoreAura(engine, declared, 4);
    expect(military(engine, location) - military(engine, foreign)).toBe(1);
    engine.state.vorlonInfluence = 4;
    expect(military(engine, location) - military(engine, foreign)).toBe(2);
    expect(factionOf(engine, HUMAN).influenceRating).toBe(20);
  });
});
