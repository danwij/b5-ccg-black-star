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
}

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
        return band(overlay, scale, 0).rect(2 * scale, 2 * scale, width - 4 * scale, height - 4 * scale).stroke({ color: tone, width: 4 * scale });
      },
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
        return plate.rect(2 * scale, 2 * scale, width - 4 * scale, height - 4 * scale).stroke({ color: tone, width: 4 * scale });
      },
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
    name: { fill: 0xffe9a8, fontFamily: font, stroke: { color: 0x1a212c, width: 3 } }, type: { ...onBand, fontFamily: font, fontStyle: "italic" },
    body: { fill: 0xefe8d6, fontFamily: font }, flavor: { fill: 0xc9c2b0, fontFamily: font, fontStyle: "italic" },
  };
}
