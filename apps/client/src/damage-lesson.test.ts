import { describe, expect, it } from "vitest";
import type { DamageReadout } from "@b5/rules-api";
import { damageLesson, damageLessonText, layoutDamageBadge } from "./damage-lesson";

function readout(partial: Partial<DamageReadout> & Pick<DamageReadout, "kind">): DamageReadout {
  return {
    normalDamage: 0,
    severeDamage: 0,
    neutralized: false,
    abilities: [],
    ...partial,
  };
}

describe("damage lesson", () => {
  it("shows how far normal damage lowers each ability, including a floor of 0", () => {
    const lesson = damageLesson(readout({
      kind: "ordinary",
      normalDamage: 2,
      abilities: [
        { ability: "diplomacy", beforeDamage: 6, current: 4 },
        { ability: "psi", beforeDamage: 1, current: 0 },
        { ability: "leadership", beforeDamage: 5, current: 3 },
      ],
    }));
    expect(lesson.title).toBe("−2 to every ability");
    expect(lesson.detail).toContain("lowers every ability by 2");
    expect(lesson.detail).toContain("cannot fall below 0");
    expect(lesson.detail).toContain("after the arrow");
    expect(lesson.lines).toEqual(["Diplomacy 6 → 4", "Psi 1 → 0", "Leadership 5 → 3"]);
    expect(damageLessonText(lesson)).toContain("Diplomacy 6 → 4");
  });

  it("says when damage is on the card but abilities are not reduced", () => {
    const lesson = damageLesson(readout({
      kind: "ignored",
      normalDamage: 2,
      abilities: [{ ability: "diplomacy", beforeDamage: 6, current: 6 }],
    }));
    expect(lesson.title).toBe("Damage 2 does not lower abilities");
    expect(lesson.lines).toEqual(["Diplomacy stays 6"]);
  });

  it("separates neutralization and severe damage from ability loss", () => {
    const neutralized = readout({
      kind: "neutralized",
      neutralized: true,
      severeDamage: 2,
      abilities: [{ ability: "intrigue", beforeDamage: 4, current: 0 }],
    });
    const lesson = damageLesson(neutralized);
    expect(lesson.title).toBe("Neutralized — severe 2");
    // A resting card has room for the title only, so the severe damage must be in it.
    expect(layoutDamageBadge({ ...neutralized, abilities: [
      { ability: "diplomacy", beforeDamage: 4, current: 0 }, { ability: "intrigue", beforeDamage: 4, current: 0 },
      { ability: "psi", beforeDamage: 4, current: 0 }, { ability: "leadership", beforeDamage: 4, current: 0 },
    ] }, 96, 52).text).toBe("Neutralized — severe 2");
    expect(lesson.detail).toContain("no usable abilities");
    expect(lesson.detail).toContain("Severe damage 2");
    expect(lesson.detail).toContain("does not lower abilities");
    expect(lesson.lines).toEqual(["Intrigue 4 → 0"]);
  });

  it("says severe damage alone leaves abilities intact", () => {
    const lesson = damageLesson(readout({ kind: "severe", severeDamage: 1 }));
    expect(lesson.title).toBe("Severe 1 does not lower abilities");
    expect(lesson.detail).toContain("full abilities");
    expect(lesson.lines).toEqual([]);
  });

  it("does not claim a uniform loss when another effect also changed the ability", () => {
    const lesson = damageLesson(readout({
      kind: "altered",
      normalDamage: 1,
      abilities: [{ ability: "military", beforeDamage: 8, current: 10 }],
    }));
    expect(lesson.title).toContain("plus another effect");
    expect(lesson.lines).toEqual(["Military 8 → 10"]);
    expect(lesson.detail).not.toContain("lowers every ability by 1");
  });

  it("keeps the per-ability loss readable in a short table badge and spells it out when there is room", () => {
    const sample = readout({
      kind: "ordinary",
      normalDamage: 2,
      abilities: [
        { ability: "diplomacy", beforeDamage: 6, current: 4 },
        { ability: "intrigue", beforeDamage: 4, current: 2 },
        { ability: "psi", beforeDamage: 1, current: 0 },
        { ability: "leadership", beforeDamage: 5, current: 3 },
      ],
    });
    const resting = layoutDamageBadge(sample, 140, 88);
    expect(resting.text).toContain("−2 to every ability");
    expect(resting.text).toContain("Dip 6 → 4");
    expect(resting.text).toContain("Psi 1 → 0");
    expect(resting.fontSize).toBeGreaterThanOrEqual(11);
    const enlarged = layoutDamageBadge(sample, 360, 280);
    expect(enlarged.text).toContain("lowers every ability by 2");
    expect(enlarged.text).toContain("Diplomacy 6 → 4");
    expect(enlarged.fontSize).toBeGreaterThanOrEqual(14);
  });
});
