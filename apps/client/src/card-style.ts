import { Graphics } from "pixi.js";
import { ART_WINDOW, CARD_FRAME_WIDTH, TEXT_AREA, TYPE_BAR } from "@b5/card-catalog/face";

/** Card looks a player can choose in settings. "Original" is the printed card; the others repaint the same layout, and "Showcase" also lets the picture fill the card's upper half. */
export const CARD_STYLES = ["Original", "Console", "Steel", "Showcase"] as const;
export type CardStyle = (typeof CARD_STYLES)[number];
export const CARD_STYLE_KEY = "b5.cards.style.v1";

function load(): CardStyle {
  try {
    const saved = localStorage.getItem(CARD_STYLE_KEY);
    return CARD_STYLES.find(value => value === saved) ?? "Original";
  } catch { return "Original"; }
}
let current = load();
export function getCardStyle(): CardStyle { return current; }
export function setCardStyle(value: CardStyle): void {
  current = value;
  try { localStorage.setItem(CARD_STYLE_KEY, value); } catch { /* The current visit still keeps the choice. */ }
}
export const nextCardStyle = (value: CardStyle): CardStyle => CARD_STYLES[(CARD_STYLES.indexOf(value) + 1) % CARD_STYLES.length];

/** One colour per printed frame, so a repainted card still shows its race or card type at a glance. */
const FRAME_TONES: Record<string, number> = { human: 0xd9a25c, centauri: 0xb884dc, narn: 0xe0694a, minbari: 0x62a4e6, "non-aligned": 0x9bbf6a,
  neutral: 0xa8b3bf, vorlon: 0x7fc47a, shadow: 0x8a6bc0, drakh: 0x9c8a5a, event: 0xe8d48a, conflict: 0xe05a4a, aftermath: 0xc08a5a,
  enhancement: 0x6ac0b0, agenda: 0xd0b060, fleet: 0x7aa0d0, contingency: 0xb0b0d0, group: 0xc0a070, location: 0x80b890 };
export const frameTone = (frameFile: string): number => FRAME_TONES[frameFile.replace(/\.\w+$/, "")] ?? 0xa8b3bf;

type TextSkin = { fill: number; fontFamily: string; fontStyle?: "italic"; stroke?: { color: number; width: number } };
export interface CardSkin {
  /** Painted in place of the printed frame image; `scale` is pixels per frame unit. */
  plate(width: number, height: number, scale: number): Graphics;
  name: TextSkin; type: TextSkin; body: TextSkin; flavor: TextSkin;
  /** Where the picture goes, in frame units, when not the printed window; the picture is cropped to fill it. */
  art?: { x: number; y: number; width: number; height: number };
  /** Painted over the picture, under the card's text and badges. */
  overlay?(width: number, height: number, scale: number): Graphics;
  /** An ability badge in this style, in the printed badge's slot at (x, y): a letter medallion and a pointed value bar, as printed. `tone` is the ability's colour. */
  badge(tone: number, x: number, y: number, scale: number): Graphics;
  /** The typeface of the badge's letter and number: one whose digits stand level. */
  badgeFont: string;
  /** Where the badge's letter and number go when not the usual places: centres in frame units from the slot's top-left, and sizes. */
  badgeLayout?: { letterX: number; letterY: number; letterSize: number; valueX: number; valueSize: number };
}
/** Where a badge's letter and number are centred, in frame units from its slot's top-left corner. */
export const BADGE = { letterX: 17, valueX: 44, centreY: 18.5 } as const;
const mix = (from: number, to: number, share: number): number => [16, 8, 0].reduce((colour, shift) =>
  colour | Math.round(((from >> shift) & 255) + (((to >> shift) & 255) - ((from >> shift) & 255)) * share) << shift, 0);
/** The bar: from under the medallion to a point on the right, like the printed badge's. */
const badgeBar = (x: number, y: number, s: number, half: number): number[] => {
  const cy = y + BADGE.centreY * s, left = x + BADGE.letterX * s;
  return [left, cy - half * s, x + 58 * s, cy - half * s, x + 68 * s, cy, x + 58 * s, cy + half * s, left, cy + half * s];
};

