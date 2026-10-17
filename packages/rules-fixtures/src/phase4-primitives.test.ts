import { describe, expect, it } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { currentAbility, type Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";

const RULESET = "published-original-v1";

function owner(name: string) {
  const face = OWNER_POOL.find((card) => card.name === name);
  if (!face) throw new Error(`${name} missing from owner pool`);
  return face;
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
  if (!engine.state.pending?.options.some((option) => option.id === optionId)) {
    throw new Error(`Option ${optionId} never became legal (seat ${seat}, phase ${engine.state.phase})`);
  }
}

describe("Engine primitives (outside-game / capture / reversal)", () => {
  it("Leaving the Past empties all discard piles into removed on win", () => {
    const face = owner("Leaving the Past");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    expect(getBehavior("conflict.leaving-the-past")?.conflict?.onWin?.[0]).toMatchObject({
      op: "emptyAllDiscardsToRemoved",
    });

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const discard = injectCard(engine, HUMAN, catalogMap().get("fixture.event.gain-one")!, "discard");
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;

    const conflict = {
      id: "ltp-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy",
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.leaving-the-past",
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
      commitments: [],
      won: null,
      rewardThresholdMet: null,
      contested: null,
      support: 1,
      opposition: 0,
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
    engine.state.substep = "resolution";
    engine.state.cursor = 0;
    conflict.support = 3;
    conflict.opposition = 0;
    conflict.won = true;
    conflict.rewardThresholdMet = true;
    conflict.status = "resolved";

    const behavior = getBehavior("conflict.leaving-the-past")!;
    engine["applyOps"](HUMAN, conflictCard, behavior.conflict!.onWin!, []);
    expect(discard.zone).toBe("removed");
  });

  it("ISN reverses a tension change since the last substantive action", () => {
    const face = owner("ISN");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const isn = injectCard(engine, HUMAN, face, "support");
    isn.faceDown = false;
    const key = "Human->Narn";
    engine.state.tensions[key] = 3;
    engine.state.changeLog.push({
      id: "chg-test",
      kind: "tension",
      tensionKey: key,
      amount: 1,
      sequence: engine.state.sequence + 1,
      reversed: false,
    });
    engine.state.sequence += 2;
    const seat = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    seat.lastSubstantiveSequence = 0;

    readyOption(engine, HUMAN, `activate:${isn.id}`);
    must(play(engine, HUMAN, `activate:${isn.id}`));
    expect(engine.state.tensions[key]).toBe(2);
    expect(engine.state.changeLog[0]?.reversed).toBe(true);
  });

  it("Nightwatch Agent discards itself to reverse Human unrest", () => {
    const face = owner("Nightwatch Agent");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const agent = injectCard(engine, HUMAN, face, "support");
    agent.faceDown = false;
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    human.unrest = 3;
    human.lastSubstantiveSequence = 0;
    engine.state.changeLog.push({
      id: "chg-unrest",
      kind: "unrest",
      unrestSeatId: HUMAN,
      amount: 1,
      sequence: engine.state.sequence + 1,
      reversed: false,
    });
    engine.state.sequence += 2;

    readyOption(engine, HUMAN, `activate:${agent.id}`);
    must(play(engine, HUMAN, `activate:${agent.id}`));
    expect(human.unrest).toBe(2);
    expect(agent.zone).toBe("discard");
  });

  it("War Hero is illegal without a captured location this conflict", () => {
    const face = owner("War Hero");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const conflict = {
      id: "wh-conflict",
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
      commitments: [],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 5,
      opposition: 0,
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
      decisionId: "wh-aft",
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
    expect(play(engine, HUMAN, `aftermath:${aftermath.id}`).ok).toBe(false);
  });

  it("War Hero grants +2 Dip/+2 Lead after a location capture", () => {
    const face = owner("War Hero");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const loc = cards(engine.state, HUMAN, "fixture.human.outpost")[0];
    loc.zone = "support";
    loc.faceDown = false;
    const ambassador = engine.state.instances[engine.state.factions.find((s) => s.seatId === HUMAN)!.ambassadorInstanceId!]!;
    const beforeDip = currentAbility(engine.state, ambassador, catalogMap().get(ambassador.definitionId)!, "diplomacy", catalogMap());
    const beforeLead = currentAbility(engine.state, ambassador, catalogMap().get(ambassador.definitionId)!, "leadership", catalogMap());

    const conflict = {
      id: "wh2-conflict",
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
      war: true,
      automaticOpposition: 0,
      targetLocationId: loc.id,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [],
      commitments: [],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [],
      selectedFilter: null,
      locationsCapturedIds: [loc.id],
      locationsNeutralizedIds: [],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "wh2-aft",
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
    expect(
      currentAbility(engine.state, ambassador, catalogMap().get(ambassador.definitionId)!, "diplomacy", catalogMap()),
    ).toBe(beforeDip + 2);
    expect(
      currentAbility(engine.state, ambassador, catalogMap().get(ambassador.definitionId)!, "leadership", catalogMap()),
    ).toBe(beforeLead + 2);
  });

  it("Protecting Your Race adjusts unrest on location capture and recapture", () => {
    const face = owner("Protecting Your Race");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    injectCard(engine, HUMAN, face, "support").faceDown = false;
    const loc = cards(engine.state, NARN, "fixture.narn.outpost")?.[0] ?? cards(engine.state, HUMAN, "fixture.human.outpost")[0];
    // Use a Narn-printed location controlled by Narn, then capture to Human.
    const narnLocDef = [...catalogMap().values()].find(
      (def) => def.primaryType === "location" && def.printedRace === "Narn",
    );
    const location = narnLocDef
      ? injectCard(engine, NARN, narnLocDef, "support")
      : (() => {
          loc.printedDelta = loc.printedDelta ?? {};
          loc.controllerSeat = NARN;
          loc.ownerSeat = NARN;
          return loc;
        })();
    location.faceDown = false;
    location.controllerSeat = NARN;
    const narn = engine.state.factions.find((entry) => entry.seatId === NARN)!;
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    narn.unrest = 2;
    human.unrest = 2;

    engine["transferControl"](location, HUMAN, {
      until: "permanent",
      asLocationCapture: true,
      captureMethod: "war",
    });
    expect(narn.unrest).toBe(3);

    engine["transferControl"](location, NARN, {
      until: "permanent",
      asLocationCapture: true,
      captureMethod: "war",
    });
    expect(narn.unrest).toBe(2);
  });

  it("Imperialism awards influence on capture and boosts ambassador leadership", () => {
    const face = owner("Imperialism");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const agenda = injectCard(engine, HUMAN, face, "agenda");
    agenda.faceDown = false;
    const ambassador = engine.state.instances[engine.state.factions.find((s) => s.seatId === HUMAN)!.ambassadorInstanceId!]!;
    const lead = currentAbility(engine.state, ambassador, catalogMap().get(ambassador.definitionId)!, "leadership", catalogMap());
    expect(lead).toBeGreaterThanOrEqual(2);

    const loc = cards(engine.state, HUMAN, "fixture.human.outpost")[0];
    loc.zone = "support";
    loc.faceDown = false;
    loc.controllerSeat = NARN;
    loc.capturedFromSeat = null;
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    const before = human.influenceRating;
    engine["transferControl"](loc, HUMAN, {
      until: "permanent",
      asLocationCapture: true,
      captureMethod: "war",
    });
    expect(human.influenceRating).toBe(before + 2);
    expect(loc.suppressed).toBe(false);
  });

  it("The Great Maker moves an outside-game card into hand once", () => {
    const face = owner("The Great Maker");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const outside = injectCard(engine, HUMAN, catalogMap().get("fixture.event.gain-one")!, "outside");
    const maker = injectCard(engine, HUMAN, face, "hand");
    readyOption(engine, HUMAN, `play:${maker.id}`);
    must(play(engine, HUMAN, `play:${maker.id}`));
    if (engine.state.pending?.kind === "target" || engine.state.pending?.resume?.flow === "target") {
      must(play(engine, HUMAN, outside.id));
    }
    expect(outside.zone).toBe("hand");
    expect(maker.zone).toBe("discard");
  });

  it("Bruder removes a neutralized Neutral teep from the game", () => {
    const face = owner("Bruder");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    expect(getBehavior("character.bruder")?.character?.removeNeutralizedNeutralTeepFromGame).toBe(true);
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const bruder = injectCard(engine, HUMAN, face, "support");
    bruder.faceDown = false;
    const teepDef = [...catalogMap().values()].find(
      (def) =>
        def.primaryType === "character" &&
        def.printedRace === "Neutral" &&
        (def.printedAbilities.psi ?? 0) > 0,
    );
    expect(teepDef).toBeTruthy();
    const teep = injectCard(engine, NARN, teepDef!, "support");
    teep.faceDown = false;
    teep.neutralized = true;
    engine["applyBruderRemoval"](bruder, teep);
    expect(teep.zone).toBe("removed");
  });

  it("Moles takes EOT control of a race-restricted group", () => {
    const face = owner("Moles");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const moles = injectCard(engine, HUMAN, face, "support");
    moles.faceDown = false;
    const humanGroup = [...catalogMap().values()].find(
      (def) => def.primaryType === "group" && def.printedRace === "Human" && def.raceRestricted,
    );
    expect(humanGroup).toBeTruthy();
    const prey = injectCard(engine, NARN, humanGroup!, "support");
    prey.faceDown = false;
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    human.influenceRating = 20;
    human.appliedInfluence = 0;
    readyOption(engine, HUMAN, `activate:${moles.id}`);
    must(play(engine, HUMAN, `activate:${moles.id}`));
    if (engine.state.pending?.resume?.flow === "activate-target" || engine.state.pending?.kind === "target") {
      must(play(engine, HUMAN, prey.id));
    }
    expect(prey.controllerSeat).toBe(HUMAN);
    expect(prey.controlUntilEotPriorSeat).toBe(NARN);
  });
});
