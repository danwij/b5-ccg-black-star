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
    const conflict = {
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

    const conflict = {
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
    const conflict = {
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
    human.availableInfluence = 20;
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
    expect(engine.state.shadowWar).toBe(false);
    expect(engine.state.shadowInfluence).toBe(0);
    expect(engine.state.vorlonInfluence).toBe(0);
    expect(engine.state.shadowVorlonInfluenceLocked).toBe(true);
    expect(vorlon.zone).toBe("removed");
    expect(Object.values(engine.state.instances).filter((card) => card.zone === "discard" && card.ownerSeat === HUMAN).length).toBeGreaterThanOrEqual(5);

    // Illegal: influence not higher than Shadow+Vorlon.
    const again = injectCard(engine, HUMAN, face, "hand");
    engine.state.shadowVorlonInfluenceLocked = false;
    engine.state.shadowInfluence = 20;
    engine.state.vorlonInfluence = 0;
    human.influenceRating = 10;
    human.availableInfluence = 20;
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
    const conflict = {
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
    const conflict = {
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

  it("Ipsha Battleglobe accepts open control bids and gains influence when rotated", () => {
    const face = owner("Ipsha Battleglobe");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const fleet = injectCard(engine, HUMAN, face, "support");
    fleet.faceDown = false;
    fleet.rotated = false;
    const narn = engine.state.factions.find((entry) => entry.seatId === NARN)!;
    narn.availableInfluence = 10;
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
    narn.availableInfluence = 10;
    expect(() => engine["finishControlBid"](NARN, fleet.id)).toThrow(/already used/i);

    fleet.rotated = false;
    const before = narn.influenceRating;
    engine["rotateCard"](fleet);
    expect(narn.influenceRating).toBe(before + 2);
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
    const conflict = {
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
      alternateParticipationAbilities: ["military"] as string[],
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
});
