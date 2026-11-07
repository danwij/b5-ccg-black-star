import { describe, expect, it } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { characterCountIds, characterCountSetup, countCard, countRating, probeCharacterCountWave } from "./character-count-fixtures";

const setup = (id: string) => characterCountSetup(countCard(id));
const council = () => OWNER_POOL.find((card) => card.primaryType === "character" && card.boldTraits.some((trait) => trait.includes("Grey Council Member")))!;

describe("Character count wave (R1 Marks / Neutralization / Mundane; C20 C48)", () => {
  it.each(characterCountIds)("%s sponsors and executes its complete behavior", (id) => { probeCharacterCountWave(countCard(id)); });

  it.each([0, 1, 2, 3, 4, 5, 6])("Agents Durkani & Lyssa count completed pairs of %s Conspiracy marks", (count) => {
    const s = setup("owner:46");
    const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support");
    peer.marks.conspiracy = count;
    expect(countRating(s, "intrigue")).toBe(3 + Math.floor(count / 2));
    peer.neutralized = true; peer.suppressed = true;
    expect(countRating(s, "intrigue")).toBe(3 + Math.floor(count / 2));
  });

  it.each(["hand", "deck", "discard", "removed", "outside", "crusade"] as const)("Agents ignore Conspiracy marks on cards in %s", (zone) => {
    const s = setup("owner:46");
    const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.diplomat")!, zone);
    peer.marks.conspiracy = 8;
    expect(countRating(s, "intrigue")).toBe(3);
  });

  it("Agents count a printed mark once and do not create Psi", () => {
    const s = setup("owner:46");
    const definition = OWNER_POOL.find((card) => (card.printedMarks.conspiracy ?? 0) > 0)!;
    const peer = injectCard(s.engine, NARN, definition, "support"); peer.marks = {};
    s.subject.marks.conspiracy = 1;
    expect(countRating(s, "intrigue")).toBe(3 + Math.floor(((definition.printedMarks.conspiracy ?? 0) + 1) / 2));
    expect(countRating(s, "psi")).toBe(0);
  });

  it("Agents' dynamic bonus and damage immunity both stop when blanked", () => {
    const s = setup("owner:46"); s.subject.marks.conspiracy = 4; s.subject.normalDamage = 1;
    expect(countRating(s, "intrigue")).toBe(5);
    s.subject.suppressed = true;
    expect(countRating(s, "intrigue")).toBe(2);
    s.subject.suppressed = false; expect(countRating(s, "intrigue")).toBe(5);
  });

  it("a disappearing global-mark bonus rechecks the damaged Agents' neutralization threshold", () => {
    const s = setup("owner:46");
    const peer = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.diplomat")!, "support"); peer.marks.conspiracy = 4;
    s.subject.normalDamage = 4;
    expect(countRating(s, "intrigue")).toBe(5);
    peer.zone = "discard";
    must(chooseAction(s.engine, HUMAN, "pass"));
    expect(s.engine.state.instances[s.subject.id].neutralized).toBe(true);
    expect(countRating(s, "intrigue")).toBe(0);
  });

  it("Servitor counts only your Inner Circle's effective Grey Council Members", () => {
    const s = setup("owner:603");
    const own = injectCard(s.engine, HUMAN, council(), "innerCircle");
    injectCard(s.engine, HUMAN, council(), "support");
    injectCard(s.engine, NARN, council(), "innerCircle");
    injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "innerCircle");
    expect(countRating(s, "diplomacy")).toBe(2);
    own.neutralized = true; expect(countRating(s, "diplomacy")).toBe(2);
    // R1 glossary Boldface: blanking retains the title; explicit title loss below does not.
    own.suppressed = true; expect(countRating(s, "diplomacy")).toBe(2);
    own.suppressed = false;
    own.suppressedBoldTraits = [...council().boldTraits]; expect(countRating(s, "diplomacy")).toBe(1);
    own.suppressedBoldTraits = []; own.controllerSeat = NARN; expect(countRating(s, "diplomacy")).toBe(1);
  });

  it("Servitor's ability is reduced by normal damage unlike Agents and Julie", () => {
    const s = setup("owner:603");
    injectCard(s.engine, HUMAN, council(), "innerCircle");
    s.subject.normalDamage = 1;
    expect(countRating(s, "diplomacy")).toBe(1);
    s.subject.suppressed = true; expect(countRating(s, "diplomacy")).toBe(0);
  });

  it("Zack counts himself only after promotion and tracks control and demotion", () => {
    const s = setup("owner:1720");
    expect(countRating(s, "intrigue")).toBe(2); // printed 1 + Human ambassador
    s.sponsor.rotated = false;
    must(chooseAction(s.engine, HUMAN, `promote:${s.subject.id}`));
    expect(s.subject.zone).toBe("innerCircle"); expect(countRating(s, "intrigue")).toBe(3);
    const peer = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "innerCircle");
    expect(countRating(s, "intrigue")).toBe(4);
    peer.neutralized = true; expect(countRating(s, "intrigue")).toBe(4);
    peer.zone = "support"; expect(countRating(s, "intrigue")).toBe(3);
    s.subject.controllerSeat = NARN;
    expect(countRating(s, "intrigue")).toBe(2); // only Zack remains Human in the new controller's IC
  });

  it("Zack does not count non-Humans or supporting Humans", () => {
    const s = setup("owner:1720");
    injectCard(s.engine, HUMAN, catalogMap().get("fixture.narn.diplomat")!, "innerCircle");
    injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "support");
    expect(countRating(s, "intrigue")).toBe(2);
  });

  it("Julie retains all nonzero abilities until ordinary neutralization", () => {
    const s = setup("owner:741"); s.subject.normalDamage = 2;
    expect(countRating(s, "diplomacy")).toBe(3);
    expect(countRating(s, "psi")).toBe(0);
    const event = injectCard(s.engine, NARN, catalogMap().get("fixture.event.direct-damage")!, "hand");
    must(chooseAction(s.engine, NARN, `play:${event.id}`));
    if (s.engine.state.pending?.kind === "target") must(play(s.engine, NARN, s.subject.id));
    expect(s.subject.neutralized).toBe(true);
    expect(countRating(s, "diplomacy")).toBe(0);
  });

  it("a blanked Julie takes ordinary ability reduction", () => {
    const s = setup("owner:741"); s.subject.normalDamage = 2; s.subject.suppressed = true;
    expect(countRating(s, "diplomacy")).toBe(1);
  });

  it.each(["mundane", "teep", "damaged-teep", "non-human", "blanked-kelsey"])("Kelsey attacks according to target case %s", (mode) => {
    const s = setup("owner:748");
    const def = catalogMap().get(mode === "non-human" ? "fixture.narn.ambassador" : mode.includes("teep") ? "fixture.human.telepath" : "fixture.human.ambassador")!;
    // Select an actual Human teep printing for the healed-Psi check.
    const teepDef = mode.includes("teep") ? [...catalogMap().values()].find((card) => card.primaryType === "character" && card.printedRace === "Human" && (card.printedAbilities.psi ?? 0) > 0)! : def;
    const target = injectCard(s.engine, NARN, teepDef, "innerCircle");
    if (mode === "damaged-teep") {
      target.printedDelta.leadership = 30; target.normalDamage = teepDef.printedAbilities.psi!;
      expect(currentAbility(s.engine.state, target, teepDef, "psi", catalogMap())).toBe(0);
    }
    if (mode === "blanked-kelsey") s.subject.suppressed = true;
    const conflict = conflictFor(s.engine, target.id);
    const result = chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${target.id}:${conflict.id}`);
    expect(result.ok).toBe(mode !== "mundane");
    if (!result.ok) expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });

  it("count modifiers survive snapshot restore and recompute after a source leaves", () => {
    const s = setup("owner:603"); const peer = injectCard(s.engine, HUMAN, council(), "innerCircle");
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    expect(countRating(s, "diplomacy")).toBe(2);
    s.engine.restore(snapshot); s.engine.state.instances[peer.id].zone = "discard";
    expect(countRating(s, "diplomacy")).toBe(1);
  });
});
