import type { AbilityName, DamageReadout } from "@b5/rules-api";

const FULL: Record<AbilityName, string> = {
  diplomacy: "Diplomacy",
  intrigue: "Intrigue",
  psi: "Psi",
  military: "Military",
  leadership: "Leadership",
};

const SHORT: Record<AbilityName, string> = {
  diplomacy: "Dip",
  intrigue: "Int",
  psi: "Psi",
  military: "Mil",
  leadership: "Ld",
};

export interface DamageLesson {
  /** One line a player can read on the table. */
  title: string;
  /** The rule that produced the numbers. */
  detail: string;
  /** Full ability names: value before damage, then the ability that can be used now. */
  lines: string[];
  /** Short names for the resting table badge. */
  glanceLines: string[];
}

function line(name: string, before: number, current: number): string {
  return current === before ? `${name} stays ${current}` : `${name} ${before} → ${current}`;
}

/** Words for a readout the rules kernel already classified. No ability arithmetic here. */
export function damageLesson(readout: DamageReadout): DamageLesson {
  const floored = readout.abilities.some((entry) => entry.current === 0 && entry.beforeDamage > 0);
  const lines = readout.abilities.map((entry) => line(FULL[entry.ability], entry.beforeDamage, entry.current));
  const glanceLines = readout.abilities.map((entry) => line(SHORT[entry.ability], entry.beforeDamage, entry.current));
  const severeNote = readout.severeDamage > 0
    ? ` Severe damage ${readout.severeDamage} does not lower abilities.`
    : "";
  const usable = " The number after the arrow is the ability this card can use now.";
  switch (readout.kind) {
    case "ordinary":
      return {
        title: `−${readout.normalDamage} to every ability`,
        detail: `Normal damage ${readout.normalDamage} lowers every ability by ${readout.normalDamage}.${floored ? " An ability cannot fall below 0." : ""}${usable}${severeNote}`,
        lines,
        glanceLines,
      };
    case "ignored":
      return {
        title: `Damage ${readout.normalDamage} does not lower abilities`,
        detail: `This card has ${readout.normalDamage} normal damage, and that damage does not reduce its abilities.${severeNote}`,
        lines,
        glanceLines,
      };
    case "neutralized":
      return {
        // The title is all a resting card has room for, so the severe damage goes there.
        title: readout.severeDamage > 0
          ? `Neutralized — severe ${readout.severeDamage}`
          : "Neutralized — abilities are 0",
        detail: [
          "A neutralized card has no usable abilities.",
          readout.severeDamage > 0
            ? `Severe damage ${readout.severeDamage} is healed first, 1 per heal action, before the card can recover. Severe damage does not lower abilities further.`
            : "No severe damage remains. Recovering is a separate step from clearing damage.",
          readout.normalDamage > 0
            ? `Normal damage ${readout.normalDamage} on a neutralized card does not change its abilities.`
            : "",
        ].filter(Boolean).join(" "),
        lines,
        glanceLines,
      };
    case "severe":
      return {
        title: `Severe ${readout.severeDamage} does not lower abilities`,
        detail: "Severe damage is not the same as normal damage. This card still uses its full abilities.",
        lines: [],
        glanceLines: [],
      };
    case "altered":
      return {
        title: readout.normalDamage > 0 ? `Damage ${readout.normalDamage}, plus another effect` : "Abilities changed",
        detail: `The number after the arrow is the ability this card can use now.${severeNote}`,
        lines,
        glanceLines,
      };
  }
}

export function damageLessonText(lesson: DamageLesson): string {
  return [lesson.title, lesson.detail, ...lesson.lines].filter(Boolean).join("\n");
}

function wrappedRows(lines: readonly string[], fontSize: number, width: number): number {
  const charWidth = fontSize * 0.56;
  const inner = Math.max(1, width - 16);
  return lines.reduce((rows, entry) => rows + Math.max(1, Math.ceil((entry.length * charWidth) / inner)), 0);
}

function fits(lines: readonly string[], fontSize: number, width: number, height: number): boolean {
  return wrappedRows(lines, fontSize, width) * (fontSize + 3) <= height - 12;
}

function pair(lines: readonly string[]): string[] {
  const rows: string[] = [];
  for (let index = 0; index < lines.length; index += 2) rows.push(lines.slice(index, index + 2).join("   "));
  return rows;
}

export interface DamageBadgeLayout {
  text: string;
  fontSize: number;
}

/**
 * Fit the impairment lesson into the card's lower band.
 * A roomy card, such as a hover enlargement, includes the rule sentence and full ability names.
 */
export function layoutDamageBadge(readout: DamageReadout, width: number, height: number): DamageBadgeLayout {
  const lesson = damageLesson(readout);
  const rich = [lesson.title, lesson.detail, ...lesson.lines].filter(Boolean);
  const glance = [lesson.title, ...lesson.glanceLines];
  const compact = [lesson.title, ...pair(lesson.glanceLines)];
  if (height >= 220) {
    for (const fontSize of [18, 16, 14]) {
      if (fits(rich, fontSize, width, height)) return { text: rich.join("\n"), fontSize };
    }
  }
  for (const fontSize of [15, 13, 12]) {
    if (fits(glance, fontSize, width, height)) return { text: glance.join("\n"), fontSize };
  }
  for (const fontSize of [13, 12, 11]) {
    if (fits(compact, fontSize, width, height)) return { text: compact.join("\n"), fontSize };
  }
  return { text: lesson.title, fontSize: 12 };
}
