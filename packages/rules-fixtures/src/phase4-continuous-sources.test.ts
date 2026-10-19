import { describe, expect, it } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { powerOf } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, command, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { continuousSourceIds, continuousSourceCard, continuousSourceSetup, beginContinuousSource, sourceRating, probeContinuousSource } from "./continuous-source-fixtures";
function value(s: ReturnType<typeof continuousSourceSetup>) {
  const source = s.engine.state.instances[s.subject.id], peer = s.engine.state.instances[s.peer.id];
  if (s.definition.id === "owner:1141") return s.engine["markTotal"](peer, "destiny");
  if (s.definition.id === "owner:178") { const seat = factionOf(s.engine, NARN); seat.influenceRating = 9; return Number(s.engine["canBuild"](seat)); }
  return sourceRating(s, s.definition.id === "owner:1387" ? source.hostAbilitySelection!.ability : "diplomacy");
}
describe("Continuous card sources / R1 sponsorship, damage resistance and staged modifiers", () => {
  it.each(continuousSourceIds)("%s full printed behavior through paid sponsorship", id => { probeContinuousSource(continuousSourceCard(id)); });
  it.each(continuousSourceIds)("%s no payment when sponsorship is unaffordable", id => { const s = continuousSourceSetup(id); factionOf(s.engine, HUMAN).influenceRating = 0; if (id === "owner:1492") { s.sponsor.rotated = true; s.seeress.rotated = true; } expect(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id).ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(s.subject.zone).toBe("hand"); });
  for (const mode of ["blanked", "departed", "neutralized"]) it.each(continuousSourceIds)("%s stops its continuous bonus when " + mode, id => {
    const s = continuousSourceSetup(id); beginContinuousSource(s); const before = value(s), source = s.engine.state.instances[s.subject.id];
    if (mode === "blanked") source.suppressed = true; else if (mode === "departed") source.zone = "discard"; else source.neutralized = true;
    expect(value(s)).not.toBe(before);
  });
  it.each(continuousSourceIds)("%s saved settled state replays the following legal action", id => { const s = continuousSourceSetup(id); beginContinuousSource(s); const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); const run = () => must(chooseAction(s.engine, NARN, "pass")); run(); const { receipts, ...first } = s.engine.snapshot(); s.engine.restore(snapshot); run(); const { receipts: ignored, ...second } = s.engine.snapshot(); expect(second).toEqual(first); });
  it("Prophecy rejects an ordinary Inner Circle sponsor and rechecks lost Seeress traits", () => {
    const s = continuousSourceSetup("owner:1141"); s.seeress.rotated = true; expect(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id).ok).toBe(false); expect(s.subject.zone).toBe("hand");
  });
  it("Prophecy bestows both marks on its foreign host rather than its controller's ambassador", () => {
    const s = continuousSourceSetup("owner:1141"); beginContinuousSource(s); expect(s.seeress.rotated).toBe(true); expect(s.sponsor.rotated).toBe(false);
    expect(s.engine["factionMarkTotal"](factionOf(s.engine, NARN), "destiny")).toBe(1); expect(s.engine["factionMarkTotal"](factionOf(s.engine, HUMAN), "destiny")).toBe(0);
    s.peer.zone = "discard"; expect(s.engine["factionMarkTotal"](factionOf(s.engine, NARN), "destiny")).toBe(0);
  });
  it("Bureaucratic Controls changes only the named faction's threshold", () => {
    const s = continuousSourceSetup("owner:178"); beginContinuousSource(s); const target = factionOf(s.engine, NARN); target.influenceRating = 8; expect(s.engine["canBuild"](target)).toBe(true); target.influenceRating = 9; expect(s.engine["canBuild"](target)).toBe(false);
    const own = factionOf(s.engine, HUMAN); own.influenceRating = 9; own.appliedInfluence = 0; s.sponsor.rotated = false; expect(s.engine["canBuild"](own)).toBe(true); target.influenceRating = 10; s.subject.suppressed = true; expect(s.engine["canBuild"](target)).toBe(false);
  });
  it("Bureaucratic Controls cannot be sponsored without its Shadow Mark", () => { const s = continuousSourceSetup("owner:178"); s.sponsor.marks = {}; expect(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id).ok).toBe(false); });
  it("Oversight Committee helps Senator Young across factions and resists attacks only", () => {
    const s = continuousSourceSetup("owner:1055"); beginContinuousSource(s); expect(sourceRating(s, "diplomacy")).toBe(6); expect(sourceRating(s, "intrigue")).toBe(5); expect(s.engine["monkAttackDamageResist"](s.peer)).toBe(1);
    s.engine["damage"](s.peer, 2, false); expect(s.peer.normalDamage).toBe(2); s.subject.rotated = true; expect(s.engine["monkAttackDamageResist"](s.peer)).toBe(1);
    const nonSenator = injectCard(s.engine, NARN, catalogMap().get("fixture.human.diplomat")!, "support"); expect(s.engine["monkAttackDamageResist"](nonSenator)).toBe(0);
  });
  it("Hope of Peace uses completed groups of live Babylon 5 influence without changing rating", () => {
    const s = continuousSourceSetup("owner:1492"); beginContinuousSource(s); const seat = factionOf(s.engine, HUMAN); for (const [b5, bonus] of [[0, 0], [3, 0], [4, 1], [11, 2], [12, 3]]) { s.engine.state.babylon5Influence = b5; expect(powerOf(seat, s.engine.state, s.engine["deps"].catalog)).toBe(50 + bonus); } expect(seat.influenceRating).toBe(50); expect(seat.powerBonus).toBe(0);
    s.subject.suppressed = true; expect(powerOf(seat, s.engine.state, s.engine["deps"].catalog)).toBe(50);
  });
  it("Hope of Peace follows control of characters, without helping enemy characters", () => { const s = continuousSourceSetup("owner:1492"); beginContinuousSource(s); expect(sourceRating(s, "diplomacy")).toBe(5); s.peer.controllerSeat = NARN; expect(sourceRating(s, "diplomacy")).toBe(4); });
  it("Spoo offers tied highest abilities and remembers the selected one when another rises", () => {
    const s = continuousSourceSetup("owner:1387"); must(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); must(play(s.engine, HUMAN, s.peer.id));
    expect(s.engine.state.pending?.resume.flow).toBe("enhancement-highest-ability"); expect(s.engine.state.pending?.options.map(option => option.id)).toEqual(["diplomacy", "intrigue"]);
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); must(play(s.engine, HUMAN, "intrigue")); expect(sourceRating(s, "intrigue")).toBe(5); s.engine.restore(snapshot); must(play(s.engine, HUMAN, "diplomacy")); expect(sourceRating(s, "diplomacy")).toBe(5);
    s.engine.state.instances[s.peer.id].printedDelta.intrigue = 3; expect(sourceRating(s, "intrigue")).toBe(7); expect(sourceRating(s, "diplomacy")).toBe(5);
  });
  it("Spoo refuses an untied or stale choice without attaching", () => {
    const s = continuousSourceSetup("owner:1387"); must(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); must(play(s.engine, HUMAN, s.peer.id));
    expect(play(s.engine, HUMAN, "leadership").ok).toBe(false); s.engine.state.instances[s.peer.id].entryGeneration++; expect(play(s.engine, HUMAN, "intrigue").ok).toBe(false); expect(s.engine.state.instances[s.subject.id].attachedTo).toBeNull();
  });
  it("Bureaucratic Controls rejects the build command at nine and permits reaching nine from eight", () => {
    const s = continuousSourceSetup("owner:178"); beginContinuousSource(s); factionOf(s.engine, NARN).influenceRating = 9;
    expect(chooseAction(s.engine, NARN, "build").ok).toBe(false); expect(factionOf(s.engine, NARN).appliedInfluence).toBe(0);
    factionOf(s.engine, NARN).influenceRating = 8; must(chooseAction(s.engine, NARN, "build"));
    if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, NARN, factionOf(s.engine, NARN).ambassadorInstanceId!));
    expect(factionOf(s.engine, NARN).influenceRating).toBe(9); expect(factionOf(s.engine, NARN).appliedInfluence).toBe(3);
  });
  it("Spoo cannot create Psi on an all-zero mundane and accepts a sole highest ability automatically", () => {
    const s = continuousSourceSetup("owner:1387"); const definition = s.engine["deps"].catalog.get(s.peer.definitionId)!;
    s.engine["deps"].catalog.set(definition.id, { ...definition, printedAbilities: { diplomacy: 0, intrigue: 0, leadership: 0, psi: 0 } });
    must(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); must(play(s.engine, HUMAN, s.peer.id));
    expect(s.engine.state.pending?.options.map(option => option.id)).toEqual(["diplomacy", "intrigue", "leadership"]); expect(play(s.engine, HUMAN, "psi").ok).toBe(false);
    const other = continuousSourceSetup("owner:1387"); other.peer.printedDelta.diplomacy = 2; beginContinuousSource(other); expect(other.subject.hostAbilitySelection?.ability).toBe("diplomacy"); expect(sourceRating(other, "diplomacy")).toBe(7);
  });
  it("Prophecy's consumed grant stays purged until its source leaves and another source bestows marks", () => {
    const s = continuousSourceSetup("owner:1141"); beginContinuousSource(s); s.engine["applyOps"](NARN, s.peer, [{ op: "purgeMark", mark: "destiny", amount: 1 }], [s.peer.id]);
    expect(s.engine["markTotal"](s.peer, "destiny")).toBe(0); expect(s.engine["markTotal"](s.peer, "doom")).toBe(1); s.engine["reconcileAttachedMarkPurges"](); expect(s.engine["markTotal"](s.peer, "destiny")).toBe(0);
  });
  it("Oversight resistance composes after attack halving and disappears on source blanking", () => {
    const s = continuousSourceSetup("owner:1055"); beginContinuousSource(s); s.peer.halfDamageWhenAttackedUntilEot = true;
    expect(s.engine["resist"](s.peer, 5)).toBe(2); s.subject.suppressed = true; expect(s.engine["resist"](s.peer, 5)).toBe(3);
  });
  it("Hope of Peace includes an in-play Babylon 5 influence enhancement and loses its power when that source leaves", () => {
    const s = continuousSourceSetup("owner:1492"); beginContinuousSource(s); s.engine.state.babylon5Influence = 3;
    const bonus = injectCard(s.engine, NARN, OWNER_POOL.find(card => card.name === "Upgraded Defenses")!, "support");
    expect(powerOf(factionOf(s.engine, HUMAN), s.engine.state, s.engine["deps"].catalog)).toBe(51); bonus.zone = "discard"; expect(powerOf(factionOf(s.engine, HUMAN), s.engine.state, s.engine["deps"].catalog)).toBe(50);
  });

  it.each(["owner:1055", "owner:1492", "owner:1387"])("%s positive bonus has no effect while Nowhere But Down targets its recipient", id => {
    const s = continuousSourceSetup(id), nbd = OWNER_POOL.find(card => card.behaviorRefsByRuleset["published-original-v1"] === "aftermath.nowhere-but-down")!;
    const blocker = injectCard(s.engine, NARN, nbd, "support"); blocker.attachedTo = s.peer.id; beginContinuousSource(s);
    const ability = id === "owner:1387" ? s.subject.hostAbilitySelection!.ability : "diplomacy";
    expect(sourceRating(s, ability)).toBe(s.peerDef.printedAbilities[ability]); blocker.zone = "discard"; expect(sourceRating(s, ability)).toBe((s.peerDef.printedAbilities[ability] ?? 0) + (id === "owner:1055" ? 2 : 1));
  });

  it.each(["owner:1141", "owner:1387"])("%s leaves with its host and does not affect a returned entry", id => {
    const s = continuousSourceSetup(id); beginContinuousSource(s); s.engine["removeInstance"](s.peer, "discard"); expect(s.subject.zone).toBe("discard");
    s.engine["enterPlay"](s.peer, "support", NARN, "returnToPlay");
    if (id === "owner:1141") expect(s.engine["markTotal"](s.peer, "destiny")).toBe(0); else expect(sourceRating(s, "intrigue")).toBe(4);
  });
  it("Bureaucratic Controls persists a faction-target choice and rejects a stale source entry", () => {
    const s = continuousSourceSetup("owner:178"); must(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id));
    if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(s.engine.state.pending?.resume.flow).toBe("enhance-faction"); const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    must(play(s.engine, HUMAN, NARN)); expect(s.engine.state.instances[s.subject.id].enhancedFactionSeat).toBe(NARN);
    s.engine.restore(snapshot); s.engine.state.instances[s.subject.id].entryGeneration++; expect(play(s.engine, HUMAN, NARN).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].enhancedFactionSeat).toBeUndefined();
  });

});
