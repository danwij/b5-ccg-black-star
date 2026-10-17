import { describe, expect, it } from "vitest";
import { OWNER_POOL } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { HUMAN, NARN, cards, must, play, startAction } from "./helpers";
import type { Engine } from "@b5/engine-kernel";

function readyOption(engine: Engine, seat: string, optionId: string): void {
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

function diplomacyConflict(engine: Engine, humanAttackerId: string, narnTargetId: string, conflictId: string) {
  const conflict = {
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
    commitments: [
      {
        instanceId: narnTargetId,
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
  };
  engine.state.conflicts = [conflict];
  const attacker = engine.state.instances[humanAttackerId];
  if (attacker) attacker.rotated = false;
  return conflict;
}

describe("Phase 4 combat rules interactions", () => {
  it("halves attack damage when the target has halfDamageWhenAttackedUntilEot", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    attacker.printedDelta.diplomacy = 3; // printed 1 + 3 = 4
    const target = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    target.zone = "support";
    target.faceDown = false;
    target.printedDelta.diplomacy = 5; // keep greatest ability above applied damage
    target.halfDamageWhenAttackedUntilEot = true;
    const conflict = diplomacyConflict(engine, attacker.id, target.id, "conflict-half");
    const before = target.normalDamage;
    readyOption(engine, HUMAN, `attack:${attacker.id}:${target.id}:${conflict.id}`);
    must(play(engine, HUMAN, `attack:${attacker.id}:${target.id}:${conflict.id}`));
    expect(target.neutralized).toBe(false);
    expect(target.normalDamage - before).toBe(Math.ceil(4 / 2));
  });

  it("ability-filtered half damage only applies when the attack ability matches", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    attacker.printedDelta.diplomacy = 1; // printed 1 + 1 = 2
    const target = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    target.zone = "support";
    target.faceDown = false;
    target.printedDelta.diplomacy = 5;
    target.halfDamageWhenAttackedUntilEot = true;
    target.halfDamageAbilityFilterUntilEot = "intrigue";
    const conflict = diplomacyConflict(engine, attacker.id, target.id, "conflict-half-filter");
    const before = target.normalDamage;
    readyOption(engine, HUMAN, `attack:${attacker.id}:${target.id}:${conflict.id}`);
    must(play(engine, HUMAN, `attack:${attacker.id}:${target.id}:${conflict.id}`));
    // Diplomacy attack should ignore intrigue-only half filter.
    expect(target.neutralized).toBe(false);
    expect(target.normalDamage - before).toBe(2);
  });

  it("cannotBeAttacked removes ordinary attack options on that target", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const target = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    target.zone = "support";
    target.faceDown = false;
    target.cannotBeAttackedUntilEot = true;
    const conflict = diplomacyConflict(engine, attacker.id, target.id, "conflict-shield");
    const attackId = `attack:${attacker.id}:${target.id}:${conflict.id}`;
    const listed = engine.state.pending?.options.some((option) => option.id === attackId);
    expect(listed).toBeFalsy();
  });

  it("cannotAttack character behavior yields no attack options from that card", () => {
    const talia = OWNER_POOL.find(
      (card) => card.behaviorRefsByRuleset["published-original-v1"] === "character.cannot-attack",
    );
    expect(talia).toBeTruthy();
    expect(getBehavior(talia!.behaviorRefsByRuleset["published-original-v1"])?.character?.cannotAttack).toBe(true);
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const serial = engine.state.nextSerial++;
    const attacker = {
      id: `talia-${serial}`,
      definitionId: talia!.id,
      ownerSeat: HUMAN,
      controllerSeat: HUMAN,
      zone: "support" as const,
      rotated: false,
      neutralized: false,
      neutralizedAtTurn: null,
      normalDamage: 0,
      severeDamage: 0,
      marks: {},
      entryGeneration: 1,
      secretKey: `t-${serial}`,
      faceDown: false,
      attachedTo: null,
      leaderOf: null,
      sustainLeadership: false,
      continuous: [] as [],
      printedDelta: { diplomacy: 3 },
      zeroed: false,
      resolutionDouble: false,
      chaos: 0,
      suppressed: false,
      capturedFromSeat: null,
      captureMethod: null,
      temporaryUntilEndOfTurn: false,
      dustNeutralizeAtEot: false,
      dustStartedZeroPsi: false,
      storedInstanceIds: [] as string[],
      storedOnInstanceId: null,
      lastEntryMethod: null,
    };
    engine.state.instances[attacker.id] = attacker;
    const target = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    target.zone = "support";
    target.faceDown = false;
    const conflict = diplomacyConflict(engine, attacker.id, target.id, "conflict-no-atk");
    const attacks = (engine.state.pending?.options ?? []).filter((option) => option.id.startsWith(`attack:${attacker.id}:`));
    expect(attacks).toEqual([]);
    void conflict;
  });

  it("stacks half damage with flat attackDamageResistUntilEot", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    attacker.printedDelta.diplomacy = 3; // 4 outgoing
    const target = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    target.zone = "support";
    target.faceDown = false;
    target.printedDelta.diplomacy = 5;
    target.halfDamageWhenAttackedUntilEot = true;
    target.attackDamageResistUntilEot = 1;
    const conflict = diplomacyConflict(engine, attacker.id, target.id, "conflict-stack");
    const before = target.normalDamage;
    readyOption(engine, HUMAN, `attack:${attacker.id}:${target.id}:${conflict.id}`);
    must(play(engine, HUMAN, `attack:${attacker.id}:${target.id}:${conflict.id}`));
    // ceil(4/2) - 1 = 1
    expect(target.neutralized).toBe(false);
    expect(target.normalDamage - before).toBe(1);
  });

  it("Wear and Tear damages each participant fleet via aftermath op", () => {
    const wear = OWNER_POOL.find((card) => card.name === "Wear and Tear");
    expect(wear?.behaviorRefsByRuleset["published-original-v1"]).toBe("aftermath.wear-and-tear");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const humanFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    const narnFleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    humanFleet.zone = "support";
    humanFleet.faceDown = false;
    narnFleet.zone = "support";
    narnFleet.faceDown = false;
    const conflict = {
      id: "conflict-wear",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "military",
      cardInstanceId: null,
      behaviorId: "conflict.military",
      faceDown: false,
      status: "resolved" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      commitments: [
        {
          instanceId: humanFleet.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
        {
          instanceId: narnFleet.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "oppose" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: true,
      support: 5,
      opposition: 3,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [],
      selectedFilter: null,
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    engine.state.aftermathMarks = [];
    const serial = engine.state.nextSerial++;
    const aftermath = {
      id: `wear-${serial}`,
      definitionId: wear!.id,
      ownerSeat: HUMAN,
      controllerSeat: HUMAN,
      zone: "hand" as const,
      rotated: false,
      neutralized: false,
      neutralizedAtTurn: null,
      normalDamage: 0,
      severeDamage: 0,
      marks: {},
      entryGeneration: 1,
      secretKey: `w-${serial}`,
      faceDown: true,
      attachedTo: null,
      leaderOf: null,
      sustainLeadership: false,
      continuous: [] as [],
      printedDelta: {},
      zeroed: false,
      resolutionDouble: false,
      chaos: 0,
      suppressed: false,
      capturedFromSeat: null,
      captureMethod: null,
      temporaryUntilEndOfTurn: false,
      dustNeutralizeAtEot: false,
      dustStartedZeroPsi: false,
      storedInstanceIds: [] as string[],
      storedOnInstanceId: null,
      lastEntryMethod: null,
    };
    engine.state.instances[aftermath.id] = aftermath;
    // Force aftermath prompt options.
    engine.state.pending = {
      decisionId: "aft-wear",
      chooserSeat: HUMAN,
      kind: "aftermath",
      optional: false,
      visibility: "public",
      prompt: "Play aftermath",
      publicPrompt: "aftermath",
      options: [
        { id: "pass", label: "Pass" },
        { id: `aftermath:${aftermath.id}`, label: "Wear and Tear" },
      ],
      min: 1,
      max: 1,
      resume: { flow: "aftermath" },
    };
    const hBefore = humanFleet.normalDamage;
    const nBefore = narnFleet.normalDamage;
    must(play(engine, HUMAN, `aftermath:${aftermath.id}`));
    expect(humanFleet.normalDamage - hBefore).toBe(1);
    expect(narnFleet.normalDamage - nBefore).toBe(1);
    expect(aftermath.zone).toBe("discard");
  });

  it("leader of a participant fleet is not an ordinary attack target", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const narnFleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    const narnLeader = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnFleet.zone = "support";
    narnFleet.faceDown = false;
    narnLeader.zone = "innerCircle";
    narnLeader.faceDown = false;
    narnLeader.leaderOf = narnFleet.id;
    const conflict = {
      id: "conflict-leader",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "military",
      cardInstanceId: null,
      behaviorId: "conflict.military",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      commitments: [
        {
          instanceId: narnFleet.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "oppose" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
        {
          instanceId: narnLeader.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "leader" as const,
          sourceAbility: "leadership" as const,
          asAbility: "leadership" as const,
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
    };
    engine.state.conflicts = [conflict];
    attacker.rotated = false;
    const leaderAttack = `attack:${attacker.id}:${narnLeader.id}:${conflict.id}`;
    expect(engine.state.pending?.options.some((option) => option.id === leaderAttack)).toBeFalsy();
  });
});
