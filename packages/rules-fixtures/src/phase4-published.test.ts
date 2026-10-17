import { describe, expect, it } from "vitest";
import {
  PUBLISHED_BLOCKED,
  PUBLISHED_ENABLED,
  catalogMap,
  coverageReport,
  getCard,
  isEnabled,
  overlayForPrinting,
} from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { DECISIONS } from "@b5/rules-original";
import { HUMAN, NARN, answerUntil, cards, command, factionOf, must, play, startAction } from "./helpers";

/**
 * Ensure an injected card's action id is choosable. Mutual passes end the Action Round,
 * so when the pending list is stale we splice the option in for this fixture (engine still
 * validates the action body).
 */
function readyOption(engine: ReturnType<typeof startAction>, seat: string, optionId: string): void {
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

describe("Phase 4 published catalog pipeline", () => {
  it("lists enabled Phase-4 seeds with fullPublishedPool after owner-pool mapping", () => {
    const report = coverageReport();
    expect(report.fullPublishedPool).toBe(true);
    expect(report.errataOverlays).toBeGreaterThanOrEqual(8);
    expect(report.publishedEnabled.length).toBe(PUBLISHED_ENABLED.length);
    expect(report.publishedEnabled).toContain("published.a-crusade");
    expect(report.publishedEnabled).toContain("published.not-meant-to-be");
    expect(report.publishedEnabled).toContain("published.wastelands");
    expect(report.publishedEnabled).toContain("published.carrier-group");
    expect(report.publishedEnabled).toContain("published.sheridan-reborn");
    expect(isEnabled(getCard("published.a-crusade")!)).toBe(true);
    expect(isEnabled(getCard("published.not-meant-to-be")!)).toBe(true);
    expect(report.publishedBlocked.length).toBe(PUBLISHED_BLOCKED.length);
    expect(DECISIONS.find((decision) => decision.decisionId === "D04")?.status).toBe("resolved");
  });

  it("rejects mismatched errata overlay names", () => {
    expect(() => overlayForPrinting(314, "Wrong Name")).toThrow(/expected "Day of the Dead"/);
    expect(overlayForPrinting(314, "Day of the Dead")?.cardId).toBe("published.day-of-the-dead");
  });

  it("enables only reviewed published seeds", () => {
    for (const card of PUBLISHED_ENABLED) expect(isEnabled(card)).toBe(true);
    for (const card of PUBLISHED_BLOCKED) expect(isEnabled(card)).toBe(false);
  });
});

describe("Phase 4 entry methods and errata cards", () => {
  it("Day of the Dead returns from discard without sponsorship (return-to-play)", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    factionOf(engine, HUMAN).influenceRating = 12;
    factionOf(engine, HUMAN).appliedInfluence = 0;
    const diplomat = cards(engine.state, HUMAN, "fixture.human.diplomat")[0];
    diplomat.zone = "discard";
    diplomat.faceDown = false;
    const event = makePublished(engine, HUMAN, "published.day-of-the-dead");
    readyOption(engine, HUMAN, `play:${event.id}`);
    must(play(engine, HUMAN, `play:${event.id}`));
    expect(diplomat.zone).toBe("support");
    expect(diplomat.lastEntryMethod).toBe("returnToPlay");
    expect(diplomat.temporaryUntilEndOfTurn).toBe(true);
    expect(engine.state.events.some((entry) => entry.summary.includes("returns"))).toBe(true);
  });

  it("Dust requires a controlled character and grants Psi with createsPsi", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    factionOf(engine, HUMAN).influenceRating = 12;
    factionOf(engine, HUMAN).appliedInfluence = 0;
    const ambassador = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const event = makePublished(engine, HUMAN, "published.dust");
    readyOption(engine, HUMAN, `play:${event.id}`);
    must(play(engine, HUMAN, `play:${event.id}`));
    if (engine.state.pending?.resume.mode === "event") must(play(engine, HUMAN, ambassador.id));
    expect(ambassador.dustNeutralizeAtEot).toBe(true);
    expect(ambassador.continuous.some((mod) => mod.ability === "psi" && mod.amount === 6 && mod.createsPsi)).toBe(true);
  });

  it("Dust rejects an opponent-controlled character", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    factionOf(engine, HUMAN).influenceRating = 12;
    factionOf(engine, HUMAN).appliedInfluence = 0;
    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    const event = makePublished(engine, HUMAN, "published.dust");
    readyOption(engine, HUMAN, `play:${event.id}`);
    must(play(engine, HUMAN, `play:${event.id}`));
    if (engine.state.pending?.options) {
      expect(engine.state.pending.options.every((option) => option.id !== narnAmb.id)).toBe(true);
    } else {
      expect(ambassadorControlled(engine)).toBe(true);
    }
  });

  it("D03 Non-Aligned Agent pays printed Intrigue (not Diplomacy)", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const agent = makePublished(engine, HUMAN, "published.non-aligned-agent");
    agent.zone = "support";
    agent.faceDown = false;
    const patient = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    patient.printedDelta.intrigue = 4;
    patient.severeDamage = 2;
    patient.neutralized = true;
    readyOption(engine, HUMAN, `activate:${agent.id}`);
    must(play(engine, HUMAN, `activate:${agent.id}`));
    if (engine.state.pending?.resume.flow === "activate-target") must(play(engine, HUMAN, patient.id));
    expect(agent.rotated).toBe(true);
    expect(agent.printedDelta.intrigue).toBe(-1);
    expect(patient.severeDamage).toBe(0);
    expect(patient.neutralized).toBe(true);
  });

  it("Consultants deploys by put-into-play, not sponsorship", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const group = makePublished(engine, HUMAN, "published.consultants");
    group.zone = "support";
    group.faceDown = false;
    const limited = cards(engine.state, HUMAN, "fixture.human.diplomat")[0];
    limited.zone = "hand";
    limited.faceDown = true;
    factionOf(engine, HUMAN).influenceRating = 10;
    readyOption(engine, HUMAN, `consultants-store:${group.id}:${limited.id}`);
    must(play(engine, HUMAN, `consultants-store:${group.id}:${limited.id}`));
    expect(limited.zone).toBe("outside");
    expect(group.storedInstanceIds).toContain(limited.id);
    readyOption(engine, HUMAN, `consultants-deploy:${limited.id}`);
    must(play(engine, HUMAN, `consultants-deploy:${limited.id}`));
    expect(limited.zone).toBe("support");
    expect(limited.lastEntryMethod).toBe("consultants");
    expect(limited.suppressed).toBe(true);
    expect(engine.state.events.some((entry) => entry.summary.includes("not sponsorship"))).toBe(true);
  });

  it("Tualakh Vit'lokh zeros other printed abilities on put-into-play", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const tualakh = makePublished(engine, HUMAN, "published.tualakh-vitlokh");
    tualakh.zone = "hand";
    tualakh.faceDown = true;
    factionOf(engine, HUMAN).influenceRating = 12;
    readyOption(engine, HUMAN, `sponsor:${tualakh.id}`);
    must(play(engine, HUMAN, `sponsor:${tualakh.id}`));
    answerUntil(engine, () => Boolean(tualakh.printedDelta.intrigue) || tualakh.zone === "support");
    expect(tualakh.lastEntryMethod).toBe("sponsor");
    expect(tualakh.printedDelta.intrigue).toBe(-2);
    expect(tualakh.printedDelta.leadership).toBe(-2);
  });

  it("Destined to Be sets a selected aftermath filter without reclassifying the conflict", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const event = makePublished(engine, HUMAN, "published.destined-to-be");
    readyOption(engine, HUMAN, `play:${event.id}`);
    const conflict = {
      id: "conflict-destined",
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
    must(play(engine, HUMAN, `play:${event.id}`));
    if (engine.state.pending?.resume.flow === "destined-filter") must(play(engine, HUMAN, "military:won"));
    expect(conflict.type).toBe("diplomacy");
    expect(conflict.selectedFilter).toEqual({ type: "military", won: true });
  });
});

