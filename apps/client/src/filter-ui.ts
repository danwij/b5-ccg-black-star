import { Container, Graphics, Text } from "pixi.js";
import {
  emptyFilterState,
  FILTER_PANEL_LABELS,
  FILTER_PANEL_ORDER,
  panelIsActive,
  selectedRange,
  type CatalogFilterOptions,
  type CatalogFilterState,
  type FilterPanelId,
  type RangeKey,
  type ValueRange,
} from "./catalog-filters";

export interface FilterHit {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FilterUiModel {
  root: Container;
  hits: FilterHit[];
  height: number;
  numberFields: Array<{ key: string; x: number; y: number; w: number; h: number; label: string; value: string }>;
  panelOffsets: Partial<Record<FilterPanelId, number>>;
}

const PANEL_W = 248;

function checkbox(root: Container, hits: FilterHit[], x: number, y: number, checked: boolean, label: string, hitId: string, touch = false): number {
  const box = new Graphics();
  box.roundRect(x, y, 16, 16, 2).fill(checked ? 0x6aa384 : 0x1b2a22).stroke({ width: 1, color: 0x8a9688 });
  root.addChild(box);
  const text = new Text({
    text: label,
    style: { fill: "#e8eee4", fontFamily: "Georgia, serif", fontSize: 12, wordWrap: true, wordWrapWidth: PANEL_W - 40 },
  });
  text.x = x + 22;
  text.y = y;
  root.addChild(text);
  const h = Math.max(touch ? 44 : 18, text.height + 4);
  hits.push({ id: hitId, x, y, w: PANEL_W - 8, h });
  return h;
}

function heading(root: Container, hits: FilterHit[], title: string, y: number, panel: FilterPanelId, touch = false): number {
  const bar = new Graphics();
  bar.roundRect(0, y, PANEL_W, touch ? 44 : 26, 4).fill(0x24352c);
  root.addChild(bar);
  const text = new Text({
    text: title,
    style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: 13, fontWeight: "700" },
  });
  text.x = 8;
  text.y = y + 5;
  root.addChild(text);
  const close = new Text({
    text: "✕",
    style: { fill: "#c8d2c4", fontFamily: "Arial, sans-serif", fontSize: 13 },
  });
  close.x = PANEL_W - 22;
  close.y = y + 4;
  root.addChild(close);
  hits.push({ id: `close:${panel}`, x: PANEL_W - (touch ? 44 : 28), y, w: touch ? 44 : 28, h: touch ? 44 : 26 });
  return touch ? 48 : 30;
}

function numberRow(
  root: Container,
  fields: FilterUiModel["numberFields"],
  y: number,
  label: string,
  key: string,
  value: string,
  touch = false,
): number {
  const text = new Text({
    text: label,
    style: { fill: "#c8d2c4", fontFamily: "Georgia, serif", fontSize: 12 },
  });
  text.x = 8;
  text.y = y;
  root.addChild(text);
  const fieldY = y + 18;
  const box = new Graphics();
  box.roundRect(8, fieldY, PANEL_W - 16, touch ? 44 : 28, 4).fill(0x1b2a22).stroke({ width: 1, color: 0x3d5c49 });
  root.addChild(box);
  const shown = new Text({
    text: value || "—",
    style: { fill: value ? "#f7f3ea" : "#8a9688", fontFamily: "Georgia, serif", fontSize: 13 },
  });
  shown.x = 16;
  shown.y = fieldY + 6;
  root.addChild(shown);
  fields.push({ key, x: 8, y: fieldY, w: PANEL_W - 16, h: touch ? 44 : 28, label, value });
  return touch ? 68 : 52;
}

