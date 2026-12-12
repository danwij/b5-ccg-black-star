import type { ConflictState } from "../../engine-kernel/src/model";
import { describe, expect, it } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { HUMAN, NARN, answerUntil, cards, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";

const RULESET = "published-original-v1";

function capturedFleetCard() {
  const face = OWNER_POOL.find((card) => card.name === "Captured Fleet");
  if (!face) throw new Error("Captured Fleet missing from owner pool");
  return face;
}

describe("Capture / control (CAP)", () => {
  it("CAP01 Captured Fleet gains permanent control of a Mil-1 participant fleet of your race", () => {
    const face = capturedFleetCard();
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    expect(getBehavior("aftermath.captured-fleet")?.aftermath?.ops?.[0]).toMatchObject({ op: "takeControl" });

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const ownFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    ownFleet.zone = "support";
    ownFleet.faceDown = false;

    const humanFleetDef = catalogMap().get("fixture.human.cruiser")!;
    const prey = injectCard(engine, NARN, humanFleetDef, "support");
    prey.faceDown = false;
    prey.printedDelta.military = 1 - (humanFleetDef.printedAbilities.military ?? 3);

    const conflict: ConflictState = {
      revealedCardId: null,
      id: "cap01-conflict",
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
          instanceId: ownFleet.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
        {
          instanceId: prey.id,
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

    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "cap01-aft",
      chooserSeat: HUMAN,
      kind: "aftermath",
      optional: false,
      visibility: "public",
      prompt: "Play aftermath",
      publicPrompt: "aftermath",
      options: [
        { id: "pass", label: "Pass" },
        { id: `aftermath:${aftermath.id}`, label: face.name },
      ],
      min: 1,
      max: 1,
      resume: { flow: "aftermath" },
    };

    must(play(engine, HUMAN, `aftermath:${aftermath.id}`));
    expect(prey.controllerSeat).toBe(HUMAN);
    expect(prey.ownerSeat).toBe(NARN);
    expect(prey.captureMethod).toBeNull();
    expect(aftermath.zone).toBe("discard");
  });

  it("CAP02 Captured Fleet is illegal without a non-neutralized participant fleet of yours", () => {
    const face = capturedFleetCard();
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const ownFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    ownFleet.zone = "support";
    ownFleet.faceDown = false;
    ownFleet.neutralized = true;

    const humanFleetDef = catalogMap().get("fixture.human.cruiser")!;
    const prey = injectCard(engine, NARN, humanFleetDef, "support");
    prey.faceDown = false;
    prey.printedDelta.military = 1 - (humanFleetDef.printedAbilities.military ?? 3);

    const conflict: ConflictState = {
      revealedCardId: null,
      id: "cap02-conflict",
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
          instanceId: ownFleet.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
        {
          instanceId: prey.id,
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

    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "cap02-aft",
      chooserSeat: HUMAN,
      kind: "aftermath",
      optional: false,
      visibility: "public",
      prompt: "Play aftermath",
      publicPrompt: "aftermath",
      options: [
        { id: "pass", label: "Pass" },
        { id: `aftermath:${aftermath.id}`, label: face.name },
      ],
      min: 1,
      max: 1,
      resume: { flow: "aftermath" },
    };

    const result = play(engine, HUMAN, `aftermath:${aftermath.id}`);
    expect(result.ok).toBe(false);
    expect(prey.controllerSeat).toBe(NARN);
  });

  it("POL04 contested war win still captures the targeted location (R1 p. 25)", () => {
    const engine = startAction({ humanThird: "fixture.event.war" });
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.war", "hand")[0].id}`));

    const outpost = cards(engine.state, HUMAN, "fixture.human.outpost")[0];
    if (!outpost) throw new Error("missing outpost");
    outpost.zone = "support";
    outpost.faceDown = false;
    outpost.controllerSeat = NARN;

    answerUntil(engine, () =>
      engine.state.phase === "conflict" && Boolean(engine.state.pending?.options.some((option) => option.id === "declare-war")),
    );
    must(play(engine, engine.state.pending!.chooserSeat, "declare-war"));
    // R1 p. 12 step 2; R2:p135:e10: the war's target is named at initiation, after the other declarations.
    must(play(engine, NARN, "decline"));
    const loc = engine.state.pending?.options.find((option) => option.id === `war-loc:${outpost.id}`);
    expect(loc).toBeTruthy();
    must(play(engine, engine.state.pending!.chooserSeat, loc!.id));

    const war = engine.state.conflicts.find((conflict) => conflict.war && conflict.targetLocationId === outpost.id);
    expect(war).toBeTruthy();

    const humanFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    const narnFleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    humanFleet.zone = "support";
    humanFleet.faceDown = false;
    humanFleet.printedDelta.military = 5; // ensure contested win (printed 3+5 > Narn 4)
    narnFleet.zone = "support";
    narnFleet.faceDown = false;
    war!.commitments = [
      {
        instanceId: humanFleet.id,
        seatId: HUMAN,
        sideSeat: HUMAN,
        role: "support",
        sourceAbility: "military",
        asAbility: "military",
      },
      {
        instanceId: narnFleet.id,
        seatId: NARN,
        sideSeat: NARN,
        role: "oppose",
        sourceAbility: "military",
        asAbility: "military",
      },
    ];

    // scoreConflict is private; exercise the same war-win capture branch used in resolution.
    (engine as unknown as { scoreConflict: (conflict: typeof war) => void }).scoreConflict(war!);
    expect(war!.won).toBe(true);
    expect(war!.contested).toBe(true);
    expect(outpost.controllerSeat).toBe(HUMAN);
    expect(outpost.capturedFromSeat).toBe(NARN);
    expect(outpost.captureMethod).toBe("war");
  });
});
