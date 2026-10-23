import {ignoresNormalDamage} from "../../engine-kernel/src/action-lifetime";
import { describe, expect, it } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { utilityCharacterIds, utilityCard, utilitySetup as setup, promoteUtility, unrestIncrease, useUtility, probeUtilityCharacter } from "./utility-character-fixtures";
const expire = (s: ReturnType<typeof setup>) => (s.engine as unknown as { expireEndOfTurn(): void }).expireEndOfTurn();
const ready = (s: ReturnType<typeof setup>) => (s.engine as unknown as { beginReady(): void }).beginReady();

describe("Utility characters: R1 activation, sustain, marks, building; R2 Katz / Valo", () => {
  it.each(utilityCharacterIds)("%s completes its printed behavior via command choices", (id) => { probeUtilityCharacter(utilityCard(id)); });

  it("Lord Valo exposes a real mark choice and pays both rotations only at resolution", () => {
    const s = setup("owner:828");
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    expect(s.engine.state.pending?.resume.flow).toBe("activate-purge-mark");
    expect(s.engine.state.pending?.options.map((option) => option.id).sort()).toEqual(["doom", "shadow"]);
    expect(s.subject.rotated).toBe(false); expect(s.peer.rotated).toBe(false);
    must(play(s.engine, HUMAN, "doom"));
    expect(s.peer.marks).toEqual({ shadow: 1, doom: 0 }); expect(s.subject.rotated).toBe(true); expect(s.peer.rotated).toBe(true);
  });

  it.each(["enemy", "rotated", "neutralized", "empty", "self"])("Lord Valo rejects an illegal payment target: %s", (mode) => {
    const s = setup("owner:828");
    if (mode === "enemy") s.peer.controllerSeat = NARN;
    if (mode === "rotated") s.peer.rotated = true;
    if (mode === "neutralized") s.peer.neutralized = true;
    if (mode === "empty") s.peer.marks = {};
    if (mode === "self") { s.peer.marks = {}; s.subject.marks.doom = 1; }
    expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });

  it("Lord Valo honors Ulkesh's purge prohibition without hiding other marks", () => {
    const s = setup("owner:828"); s.peer.marks = { vorlon: 1, doom: 1, shadow: 1 };
    const ulkesh = injectCard(s.engine, NARN, OWNER_POOL.find((card) => card.name === "Ulkesh Kosh")!, "support"); ulkesh.neutralized = true;
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    expect(s.engine.state.pending?.options.map((option) => option.id)).toEqual(["doom", "shadow"]);
    must(play(s.engine, HUMAN, "doom")); expect(s.peer.marks.vorlon).toBe(1);
  });

  it("Valo rechecks both payment cards and mark existence after a serialized choice", () => {
    const s = setup("owner:828"); must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    const snapshot = s.engine.snapshot(); s.peer.rotated = true;
    expect(play(s.engine, HUMAN, "shadow").ok).toBe(false); expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
    s.engine.restore(snapshot); s.engine.state.instances[s.peer.id].marks.shadow = 0;
    expect(play(s.engine, HUMAN, "shadow").ok).toBe(false);
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, "shadow"));
    expect(s.engine.state.instances[s.peer.id].marks.shadow).toBe(0);
  });

  it("R2 Lord Valo can remove a Shadow character's last actual mark, including a printed starting mark", () => {
    const s = setup("owner:828"); s.peer.marks = {};
    const definition = OWNER_POOL.find((card) => card.primaryType === "character" && card.printedRace === "Shadow" && card.printedMarks.shadow === 1)!;
    const shadow = injectCard(s.engine, HUMAN, definition, "support"); shadow.marks = {};
    useUtility(s, shadow.id);
    const kernel = s.engine as unknown as { markTotal(card: typeof shadow, mark: "shadow"): number; factionHasMark(seat: ReturnType<typeof factionOf>, mark: "shadow"): boolean };
    expect(kernel.markTotal(shadow, "shadow")).toBe(0);
    expect(kernel.factionHasMark(factionOf(s.engine, HUMAN), "shadow")).toBe(false);
  });

  it("ISN Reporter lowers a chosen increased rating by one, rather than undoing a whole increase", () => {
    const s = setup("owner:672"); unrestIncrease(s, NARN, 3); unrestIncrease(s, HUMAN, 1);
    const before = factionOf(s.engine, HUMAN).appliedInfluence;
    useUtility(s, s.sponsor.id);
    expect(factionOf(s.engine, HUMAN).unrest).toBe(1); expect(factionOf(s.engine, NARN).unrest).toBe(4);
    expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(7);
  });

  it.each(["none", "old-turn", "reversed", "before-action", "unaffordable"])("ISN Reporter rejects an ineligible window/payment: %s", (mode) => {
    const s = setup("owner:672");
    if (mode !== "none") unrestIncrease(s);
    const change = s.engine.state.changeLog[s.engine.state.changeLog.length - 1];
    if (mode === "old-turn") change.turn = s.engine.state.turn - 1;
    if (mode === "reversed") change.reversed = true;
    if (mode === "before-action") change.sequence = factionOf(s.engine, HUMAN).lastSubstantiveSequence;
    if (mode === "unaffordable") factionOf(s.engine, HUMAN).influenceRating = factionOf(s.engine, HUMAN).appliedInfluence + 6;
    expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });

  it("Katz preserves full abilities and normal damage until end-of-turn neutralization", () => {
    const s = setup("owner:747"); useUtility(s); s.peer.normalDamage = 10;
    const base = Math.max(...Object.values(s.peerDef.printedAbilities));
    expect(currentAbility(s.engine.state, s.peer, s.peerDef, "diplomacy", catalogMap())).toBe(s.peerDef.printedAbilities.diplomacy);
    (s.engine as unknown as { checkNeutralization(card: typeof s.peer): void }).checkNeutralization(s.peer);
    expect(s.peer.neutralized).toBe(false); expect(s.peer.normalDamage).toBe(10);
    s.subject.zone = "discard"; expire(s);
    expect(s.peer.neutralized).toBe(true); expect(s.peer.severeDamage).toBe(10 - base);
  });

  it.each(["normal", "severe", "wrong-race"])("Katz cannot target an ineligible character: %s", (mode) => {
    const s = setup("owner:747", mode === "wrong-race" ? catalogMap().get("fixture.human.diplomat")! : undefined);
    if (mode === "normal") s.peer.normalDamage = 1;
    if (mode === "severe") s.peer.severeDamage = 1;
    // Keep a second legal Minbari so the server presents a selection rather than auto-selecting Katz.
    injectCard(s.engine, HUMAN, catalogMap().get("fixture.minbari.diplomat")!, "support");
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    expect(s.engine.state.pending?.options.some((option) => option.id === s.peer.id)).toBe(false);
    expect(play(s.engine, HUMAN, s.peer.id).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });

  it("Katz does not prevent explicit forced neutralization and does not survive recipient re-entry", () => {
    const s = setup("owner:747"); useUtility(s);
    (s.engine as unknown as { markNeutralized(card: typeof s.peer): void }).markNeutralized(s.peer);
    expect(s.peer.neutralized).toBe(true);
    (s.engine as unknown as { enterPlay(card: typeof s.peer, zone: "support", actor: string, method: "putIntoPlay"): void }).enterPlay(s.peer, "support", HUMAN, "putIntoPlay");
    expect(ignoresNormalDamage(s.engine.state,s.peer)).toBe(false);
  });

  it("Katz resumes target selection from a snapshot and rechecks damage before committing", () => {
    const s = setup("owner:747"); must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    const snapshot = s.engine.snapshot(); s.peer.normalDamage = 1;
    expect(play(s.engine, HUMAN, s.peer.id).ok).toBe(false);
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, s.peer.id));
    expect(ignoresNormalDamage(s.engine.state,s.engine.state.instances[s.peer.id])).toBe(true);
  });

  it.each(["normal", "severe"])("Ambitious Captain cannot sustain leadership of a fleet with %s damage", (damage) => {
    const s = setup("owner:70"); promoteUtility(s);
    const fleet = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support");
    must(chooseAction(s.engine, HUMAN, `lead:${s.subject.id}:${fleet.id}`));
    if (damage === "normal") fleet.normalDamage = 1; else fleet.severeDamage = 1;
    ready(s); expect(s.subject.rotated).toBe(false); expect(s.subject.sustainLeadership).toBe(false);
  });

  it("a healthy fleet permits sustain, but stale damage invalidates the offered choice", () => {
    const s = setup("owner:70"); promoteUtility(s);
    const fleet = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support");
    must(chooseAction(s.engine, HUMAN, `lead:${s.subject.id}:${fleet.id}`)); ready(s);
    expect(s.engine.state.pending?.kind).toBe("sustain"); const snapshot = s.engine.snapshot();
    fleet.normalDamage = 1; expect(play(s.engine, HUMAN, `sustain:${s.subject.id}`).ok).toBe(false);
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, `sustain:${s.subject.id}`));
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(true);
  });

  it("blanking Ambitious Captain removes only his sustain restriction", () => {
    const s = setup("owner:70"); promoteUtility(s);
    const fleet = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support");
    must(chooseAction(s.engine, HUMAN, `lead:${s.subject.id}:${fleet.id}`)); fleet.normalDamage = 1; s.subject.suppressed = true;
    ready(s); expect(s.engine.state.pending?.options.some((option) => option.id === `sustain:${s.subject.id}`)).toBe(true);
  });

  it.each([5, 6])("Miziri's separate influence gain uses her rating before building: %s", (rating) => {
    const s = setup("owner:930"); promoteUtility(s);
    factionOf(s.engine, HUMAN).influenceRating = rating; factionOf(s.engine, HUMAN).appliedInfluence = 0; s.sponsor.rotated = false;
    must(chooseAction(s.engine, HUMAN, "build")); expect(s.engine.state.pending?.resume.flow).toBe("build-pick");
    must(play(s.engine, HUMAN, s.subject.id));
    expect(factionOf(s.engine, HUMAN).influenceRating).toBe(rating + (rating <= 5 ? 2 : 1));
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(3);
  });

  it("choosing a different builder does not award Miziri's bonus", () => {
    const s = setup("owner:930"); promoteUtility(s); s.sponsor.rotated = false;
    factionOf(s.engine, HUMAN).influenceRating = 5; factionOf(s.engine, HUMAN).appliedInfluence = 0;
    must(chooseAction(s.engine, HUMAN, "build")); must(play(s.engine, HUMAN, s.sponsor.id));
    expect(factionOf(s.engine, HUMAN).influenceRating).toBe(6); expect(s.subject.rotated).toBe(false);
  });

  it("builder selection resumes from a snapshot and rechecks readiness before charging", () => {
    const s = setup("owner:930"); promoteUtility(s); s.sponsor.rotated = false;
    factionOf(s.engine, HUMAN).influenceRating = 5; factionOf(s.engine, HUMAN).appliedInfluence = 0;
    must(chooseAction(s.engine, HUMAN, "build")); const snapshot = s.engine.snapshot();
    s.subject.rotated = true; expect(play(s.engine, HUMAN, s.subject.id).ok).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
    s.engine.restore(snapshot); must(play(s.engine, HUMAN, s.subject.id));
    expect(factionOf(s.engine, HUMAN).influenceRating).toBe(7);
    expect(s.engine.state.operations.slice(-2).map((operation) => operation.kind)).toEqual(["buildInfluence", "gainInfluence"]);
  });

  it("Miziri's ordinary influence bonus can be reversed without reversing the protected build", () => {
    const s = probeUtilityCharacter(utilityCard("owner:930"));
    const reverse = injectCard(s.engine, HUMAN, catalogMap().get("fixture.event.reverse-gain")!, "hand");
    must(chooseAction(s.engine, HUMAN, `play:${reverse.id}`));
    expect(factionOf(s.engine, HUMAN).influenceRating).toBe(6);
    const unbuild = injectCard(s.engine, HUMAN, catalogMap().get("fixture.event.reverse-build")!, "hand");
    must(chooseAction(s.engine, HUMAN, `play:${unbuild.id}`));
    expect(factionOf(s.engine, HUMAN).influenceRating).toBe(6);
    expect(s.engine.state.operations.find((operation) => operation.kind === "buildInfluence")?.reversed).toBe(false);
  });

  it("Miziri refuses contingency placement while retaining normal blanking behavior", () => {
    const s = setup("owner:930"); const card = injectCard(s.engine, HUMAN, catalogMap().get("fixture.contingency.a")!, "hand");
    must(chooseAction(s.engine, HUMAN, `place:${card.id}`));
    expect(s.engine.state.pending?.options.some((option) => option.id === s.subject.id)).toBe(false);
    expect(play(s.engine, HUMAN, s.subject.id).ok).toBe(false);
    s.engine.state.instances[s.subject.id].suppressed = true;
    must(chooseAction(s.engine, HUMAN, `place:${card.id}`));
    must(play(s.engine, HUMAN, s.subject.id)); expect(s.engine.state.instances[card.id].attachedTo).toBe(s.subject.id);
  });
});