/** Dual-thumb range control matching veistgeir.com ability filters. */
function rangeSelect(
  root: Container,
  hits: FilterHit[],
  y: number,
  label: string,
  key: RangeKey,
  bounds: ValueRange,
  state: CatalogFilterState,
  touch = false,
): number {
  const [low, high] = selectedRange(state, key, bounds);
  const span = Math.max(1, bounds.max - bounds.min);
  const trackX = 16;
  const trackW = PANEL_W - 32;
  const trackY = y + 28;
  const caption = new Text({
    text: `${label}: ${low} – ${high}`,
    style: { fill: "#e8eee4", fontFamily: "Georgia, serif", fontSize: 13 },
  });
  caption.x = 8;
  caption.y = y;
  root.addChild(caption);
  const track = new Graphics();
  track.roundRect(trackX, trackY, trackW, 6, 3).fill(0x444444);
  root.addChild(track);
  const lowRatio = (low - bounds.min) / span;
  const highRatio = (high - bounds.min) / span;
  const fill = new Graphics();
  fill.roundRect(trackX + lowRatio * trackW, trackY, Math.max(4, (highRatio - lowRatio) * trackW), 6, 3).fill(0x6aa384);
  root.addChild(fill);
  const trackHit = { id: `range:${key}:track`, x: trackX, y: trackY - (touch ? 18 : 10), w: trackW, h: touch ? 44 : 26 };
  if (touch) hits.push(trackHit);
  const thumb = (ratio: number, which: "min" | "max") => {
    const cx = trackX + ratio * trackW;
    const cy = trackY + 3;
    const knob = new Graphics();
    knob.circle(cx, cy, 8).fill(0xffffff).stroke({ width: 2, color: 0x888888 });
    root.addChild(knob);
    hits.push({ id: `range:${key}:${which}`, x: cx - (touch ? 22 : 12), y: cy - (touch ? 22 : 12), w: touch ? 44 : 24, h: touch ? 44 : 24 });
  };
  thumb(lowRatio, "min");
  thumb(highRatio, "max");
  if (!touch) hits.push(trackHit);
  return touch ? 72 : 56;
}

export function rangeValueAt(bounds: ValueRange, trackX: number, trackW: number, pointerX: number): number {
  const span = Math.max(1, bounds.max - bounds.min);
  const ratio = Math.min(1, Math.max(0, (pointerX - trackX) / trackW));
  return Math.round(bounds.min + ratio * span);
}

export function buildFilterUi(
  state: CatalogFilterState,
  options: CatalogFilterOptions,
  originX: number,
  originY: number,
  maxHeight: number,
  scrollY: number,
  touch = false,
): FilterUiModel {
  const root = new Container();
  root.x = originX;
  root.y = originY;
  const content = new Container();
  content.y = -scrollY;
  root.addChild(content);
  const hits: FilterHit[] = [];
  const numberFields: FilterUiModel["numberFields"] = [];
  const panelOffsets: FilterUiModel["panelOffsets"] = {};
  let y = 0;

  const closedPanels = () => {
    const addLabel = new Text({
      text: "Add filter",
      style: { fill: "#c8d2c4", fontFamily: "Georgia, serif", fontSize: 12 },
    });
    addLabel.x = 0;
    addLabel.y = y;
    content.addChild(addLabel);
    y += 18;

    for (const panel of FILTER_PANEL_ORDER) {
      if (panel === "rulesImplementation" && !options.rulesImplementation) continue;
      if (state.openPanels.has(panel)) continue;
      const active = panelIsActive(state, panel, options.abilityRanges);
      const row = new Graphics();
      row.roundRect(0, y, PANEL_W, touch ? 44 : 28, 4).fill(0x1b2a22);
      content.addChild(row);
      const label = new Text({
        text: active ? `• ${FILTER_PANEL_LABELS[panel]}` : FILTER_PANEL_LABELS[panel],
        style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 13 },
      });
      label.x = 10;
      label.y = y + 6;
      content.addChild(label);
      hits.push({ id: `open:${panel}`, x: 0, y, w: PANEL_W, h: touch ? 44 : 28 });
      y += touch ? 48 : 32;
    }

    y += 8;
  };
  const openPanels = () => {
    for (const panel of FILTER_PANEL_ORDER) {
      if (panel === "rulesImplementation" && !options.rulesImplementation) continue;
      if (!state.openPanels.has(panel)) continue;
      panelOffsets[panel] = y;
      y += heading(content, hits, FILTER_PANEL_LABELS[panel], y, panel, touch);
      if (panel === "rulesImplementation") {
        for (const value of options.rulesImplementation ?? []) y += checkbox(content, hits, 8, y, state.rulesImplementation.has(value), value, `set:rulesImplementation:${value}`, touch) + 4;
      } else if (panel === "types") {
        for (const value of options.types) y += checkbox(content, hits, 8, y, state.types.has(value), value, `set:types:${value}`, touch) + 4;
      } else if (panel === "subtypes") {
        for (const value of options.subtypes) y += checkbox(content, hits, 8, y, state.subtypes.has(value), value, `set:subtypes:${value}`, touch) + 4;
      } else if (panel === "marks") {
        for (const value of options.marks) y += checkbox(content, hits, 8, y, state.marks.has(value), value, `set:marks:${value}`, touch) + 4;
      } else if (panel === "races") {
        for (const value of options.races) y += checkbox(content, hits, 8, y, state.races.has(value), value, `set:races:${value}`, touch) + 4;
      } else if (panel === "editions") {
        for (const value of options.editions) y += checkbox(content, hits, 8, y, state.editions.has(value), value, `set:editions:${value}`, touch) + 4;
      } else if (panel === "rarity") {
        for (const value of options.rarity) y += checkbox(content, hits, 8, y, state.rarity.has(value), value, `set:rarity:${value}`, touch) + 4;
      } else if (panel === "cost") {
        y += numberRow(content, numberFields, y, "Minimum cost:", "costMin", state.costMin, touch);
        y += numberRow(content, numberFields, y, "Maximum cost:", "costMax", state.costMax, touch);
      } else if (panel === "diplomacy" || panel === "intrigue" || panel === "psi" || panel === "leadership" || panel === "military") {
        y += rangeSelect(content, hits, y, FILTER_PANEL_LABELS[panel], panel, options.abilityRanges[panel], state, touch);
      }
      y += 10;
    }

  };
  if (touch) { openPanels(); closedPanels(); } else { closedPanels(); openPanels(); }

  const clear = new Graphics();
  clear.roundRect(0, y, PANEL_W, touch ? 44 : 30, 4).fill(0x3d5c49);
  content.addChild(clear);
  const clearLabel = new Text({
    text: "Clear filters",
    style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 13 },
  });
  clearLabel.x = 12;
  clearLabel.y = y + 6;
  content.addChild(clearLabel);
  hits.push({ id: "clear", x: 0, y, w: PANEL_W, h: touch ? 44 : 30 });
  y += touch ? 48 : 36;

  const mask = new Graphics();
  mask.rect(0, 0, PANEL_W + 4, maxHeight).fill(0xffffff);
  root.addChild(mask);
  content.mask = mask;

  const shifted = hits.map((hit) => ({
    ...hit,
    x: hit.x + originX,
    y: hit.y - scrollY + originY,
  })).filter((hit) => hit.y + hit.h > originY && hit.y < originY + maxHeight);

  const shiftedFields = numberFields.map((field) => ({
    ...field,
    x: field.x + originX,
    y: field.y - scrollY + originY,
  }));

  return { root, panelOffsets, hits: touch ? shifted.map(hit => ({ ...hit, h: Math.max(0, Math.min(hit.y + hit.h, originY + maxHeight) - Math.max(hit.y, originY)), y: Math.max(hit.y, originY) })) : shifted, height: y, numberFields: touch ? shiftedFields.filter(field => field.y >= originY && field.y + field.h <= originY + maxHeight) : shiftedFields };
}

