export interface PanelRect { x: number; y: number; w: number; h: number }
export interface TutorialObstacles { cards: readonly PanelRect[]; controls?: readonly PanelRect[]; reserved?: readonly PanelRect[] }
export interface TutorialPlacement extends PanelRect { compact: boolean }

export function rectanglesOverlap(a: PanelRect, b: PanelRect, gap = 0): boolean {
  return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}

/** Prefer the middle of the viewport, with every card treated as a hard exclusion. */
export function placeTutorialPanel(viewport: { w: number; h: number }, preferred: { w: number; h: number; minimumHeight: number }, obstacles: TutorialObstacles): TutorialPlacement | null {
  const margin = 12, gap = 12;
  const cards = [...obstacles.cards, ...(obstacles.reserved ?? [])].filter(r => r.w > 0 && r.h > 0 && r.x < viewport.w && r.y < viewport.h && r.x + r.w > 0 && r.y + r.h > 0);
  const variants = [
    { w: preferred.w, h: preferred.h, compact: false },
    { w: preferred.w, h: Math.min(preferred.h, preferred.minimumHeight), compact: false },
    // A populated opponent row can leave only the control sidebar clear. Keep
    // the lesson readable there before falling back to a title-only strip.
    { w: Math.min(preferred.w, 256), h: Math.min(viewport.h - 2 * margin, Math.max(preferred.h, 366)), compact: false },
    { w: Math.min(preferred.w, 260), h: 48, compact: true },
    { w: Math.min(preferred.w, 180), h: 48, compact: true },
  ];
  for (const size of variants) {
    if (size.w > viewport.w - 2 * margin || size.h > viewport.h - 2 * margin) continue;
    const clampX = (x: number) => Math.max(margin, Math.min(viewport.w - size.w - margin, x));
    const clampY = (y: number) => Math.max(margin, Math.min(viewport.h - size.h - margin, y));
    const xs = new Set([(viewport.w - size.w) / 2, margin, viewport.w - size.w - margin,
      ...cards.flatMap(r => [r.x - size.w - gap, r.x + r.w + gap])].map(clampX));
    const ys = new Set([(viewport.h - size.h) / 2, margin, viewport.h - size.h - margin,
      ...cards.flatMap(r => [r.y - size.h - gap, r.y + r.h + gap])].map(clampY));
    let best: TutorialPlacement | null = null, bestScore = Infinity;
    for (const x of xs) for (const y of ys) {
      const rect = { ...size, x, y };
      if (cards.some(card => rectanglesOverlap(rect, card, gap - 0.01))) continue;
      const coveredControls = (obstacles.controls ?? []).reduce((sum, r) => sum + Math.max(0, Math.min(x + size.w, r.x + r.w) - Math.max(x, r.x)) * Math.max(0, Math.min(y + size.h, r.y + r.h) - Math.max(y, r.y)), 0);
      const score = Math.hypot(x + size.w / 2 - viewport.w / 2, y + size.h / 2 - viewport.h / 2) +
        coveredControls / (size.w * size.h) * Math.hypot(viewport.w, viewport.h) * 2;
      if (score < bestScore) { best = rect; bestScore = score; }
    }
    if (best) return best;
  }
  return null;
}
