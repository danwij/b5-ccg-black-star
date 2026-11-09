import { Graphics } from "pixi.js";

/** An eight-point Chaos emblem, sized like the printed mark symbols. */
export function chaosSymbol(size: number): Graphics {
  const points: number[] = [];
  for (let i = 0; i < 16; i++) {
    const angle = i * Math.PI / 8 - Math.PI / 2, radius = size * (i % 2 ? 0.19 : 0.46);
    points.push(size / 2 + Math.cos(angle) * radius, size / 2 + Math.sin(angle) * radius);
  }
  const icon = new Graphics().poly(points).fill(0x8454ab).stroke({color: 0x271333, width: size * 0.045});
  icon.circle(size / 2, size / 2, size * 0.12).fill(0xead7f6).stroke({color: 0x271333, width: size * 0.03});
  icon.label = "chaos-token";
  return icon;
}

/** A bounded row of symbols; large counts retain an exact numeric total. */
export function chaosSymbolLayout(count: number | undefined, slots: number) {
  if (!Number.isSafeInteger(count) || count! <= 0) return {copies: 0, total: undefined};
  return count! <= Math.max(1, Math.min(6, slots)) ? {copies: count!, total: undefined} : {copies: 1, total: count};
}