/** Showcase's badge: a flag in the ability's colour growing out of the card's left edge, the letter in a darker cell, so it reads over any picture. */
const showcaseBadge: Pick<CardSkin, "badge" | "badgeLayout"> = {
  // The slot starts 8 units in from the card's edge; the flag starts at the edge itself, and its letter clears the card's 4-unit border.
  badgeLayout: { letterX: 10, letterY: 0, letterSize: 17, valueX: 39, valueSize: 23 },
  badge(ability, x, y, s) {
    const cy = y + BADGE.centreY * s, edge = x - 8 * s;
    return new Graphics().poly([edge, cy - 15 * s, x + 52 * s, cy - 15 * s, x + 62 * s, cy, x + 52 * s, cy + 15 * s, edge, cy + 15 * s]).fill(ability)
      .rect(edge, cy - 15 * s, 32 * s, 30 * s).fill({ color: 0x000000, alpha: 0.35 });
  },
};

/** The repaint for a style, or null for the printed card. Every badge, icon and number stays where the printed card has it. */
export function cardSkin(style: CardStyle, frameFile: string): CardSkin | null {
  if (style === "Original") return null;
  const tone = frameTone(frameFile);
  const window = (plate: Graphics, scale: number, fill: number, edge: number) => plate
    .rect((ART_WINDOW.x - 3) * scale, (ART_WINDOW.y - 3) * scale, (ART_WINDOW.width + 6) * scale, (ART_WINDOW.height + 6) * scale).fill(fill).stroke({ color: edge, width: 2 * scale });
  const textBox = (plate: Graphics, scale: number, fill: number, edge: number) => plate
    .rect((TEXT_AREA.x - 6) * scale, (TEXT_AREA.y - 5) * scale, (TEXT_AREA.width + 12) * scale, (TEXT_AREA.bottom - TEXT_AREA.y + 10) * scale).fill(fill).stroke({ color: edge, width: scale });
  // The printed frame's artwork is what tells card types apart at a glance; a repaint says it with a solid band in the frame's colour behind the type line.
  const band = (plate: Graphics, scale: number, inset: number) => plate
    .rect(inset * scale, TYPE_BAR.y * scale, (CARD_FRAME_WIDTH - 2 * inset) * scale, TYPE_BAR.height * scale).fill(tone);
  const onBand = { fill: 0x0b0f15 };
  // Thin and a shade darker than the band, so the table's outline for a playable card is the only bright edge.
  const edgeTone = mix(tone, 0x000000, 0.25);
  if (style === "Showcase") {
    const font = "Segoe UI, Arial, sans-serif", art = { x: 0, y: 0, width: CARD_FRAME_WIDTH, height: TYPE_BAR.y };
    return {
      art,
      plate(width, height, scale) {
        return textBox(new Graphics().rect(0, 0, width, height).fill(0x0b0d12), scale, 0x151a22, tone);
      },
      overlay(width, height, scale) {
        // A shade behind the name, the type band, and the frame's colour around the whole card.
        const overlay = new Graphics().rect(0, 0, width, 46 * scale).fill({ color: 0x000000, alpha: 0.62 });
        return band(overlay, scale, 0).rect(scale, scale, width - 2 * scale, height - 2 * scale).stroke({ color: edgeTone, width: 2 * scale });
      },
      ...showcaseBadge,
      badgeFont: font,
      name: { fill: 0xffffff, fontFamily: font, stroke: { color: 0x000000, width: 3 } }, type: { ...onBand, fontFamily: font },
      body: { fill: 0xeef1f5, fontFamily: font }, flavor: { fill: 0xb9c2cf, fontFamily: font, fontStyle: "italic" },
    };
  }
  if (style === "Console") {
    const font = "Segoe UI, Arial, sans-serif";
    return {
      plate(width, height, scale) {
        const plate = new Graphics().rect(0, 0, width, height).fill(0x0a121c);
        window(plate, scale, 0x05090e, tone);
        textBox(plate, scale, 0x101c2a, 0x2f6f86);
        band(plate, scale, 8);
        return plate.rect(scale, scale, width - 2 * scale, height - 2 * scale).stroke({ color: edgeTone, width: 2 * scale });
      },
      // A readout: a six-sided key for the letter, a dark bar lit along its edge in the ability's colour.
      badge(ability, x, y, s) {
        const cx = x + BADGE.letterX * s, cy = y + BADGE.centreY * s, lit = mix(ability, 0xffffff, 0.45);
        const hex = [0, 1, 2, 3, 4, 5].flatMap(i => [cx + 17 * s * Math.cos(i * Math.PI / 3), cy + 17 * s * Math.sin(i * Math.PI / 3)]);
        return new Graphics().poly(badgeBar(x, y, s, 12)).fill(0x05090e).stroke({ color: lit, width: 1.5 * s })
          .rect(x + 34 * s, y + (BADGE.centreY + 8.5) * s, 22 * s, 1.5 * s).fill({ color: lit, alpha: 0.7 })
          .poly(hex).fill(ability).stroke({ color: lit, width: 2 * s });
      },
      badgeFont: font,
      name: { fill: 0xffffff, fontFamily: font }, type: { ...onBand, fontFamily: font },
      body: { fill: 0xd7eef5, fontFamily: font }, flavor: { fill: 0x8fc3d4, fontFamily: font, fontStyle: "italic" },
    };
  }
  const font = "Georgia, Times New Roman, serif";
  return {
    plate(width, height, scale) {
      const plate = new Graphics().rect(0, 0, width, height).fill(0x46536a), edge = 4 * scale;
      for (let i = 0; i < 40; i++) plate.rect(0, i * height / 40, width, 1.5 * scale).fill({ color: i % 2 ? 0xffffff : 0x000000, alpha: 0.025 }); // brushed metal
      plate.rect(0, 0, width, edge).fill(0x8797ad).rect(0, 0, edge, height).fill(0x8797ad);
      plate.rect(0, height - edge, width, edge).fill(0x1a212c).rect(width - edge, 0, edge, height).fill(0x1a212c);
      window(plate, scale, 0x0b0f15, tone);
      return band(textBox(plate, scale, 0x202936, 0x1a212c), scale, 8);
    },
    // Struck metal: a bevelled bar, lit from the top left like the card's own edge, and a medallion in a steel collar.
    badge(ability, x, y, s) {
      const cx = x + BADGE.letterX * s, cy = y + BADGE.centreY * s, top = y + (BADGE.centreY - 12) * s;
      return new Graphics().poly(badgeBar(x, y, s, 13.5)).fill(0x1a212c)
        .poly(badgeBar(x, y, s, 12)).fill(0x2c3646)
        .rect(x + BADGE.letterX * s, top, 41 * s, 2 * s).fill(0x8797ad)
        .rect(x + BADGE.letterX * s, top + 22 * s, 41 * s, 2 * s).fill(0x141a23)
        .circle(cx, cy, 17 * s).fill(0x1a212c).circle(cx, cy, 15.5 * s).fill(0x8797ad)
        .circle(cx, cy, 13 * s).fill(mix(ability, 0x000000, 0.25)).circle(cx, cy - s, 12 * s).fill(ability);
    },
    badgeFont: "Times New Roman, Georgia, serif", // Georgia's digits hang below the line, which looks broken beside capitals and in a badge
    name: { fill: 0xffe9a8, fontFamily: font, stroke: { color: 0x1a212c, width: 3 } },
    type: { ...onBand, fontFamily: "Times New Roman, Georgia, serif", fontStyle: "italic" },
    body: { fill: 0xefe8d6, fontFamily: font }, flavor: { fill: 0xc9c2b0, fontFamily: font, fontStyle: "italic" },
  };
}
