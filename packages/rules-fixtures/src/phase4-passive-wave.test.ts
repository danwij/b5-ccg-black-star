import { describe, expect, it } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor, passiveSetup, passiveWaveNames, probePassiveWave, waveCard } from "./passive-wave-fixtures";

const setup = (name: string) => passiveSetup(waveCard(name));
const rating = (s: ReturnType<typeof setup>, ability: "diplomacy" | "psi" = "diplomacy") => currentAbility(s.engine.state, s.host, catalogMap().get(s.host.definitionId)!, ability, catalogMap());

describe("Passive wave: R1 Enhancements / Attacks / Damage / You; C20 C25 C48 C49", () => {
  it.each(passiveWaveNames)("%s executes its complete behavior through commands", (name) => { probePassiveWave(waveCard(name)); });

  it.each([0, 6, 7, 13, 14, 20, 21])("Diplomatic Channels uses completed groups at Babylon 5 influence %s", (influence) => {
    const s = setup("Diplomatic Channels"); s.engine.state.babylon5Influence = influence;
    expect(rating(s)).toBe(2 + Math.floor(influence / 7));
  });

  it("Diplomatic Channels uses effective influence and stops contributing when blanked or discarded", () => {
    const s = setup("Diplomatic Channels"); s.engine.state.babylon5Influence = 6;
    const upgrade = OWNER_POOL.find((card) => card.name === "Upgraded Defenses")!;
    injectCard(s.engine, HUMAN, upgrade, "support"); // continuous +4 gives effective B5 10
    expect(rating(s)).toBe(3);
    s.subject.suppressed = true; expect(rating(s)).toBe(1);
    s.subject.suppressed = false; s.subject.zone = "discard"; expect(rating(s)).toBe(1);
  });

  it.each(["Diplomatic Channels", "Merciless", "Life Pods"])("%s can enhance another faction and rejects a duplicate on the same host", (name) => {
    const s = setup(name);
    const foreignHost = name === "Life Pods" ? cards(s.engine.state, NARN, "fixture.narn.cruiser")[0] : cards(s.engine.state, NARN, "fixture.narn.ambassador")[0];
    foreignHost.zone = name === "Life Pods" ? "support" : "innerCircle"; foreignHost.neutralized = true;
    // Additional legal targets keep both attachment choices observable.
    for (let i = 0; i < 2; i++) injectCard(s.engine, HUMAN, catalogMap().get(name === "Life Pods" ? "fixture.human.cruiser" : "fixture.human.diplomat")!, "support");
    s.subject.zone = "discard";
    const first = injectCard(s.engine, HUMAN, waveCard(name), "hand"); s.sponsor.rotated = false;
    must(chooseAction(s.engine, HUMAN, `sponsor:${first.id}`));
    while (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(s.engine.state.pending?.options.some((option) => option.id === foreignHost.id)).toBe(true);
    must(play(s.engine, HUMAN, foreignHost.id));
    expect(first.attachedTo).toBe(foreignHost.id);
    const copy = injectCard(s.engine, HUMAN, waveCard(name), "hand"); s.sponsor.rotated = false;
    must(chooseAction(s.engine, HUMAN, `sponsor:${copy.id}`));
    while (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(s.engine.state.pending?.resume.flow).toBe("attach-enhancement");
    expect(s.engine.state.pending?.options.some((option) => option.id === foreignHost.id)).toBe(false);
    expect(play(s.engine, HUMAN, foreignHost.id).ok).toBe(false);
  });

  it.each(["Diplomatic Channels", "Merciless", "Life Pods"])("%s rejects a wrong host type", (name) => {
    const s = setup(name);
    for (let i = 0; i < 2; i++) injectCard(s.engine, HUMAN, catalogMap().get(name === "Life Pods" ? "fixture.human.cruiser" : "fixture.human.diplomat")!, "support");
    const copy = injectCard(s.engine, HUMAN, waveCard(name), "hand"); s.sponsor.rotated = false;
    must(chooseAction(s.engine, HUMAN, `sponsor:${copy.id}`));
    while (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    const wrong = cards(s.engine.state, HUMAN, name === "Life Pods" ? "fixture.human.ambassador" : "fixture.human.cruiser")[0];
    expect(play(s.engine, HUMAN, wrong.id).ok).toBe(false);
  });

  it.each([false, true])("Merciless modifies return damage before half damage and resistance; blanked=%s", (blanked) => {
    const s = setup("Merciless"); s.subject.suppressed = blanked;
    s.host.marks.shadow = 3; s.host.printedDelta.leadership = 30;
    const attacker = cards(s.engine.state, NARN, "fixture.narn.ambassador")[0]; attacker.rotated = false;
    attacker.halfDamageWhenAttackedUntilEot = true; attacker.attackDamageResistUntilEot = 1;
    const conflict = conflictFor(s.engine, s.host.id);
    must(chooseAction(s.engine, NARN, `attack:${attacker.id}:${s.host.id}:${conflict.id}`));
    expect(attacker.normalDamage).toBe(blanked ? 0 : 1);
  });

  it.each(["suppressed", "discard"])("Life Pods loses protection when its source is %s", (condition) => {
    const s = setup("Life Pods");
    if (condition === "suppressed") s.subject.suppressed = true; else s.subject.zone = "discard";
    const leader = cards(s.engine.state, HUMAN, "fixture.human.ambassador")[0]; leader.rotated = false;
    must(chooseAction(s.engine, HUMAN, `lead:${leader.id}:${s.host.id}`));
    const attacker = cards(s.engine.state, NARN, "fixture.narn.cruiser")[0]; attacker.zone = "support"; attacker.rotated = false; attacker.printedDelta.military = 50;
    const conflict = conflictFor(s.engine, s.host.id, "military");
    must(chooseAction(s.engine, NARN, `attack:${attacker.id}:${s.host.id}:${conflict.id}`));
    expect(leader.neutralized).toBe(true); expect(leader.severeDamage).toBe(0);
  });

  it("Life Pods also protects the leader from Heavy Losses' direct fleet neutralization", () => {
    const s = setup("Life Pods");
    const leader = cards(s.engine.state, HUMAN, "fixture.human.ambassador")[0]; leader.rotated = false;
    must(chooseAction(s.engine, HUMAN, `lead:${leader.id}:${s.host.id}`));
    s.host.printedDelta.military = -100;
    const conflict = conflictFor(s.engine, s.host.id, "military"); conflict.status = "resolved"; conflict.won = true;
    s.engine.state.phase = "resolution"; s.engine.state.substep = "aftermath";
    s.engine.state.resolutionQueue = [conflict.id]; s.engine.state.cursor = 0;
    const aftermath = injectCard(s.engine, HUMAN, waveCard("Heavy Losses"), "hand");
    s.engine.state.pending = { decisionId: "life-pods-heavy-losses", chooserSeat: HUMAN, kind: "aftermath", optional: false,
      visibility: "public", prompt: "Aftermath", publicPrompt: "Aftermath",
      options: [{ id: `aftermath:${aftermath.id}`, label: "Heavy Losses" }], min: 1, max: 1, resume: { flow: "aftermath" } };
    must(play(s.engine, HUMAN, `aftermath:${aftermath.id}`));
    expect(s.host.neutralized).toBe(true); expect(leader.neutralized).toBe(false);
  });

  it("Life Pods does not prevent direct damage from neutralizing the leader", () => {
    const s = setup("Life Pods");
    const leader = cards(s.engine.state, HUMAN, "fixture.human.ambassador")[0]; leader.rotated = false;
    must(chooseAction(s.engine, HUMAN, `lead:${leader.id}:${s.host.id}`));
    const event = injectCard(s.engine, NARN, catalogMap().get("fixture.event.direct-damage-five")!, "hand");
    must(chooseAction(s.engine, NARN, `play:${event.id}`));
    if (s.engine.state.pending?.kind === "target") must(play(s.engine, NARN, leader.id));
    expect(leader.neutralized).toBe(true);
  });

  it("Cynthia & Rosa retain abilities below threshold, lose the exception when blanked, and neutralize normally", () => {
    const s = setup("Cynthia & Rosa"); const def = waveCard("Cynthia & Rosa");
    s.subject.normalDamage = 4;
    expect(currentAbility(s.engine.state, s.subject, def, "diplomacy", catalogMap())).toBe(1);
    expect(currentAbility(s.engine.state, s.subject, def, "psi", catalogMap())).toBe(5);
    s.subject.suppressed = true;
    expect(currentAbility(s.engine.state, s.subject, def, "psi", catalogMap())).toBe(1);
    s.subject.suppressed = false;
    const attacker = cards(s.engine.state, NARN, "fixture.narn.ambassador")[0]; attacker.rotated = false;
    const conflict = conflictFor(s.engine, s.subject.id);
    must(chooseAction(s.engine, NARN, `attack:${attacker.id}:${s.subject.id}:${conflict.id}`));
    expect(s.subject.neutralized).toBe(true);
    expect(currentAbility(s.engine.state, s.subject, def, "psi", catalogMap())).toBe(0);
  });

  it.each(["own", "faction", "card", "blank"])("David may participate when permitted by %s", (mode) => {
    const s = setup("David");
    const target = cards(s.engine.state, NARN, "fixture.narn.ambassador")[0];
    const conflict = conflictFor(s.engine, target.id); conflict.initiatorSeat = NARN;
    if (mode === "own") conflict.initiatorSeat = HUMAN;
    if (mode === "faction") conflict.targetFactionSeat = HUMAN;
    if (mode === "card") conflict.targetCardId = s.sponsor.id;
    if (mode === "blank") s.subject.suppressed = true;
    must(chooseAction(s.engine, HUMAN, `oppose:${s.subject.id}:${conflict.id}`));
    expect(s.subject.rotated).toBe(true);
  });

  it("David cannot attack in an unrelated conflict", () => {
    const s = setup("David"); const target = cards(s.engine.state, NARN, "fixture.narn.ambassador")[0];
    const conflict = conflictFor(s.engine, target.id); conflict.initiatorSeat = NARN;
    expect(chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${target.id}:${conflict.id}`).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });

  it("David cannot join an unrelated conflict by leading its participating fleet", () => {
    const s = setup("David"); s.subject.printedDelta.leadership = 3;
    const fleet = cards(s.engine.state, HUMAN, "fixture.human.cruiser")[0]; fleet.zone = "support";
    const conflict = conflictFor(s.engine, fleet.id, "military"); conflict.initiatorSeat = NARN;
    expect(chooseAction(s.engine, HUMAN, `lead:${s.subject.id}:${fleet.id}`).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].leaderOf).toBeNull();
  });

  it("David's led fleet cannot carry him into an unrelated conflict", () => {
    const s = setup("David"); s.subject.printedDelta.leadership = 3;
    const fleet = cards(s.engine.state, HUMAN, "fixture.human.cruiser")[0]; fleet.zone = "support";
    must(chooseAction(s.engine, HUMAN, `lead:${s.subject.id}:${fleet.id}`));
    const target = cards(s.engine.state, NARN, "fixture.narn.cruiser")[0]; target.zone = "support";
    const conflict = conflictFor(s.engine, target.id, "military"); conflict.initiatorSeat = NARN;
    expect(chooseAction(s.engine, HUMAN, `support:${fleet.id}:${conflict.id}`).ok).toBe(false);
  });

  it("Life Pods survives snapshot/restore without becoming a lingering host flag", () => {
    const s = setup("Life Pods"); const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    s.engine.restore(snapshot);
    expect(s.engine.state.instances[s.subject.id].attachedTo).toBe(s.host.id);
    s.engine.state.instances[s.subject.id].zone = "discard";
    const leader = s.engine.state.instances[s.sponsor.id]; leader.rotated = false;
    must(chooseAction(s.engine, HUMAN, `lead:${leader.id}:${s.host.id}`));
    const attacker = cards(s.engine.state, NARN, "fixture.narn.cruiser")[0]; attacker.zone = "support"; attacker.printedDelta.military = 50;
    const conflict = conflictFor(s.engine, s.host.id, "military");
    must(chooseAction(s.engine, NARN, `attack:${attacker.id}:${s.host.id}:${conflict.id}`));
    expect(s.engine.state.instances[leader.id].neutralized).toBe(true);
  });
});
