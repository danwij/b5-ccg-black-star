export interface ChromeRect { x: number; y: number; w: number; h: number }
/** Desktop dimensions are deliberately identical to the original sidebar. */
export function tableChromeLayout(width: number, height: number, expanded = false, transportHeight = 0, statusHeight = 0, hand = false) {
  const compact = width < 900;
  const available = Math.max(1, height - transportHeight);
  const panelHeight = compact ? Math.min(available, expanded && hand && available < 500 ? Math.max(52, available - statusHeight - 1) : expanded ? Math.max(52, Math.min(360, available * (hand ? 0.65 : 0.48))) : 52) : available;
  const panel: ChromeRect = { x: 0, y: compact ? available - panelHeight : 0, w: compact ? width : 280, h: panelHeight };
  return { compact, panel, headerHeight: compact ? Math.min(52, panelHeight) : 0,
    board: { x: compact ? 0 : 292, y: compact ? statusHeight : 0, w: Math.max(1, width - (compact ? 0 : 292)), h: compact ? Math.max(1, panel.y - statusHeight) : available } };
}
export function insideChrome(rect: ChromeRect, x: number, y: number): boolean {
  return x >= rect.x && y >= rect.y && x <= rect.x + rect.w && y <= rect.y + rect.h;
}
