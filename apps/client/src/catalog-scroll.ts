import { Container, Graphics } from "pixi.js";

export function clampScroll(value: number, max: number): number {
  if (max <= 0) return 0;
  return Math.min(max, Math.max(0, value));
}

/** Convert wheel events into canvas pixels (trackpads, mouse wheels, line/page modes). */
export function normalizeWheelDelta(event: WheelEvent, lineHeight = 48): number {
  let dy = event.deltaY;
  // 0 = pixels, 1 = lines, 2 = pages
  if (event.deltaMode === 1) dy *= lineHeight;
  else if (event.deltaMode === 2) dy *= lineHeight * 12;
  // Mouse wheels often report ±100; keep that snappy. Trackpads report small continuous values.
  return dy;
}

export interface ScrollbarMetrics {
  trackX: number;
  trackY: number;
  trackW: number;
  trackH: number;
  thumbY: number;
  thumbH: number;
  maxScroll: number;
}

export function scrollbarMetrics(
  trackX: number,
  trackY: number,
  trackW: number,
  trackH: number,
  scroll: number,
  maxScroll: number,
  contentH: number,
  viewportH: number,
): ScrollbarMetrics {
  if (maxScroll <= 0 || contentH <= viewportH) {
    return { trackX, trackY, trackW, trackH, thumbY: trackY, thumbH: trackH, maxScroll: 0 };
  }
  const thumbH = Math.max(28, (viewportH / contentH) * trackH);
  const travel = Math.max(1, trackH - thumbH);
  const thumbY = trackY + (scroll / maxScroll) * travel;
  return { trackX, trackY, trackW, trackH, thumbY, thumbH, maxScroll };
}

export function scrollFromThumbY(metrics: ScrollbarMetrics, pointerY: number): number {
  if (metrics.maxScroll <= 0) return 0;
  const travel = Math.max(1, metrics.trackH - metrics.thumbH);
  const ratio = clampScroll(pointerY - metrics.trackY - metrics.thumbH / 2, travel) / travel;
  return ratio * metrics.maxScroll;
}

/** Draw a slim results scrollbar; returns hit targets for track and thumb. */
export function drawScrollbar(
  parent: Container,
  metrics: ScrollbarMetrics,
): { trackHit: { x: number; y: number; w: number; h: number }; thumbHit: { x: number; y: number; w: number; h: number } } {
  const { trackX, trackY, trackW, trackH, thumbY, thumbH, maxScroll } = metrics;
  const track = new Graphics();
  track.roundRect(trackX, trackY, trackW, trackH, 3).fill({ color: 0x1b2a22, alpha: maxScroll > 0 ? 0.95 : 0.35 });
  parent.addChild(track);

  const thumb = new Graphics();
  thumb.roundRect(trackX + 1, thumbY, Math.max(4, trackW - 2), thumbH, 3).fill(maxScroll > 0 ? 0x6aa384 : 0x3d5c49);
  parent.addChild(thumb);

  return {
    trackHit: { x: trackX, y: trackY, w: trackW, h: trackH },
    thumbHit: { x: trackX, y: thumbY, w: trackW, h: thumbH },
  };
}

export function virtualWindow(
  scroll: number,
  rowH: number,
  viewportH: number,
  cols: number,
  total: number,
  overscan = 1,
): { startRow: number; endRow: number; startIndex: number; endIndex: number } {
  const startRow = Math.max(0, Math.floor(scroll / rowH) - overscan);
  const endRow = Math.ceil((scroll + viewportH) / rowH) + overscan;
  const startIndex = startRow * cols;
  const endIndex = Math.min(total, endRow * cols);
  return { startRow, endRow, startIndex, endIndex };
}
