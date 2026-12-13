import { Container, Graphics, Text } from "pixi.js";
import type { HitBox } from "./layout";
import { MENU_FOCUS, MENU_GLOW, MENU_PANEL, MENU_PANEL_BORDER, MENU_STAR, MENU_TONES, menuSky, type MenuTone } from "./menu-palette";

export type { MenuTone };
type Rect = Pick<HitBox, "x" | "y" | "w" | "h">;

/** Star field and soft glow behind menu screens. Same picture for the same size. */
export function menuBackdrop(width: number, height: number): Graphics {
  const g = new Graphics(), sky = menuSky(width, height);
  for (let i = 40; i > 0; i--) g.circle(sky.cx, sky.cy, sky.reach * i / 40).fill({ color: MENU_GLOW, alpha: 0.011 });
  for (const star of sky.stars) g.circle(star.x, star.y, star.r).fill({ color: MENU_STAR, alpha: star.alpha });
  return g;
}

/** Panel behind a column of menu content. */
export function menuPanel(x: number, y: number, w: number, h: number, border = MENU_PANEL_BORDER): Graphics {
  return new Graphics().roundRect(x, y, w, h, 12).fill({ color: MENU_PANEL, alpha: 0.78 }).stroke({ color: border, width: 1 });
}

/** Button body only, for screens that place their own label. */
export function menuButtonBox(g: Graphics, rect: Rect, tone: MenuTone = "normal", focused = false): Graphics {
  const style = MENU_TONES[tone];
  g.roundRect(rect.x, rect.y, rect.w, rect.h, 6).fill({ color: style.fill, alpha: 0.94 })
    .stroke({ color: focused ? MENU_FOCUS : style.border, width: focused ? 3 : 1 });
  if (style.bar && rect.h >= 24) g.roundRect(rect.x + 1, rect.y + 6, 3, rect.h - 12, 1.5).fill(style.bar);
  return g;
}

/** One menu button drawn exactly inside its hit box. */
export function menuButton(hit: HitBox, tone: MenuTone = "normal", fontSize = 16, pad = 18, focused = false): Container {
  const root = new Container();
  const label = new Text({
    text: hit.label ?? "",
    style: { fill: MENU_TONES[tone].text, fontFamily: "Georgia, serif", fontSize, wordWrap: true, wordWrapWidth: Math.max(1, hit.w - pad * 2 + 4) },
  });
  label.x = hit.x + pad;
  label.y = hit.y + (hit.h - label.height) / 2;
  root.addChild(menuButtonBox(new Graphics(), hit, tone, focused), label);
  return root;
}

/** Pointer-hover highlight for a menu button; clears when there is no box. */
export function menuHover(g: Graphics, hit?: HitBox): void {
  g.clear();
  if (hit) g.roundRect(hit.x, hit.y, hit.w, hit.h, 6).fill({ color: 0xffffff, alpha: 0.07 }).stroke({ color: MENU_TONES.primary.bar, width: 1 });
}

/** Backdrop for screens that rebuild on every redraw: one Graphics, rebuilt only when the size changes. */
export function cachedMenuBackdrop(): (width: number, height: number) => Graphics {
  let cached: Graphics | undefined, key = "";
  return (width, height) => {
    if (!cached || cached.destroyed || key !== `${width}x${height}`) { cached?.destroy(); cached = menuBackdrop(width, height); key = `${width}x${height}`; }
    return cached;
  };
}
