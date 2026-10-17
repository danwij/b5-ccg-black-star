import { describe, expect, it } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";

const RULESET = "published-original-v1";

function ownerCard(name: string) {
  const face = OWNER_POOL.find((card) => card.name === name);
  if (!face) throw new Error(`${name} missing from owner pool`);
  return face;
}

function diplomacyConflict(engine: ReturnType<typeof startAction>, humanId: string, narnId: string, conflictId: string) {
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
    targetCardId: null,
    alternateParticipationAbilities: [],
    participantHalfDamageSeats: [],
    commitments: [
      {
        instanceId: narnId,
        seatId: NARN,
        sideSeat: NARN,
        role: "oppose" as const,
        sourceAbility: "diplomacy" as const,
        asAbility: "diplomacy" as const,
      },
      {
        instanceId: humanId,
        seatId: HUMAN,
        sideSeat: HUMAN,
        role: "support" as const,
        sourceAbility: "diplomacy" as const,
        asAbility: "diplomacy" as const,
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
  return conflict;
}

describe("Contingencies (HID / CTG)", () => {
  it("HID03 only one copy of a contingency may answer one trigger occurrence", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const host = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const defA = catalogMap().get("fixture.contingency.a")!;
    const first = injectCard(engine, HUMAN, defA, "hand");
    const second = injectCard(engine, HUMAN, defA, "hand");
    first.zone = "support";
    first.faceDown = true;
    first.attachedTo = host.id;
    second.zone = "support";
    second.faceDown = true;
    second.attachedTo = host.id;

    (engine as unknown as { openResponses: (t: string) => void }).openResponses("characterSponsored");
    expect(engine.state.pending?.kind).toBe("response");
    const revealFirst = engine.state.pending!.options.find((option) => option.id === `reveal:${first.id}`);
    const revealSecond = engine.state.pending!.options.find((option) => option.id === `reveal:${second.id}`);
    expect(revealFirst || revealSecond).toBeTruthy();
    must(play(engine, HUMAN, (revealFirst ?? revealSecond)!.id));
    // After Human reveals one copy, later Human response options must not offer the same definition (C28).
    while (engine.state.pending?.kind === "response") {
      const pending = engine.state.pending!;
      if (pending.chooserSeat === HUMAN) {
        const again = pending.options.find((option) => option.id.startsWith("reveal:"));
        expect(again).toBeFalsy();
      }
      must(play(engine, pending.chooserSeat, "decline"));
    }
  });

  it("HID04 two different contingencies can both answer one occurrence", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const humanHost = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const narnHost = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    const a = injectCard(engine, HUMAN, catalogMap().get("fixture.contingency.a")!, "hand");
    const b = injectCard(engine, NARN, catalogMap().get("fixture.contingency.b")!, "hand");
    a.zone = "support";
    a.faceDown = true;
    a.attachedTo = humanHost.id;
    b.zone = "support";
    b.faceDown = true;
    b.attachedTo = narnHost.id;

    const humanBefore = factionOf(engine, HUMAN).influenceRating;
    const narnBefore = factionOf(engine, NARN).influenceRating;
    (engine as unknown as { openResponses: (t: string) => void }).openResponses("characterSponsored");

    for (let i = 0; i < 8 && engine.state.pending?.kind === "response"; i += 1) {
      const pending = engine.state.pending!;
      const reveal = pending.options.find((option) => option.id.startsWith("reveal:"));
      must(play(engine, pending.chooserSeat, reveal?.id ?? "decline"));
    }
    expect(factionOf(engine, HUMAN).influenceRating + factionOf(engine, NARN).influenceRating).toBeGreaterThanOrEqual(
      humanBefore + narnBefore + 1,
    );
  });

  it("CTG01 Hard Lessons: after host attacked and neutralized, gains a Strife mark", () => {
    const face = ownerCard("Hard Lessons");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");
    expect(getBehavior("contingency.hard-lessons")?.contingency?.trigger).toBe("hostAttackedAndNeutralized");

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const host = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    host.zone = "innerCircle";
    host.faceDown = false;
    // Force low threshold so one attack neutralizes.
    host.printedDelta.diplomacy = -((catalogMap().get(host.definitionId)?.printedAbilities.diplomacy ?? 5) - 1);
    host.printedDelta.intrigue = -100;
    host.printedDelta.leadership = -100;

    const contingency = injectCard(engine, NARN, face, "hand");
    contingency.zone = "support";
    contingency.faceDown = true;
    contingency.attachedTo = host.id;
    contingency.controllerSeat = NARN;

    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    attacker.zone = "innerCircle";
    attacker.faceDown = false;
    attacker.rotated = false;
    const conflict = diplomacyConflict(engine, attacker.id, host.id, "ctg01-conflict");
    engine.state.phase = "action";
    engine.state.pending = {
      decisionId: "ctg01-act",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [
        { id: "pass", label: "Pass" },
        { id: `attack:${attacker.id}:${host.id}:${conflict.id}`, label: "Attack" },
      ],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `attack:${attacker.id}:${host.id}:${conflict.id}`));
    expect(host.neutralized).toBe(true);

    // Narn may reveal Hard Lessons in the postAttack window.
    let revealed = false;
    for (let i = 0; i < 8 && engine.state.pending?.kind === "response"; i += 1) {
      const pending = engine.state.pending!;
      const reveal = pending.options.find((option) => option.id === `reveal:${contingency.id}`);
      if (reveal && pending.chooserSeat === NARN) {
        must(play(engine, NARN, reveal.id));
        revealed = true;
        break;
      }
      must(play(engine, pending.chooserSeat, "decline"));
    }
    expect(revealed).toBe(true);
    expect(host.marks.strife ?? 0).toBeGreaterThanOrEqual(1);
    expect(contingency.zone).toBe("discard");
  });

  it("CTG02 Vicious Blow: when host neutralizes its attack target, target takes +2 severe", () => {
    const face = ownerCard("Vicious Blow");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const host = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    host.zone = "innerCircle";
    host.faceDown = false;
    host.rotated = false;

    const target = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    target.zone = "innerCircle";
    target.faceDown = false;
    target.printedDelta.diplomacy = -((catalogMap().get(target.definitionId)?.printedAbilities.diplomacy ?? 5) - 1);
    target.printedDelta.intrigue = -100;
    target.printedDelta.leadership = -100;

    const contingency = injectCard(engine, HUMAN, face, "hand");
    contingency.zone = "support";
    contingency.faceDown = true;
    contingency.attachedTo = host.id;

    const conflict = diplomacyConflict(engine, host.id, target.id, "ctg02-conflict");
    engine.state.phase = "action";
    engine.state.pending = {
      decisionId: "ctg02-act",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [
        { id: "pass", label: "Pass" },
        { id: `attack:${host.id}:${target.id}:${conflict.id}`, label: "Attack" },
      ],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    const severeBefore = target.severeDamage;
    must(play(engine, HUMAN, `attack:${host.id}:${target.id}:${conflict.id}`));
    expect(target.neutralized).toBe(true);

    let revealed = false;
    for (let i = 0; i < 8 && engine.state.pending?.kind === "response"; i += 1) {
      const pending = engine.state.pending!;
      const reveal = pending.options.find((option) => option.id === `reveal:${contingency.id}`);
      if (reveal && pending.chooserSeat === HUMAN) {
        must(play(engine, HUMAN, reveal.id));
        revealed = true;
        break;
      }
      must(play(engine, pending.chooserSeat, "decline"));
    }
    expect(revealed).toBe(true);
    expect(target.severeDamage - severeBefore).toBe(2);
  });

  it("CTG03 placing a Character contingency on a fleet is illegal", () => {
    const face = ownerCard("Hard Lessons");
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const fleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0];
    fleet.zone = "support";
    fleet.faceDown = false;
    // Remove characters from legal hosts by neutralizing them out of zone consideration — keep only fleet.
    for (const card of Object.values(engine.state.instances)) {
      if (card.controllerSeat === HUMAN && card.id !== fleet.id) {
        if (card.zone === "innerCircle" || card.zone === "support") card.zone = "discard";
      }
    }
    const contingency = injectCard(engine, HUMAN, face, "hand");
    engine.state.pending = {
      decisionId: "ctg03-act",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [
        { id: "pass", label: "Pass" },
        { id: `place:${contingency.id}`, label: "Place" },
      ],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    const result = play(engine, HUMAN, `place:${contingency.id}`);
    expect(result.ok).toBe(false);
    expect(contingency.zone).toBe("hand");
  });

  it("CTG04 Front Man: after host is attacked, other participating characters cannot be attacked", () => {
    const face = ownerCard("Front Man");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const host = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    const peer = cards(engine.state, NARN, "fixture.narn.diplomat")[0];
    host.zone = "innerCircle";
    host.faceDown = false;
    peer.zone = "innerCircle";
    peer.faceDown = false;

    const contingency = injectCard(engine, NARN, face, "hand");
    contingency.zone = "support";
    contingency.faceDown = true;
    contingency.attachedTo = host.id;
    contingency.controllerSeat = NARN;

    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    attacker.zone = "innerCircle";
    attacker.faceDown = false;
    attacker.rotated = false;
    const conflict = diplomacyConflict(engine, attacker.id, host.id, "ctg04-conflict");
    conflict.commitments.push({
      instanceId: peer.id,
      seatId: NARN,
      sideSeat: NARN,
      role: "oppose",
      sourceAbility: "diplomacy",
      asAbility: "diplomacy",
    });
    engine.state.phase = "action";
    engine.state.pending = {
      decisionId: "ctg04-act",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [
        { id: "pass", label: "Pass" },
        { id: `attack:${attacker.id}:${host.id}:${conflict.id}`, label: "Attack" },
      ],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `attack:${attacker.id}:${host.id}:${conflict.id}`));

    for (let i = 0; i < 8 && engine.state.pending?.kind === "response"; i += 1) {
      const pending = engine.state.pending!;
      const reveal = pending.options.find((option) => option.id === `reveal:${contingency.id}`);
      if (reveal && pending.chooserSeat === NARN) {
        must(play(engine, NARN, reveal.id));
        break;
      }
      must(play(engine, pending.chooserSeat, "decline"));
    }
    expect(peer.cannotBeAttackedUntilEot).toBe(true);
    expect(host.cannotBeAttackedUntilEot).toBeFalsy();
  });

  it("CTG05 Revenge is Sweet: neutralized host neutralizes its un-neutralized attacker", () => {
    const face = ownerCard("Revenge is Sweet");
    expect(face.coverageByRuleset[RULESET]).toBe("enabled");

    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    const host = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    host.zone = "innerCircle";
    host.faceDown = false;
    host.printedDelta.diplomacy = -((catalogMap().get(host.definitionId)?.printedAbilities.diplomacy ?? 5) - 1);
    host.printedDelta.intrigue = -100;
    host.printedDelta.leadership = -100;

    const contingency = injectCard(engine, NARN, face, "hand");
    contingency.zone = "support";
    contingency.faceDown = true;
    contingency.attachedTo = host.id;
    contingency.controllerSeat = NARN;

    const attacker = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    attacker.zone = "innerCircle";
    attacker.faceDown = false;
    attacker.rotated = false;
    // Survive the 1-point return from the weakened host.
    attacker.printedDelta.diplomacy = 20;
    attacker.printedDelta.intrigue = 20;
    attacker.printedDelta.leadership = 20;
    const conflict = diplomacyConflict(engine, attacker.id, host.id, "ctg05-conflict");
    engine.state.phase = "action";
    engine.state.pending = {
      decisionId: "ctg05-act",
      chooserSeat: HUMAN,
      kind: "action",
      optional: false,
      visibility: "public",
      prompt: "Action",
      publicPrompt: "action",
      options: [
        { id: "pass", label: "Pass" },
        { id: `attack:${attacker.id}:${host.id}:${conflict.id}`, label: "Attack" },
      ],
      min: 1,
      max: 1,
      resume: { flow: "action" },
    };
    must(play(engine, HUMAN, `attack:${attacker.id}:${host.id}:${conflict.id}`));
    expect(host.neutralized).toBe(true);
    expect(attacker.neutralized).toBe(false);

    for (let i = 0; i < 8 && engine.state.pending?.kind === "response"; i += 1) {
      const pending = engine.state.pending!;
      const reveal = pending.options.find((option) => option.id === `reveal:${contingency.id}`);
      if (reveal && pending.chooserSeat === NARN) {
        must(play(engine, NARN, reveal.id));
        break;
      }
      must(play(engine, pending.chooserSeat, "decline"));
    }
    expect(attacker.neutralized).toBe(true);
  });
});