export function hitFilter(hits: readonly FilterHit[], x: number, y: number): FilterHit | null {
  for (let index = hits.length - 1; index >= 0; index -= 1) {
    const hit = hits[index];
    if (x >= hit.x && y >= hit.y && x <= hit.x + hit.w && y <= hit.y + hit.h) return hit;
  }
  return null;
}

export function applyFilterHit(
  state: CatalogFilterState,
  hitId: string,
  ranges?: CatalogFilterOptions["abilityRanges"],
): CatalogFilterState {
  if (hitId === "clear") {
    const query = state.query;
    return { ...emptyCopied(query) };
  }
  if (hitId.startsWith("open:")) {
    const panel = hitId.slice(5) as FilterPanelId;
    const openPanels = new Set(state.openPanels);
    openPanels.add(panel);
    const next = { ...state, openPanels };
    // Seed dual-range filters to the full DB span when first opened (site behavior).
    if (ranges && (panel === "diplomacy" || panel === "intrigue" || panel === "psi" || panel === "leadership" || panel === "military")) {
      const bounds = ranges[panel];
      const minKey = `${panel}Min` as keyof CatalogFilterState;
      const maxKey = `${panel}Max` as keyof CatalogFilterState;
      if (!String(state[minKey] ?? "").trim() && !String(state[maxKey] ?? "").trim()) {
        return { ...next, [minKey]: String(bounds.min), [maxKey]: String(bounds.max) };
      }
    }
    return next;
  }
  if (hitId.startsWith("close:")) {
    const panel = hitId.slice(6) as FilterPanelId;
    const openPanels = new Set(state.openPanels);
    openPanels.delete(panel);
    return { ...state, openPanels };
  }
  if (hitId.startsWith("set:")) {
    const [, key, ...rest] = hitId.split(":");
    const value = rest.join(":");
    const setKey = key as "types" | "subtypes" | "marks" | "races" | "editions" | "rarity" | "rulesImplementation";
    const next = new Set(state[setKey]);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return { ...state, [setKey]: next };
  }
  return state;
}

function emptyCopied(query: string): CatalogFilterState {
  return { ...emptyFilterState(), query };
}
