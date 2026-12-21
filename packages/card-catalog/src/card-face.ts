export const CARD_FRAME_WIDTH = 356;
export const CARD_FRAME_HEIGHT = 510;

/** Measured from the white art window on graphics/human.jpg. */
export const ART_WINDOW = { x: 39, y: 53, width: 303, height: 201 } as const;

/**
 * Ability badges on the left edge of the art window (printed layout).
 * Measured from a scanned Premier/Crusade character (Mr. Jones): letter disc
 * sits left of the silver art frame (ART_WINDOW.x = 39); the colored bar and
 * pointer overlap the frame into the portrait. Centers are ~41px apart with
 * only a few pixels of gap — tightly packed, not spread through the art.
 * Four fixed printed slots (not compacted when some are absent).
 * R1: Diplomacy top, Intrigue upper-middle, Psi lower-middle, Leadership bottom.
 * Military shares the Psi slot on characters; on fleets/locations it uses the bottom slot.
 */
export const ABILITY_STACK = { x: 8, y: 70, width: 66, height: 37, gap: 4 } as const;

export type AbilityKind = "diplomacy" | "intrigue" | "psi" | "military" | "leadership";

/** Fixed vertical slot index per ability (0 = top … 3 = bottom). */
export const ABILITY_SLOT: Record<AbilityKind, number> = {
  diplomacy: 0,
  intrigue: 1,
  psi: 2,
  military: 2,
  leadership: 3,
} as const;

export function abilitySlotIndex(ability: AbilityKind, primaryType: string): number {
  if (ability === "military" && (primaryType === "Fleet" || primaryType === "Location")) return 3;
  return ABILITY_SLOT[ability];
}

export function abilitySlotY(ability: AbilityKind, primaryType: string): number {
  const slot = abilitySlotIndex(ability, primaryType);
  return ABILITY_STACK.y + slot * (ABILITY_STACK.height + ABILITY_STACK.gap);
}

/**
 * Measured from badge PNGs: letter disc left, saturated value bar ~29–58px of 90,
 * center ≈ 0.48 across / 0.49 down.
 */
export const ABILITY_VALUE = {
  xRatio: 0.483,
  yRatio: 0.49,
  /** Value-bar width as a fraction of the badge sprite width. */
  barWidthRatio: 30 / 90,
} as const;

export const TYPE_BAR = { y: 258, height: 28 } as const;

export const TEXT_AREA = { x: 28, y: 296, width: 300, bottom: 460 } as const;

/** Bottom-right influence seal on the printed frame (inset so it stays inside the border). */
export const COST_ANCHOR = { x: 328, y: 478 } as const;

export const MARK_ANCHOR = { x: 13, y: 488 } as const;

const TYPE_FRAMES: Record<string, string> = {
  Aftermath: "aftermath.jpg",
  Agenda: "agenda.jpg",
  Conflict: "conflict.jpg",
  Contingency: "contingency.jpg",
  Enhancement: "enhancement.jpg",
  Event: "event.jpg",
  Fleet: "fleet.jpg",
  Group: "group.jpg",
  Location: "location.jpg",
};

const RACE_FRAMES: Record<string, string> = {
  Human: "human.jpg",
  Minbari: "minbari.jpg",
  Narn: "narn.jpg",
  Centauri: "centauri.jpg",
  "Non-Aligned": "non-aligned.jpg",
  Neutral: "neutral.jpg",
  Drakh: "drakh.jpg",
  Shadow: "shadow.jpg",
  Vorlon: "vorlon.jpg",
};

export function imageSlugVariants(name: string): string[] {
  const withComma = name.trim().toLowerCase().replace(/[!?]/g, "").replace(/\//g, "-").replace(/\s+/g, "_");
  return [...new Set([withComma, withComma.replace(/,/g, "")])];
}

export function frameFile(primaryType: string, race: string | null): string {
  if (primaryType === "Character") return RACE_FRAMES[race ?? ""] ?? "neutral.jpg";
  return TYPE_FRAMES[primaryType] ?? "neutral.jpg";
}

export interface CardRuling {
  id: string;
  kind: "errata" | "clarification";
  text: string;
  ruleset: string;
  sourceTitle: string;
  sourceUrl: string;
  locator: string;
  /** Date of the ruling, not the compilation date. */
  rulingDate: string | null;
}

export interface OwnerCardFace {
  /** Edition-based approximation approved by the owner; not an image transcription. */
  printingCopyrightYear?:number;
  printingCopyrightBasis?:"verified"|"owner-approved-edition";
  /** Admin catalogue projection: enabled rules with a resolvable behavior (or a vanilla body). */
  rulesImplemented?: boolean;
  /** Match-only counters, distinct from rules marks and printed traits. */
  chaosTokens?: number;
  /** Exact rules-definition aliases for this printing's artwork. */
  definitionIds?: string[];
  rulings?: CardRuling[];
  id: string;
  printingId: number;
  name: string;
  conflictTokenName?: string;
  primaryType: string;
  subtype: string;
  race: string | null;
  edition: string;
  rarity: string;
  printedCost: number | null;
  abilities: Partial<Record<"diplomacy" | "intrigue" | "psi" | "military" | "leadership", number>>;
  marks: Partial<Record<"conspiracy" | "destiny" | "doom" | "strife" | "shadow" | "vorlon", number>>;
  boldText: string;
  rulesText: string;
  flavorText: string;
  imageFile: string | null;
  frameFile: string;
  coverage: "normalized";
  enabled: false;
}
