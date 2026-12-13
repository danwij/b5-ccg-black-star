/** Shared menu colours, plus 2D-context drawing for the dialogs that do not use Pixi. */
export type MenuTone = "primary" | "normal" | "quiet" | "selected" | "disabled" | "danger";
type Rect = { x: number; y: number; w: number; h: number };

export const MENU_TONES: Record<MenuTone, { fill: number; border: number; bar: number; text: string }> = {
  primary: { fill: 0x27463a, border: 0x8f7d4c, bar: 0xe0bd6a, text: "#fff6dc" },
  normal: { fill: 0x1d3329, border: 0x47695a, bar: 0x6aa384, text: "#f7f3ea" },
  quiet: { fill: 0x16261f, border: 0x2f4a3c, bar: 0, text: "#c8d2c4" },
  selected: { fill: 0x33513f, border: 0xe0bd6a, bar: 0xe0bd6a, text: "#ffe7a2" },
  disabled: { fill: 0x18221e, border: 0x26352d, bar: 0, text: "#7d8c84" },
  danger: { fill: 0x4a2623, border: 0x9a5a52, bar: 0xd9796c, text: "#f7f3ea" },
};
export const MENU_FOCUS = 0xf4e7c5, MENU_PANEL = 0x0b1611, MENU_PANEL_BORDER = 0x2f4a3c, MENU_GLOW = 0x2c6a52, MENU_STAR = 0xe8f0e4;
const css = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

/** Star positions and the glow centre, so Pixi and 2D backdrops are the same picture. */
export function menuSky(width: number, height: number) {
  let seed = 20261213;
  const next = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const stars = Array.from({ length: Math.min(220, Math.floor(width * height / 9000)) },
    () => ({ x: next() * width, y: next() * height, r: 0.5 + next() * 1.1, alpha: 0.15 + next() * 0.5 }));
  return { cx: width * 0.78, cy: height * 0.4, reach: Math.max(width, height) * 0.7, stars };
}

export function menuBackdrop2d(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const sky = menuSky(width, height);
  ctx.fillStyle = "#102018"; ctx.fillRect(0, 0, width, height);
  // A gradient, not the stacked circles Pixi uses: 8-bit 2D canvases round those faint layers away.
  const glow = ctx.createRadialGradient(sky.cx, sky.cy, 0, sky.cx, sky.cy, sky.reach);
  glow.addColorStop(0, `${css(MENU_GLOW)}5c`); glow.addColorStop(1, `${css(MENU_GLOW)}00`);
  ctx.fillStyle = glow; ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = css(MENU_STAR);
  for (const star of sky.stars) { ctx.globalAlpha = star.alpha; ctx.beginPath(); ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2); ctx.fill(); }
  ctx.globalAlpha = 1;
}

export function menuPanel2d(ctx: CanvasRenderingContext2D, rect: Rect): void {
  ctx.beginPath(); ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 12);
  ctx.fillStyle = "#0e1b15"; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = css(MENU_TONES.primary.border); ctx.stroke();
}

/** Draws the button body and leaves fillStyle set to the tone's label colour. */
export function menuButton2d(ctx: CanvasRenderingContext2D, rect: Rect, tone: MenuTone = "normal", focused = false): void {
  const style = MENU_TONES[tone];
  ctx.beginPath(); ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 6);
  ctx.fillStyle = css(style.fill); ctx.fill();
  ctx.lineWidth = focused ? 2 : 1; ctx.strokeStyle = css(focused ? MENU_FOCUS : style.border); ctx.stroke(); ctx.lineWidth = 1;
  if (style.bar) { ctx.fillStyle = css(style.bar); ctx.fillRect(rect.x + 1, rect.y + 6, 3, rect.h - 12); }
  ctx.fillStyle = style.text;
}
