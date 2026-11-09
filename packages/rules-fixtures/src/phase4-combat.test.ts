import type { ConflictState, CardInstance } from "../../engine-kernel/src/model";
import { describe, expect, it } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { currentAbility, type Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { putInPlay } from "./card-matrix/inject";

function tensionKey(from: string, to: string): string {
  return `${from}->${to}`;
}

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
    locationsCapturedIds: [],
    locationsNeutralizedIds: [],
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
    const attacker: CardInstance = {
      linkedInstanceId: null,
      freeReplaceWithName: null,
      suppressedBoldTraits: [],
      suppressionClearedUntilEot: false,
      suppressedUntilTurn: null,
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
      controlUntilEotPriorSeat: null,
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
    const conflict: ConflictState = {
      revealedCardId: null,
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
      targetCardId: null,
    alternateParticipationAbilities: [],
    participantHalfDamageSeats: [],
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
    locationsCapturedIds: [],
    locationsNeutralizedIds: [],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    engine.state.aftermathMarks = [];
    const serial = engine.state.nextSerial++;
    const aftermath: CardInstance = {
      linkedInstanceId: null,
      freeReplaceWithName: null,
      suppressedBoldTraits: [],
      suppressionClearedUntilEot: false,
      suppressedUntilTurn: null,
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
      controlUntilEotPriorSeat: null,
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
    const conflict: ConflictState = {
      revealedCardId: null,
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
      targetCardId: null,
    alternateParticipationAbilities: [],
    participantHalfDamageSeats: [],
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
    locationsCapturedIds: [],
    locationsNeutralizedIds: [],
    };
    engine.state.conflicts = [conflict];
    attacker.rotated = false;
    const leaderAttack = `attack:${attacker.id}:${narnLeader.id}:${conflict.id}`;
    expect(engine.state.pending?.options.some((option) => option.id === leaderAttack)).toBeFalsy();
  });

  it("fleet militaryWhile adds Military only while opposing a Military conflict", () => {
    const patrol = OWNER_POOL.find((card) => card.name === "Patrol Fleet");
    expect(patrol?.behaviorRefsByRuleset["published-original-v1"]).toBe("fleet.mil-while-oppose-mil-3");
    expect(getBehavior("fleet.mil-while-oppose-mil-3")?.fleet?.militaryWhile?.amount).toBe(3);

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const catalog = catalogMap();
    const fleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    fleet.definitionId = patrol!.id;
    fleet.zone = "support";
    fleet.faceDown = false;
    const printed = patrol!.printedAbilities.military ?? 0;

    const idle = currentAbility(engine.state, fleet, patrol!, "military", catalog);
    expect(idle).toBe(printed);

    engine.state.conflicts = [
      {
        revealedCardId: null,
        id: "conflict-patrol",
        origin: "card",
        initiatorSeat: HUMAN,
        type: "military",
        cardInstanceId: null,
        behaviorId: "conflict.military",
        faceDown: false,
        status: "initiated",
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
            instanceId: fleet.id,
            seatId: NARN,
            sideSeat: NARN,
            role: "oppose",
            sourceAbility: "military",
            asAbility: "military",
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
      },
    ];
    const boosted = currentAbility(engine.state, fleet, patrol!, "military", catalog);
    expect(boosted).toBe(printed + 3);
  });

  it("permanent fleet halfDamageWhenAttacked halves attack damage", () => {
    const brakiri = OWNER_POOL.find((card) => card.name === "Brakiri Cruisers");
    expect(brakiri?.behaviorRefsByRuleset["published-original-v1"]).toBe("fleet.half-attack-damage");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    attacker.printedDelta.diplomacy = 3; // printed 1 + 3 = 4
    const target = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    target.definitionId = brakiri!.id;
    target.zone = "support";
    target.faceDown = false;
    target.printedDelta.military = 8;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "conflict-brakiri",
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
      targetCardId: null,
    alternateParticipationAbilities: [],
    participantHalfDamageSeats: [],
      commitments: [
        {
          instanceId: target.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "oppose" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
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
    attacker.rotated = false;
    // Diplomacy attack against military commitment still needs attacker diplomacy > 0;
    // use military ability path: bump attacker military via printedDelta on a fleet attacker instead.
    const humanFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    humanFleet.zone = "support";
    humanFleet.faceDown = false;
    humanFleet.printedDelta.military = 3; // printed typically 3 + 3 = 6
    humanFleet.rotated = false;
    const attackId = `attack:${humanFleet.id}:${target.id}:${conflict.id}`;
    readyOption(engine, HUMAN, attackId);
    const before = target.normalDamage;
    must(play(engine, HUMAN, attackId));
    const applied = target.normalDamage - before;
    expect(applied).toBe(Math.ceil((3 + 3) / 2)); // ceil(6/2)=3 with permanent half
  });

  it("readyHeal removes one normal damage during Ready", () => {
    const drazi = OWNER_POOL.find((card) => card.name === "Drazi War Fleet");
    expect(drazi?.behaviorRefsByRuleset["published-original-v1"]).toBe("fleet.ready-heal-1");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const fleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    fleet.definitionId = drazi!.id;
    fleet.zone = "support";
    fleet.faceDown = false;
    fleet.normalDamage = 2;
    engine.state.phase = "ready";
    engine.state.substep = "sustain";
    for (const seat of engine.state.factions) seat.conflictDeclared = false;
    engine.state.pending = {
      decisionId: "ready-heal",
      chooserSeat: HUMAN,
      kind: "sustain",
      optional: true,
      visibility: "public",
      prompt: "Sustain",
      publicPrompt: "sustain",
      options: [{ id: "sustain:none", label: "Sustain nothing" }],
      min: 1,
      max: 1,
      resume: { flow: "sustain" },
    };
    must(play(engine, HUMAN, "sustain:none"));
    expect(fleet.normalDamage).toBe(1);
  });

  it("continuousAbility perMark scales temp boosts by current marks", () => {
    const popular = OWNER_POOL.find((card) => card.name === "Popular Support");
    const mapped = getBehavior(popular?.behaviorRefsByRuleset["published-original-v1"]);
    expect(mapped?.id).toBe("event.temp-dip-2-per-destiny");
    expect(mapped?.event?.influenceCost).toBe(popular?.printedCost);
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const target = cards(engine.state, HUMAN, "fixture.human.diplomat")[0] ?? cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    target.zone = "support";
    target.faceDown = false;
    target.marks.destiny = 2;
    const event: CardInstance = {
      linkedInstanceId: null,
      freeReplaceWithName: null,
      suppressedBoldTraits: [],
      suppressionClearedUntilEot: false,
      suppressedUntilTurn: null,
      id: "evt-popular",
      definitionId: popular!.id,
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
      secretKey: "evt-popular",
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
      controlUntilEotPriorSeat: null,
      temporaryUntilEndOfTurn: false,
      dustNeutralizeAtEot: false,
      dustStartedZeroPsi: false,
      storedInstanceIds: [] as string[],
      storedOnInstanceId: null,
      lastEntryMethod: null,
    };
    engine.state.instances[event.id] = event;
    // Apply ops through a forced event resolution: inject continuous via play path if available,
    // otherwise assert behavior shape and mark-scaled math on a synthetic continuous mod.
    const behavior = getBehavior("event.temp-dip-2-per-destiny")!;
    expect(behavior.event?.ops[0]).toMatchObject({
      op: "continuousAbility",
      ability: "diplomacy",
      amount: 2,
      perMark: "destiny",
      perMarkAmount: 1,
    });
    target.continuous.push({
      ability: "diplomacy",
      amount: 2,
      until: "endOfTurn",
      sourceId: event.id,
      createsPsi: false,
      perMark: "destiny",
      perMarkAmount: 1,
    });
    const catalog = catalogMap();
    const def = catalog.get(target.definitionId)!;
    const value = currentAbility(engine.state, target, def, "diplomacy", catalog);
    const baseline = (def.printedAbilities.diplomacy ?? 0) + (target.printedDelta.diplomacy ?? 0);
    expect(value).toBe(baseline + 2 + 2); // +2 base, +1 per destiny mark × 2
  });

  it("home-defense fleet can only participate when the conflict targets its controller (C49)", () => {
    const garrison = OWNER_POOL.find((card) => card.name === "Garrison Fleet");
    expect(garrison?.behaviorRefsByRuleset["published-original-v1"]).toBe("fleet.home-defense");
    expect(getBehavior("fleet.home-defense")?.fleet?.homeDefenseOnly).toBe(true);

    const makeConflict = (id: string, targetFactionSeat: string | null): ConflictState => ({
      targetCardId: null,
      revealedCardId: null,
      id,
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
      targetFactionSeat,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [] as Array<{
        instanceId: string;
        seatId: string;
        sideSeat: string;
        role: "support" | "oppose" | "attack" | "leader";
        sourceAbility: "military";
        asAbility: "military";
      }>,
      won: null,
      rewardThresholdMet: null,
      contested: null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [],
      selectedFilter: null,
    locationsCapturedIds: [],
    locationsNeutralizedIds: [],
    });

    const illegalEngine = startAction({ humanThird: "fixture.event.gain-one" });
    const illegalFleet = cards(illegalEngine.state, NARN, "fixture.narn.cruiser")[0];
    illegalFleet.definitionId = garrison!.id;
    illegalFleet.zone = "support";
    illegalFleet.faceDown = false;
    illegalFleet.rotated = false;
    illegalFleet.printedDelta.military = 5;
    const untargeted = makeConflict("conflict-hd-no", null);
    illegalEngine.state.conflicts = [untargeted];
    illegalEngine.state.pending = {
      decisionId: "hd-no",
      chooserSeat: NARN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `oppose:${illegalFleet.id}:conflict-hd-no`, label: "Oppose" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    expect(() => must(play(illegalEngine, NARN, `oppose:${illegalFleet.id}:conflict-hd-no`))).toThrow(/not legal/i);

    const legalEngine = startAction({ humanThird: "fixture.event.gain-one" });
    const legalFleet = cards(legalEngine.state, NARN, "fixture.narn.cruiser")[0];
    legalFleet.definitionId = garrison!.id;
    legalFleet.zone = "support";
    legalFleet.faceDown = false;
    legalFleet.rotated = false;
    legalFleet.printedDelta.military = 5;
    const targeted = makeConflict("conflict-hd-yes", NARN);
    legalEngine.state.conflicts = [targeted];
    readyOption(legalEngine, NARN, `oppose:${legalFleet.id}:conflict-hd-yes`);
    must(play(legalEngine, NARN, `oppose:${legalFleet.id}:conflict-hd-yes`));
    expect(targeted.commitments.some((c) => c.instanceId === legalFleet.id && c.role === "oppose")).toBe(true);
  });

  it("ability-as event grants alternate participation ability on the targeted conflict (C17)", () => {
    const bluff = OWNER_POOL.find((card) => card.name === "A Good Bluff");
    expect(bluff?.behaviorRefsByRuleset["published-original-v1"]).toBe("event.ability-as-dip-on-int");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const seat = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    seat.influenceRating = 20;
    seat.appliedInfluence = 0;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "conflict-as-int",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "intrigue",
      cardInstanceId: null,
      behaviorId: "conflict.intrigue",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: HUMAN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: null,
      rewardThresholdMet: null,
      contested: null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [],
      selectedFilter: null,
    locationsCapturedIds: [],
    locationsNeutralizedIds: [],
    };
    engine.state.conflicts = [conflict];
    const event: CardInstance = {
      linkedInstanceId: null,
      freeReplaceWithName: null,
      suppressedBoldTraits: [],
      suppressionClearedUntilEot: false,
      suppressedUntilTurn: null,
      secretKey: "secret-evt-bluff",
      capturedFromSeat: null,
      captureMethod: null,
      controlUntilEotPriorSeat: null,
      dustNeutralizeAtEot: false,
      id: "evt-bluff",
      definitionId: bluff!.id,
      ownerSeat: HUMAN,
      controllerSeat: HUMAN,
      zone: "hand" as const,
      rotated: false,
      neutralized: false,
      neutralizedAtTurn: null,
      faceDown: false,
      normalDamage: 0,
      severeDamage: 0,
      marks: {},
      continuous: [],
      printedDelta: {},
      zeroed: false,
      attachedTo: null,
      leaderOf: null,
      sustainLeadership: false,
      suppressed: false,
      temporaryUntilEndOfTurn: false,
      cannotBeAttackedUntilEot: false,
      halfDamageWhenAttackedUntilEot: false,
      halfDamageAbilityFilterUntilEot: null,
      attackOutgoingBonusUntilEot: 0,
      attackDamageResistUntilEot: 0,
      resolutionDouble: false,
      chaos: 0,
      entryGeneration: 0,
      dustStartedZeroPsi: false,
      storedInstanceIds: [] as string[],
      storedOnInstanceId: null,
      lastEntryMethod: null,
    };
    engine.state.instances[event.id] = event;
    engine.state.pending = {
      decisionId: "as-play",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [
        { id: "pass", label: "Pass" },
        { id: `play:${event.id}`, label: "A Good Bluff" },
      ],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `play:${event.id}`));
    if (engine.state.pending?.resume.flow === "target") {
      must(play(engine, HUMAN, conflict.id));
    }
    expect(conflict.alternateParticipationAbilities).toContain("diplomacy");
  });

  it("Fleets on the Border grants Military-as on a Diplomacy conflict", () => {
    const card = OWNER_POOL.find((entry) => entry.name === "Fleets on the Border");
    expect(card?.behaviorRefsByRuleset["published-original-v1"]).toBe("event.ability-as-mil-on-dip");
    expect(getBehavior("event.ability-as-mil-on-dip")?.event?.conflictType).toBe("diplomacy");
  });

  it("Trade Windfall requires Free Trade and Declaration of War requires tension 5 + ready ambassador", () => {
    const windfall = OWNER_POOL.find((entry) => entry.name === "Trade Windfall");
    expect(windfall?.behaviorRefsByRuleset["published-original-v1"]).toBe("event.trade-windfall");
    expect(getBehavior("event.trade-windfall")?.event?.requireFreeTrade).toBe(true);

    const declaration = OWNER_POOL.find((entry) => entry.name === "Declaration of War");
    expect(declaration?.behaviorRefsByRuleset["published-original-v1"]).toBe("event.declaration-of-war");
    const behavior = getBehavior("event.declaration-of-war")?.event;
    expect(behavior?.requireTensionTowardTarget).toBe(5);
    expect(behavior?.ops.some((op) => op.op === "rotateAmbassador")).toBe(true);

    // Illegal: no Free Trade — play must fail.
    const illegal = startAction({ humanThird: "fixture.event.gain-one" });
    const illegalSeat = illegal.state.factions.find((entry) => entry.seatId === HUMAN)!;
    illegalSeat.influenceRating = 20;
    illegalSeat.appliedInfluence = 0;
    const illegalEvent: CardInstance = {
      linkedInstanceId: null,
      freeReplaceWithName: null,
      suppressedBoldTraits: [],
      suppressionClearedUntilEot: false,
      suppressedUntilTurn: null,
      secretKey: "secret-evt-windfall-bad",
      capturedFromSeat: null,
      captureMethod: null,
      controlUntilEotPriorSeat: null,
      dustNeutralizeAtEot: false,
      id: "evt-windfall-bad",
      definitionId: windfall!.id,
      ownerSeat: HUMAN,
      controllerSeat: HUMAN,
      zone: "hand" as const,
      rotated: false,
      neutralized: false,
      neutralizedAtTurn: null,
      faceDown: false,
      normalDamage: 0,
      severeDamage: 0,
      marks: {},
      continuous: [],
      printedDelta: {},
      zeroed: false,
      attachedTo: null,
      leaderOf: null,
      sustainLeadership: false,
      suppressed: false,
      temporaryUntilEndOfTurn: false,
      cannotBeAttackedUntilEot: false,
      halfDamageWhenAttackedUntilEot: false,
      halfDamageAbilityFilterUntilEot: null,
      attackOutgoingBonusUntilEot: 0,
      attackDamageResistUntilEot: 0,
      resolutionDouble: false,
      chaos: 0,
      entryGeneration: 0,
      dustStartedZeroPsi: false,
      storedInstanceIds: [] as string[],
      storedOnInstanceId: null,
      lastEntryMethod: null,
    };
    illegal.state.instances[illegalEvent.id] = illegalEvent;
    illegal.state.pending = {
      decisionId: "windfall-illegal",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `play:${illegalEvent.id}`, label: "Trade Windfall" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    expect(play(illegal, HUMAN, `play:${illegalEvent.id}`).ok).toBe(false);
    expect(illegalEvent.zone).toBe("hand");

    // Legal: Free Trade in play — gain +1 after paying 7.
    const legal = startAction({ humanThird: "fixture.event.gain-one" });
    const legalSeat = legal.state.factions.find((entry) => entry.seatId === HUMAN)!;
    legalSeat.influenceRating = 20;
    legalSeat.appliedInfluence = 0;
    const legalEvent = { ...illegalEvent, id: "evt-windfall-ok" };
    legal.state.instances[legalEvent.id] = legalEvent;
    legal.state.relations.push({ id: "ft-1", kind: "free-trade", parties: [HUMAN, NARN], duringCivilWar: false });
    legal.state.pending = {
      decisionId: "windfall-legal",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `play:${legalEvent.id}`, label: "Trade Windfall" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    const before = legalSeat.influenceRating;
    must(play(legal, HUMAN, `play:${legalEvent.id}`));
    expect(legalEvent.zone).toBe("discard");
    expect(legalSeat.influenceRating).toBe(before + 1);
  });

  it("Emperor Turhan cannot promote; Rathenn/Turhan rotate for signed tension", () => {
    const turhan = OWNER_POOL.find((entry) => entry.name === "Emperor Turhan");
    expect(turhan?.behaviorRefsByRuleset["published-original-v1"]).toBe("character.cannot-promote-tension-signed-1");
    expect(getBehavior("character.cannot-promote-tension-signed-1")?.character?.cannotPromote).toBe(true);
    const rathenn = OWNER_POOL.find((entry) => entry.name === "Rathenn");
    expect(rathenn?.behaviorRefsByRuleset["published-original-v1"]).toBe("character.tension-signed-1");
  });

  it("Low Level Conflict grants participant attack resist; Force Omega resists per enhancement", () => {
    const low = OWNER_POOL.find((entry) => entry.name === "Low Level Conflict");
    expect(low?.behaviorRefsByRuleset["published-original-v1"]).toBe("event.participants-attack-resist-2");
    const omega = OWNER_POOL.find((entry) => entry.name === "Force Omega");
    expect(omega?.behaviorRefsByRuleset["published-original-v1"]).toBe("fleet.resist-per-enhancement-1");
    expect(getBehavior("fleet.resist-per-enhancement-1")?.fleet?.attackDamageResistPerEnhancement).toBe(1);
  });

  it("whileLeading bonuses: Harkar, Shakiri, Franklin", () => {
    expect(OWNER_POOL.find((c) => c.name === "Harkar")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "character.lead-while-drazi-na-1",
    );
    expect(OWNER_POOL.find((c) => c.name === "Warleader Shakiri")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "character.lead-while-warleader-fleet-1",
    );
    expect(OWNER_POOL.find((c) => c.name === "General Franklin")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "character.lead-while-fleet-support-mil-location-5",
    );
  });

  it("G'Sten optional half, Special Intelligence aura, United Front remains in play", () => {
    expect(OWNER_POOL.find((c) => c.name === "G'Sten")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "character.optional-half-narn-fleet",
    );
    expect(OWNER_POOL.find((c) => c.name === "Special Intelligence")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "group.human-int-aura-1",
    );
    expect(OWNER_POOL.find((c) => c.name === "United Front")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "aftermath.united-front",
    );
    expect(getBehavior("aftermath.united-front")?.aftermath?.remainsInPlay).toBe(true);
  });

  it("Tip-Top Shape, Warleader's Fleet, Universe Today Feature, and Jane are enabled", () => {
    expect(OWNER_POOL.find((c) => c.name === "Tip-Top Shape")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "aftermath.tip-top-shape",
    );
    const tip = getBehavior("aftermath.tip-top-shape")?.aftermath;
    expect(tip?.remainsInPlay).toBe(true);
    expect(tip?.boostAbilityUsedInConflict).toBe(1);
    expect(tip?.hostAttackDamageResist).toBe(1);
    expect(tip?.hostPromoteDiscount).toBe(2);

    expect(OWNER_POOL.find((c) => c.name === "Warleader's Fleet")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "fleet.warleader-ready-lock",
    );
    expect(OWNER_POOL.find((c) => c.name === "Universe Today Feature")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "event.universe-today-feature",
    );
    expect(getBehavior("event.universe-today-feature")?.event?.pickTensionDestinationRace).toBe(true);

    expect(OWNER_POOL.find((c) => c.name === "Jane")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "character.dip-while-media-part-2",
    );
    expect(getBehavior("character.dip-while-media-part-2")?.character?.abilityWhile?.conflictBoldTrait).toBe("Media");
  });

  it("Markab Fleet, Warren Keffer, Upgraded Defenses, Hedronn, Drazi Merchant, Concealed Weapon, Telekinesis", () => {
    expect(OWNER_POOL.find((c) => c.name === "Markab Fleet")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "fleet.markab-any-double-resist-2",
    );
    expect(OWNER_POOL.find((c) => c.name === "Warren Keffer")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "character.led-fleet-resist-1",
    );
    expect(OWNER_POOL.find((c) => c.name === "Upgraded Defenses")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "enhancement.b5-inf-4",
    );
    expect(OWNER_POOL.find((c) => c.name === "Hedronn")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "character.rotate-minbari-target",
    );
    expect(OWNER_POOL.find((c) => c.name === "Drazi Merchant")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "character.restore-applied-1",
    );
    expect(OWNER_POOL.find((c) => c.name === "Concealed Weapon")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "enhancement.weapon-strife",
    );
    expect(OWNER_POOL.find((c) => c.name === "Telekinesis")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "enhancement.telekinesis-strife",
    );

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const b5Before = engine.state.babylon5Influence;
    const upgraded = putInPlay(engine, HUMAN, OWNER_POOL.find((c) => c.name === "Upgraded Defenses")!);
    upgraded.zone = "support";
    expect(engine.state.babylon5Influence).toBe(b5Before);
    expect(getBehavior("enhancement.b5-inf-4")?.enhancement?.babylonInfluenceWhileInPlay).toBe(4);

    expect(getBehavior("character.led-fleet-resist-1")?.character?.ledFleetAttackDamageResist).toBe(1);
    expect(getBehavior("fleet.markab-any-double-resist-2")?.fleet).toMatchObject({
      sponsorAnyRaceAtDoubleCost: true,
      attackDamageResist: 2,
    });
    expect(getBehavior("enhancement.weapon-strife")?.enhancement?.exclusiveWeapon).toBe(true);
    expect(getBehavior("enhancement.telekinesis-strife")?.enhancement?.requireHostPsiGreaterThan).toBe(3);
    expect(getBehavior("character.rotate-minbari-target")?.character?.activated?.targetPrintedRace).toBe("Minbari");
    expect(getBehavior("character.restore-applied-1")?.character?.activated?.ops[0]).toMatchObject({
      op: "restoreAppliedInfluence",
      amount: 1,
    });
  });

  it("Telepath for Hire, Rogue Telepath, Long Term Investment, Self Doubt, Rapid Growth, Strafing Run, For the Common Good", () => {
    expect(OWNER_POOL.find((c) => c.name === "Telepath for Hire")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "character.cannot-promote",
    );
    expect(OWNER_POOL.find((c) => c.name === "Rogue Telepath")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "character.attack-resist-3",
    );
    expect(OWNER_POOL.find((c) => c.name === "Long Term Investment")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "event.lose-1-power-plus-1",
    );
    expect(OWNER_POOL.find((c) => c.name === "Self Doubt")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "event.rotate-supporting",
    );
    expect(OWNER_POOL.find((c) => c.name === "Rapid Growth")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "event.gain-1-if-below-10",
    );
    expect(OWNER_POOL.find((c) => c.name === "Strafing Run")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "event.fleets-outgoing-1",
    );
    expect(OWNER_POOL.find((c) => c.name === "For the Common Good")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "event.rotate-amb-lose-1-b5-2",
    );

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const rogue = OWNER_POOL.find((c) => c.name === "Rogue Telepath")!;
    const subject = putInPlay(engine, NARN, rogue);
    subject.zone = "support";
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    attacker.printedDelta.diplomacy = 5;
    const conflict = diplomacyConflict(engine, attacker.id, subject.id, "rogue-resist");
    const attackId = `attack:${attacker.id}:${subject.id}:${conflict.id}`;
    readyOption(engine, HUMAN, attackId);
    must(play(engine, HUMAN, attackId));
    const outgoing = currentAbility(engine.state, attacker, catalogMap().get(attacker.definitionId)!, "diplomacy", catalogMap());
    expect(subject.normalDamage).toBe(Math.max(0, outgoing - 3));

    const invest = OWNER_POOL.find((c) => c.name === "Long Term Investment")!;
    const investCard = putInPlay(engine, HUMAN, invest);
    investCard.zone = "hand";
    investCard.faceDown = true;
    const seat = factionOf(engine, HUMAN);
    seat.influenceRating = 12;
    seat.appliedInfluence = 0;
    const powerBefore = seat.powerBonus;
    engine.state.pending = {
      decisionId: "lti-play",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `play:${investCard.id}`, label: "LTI" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `play:${investCard.id}`));
    expect(seat.powerBonus).toBe(powerBefore + 1);
    expect(seat.influenceRating).toBe(11);

    expect(getBehavior("event.gain-1-if-below-10")?.event?.ops[0]).toMatchObject({
      op: "gainInfluenceIfRatingBelow",
      below: 10,
    });
  });

  it("Mary Ann Cramer rotates any player's faction→faction tension by ±1 (not race-collapsed)", () => {
    const maryAnn = OWNER_POOL.find((entry) => entry.name === "Mary Ann Cramer");
    expect(maryAnn?.behaviorRefsByRuleset["published-original-v1"]).toBe("character.player-tension-signed-1");
    const activated = getBehavior("character.player-tension-signed-1")?.character?.activated;
    expect(activated?.allowSelfFactionTarget).toBe(true);
    expect(activated?.pickTensionDestinationFaction).toBe(true);
    expect(activated?.ops.some((op) => op.op === "adjustTensionBetweenFactions")).toBe(true);

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const subject = putInPlay(engine, HUMAN, maryAnn!);
    subject.zone = "support";
    subject.rotated = false;
    const human = factionOf(engine, HUMAN);
    const narn = factionOf(engine, NARN);
    // Same-race peer: later editions allow multiple Human factions (e.g. EA + Psi Corps).
    narn.race = "Human";
    narn.originalRace = "Human";
    const directed = tensionKey(human.factionId, narn.factionId);
    const reverse = tensionKey(narn.factionId, human.factionId);
    engine.state.tensions[directed] = 2;
    engine.state.tensions[reverse] = 2;
    const raceKey = tensionKey("Human", "Human");
    const raceBefore = engine.state.tensions[raceKey];

    engine.state.pending = {
      decisionId: "mary-ann-act",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `activate:${subject.id}`, label: "Activate" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `activate:${subject.id}`));
    // Subject player: self (any player).
    const selfOpt =
      engine.state.pending?.options.find((option) => option.label === human.displayName) ??
      engine.state.pending?.options.find((option) => option.id.includes(HUMAN) || option.label === "Human");
    expect(selfOpt).toBeTruthy();
    must(play(engine, HUMAN, selfOpt!.id));
    // Destination auto-picks the only other seat when there are two players.
    if (engine.state.pending?.resume.flow === "tension-destination") {
      const dest = engine.state.pending.options.find((option) => option.id === `seat:${NARN}`);
      must(play(engine, HUMAN, dest!.id));
    }
    expect(engine.state.pending?.resume.flow).toBe("signed-delta");
    must(play(engine, HUMAN, "delta:+1"));
    expect(subject.rotated).toBe(true);
    expect(engine.state.tensions[directed]).toBe(3);
    expect(engine.state.tensions[reverse]).toBe(2);
    expect(engine.state.tensions[raceKey]).toBe(raceBefore);

    // Illegal: already rotated.
    engine.state.pending = {
      decisionId: "mary-ann-illegal",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `activate:${subject.id}`, label: "Activate" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    expect(play(engine, HUMAN, `activate:${subject.id}`).ok).toBe(false);
  });

  it("Brakiri, That's the Spirit, For My People, Reaping, Rabble, War College, Advanced Training, Reserve, Monks, Latent", () => {
    expect(OWNER_POOL.find((c) => c.name === "Brakiri Merchant")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "character.on-sponsor-b5-1-if-na",
    );
    expect(OWNER_POOL.find((c) => c.name === "That's the Spirit")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "event.boost-nonzero-2",
    );
    expect(OWNER_POOL.find((c) => c.name === "For My People")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "event.rotate-neutralize-amb-destiny",
    );
    expect(OWNER_POOL.find((c) => c.name === "Reaping Iniquity")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "event.discard-doom-3",
    );
    expect(OWNER_POOL.find((c) => c.name === "Narn Rabble")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "group.rotate-weak-character",
    );
    expect(OWNER_POOL.find((c) => c.name === "War College")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "group.war-college",
    );
    expect(OWNER_POOL.find((c) => c.name === "Advanced Training")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "enhancement.ranger-int-lead-1",
    );
    expect(OWNER_POOL.find((c) => c.name === "Reserve Fleet")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "fleet.sponsor-tension-5",
    );
    expect(OWNER_POOL.find((c) => c.name === "Monks")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "group.monks-resist-1",
    );
    expect(OWNER_POOL.find((c) => c.name === "Latent Telepath")?.behaviorRefsByRuleset["published-original-v1"]).toBe(
      "enhancement.latent-telepath",
    );

    expect(getBehavior("character.on-sponsor-b5-1-if-na")?.character?.onSponsoredRequireControllerRace).toBe("Non-Aligned");
    expect(getBehavior("group.war-college")?.group?.sponsorDiscountLeadershipCharacters).toBe(2);
    expect(getBehavior("fleet.sponsor-tension-5")?.fleet?.sponsorRequireTensionTowardOtherRace).toBe(5);
    expect(getBehavior("enhancement.ranger-int-lead-1")?.enhancement?.requireHostTrait).toBe("Ranger");
    expect(getBehavior("enhancement.latent-telepath")?.enhancement).toMatchObject({
      requireHostPrintedPsi: 0,
      forbidAmbassador: true,
      forbidHostRace: "Narn",
    });

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const spirit = OWNER_POOL.find((c) => c.name === "That's the Spirit")!;
    const eventCard = putInPlay(engine, HUMAN, spirit);
    eventCard.zone = "hand";
    eventCard.faceDown = true;
    const target = cards(engine.state, NARN, "fixture.narn.diplomat")[0] ?? cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    target.zone = "support";
    target.faceDown = false;
    target.printedDelta.diplomacy = 2;
    target.printedDelta.leadership = 0;
    const seat = factionOf(engine, HUMAN);
    engine.state.pending = {
      decisionId: "spirit-play",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `play:${eventCard.id}`, label: "Spirit" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `play:${eventCard.id}`));
    if (engine.state.pending?.resume.flow === "target") {
      must(play(engine, HUMAN, target.id));
    }
    expect(target.continuous.filter((mod) => mod.until === "endOfTurn" && mod.amount === 2).length).toBeGreaterThan(0);

    // Illegal: Reaping without enough Doom marks.
    const reaping = OWNER_POOL.find((c) => c.name === "Reaping Iniquity")!;
    const reapingCard = putInPlay(engine, HUMAN, reaping);
    reapingCard.zone = "hand";
    reapingCard.faceDown = true;
    target.zone = "support";
    target.marks.doom = 1;
    engine.state.pending = {
      decisionId: "reaping-illegal",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `play:${reapingCard.id}`, label: "Reaping" }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    // With only 1 doom and ambassador possibly the only other char, play should fail for lack of legal target.
    expect(play(engine, HUMAN, `play:${reapingCard.id}`).ok).toBe(false);

    const monks = OWNER_POOL.find((c) => c.name === "Monks")!;
    const monksCard = putInPlay(engine, NARN, monks);
    monksCard.zone = "support";
    const subject = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    subject.zone = "support";
    subject.marks.strife = 0;
    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    attacker.printedDelta.diplomacy = 3;
    const conflict = diplomacyConflict(engine, attacker.id, subject.id, "monks-resist");
    const before = subject.normalDamage;
    const attackId = `attack:${attacker.id}:${subject.id}:${conflict.id}`;
    readyOption(engine, HUMAN, attackId);
    must(play(engine, HUMAN, attackId));
    const outgoing = currentAbility(engine.state, attacker, catalogMap().get(attacker.definitionId)!, "diplomacy", catalogMap());
    expect(subject.normalDamage - before).toBe(Math.max(0, outgoing - 1));
  });
});
