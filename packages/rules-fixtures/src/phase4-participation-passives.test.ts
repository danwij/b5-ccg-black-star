import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { powerOf } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { participationPassiveIds, participationCard, participationSetup as setup, initiatePsi, probeParticipationPassive } from "./participation-passive-fixtures";

const commitment = (instanceId: string, role: "support" | "oppose" | "attack" | "leader", ability: "military" | "diplomacy" = "diplomacy") => ({ instanceId, seatId: NARN, sideSeat: NARN, role, sourceAbility: ability, asAbility: ability });
describe("Participation passives: R1 Participants / Supporting, R2 1999-03-16 and 2000-07-05", () => {
  it.each(participationPassiveIds)("%s enters by its legal route and executes its complete printed behavior", (id) => { probeParticipationPassive(participationCard(id)); });

  it.each(["support", "oppose"] as const)("Third Battle Fleet needs a preceding fleet in the same role: %s", (role) => {
    const s = setup("owner:1526"); const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    const conflict = conflictFor(s.engine, peer.id, "military"); conflict.commitments = [];
    expect(chooseAction(s.engine, HUMAN, `${role}:${s.subject.id}:${conflict.id}`).ok).toBe(false);
    s.engine.state.conflicts[0].commitments = [commitment(peer.id, role === "support" ? "oppose" : "support", "military")];
    expect(chooseAction(s.engine, HUMAN, `${role}:${s.subject.id}:${conflict.id}`).ok).toBe(false);
    s.engine.state.conflicts[0].commitments = [commitment(peer.id, role, "military")];
    must(chooseAction(s.engine, HUMAN, `${role}:${s.subject.id}:${conflict.id}`));
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(true);
  });

  it("a prior fleet attacker does not unlock Third Battle Fleet's support, but blanking removes its restriction", () => {
    const s = setup("owner:1526"); const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    const conflict = conflictFor(s.engine, peer.id, "military"); conflict.commitments[0].role = "attack";
    expect(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`).ok).toBe(false);
    s.engine.state.instances[s.subject.id].suppressed = true;
    must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`));
  });

  it("a departed fleet no longer supplies Third Battle Fleet's same-role requirement", () => {
    const s = setup("owner:1526"); const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    const conflict = conflictFor(s.engine, peer.id, "military"); conflict.commitments[0].role = "support"; peer.zone = "discard";
    expect(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`).ok).toBe(false);
  });

  it.each(["support", "oppose", "attack", "leader"] as const)("Bester accepts another character's prior participation by %s", (role) => {
    const s = setup("owner:128"); const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    const conflict = conflictFor(s.engine, peer.id); conflict.commitments[0].role = role;
    must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`)); expect(s.subject.rotated).toBe(true);
  });

  it("Bester cannot be the first character supporting his own conflict; fleets do not qualify", () => {
    const s = setup("owner:128"); const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    const conflict = conflictFor(s.engine, peer.id);
    expect(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
    s.engine.state.instances[s.subject.id].suppressed = true;
    must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`));
  });

  it.each(["foreign-support", "oppose"])("Bester's condition does not prohibit %s", (mode) => {
    const s = setup("owner:128"); const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    const conflict = conflictFor(s.engine, peer.id); conflict.commitments = [];
    if (mode === "foreign-support") conflict.initiatorSeat = NARN;
    must(chooseAction(s.engine, HUMAN, `${mode === "oppose" ? "oppose" : "support"}:${s.subject.id}:${conflict.id}`));
  });

  it("Telepath Recruit gives fixed automatic support without participating, persisting after departure", () => {
    const s = setup("owner:1460"); const conflict = initiatePsi(s); s.subject.zone = "discard";
    (s.engine as unknown as { scoreConflict(entry: typeof conflict): void }).scoreConflict(conflict);
    expect(conflict.support).toBe(1); expect(conflict.won).toBe(true); expect(conflict.contested).toBe(false); expect(conflict.commitments).toHaveLength(0);
  });

  it.each(["blanked", "departed", "enemy"])("Telepath Recruit must qualify at initiation: %s", (mode) => {
    const s = setup("owner:1460");
    if (mode === "blanked") s.subject.suppressed = true;
    if (mode === "departed") s.subject.zone = "discard";
    if (mode === "enemy") s.subject.controllerSeat = NARN;
    const conflict = initiatePsi(s); expect(conflict.initiationAutomaticSupport).toBe(0);
  });

  it("multiple Recruits stack, including a neutralized Recruit whose text still applies", () => {
    const s = setup("owner:1460"); const second = injectCard(s.engine, HUMAN, s.definition, "support"); second.neutralized = true;
    const conflict = initiatePsi(s); expect(conflict.initiationAutomaticSupport).toBe(2);
    const third = injectCard(s.engine, HUMAN, s.definition, "support");
    (s.engine as unknown as { applyInitiationSupport(entry: typeof conflict): void }).applyInitiationSupport(conflict);
    expect(conflict.initiationAutomaticSupport).toBe(2); expect(third.rotated).toBe(false);
  });

  it("initiation support belongs to the initiator's side of a multi-side conflict", () => {
    const s = setup("owner:1460"); const conflict = initiatePsi(s); conflict.multiSide = true;
    (s.engine as unknown as { scoreConflict(entry: typeof conflict): void }).scoreConflict(conflict);
    expect(conflict.sides[HUMAN]).toBe(1); expect(conflict.won).toBe(true);
  });

  it("Virini affects Centauri supporting-row characters in every faction, even nonparticipants", () => {
    const s = setup("owner:923"); const def = catalogMap().get("fixture.centauri.diplomat")!;
    const peer = injectCard(s.engine, NARN, def, "support"); peer.printedDelta.intrigue = 3;
    const base = (def.printedAbilities.intrigue ?? 0) + 3;
    const rating = () => currentAbility(s.engine.state, peer, def, "intrigue", catalogMap());
    expect(rating()).toBe(base - 1);
    peer.zone = "innerCircle"; expect(rating()).toBe(base);
    peer.zone = "support"; s.subject.rotated = true; expect(rating()).toBe(base);
    s.subject.rotated = false; s.subject.neutralized = true; expect(rating()).toBe(base);
  });

  it.each(["blanked", "departed"])("Virini's aura stops when the source is %s", (mode) => {
    const s = setup("owner:923"); const def = catalogMap().get("fixture.centauri.diplomat")!;
    const peer = injectCard(s.engine, NARN, def, "support"); peer.printedDelta.intrigue = 3;
    if (mode === "blanked") s.subject.suppressed = true; else s.subject.zone = "discard";
    expect(currentAbility(s.engine.state, peer, def, "intrigue", catalogMap())).toBe((def.printedAbilities.intrigue ?? 0) + 3);
  });

  it("Virini can neutralize a damaged Adira when her reduced capacity reaches damage", () => {
    const s = setup("owner:923"); const def = participationCard("owner:33");
    const peer = injectCard(s.engine, NARN, def, "support"); peer.normalDamage = 2;
    must(chooseAction(s.engine, HUMAN, "pass"));
    expect(peer.neutralized).toBe(true); expect(peer.severeDamage).toBe(0);
  });

  it("Urza applies completed groups of Centauri faction marks, independent of his controller and neutralization", () => {
    const s = setup("owner:1608"); const seat = factionOf(s.engine, NARN); seat.race = "Centauri";
    const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    peer.marks.shadow = 2; expect(powerOf(seat, s.engine.state, catalogMap())).toBe(seat.influenceRating);
    peer.marks.shadow = 5; expect(powerOf(seat, s.engine.state, catalogMap())).toBe(seat.influenceRating - 1);
    s.subject.neutralized = true; peer.marks.shadow = 6; expect(powerOf(seat, s.engine.state, catalogMap())).toBe(seat.influenceRating - 2);
    expect(seat.influenceRating).toBe(4);
  });

  it.each(["blanked", "departed"])("Urza's power penalty stops when he is %s", (mode) => {
    const s = setup("owner:1608"); s.sponsor.marks.shadow = 9;
    if (mode === "blanked") s.subject.suppressed = true; else s.subject.zone = "discard";
    expect(powerOf(factionOf(s.engine, HUMAN), s.engine.state, catalogMap())).toBe(50);
  });

  it("Urza does not count offboard marks or penalize another race", () => {
    const s = setup("owner:1608"); const peer = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "hand"); peer.marks.shadow = 9;
    expect(powerOf(factionOf(s.engine, HUMAN), s.engine.state, catalogMap())).toBe(50);
    s.sponsor.marks.shadow = 9; factionOf(s.engine, HUMAN).race = "Human";
    expect(powerOf(factionOf(s.engine, HUMAN), s.engine.state, catalogMap())).toBe(50);
  });

  it("Urza's penalty is reflected in recipient projections and the victory checkpoint without lowering influence", () => {
    const s = setup("owner:1608"); const seat = factionOf(s.engine, HUMAN); seat.influenceRating = 20;
    s.sponsor.marks.shadow = 3;
    expect(s.engine.project(HUMAN).factions.find((entry) => entry.seatId === HUMAN)?.power).toBe(19);
    (s.engine as unknown as { checkVictory(): void }).checkVictory();
    expect(s.engine.state.winners).toHaveLength(0); expect(seat.influenceRating).toBe(20);
    s.subject.zone = "discard";
    (s.engine as unknown as { checkVictory(): void }).checkVictory();
    expect(s.engine.state.winners.some((entry) => entry.seatId === HUMAN)).toBe(true);
  });

  it("automatic initiation support applies to generated Psi conflicts as well as declared cards", () => {
    const s = setup("owner:1460");
    const kernel = s.engine as unknown as { applyOps(actor: string, source: typeof s.subject, ops: Array<{ op: "generateConflict"; conflictType: string }>, targets: string[]): void };
    kernel.applyOps(HUMAN, s.subject, [{ op: "generateConflict", conflictType: "psi" }], []);
    const conflict = s.engine.state.conflicts[s.engine.state.conflicts.length - 1];
    expect(conflict.status).toBe("initiated"); expect(conflict.initiationAutomaticSupport).toBe(1);
    kernel.applyOps(HUMAN, s.subject, [{ op: "generateConflict", conflictType: "intrigue" }], []);
    expect(s.engine.state.conflicts[s.engine.state.conflicts.length - 1].initiationAutomaticSupport).toBe(0);
  });

  it("Bester's prior-character requirement survives a prior character leaving after participation", () => {
    const s = setup("owner:128"); const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    const conflict = conflictFor(s.engine, peer.id); peer.zone = "discard";
    must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`));
    expect(s.subject.rotated).toBe(true);
  });

  it("Recruit initiation and passive aura state replay deterministically from a snapshot", () => {
    const s = setup("owner:1460"); const snapshot = s.engine.snapshot();
    const conflict = initiatePsi(s); const expected = conflict.initiationAutomaticSupport;
    s.engine.restore(snapshot); const replay = initiatePsi(s);
    expect(replay.initiationAutomaticSupport).toBe(expected); expect(replay.commitments).toHaveLength(0);
  });
});
