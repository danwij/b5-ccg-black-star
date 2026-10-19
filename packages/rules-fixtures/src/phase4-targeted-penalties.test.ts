import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { reverseScoped } from "./scoped-event-fixtures";
import { penaltyIds, penaltyCard, penaltySetup, penaltyRating, usePenalty, probePenalty } from "./targeted-penalty-fixtures";
describe("Targeted penalties / R1 sequential effects, R2 own-faction damage", () => {
  it.each(penaltyIds)("%s paid legal play and printed outcome", id => { probePenalty(penaltyCard(id)); });
  it.each(penaltyIds)("%s serializable deterministic replay", id => {
    const s = penaltySetup(id); const snapshot = s.engine.snapshot(); usePenalty(s); const { receipts, ...first } = s.engine.snapshot();
    s.engine.restore(JSON.parse(JSON.stringify(snapshot))); usePenalty(s); const { receipts: ignored, ...second } = s.engine.snapshot(); expect(second).toEqual(first);
  });
  it.each(["owner:308", "owner:1607"])("%s rejects unavailable source", id => {
    for (const variant of ["rotated", "blanked", "neutralized", "departed"]) {
      const s = penaltySetup(id); if (variant === "rotated") s.subject.rotated = true; if (variant === "blanked") s.subject.suppressed = true;
      if (variant === "neutralized") s.subject.neutralized = true; if (variant === "departed") s.subject.zone = "discard";
      expect(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id).ok).toBe(false);
    }
  });
  it.each(["owner:308", "owner:333", "owner:1565", "owner:1493"])("%s rejects insufficient payment without effects", id => {
    const s = penaltySetup(id); factionOf(s.engine, HUMAN).appliedInfluence = 40;
    let result = chooseAction(s.engine, HUMAN, (id === "owner:308" ? "activate:" : "play:") + s.subject.id);
    if (result.ok && s.engine.state.pending?.resume.flow === "target") result = play(s.engine, HUMAN, s.target.id);
    expect(result.ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false); expect(s.engine.state.instances[s.target.id].normalDamage).toBe(0);
  });
  it("Dan applies influence without reducing rating and caps at available allowance", () => {
    const s = penaltySetup("owner:308"); factionOf(s.engine, NARN).appliedInfluence = 39; usePenalty(s);
    expect(factionOf(s.engine, NARN).appliedInfluence).toBe(40); expect(factionOf(s.engine, NARN).influenceRating).toBe(40); expect(s.engine.state.eventPlays).toHaveLength(0);
  });
  it("Dan applies available temporary allowance when ordinary allowance is exhausted", () => {
    const s = penaltySetup("owner:308"); factionOf(s.engine, NARN).appliedInfluence = 39; factionOf(s.engine, NARN).temporaryInfluence = 3; usePenalty(s);
    expect(factionOf(s.engine, NARN).temporaryInfluence).toBe(0); expect(factionOf(s.engine, NARN).appliedInfluence).toBe(40);
  });
  it("Ur'nammu counts attached Lost aftermaths and possessed Doom, ignoring armor and other faction Doom", () => {
    const s = penaltySetup("owner:1607"); s.target.attackDamageResistUntilEot = 20; s.markSource.marks.doom = 9; usePenalty(s);
    expect(s.target.normalDamage).toBe(2); expect(s.subject.rotated).toBe(true); expect(s.engine.state.eventPlays).toHaveLength(0);
  });
  it("Ur'nammu cannot intentionally damage his own faction", () => {
    const s = penaltySetup("owner:1607"); s.target.controllerSeat = HUMAN;
    must(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id));
    expect(s.engine.state.pending?.options.some(option => option.id === s.target.id)).toBe(false);
  });
  it("Defame targets the current ambassador, including one's own, and adds later bonuses normally", () => {
    const s = penaltySetup("owner:333"); s.target.printedDelta.diplomacy = 6; const before = penaltyRating(s, "diplomacy"); usePenalty(s);
    expect(penaltyRating(s, "diplomacy")).toBe(Math.ceil(before / 2)); s.target.continuous.push({ sourceId: s.target.id, ability: "diplomacy", amount: 2, until: "endOfTurn", createsPsi: false });
    expect(penaltyRating(s, "diplomacy")).toBe(Math.ceil(before / 2) + 2);
  });
  it("Defame excludes non-ambassadors and rechecks a saved target", () => {
    const s = penaltySetup("owner:333"); must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id));
    expect(s.engine.state.pending?.options.some(option => option.id === s.markSource.id)).toBe(false);
    const snapshot = s.engine.snapshot(); s.engine.restore(snapshot); factionOf(s.engine, NARN).ambassadorInstanceId = s.markSource.id;
    expect(play(s.engine, HUMAN, s.target.id).ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("Troubles snapshots all faction Doom, not just target Doom", () => {
    const s = penaltySetup("owner:1565"); const before = penaltyRating(s, "leadership"); usePenalty(s); s.markSource.marks.doom = 8;
    expect(penaltyRating(s, "leadership")).toBe(before - 2);
  });
  it.each(["doom", "shadow"] as const)("The Just Suffer rejects target %s but permits the mark elsewhere in its faction", mark => {
    const s = penaltySetup("owner:1493"); s.target.marks[mark] = 1; must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id));
    expect(s.engine.state.pending?.options.some(option => option.id === s.target.id)).toBe(false);
  });
  it("The Just Suffer rejects own faction and no marked faction", () => {
    const s = penaltySetup("owner:1493"); s.target.controllerSeat = HUMAN; s.markSource.marks = {};
    expect(chooseAction(s.engine, HUMAN, "play:" + s.subject.id).ok).toBe(false);
  });
  it.each(["owner:333", "owner:1565"])("%s reverses only its grants, retains payment, and expires after source departure", id => {
    const s = penaltySetup(id); const before = penaltyRating(s, "leadership"); usePenalty(s); const paid = factionOf(s.engine, HUMAN).appliedInfluence;
    reverseScoped(s); expect(penaltyRating(s, "leadership")).toBe(before); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(paid);
    const next = penaltySetup(id); usePenalty(next); next.subject.zone = "removed";
    (next.engine as unknown as { expireEndOfTurn(): void }).expireEndOfTurn(); expect(penaltyRating(next, "leadership")).toBe(before);
  });
  it("The Just Suffer damage can be reversed without refunding payment", () => {
    const s = penaltySetup("owner:1493"); usePenalty(s); expect(s.target.normalDamage).toBe(3); reverseScoped(s);
    expect(s.engine.state.instances[s.target.id].normalDamage).toBe(0); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(2);
  });
  it.each(penaltyIds.filter(id => id !== "owner:308"))("%s rechecks departed target before payment", id => {
    const s = penaltySetup(id); must(chooseAction(s.engine, HUMAN, (id === "owner:1607" ? "activate:" : "play:") + s.subject.id));
    s.engine.state.instances[s.target.id].zone = "discard"; expect(play(s.engine, HUMAN, s.target.id).ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it.each(["owner:333", "owner:1565", "owner:1493", "owner:1607"])("%s resumes its target decision from JSON", id => {
    const s = penaltySetup(id); must(chooseAction(s.engine, HUMAN, (id === "owner:1607" ? "activate:" : "play:") + s.subject.id));
    const snapshot = s.engine.snapshot(); s.engine.restore(JSON.parse(JSON.stringify(snapshot))); must(play(s.engine, HUMAN, s.target.id));
    expect(s.engine.state.instances[s.subject.id].zone).toBe(id === "owner:1607" ? "support" : "discard");
  });
  it("Defame halves the current damaged ability, rounding up, and stacks sequentially", () => {
    const s = penaltySetup("owner:333"); s.target.printedDelta.diplomacy = 7; s.target.normalDamage = 2;
    const before = penaltyRating(s, "diplomacy"); usePenalty(s); expect(penaltyRating(s, "diplomacy")).toBe(Math.ceil(before / 2));
    const next = injectCard(s.engine, HUMAN, s.definition, "hand"); must(chooseAction(s.engine, HUMAN, "play:" + next.id)); must(play(s.engine, HUMAN, s.target.id));
    expect(penaltyRating(s, "diplomacy")).toBe(Math.ceil(Math.ceil(before / 2) / 2));
  });
  it("Defame may target your own ambassador", () => {
    const s = penaltySetup("owner:333"); const ambassador = s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!];
    must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id)); expect(s.engine.state.pending?.options.some(option => option.id === ambassador.id)).toBe(true);
    must(play(s.engine, HUMAN, ambassador.id)); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(1);
  });
  it("The Just Suffer final validation rechecks newly gained marks without payment", () => {
    const s = penaltySetup("owner:1493"); must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id)); s.target.marks.shadow = 1;
    expect(play(s.engine, HUMAN, s.target.id).ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("The Just Suffer final validation rechecks a now-unmarked faction", () => {
    const s = penaltySetup("owner:1493"); must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id)); s.markSource.marks = {};
    expect(play(s.engine, HUMAN, s.target.id).ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it.each(["owner:333", "owner:1565"])("%s reversal protects a recipient's new entry", id => {
    const s = penaltySetup(id); usePenalty(s); s.target.entryGeneration++; s.target.continuous = [{ sourceId: s.subject.id, ability: "leadership", amount: -3, until: "endOfTurn", createsPsi: false }];
    reverseScoped(s); expect(s.engine.state.instances[s.target.id].continuous).toHaveLength(1);
  });
  it("Ur'nammu ignores a detached Lost aftermath and deals no damage to neutralized targets", () => {
    const s = penaltySetup("owner:1607"); s.aftermath.attachedTo = null; usePenalty(s); expect(s.target.normalDamage).toBe(1);
    const next = penaltySetup("owner:1607"); next.target.neutralized = true; usePenalty(next); expect(next.target.normalDamage).toBe(0);
  });
  it("The Just Suffer reversal retains secondary neutralization", () => {
    const s = penaltySetup("owner:1493"); s.target.printedDelta.leadership = 0; usePenalty(s);
    expect(s.target.neutralized).toBe(true); const severe = s.target.severeDamage; expect(severe).toBeGreaterThan(0);
    reverseScoped(s); expect(s.engine.state.instances[s.target.id].neutralized).toBe(true); expect(s.engine.state.instances[s.target.id].severeDamage).toBe(severe);
  });
  it("Dan's faction target validation excludes his own faction", () => {
    const s = penaltySetup("owner:308");
    expect(s.engine["activatedTargetLegal"](HUMAN, s.subject, { rotate: true, target: "faction", ops: [] }, undefined, HUMAN)).toBe(false);
  });
  it("Ur'nammu retains the actual damage after its source leaves and cannot target fleets", () => {
    const s = penaltySetup("owner:1607"); const fleet = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    must(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id)); expect(s.engine.state.pending?.options.some(option => option.id === fleet.id)).toBe(false);
    must(play(s.engine, HUMAN, s.target.id)); s.subject.zone = "discard"; expect(s.target.normalDamage).toBe(2);
  });
});
