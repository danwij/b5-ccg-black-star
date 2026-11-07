/** Keep archive navigation fixed while wrapped recording details scroll below it. */
export function replayArchiveLayout(width: number, height: number, browsingCards: boolean) {
  const compact = width < 900 || width < 1000 && height < 500;
  const stacked = compact && width < 480;
  const count = browsingCards ? 3 : 4;
  const columns = stacked ? 2 : count;
  const buttonW = compact ? (width - 48 - (columns - 1) * 8) / columns : Math.min(180, (width - 72) / 4);
  const bodyY = stacked ? 168 : 116;
  return { compact, body: { x: 24, y: bodyY, w: width - 48, h: Math.max(1, height - bodyY - 16) },
    buttons: Array.from({ length: count }, (_, i) => ({ x: 24 + i % columns * (buttonW + 8),
      y: 55 + Math.floor(i / columns) * 56, w: buttonW, h: 48 })) };
}