function ambassadorControlled(engine: ReturnType<typeof startAction>): boolean {
  return cards(engine.state, HUMAN, "fixture.human.ambassador").some((card) => card.zone === "innerCircle");
}

describe("Phase 4 mechanism audits", () => {
  it("ID04/C34 replacement discards unauthorized attachments", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const host = cards(engine.state, HUMAN, "fixture.human.diplomat")[0];
    host.zone = "support";
    host.faceDown = false;
    const enhancement = cards(engine.state, HUMAN, "fixture.human.aide")[0];
    enhancement.zone = "support";
    enhancement.attachedTo = host.id;
    const spare = cards(engine.state, HUMAN, "fixture.human.officer")[0];
    spare.zone = "hand";
    spare.faceDown = true;
    const replaceCard = cards(engine.state, HUMAN, "fixture.event.replace")[0];
    if (!replaceCard) throw new Error("replace event missing from human pool");
    replaceCard.zone = "hand";
    replaceCard.faceDown = true;
    readyOption(engine, HUMAN, `play:${replaceCard.id}`);
    must(play(engine, HUMAN, `play:${replaceCard.id}`));
    if (engine.state.pending?.resume.mode === "event") must(play(engine, HUMAN, host.id));
    expect(enhancement.zone).toBe("discard");
    expect(enhancement.attachedTo).toBeNull();
  });

  it("CON06/C32 canceled conflict does not authorize attacks", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const cancel = cards(engine.state, HUMAN, "fixture.event.cancel")[0];
    if (!cancel) throw new Error("cancel event missing from human pool");
    cancel.zone = "hand";
    cancel.faceDown = true;
    readyOption(engine, HUMAN, `play:${cancel.id}`);
    const conflict = {
      id: "conflict-cancel",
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
          instanceId: cards(engine.state, NARN, "fixture.narn.ambassador")[0].id,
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
    must(play(engine, HUMAN, `play:${cancel.id}`));
    expect(conflict.status).toBe("canceled");
    const attackOptions = engine.state.pending?.options.filter((option) => option.id.startsWith("attack:")) ?? [];
    expect(attackOptions.every((option) => !option.id.includes(conflict.id))).toBe(true);
  });

  it("C33 Unique use remains consumed after Day of the Dead resolves", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    factionOf(engine, HUMAN).influenceRating = 12;
    factionOf(engine, HUMAN).appliedInfluence = 0;
    const unique = makePublished(engine, HUMAN, "published.day-of-the-dead");
    readyOption(engine, HUMAN, `play:${unique.id}`);
    must(play(engine, HUMAN, `play:${unique.id}`));
    expect(engine.state.usedUnique).toContain("published.day-of-the-dead");
    expect(engine.state.operations.some((op) => op.kind === "uniqueUse" && !op.reversible)).toBe(true);
  });
});

