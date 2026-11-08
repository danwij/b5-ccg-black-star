export interface ChromeRect { x: number; y: number; w: number; h: number }
/** Desktop sidebar slides offscreen when collapsed, leaving its edge tab. */
export function tableChromeLayout(width: number, height: number, expanded = false, transportHeight = 0, statusHeight = 0, hand = false) {
  const compact = width < 900;
  const available = Math.max(1, height - transportHeight);
  const panelHeight = compact ? Math.min(available, expanded && hand && available < 500 ? Math.max(52, available - statusHeight - 1) : expanded ? Math.max(52, Math.min(360, available * (hand ? 0.65 : 0.48))) : 52) : available;
  const panel: ChromeRect = { x: compact || expanded ? 0 : -280, y: compact ? available - panelHeight : 0, w: compact ? width : 280, h: panelHeight };
  const tab: ChromeRect = { x: panel.x + panel.w, y: Math.max(0, (available - 64) / 2), w: 28, h: Math.min(64, available) };
  const boardLeft = !compact && expanded ? 292 : 0;
  return { compact, panel, tab, headerHeight: compact ? Math.min(52, panelHeight) : 0,
    board: { x: boardLeft, y: compact ? statusHeight : 0, w: Math.max(1, width - boardLeft), h: compact ? Math.max(1, panel.y - statusHeight) : available } };
}
export function insideChrome(rect: ChromeRect, x: number, y: number): boolean {
  return x >= rect.x && y >= rect.y && x <= rect.x + rect.w && y <= rect.y + rect.h;
}
