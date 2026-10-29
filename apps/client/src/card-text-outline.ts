export const CARD_TEXT_OUTLINES = [
  { id: "off", label: "Off", width: 0 },
  { id: "subtle", label: "Subtle", width: 0.2 },
  { id: "medium", label: "Medium", width: 0.35 },
  { id: "strong", label: "Strong", width: 0.5 },
] as const;

export type CardTextOutline = (typeof CARD_TEXT_OUTLINES)[number]["id"];
const STORAGE_KEY = "b5.preview.cardTextOutline";

export function parseCardTextOutline(value: unknown): CardTextOutline {
  return CARD_TEXT_OUTLINES.find((entry) => entry.id === value)?.id ?? "off";
}

function load(): CardTextOutline {
  try { return parseCardTextOutline(localStorage.getItem(STORAGE_KEY)); }
  catch { return "off"; }
}

let current = load();
export function getCardTextOutline(): CardTextOutline { return current; }
export function cardTextOutlineLabel(): string {
  return CARD_TEXT_OUTLINES.find((entry) => entry.id === current)!.label;
}
export function cycleCardTextOutline(): void {
  const index = CARD_TEXT_OUTLINES.findIndex((entry) => entry.id === current);
  current = CARD_TEXT_OUTLINES[(index + 1) % CARD_TEXT_OUTLINES.length].id;
  try { localStorage.setItem(STORAGE_KEY, current); }
  catch { /* Keep the choice for this visit when storage is unavailable. */ }
}

/** Width is in card-face coordinates; it scales with the card like the glyphs. */
export function cardTextOutlineStroke(scale: number, setting: CardTextOutline) {
  const width = CARD_TEXT_OUTLINES.find((entry) => entry.id === setting)!.width * scale;
  return width ? { color: "#fff4d6", width, alpha: 0.55, join: "round" as const } : undefined;
}
