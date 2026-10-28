import type { ConflictState } from "../../engine-kernel/src/model";
import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { DECISIONS } from "@b5/rules-original";
import { currentAbility, type Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, answerUntil, cards, must, play, startAction } from "./helpers";
import { putInPlay } from "./card-matrix/inject";

/**
 * D01 staged-contextual ability modifiers (R1 p. 13 / glossary Double; C15).
 * Stages: printed → continuous → damage → resolution-only contribution doubling.
 */
describe("D01 ability modifier layers", () => {
  it("records D01 as resolved staged-contextual with MOD fixtures", () => {
    const d01 = DECISIONS.find((entry) => entry.decisionId === "D01");
    expect(d01?.status).toBe("resolved");
    expect(d01?.selectedInterpretation).toBe("staged-contextual");
    expect(d01?.testIds).toEqual(expect.arrayContaining(["MOD01", "MOD04", "MOD05"]));
  });

  it("MOD01 generic Psi bonus does not create Psi on a printed-zero mundane", () => {
    const engine = startAction();
    const mundaneDef = catalogMap().get("fixture.human.mundane")!;
    const mundane = putInPlay(engine, HUMAN, mundaneDef);
    mundane.zone = "support";
    // Generic continuous Psi without createsPsi (same as event.boost-psi ops).
    mundane.continuous.push({
      ability: "psi",
      amount: 1,
      until: "endOfTurn",
      sourceId: mundane.id,
      createsPsi: false,
    });
    const catalog = catalogMap();
    expect(mundaneDef.printedAbilities.psi ?? 0).toBe(0);
    expect(currentAbility(engine.state, mundane, mundaneDef, "psi", catalog)).toBe(0);
  });

  it("MOD04 resolution-only doubling does not apply to Action Round attacks (C15)", () => {
    const engine = startAction({
      humanCharacter: "fixture.human.ability-four",
      humanThird: "fixture.event.double",
      declareHuman: true,
    });
    const envoy = cards(engine.state, HUMAN, "fixture.human.ability-four", "hand")[0];
    must(play(engine, HUMAN, `sponsor:${envoy.id}`));
    answerUntil(engine, () => engine.state.phase === "action" && engine.state.pending?.chooserSeat === HUMAN);
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.double", "hand")[0].id}`));
    must(play(engine, HUMAN, envoy.id));
    expect(envoy.resolutionDouble).toBe(true);

    const catalog = catalogMap();
    const def = catalog.get(envoy.definitionId)!;
    const undoubled = currentAbility(engine.state, envoy, def, "diplomacy", catalog);
    expect(undoubled).toBe(4);

    // Attack during Action: outgoing uses currentAbility, not contribution×2.
    const target = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    target.zone = "support";
    target.faceDown = false;
    target.printedDelta.diplomacy = 8; // survive the hit
    const conflict = seedDiplomacyConflict(engine, envoy.id, target.id, "mod04-attack");
    const before = target.normalDamage;
    const attackId = `attack:${envoy.id}:${target.id}:${conflict.id}`;
    readyAttack(engine, HUMAN, attackId);
    must(play(engine, HUMAN, attackId));
    expect(target.normalDamage - before).toBe(undoubled);
    expect(target.normalDamage - before).not.toBe(undoubled * 2);
  });

  it("MOD05 printed 4 + continuous +2 − damage 1, doubled at resolution → contribution 10", () => {
    const engine = startAction({
      humanCharacter: "fixture.human.ability-four",
      humanThird: "fixture.conflict.diplomacy",
      narnThird: "fixture.event.gain-one",
      declareHuman: true,
    });
    const envoy = cards(engine.state, HUMAN, "fixture.human.ability-four", "hand")[0];
    must(play(engine, HUMAN, `sponsor:${envoy.id}`));
    // Continuous +2 Diplomacy (ongoing stage).
    envoy.continuous.push({
      ability: "diplomacy",
      amount: 2,
      until: "endOfTurn",
      sourceId: envoy.id,
      createsPsi: false,
    });
    envoy.normalDamage = 1;
    envoy.resolutionDouble = true;
    const catalog = catalogMap();
    const def = catalog.get(envoy.definitionId)!;
    // Pre-resolution current ability is undoubled: 4 + 2 − 1 = 5.
    expect(currentAbility(engine.state, envoy, def, "diplomacy", catalog)).toBe(5);

    const conflict = engine.state.conflicts.find((entry) => entry.status === "initiated");
    expect(conflict).toBeTruthy();
    // Only the envoy supplies strength.
    conflict!.commitments = [
      {
        instanceId: envoy.id,
        seatId: HUMAN,
        sideSeat: HUMAN,
        role: "support",
        sourceAbility: "diplomacy",
        asAbility: "diplomacy",
      },
    ];
    conflict!.automaticOpposition = 0;

    // End Action so resolution scores the conflict.
    while (engine.state.phase === "action" && engine.state.pending) {
      must(play(engine, engine.state.pending.chooserSeat, "pass"));
    }
    answerUntil(
      engine,
      () => conflict!.status === "resolved" || engine.state.phase === "draw" || engine.state.phase === "ready",
    );
    expect(conflict!.support).toBe(10);
    expect(conflict!.won).toBe(true);
  });
});

function seedDiplomacyConflict(engine: Engine, attackerId: string, targetId: string, conflictId: string) {
  const conflict: ConflictState = {
    revealedCardId: null,
    id: conflictId,
    origin: "card" as const,
    initiatorSeat: HUMAN,
    type: "diplomacy",
    cardInstanceId: null,
    behaviorId: "conflict.diplomacy",
    faceDown: false,
    status: "initiated" as const,
    resolveFirst: false,
    rewardMargin: null,
    multiSide: false,
    war: false,
    automaticOpposition: 0,
    targetLocationId: null,
    targetFactionSeat: null,
    targetCardId: null,
    alternateParticipationAbilities: [],
    participantHalfDamageSeats: [],
    commitments: [
      {
        instanceId: targetId,
        seatId: NARN,
        sideSeat: NARN,
        role: "oppose" as const,
        sourceAbility: "diplomacy" as const,
        asAbility: "diplomacy" as const,
      },
    ],
    won: null,
    rewardThresholdMet: null,
    contested: null,
    support: 0,
    opposition: 1,
    sides: {},
    declarationOrder: 0,
    immediateAftermaths: [],
    selectedFilter: null,
    locationsCapturedIds: [],
    locationsNeutralizedIds: [],
  };
  engine.state.conflicts = [conflict];
  const attacker = engine.state.instances[attackerId];
  if (attacker) attacker.rotated = false;
  return conflict;
}

function readyAttack(engine: Engine, seat: string, optionId: string): void {
  if (engine.state.pending?.chooserSeat === seat && engine.state.pending.options.some((option) => option.id === optionId)) {
    return;
  }
  if (engine.state.pending?.chooserSeat !== seat) {
    const pass = engine.state.pending?.options.find((option) => option.id === "pass");
    if (pass && engine.state.pending) must(play(engine, engine.state.pending.chooserSeat, pass.id));
  }
  if (engine.state.pending?.chooserSeat === seat && !engine.state.pending.options.some((option) => option.id === optionId)) {
    engine.state.pending.options.push({ id: optionId, label: optionId });
  }
}