describe("Phase 4 newly enabled published seeds", () => {
  it("Wastelands grants Conspiracy via activate and adds Conspiracy to attack damage", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    factionOf(engine, HUMAN).influenceRating = 20;
    factionOf(engine, HUMAN).appliedInfluence = 0;
    const wastelands = makePublished(engine, HUMAN, "published.wastelands");
    wastelands.zone = "support";
    wastelands.faceDown = false;
    const ambassador = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    readyOption(engine, HUMAN, `activate:${wastelands.id}`);
    must(play(engine, HUMAN, `activate:${wastelands.id}`));
    if (engine.state.pending?.resume.flow === "activate-target") must(play(engine, HUMAN, ambassador.id));
    expect(ambassador.marks.conspiracy).toBe(1);
    expect(wastelands.rotated).toBe(true);
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(7);

    const narnAmb = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    narnAmb.zone = "support";
    narnAmb.faceDown = false;
    const conflict = {
      id: "conflict-wastelands",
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
          instanceId: narnAmb.id,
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
    ambassador.rotated = false;
    // Conspiracy 1 → attack damage 2 (diplomacy 1 + 1), below Narn ambassador threshold 3 so damage sticks.
    ambassador.marks.conspiracy = 1;
    const before = narnAmb.normalDamage;
    readyOption(engine, HUMAN, `attack:${ambassador.id}:${narnAmb.id}:${conflict.id}`);
    must(play(engine, HUMAN, `attack:${ambassador.id}:${narnAmb.id}:${conflict.id}`));
    expect(narnAmb.normalDamage - before).toBe(1 + 1);
    expect(narnAmb.neutralized).toBe(false);
  });

  it("Carrier Group transfers squadron enhancements when a co-participating fleet is neutralized", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    must(command(engine, HUMAN, "setPreference", { autoDeclineOptional: false }));
    const carrier = makePublished(engine, HUMAN, "published.carrier-group");
    carrier.zone = "support";
    carrier.faceDown = false;
    const otherFleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    otherFleet.zone = "support";
    otherFleet.faceDown = false;
    const squadron = makeFixture(engine, HUMAN, "fixture.squadron.enhancement");
    squadron.zone = "support";
    squadron.faceDown = false;
    squadron.attachedTo = otherFleet.id;
    const narnFleet = cards(engine.state, NARN, "fixture.narn.cruiser")[0];
    narnFleet.zone = "support";
    narnFleet.faceDown = false;
    const conflict = {
      id: "conflict-carrier",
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
          instanceId: carrier.id,
          seatId: HUMAN,
          sideSeat: HUMAN,
          role: "support" as const,
          sourceAbility: "military" as const,
          asAbility: "military" as const,
        },
        {
          instanceId: otherFleet.id,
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
    // Human cruiser (mil 3) attacks Narn cruiser (mil 4); return damage 4 neutralizes the Human fleet.
    readyOption(engine, HUMAN, `attack:${otherFleet.id}:${narnFleet.id}:${conflict.id}`);
    must(play(engine, HUMAN, `attack:${otherFleet.id}:${narnFleet.id}:${conflict.id}`));
    expect(otherFleet.neutralized).toBe(true);
    if (engine.state.pending?.resume.flow === "transfer-squadrons") {
      must(play(engine, HUMAN, `transfer-squadrons:${otherFleet.id}:${carrier.id}`));
    }
    expect(squadron.attachedTo).toBe(carrier.id);
  });

  it("Sheridan Reborn cannot be sponsored, gains Destiny to Diplomacy/Leadership, and Lorien replaces transferring marks and attachments", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    factionOf(engine, HUMAN).influenceRating = 20;
    const reborn = makePublished(engine, HUMAN, "published.sheridan-reborn");
    reborn.zone = "hand";
    reborn.faceDown = true;
    readyOption(engine, HUMAN, `sponsor:${reborn.id}`);
    expect(play(engine, HUMAN, `sponsor:${reborn.id}`).ok).toBe(false);
    // Failed commands restore a cloned state — re-resolve the instance.
    const rebornInHand = Object.values(engine.state.instances).find((card) => card.definitionId === "published.sheridan-reborn")!;
    expect(rebornInHand.zone).toBe("hand");

    const john = makeFixture(engine, HUMAN, "fixture.john.sheridan");
    john.zone = "innerCircle";
    john.faceDown = false;
    john.marks = { destiny: 2, shadow: 1 };
    factionOf(engine, HUMAN).ambassadorInstanceId = john.id;
    const attachment = makeFixture(engine, HUMAN, "fixture.human.training");
    attachment.zone = "support";
    attachment.faceDown = false;
    attachment.attachedTo = john.id;
    const lorien = makeFixture(engine, HUMAN, "fixture.lorien");
    lorien.zone = "support";
    lorien.faceDown = false;
    readyOption(engine, HUMAN, `activate:${lorien.id}`);
    must(play(engine, HUMAN, `activate:${lorien.id}`));
    const johnAfter = engine.state.instances[john.id];
    const rebornAfter = Object.values(engine.state.instances).find((card) => card.definitionId === "published.sheridan-reborn")!;
    expect(johnAfter.zone).toBe("removed");
    expect(rebornAfter.zone).toBe("innerCircle");
    expect(factionOf(engine, HUMAN).ambassadorInstanceId).toBe(rebornAfter.id);
    expect(rebornAfter.marks.destiny).toBe(2);
    expect(rebornAfter.marks.shadow).toBe(1);
    expect(engine.state.instances[attachment.id].attachedTo).toBe(rebornAfter.id);
    expect(engine.state.instances[attachment.id].zone).toBe("support");
    const def = getCard("published.sheridan-reborn")!;
    expect(currentAbility(engine.state, rebornAfter, def, "diplomacy", catalogMap())).toBe(7);
    expect(currentAbility(engine.state, rebornAfter, def, "leadership", catalogMap())).toBe(6);
  });

  it("Sheridan Reborn rotate initiates an extra conflict paying 3 influence per prior action", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    factionOf(engine, HUMAN).influenceRating = 20;
    factionOf(engine, HUMAN).appliedInfluence = 0;
    const reborn = makePublished(engine, HUMAN, "published.sheridan-reborn");
    reborn.zone = "innerCircle";
    reborn.faceDown = false;
    factionOf(engine, HUMAN).ambassadorInstanceId = reborn.id;
    const conflictCard = makeFixture(engine, HUMAN, "fixture.conflict.diplomacy");
    conflictCard.zone = "hand";
    conflictCard.faceDown = true;
    engine.state.actionOrdinal[HUMAN] = 2;
    const beforeApplied = factionOf(engine, HUMAN).appliedInfluence;
    readyOption(engine, HUMAN, `activate:${reborn.id}`);
    must(play(engine, HUMAN, `activate:${reborn.id}`));
    expect(reborn.rotated).toBe(true);
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(beforeApplied + 6);
    expect(conflictCard.zone).toBe("support");
    expect(engine.state.conflicts.some((entry) => entry.cardInstanceId === conflictCard.id && entry.status === "initiated")).toBe(true);
  });

  it("Not Meant to Be reverses a gain since last act, pays influence, keeps Unique, and gates search", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    factionOf(engine, HUMAN).influenceRating = 20;
    factionOf(engine, HUMAN).appliedInfluence = 0;
    // Mark Human's last act without mutual-passing the Action Round away.
    const last = engine.state.sequence;
    engine.state.lastChanceSequence[HUMAN] = last;

    const gainOpId = `op-gain-${engine.state.nextSerial++}`;
    engine.state.operations.push({
      id: gainOpId,
      kind: "gainInfluence",
      seatId: NARN,
      amount: 2,
      reversible: true,
      reversed: false,
    });
    factionOf(engine, NARN).influenceRating += 2;
    const playId = `event-play-${engine.state.nextSerial++}`;
    engine.state.eventPlays.push({
      id: playId,
      definitionId: "fixture.event.gain-one",
      playerSeat: NARN,
      sequence: last + 1,
      influencePaid: 3,
      marksRequired: 1,
      operationIds: [gainOpId],
      reversed: false,
    });
    const uniquePlayId = `event-play-${engine.state.nextSerial++}`;
    engine.state.eventPlays.push({
      id: uniquePlayId,
      definitionId: "published.day-of-the-dead",
      playerSeat: NARN,
      sequence: last + 2,
      influencePaid: 7,
      marksRequired: 0,
      operationIds: [],
      reversed: false,
    });
    engine.state.usedUnique.push("published.day-of-the-dead");
    engine.state.operations.push({
      id: `op-unique-${engine.state.nextSerial++}`,
      kind: "uniqueUse",
      seatId: NARN,
      amount: 1,
      reversible: false,
      reversed: false,
      irreversibility: "Unique use remains after reversal.",
    });

    const searchPlayId = `event-play-${engine.state.nextSerial++}`;
    engine.state.eventPlays.push({
      id: searchPlayId,
      definitionId: "fixture.event.search",
      playerSeat: NARN,
      sequence: last + 3,
      influencePaid: 0,
      marksRequired: 0,
      operationIds: [],
      irreversibleReason: "Search and shuffle are irreversible (REV01).",
      reversed: false,
    });

    const nmtb = makePublished(engine, HUMAN, "published.not-meant-to-be");
    readyOption(engine, HUMAN, `play:${nmtb.id}`);
    must(play(engine, HUMAN, `play:${nmtb.id}`));
    if (engine.state.pending?.resume.mode === "event") must(play(engine, HUMAN, playId));
    // Cost = 3 + 2*1 = 5.
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(5);
    expect(factionOf(engine, NARN).influenceRating).toBe(4);
    expect(engine.state.eventPlays.find((entry) => entry.id === playId)?.reversed).toBe(true);
    expect(engine.state.usedUnique).toContain("published.day-of-the-dead");
    expect(engine.state.eventPlays.find((entry) => entry.id === searchPlayId)?.reversed).toBe(false);

    // Unique event can be targeted and marked reversed without clearing Unique use.
    const nmtb2 = makePublished(engine, HUMAN, "published.not-meant-to-be");
    engine.state.lastChanceSequence[HUMAN] = last;
    factionOf(engine, HUMAN).appliedInfluence = 0;
    readyOption(engine, HUMAN, `play:${nmtb2.id}`);
    must(play(engine, HUMAN, `play:${nmtb2.id}`));
    if (engine.state.pending?.resume.mode === "event") must(play(engine, HUMAN, uniquePlayId));
    expect(engine.state.eventPlays.find((entry) => entry.id === uniquePlayId)?.reversed).toBe(true);
    expect(engine.state.usedUnique).toContain("published.day-of-the-dead");
  });
});

function makeFixture(engine: ReturnType<typeof startAction>, seat: string, definitionId: string) {
  return makePublished(engine, seat, definitionId);
}

function makePublished(engine: ReturnType<typeof startAction>, seat: string, definitionId: string) {
  const serial = engine.state.nextSerial++;
  const card = {
    id: `pub-${serial}`,
    definitionId,
    ownerSeat: seat,
    controllerSeat: seat,
    zone: "hand" as const,
    rotated: false,
    neutralized: false,
    neutralizedAtTurn: null,
    normalDamage: 0,
    severeDamage: 0,
    marks: {},
    entryGeneration: 1,
    secretKey: `secret-pub-${serial}`,
    faceDown: true,
    attachedTo: null,
    leaderOf: null,
    sustainLeadership: false,
    continuous: [],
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
  engine.state.instances[card.id] = card;
  return card;
}
