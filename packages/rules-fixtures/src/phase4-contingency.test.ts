import { describe, expect, it } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import type { MatchState } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";

const RULESET = "published-original-v1";

function ownerCard(name: string) {
  const face = OWNER_POOL.find((card) => card.name === name);
  if (!face) throw new Error(`${name} missing from owner pool`);
  return face;
}

function diplomacyConflict(engine: ReturnType<typeof startAction>, humanId: string, narnId: string, conflictId: string) {
  const conflict: MatchState["conflicts"][number] = {
    id: conflictId,
    revealedCardId: null,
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

// R1 Contingency Cards: optional reveal may alter the attack in progress.
// C28: different contingencies may share an occurrence; C48: round fractions up.
function preAttackFixture(name: string, options: { fleet?: boolean; psiAttack?: boolean; weapon?: boolean; tension?: number } = {}) {
  const engine = startAction();
  const attacker = options.fleet
    ? injectCard(engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support")
    : cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
  const target = options.fleet
    ? injectCard(engine, NARN, catalogMap().get("fixture.human.cruiser")!, "support")
    : injectCard(engine, NARN, catalogMap().get("fixture.minbari.ambassador")!, "innerCircle");
  attacker.faceDown = target.faceDown = false;
  attacker.rotated = false;
  attacker.printedDelta.diplomacy = 3; // 4 outgoing before modifiers
  attacker.printedDelta.psi = 4;
  attacker.printedDelta.leadership = 30; // keep attacker alive to inspect normal damage
  target.printedDelta.psi = 4; // Psi 5; half rounds up to 3
  const host = name === "Improvised Weapon" ? attacker : target;
  const contingency = injectCard(engine, host.controllerSeat, ownerCard(name), "support");
  contingency.faceDown = true;
  contingency.attachedTo = host.id;
  if (options.weapon) {
    const weapon = OWNER_POOL.find((card) => card.primaryType === "enhancement" && card.boldTraits.some((trait) => /^weapon\.?$/i.test(trait)))!;
    const attached = injectCard(engine, HUMAN, weapon, "support");
    attached.attachedTo = attacker.id;
  }
  engine.state.tensions["Human->Narn"] = options.tension ?? 2;
  const conflict = diplomacyConflict(engine, attacker.id, target.id, "pre-attack-test");
  const ability = options.fleet ? "military" : options.psiAttack ? "psi" : "diplomacy";
  if (options.fleet) conflict.type = "military";
  if (options.psiAttack) conflict.type = "psi";
  for (const commitment of conflict.commitments) {
    commitment.sourceAbility = ability as typeof commitment.sourceAbility;
    commitment.asAbility = ability as typeof commitment.asAbility;
  }
  const attack = `attack:${attacker.id}:${target.id}:${conflict.id}`;
  engine.state.pending = {
    decisionId: "pre-attack-action", chooserSeat: HUMAN, kind: "action", optional: false,
    visibility: "public", prompt: "Action", publicPrompt: "Action",
    options: [{ id: attack, label: "Attack" }], min: 1, max: 1, resume: { flow: "action" },
  };
  return { engine, attacker, target, contingency, attack, conflict };
}

function settleAttack(engine: ReturnType<typeof startAction>, reveal = true) {
  for (let guard = 0; guard < 30 && engine.state.pending?.kind === "response"; guard++) {
    const pending = engine.state.pending!;
    const option = reveal ? pending.options.find((entry) => entry.id.startsWith("reveal:"))?.id : undefined;
    must(play(engine, pending.chooserSeat, option ?? "decline"));
  }
  expect(engine.state.pending?.kind).not.toBe("response");
}

describe("Pre-damage attack contingencies (R1 / C28 / C48)", () => {
  it.each(["Danger Sense", "Why Are You Hitting Me?"])("%s prevents both halves but preserves rotation and participation", (name) => {
    const { engine, attacker, target, contingency, attack, conflict } = preAttackFixture(name);
    must(play(engine, HUMAN, attack));
    expect(attacker.rotated).toBe(true);
    expect(target.normalDamage).toBe(0);
    expect(engine.state.pending?.resume.trigger).toBe("preAttack");
    settleAttack(engine);
    expect(attacker.normalDamage).toBe(0);
    expect(target.normalDamage).toBe(0);
    expect(target.neutralized).toBe(false);
    expect(conflict.commitments.filter((entry) => entry.instanceId === attacker.id && entry.role === "attack")).toHaveLength(1);
    expect(contingency.zone).toBe("discard");
    expect(engine.state.attackContext).toBeNull();
  });

  it("Danger Sense may be declined, leaving the contingency face down and applying simultaneous damage", () => {
    const { engine, attacker, target, contingency, attack } = preAttackFixture("Danger Sense");
    must(play(engine, HUMAN, attack));
    settleAttack(engine, false);
    expect(target.normalDamage).toBe(4);
    expect(attacker.normalDamage).toBe(2);
    expect(contingency.faceDown).toBe(true);
  });

  it("Improvised Weapon adds two only to this attack and composes with Strife", () => {
    const { engine, attacker, target, attack, contingency } = preAttackFixture("Improvised Weapon");
    target.printedDelta.leadership = 30;
    attacker.marks.strife = 1;
    must(play(engine, HUMAN, attack));
    settleAttack(engine);
    expect(target.normalDamage).toBe(8); // 4 + 2 Strife + 2 weapon
    expect(attacker.normalDamage).toBe(2);
    expect(attacker.attackOutgoingBonusUntilEot ?? 0).toBe(0);
    expect(contingency.zone).toBe("discard");
  });

  it("Improvised Weapon cannot reveal when a Weapon enhancement is attached", () => {
    const { engine, contingency, attack } = preAttackFixture("Improvised Weapon", { weapon: true });
    must(play(engine, HUMAN, attack));
    settleAttack(engine);
    expect(contingency.faceDown).toBe(true);
  });

  it("Telepathic Revenge rounds half current Psi up and adds Doom before damage", () => {
    const { engine, attacker, target, attack, contingency } = preAttackFixture("Telepathic Revenge");
    must(play(engine, HUMAN, attack));
    settleAttack(engine);
    expect(attacker.marks.doom).toBe(1);
    expect(attacker.normalDamage).toBe(5); // Dip 2 + ceil(Psi 5 / 2)
    expect(target.normalDamage).toBe(4);
    expect(contingency.zone).toBe("discard");
  });

  it("Telepathic Revenge cannot reveal during a Psi attack", () => {
    const { engine, attacker, contingency, attack } = preAttackFixture("Telepathic Revenge", { psiAttack: true });
    must(play(engine, HUMAN, attack));
    settleAttack(engine);
    expect(attacker.marks.doom ?? 0).toBe(0);
    expect(contingency.faceDown).toBe(true);
  });

  it("Why Are You Hitting Me? checks directed attacker-race tension", () => {
    const { engine, contingency, attack } = preAttackFixture("Why Are You Hitting Me?", { tension: 3 });
    must(play(engine, HUMAN, attack));
    settleAttack(engine);
    expect(contingency.faceDown).toBe(true);
  });

  it("Entrap replaces attack bonuses with printed Military minus normal damage", () => {
    const { engine, attacker, target, contingency, attack } = preAttackFixture("Entrap", { fleet: true });
    attacker.normalDamage = 1;
    attacker.printedDelta.military = 8;
    attacker.marks.strife = 2;
    target.printedDelta.military = 30;
    const printed = catalogMap().get(attacker.definitionId)!.printedAbilities.military!;
    must(play(engine, HUMAN, attack));
    settleAttack(engine);
    expect(target.normalDamage).toBe(printed - 1);
    expect(contingency.zone).toBe("discard");
  });

  it("different contingencies may reveal on the same host, but duplicate copies may not (C28)", () => {
    const { engine, target, attacker, attack } = preAttackFixture("Danger Sense");
    const duplicate = injectCard(engine, NARN, ownerCard("Danger Sense"), "support");
    duplicate.faceDown = true;
    duplicate.attachedTo = target.id;
    const revenge = injectCard(engine, NARN, ownerCard("Telepathic Revenge"), "support");
    revenge.faceDown = true;
    revenge.attachedTo = target.id;
    must(play(engine, HUMAN, attack));
    settleAttack(engine);
    expect(duplicate.faceDown).toBe(true);
    expect(revenge.zone).toBe("discard");
    expect(attacker.marks.doom).toBe(1);
    expect(attacker.normalDamage).toBe(0);
    expect(target.normalDamage).toBe(0);
  });

  it("attack bonuses pass through half damage and resistance", () => {
    const { engine, target, attack } = preAttackFixture("Improvised Weapon");
    target.halfDamageWhenAttackedUntilEot = true;
    target.attackDamageResistUntilEot = 1;
    must(play(engine, HUMAN, attack));
    settleAttack(engine);
    expect(target.normalDamage).toBe(2); // ceil((4 + 2) / 2) - 1
  });

  it("Telepathic Revenge extra return damage is resisted as attack damage", () => {
    const { engine, attacker, attack } = preAttackFixture("Telepathic Revenge");
    attacker.attackDamageResistUntilEot = 2;
    must(play(engine, HUMAN, attack));
    settleAttack(engine);
    expect(attacker.normalDamage).toBe(3);
  });

  it.each(["Danger Sense", "Telepathic Revenge", "Why Are You Hitting Me?", "Improvised Weapon", "Entrap"])("%s rejects an illegal host without altering the contingency", (name) => {
    const { engine, contingency } = preAttackFixture(name);
    const actor = contingency.controllerSeat;
    contingency.zone = "hand";
    contingency.attachedTo = null;
    // Two legal teeps prevent auto-selection and keep the host decision observable.
    injectCard(engine, actor, catalogMap().get("fixture.minbari.ambassador")!, "innerCircle");
    injectCard(engine, actor, catalogMap().get("fixture.minbari.ambassador")!, "innerCircle");
    const illegal = name === "Entrap" || name === "Danger Sense" || name === "Telepathic Revenge"
      ? cards(engine.state, actor, actor === HUMAN ? "fixture.human.ambassador" : "fixture.narn.ambassador")[0]
      : injectCard(engine, actor, catalogMap().get("fixture.human.cruiser")!, "support");
    // Entrap also needs more than one legal fleet to expose the chooser.
    if (name === "Entrap") {
      injectCard(engine, actor, catalogMap().get("fixture.human.cruiser")!, "support");
      injectCard(engine, actor, catalogMap().get("fixture.human.cruiser")!, "support");
    }
    engine.state.pending = {
      decisionId: "illegal-host-action", chooserSeat: actor, kind: "action", optional: false,
      visibility: "public", prompt: "Place", publicPrompt: "Place",
      options: [{ id: `place:${contingency.id}`, label: "Place" }], min: 1, max: 1, resume: { flow: "action" },
    };
    must(play(engine, actor, `place:${contingency.id}`));
    expect(engine.state.pending?.resume.flow).toBe("attach-contingency");
    expect(engine.state.pending?.options.some((option) => option.id === illegal.id)).toBe(false);
    expect(play(engine, actor, illegal.id).ok).toBe(false);
    expect(engine.state.instances[contingency.id].attachedTo).toBeNull();
  });

  it("pending attack reactions survive snapshot/restore", () => {
    const { engine, attacker, target, attack } = preAttackFixture("Danger Sense");
    must(play(engine, HUMAN, attack));
    const snapshot = JSON.parse(JSON.stringify(engine.snapshot()));
    settleAttack(engine);
    const expected = [engine.state.instances[attacker.id].normalDamage, engine.state.instances[target.id].normalDamage];
    engine.restore(snapshot);
    settleAttack(engine);
    expect([engine.state.instances[attacker.id].normalDamage, engine.state.instances[target.id].normalDamage]).toEqual(expected);
    expect(engine.state.attackContext).toBeNull();
  });
});
