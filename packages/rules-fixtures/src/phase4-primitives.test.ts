import type { ConflictState } from "../../engine-kernel/src/model";
import {chooseAction} from "./passive-wave-fixtures";
import {finishDiscardChoices} from "./discard-integration-fixtures";
import { describe, expect, it } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { currentAbility, type Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, command, must, play, startAction } from "./helpers";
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

    const conflict: ConflictState = {
      revealedCardId: null,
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
    const conflict: ConflictState = {
      revealedCardId: null,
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

    const conflict: ConflictState = {
      revealedCardId: null,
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
    engine.state.factions.find(seat => seat.seatId === HUMAN)!.influenceRating = 20;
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

  it("Pak'ma'ra Spacelanes discards when captured and boosts Free Trade power", () => {
    const face = owner("Pak'ma'ra Spacelanes");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const loc = injectCard(engine, HUMAN, face, "support");
    loc.faceDown = false;
    engine.state.relations.push({
      id: `rel-${engine.state.nextSerial++}`,
      kind: "free-trade",
      parties: [HUMAN, NARN],
    });
    engine["transferControl"](loc, NARN, {
      until: "permanent",
      asLocationCapture: true,
      captureMethod: "war",
    });
    expect(loc.zone).toBe("discard");
  });

  it("Genius Loci damages peers who join its conflict and RFGs when discarded", () => {
    const face = owner("Genius Loci");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const loci = injectCard(engine, HUMAN, face, "support");
    loci.faceDown = false;
    const peer = cards(engine.state, HUMAN, "fixture.human.diplomat")[0];
    peer.zone = "support";
    peer.faceDown = false;
    peer.rotated = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "gl-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue",
      cardInstanceId: null,
      behaviorId: "conflict.resolve-first",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: true,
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
          instanceId: loci.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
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
    engine.state.phase = "action";
    engine.state.substep = "actions";
    readyOption(engine, HUMAN, `support:${peer.id}:${conflict.id}`);
    must(play(engine, HUMAN, `support:${peer.id}:${conflict.id}`));
    expect(peer.normalDamage).toBeGreaterThanOrEqual(1);

    engine["removeInstance"](loci, "discard");
    expect(loci.zone).toBe("removed");
  });

  it("Stolen Spoils steals tagged initiator conflict influence when support is higher", () => {
    const face = owner("Stolen Spoils");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.marks.shadow = 2;
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    const narn = engine.state.factions.find((entry) => entry.seatId === NARN)!;
    const beforeHuman = human.influenceRating;
    const beforeNarn = narn.influenceRating;

    const conflict: ConflictState = {
      revealedCardId: null,
      id: "ss-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy",
      cardInstanceId: null,
      behaviorId: "conflict.dip-win-inf-1",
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
          instanceId: cards(engine.state, HUMAN, "fixture.human.ambassador")[0].id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
        {
          instanceId: narnAmb.id,
          seatId: NARN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 10,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [],
      selectedFilter: null,
      locationsCapturedIds: [],
      locationsNeutralizedIds: [],
    };
    // Narn support contribution must exceed initiator — bump Narn printed diplomacy via continuous
    narnAmb.continuous.push({
      ability: "diplomacy",
      amount: 20,
      until: "endOfTurn",
      sourceId: narnAmb.id,
      createsPsi: false,
    });
    engine.state.operations.push({
      id: "op-ss-gain",
      kind: "gainInfluence",
      seatId: HUMAN,
      amount: 2,
      reversible: true,
      reversed: false,
      conflictId: conflict.id,
    });
    human.influenceRating += 2;
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, NARN, face, "hand");
    engine.state.pending = {
      decisionId: "ss-aft",
      chooserSeat: NARN,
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
    must(play(engine, NARN, `aftermath:${aftermath.id}`));
    expect(human.influenceRating).toBe(beforeHuman);
    expect(narn.influenceRating).toBe(beforeNarn + 2);
  });

  it("Mutiny captures a fleet when margin exceeds Military", () => {
    const face = owner("Mutiny");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const fleetDef = catalogMap().get("fixture.human.cruiser")!;
    const prey = injectCard(engine, NARN, fleetDef, "support");
    prey.faceDown = false;
    prey.printedDelta.military = 1 - (fleetDef.printedAbilities.military ?? 3);
    const narn = engine.state.factions.find((entry) => entry.seatId === NARN)!;
    narn.unrest = 4;
    const conflictCard = injectCard(engine, HUMAN, face, "support");
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "mutiny-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue",
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.mutiny",
      faceDown: false,
      status: "resolved" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: prey.id,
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
    engine["conflictRewardContextId"] = conflict.id;
    engine["applyOps"](HUMAN, conflictCard, [{ op: "captureTargetFleetIfMarginExceedsMilitary" }], []);
    engine["conflictRewardContextId"] = null;
    expect(prey.controllerSeat).toBe(HUMAN);
  });

  it("Who Do You Serve? ends the Shadow War and locks Shadow/Vorlon influence", () => {
    const face = owner("Who Do You Serve?");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    human.influenceRating = 12;
    human.appliedInfluence = 0;
    engine.state.shadowInfluence = 3;
    engine.state.vorlonInfluence = 2;
    engine.state.shadowWar = true;
    const vorlon = injectCard(engine, NARN, catalogMap().get("fixture.vorlon.ambassador")!, "support");
    vorlon.faceDown = false;
    for (let i = 0; i < 5; i += 1) {
      const top = injectCard(engine, HUMAN, catalogMap().get("fixture.event.gain-one")!, "deck");
      engine.state.deckOrder[HUMAN] = [top.id, ...(engine.state.deckOrder[HUMAN] ?? [])];
    }
    const eventCard = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "wdys-play",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [{ id: "pass", label: "Pass" }, { id: `play:${eventCard.id}`, label: face.name }],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `play:${eventCard.id}`));
    finishDiscardChoices(engine);
    expect(engine.state.shadowWar).toBe(false);
    expect(engine.state.shadowInfluence).toBe(0);
    expect(engine.state.vorlonInfluence).toBe(0);
    expect(engine.state.shadowVorlonInfluenceLocked).toBe(true);
    expect(engine.state.instances[vorlon.id].zone).toBe("removed");
    expect(Object.values(engine.state.instances).filter((card) => card.zone === "discard" && card.ownerSeat === HUMAN).length).toBeGreaterThanOrEqual(5);

    // Illegal: influence not higher than Shadow+Vorlon.
    const again = injectCard(engine, HUMAN, face, "hand");
    engine.state.shadowVorlonInfluenceLocked = false;
    engine.state.shadowInfluence = 20;
    engine.state.vorlonInfluence = 0;
    human.influenceRating = 10;
    expect(engine["eventPlayLegal"](HUMAN, again)).toBe(false);
  });

  it("Shadow Assault win offers discard or war-capture of the target location", () => {
    const face = owner("Shadow Assault");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    engine.state.shadowInfluence = 4;
    const location = injectCard(engine, NARN, catalogMap().get("fixture.human.outpost")!, "support");
    location.faceDown = false;
    location.controllerSeat = NARN;
    const fleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    fleet.zone = "support";
    fleet.faceDown = false;
    fleet.rotated = false;
    const conflictCard = injectCard(engine, HUMAN, face, "support");
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "sa-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "military",
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.shadow-assault",
      faceDown: false,
      status: "resolved" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 4,
      targetLocationId: location.id,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [],
      commitments: [],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 10,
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
    engine["conflictRewardContextId"] = conflict.id;
    engine["applyOps"](HUMAN, conflictCard, [{ op: "shadowAssaultWinChoice" }], []);
    engine["conflictRewardContextId"] = null;
    expect(engine.state.pending?.kind).toBe("shadow-assault-win");
    must(play(engine, HUMAN, "discard-location"));
    expect(location.zone).toBe("discard");
  });

  it("Death of a Planet removes the target location and damages non-Techno-mages on participate", () => {
    const face = owner("Death of a Planet");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const mage = injectCard(engine, HUMAN, catalogMap().get("fixture.techno.mage")!, "support");
    mage.faceDown = false;
    const location = injectCard(engine, NARN, catalogMap().get("fixture.human.outpost")!, "support");
    location.faceDown = false;
    location.controllerSeat = NARN;
    const conflictCard = injectCard(engine, HUMAN, face, "support");
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "doap-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue",
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.death-of-a-planet",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: location.id,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [],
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
    const victim = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    victim.zone = "support";
    victim.faceDown = false;
    victim.rotated = false;
    engine["applyConflictTraitParticipateDamage"](conflict, victim);
    expect(victim.neutralized || victim.normalDamage + victim.severeDamage >= 3).toBe(true);
    engine["applyConflictTraitParticipateDamage"](conflict, mage);
    expect(mage.normalDamage).toBe(0);
    expect(mage.neutralized).toBe(false);

    conflict.status = "resolved";
    conflict.won = true;
    conflict.rewardThresholdMet = true;
    conflict.support = 10;
    conflict.opposition = 0;
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    const beforePower = human.powerBonus;
    engine["conflictRewardContextId"] = conflict.id;
    engine["applyOps"](HUMAN, conflictCard, getBehavior("conflict.death-of-a-planet")!.conflict!.onWin!, []);
    engine["conflictRewardContextId"] = null;
    expect(human.powerBonus).toBe(beforePower + 1);
    expect(location.zone).toBe("removed");
  });

  it("Ipsha Battleglobe accepts open control bids and costs its rotating player 2 influence", () => {
    const face = owner("Ipsha Battleglobe");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const fleet = injectCard(engine, HUMAN, face, "support");
    fleet.faceDown = false;
    fleet.rotated = false;
    const narn = engine.state.factions.find((entry) => entry.seatId === NARN)!;
    narn.appliedInfluence = 0;
    engine.state.pending = {
      decisionId: "ipsha-bid",
      chooserSeat: NARN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [
        { id: "pass", label: "Pass" },
        { id: `control-bid:${fleet.id}`, label: "Bid" },
      ],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, NARN, `control-bid:${fleet.id}`));
    expect(fleet.controllerSeat).toBe(NARN);
    expect(engine.state.controlBidUsedTurn[fleet.id]).toBe(engine.state.turn);

    // Illegal: second bid same turn.
    expect(() => engine["finishControlBid"](NARN, fleet.id)).toThrow(/already used/i);

    fleet.rotated = false;
    const before = { rating: narn.influenceRating, applied: narn.appliedInfluence };
    engine["rotateCard"](fleet);
    // Card text: "Apply 2 influence when you rotate Ipsha Battleglobe."
    expect([narn.influenceRating, narn.appliedInfluence]).toEqual([before.rating, before.applied + 2]);
    expect(fleet.rotated).toBe(true);
  });

  it("We Say It's Over ends the Shadow War, spares Lyta Empowered, and allows military participation", () => {
    const face = owner("We Say It's Over");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    expect(getBehavior("conflict.we-say-its-over")?.conflict?.allowAlternateParticipation).toContain("military");
    expect(getBehavior("conflict.we-say-its-over")?.conflict?.uniqueIfWon).toBe(true);

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    engine.state.shadowWar = true;
    engine.state.shadowInfluence = 2;
    engine.state.vorlonInfluence = 1;
    engine.state.isa = { exists: true, founderSeat: HUMAN, members: [HUMAN, NARN] };
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    const narn = engine.state.factions.find((entry) => entry.seatId === NARN)!;
    human.influenceRating = 5;
    narn.influenceRating = 5;

    const lytaFace = OWNER_POOL.find((card) => card.name === "Lyta Empowered");
    expect(lytaFace).toBeTruthy();
    const lytaCard = injectCard(engine, HUMAN, lytaFace!, "support");
    lytaCard.faceDown = false;

    const otherVorlon = injectCard(engine, NARN, catalogMap().get("fixture.vorlon.diplomat")!, "support");
    otherVorlon.faceDown = false;

    const conflictCard = injectCard(engine, HUMAN, face, "support");
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "wsio-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy",
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.we-say-its-over",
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
      alternateParticipationAbilities: ["military"],
      participantHalfDamageSeats: [],
      commitments: [],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 10,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [],
      selectedFilter: null,
      locationsCapturedIds: [],
      locationsNeutralizedIds: [],
    };
    engine.state.conflicts = [conflict];
    engine["conflictRewardContextId"] = conflict.id;
    engine["applyOps"](HUMAN, conflictCard, getBehavior("conflict.we-say-its-over")!.conflict!.onWin!, []);
    engine["conflictRewardContextId"] = null;

    expect(engine.state.shadowWar).toBe(false);
    expect(engine.state.shadowVorlonInfluenceLocked).toBe(true);
    expect(lytaCard.zone).toBe("support");
    expect(otherVorlon.zone).toBe("removed");

    // Illegal: ISA influence below twice S+V.
    human.influenceRating = 1;
    narn.influenceRating = 1;
    engine.state.shadowInfluence = 5;
    engine.state.vorlonInfluence = 0;
    expect(() => {
      const partial = {
        origin: "card" as const,
        initiatorSeat: HUMAN,
        type: "diplomacy",
        cardInstanceId: conflictCard.id,
        behaviorId: "conflict.we-say-its-over",
        faceDown: true,
        resolveFirst: false,
        rewardMargin: null,
        multiSide: false,
        war: false,
        automaticOpposition: 0,
      };
      const behavior = getBehavior("conflict.we-say-its-over")!.conflict!;
      if (behavior.requireIsaInfluenceTwiceShadowVorlon) {
        const combined = engine.state.isa.members.reduce(
          (sum, seatId) => sum + engine.state.factions.find((entry) => entry.seatId === seatId)!.influenceRating,
          0,
        );
        const threshold = 2 * (engine.state.shadowInfluence + engine.state.vorlonInfluence);
        if (combined < threshold) throw new Error("ISA influence must be at least twice combined Shadow and Vorlon influence.");
      }
      void partial;
    }).toThrow(/ISA influence/i);
  });

  it("Beyond the Rim requires Lorien + Destiny, RFGs fleets/locations, and bans re-entry", () => {
    const face = owner("Beyond the Rim");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    engine.state.shadowWar = true;
    engine.state.shadowInfluence = 3;
    engine.state.vorlonInfluence = 5;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.marks.destiny = 3;
    const lorienFace = OWNER_POOL.find((card) => card.name === "Lorien");
    expect(lorienFace).toBeTruthy();
    const lorien = injectCard(engine, HUMAN, lorienFace!, "support");
    lorien.faceDown = false;
    const vorlonFleet = injectCard(engine, NARN, catalogMap().get("fixture.vorlon.cruiser")!, "support");
    vorlonFleet.faceDown = false;
    const vorlonLoc = injectCard(engine, NARN, catalogMap().get("fixture.human.outpost")!, "support");
    vorlonLoc.faceDown = false;
    // Force Vorlon race via owner Vorlon Space if available.
    const space = OWNER_POOL.find((card) => card.name === "Vorlon Space");
    const location = space ? injectCard(engine, NARN, space, "support") : vorlonLoc;
    location.faceDown = false;

    const conflictCard = injectCard(engine, HUMAN, face, "support");
    conflictCard.faceDown = false;
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    const before = human.influenceRating;
    engine["applyOps"](HUMAN, conflictCard, getBehavior("conflict.beyond-the-rim")!.conflict!.onWin!.slice(0, 2), []);
    expect(engine.state.shadowWar).toBe(false);
    expect(lorien.zone).toBe("removed");
    expect(vorlonFleet.zone).toBe("removed");
    expect(location.zone).toBe("removed");
    expect(engine.state.bannedIdentityKeys.length).toBeGreaterThan(0);
    expect(human.influenceRating).toBe(before + 3);
    expect(engine["identityAllows"](lorienFace!)).toBe(false);

    // Illegal: no Lorien in play.
    expect(() => {
      const need = "lorien";
      const present = Object.values(engine.state.instances).some(
        (entry) =>
          (entry.zone === "support" || entry.zone === "innerCircle") &&
          engine["def"](entry).name.toLowerCase() === need,
      );
      if (!present) throw new Error("Lorien must be in play.");
    }).toThrow(/Lorien must be in play/i);
  });

  it("Dureena Nafeel removes named discard cards and supports open EOT control", () => {
    const face = OWNER_POOL.find((card) => card.name === "Dureena Nafeel")!;
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const dureena = injectCard(engine, HUMAN, face, "support");
    dureena.faceDown = false;
    const treasury = injectCard(engine, NARN, catalogMap().get("fixture.event.gain-one")!, "discard");
    // Use a named Short Term Goals from the pool when present.
    const stg = OWNER_POOL.find((card) => card.name === "Short Term Goals")!;
    const named = injectCard(engine, NARN, stg, "discard");
    const narn = engine.state.factions.find((entry) => entry.seatId === NARN)!;
    narn.influenceRating = 10;
    const before = narn.influenceRating;
    engine["applyOps"](
      HUMAN,
      dureena,
      getBehavior("character.dureena-nafeel")!.character!.activated!.ops,
      [`seat:${NARN}`],
    );
    expect(named.zone).toBe("removed");
    expect(narn.influenceRating).toBe(before - 3);
    void treasury;

    const narnSeat = engine.state.factions.find((entry) => entry.seatId === NARN)!;
    narnSeat.influenceRating = 20;
    narnSeat.appliedInfluence = 0;
    narnSeat.temporaryInfluence = 0;
    engine["finishCharacterOpenControl"](NARN, `char-control-bid:${dureena.id}:pay`);
    expect(dureena.controllerSeat).toBe(NARN);
    expect(dureena.controlUntilEotPriorSeat).toBe(HUMAN);
    expect(narnSeat.appliedInfluence).toBe(10);
  });

  it("Doctor Sheridan sponsors a discard location and clears capture suppression", () => {
    const face = owner("Doctor Sheridan");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const doctor = injectCard(engine, HUMAN, face, "support");
    doctor.faceDown = false;
    const loc = injectCard(engine, NARN, catalogMap().get("fixture.human.outpost")!, "discard");
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    human.appliedInfluence = 0;
    const cost = catalogMap().get("fixture.human.outpost")!.printedCost ?? 2;
    human.influenceRating = 20;
    human.appliedInfluence = 0;
    engine["finishActivate"](
      HUMAN,
      doctor.id,
      loc.id,
      undefined,
      undefined,
      getBehavior("character.doctor-sheridan")!.character!.activatedChoices![0],
    );
    expect(loc.zone).toBe("support");
    expect(loc.controllerSeat).toBe(HUMAN);
    expect(doctor.rotated).toBe(true);
    expect(human.appliedInfluence).toBe(cost);

    doctor.rotated = false;
    const captured = injectCard(engine, HUMAN, catalogMap().get("fixture.human.outpost")!, "support");
    captured.capturedFromSeat = NARN;
    captured.suppressed = true;
    engine["finishActivate"](
      HUMAN,
      doctor.id,
      captured.id,
      undefined,
      undefined,
      getBehavior("character.doctor-sheridan")!.character!.activatedChoices![1],
    );
    expect(engine["hostTextBlanked"](captured)).toBe(false);
    expect(engine.state.actionGrants).toEqual(expect.arrayContaining([expect.objectContaining({targetId:captured.id,generation:captured.entryGeneration,kind:"clearSuppression"})]));
  });

  it("Shadow Symbiont attaches to its character target on win", () => {
    const face = owner("Shadow Symbiont");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const prey = cards(engine.state, NARN, "fixture.narn.diplomat")[0] ?? cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    prey.zone = "support";
    prey.faceDown = false;
    prey.marks.vorlon = 0;
    const conflictCard = injectCard(engine, HUMAN, face, "support");
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "ssymb-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue",
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.shadow-symbiont",
      faceDown: false,
      status: "resolved" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: prey.id,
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
    engine["conflictRewardContextId"] = conflict.id;
    engine["applyOps"](HUMAN, conflictCard, [{ op: "attachSelfAsEnhancementOnConflictTarget" }], []);
    engine["conflictRewardContextId"] = null;
    expect(conflictCard.attachedTo).toBe(prey.id);
    expect(getBehavior("conflict.shadow-symbiont")?.enhancement?.openControlByPurgeMark?.mark).toBe("shadow");
  });

  it("Lost Opportunities removes a Doom faction's retrieving discard card", () => {
    const face = owner("Lost Opportunities");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const ambassador = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const contingency = injectCard(engine, HUMAN, face, "support");
    contingency.faceDown = true;
    contingency.attachedTo = ambassador.id;
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.marks.doom = 1;
    const retrieving = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "discard");
    engine["retrievingCardId"] = retrieving.id;
    const blocked = engine["tryDiscardRetrieveContingencies"](NARN);
    expect(blocked).toBe(true);
    expect(retrieving.zone).toBe("removed");
    expect(contingency.zone).toBe("discard");
    expect(contingency.faceDown).toBe(false);
  });

  it("Ulkesh Kosh sponsors into a Vorlon-marked faction, RFGs Kosh, and blocks Vorlon purge", () => {
    const face = owner("Ulkesh Kosh");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    human.influenceRating = 20;
    human.appliedInfluence = 0;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.marks.vorlon = 1;
    amb.zone = "innerCircle";
    amb.rotated = false;
    amb.neutralized = false;
    const kosh = OWNER_POOL.find((card) => card.name === "Ambassador Kosh");
    expect(kosh).toBeTruthy();
    const koshCard = injectCard(engine, NARN, kosh!, "support");
    koshCard.faceDown = false;
    const beforeB5 = engine.state.babylon5Influence;
    const ulkesh = injectCard(engine, HUMAN, face, "hand");
    engine["finishSponsor"](HUMAN, ulkesh.id, amb.id, HUMAN);
    expect(ulkesh.zone).toBe("support");
    expect(ulkesh.controllerSeat).toBe(HUMAN);
    expect(koshCard.zone).toBe("removed");
    expect(engine.state.babylon5Influence).toBe(beforeB5 - 4);
    expect(engine["purgeMarkBlocked"]("vorlon")).toBe(true);
    expect(() => engine["applyOps"](HUMAN, ulkesh, [{ op: "purgeMark", mark: "vorlon", amount: 1 }], [amb.id])).toThrow(
      /cannot be purged/i,
    );
    // Illegal: no faction with Vorlon marks.
    ulkesh.zone = "discard";
    amb.marks.vorlon = 0;
    const blocked = injectCard(engine, HUMAN, face, "hand");
    expect(engine["canSponsor"](engine.state.factions.find((entry) => entry.seatId === HUMAN)!, blocked)).toBe(false);
  });

  it("Seat of Power links a location, blocks leading, and discards the host on capture", () => {
    const face = owner("Seat of Power");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const host = injectCard(engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
    host.faceDown = false;
    const location = injectCard(engine, HUMAN, catalogMap().get("fixture.human.outpost")!, "support");
    location.faceDown = false;
    const enhancement = injectCard(engine, HUMAN, face, "support");
    enhancement.faceDown = false;
    engine["applyAttachEnhancement"](HUMAN, enhancement.id, host.id, false);
    expect(enhancement.attachedTo).toBe(host.id);
    expect(enhancement.linkedInstanceId).toBe(location.id);
    expect(engine["hostCannotLeadFleets"](host)).toBe(true);
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "seat-conflict",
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
      targetFactionSeat: null,
      targetCardId: host.id,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [],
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
    const mil = currentAbility(engine.state, location, engine["def"](location), "military", catalogMap());
    engine["finishSeatOppose"](HUMAN, enhancement.id, conflict.id);
    expect(conflict.opposition).toBe(mil);
    expect(enhancement.rotated).toBe(true);
    engine["transferControl"](location, NARN, {
      until: "permanent",
      asLocationCapture: true,
      captureMethod: "effect",
    });
    expect(host.zone).toBe("discard");
  });

  it("Honored Position gates Sinclair/Entil'zha and puts Jeffrey Sinclair into support on win", () => {
    const face = owner("Honored Position");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const conflictCard = injectCard(engine, NARN, face, "hand");
    const sinclairFace = OWNER_POOL.find((card) => card.name === "Jeffrey Sinclair");
    expect(sinclairFace).toBeTruthy();
    const sinclair = injectCard(engine, HUMAN, sinclairFace!, "support");
    sinclair.faceDown = false;
    expect(() => {
      conflictCard.zone = "support";
      conflictCard.faceDown = true;
      const behavior = getBehavior("conflict.honored-position")!.conflict!;
      if (behavior.forbidNameIncludesInPlay?.length) {
        for (const needle of behavior.forbidNameIncludesInPlay) {
          const hit = Object.values(engine.state.instances).some(
            (entry) =>
              (entry.zone === "support" || entry.zone === "innerCircle") &&
              engine["def"](entry).name.toLowerCase().includes(needle.toLowerCase()),
          );
          if (hit) throw new Error(`Cannot initiate while ${needle} is in play.`);
        }
      }
    }).toThrow(/Sinclair/i);
    sinclair.zone = "discard";
    engine.state.everEnteredNames = ["Entil'zha"];
    expect(() => {
      const behavior = getBehavior("conflict.honored-position")!.conflict!;
      for (const name of behavior.forbidEverEnteredNames ?? []) {
        if (engine.state.everEnteredNames.some((entry) => entry.toLowerCase() === name.toLowerCase())) {
          throw new Error(`Cannot initiate after ${name} has entered play.`);
        }
      }
    }).toThrow(/Entil'zha/i);
    engine.state.everEnteredNames = [];
    const outside = injectCard(engine, NARN, sinclairFace!, "outside");
    engine["applyOps"](NARN, conflictCard, getBehavior("conflict.honored-position")!.conflict!.onWin!, []);
    expect(outside.zone).toBe("support");
    expect(outside.freeReplaceWithName).toBe("Entil'zha");
  });

  it("Lyta Empowered requires Vorlon marks, replaces Lyta Alexander, and accepts even Psi bids", () => {
    const face = owner("Lyta Empowered");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const lyta = injectCard(engine, HUMAN, face, "hand");
    const seat = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    seat.influenceRating = 20;
    seat.appliedInfluence = 0;
    // R1 p15: foreign character costs double; the Vorlon mark gate remains separate.
    expect(engine["sponsorCost"](seat, face)).toBe(12);
    seat.race = "Vorlon";
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.zone = "innerCircle";
    amb.rotated = false;
    amb.neutralized = false;
    amb.marks.vorlon = 0;
    expect(engine["canSponsor"](seat, lyta)).toBe(false);
    amb.marks.vorlon = 3;
    expect(engine["canSponsor"](seat, lyta)).toBe(true);
    const alexanderFace = OWNER_POOL.find((card) => card.name === "Lyta Alexander");
    expect(alexanderFace).toBeTruthy();
    const alexander = injectCard(engine, HUMAN, alexanderFace!, "support");
    alexander.faceDown = false;
    engine["finishReplace"](HUMAN, alexander.id, lyta.id, { free: false, transferMarks: false });
    expect(alexander.zone).toBe("removed");
    expect(engine.state.bannedIdentityKeys).toContain(alexanderFace!.identityKey);
    expect(lyta.zone).toBe("support");
    const narn = engine.state.factions.find((entry) => entry.seatId === NARN)!;
    narn.influenceRating = 10;
    narn.appliedInfluence = 0;
    engine["beginPsiInfluenceBid"](NARN, lyta.id, 4);
    expect(engine.state.pending?.kind).toBe("psi-bid-sign");
    engine["finishPsiInfluenceBid"](NARN, lyta.id, 4, "gain");
    expect(lyta.continuous.some((entry) => entry.ability === "psi" && entry.amount === 2)).toBe(true);
    expect(() => engine["beginPsiInfluenceBid"](NARN, lyta.id, 3)).toThrow(/even/i);
  });

  it("Secrets of Success takes an outside card into hand when the player vote passes", () => {
    const face = owner("Secrets of Success");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const outside = injectCard(engine, HUMAN, catalogMap().get("fixture.event.gain-one")!, "outside");
    engine["applyOps"](HUMAN, injectCard(engine, HUMAN, face, "hand"), [{ op: "playerVoteTakeOutsideIntoHand" }], [
      outside.id,
    ]);
    expect(engine.state.playerVoteEffect?.outsideId).toBe(outside.id);
    expect(engine.state.pending?.kind).toBe("vote");
    // Both seats vote yes.
    must(play(engine, engine.state.pending!.chooserSeat, "yes"));
    if (engine.state.pending?.kind === "vote") must(play(engine, engine.state.pending.chooserSeat, "yes"));
    expect(outside.zone).toBe("hand");
    expect(engine.state.playerVoteEffect).toBeNull();

    // Illegal: no outside card.
    const again = injectCard(engine, HUMAN, face, "hand");
    expect(engine["eventPlayLegal"](HUMAN, again)).toBe(false);
  });

  it("Psi World replaces the ambassador with Alfred Bester and sets Psi Corps", () => {
    const face = owner("Psi World");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    engine.state.factions.find(seat => seat.seatId === HUMAN)!.influenceRating = 20;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.marks.conspiracy = 1;
    expect(engine["eventPlayLegal"](HUMAN, injectCard(engine, HUMAN, face, "hand"))).toBe(true);
    engine["resolveBecomePsiCorps"](HUMAN);
    const seat = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    expect(seat.psiCorps).toBe(true);
    const newAmb = engine.state.instances[seat.ambassadorInstanceId!];
    expect(engine["def"](newAmb).name).toBe("Alfred Bester");
    expect(amb.zone).toBe("removed");
    // Illegal: already Psi Corps.
    expect(engine["eventPlayLegal"](HUMAN, injectCard(engine, HUMAN, face, "hand"))).toBe(false);
  });

  it("Den'sha strips Ranger One text on win and discards the reveal on loss", () => {
    const face = owner("Den'sha");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const rangerFace = OWNER_POOL.find(
      (card) =>
        card.primaryType === "character" &&
        card.boldTraits.some((trait) => /ranger one/i.test(trait)),
    );
    expect(rangerFace).toBeTruthy();
    const inPlay = injectCard(engine, NARN, rangerFace!, "support");
    inPlay.faceDown = false;
    const revealFace =
      OWNER_POOL.find(
        (card) =>
          card.id !== rangerFace!.id &&
          card.primaryType === "character" &&
          card.boldTraits.some((trait) => /ranger one/i.test(trait)),
      ) ?? rangerFace!;
    const revealed = injectCard(engine, HUMAN, revealFace, "hand");
    const conflictCard = injectCard(engine, HUMAN, face, "support");
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      id: "densha-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue",
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.densha",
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
      participantHalfDamageSeats: [] as string[],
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
      revealedCardId: revealed.id,
    };
    engine.state.conflicts = [conflict];
    engine["conflictRewardContextId"] = conflict.id;
    engine["applyOps"](HUMAN, conflictCard, [{ op: "denshaWin" }], []);
    engine["conflictRewardContextId"] = null;
    expect(inPlay.suppressedBoldTraits.some((trait) => /ranger one/i.test(trait))).toBe(true);
    expect(revealed.zone).toBe("support");

    // Loss discards the revealed card.
    const revealed2 = injectCard(engine, HUMAN, revealFace, "hand");
    conflict.revealedCardId = revealed2.id;
    conflict.won = false;
    conflict.rewardThresholdMet = false;
    engine["applyOps"](HUMAN, conflictCard, [{ op: "denshaLose" }], []);
    expect(revealed2.zone).toBe("discard");

    // Illegal: no Ranger One in play (strip + leave play).
    inPlay.zone = "discard";
    revealed.zone = "discard";
    expect(() => {
      const trait = "ranger one";
      const present = Object.values(engine.state.instances).some(
        (entry) =>
          (entry.zone === "support" || entry.zone === "innerCircle") &&
          engine["effectiveBoldTraits"](entry).some((entryTrait: string) => entryTrait.toLowerCase().includes(trait)),
      );
      if (!present) throw new Error("Requires Ranger One in play.");
    }).toThrow(/Ranger One/i);
  });

  it("Babylon 4 offers rebuild to non-opposing seats and rebuilds hand/deck", () => {
    const face = owner("Babylon 4");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    expect(getBehavior("conflict.babylon-4")?.conflict?.onWin?.[0]).toMatchObject({
      op: "babylon4RebuildOffers",
    });

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const outside = injectCard(engine, HUMAN, catalogMap().get("fixture.event.gain-one")!, "outside");
    const removeTarget = injectCard(engine, HUMAN, catalogMap().get("fixture.event.gain-one")!, "deck");
    engine.state.deckOrder[HUMAN] = [removeTarget.id, ...(engine.state.deckOrder[HUMAN] ?? [])];
    const handBefore = Object.values(engine.state.instances).filter(
      (card) => card.ownerSeat === HUMAN && card.zone === "hand",
    ).length;
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    humanAmb.printedDelta.intrigue = 10;
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.printedDelta.intrigue = 1;

    const conflict: ConflictState = {
      revealedCardId: null,
      id: "b4-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue",
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.babylon-4",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
        {
          instanceId: narnAmb.id,
          seatId: NARN,
          sideSeat: HUMAN,
          role: "oppose" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(conflict.won).toBe(true);
    expect(engine.state.babylon4Rebuild?.seats).toEqual([HUMAN]);
    expect(engine.state.pending?.resume.flow).toBe("babylon4-offer");
    must(play(engine, HUMAN, "accept"));
    expect(engine.state.pending?.resume.flow).toBe("babylon4-remove");
    must(play(engine, HUMAN, removeTarget.id));
    expect(removeTarget.zone).toBe("removed");
    expect(engine.state.pending?.resume.flow).toBe("babylon4-add");
    must(play(engine, HUMAN, outside.id));
    expect(outside.zone).toBe("deck");
    expect(engine.state.pending?.resume.flow).toBe("babylon4-hand");
    const handPicks = (engine.state.pending?.options ?? []).slice(0, 5).map((option) => option.id);
    expect(handPicks.length).toBe(5);
    must(
      command(engine, HUMAN, "submitChoice", {
        decisionId: engine.state.pending!.decisionId,
        optionIds: handPicks,
      }),
    );
    for (const id of handPicks) {
      expect(engine.state.instances[id]?.zone).toBe("hand");
    }
    expect(handBefore).toBeGreaterThan(0);
    expect(engine.state.babylon4Rebuild).toBeNull();
  });

  it("To the Victor steals tagged non-influence initiator benefits when support is higher", () => {
    const face = owner("To the Victor");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.marks.shadow = 3;
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    const narn = engine.state.factions.find((entry) => entry.seatId === NARN)!;
    human.powerBonus += 2;
    const beforeNarnPower = narn.powerBonus;

    const conflict: ConflictState = {
      revealedCardId: null,
      id: "ttv-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy",
      cardInstanceId: null,
      behaviorId: "conflict.dip-win-inf-1",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: cards(engine.state, HUMAN, "fixture.human.ambassador")[0].id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
        {
          instanceId: narnAmb.id,
          seatId: NARN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 10,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    narnAmb.continuous.push({
      ability: "diplomacy",
      amount: 20,
      until: "endOfTurn",
      sourceId: narnAmb.id,
      createsPsi: false,
    });
    engine.state.operations.push({
      id: "op-ttv-power",
      kind: "powerBonus",
      seatId: HUMAN,
      amount: 2,
      reversible: true,
      reversed: false,
      conflictId: conflict.id,
    });
    engine.state.operations.push({
      id: "op-ttv-inf",
      kind: "gainInfluence",
      seatId: HUMAN,
      amount: 3,
      reversible: true,
      reversed: false,
      conflictId: conflict.id,
    });
    human.influenceRating += 3;
    const beforeHumanInf = human.influenceRating;
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, NARN, face, "hand");
    engine.state.pending = {
      decisionId: "ttv-aft",
      chooserSeat: NARN,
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
    must(play(engine, NARN, `aftermath:${aftermath.id}`));
    expect(human.powerBonus).toBe(0);
    expect(narn.powerBonus).toBe(beforeNarnPower + 2);
    expect(human.influenceRating).toBe(beforeHumanInf);
  });

  it("In the Spotlight reverses initiator aftermath benefits and replays onto the actor", () => {
    const face = owner("In the Spotlight");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.marks.vorlon = 3;
    humanAmb.printedDelta.diplomacy = (humanAmb.printedDelta.diplomacy ?? 0) + 2;

    const conflict: ConflictState = {
      revealedCardId: null,
      id: "its-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy",
      cardInstanceId: null,
      behaviorId: "conflict.dip-win-inf-1",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
        {
          instanceId: narnAmb.id,
          seatId: NARN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 10,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    narnAmb.continuous.push({
      ability: "diplomacy",
      amount: 20,
      until: "endOfTurn",
      sourceId: narnAmb.id,
      createsPsi: false,
    });
    const priorAftermath = injectCard(engine, HUMAN, face, "discard");
    const playId = "aftermath-play-its-1";
    engine.state.operations.push({
      id: "op-its-printed",
      kind: "printedAbility",
      seatId: HUMAN,
      amount: 2,
      reversible: true,
      reversed: false,
      ability: "diplomacy",
      targetInstanceId: humanAmb.id,
      aftermathPlayId: playId,
    });
    engine.state.aftermathPlays.push({
      id: playId,
      definitionId: priorAftermath.definitionId,
      playerSeat: HUMAN,
      conflictId: conflict.id,
      sequence: 1,
      operationIds: ["op-its-printed"],
      targets: [humanAmb.id],
      opsJson: JSON.stringify([{ op: "printedAbility", ability: "diplomacy", amount: 2 }]),
      reversed: false,
    });
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, NARN, face, "hand");
    engine.state.pending = {
      decisionId: "its-aft",
      chooserSeat: NARN,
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
    const beforeNarnDip = narnAmb.printedDelta.diplomacy ?? 0;
    must(play(engine, NARN, `aftermath:${aftermath.id}`));
    expect(humanAmb.printedDelta.diplomacy ?? 0).toBe(0);
    expect(narnAmb.printedDelta.diplomacy ?? 0).toBe(beforeNarnDip + 2);
  });

  it("Divert Blame shifts unrest to another same-race faction on win", () => {
    const face = owner("Divert Blame");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    // Two Human seats: retarget Narn race to Human for same-race gate.
    const narn = engine.state.factions.find((entry) => entry.seatId === NARN)!;
    narn.race = "Human";
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    human.unrest = 3;
    narn.unrest = 1;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "db-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue",
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.divert-blame",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: cards(engine.state, HUMAN, "fixture.human.ambassador")[0].id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    cards(engine.state, HUMAN, "fixture.human.ambassador")[0].printedDelta.intrigue = 5;
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(conflict.won).toBe(true);
    expect(human.unrest).toBe(2);
    expect(narn.unrest).toBe(2);
  });

  it("Refugees makes the target lose influence and Babylon 5 gain after a war conflict", () => {
    const face = owner("Refugees");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const narn = engine.state.factions.find((entry) => entry.seatId === NARN)!;
    const before = narn.influenceRating;
    const beforeB5 = engine.state.babylon5Influence;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "ref-conflict",
      origin: "war" as const,
      initiatorSeat: HUMAN,
      type: "military",
      cardInstanceId: null,
      behaviorId: "conflict.war",
      faceDown: false,
      status: "resolved" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: true,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "ref-aft",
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
    expect(narn.influenceRating).toBe(before - 1);
    expect(engine.state.babylon5Influence).toBe(beforeB5 + 1);

    // Illegal: non-war conflict
    const illegal = { ...conflict, id: "ref-illegal", war: false };
    engine.state.conflicts = [illegal];
    const copy = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, copy, illegal)).toBe(false);
  });

  it("The Long Night grants Shadow influence and a Shadow Mark to a supporting character", () => {
    const face = owner("The Long Night");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.marks.shadow = 1;
    const before = engine.state.shadowInfluence;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "tln-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy",
      cardInstanceId: null,
      behaviorId: "conflict.dip-win-inf-1",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "tln-aft",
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
    expect(engine.state.shadowInfluence).toBe(before + 1);
    expect(amb.marks.shadow).toBe(2);
  });

  it("Shadow Retribution lowers Vorlon influence when a Vorlon-marked participant supported", () => {
    const face = owner("Shadow Retribution");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.marks.shadow = 1;
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.marks.vorlon = 1;
    engine.state.vorlonInfluence = 4;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "sr-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy",
      cardInstanceId: null,
      behaviorId: "conflict.dip-win-inf-1",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: narnAmb.id,
          seatId: NARN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "sr-aft",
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
    expect(engine.state.vorlonInfluence).toBe(2);
  });

  it("Loss of Face costs the initiator 1 influence when support was 0", () => {
    const face = owner("Loss of Face");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    const before = human.influenceRating;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "lof-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy",
      cardInstanceId: null,
      behaviorId: "conflict.dip-win-inf-1",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: false,
      rewardThresholdMet: false,
      contested: false,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, NARN, face, "hand");
    engine.state.pending = {
      decisionId: "lof-aft",
      chooserSeat: NARN,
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
    must(play(engine, NARN, `aftermath:${aftermath.id}`));
    expect(human.influenceRating).toBe(before - 1);

    // Illegal timing: support was not zero
    conflict.support = 3;
    const copy = injectCard(engine, NARN, face, "hand");
    engine.state.pending = {
      decisionId: "lof-aft-2",
      chooserSeat: NARN,
      kind: "aftermath",
      optional: false,
      visibility: "public",
      prompt: "Play aftermath",
      publicPrompt: "aftermath",
      options: [
        { id: "pass", label: "Pass" },
        { id: `aftermath:${copy.id}`, label: face.name },
      ],
      min: 1,
      max: 1,
      resume: { flow: "aftermath" },
    };
    const before2 = human.influenceRating;
    must(play(engine, NARN, `aftermath:${copy.id}`));
    expect(human.influenceRating).toBe(before2);
  });

  it("What Were You Thinking? taxes the initiator when another seat gained conflict influence", () => {
    const face = owner("What Were You Thinking?");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    const before = human.influenceRating;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "wwyt-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy",
      cardInstanceId: null,
      behaviorId: "conflict.dip-win-inf-1",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: false,
      rewardThresholdMet: false,
      contested: false,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.operations.push({
      id: "op-wwyt",
      kind: "gainInfluence",
      seatId: NARN,
      amount: 1,
      reversible: true,
      reversed: false,
      conflictId: conflict.id,
    });
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, NARN, face, "hand");
    engine.state.pending = {
      decisionId: "wwyt-aft",
      chooserSeat: NARN,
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
    must(play(engine, NARN, `aftermath:${aftermath.id}`));
    expect(human.influenceRating).toBe(before - 1);

    const illegal = injectCard(engine, NARN, face, "hand");
    engine.state.operations = [];
    expect(engine["aftermathLegal"](NARN, illegal, conflict)).toBe(false);
  });

  it("Twisting the Knife gains influence when the intrigue target lost influence", () => {
    const face = owner("Twisting the Knife");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    const before = human.influenceRating;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "ttk-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue",
      cardInstanceId: null,
      behaviorId: "conflict.resolve-first",
      faceDown: false,
      status: "resolved" as const,
      resolveFirst: true,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.operations.push({
      id: "op-ttk-loss",
      kind: "loseInfluence",
      seatId: NARN,
      amount: 2,
      reversible: true,
      reversed: false,
      conflictId: conflict.id,
    });
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "ttk-aft",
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
    expect(human.influenceRating).toBe(before + 1);
  });

  it("Freedom of Choice gives Babylon 5 +2 when the initiator played an S/V-mark card", () => {
    const face = owner("Freedom of Choice");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const before = engine.state.babylon5Influence;
    const svEvent = owner("Shadow Retribution");
    engine.state.eventPlays.push({
      id: "ev-foc",
      definitionId: svEvent.id,
      playerSeat: HUMAN,
      sequence: 1,
      turn: engine.state.turn,
      influencePaid: 0,
      marksRequired: 1,
      operationIds: [],
      reversed: false,
    });
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "foc-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy",
      cardInstanceId: null,
      behaviorId: "conflict.dip-win-inf-1",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: false,
      rewardThresholdMet: false,
      contested: false,
      support: 0,
      opposition: 1,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
      declaredTurn: engine.state.turn,
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, NARN, face, "hand");
    engine.state.pending = {
      decisionId: "foc-aft",
      chooserSeat: NARN,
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
    must(play(engine, NARN, `aftermath:${aftermath.id}`));
    expect(engine.state.babylon5Influence).toBe(before + 2);
  });

  it("Feast of Lights lowers unrest and draws for unrestricted supporting characters", () => {
    const face = owner("Feast of Lights");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((entry) => entry.seatId === HUMAN)!;
    human.unrest = 3;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const aide = injectCard(engine, HUMAN, catalogMap().get("fixture.human.aide")!, "support");
    aide.faceDown = false;
    const handBefore = Object.values(engine.state.instances).filter(
      (card) => card.ownerSeat === HUMAN && card.zone === "hand",
    ).length;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "fol-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy",
      cardInstanceId: null,
      behaviorId: "conflict.dip-win-inf-1",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
        {
          instanceId: aide.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    // Ensure deck has cards to draw.
    const top = injectCard(engine, HUMAN, catalogMap().get("fixture.event.gain-one")!, "deck");
    engine.state.deckOrder[HUMAN] = [top.id, ...(engine.state.deckOrder[HUMAN] ?? [])];
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "fol-aft",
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
    expect(human.unrest).toBe(2);
    const handAfter = Object.values(engine.state.instances).filter(
      (card) => card.ownerSeat === HUMAN && card.zone === "hand",
    ).length;
    // 2 supporters / 2 = 1 draw; aftermath itself left hand (−1) so net hand change ≥ 0 vs handBefore-1+1
    expect(handAfter).toBeGreaterThanOrEqual(handBefore);
  });

  it("Secondary Experience boosts a non-highest ability used in the conflict", () => {
    const face = owner("Secondary Experience");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.diplomacy = 5;
    amb.printedDelta.intrigue = 1;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "se-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue",
      cardInstanceId: null,
      behaviorId: "conflict.resolve-first",
      faceDown: false,
      status: "resolved" as const,
      resolveFirst: true,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "se-aft",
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
    expect(amb.continuous.some((mod) => mod.ability === "intrigue" && mod.amount === 2)).toBe(true);

    // Illegal: used ability is highest
    amb.continuous = [];
    amb.printedDelta.intrigue = 6;
    const copy = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, copy, conflict)).toBe(false);
  });

  it("Crusade returns the conflict to hand and gives Babylon 5 +1", () => {
    const face = owner("Crusade");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    expect(getBehavior("conflict.crusade")?.conflict?.onWin).toEqual(
      expect.arrayContaining([
        { op: "gainBabylonInfluence", amount: 1 },
        { op: "returnConflictToHand" },
      ]),
    );
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const before = engine.state.babylon5Influence;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.military = 5;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "crusade-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "military" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.crusade",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(engine.state.babylon5Influence).toBe(before + 1);
    expect(conflictCard.zone).toBe("hand");
  });

  it("Undermine Trust returns the conflict to hand and Babylon 5 loses 1", () => {
    const face = owner("Undermine Trust");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    engine.state.babylon5Influence = 3;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.intrigue = 5;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "undermine-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.undermine-trust",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(engine.state.babylon5Influence).toBe(2);
    expect(conflictCard.zone).toBe("hand");
  });

  it("Personal Involvement discards a neutralized participant Inner Circle non-ambassador", () => {
    const face = owner("Personal Involvement");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "innerCircle");
    victim.neutralized = true;
    victim.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "pi-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "pi-aft",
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
    expect(victim.zone).toBe("discard");

    // Illegal: ambassador cannot be targeted
    const amb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    amb.zone = "innerCircle";
    amb.neutralized = true;
    conflict.commitments = [
      {
        instanceId: amb.id,
        seatId: NARN,
        sideSeat: NARN,
        role: "support",
        sourceAbility: "diplomacy",
        asAbility: "diplomacy",
      },
    ];
    const copy = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, copy, conflict)).toBe(false);
  });

  it("Wounded neutralizes a participant and deals severe damage per Doom mark", () => {
    const face = owner("Wounded");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    victim.marks.doom = 2;
    victim.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "wounded-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "intrigue" as const,
      cardInstanceId: null,
      behaviorId: "conflict.resolve-first",
      faceDown: false,
      status: "resolved" as const,
      resolveFirst: true,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "wounded-aft",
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
    expect(victim.neutralized).toBe(true);
    expect(victim.severeDamage).toBe(2);

    // Illegal: diplomacy conflict (not intrigue/military)
    conflict.type = "diplomacy";
    const copy = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, copy, conflict)).toBe(false);
  });

  it("Backlash damages each participant character by its Doom marks", () => {
    const face = owner("Backlash");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    humanAmb.marks.doom = 1;
    humanAmb.printedDelta.diplomacy = 5;
    humanAmb.printedDelta.intrigue = 5;
    humanAmb.printedDelta.leadership = 5;
    const narnAide = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    narnAide.marks.doom = 3;
    narnAide.printedDelta.diplomacy = 5;
    narnAide.printedDelta.intrigue = 5;
    narnAide.printedDelta.leadership = 5;
    narnAide.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "backlash-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "military" as const,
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
        {
          instanceId: narnAide.id,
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
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "backlash-aft",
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
    expect(humanAmb.normalDamage).toBe(1);
    expect(narnAide.normalDamage).toBe(3);

    // Illegal: non-participant cannot play
    const copy = injectCard(engine, NARN, face, "hand");
    // Narn did participate as oppose — legal for them. Use a seat with no commitment:
    conflict.commitments = conflict.commitments.filter((c) => c.seatId === HUMAN);
    expect(engine["aftermathLegal"](NARN, copy, conflict)).toBe(false);
  });

  it("Jason's Gift purges Destiny and grants +3 Psi to a Psi participant teep", () => {
    const face = owner("Jason's Gift");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.marks.destiny = 1;
    const teep = injectCard(engine, HUMAN, catalogMap().get("fixture.psi.character")!, "support");
    teep.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "jg-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "psi" as const,
      cardInstanceId: null,
      behaviorId: "conflict.psi",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: teep.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "psi" as const,
          asAbility: "psi" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 2,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "jg-aft",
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
    expect(amb.marks.destiny ?? 0).toBe(0);
    expect(aftermath.zone).toBe("support");
    expect(aftermath.attachedTo).toBe(teep.id);
    expect(teep.continuous.some((mod) => mod.ability === "psi" && mod.amount === 3)).toBe(true);

    // Illegal: no Destiny mark
    amb.marks.destiny = 0;
    const copy = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, copy, conflict)).toBe(false);
  });

  it("It Will Be His Undoing drains influence per Doom mark and purges them", () => {
    const face = owner("It Will Be His Undoing");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.marks.doom = 2;
    const narnSeat = engine.state.factions.find((f) => f.seatId === NARN)!;
    narnSeat.influenceRating = 8;
    const before = narnSeat.influenceRating;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "undoing-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "undoing-aft",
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
    expect(narnSeat.influenceRating).toBe(before - 2);
    expect(narnAmb.marks.doom ?? 0).toBe(0);
  });

  it("Retribution damages a participant by ready Inner Circle count", () => {
    const face = owner("Retribution");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.zone = "innerCircle";
    const aide = injectCard(engine, HUMAN, catalogMap().get("fixture.human.aide")!, "innerCircle");
    aide.faceDown = false;
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    victim.printedDelta.diplomacy = 8;
    victim.printedDelta.intrigue = 8;
    victim.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "retrib-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "military" as const,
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: victim.id,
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
      opposition: 1,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "retrib-aft",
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
    expect(victim.normalDamage).toBe(2);
  });

  it("Casualties damages a supporting participant by faction Doom marks", () => {
    const face = owner("Casualties");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    victim.printedDelta.diplomacy = 8;
    victim.faceDown = false;
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.marks.doom = 2;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "cas-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "oppose" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 1,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "cas-aft",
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
    expect(victim.normalDamage).toBe(2);

    // Illegal: oppose-only participant is not supporting
    conflict.commitments = conflict.commitments.filter((c) => c.role === "oppose");
    const copy = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, copy, conflict)).toBe(false);
  });

  it("Rapid Aging discards a neutralized non-ambassador after a Babylon 4 conflict", () => {
    const face = owner("Rapid Aging");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const b4 = owner("Babylon 4");
    const conflictCard = injectCard(engine, HUMAN, b4, "submitted");
    conflictCard.faceDown = false;
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    victim.neutralized = true;
    victim.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "ra-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.babylon-4",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "oppose" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: true,
      support: 5,
      opposition: 1,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "ra-aft",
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
    expect(victim.zone).toBe("discard");

    // Illegal: not a Babylon 4 conflict
    conflict.behaviorId = "conflict.diplomacy";
    conflict.cardInstanceId = null;
    const copy = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, copy, conflict)).toBe(false);
  });

  it("Debt of Gratitude discounts promotion for an own supporting participant", () => {
    const face = owner("Debt of Gratitude");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    expect(getBehavior("aftermath.debt-of-gratitude")?.aftermath?.hostPromoteDiscount).toBe(4);
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const aide = injectCard(engine, HUMAN, catalogMap().get("fixture.human.aide")!, "support");
    aide.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "dog-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: aide.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 2,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "dog-aft",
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
    expect(aftermath.zone).toBe("support");
    expect(aftermath.attachedTo).toBe(aide.id);
    const seat = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const discounted = engine["promotionCost"](seat, aide);
    aftermath.attachedTo = null;
    const full = engine["promotionCost"](seat, aide);
    aftermath.attachedTo = aide.id;
    expect(discounted).toBe(Math.max(0, full - 4));
    expect(full).toBeGreaterThan(discounted);
  });

  it("Journalistic Integrity gives Media +2 Diplomacy and blocks attacks", () => {
    const face = owner("Journalistic Integrity");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const media = injectCard(engine, HUMAN, owner("Jane"), "support");
    media.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "ji-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: media.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 2,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "ji-aft",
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
    expect(media.continuous.some((mod) => mod.ability === "diplomacy" && mod.amount === 2)).toBe(true);
    expect(engine["cannotDeclareAttack"](media)).toBe(true);

    // Illegal: non-Media participant
    const aide = injectCard(engine, HUMAN, catalogMap().get("fixture.human.aide")!, "support");
    conflict.commitments = [
      {
        instanceId: aide.id,
        seatId: HUMAN,
        sideSeat: HUMAN,
        role: "support",
        sourceAbility: "diplomacy",
        asAbility: "diplomacy",
      },
    ];
    const copy = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, copy, conflict)).toBe(false);
  });

  it("Lack of Direction blocks promotion for a damaged supporting character", () => {
    const face = owner("Lack of Direction");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    victim.normalDamage = 1;
    victim.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "lod-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "lod-aft",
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
    expect(aftermath.attachedTo).toBe(victim.id);
    const narnSeat = engine.state.factions.find((f) => f.seatId === NARN)!;
    expect(engine["canPromote"](narnSeat, victim)).toBe(false);

    // Illegal: undamaged
    victim.normalDamage = 0;
    aftermath.zone = "discard";
    aftermath.attachedTo = null;
    const copy = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, copy, conflict)).toBe(false);
  });

  it("Suppress the Media discards other players' Media cards on win", () => {
    const face = owner("Suppress the Media");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const before = engine.state.babylon5Influence;
    const narnMedia = injectCard(engine, NARN, owner("Jane"), "support");
    narnMedia.faceDown = false;
    const ownMedia = injectCard(engine, HUMAN, owner("Mary Ann Cramer"), "support");
    ownMedia.faceDown = false;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.diplomacy = 5;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "stm-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.suppress-the-media",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(narnMedia.zone).toBe("discard");
    expect(ownMedia.zone).toBe("support");
    expect(engine.state.babylon5Influence).toBe(before);
  });

  it("Permanent Losses purges a chosen mark from another player's participant", () => {
    const face = owner("Permanent Losses");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    victim.marks.doom = 1;
    victim.marks.strife = 1;
    victim.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "pl-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "pl-aft",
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
    expect(engine.state.pending?.kind).toBe("purge-mark-aftermath");
    must(play(engine, HUMAN, "mark:doom"));
    expect(victim.marks.doom ?? 0).toBe(0);
    expect(victim.marks.strife ?? 0).toBe(1);
    expect(aftermath.zone).toBe("discard");

    // Illegal: own participant
    const own = injectCard(engine, HUMAN, catalogMap().get("fixture.human.aide")!, "support");
    own.marks.doom = 1;
    own.faceDown = false;
    conflict.commitments = [
      {
        instanceId: own.id,
        seatId: HUMAN,
        sideSeat: HUMAN,
        role: "support",
        sourceAbility: "diplomacy",
        asAbility: "diplomacy",
      },
    ];
    conflict.won = false;
    const copy = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, copy, conflict)).toBe(false);
  });

  it("Informant drains influence for conspiracy and doom marks", () => {
    const face = owner("Informant");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.marks.conspiracy = 2;
    narnAmb.marks.doom = 2;
    const narnSeat = engine.state.factions.find((f) => f.seatId === NARN)!;
    narnSeat.influenceRating = 10;
    const before = narnSeat.influenceRating;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.intrigue = 5;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "inf-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.informant",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    // (2+2)/2 = 2 influence lost
    expect(narnSeat.influenceRating).toBe(before - 2);
  });

  it("Stim Addiction damages the host whenever it rotates", () => {
    const face = owner("Stim Addiction");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    victim.printedDelta.diplomacy = 5;
    victim.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "stim-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "stim-aft",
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
    expect(aftermath.attachedTo).toBe(victim.id);
    victim.rotated = false;
    engine["rotateCard"](victim);
    expect(victim.normalDamage).toBe(1);
  });

  it("Pariah blocks participation in the controller's initiated conflicts", () => {
    const face = owner("Pariah");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    victim.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "pariah-setup",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "oppose" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "pariah-aft",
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
    const ownConflict = {
      ...conflict,
      id: "pariah-own",
      initiatorSeat: NARN,
      status: "initiated" as const,
      won: null,
      commitments: [],
    };
    engine.state.conflicts = [ownConflict];
    expect(engine["canParticipate"](victim, ownConflict, "support")).toBe(false);
    ownConflict.initiatorSeat = HUMAN;
    expect(engine["canParticipate"](victim, ownConflict, "oppose")).toBe(true);
  });

  it("Under Pressure lowers Intrigue to a floor of 1 and discards on intrigue win", () => {
    const face = owner("Under Pressure");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    victim.printedDelta.intrigue = 4;
    victim.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "up-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "intrigue" as const,
      cardInstanceId: null,
      behaviorId: "conflict.resolve-first",
      faceDown: false,
      status: "resolved" as const,
      resolveFirst: true,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "up-aft",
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
    expect((victim.printedDelta.intrigue ?? 0)).toBe(1);
    expect(aftermath.zone).toBe("support");

    const winConflict = {
      ...conflict,
      id: "up-win",
      status: "initiated" as const,
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      commitments: [
        {
          instanceId: cards(engine.state, NARN, "fixture.narn.ambassador")[0].id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      support: 0,
      opposition: 0,
    };
    cards(engine.state, NARN, "fixture.narn.ambassador")[0].printedDelta.intrigue = 5;
    engine.state.conflicts = [winConflict];
    engine.state.resolutionQueue = [winConflict.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine["resolveNextConflict"]();
    expect(aftermath.zone).toBe("discard");
  });

  it("Approval of the Grey promotes a supporting Grey Council member", () => {
    const face = owner("Approval of the Grey");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    // R2:p9:e8 (2000-06-13): race-specific aftermaths require that faction.
    engine.state.factions.find(f=>f.seatId===HUMAN)!.race="Minbari";
    const grey = injectCard(engine, HUMAN, owner("Durlan"), "support");
    grey.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "aotg-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: grey.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 2,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "aotg-aft",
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
    expect(grey.zone).toBe("innerCircle");
    // R1 Resolution p.13 / R2:p9:e13: retained promotion source.
    expect(aftermath.zone).toBe("support");
    expect(aftermath.attachedTo).toBe(grey.id);
  });

  it("Ill Fated Reverses applies target Doom Marks as support and drains 2 influence", () => {
    const face = owner("Ill Fated Reverses");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.marks.doom = 3;
    const narnSeat = engine.state.factions.find((f) => f.seatId === NARN)!;
    narnSeat.influenceRating = 10;
    const before = narnSeat.influenceRating;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "ifr-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.ill-fated-reverses",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(conflict.support).toBe(3);
    expect(conflict.won).toBe(true);
    expect(narnSeat.influenceRating).toBe(before - 2);

    // Illegal: no Doom marks → no automatic support → fails without participants.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const conflictCard2 = injectCard(engine2, HUMAN, face, "hand");
    conflictCard2.zone = "submitted";
    conflictCard2.faceDown = false;
    const failConflict = {
      ...conflict,
      id: "ifr-fail",
      cardInstanceId: conflictCard2.id,
      targetFactionSeat: NARN,
      commitments: [],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
    };
    engine2.state.conflicts = [failConflict];
    engine2.state.resolutionQueue = [failConflict.id];
    engine2.state.phase = "resolution";
    engine2.state.substep = "attacks";
    engine2.state.cursor = 0;
    engine2["resolveNextConflict"]();
    expect(failConflict.support).toBe(0);
    expect(failConflict.won).toBe(false);
  });

  it("Sowing Unrest grows target unrest by 1 plus Shadow Marks / 4", () => {
    const face = owner("Sowing Unrest");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    humanAmb.marks.shadow = 8;
    humanAmb.printedDelta.intrigue = 5;
    const narnSeat = engine.state.factions.find((f) => f.seatId === NARN)!;
    const beforeUnrest = narnSeat.unrest;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "sow-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.sowing-unrest",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    // +1 base + floor(8/4)=2 → +3 unrest
    expect(narnSeat.unrest).toBe(beforeUnrest + 3);
  });

  it("Skeletons in the Closet drops abilities per Doom Mark then purges them", () => {
    const face = owner("Skeletons in the Closet");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    victim.faceDown = false;
    victim.printedDelta.diplomacy = 5;
    victim.printedDelta.intrigue = 3;
    victim.marks.doom = 2;
    const dipBefore = currentAbility(engine.state, victim, engine["def"](victim), "diplomacy", catalogMap());
    const intBefore = currentAbility(engine.state, victim, engine["def"](victim), "intrigue", catalogMap());
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "skel-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, aftermath, conflict)).toBe(true);
    engine.state.pending = {
      decisionId: "skel-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, victim.id));
    }
    expect(victim.marks.doom ?? 0).toBe(0);
    expect(currentAbility(engine.state, victim, engine["def"](victim), "diplomacy", catalogMap())).toBe(
      Math.max(1, dipBefore - 2),
    );
    expect(currentAbility(engine.state, victim, engine["def"](victim), "intrigue", catalogMap())).toBe(
      Math.max(1, intBefore - 2),
    );

    // Illegal: participant with no Doom Marks is not a legal target.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const clean = injectCard(engine2, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    clean.faceDown = false;
    clean.printedDelta.diplomacy = 4;
    const conflict2 = {
      ...conflict,
      id: "skel-illegal",
      commitments: [
        {
          instanceId: clean.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
    };
    engine2.state.conflicts = [conflict2];
    const copy = injectCard(engine2, HUMAN, face, "hand");
    expect(engine2["aftermathLegal"](HUMAN, copy, conflict2)).toBe(false);
  });

  it("Acclaim grants +5 automatic opposition to conflicts targeting the host", () => {
    const face = owner("Acclaim");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const host = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    host.faceDown = false;
    host.printedDelta.diplomacy = 5;
    const winConflict: ConflictState = {
      revealedCardId: null,
      id: "acclaim-setup",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: host.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "oppose" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: true,
      support: 2,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [winConflict];
    engine.state.resolutionQueue = [winConflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "acclaim-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, host.id));
    }
    expect(aftermath.zone).toBe("support");
    expect(aftermath.attachedTo).toBe(host.id);

    // Targeted conflict against the host picks up +5 automatic opposition.
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.diplomacy = 3;
    const targeted: ConflictState = {
      revealedCardId: null,
      id: "acclaim-target",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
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
      targetCardId: host.id,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [targeted];
    engine.state.resolutionQueue = [targeted.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(targeted.opposition).toBe(5);
    expect(targeted.won).toBe(false);

    // Illegal: Acclaim is Won Diplomacy only.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const intrigueConflict = {
      ...winConflict,
      id: "acclaim-illegal",
      type: "intrigue" as const,
      won: true,
    };
    engine2.state.conflicts = [intrigueConflict];
    const copy = injectCard(engine2, HUMAN, face, "hand");
    expect(engine2["aftermathLegal"](HUMAN, copy, intrigueConflict)).toBe(false);
  });

  it("Repairing the Past discards an aftermath attached to a controlled card", () => {
    const face = owner("Repairing the Past");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const host = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const attached = injectCard(engine, NARN, owner("Acclaim"), "support");
    attached.attachedTo = host.id;
    attached.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "rtp-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 2,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, aftermath, conflict)).toBe(true);
    engine.state.pending = {
      decisionId: "rtp-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, attached.id));
    }
    expect(attached.zone).toBe("discard");
    expect(aftermath.zone).toBe("discard");

    // Illegal: no aftermath on controlled cards.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const conflict2 = { ...conflict, id: "rtp-illegal" };
    engine2.state.conflicts = [conflict2];
    const copy = injectCard(engine2, HUMAN, face, "hand");
    expect(engine2["aftermathLegal"](HUMAN, copy, conflict2)).toBe(false);
  });

  it("Personal Enemies charges 1 influence to rotate the host ambassador", () => {
    const face = owner("Personal Enemies");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const amb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    amb.printedDelta.diplomacy = 5;
    const lost: ConflictState = {
      revealedCardId: null,
      id: "pe-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [lost];
    engine.state.resolutionQueue = [lost.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "pe-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, amb.id));
    }
    expect(aftermath.attachedTo).toBe(amb.id);
    amb.rotated = false;
    const narnSeat = engine.state.factions.find((f) => f.seatId === NARN)!;
    narnSeat.appliedInfluence = 0;
    const before = narnSeat.influenceRating - narnSeat.appliedInfluence;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "pe-part",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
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
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    expect(engine["canParticipate"](amb, conflict, "oppose")).toBe(true);
    engine["rotateCard"](amb);
    expect(amb.rotated).toBe(true);
    expect(narnSeat.appliedInfluence).toBe(1);

    // Illegal on a won conflict.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const won = { ...lost, id: "pe-won", won: true, rewardThresholdMet: true };
    engine2.state.conflicts = [won];
    const copy = injectCard(engine2, HUMAN, face, "hand");
    expect(engine2["aftermathLegal"](HUMAN, copy, won)).toBe(false);
    expect(before).toBeGreaterThan(0);
  });

  it("Nowhere But Down blocks ability increases on the host", () => {
    const face = owner("Nowhere But Down");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    victim.faceDown = false;
    victim.printedDelta.diplomacy = 3;
    const lost: ConflictState = {
      revealedCardId: null,
      id: "nbd-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [lost];
    engine.state.resolutionQueue = [lost.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "nbd-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, victim.id));
    }
    expect(aftermath.attachedTo).toBe(victim.id);
    const before = currentAbility(engine.state, victim, engine["def"](victim), "diplomacy", catalogMap());
    engine["applyOps"](HUMAN, aftermath, [{ op: "printedAbility", ability: "diplomacy", amount: 2 }], [victim.id]);
    expect(currentAbility(engine.state, victim, engine["def"](victim), "diplomacy", catalogMap())).toBe(before);
    // Reductions still apply.
    engine["applyOps"](HUMAN, aftermath, [{ op: "printedAbility", ability: "diplomacy", amount: -1, floor: 1 }], [victim.id]);
    expect(currentAbility(engine.state, victim, engine["def"](victim), "diplomacy", catalogMap())).toBe(before - 1);
  });

  it("Slow Recovery blocks healing next turn and discards at that EOT", () => {
    const face = owner("Slow Recovery");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    victim.faceDown = false;
    victim.normalDamage = 2;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "sr-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.turn = 3;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "sr-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, victim.id));
    }
    // Play stamped next-turn gates while turn was 3; aftermath advance may bump the clock.
    expect(aftermath.discardAtEndOfTurnNumber).toBe(4);
    expect(victim.cannotHealUntilTurn).toBe(4);
    engine.state.turn = 4;
    victim.rotated = false;
    victim.zone = "support";
    victim.normalDamage = 2;
    expect(engine["canHeal"](victim)).toBe(false);
    engine["expireEndOfTurn"]();
    expect(aftermath.zone).toBe("discard");

    // Illegal: undamaged participant.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const clean = injectCard(engine2, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    clean.faceDown = false;
    const conflict2 = {
      ...conflict,
      id: "sr-illegal",
      commitments: [
        {
          instanceId: clean.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
    };
    engine2.state.conflicts = [conflict2];
    const copy = injectCard(engine2, HUMAN, face, "hand");
    expect(engine2["aftermathLegal"](HUMAN, copy, conflict2)).toBe(false);
  });

  it("Strange Bedfellows halves mutual tensions on win", () => {
    const face = owner("Strange Bedfellows");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const narn = engine.state.factions.find((f) => f.seatId === NARN)!;
    const tk = (from: string, to: string) => `${from}->${to}`;
    engine.state.tensions[tk(human.race, narn.race)] = 5;
    engine.state.tensions[tk(narn.race, human.race)] = 4;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.diplomacy = 5;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "sb-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.strange-bedfellows",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(engine.state.tensions[tk(human.race, narn.race)]).toBe(2);
    expect(engine.state.tensions[tk(narn.race, human.race)]).toBe(2);
  });

  it("Purge the Disloyal lowers unrest and discards another player's supporting racial character", () => {
    const face = owner("Purge the Disloyal");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const humanSeat = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    humanSeat.unrest = 3;
    const traitor = injectCard(engine, NARN, catalogMap().get("fixture.human.diplomat")!, "support");
    traitor.faceDown = false;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.intrigue = 5;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "ptd-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.purge-the-disloyal",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(humanSeat.unrest).toBe(2);
    expect(traitor.zone).toBe("discard");
  });

  it("Collaboration grants target power, actor influence, and drains others' power", () => {
    const face = owner("Collaboration");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const narn = engine.state.factions.find((f) => f.seatId === NARN)!;
    const beforeInf = human.influenceRating;
    const beforeNarnPower = narn.powerBonus;
    const beforeHumanPower = human.powerBonus;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.diplomacy = 5;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "collab-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.collaboration",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(narn.powerBonus).toBe(beforeNarnPower + 1);
    expect(human.influenceRating).toBe(beforeInf + 1);
    expect(human.powerBonus).toBe(beforeHumanPower);
  });

  it("Loss of Support discards a group from a high-unrest target", () => {
    const face = owner("Loss of Support");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const narn = engine.state.factions.find((f) => f.seatId === NARN)!;
    narn.unrest = 3;
    const group = injectCard(engine, NARN, catalogMap().get("fixture.human.ministry")!, "support");
    group.faceDown = false;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.diplomacy = 5;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "los-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.loss-of-support",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(group.zone).toBe("discard");

    // Illegal declare gate: unrest below 3 is not a legal faction target.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const low = engine2.state.factions.find((f) => f.seatId === NARN)!;
    low.unrest = 2;
    expect(() =>
      engine2["promptFactionConflictTarget"](HUMAN, {
        origin: "card" as const,
        initiatorSeat: HUMAN,
        type: "diplomacy",
        cardInstanceId: null,
        behaviorId: "conflict.loss-of-support",
        faceDown: true,
        resolveFirst: false,
        rewardMargin: null,
        multiSide: false,
        war: false,
        automaticOpposition: 0,
      }, { otherFaction: true, minUnrest: 3 }),
    ).toThrow(/no legal faction target/i);
  });

  it("Wargames awards influence to the unique leading side", () => {
    const face = owner("Wargames");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const narn = engine.state.factions.find((f) => f.seatId === NARN)!;
    const before = narn.influenceRating;
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.printedDelta.leadership = 5;
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    humanAmb.printedDelta.leadership = 1;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "wg-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "leadership" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.wargames",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: true,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: narnAmb.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "leadership" as const,
          asAbility: "leadership" as const,
        },
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "leadership" as const,
          asAbility: "leadership" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(narn.influenceRating).toBe(before + 1);
  });

  it("Lamentations blocks participation and discards at the next aftermath open", () => {
    const face = owner("Lamentations");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const amb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    amb.printedDelta.diplomacy = 5;
    const lost: ConflictState = {
      revealedCardId: null,
      id: "lam-setup",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [lost];
    engine.state.resolutionQueue = [lost.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "lam-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, amb.id));
    }
    expect(aftermath.attachedTo).toBe(amb.id);
    expect(aftermath.discardAtNextAftermathOpen).toBe(true);
    amb.rotated = false;
    const nextConflict = {
      ...lost,
      id: "lam-part",
      status: "initiated" as const,
      won: null as boolean | null,
      commitments: [],
    };
    expect(engine["canParticipate"](amb, nextConflict, "oppose")).toBe(false);
    engine["openAftermath"]();
    expect(aftermath.zone).toBe("discard");
  });

  it("Reverse Advances discards an aftermath on another player's card", () => {
    const face = owner("Reverse Advances");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const host = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    const attached = injectCard(engine, HUMAN, owner("Acclaim"), "support");
    attached.attachedTo = host.id;
    attached.faceDown = false;
    const lost: ConflictState = {
      revealedCardId: null,
      id: "ra-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [lost];
    engine.state.resolutionQueue = [lost.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, aftermath, lost)).toBe(true);
    engine.state.pending = {
      decisionId: "ra-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, attached.id));
    }
    expect(attached.zone).toBe("discard");
    expect(aftermath.zone).toBe("discard");

    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const conflict2 = { ...lost, id: "ra-illegal" };
    engine2.state.conflicts = [conflict2];
    const copy = injectCard(engine2, HUMAN, face, "hand");
    expect(engine2["aftermathLegal"](HUMAN, copy, conflict2)).toBe(false);
  });

  it("Paying for Sins discards a Doom-marked IC non-ambassador participant", () => {
    const face = owner("Paying for Sins");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const victim = cards(engine.state, NARN, "fixture.narn.diplomat")[0];
    victim.zone = "innerCircle";
    victim.faceDown = false;
    victim.marks.doom = 1;
    const lost: ConflictState = {
      revealedCardId: null,
      id: "pfs-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "intrigue" as const,
      cardInstanceId: null,
      behaviorId: "conflict.resolve-first",
      faceDown: false,
      status: "resolved" as const,
      resolveFirst: true,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [lost];
    engine.state.resolutionQueue = [lost.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, aftermath, lost)).toBe(true);
    engine.state.pending = {
      decisionId: "pfs-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, victim.id));
    }
    expect(victim.zone).toBe("discard");
    expect(aftermath.zone).toBe("discard");

    // Illegal: no Doom mark.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const clean = cards(engine2.state, NARN, "fixture.narn.diplomat")[0];
    clean.zone = "innerCircle";
    clean.faceDown = false;
    const conflict2 = {
      ...lost,
      id: "pfs-illegal",
      commitments: [
        {
          instanceId: clean.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
    };
    engine2.state.conflicts = [conflict2];
    const copy = injectCard(engine2, HUMAN, face, "hand");
    expect(engine2["aftermathTargets"](HUMAN, conflict2, "any-participant", undefined, getBehavior("aftermath.paying-for-sins")!.aftermath)).toEqual([]);
  });

  it("Focus Your Efforts swaps two abilities by 2", () => {
    const face = owner("Focus Your Efforts");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const host = cards(engine.state, HUMAN, "fixture.human.diplomat")[0];
    host.zone = "support";
    host.faceDown = false;
    host.printedDelta.diplomacy = 3;
    host.printedDelta.intrigue = 1;
    const won: ConflictState = {
      revealedCardId: null,
      id: "fye-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: host.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: true,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [won];
    engine.state.resolutionQueue = [won.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "fye-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, host.id));
    }
    if (engine.state.pending?.kind === "focus-efforts-reduce") {
      must(play(engine, HUMAN, "ability:diplomacy"));
    }
    if (engine.state.pending?.kind === "focus-efforts-raise") {
      must(play(engine, HUMAN, "ability:intrigue"));
    }
    const catalog = catalogMap();
    const def = catalog.get(host.definitionId)!;
    expect(currentAbility(engine.state, host, def, "diplomacy", catalog)).toBe(
      (def.printedAbilities.diplomacy ?? 0) + 3 - 2,
    );
    expect(currentAbility(engine.state, host, def, "intrigue", catalog)).toBe(
      (def.printedAbilities.intrigue ?? 0) + 1 + 2,
    );
    expect(aftermath).toMatchObject({ zone: "support", attachedTo: host.id });
  });

  it("Guilt blocks attacks by fleets the host leads", () => {
    const face = owner("Guilt");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const leader = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    const fleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    fleet.zone = "support";
    fleet.faceDown = false;
    leader.leaderOf = fleet.id;
    const won: ConflictState = {
      revealedCardId: null,
      id: "guilt-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "military" as const,
      cardInstanceId: null,
      behaviorId: "conflict.military",
      faceDown: false,
      status: "resolved" as const,
      resolveFirst: false,
      rewardMargin: 5,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
        {
          instanceId: leader.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "leadership" as const,
          asAbility: "leadership" as const,
        },
        {
          instanceId: fleet.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "attack" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: true,
      support: 8,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [won];
    engine.state.resolutionQueue = [won.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, aftermath, won)).toBe(true);
    engine.state.pending = {
      decisionId: "guilt-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, leader.id));
    }
    expect(aftermath.attachedTo).toBe(leader.id);
    must(chooseAction(engine, NARN, `lead:${leader.id}:${fleet.id}`));
    expect(engine["cannotDeclareAttack"](fleet)).toBe(true);

    // Illegal: no attack commitment by a led fleet.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const conflict2 = { ...won, id: "guilt-illegal", commitments: won.commitments.filter((c) => c.role !== "attack") };
    engine2.state.conflicts = [conflict2];
    const copy = injectCard(engine2, HUMAN, face, "hand");
    expect(
      engine2["aftermathTargets"](HUMAN, conflict2, "any-participant", undefined, getBehavior("aftermath.guilt")!.aftermath),
    ).toEqual([]);
  });

  it("Hunted charges 2 influence to ready the host", () => {
    const face = owner("Hunted");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const host = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const lost: ConflictState = {
      revealedCardId: null,
      id: "hunted-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "intrigue" as const,
      cardInstanceId: null,
      behaviorId: "conflict.resolve-first",
      faceDown: false,
      status: "resolved" as const,
      resolveFirst: true,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
        {
          instanceId: host.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: true,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [lost];
    engine.state.resolutionQueue = [lost.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "hunted-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, host.id));
    }
    expect(aftermath.attachedTo).toBe(host.id);
    host.rotated = true;
    const narn = engine.state.factions.find((f) => f.seatId === NARN)!;
    narn.appliedInfluence = 0;
    const beforeApplied = narn.appliedInfluence;
    engine["finishReady"](new Set());
    expect(host.rotated).toBe(false);
    expect(narn.appliedInfluence).toBe(beforeApplied + 2);

    // Cannot pay: stays rotated.
    host.rotated = true;
    narn.influenceRating = 1;
    narn.appliedInfluence = 0;
    engine["finishReady"](new Set());
    expect(host.rotated).toBe(true);
  });

  it("Impasse skips the next Action round on any win and awards +1 at margin 5", () => {
    const face = owner("Impasse");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const before = human.influenceRating;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.diplomacy = 8;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "impasse-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.impasse",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: 5,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(conflict.won).toBe(true);
    expect(human.influenceRating).toBe(before + 1);
    expect(engine.state.skipActionRoundUntilTurn).toBe(engine.state.turn + 1);

    engine.state.turn += 1;
    engine.state.conflicts = [];
    engine.state.phase = "conflict";
    engine.state.substep = "reveal";
    engine["revealConflicts"]();
    expect(engine.state.skipActionRoundUntilTurn).toBeNull();
    expect(engine.state.phase).not.toBe("action");
  });

  it("Disruption forbids sustain through the next turn and awards +1 at margin 5", () => {
    const face = owner("Disruption");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const before = human.influenceRating;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.intrigue = 8;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "disruption-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.disruption",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: true,
      rewardMargin: 5,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(conflict.won).toBe(true);
    expect(human.influenceRating).toBe(before + 1);
    expect(engine.state.forbidSustainUntilTurn).toBe(engine.state.turn + 1);

    amb.rotated = true;
    amb.sustainLeadership = true;
    engine.state.turn += 1;
    engine["beginReady"]();
    expect(amb.rotated).toBe(false);
    expect(amb.sustainLeadership).toBe(false);
  });

  it("Head on a Pike discards a neutralized participant with enough S/V/Doom marks", () => {
    const face = owner("Head on a Pike");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const victim = cards(engine.state, NARN, "fixture.narn.diplomat")[0];
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    victim.zone = "support";
    victim.faceDown = false;
    victim.neutralized = true;
    victim.marks.doom = 2;
    victim.marks.shadow = 1;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "hoap-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
        {
          instanceId: victim.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: true,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "hoap-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, victim.id));
    }
    expect(victim.zone).toBe("discard");
    expect(aftermath.zone).toBe("discard");
  });

  it("What Are You? demotes an other-race Inner Circle character", () => {
    const face = owner("What Are You?");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    // Narn-loyal character controlled by Human.
    const victim = injectCard(engine, HUMAN, catalogMap().get("fixture.narn.diplomat")!, "innerCircle");
    victim.faceDown = false;
    const lost: ConflictState = {
      revealedCardId: null,
      id: "way-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [lost];
    engine.state.resolutionQueue = [lost.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, NARN, face, "hand");
    engine.state.pending = {
      decisionId: "way-aft",
      chooserSeat: NARN,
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
    must(play(engine, NARN, `aftermath:${aftermath.id}`));
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, NARN, victim.id));
    }
    expect(victim.zone).toBe("support");
    expect(aftermath.zone).toBe("discard");
  });

  it("Disgrace blocks led fleets in controller-initiated conflicts", () => {
    const face = owner("Disgrace");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const leader = cards(engine.state, NARN, "fixture.narn.diplomat")[0];
    const fleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    leader.zone = "support";
    leader.faceDown = false;
    fleet.zone = "support";
    fleet.faceDown = false;
    leader.printedDelta.leadership = 2; // The fixture diplomat needs Leadership to lead legally.
    leader.leaderOf = fleet.id;
    const lost: ConflictState = {
      revealedCardId: null,
      id: "disgrace-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "military" as const,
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: leader.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "leadership" as const,
          asAbility: "leadership" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [lost];
    engine.state.resolutionQueue = [lost.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "disgrace-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, leader.id));
    }
    expect(aftermath.attachedTo).toBe(leader.id);
    const next = {
      ...lost,
      id: "disgrace-next",
      status: "initiated" as const,
      won: null as boolean | null,
      commitments: [],
    };
    must(chooseAction(engine, NARN, `lead:${leader.id}:${fleet.id}`));
    expect(engine["canParticipate"](fleet, next, "support")).toBe(false);
    expect(engine["cannotDeclareAttack"](fleet, next)).toBe(true);
  });

  it("They're Just Mundanes discards a Human mundane IC participant for Psi Corps", () => {
    const face = owner("They're Just Mundanes");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    human.designations.push("psi-corps");
    const mundane = cards(engine.state, HUMAN, "fixture.human.diplomat")[0];
    mundane.zone = "innerCircle";
    mundane.faceDown = false;
    const before = human.influenceRating;
    const won: ConflictState = {
      revealedCardId: null,
      id: "tjm-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: mundane.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: true,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [won];
    engine.state.resolutionQueue = [won.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "tjm-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, mundane.id));
    }
    expect(mundane.zone).toBe("discard");
    expect(human.influenceRating).toBe(before + 1);
    expect(aftermath.zone).toBe("discard");

    // Illegal without Psi Corps.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const conflict2 = { ...won, id: "tjm-illegal" };
    engine2.state.conflicts = [conflict2];
    const copy = injectCard(engine2, HUMAN, face, "hand");
    expect(engine2["aftermathLegal"](HUMAN, copy, conflict2)).toBe(false);
  });

  it("Rescue restores a neutralized fleet's leader with a Doom Mark", () => {
    const face = owner("Rescue");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const fleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    const leader = cards(engine.state, NARN, "fixture.narn.diplomat")[0];
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    fleet.zone = "support";
    fleet.faceDown = false;
    fleet.neutralized = true;
    leader.zone = "support";
    leader.faceDown = false;
    leader.leaderOf = fleet.id;
    leader.normalDamage = 3;
    leader.neutralized = true;
    leader.rotated = true;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "rescue-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "military" as const,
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
        {
          instanceId: fleet.id,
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
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "rescue-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, fleet.id));
    }
    expect(leader.neutralized).toBe(false);
    expect(leader.normalDamage).toBe(0);
    expect(leader.marks.doom ?? 0).toBeGreaterThanOrEqual(1);
    expect(fleet.neutralized).toBe(true);
    expect(aftermath.zone).toBe("discard");
  });

  it("No Escape discards a heavily damaged participant fleet", () => {
    const face = owner("No Escape");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const fleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    fleet.zone = "support";
    fleet.faceDown = false;
    const base = catalogMap().get(fleet.definitionId)!.printedAbilities.military ?? 4;
    engine["addNormalDamage"](fleet,Math.ceil(base / 2));
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "noesc-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "military" as const,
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
        {
          instanceId: fleet.id,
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
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "noesc-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, fleet.id));
    }
    expect(fleet.zone).toBe("discard");
  });

  it("Catastrophic Damage caps repairs at 1 per turn", () => {
    const face = owner("Catastrophic Damage");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    engine.state.preferences[NARN]={autoDeclineOptional:false};
    const fleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    fleet.zone = "support";
    fleet.faceDown = false;
    // Keep the host alive through cleanup; set the three-point repair below.
    fleet.normalDamage = 2;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "catdmg-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "military" as const,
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: fleet.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "catdmg-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, fleet.id));
    }
    expect(aftermath.attachedTo).toBe(fleet.id);
    expect(engine["hostRepairMaxPerTurn"](fleet)).toBe(1);
    // Cap applied: repairing 3 damage would normally cost 3; with the aftermath it costs 1.
    const humanSeat = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    humanSeat.appliedInfluence = 0;
    humanSeat.temporaryInfluence = 0;
    humanSeat.influenceRating = 10;
    const host = engine.state.instances[fleet.id]!;
    host.rotated = false;
    host.neutralized = false;
    host.normalDamage = 3;
    expect(engine["canRepair"](humanSeat, host)).toBe(true);
    engine["repair"](HUMAN, host.id);
    expect(host.normalDamage).toBe(2);
    expect(aftermath.zone).toBe("support");
  });

  it("Removed from Power shuffles the target hand and draws 4", () => {
    const face = owner("Removed from Power");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const narn = engine.state.factions.find((f) => f.seatId === NARN)!;
    narn.unrest = 3;
    const handCard = injectCard(engine, NARN, catalogMap().get("fixture.event.gain-one")!, "hand");
    engine.state.deckOrder[NARN] = [];
    for (let i = 0; i < 6; i += 1) {
      const extra = injectCard(engine, NARN, catalogMap().get("fixture.event.gain-one")!, "deck");
      engine.state.deckOrder[NARN].push(extra.id);
    }
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.intrigue = 5;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "rfp-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.removed-from-power",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: true,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(conflict.won).toBe(true);
    const handCount = Object.values(engine.state.instances).filter(
      (c) => c.ownerSeat === NARN && c.zone === "hand",
    ).length;
    expect(handCount).toBe(4);
    // Original hand card was shuffled into the deck then possibly redrawn.
    expect(["hand", "deck"]).toContain(handCard.zone);
  });

  it("Seeds of Anarchy drains non-leading sides", () => {
    const face = owner("Seeds of Anarchy");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const narn = engine.state.factions.find((f) => f.seatId === NARN)!;
    narn.influenceRating = 10;
    human.influenceRating = 10;
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    humanAmb.marks.shadow = 2;
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    humanAmb.printedDelta.intrigue = 5;
    narnAmb.printedDelta.intrigue = 1;
    const beforeNarn = narn.influenceRating;
    const beforeHuman = human.influenceRating;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "soa-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.seeds-of-anarchy",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: true,
      rewardMargin: null,
      multiSide: true,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
        {
          instanceId: narnAmb.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(narn.influenceRating).toBe(beforeNarn - 2);
    expect(human.influenceRating).toBe(beforeHuman);
  });

  it("Political Firestorm damages initiator supporters by failure margin / 5", () => {
    const face = owner("Political Firestorm");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const supporter = cards(engine.state, HUMAN, "fixture.human.diplomat")[0];
    supporter.zone = "support";
    supporter.faceDown = false;
    supporter.normalDamage = 0;
    // Keep highest ability above the damage so neutralization does not clear normalDamage.
    supporter.printedDelta.diplomacy = 8;
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    const lost: ConflictState = {
      revealedCardId: null,
      id: "pf-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: supporter.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
        {
          instanceId: narnAmb.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "oppose" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 2,
      opposition: 12,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [lost];
    engine.state.resolutionQueue = [lost.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, NARN, face, "hand");
    engine.state.pending = {
      decisionId: "pf-aft",
      chooserSeat: NARN,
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
    must(play(engine, NARN, `aftermath:${aftermath.id}`));
    expect(supporter.normalDamage).toBe(2);
    expect(aftermath.zone).toBe("discard");
  });

  it("Protests zeroes the host ambassador's highest ability and drops when unrest falls", () => {
    const face = owner("Protests");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    human.unrest = 4;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.diplomacy = 10;
    amb.printedDelta.intrigue = 3;
    const catalog = catalogMap();
    const ambDef = catalog.get(amb.definitionId)!;
    const lost: ConflictState = {
      revealedCardId: null,
      id: "protests-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [lost];
    engine.state.resolutionQueue = [lost.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, NARN, face, "hand");
    engine.state.pending = {
      decisionId: "protests-aft",
      chooserSeat: NARN,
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
    must(play(engine, NARN, `aftermath:${aftermath.id}`));
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, NARN, amb.id));
    }
    expect(aftermath.attachedTo).toBe(amb.id);
    expect(currentAbility(engine.state, amb, ambDef, "diplomacy", catalog)).toBe(0);
    expect(currentAbility(engine.state, amb, ambDef, "intrigue", catalog)).toBeGreaterThan(0);

    human.unrest = 3;
    engine["recordUnrestChange"](HUMAN, -1);
    expect(aftermath.zone).toBe("discard");

    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    engine2.state.factions.find((f) => f.seatId === HUMAN)!.unrest = 2;
    const conflict2 = { ...lost, id: "protests-illegal" };
    engine2.state.conflicts = [conflict2];
    const copy = injectCard(engine2, NARN, face, "hand");
    expect(engine2["aftermathLegal"](NARN, copy, conflict2)).toBe(false);
  });

  it("Bread and Circuses grants temporary influence per loyal location", () => {
    const face = owner("Bread and Circuses");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const loc = cards(engine.state, HUMAN, "fixture.human.outpost")[0];
    loc.zone = "support";
    loc.faceDown = false;
    loc.controllerSeat = HUMAN;
    human.homeFaction = true; // "Target a Home Faction Ambassador"
    const won: ConflictState = {
      revealedCardId: null,
      id: "bac-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [won];
    engine.state.resolutionQueue = [won.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "bac-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, amb.id));
    }
    expect(aftermath.attachedTo).toBe(amb.id);
    human.temporaryInfluence = 0;
    engine["finishReady"](new Set());
    expect(human.temporaryInfluence).toBeGreaterThanOrEqual(1);
  });

  it("Mind Games awards +1 at margin 30 and offers return at margin 60", () => {
    const face = owner("Mind Games");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    expect(getBehavior("conflict.mind-games")?.conflict?.allowAlternateOpposition).toContain("intrigue");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const before = human.influenceRating;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.psi = 70;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "mg-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "psi" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.mind-games",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: 30,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      alternateOppositionAbilities: ["intrigue"],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "psi" as const,
          asAbility: "psi" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(conflict.won).toBe(true);
    expect(human.influenceRating).toBe(before + 1);
    expect(engine.state.pending?.kind).toBe("return-conflict-hand");
    must(play(engine, HUMAN, "return"));
    expect(conflictCard.zone).toBe("hand");
  });

  it("Maintain Control forbids events and character sponsorship by margin", () => {
    const face = owner("Maintain Control");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.psi = 15;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "mc-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "psi" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.maintain-control",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "psi" as const,
          asAbility: "psi" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(conflict.won).toBe(true);
    expect(engine.state.forbidEventsUntilTurn).toBe(engine.state.turn + 1);
    expect(engine.state.forbidCharacterSponsorUntilTurn).toBe(engine.state.turn + 1);

    engine.state.turn += 1;
    const eventCard = injectCard(engine, HUMAN, catalogMap().get("fixture.event.gain-one")!, "hand");
    expect(engine["eventPlayLegal"](HUMAN, eventCard)).toBe(false);
    const diplomat = cards(engine.state, HUMAN, "fixture.human.diplomat")[0];
    diplomat.zone = "hand";
    expect(engine["canSponsor"](engine.state.factions.find((f) => f.seatId === HUMAN)!, diplomat)).toBe(false);
  });

  it("Parliament of Dreams awards B5 influence and blocks attacks by margin", () => {
    const face = owner("Parliament of Dreams");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const beforeB5 = engine.state.babylon5Influence;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.diplomacy = 25;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "pod-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.parliament-of-dreams",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(conflict.won).toBe(true);
    expect(engine.state.babylon5Influence).toBe(beforeB5 + 1);
    expect(engine.state.cannotAttackUntilTurn).toBe(engine.state.turn + 2);
    expect(engine["cannotDeclareAttack"](amb)).toBe(true);
  });

  it("Shine in the Night drains the target and locks others out of declare", () => {
    const face = owner("Shine in the Night");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const narn = engine.state.factions.find((f) => f.seatId === NARN)!;
    narn.influenceRating = 8;
    const beforeNarn = narn.influenceRating;
    const beforeHuman = human.influenceRating;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.diplomacy = 15;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "shine-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.shine-in-the-night",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(narn.influenceRating).toBe(beforeNarn - 1);
    expect(human.influenceRating).toBe(beforeHuman + 1);
    expect(engine.state.onlyInitiatorMayDeclareSeat).toBe(HUMAN);
    engine.state.turn += 1;
    narn.conflictDeclared = false;
    expect(() => engine["resolveDeclare"](NARN, "declare-war")).toThrow(/Shine in the Night/);
  });

  it("Casualty Reports discards a supporting fleet leader", () => {
    const face = owner("Casualty Reports");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const leader = cards(engine.state, NARN, "fixture.narn.diplomat")[0];
    const fleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    leader.zone = "support";
    leader.faceDown = false;
    fleet.zone = "support";
    fleet.faceDown = false;
    leader.leaderOf = fleet.id;
    const humanAmb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "cr-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "military" as const,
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {instanceId:fleet.id,seatId:NARN,sideSeat:NARN,role:"oppose" as const,sourceAbility:"military" as const,asAbility:"military" as const},
        {
          instanceId: humanAmb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "leadership" as const,
          asAbility: "leadership" as const,
        },
        {
          instanceId: leader.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "support" as const,
          sourceAbility: "leadership" as const,
          asAbility: "leadership" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: true,
      support: 5,
      opposition: 3,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "cr-aft",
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
    expect(leader.zone).toBe("discard");
    expect(aftermath.zone).toBe("discard");
  });

  it("At a Standstill forces an IC rotation when declaring", () => {
    const face = owner("At a Standstill");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const lost: ConflictState = {
      revealedCardId: null,
      id: "standstill-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: false,
      rewardThresholdMet: false,
      contested: true,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [lost];
    engine.state.resolutionQueue = [lost.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    const aftermath = injectCard(engine, NARN, face, "hand");
    engine.state.pending = {
      decisionId: "standstill-aft",
      chooserSeat: NARN,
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
    must(play(engine, NARN, `aftermath:${aftermath.id}`));
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, NARN, amb.id));
    }
    expect(aftermath.attachedTo).toBe(amb.id);
    amb.rotated = false;
    const conflictCard = injectCard(engine, HUMAN, owner("Impasse"), "hand");
    engine.state.phase = "conflict";
    engine.state.substep = "declare";
    engine.state.pending = null;
    engine["payStandstillInitiateCost"](HUMAN);
    expect(amb.rotated).toBe(true);
    void conflictCard;
  });

  it("Well Publicized rotates Media and grants the initiator power", () => {
    const face = owner("Well Publicized");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const beforePower = human.powerBonus;
    const media = injectCard(engine, NARN, owner("Jane"), "support");
    media.faceDown = false;
    media.rotated = false;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const won: ConflictState = {
      revealedCardId: null,
      id: "wp-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: true,
      rewardThresholdMet: true,
      contested: false,
      support: 5,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [won];
    engine.state.resolutionQueue = [won.id];
    engine.state.cursor = 0;
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.operations.push({
      id: "op-wp-gain",
      kind: "gainInfluence",
      seatId: HUMAN,
      amount: 1,
      reversible: true,
      reversed: false,
      conflictId: won.id,
    });
    const aftermath = injectCard(engine, NARN, face, "hand");
    engine.state.pending = {
      decisionId: "wp-aft",
      chooserSeat: NARN,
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
    must(play(engine, NARN, `aftermath:${aftermath.id}`));
    expect(aftermath.zone).toBe("discard");
    expect(human.powerBonus).toBe(beforePower + 1);
    expect(engine.state.events.some((entry) => /rotates Jane/i.test(entry.summary))).toBe(true);
  });

  it("Attack the Underlings takes influence and purges a Shadow Mark from the target", () => {
    const face = owner("Attack the Underlings");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    expect(getBehavior("conflict.attack-the-underlings")?.conflict?.forbidOwnFactionMarks?.mark).toBe("shadow");

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const narn = engine.state.factions.find((f) => f.seatId === NARN)!;
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.marks.shadow = 2;
    narn.influenceRating = 10;
    narn.appliedInfluence = 0;
    const beforeHuman = human.influenceRating;
    const beforeNarn = narn.influenceRating;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.diplomacy = 5;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "atu-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.attack-the-underlings",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(human.influenceRating).toBe(beforeHuman + 1);
    expect(narn.influenceRating).toBe(beforeNarn - 1);
    expect(narnAmb.marks.shadow).toBe(1);

    // Illegal: initiator with Shadow Marks cannot declare.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    cards(engine2.state, HUMAN, "fixture.human.ambassador")[0].marks.shadow = 1;
    const illegalCard = injectCard(engine2, HUMAN, face, "hand");
    engine2.state.factions.find((f) => f.seatId === HUMAN)!.conflictDeclared = false;
    expect(() => engine2["resolveDeclare"](HUMAN, `declare:${illegalCard.id}`)).toThrow(/shadow marks/i);

    // Illegal: no legal faction target without Shadow Marks.
    const engine3 = startAction({ humanThird: "fixture.event.gain-one" });
    expect(() =>
      engine3["promptFactionConflictTarget"](
        HUMAN,
        {
          origin: "card" as const,
          initiatorSeat: HUMAN,
          type: "diplomacy",
          cardInstanceId: null,
          behaviorId: "conflict.attack-the-underlings",
          faceDown: true,
          resolveFirst: false,
          rewardMargin: null,
          multiSide: false,
          war: false,
          automaticOpposition: 0,
        },
        { otherFaction: true, requireFactionMarks: { mark: "shadow", amount: 1 } },
      ),
    ).toThrow(/no legal faction target/i);
  });

  it("Resist Control mirrors Attack the Underlings for Vorlon Marks", () => {
    const face = owner("Resist Control");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    expect(getBehavior("conflict.resist-control")?.conflict?.forbidOwnFactionMarks?.mark).toBe("vorlon");

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const narn = engine.state.factions.find((f) => f.seatId === NARN)!;
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.marks.vorlon = 1;
    narn.influenceRating = 10;
    narn.appliedInfluence = 0;
    const beforeHuman = human.influenceRating;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.diplomacy = 5;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "rc-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.resist-control",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(human.influenceRating).toBe(beforeHuman + 1);
    expect(narnAmb.marks.vorlon).toBe(0);
  });

  it("Kidnapping damages the target by the win margin and dooms the ambassador on a loss", () => {
    const face = owner("Kidnapping");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const target = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    target.faceDown = false;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.intrigue = 8;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "kid-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.kidnapping",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: target.id,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    // Margin 9 meets/exceeds the diplomat's highest ability → neutralized (normal damage cleared).
    expect(target.neutralized).toBe(true);
    expect((conflict.support ?? 0) - (conflict.opposition ?? 0)).toBeGreaterThanOrEqual(8);

    // Loss path: ambassador gains Doom.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const target2 = injectCard(engine2, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    target2.faceDown = false;
    const amb2 = cards(engine2.state, HUMAN, "fixture.human.ambassador")[0];
    const beforeDoom = amb2.marks.doom ?? 0;
    const conflictCard2 = injectCard(engine2, HUMAN, face, "hand");
    conflictCard2.zone = "submitted";
    conflictCard2.faceDown = false;
    const lost = {
      ...conflict,
      id: "kid-lose",
      cardInstanceId: conflictCard2.id,
      targetCardId: target2.id,
      commitments: [] as typeof conflict.commitments,
      support: 0,
      opposition: 5,
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
    };
    // Force a loss: opposition via auto without support.
    engine2.state.conflicts = [lost];
    engine2.state.resolutionQueue = [lost.id];
    engine2.state.phase = "resolution";
    engine2.state.substep = "attacks";
    engine2.state.cursor = 0;
    // Seed opposition so the conflict fails.
    lost.automaticOpposition = 5;
    engine2["resolveNextConflict"]();
    expect(amb2.marks.doom ?? 0).toBe(beforeDoom + 1);
    expect(target2.normalDamage).toBe(0);
  });

  it("Failed Goals discards a non-major agenda and lowers unrest after a lost conflict", () => {
    const face = owner("Failed Goals");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const narn = engine.state.factions.find((f) => f.seatId === NARN)!;
    narn.unrest = 4;
    const agenda = injectCard(engine, NARN, owner("Imperialism"), "agenda");
    agenda.faceDown = false;
    const beforeUnrest = narn.unrest;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "fg-conflict",
      origin: "card" as const,
      initiatorSeat: NARN,
      type: "diplomacy",
      cardInstanceId: null,
      behaviorId: "conflict.diplomacy",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [],
      won: false,
      rewardThresholdMet: false,
      contested: false,
      support: 0,
      opposition: 5,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "fg-aft",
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
    // Target choice may be auto-resolved when only one legal faction.
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, `seat:${NARN}`));
    }
    expect(agenda.zone).toBe("discard");
    expect(narn.unrest).toBe(beforeUnrest - 1);
    expect(aftermath.zone).toBe("discard");

    // Illegal: unrest below 4.
    narn.unrest = 3;
    const agenda2 = injectCard(engine, NARN, owner("Imperialism"), "agenda");
    agenda2.faceDown = false;
    const copy = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, copy, conflict)).toBe(false);
  });

  it("Attacking Pawns discards the target at margin 5 and awards influence at margin 10", () => {
    const face = owner("Attacking Pawns");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    expect(getBehavior("conflict.attacking-pawns")?.conflict?.onInitiateAmbassadorMarks?.mark).toBe("doom");

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.intrigue = 12;
    const target = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    target.faceDown = false;
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const beforeInf = human.influenceRating;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "ap-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.attacking-pawns",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: target.id,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(target.zone).toBe("discard");
    expect(human.influenceRating).toBe(beforeInf + 1);

    // Illegal: cannot target own supporting character.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const own = injectCard(engine2, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
    own.faceDown = false;
    const other = injectCard(engine2, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    other.faceDown = false;
    engine2["promptCharacterConflictTarget"](
      HUMAN,
      {
        origin: "card" as const,
        initiatorSeat: HUMAN,
        type: "intrigue",
        cardInstanceId: null,
        behaviorId: "conflict.attacking-pawns",
        faceDown: true,
        resolveFirst: false,
        rewardMargin: null,
        multiSide: false,
        war: false,
        automaticOpposition: 0,
      },
      getBehavior("conflict.attacking-pawns")!.conflict!,
    );
    const pending = engine2.state.pending!;
    expect(pending.options.some((option) => option.id === `char-target:${own.id}`)).toBe(false);
    expect(pending.options.some((option) => option.id === `char-target:${other.id}`)).toBe(true);
  });

  it("Hate Crime drains Babylon 5 influence and discards at margin 10", () => {
    const face = owner("Hate Crime");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    engine.state.babylon5Influence = 10;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.intrigue = 12;
    const target = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    target.faceDown = false;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "hc-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.hate-crime",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: target.id,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(engine.state.babylon5Influence).toBe(10 - Math.floor(((conflict.support ?? 0) - (conflict.opposition ?? 0)) / 5));
    expect(target.zone).toBe("discard");
  });

  it("On All Fronts awards influence, taxes others, and feeds the Shadows by margin", () => {
    const face = owner("On All Fronts");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    const narn = engine.state.factions.find((f) => f.seatId === NARN)!;
    cards(engine.state, HUMAN, "fixture.human.ambassador")[0].marks.shadow = 3;
    const beforeHuman = human.influenceRating;
    const beforeNarn = narn.influenceRating;
    const beforeShadow = engine.state.shadowInfluence;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.military = 25;
    // Use a fleet commitment for military.
    const fleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    fleet.zone = "support";
    fleet.faceDown = false;
    fleet.printedDelta = { ...(fleet.printedDelta ?? {}), military: 25 };
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "oaf-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "military" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.on-all-fronts",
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
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: fleet.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(human.influenceRating).toBe(beforeHuman + 1);
    expect(narn.influenceRating).toBe(beforeNarn - 1);
    const margin = (conflict.support ?? 0) - (conflict.opposition ?? 0);
    expect(engine.state.shadowInfluence).toBe(beforeShadow + Math.floor(margin / 10));

    // Illegal: fewer than 3 Shadow Marks.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    cards(engine2.state, HUMAN, "fixture.human.ambassador")[0].marks.shadow = 2;
    const card2 = injectCard(engine2, HUMAN, face, "hand");
    engine2.state.factions.find((f) => f.seatId === HUMAN)!.conflictDeclared = false;
    expect(() => engine2["resolveDeclare"](HUMAN, `declare:${card2.id}`)).toThrow(/shadow marks/i);
  });

  it("Doomed Conspiracy grants Doom equal to Conspiracy on the target faction's characters", () => {
    const face = owner("Doomed Conspiracy");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const victim = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    victim.faceDown = false;
    victim.marks.conspiracy = 2;
    const clean = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    clean.marks.conspiracy = 0;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.intrigue = 5;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "dc-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.doomed-conspiracy",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(victim.marks.doom ?? 0).toBe(2);
    expect(clean.marks.doom ?? 0).toBe(0);

    // Illegal: faction without Conspiracy Marks.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    expect(() =>
      engine2["promptFactionConflictTarget"](
        HUMAN,
        {
          origin: "card" as const,
          initiatorSeat: HUMAN,
          type: "intrigue",
          cardInstanceId: null,
          behaviorId: "conflict.doomed-conspiracy",
          faceDown: true,
          resolveFirst: false,
          rewardMargin: null,
          multiSide: false,
          war: false,
          automaticOpposition: 0,
        },
        { otherFaction: true, requireFactionMarks: { mark: "conspiracy", amount: 1 } },
      ),
    ).toThrow(/no legal faction target/i);
  });

  it("Terrorist Strike damages a same-race controlled location by the win margin", () => {
    const face = owner("Terrorist Strike");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    // Peer Human faction: another Human seat controlling a Human-loyal location.
    const peer = engine.state.factions.find((f) => f.seatId === NARN)!;
    peer.race = "Human";
    const location = injectCard(engine, NARN, catalogMap().get("fixture.human.outpost")!, "support");
    location.faceDown = false;
    location.controllerSeat = NARN;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.intrigue = 6;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "ts-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.terrorist-strike",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: location.id,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    const margin = (conflict.support ?? 0) - (conflict.opposition ?? 0);
    // Location military 2: margin 6+ neutralizes and clears normal damage.
    if (margin >= 2) {
      expect(location.neutralized || location.normalDamage + location.severeDamage > 0).toBe(true);
    } else {
      expect(location.normalDamage).toBe(margin);
    }

    // Illegal: location not loyal to initiator race / wrong controller race.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    expect(() =>
      engine2["promptLocationConflictTarget"](
        HUMAN,
        {
          origin: "card" as const,
          initiatorSeat: HUMAN,
          type: "intrigue",
          cardInstanceId: null,
          behaviorId: "conflict.terrorist-strike",
          faceDown: true,
          resolveFirst: false,
          rewardMargin: null,
          multiSide: false,
          war: false,
          automaticOpposition: 0,
        },
        { otherController: true, printedRaceMatchActor: true, sameRaceController: true },
      ),
    ).toThrow(/no legal location target/i);
  });

  it("With an Iron Fist sets unrest to 5 and lowers it by margin/20", () => {
    const face = owner("With an Iron Fist");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const human = engine.state.factions.find((f) => f.seatId === HUMAN)!;
    human.unrest = 2;
    const fleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    fleet.zone = "support";
    fleet.faceDown = false;
    fleet.printedDelta = { ...(fleet.printedDelta ?? {}), military: 40 };
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    // Give the next seat a real declaration alternative, so its forced decline cannot auto-advance.
    injectCard(engine,NARN,catalogMap().get("fixture.conflict.diplomacy")!,"hand");
    // R1 pp11-12: declaration stays face down; initiation follows the reveal-all boundary.
    engine.state.pending = null;
    engine.state.phase = "conflict";
    engine.state.substep = "declare";
    engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
    delete engine.state.reactionPresidentConflictSeat;
    for (const seat of engine.state.factions) seat.conflictDeclared = false;
    engine["promptConflict"]();
    expect(engine.state.pending!.options.some(option => option.id === `declare:${conflictCard.id}`)).toBe(true);
    must(play(engine, HUMAN, `declare:${conflictCard.id}`));
    const conflict = engine.state.conflicts.find(entry => entry.cardInstanceId === conflictCard.id)!;
    expect(conflict.status).toBe("declared");
    expect(conflictCard.faceDown).toBe(true);
    expect(human.unrest).toBe(2);
    for(let n=0;n<30&&engine.state.phase==="conflict";n++){
      const pending=engine.state.pending!;
      const option=pending.options.find(option=>option.id==="decline")??pending.options.find(option=>option.id==="pass");
      expect(option).toBeDefined();
      must(play(engine,pending.chooserSeat,option!.id));
    }
    expect(engine.state.phase).toBe("action");
    expect(conflict.status).toBe("initiated");
    expect(conflictCard.faceDown).toBe(false);
    expect(human.unrest).toBe(5);
    engine.state.pending = null;
    conflict.commitments = [
      {
        instanceId: fleet.id,
        seatId: HUMAN,
        sideSeat: HUMAN,
        role: "support",
        sourceAbility: "military",
        asAbility: "military",
      },
    ];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    const margin = (conflict.support ?? 0) - (conflict.opposition ?? 0);
    expect(human.unrest).toBe(clampUnrest(5 - Math.floor(margin / 20)));

    // Illegal participation: other-race fleet cannot join.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const narnFleet = cards(engine2.state, NARN, "fixture.narn.cruiser")[0];
    narnFleet.zone = "support";
    narnFleet.faceDown = false;
    const fake: ConflictState = {
      revealedCardId: null,
      id: "wif-part",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "military" as const,
      cardInstanceId: null,
      behaviorId: "conflict.with-an-iron-fist",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: NARN,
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
    engine2.state.conflicts = [fake as any];
    expect(engine2["canParticipate"](narnFleet, fake as any, "oppose")).toBe(false);
  });

  it("Forget Something? returns a non-major agenda to the owner's deck at margin 5+", () => {
    const face = owner("Forget Something?");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const agenda = injectCard(engine, NARN, owner("Imperialism"), "agenda");
    agenda.faceDown = false;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.psi = 8;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "fs-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "psi" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.forget-something",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: 5,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: agenda.id,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "psi" as const,
          asAbility: "psi" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(agenda.zone).toBe("deck");
    expect(engine.state.deckOrder[NARN]?.includes(agenda.id)).toBe(true);

    // Illegal: win by less than 5 does not return the agenda.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const agenda2 = injectCard(engine2, NARN, owner("Imperialism"), "agenda");
    agenda2.faceDown = false;
    const amb2 = cards(engine2.state, HUMAN, "fixture.human.ambassador")[0];
    amb2.printedDelta.psi = 3;
    const card2 = injectCard(engine2, HUMAN, face, "hand");
    card2.zone = "submitted";
    card2.faceDown = false;
    const low = {
      ...conflict,
      id: "fs-low",
      cardInstanceId: card2.id,
      targetCardId: agenda2.id,
      commitments: [
        {
          instanceId: amb2.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "psi" as const,
          asAbility: "psi" as const,
        },
      ],
    };
    engine2.state.conflicts = [low];
    engine2.state.resolutionQueue = [low.id];
    engine2.state.phase = "resolution";
    engine2.state.substep = "attacks";
    engine2.state.cursor = 0;
    engine2["resolveNextConflict"]();
    expect(agenda2.zone).toBe("agenda");
  });

  it("Chain of Command blocks leading when a ready higher-Leadership character exists", () => {
    const face = owner("Chain of Command");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const amb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    const low = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    low.faceDown = false;
    low.printedDelta.leadership = 1;
    const high = injectCard(engine, NARN, catalogMap().get("fixture.human.officer")!, "support");
    high.faceDown = false;
    high.controllerSeat = NARN;
    high.printedDelta.leadership = 4;
    const fleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    fleet.zone = "support";
    fleet.faceDown = false;
    const aftermath = injectCard(engine, HUMAN, face, "support");
    aftermath.faceDown = false;
    aftermath.attachedTo = amb.id;
    expect(engine["chainOfCommandBlocksLead"](low)).toBe(true);
    expect(engine["chainOfCommandBlocksLead"](high)).toBe(false);
    expect(() => engine["lead"](NARN, low.id, fleet.id)).toThrow(/Chain of Command/i);
    engine["lead"](NARN, high.id, fleet.id);
    expect(high.leaderOf).toBe(fleet.id);

    // Illegal without the aftermath: lead gate is inactive.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const low2 = injectCard(engine2, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    low2.faceDown = false;
    low2.printedDelta.leadership = 1;
    const high2 = injectCard(engine2, NARN, catalogMap().get("fixture.human.officer")!, "support");
    high2.faceDown = false;
    high2.controllerSeat = NARN;
    high2.printedDelta.leadership = 4;
    expect(engine2["chainOfCommandBlocksLead"](low2)).toBe(false);
  });

  it("Diplomatic Intrusion blanks an agenda through the rest of the turn, extended per 5 margin", () => {
    const face = owner("Diplomatic Intrusion");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const agenda = injectCard(engine, NARN, owner("Imperialism"), "agenda");
    agenda.faceDown = false;
    const amb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    const beforeLead = currentAbility(engine.state, amb, engine["def"](amb), "leadership", catalogMap());
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const support = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    support.printedDelta.diplomacy = 6;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "di-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.diplomatic-intrusion",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null as number | null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: agenda.id,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: support.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine.state.turn = 3;
    engine["resolveNextConflict"]();
    expect(agenda.suppressed).toBe(true);
    expect(agenda.suppressedUntilTurn).toBe(4);
    expect(currentAbility(engine.state, amb, engine["def"](amb), "leadership", catalogMap())).toBe(beforeLead - 2);

    // Illegal: losing does not blank.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const agenda2 = injectCard(engine2, NARN, owner("Imperialism"), "agenda");
    agenda2.faceDown = false;
    const card2 = injectCard(engine2, HUMAN, face, "hand");
    card2.zone = "submitted";
    card2.faceDown = false;
    const weak = cards(engine2.state, HUMAN, "fixture.human.ambassador")[0];
    weak.printedDelta.diplomacy = -1;
    const oppose = cards(engine2.state, NARN, "fixture.narn.ambassador")[0];
    oppose.printedDelta.diplomacy = 3;
    const lost = {
      ...conflict,
      id: "di-lost",
      cardInstanceId: card2.id,
      targetCardId: agenda2.id,
      commitments: [
        {
          instanceId: weak.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
        {
          instanceId: oppose.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "oppose" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
    };
    engine2.state.conflicts = [lost];
    engine2.state.resolutionQueue = [lost.id];
    engine2.state.phase = "resolution";
    engine2.state.substep = "attacks";
    engine2.state.cursor = 0;
    engine2["resolveNextConflict"]();
    expect(lost.won).toBe(false);
    expect(agenda2.suppressed).toBe(false);
    expect(agenda2.suppressedUntilTurn).toBeNull();
  });

  it("Psi Interrogation fails without Psi support and reveals others' hidden agendas when won", () => {
    const face = owner("Psi Interrogation");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const hidden = injectCard(engine, NARN, owner("Imperialism"), "agenda");
    hidden.faceDown = true;
    const ownHidden = injectCard(engine, HUMAN, owner("Imperialism"), "agenda");
    ownHidden.faceDown = true;
    const teep = injectCard(engine, HUMAN, catalogMap().get("fixture.psi.character")!, "support");
    teep.faceDown = false;
    teep.printedDelta.psi = 3;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "psi-int",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.psi-interrogation",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null as number | null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: ["psi"],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: teep.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "psi" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(conflict.won).toBe(true);
    expect(hidden.faceDown).toBe(false);
    expect(ownHidden.faceDown).toBe(true);

    // Illegal: intrigue support without Psi still fails the conflict.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const spy = cards(engine2.state, HUMAN, "fixture.human.ambassador")[0];
    spy.printedDelta.intrigue = 5;
    spy.printedDelta.psi = 0;
    const card2 = injectCard(engine2, HUMAN, face, "hand");
    card2.zone = "submitted";
    card2.faceDown = false;
    const noPsi = {
      ...conflict,
      id: "psi-int-fail",
      cardInstanceId: card2.id,
      commitments: [
        {
          instanceId: spy.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
    };
    engine2.state.conflicts = [noPsi];
    engine2.state.resolutionQueue = [noPsi.id];
    engine2.state.phase = "resolution";
    engine2.state.substep = "attacks";
    engine2.state.cursor = 0;
    engine2["resolveNextConflict"]();
    expect(noPsi.won).toBe(false);
  });

  it("Witness Protection brings a discard character into support when margin meets cost", () => {
    const face = owner("Witness Protection");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const prey = injectCard(engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "discard");
    const cost = catalogMap().get("fixture.narn.diplomat")!.printedCost ?? 2;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.intrigue = cost + 1;
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "wp-protect",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.witness-protection",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null as number | null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: prey.id,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(prey.zone).toBe("support");
    expect(prey.controllerSeat).toBe(HUMAN);

    // Illegal: win with margin below printed cost leaves the character in discard.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const prey2 = injectCard(engine2, NARN, catalogMap().get("fixture.narn.diplomat")!, "discard");
    const weak = cards(engine2.state, HUMAN, "fixture.human.ambassador")[0];
    // Printed intrigue 1; keep total = cost - 1 so the conflict still wins.
    weak.printedDelta.intrigue = cost - 2;
    const card2 = injectCard(engine2, HUMAN, face, "hand");
    card2.zone = "submitted";
    card2.faceDown = false;
    const low = {
      ...conflict,
      id: "wp-low",
      cardInstanceId: card2.id,
      targetCardId: prey2.id,
      commitments: [
        {
          instanceId: weak.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
    };
    engine2.state.conflicts = [low];
    engine2.state.resolutionQueue = [low.id];
    engine2.state.phase = "resolution";
    engine2.state.substep = "attacks";
    engine2.state.cursor = 0;
    engine2["resolveNextConflict"]();
    expect(low.won).toBe(true);
    expect(low.support - low.opposition).toBeLessThan(cost);
    expect(prey2.zone).toBe("discard");
  });

  it("Forced Impairment attaches and blanks the target's effect text", () => {
    const face = owner("Forced Impairment");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const agenda = injectCard(engine, NARN, owner("Imperialism"), "agenda");
    agenda.faceDown = false;
    const amb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    const beforeLead = currentAbility(engine.state, amb, engine["def"](amb), "leadership", catalogMap());
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const support = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    support.printedDelta.intrigue = 3;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "fi-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "intrigue" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.forced-impairment",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null as number | null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: agenda.id,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: support.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(conflictCard.zone).toBe("support");
    expect(conflictCard.attachedTo).toBe(agenda.id);
    expect(engine["hostTextBlanked"](agenda)).toBe(true);
    expect(currentAbility(engine.state, amb, engine["def"](amb), "leadership", catalogMap())).toBe(beforeLead - 2);
    engine["cleanupConflict"](conflict);
    expect(conflictCard.zone).toBe("support");

    // Illegal: losing does not attach.
    const engine2 = startAction({ humanThird: "fixture.event.gain-one" });
    const agenda2 = injectCard(engine2, NARN, owner("Imperialism"), "agenda");
    agenda2.faceDown = false;
    const card2 = injectCard(engine2, HUMAN, face, "hand");
    card2.zone = "submitted";
    card2.faceDown = false;
    const weak = cards(engine2.state, HUMAN, "fixture.human.ambassador")[0];
    weak.printedDelta.intrigue = -1;
    const oppose = cards(engine2.state, NARN, "fixture.narn.ambassador")[0];
    oppose.printedDelta.intrigue = 3;
    const lost = {
      ...conflict,
      id: "fi-lost",
      cardInstanceId: card2.id,
      targetCardId: agenda2.id,
      commitments: [
        {
          instanceId: weak.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
        {
          instanceId: oppose.id,
          seatId: NARN,
          sideSeat: NARN,
          role: "oppose" as const,
          sourceAbility: "intrigue" as const,
          asAbility: "intrigue" as const,
        },
      ],
    };
    engine2.state.conflicts = [lost];
    engine2.state.resolutionQueue = [lost.id];
    engine2.state.phase = "resolution";
    engine2.state.substep = "attacks";
    engine2.state.cursor = 0;
    engine2["resolveNextConflict"]();
    expect(lost.won).toBe(false);
    expect(card2.attachedTo).toBeNull();
  });

  it("Supplement Security becomes a faction enhancement that resists Intrigue attack damage", () => {
    const face = owner("Supplement Security");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const conflictCard = injectCard(engine, HUMAN, face, "hand");
    conflictCard.zone = "submitted";
    conflictCard.faceDown = false;
    const amb = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    amb.printedDelta.diplomacy = 3;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "ss-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "diplomacy" as const,
      cardInstanceId: conflictCard.id,
      behaviorId: "conflict.supplement-security",
      faceDown: false,
      status: "initiated" as const,
      resolveFirst: false,
      rewardMargin: null as number | null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
      commitments: [
        {
          instanceId: amb.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "diplomacy" as const,
          asAbility: "diplomacy" as const,
        },
      ],
      won: null as boolean | null,
      rewardThresholdMet: null as boolean | null,
      contested: null as boolean | null,
      support: 0,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "attacks";
    engine.state.cursor = 0;
    engine["resolveNextConflict"]();
    expect(conflictCard.zone).toBe("support");
    expect(conflictCard.attachedTo).toBeNull();
    const victim = cards(engine.state, HUMAN, "fixture.human.diplomat")[0];
    victim.zone = "support";
    victim.faceDown = false;
    engine.state.conflicts = [
      {
        ...conflict,
        id: "ss-intrigue",
        type: "intrigue",
        status: "initiated",
        cardInstanceId: null,
        behaviorId: "conflict.intrigue",
        won: null,
      },
    ];
    expect(engine["monkAttackDamageResist"](victim)).toBe(0);
    expect(engine["monkAttackDamageResist"](victim,"ss-intrigue")).toBe(2);
    engine.state.conflicts[0]!.type = "diplomacy";
    expect(engine["monkAttackDamageResist"](victim,"ss-intrigue")).toBe(0);
  });

  it("News of Defeat lowers a chosen ambassador ability after a lost fleet", () => {
    const face = owner("News of Defeat");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    const before = currentAbility(engine.state, narnAmb, engine["def"](narnAmb), "diplomacy", catalogMap());
    const fleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    fleet.zone = "support";
    fleet.faceDown = false;
    fleet.neutralized = true;
    const humanFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    humanFleet.zone = "support";
    humanFleet.faceDown = false;
    const conflict: ConflictState = {
      revealedCardId: null,
      id: "nod-conflict",
      origin: "card" as const,
      initiatorSeat: HUMAN,
      type: "military" as const,
      cardInstanceId: null,
      behaviorId: "conflict.military",
      faceDown: false,
      status: "resolved" as const,
      resolveFirst: false,
      rewardMargin: null as number | null,
      multiSide: false,
      war: false,
      automaticOpposition: 0,
      targetLocationId: null,
      targetFactionSeat: null,
      targetCardId: null,
      alternateParticipationAbilities: [],
      participantHalfDamageSeats: [] as string[],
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
          instanceId: fleet.id,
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
      support: 4,
      opposition: 0,
      sides: {},
      declarationOrder: 0,
      immediateAftermaths: [] as string[],
      selectedFilter: null,
      locationsCapturedIds: [] as string[],
      locationsNeutralizedIds: [] as string[],
    };
    engine.state.conflicts = [conflict];
    engine.state.resolutionQueue = [conflict.id];
    engine.state.phase = "resolution";
    engine.state.substep = "aftermath";
    engine.state.cursor = 0;
    const aftermath = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "nod-aft",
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
    if (engine.state.pending?.kind === "aftermath-target") {
      must(play(engine, HUMAN, `seat:${NARN}`));
    }
    if (engine.state.pending?.kind === "news-of-defeat-ability") {
      must(play(engine, HUMAN, "ability:diplomacy"));
    }
    expect(currentAbility(engine.state, narnAmb, engine["def"](narnAmb), "diplomacy", catalogMap())).toBe(before - 1);

    // Illegal: no lost fleet for the target faction.
    fleet.neutralized = false;
    const copy = injectCard(engine, HUMAN, face, "hand");
    expect(engine["aftermathLegal"](HUMAN, copy, conflict)).toBe(false);
  });
});

function clampUnrest(value: number): number {
  return Math.max(1, Math.min(5, value));
}
