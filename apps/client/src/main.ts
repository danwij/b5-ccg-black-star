import { Application, Container, Graphics, Text } from "pixi.js";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { buildCardInspector, type CardInspectorHandle } from "./card-inspector";
import {
  cardMatchesFilters,
  collectFilterOptions,
  emptyFilterState,
  type CatalogFilterState,
} from "./catalog-filters";
import {
  clampScroll,
  drawScrollbar,
  normalizeWheelDelta,
  scrollFromThumbY,
  scrollbarMetrics,
  virtualWindow,
} from "./catalog-scroll";
import { composeCard } from "./card-view";
import { applyFilterHit, buildFilterUi, hitFilter, rangeValueAt, type FilterHit } from "./filter-ui";

const canvas = document.querySelector<HTMLCanvasElement>("#table");
const a11y = document.querySelector<HTMLDivElement>("#a11y");
if (!canvas || !a11y) throw new Error("Missing canvas.");

const app = new Application();
// Own resize ourselves so DevTools dock, visualViewport, and orientation updates
// reflow the canvas layout immediately (Pixi resizeTo alone races layout rebuild).
await app.init({ canvas, background: "#102018", antialias: true, autoDensity: true, resolution: window.devicePixelRatio || 1 });
app.ticker.stop();
app.stage.sortableChildren = true;

const catalog = (await fetch("/catalog").then((response) => response.json())) as OwnerCardFace[];
const abilityRanges = (await fetch("/catalog/ranges").then((response) => response.json())) as import("./catalog-filters").CatalogFilterOptions["abilityRanges"];
const filterOptions = collectFilterOptions(catalog, abilityRanges);
let filters: CatalogFilterState = emptyFilterState();
let rangeDrag: { key: import("./catalog-filters").RangeKey; which: "min" | "max" } | null = null;
let scrollDrag: { mode: "thumb" | "grab"; lastY: number } | null = null;
/** Null until the user runs Search — nothing is shown before that. */
let results: OwnerCardFace[] | null = null;
let selected: OwnerCardFace | null = null;
let gridScroll = 0;
let filterScroll = 0;
let renderGeneration = 0;
let scrollSyncToken = 0;
let inspector: CardInspectorHandle | null = null;
let bridgeField: HTMLTextAreaElement | null = null;
let filterHits: FilterHit[] = [];
let gridHits: FilterHit[] = [];
let searchFocused = false;
const numberInputs = new Map<string, HTMLInputElement>();
/** Recently composed faces only — not the full result set. */
const faceCache = new Map<string, Container>();
const facePending = new Map<string, Promise<Container>>();
const FACE_CACHE_LIMIT = 48;
let cachedCardW = 0;
let scrollSyncQueued = false;

interface GridView {
  content: Container;
  chrome: Container;
  resultsX: number;
  resultsW: number;
  gridTop: number;
  gridH: number;
  cardW: number;
  cardH: number;
  gap: number;
  cols: number;
  rowH: number;
  contentH: number;
  maxScroll: number;
  viewportH: number;
  startIndex: number;
  endIndex: number;
  scrollBar: ReturnType<typeof scrollbarMetrics>;
}

let gridView: GridView | null = null;

const stage = new Container();
app.stage.addChild(stage);
const overlay = new Container();
overlay.zIndex = 1000;
app.stage.addChild(overlay);

const search = document.createElement("input");
search.type = "text";
search.setAttribute("aria-label", "Name or effect text");
search.placeholder = "Name or effect text";
search.style.position = "absolute";
search.style.opacity = "0";
search.style.width = "280px";
search.style.height = "36px";
search.style.left = "280px";
search.style.top = "52px";
document.body.appendChild(search);
search.addEventListener("input", () => {
  filters = { ...filters, query: search.value };
  void render();
});
search.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    runSearch();
  }
});
search.addEventListener("focus", () => {
  searchFocused = true;
  void render();
});
search.addEventListener("blur", () => {
  searchFocused = false;
  void render();
});

function clearInspectorBridge(): void {
  bridgeField?.remove();
  bridgeField = null;
}

function closeInspector(): void {
  inspectorToken += 1;
  inspector?.dispose();
  inspector = null;
  clearInspectorBridge();
  overlay.removeChildren();
  app.render();
  void render();
}

let inspectorToken = 0;

async function openInspector(card: OwnerCardFace): Promise<void> {
  closeInspector();
  selected = card;
  const token = ++inspectorToken;
  const handle = await buildCardInspector(
    card,
    app.screen.width,
    app.screen.height,
    () => closeInspector(),
    () => {
      void navigator.clipboard?.writeText(handle.plainText);
      if (bridgeField) {
        bridgeField.focus();
        bridgeField.select();
      }
    },
    () => app.render(),
  );
  if (token !== inspectorToken) {
    handle.dispose();
    return;
  }
  inspector = handle;
  overlay.addChild(handle.root);
  bridgeField = document.createElement("textarea");
  bridgeField.readOnly = true;
  bridgeField.value = handle.plainText;
  bridgeField.setAttribute("aria-label", `Card text for ${card.name}`);
  bridgeField.style.position = "absolute";
  bridgeField.style.opacity = "0";
  bridgeField.style.pointerEvents = "none";
  bridgeField.style.width = "1px";
  bridgeField.style.height = "1px";
  document.body.appendChild(bridgeField);
  a11y.replaceChildren();
  const closeBtn = document.createElement("button");
  closeBtn.textContent = `Close inspector for ${card.name}`;
  closeBtn.addEventListener("click", () => closeInspector());
  const copyBtn = document.createElement("button");
  copyBtn.textContent = "Copy card text";
  copyBtn.addEventListener("click", () => {
    void navigator.clipboard?.writeText(handle.plainText);
    bridgeField?.focus();
    bridgeField?.select();
  });
  a11y.append(closeBtn, copyBtn, bridgeField);
  app.render();
}

function runSearch(): void {
  results = catalog.filter((card) => cardMatchesFilters(card, filters));
  gridScroll = 0;
  selected = results[0] ?? null;
  void render();
}

function clearFaceCache(): void {
  for (const face of faceCache.values()) {
    if (!face.destroyed) face.destroy({ children: true });
  }
  faceCache.clear();
  facePending.clear();
}

function faceKey(cardId: string, width: number): string {
  return `${cardId}@${Math.round(width)}`;
}

function touchFaceCache(key: string, face: Container): void {
  faceCache.delete(key);
  faceCache.set(key, face);
  while (faceCache.size > FACE_CACHE_LIMIT) {
    const oldest = faceCache.keys().next().value as string | undefined;
    if (!oldest) break;
    const evicted = faceCache.get(oldest);
    faceCache.delete(oldest);
    if (evicted && !evicted.destroyed && !evicted.parent) evicted.destroy({ children: true });
  }
}

async function getCachedFace(card: OwnerCardFace, width: number): Promise<Container> {
  const key = faceKey(card.id, width);
  const existing = faceCache.get(key);
  if (existing && !existing.destroyed) {
    touchFaceCache(key, existing);
    return existing;
  }
  const pending = facePending.get(key);
  if (pending) return pending;
  const job = composeCard(card, width, () => app.render()).then((face) => {
    facePending.delete(key);
    touchFaceCache(key, face);
    return face;
  });
  facePending.set(key, job);
  return job;
}

function rebuildCardHits(): void {
  if (!gridView || !results) return;
  gridHits = gridHits.filter((hit) => !hit.id.startsWith("card:") && !hit.id.startsWith("scroll:"));
  const { cardW, cardH, cols, gap, rowH, resultsX, gridTop, startIndex, endIndex } = gridView;
  for (let index = startIndex; index < endIndex; index += 1) {
    const card = results[index];
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x = resultsX + col * (cardW + gap);
    const y = row * rowH;
    gridHits.push({
      id: `card:${card.id}`,
      x,
      y: gridTop + 28 - gridScroll + y,
      w: cardW,
      h: cardH,
    });
  }
  const bar = drawScrollbarHits();
  gridHits.push({ id: "scroll:track", ...bar.trackHit });
  gridHits.push({ id: "scroll:thumb", ...bar.thumbHit });
}

function drawScrollbarHits(): { trackHit: FilterHit; thumbHit: FilterHit } {
  if (!gridView) {
    return {
      trackHit: { id: "scroll:track", x: 0, y: 0, w: 0, h: 0 },
      thumbHit: { id: "scroll:thumb", x: 0, y: 0, w: 0, h: 0 },
    };
  }
  gridView.chrome.removeChildren();
  const trackW = 10;
  const trackX = gridView.resultsX + gridView.resultsW - trackW;
  const trackY = gridView.gridTop + 24;
  const trackH = Math.max(40, gridView.viewportH);
  gridView.scrollBar = scrollbarMetrics(
    trackX,
    trackY,
    trackW,
    trackH,
    gridScroll,
    gridView.maxScroll,
    gridView.contentH,
    gridView.viewportH,
  );
  const drawn = drawScrollbar(gridView.chrome, gridView.scrollBar);
  return {
    trackHit: { id: "scroll:track", ...drawn.trackHit },
    thumbHit: { id: "scroll:thumb", ...drawn.thumbHit },
  };
}

async function syncVisibleCards(token: number): Promise<void> {
  if (!gridView || !results) return;
  const { content, cardW, cols, gap, rowH, resultsX, viewportH } = gridView;
  content.y = gridView.gridTop + 28 - gridScroll;
  const window = virtualWindow(gridScroll, rowH, viewportH, cols, results.length, 1);
  gridView.startIndex = window.startIndex;
  gridView.endIndex = window.endIndex;

  const needed = results.slice(window.startIndex, window.endIndex);
  const faces = await Promise.all(needed.map((card) => getCachedFace(card, cardW)));
  if (token !== scrollSyncToken) return;

  const keep = new Set<Container>();
  for (let offset = 0; offset < faces.length; offset += 1) {
    const index = window.startIndex + offset;
    const card = results[index];
    const face = faces[offset];
    const col = index % cols;
    const row = Math.floor(index / cols);
    face.x = resultsX + col * (cardW + gap);
    face.y = row * rowH;
    face.eventMode = "static";
    face.cursor = "pointer";
    face.removeAllListeners();
    face.on("pointertap", () => {
      void openInspector(card);
    });
    if (face.parent !== content) content.addChild(face);
    keep.add(face);
  }
  for (const child of [...content.children]) {
    if (!keep.has(child as Container)) content.removeChild(child);
  }
  rebuildCardHits();
  app.render();
}

function queueVisibleCardSync(): void {
  if (scrollSyncQueued) return;
  scrollSyncQueued = true;
  requestAnimationFrame(() => {
    scrollSyncQueued = false;
    const token = ++scrollSyncToken;
    void syncVisibleCards(token);
  });
}

function applyGridScroll(nextScroll: number): void {
  if (!gridView || !results) return;
  const clamped = clampScroll(nextScroll, gridView.maxScroll);
  if (clamped === gridScroll) return;
  gridScroll = clamped;
  gridView.content.y = gridView.gridTop + 28 - gridScroll;
  rebuildCardHits();
  app.render();
  queueVisibleCardSync();
}

function syncNumberInputs(fields: ReturnType<typeof buildFilterUi>["numberFields"]): void {
  const live = new Set(fields.map((field) => field.key));
  for (const [key, input] of numberInputs) {
    if (!live.has(key)) {
      input.remove();
      numberInputs.delete(key);
    }
  }
  for (const field of fields) {
    let input = numberInputs.get(field.key);
    if (!input) {
      input = document.createElement("input");
      input.type = "text";
      input.inputMode = "numeric";
      input.style.position = "absolute";
      input.style.opacity = "0.01";
      input.style.border = "0";
      input.style.background = "transparent";
      input.style.color = "transparent";
      input.style.caretColor = "#f7f3ea";
      input.addEventListener("input", () => {
        filters = { ...filters, [field.key]: input!.value } as CatalogFilterState;
        void render();
      });
      document.body.appendChild(input);
      numberInputs.set(field.key, input);
    }
    input.setAttribute("aria-label", field.label);
    input.value = field.value;
    input.style.left = `${field.x}px`;
    input.style.top = `${field.y}px`;
    input.style.width = `${field.w}px`;
    input.style.height = `${field.h}px`;
  }
}

function drawButton(x: number, y: number, w: number, h: number, label: string, hitId: string | null, onTap?: () => void): void {
  const row = new Graphics();
  row.roundRect(x, y, w, h, 4).fill(0x3d5c49);
  row.eventMode = "static";
  row.cursor = "pointer";
  if (onTap) row.on("pointertap", onTap);
  stage.addChild(row);
  const text = new Text({
    text: label,
    style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 14 },
  });
  text.x = x + 14;
  text.y = y + (h - 18) / 2;
  stage.addChild(text);
  if (hitId) gridHits.push({ id: hitId, x, y, w, h });
}

async function render(): Promise<void> {
  if (inspector) {
    app.render();
    return;
  }
  const generation = ++renderGeneration;
  scrollSyncToken += 1;
  stage.removeChildren();
  gridView = null;
  gridHits = [];
  const width = app.screen.width;
  const height = app.screen.height;
  const phone = width < 900;
  const filterX = 16;
  const filterY = 96;
  const filterH = height - filterY - 16;
  const resultsX = phone ? 16 : 280;
  const resultsW = width - resultsX - 16;

  const title = new Text({
    text: "Babylon 5 CCG",
    style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: 28 },
  });
  title.x = resultsX;
  title.y = 12;
  stage.addChild(title);

  const searchW = Math.min(320, resultsW - 120);
  const searchBox = new Graphics();
  searchBox
    .roundRect(resultsX, 52, searchW, 36, 4)
    .fill(searchFocused ? 0x24352c : 0x1b2a22)
    .stroke({ width: searchFocused ? 2 : 1, color: searchFocused ? 0xf4e7c5 : 0x3d5c49 });
  searchBox.eventMode = "static";
  searchBox.cursor = "text";
  searchBox.on("pointertap", () => search.focus());
  stage.addChild(searchBox);
  const queryShown = filters.query || (searchFocused ? "" : "Name or effect text");
  const searchLabel = new Text({
    text: queryShown,
    style: {
      fill: filters.query || searchFocused ? "#f7f3ea" : "#8a9688",
      fontFamily: "Georgia, serif",
      fontSize: 14,
    },
  });
  searchLabel.x = resultsX + 12;
  searchLabel.y = 62;
  stage.addChild(searchLabel);
  if (searchFocused) {
    const caret = new Graphics();
    const caretX = resultsX + 12 + Math.min(searchLabel.width + 1, searchW - 28);
    caret.rect(caretX, 58, 2, 22).fill(0xf4e7c5);
    stage.addChild(caret);
  }
  search.style.left = `${resultsX}px`;
  search.style.top = `52px`;
  search.style.width = `${searchW}px`;
  search.style.height = "36px";
  gridHits.push({ id: "action:focus-search", x: resultsX, y: 52, w: searchW, h: 36 });

  drawButton(resultsX + searchW + 10, 52, 100, 36, "Search", "action:search", () => runSearch());

  if (!phone) {
    const filterUi = buildFilterUi(filters, filterOptions, filterX, filterY, filterH, filterScroll);
    stage.addChild(filterUi.root);
    filterHits = filterUi.hits;
    syncNumberInputs(filterUi.numberFields);
  } else {
    filterHits = [];
    syncNumberInputs([]);
  }

  const gridTop = 100;
  const gridH = height - gridTop - 16;

  if (results === null) {
    const hint = new Text({
      text: "Set filters if you like, then search. Results appear here as a card grid.",
      style: { fill: "#8a9688", fontFamily: "Georgia, serif", fontSize: 16, wordWrap: true, wordWrapWidth: resultsW - 24 },
    });
    hint.x = resultsX;
    hint.y = gridTop + 24;
    stage.addChild(hint);
  } else {
    const count = new Text({
      text: `${results.length} card${results.length === 1 ? "" : "s"} found`,
      style: { fill: "#c8d2c4", fontFamily: "Georgia, serif", fontSize: 14 },
    });
    count.x = resultsX;
    count.y = gridTop;
    stage.addChild(count);

    // Match veistgeir.com .cardContainer: 280×400 (400 ≈ 280 × 510/356), 10px gaps.
    const scrollGutter = 14;
    const cardW = phone ? Math.min(280, resultsW - scrollGutter - 8) : 280;
    if (cardW !== cachedCardW) {
      clearFaceCache();
      cachedCardW = cardW;
    }
    const gap = 10;
    const cols = Math.max(1, Math.floor((resultsW - scrollGutter + gap) / (cardW + gap)));
    const cardH = cardW * (510 / 356);
    const rowH = cardH + gap;
    const viewportH = gridH - 28;
    const contentH = Math.ceil(results.length / cols) * rowH;
    const maxScroll = Math.max(0, contentH - viewportH);
    gridScroll = clampScroll(gridScroll, maxScroll);

    const content = new Container();
    content.y = gridTop + 28 - gridScroll;
    const mask = new Graphics();
    mask.rect(resultsX, gridTop + 24, resultsW - scrollGutter, viewportH).fill(0xffffff);
    stage.addChild(mask);
    content.mask = mask;
    stage.addChild(content);

    const chrome = new Container();
    stage.addChild(chrome);

    gridView = {
      content,
      chrome,
      resultsX,
      resultsW,
      gridTop,
      gridH,
      cardW,
      cardH,
      gap,
      cols,
      rowH,
      contentH,
      maxScroll,
      viewportH,
      startIndex: 0,
      endIndex: 0,
      scrollBar: scrollbarMetrics(0, 0, 10, viewportH, 0, 0, contentH, viewportH),
    };

    const syncToken = ++scrollSyncToken;
    await syncVisibleCards(syncToken);
    if (generation !== renderGeneration) return;
  }

  a11y.replaceChildren();
  const focusSearch = document.createElement("button");
  focusSearch.textContent = "Focus search";
  focusSearch.addEventListener("click", () => search.focus());
  a11y.append(focusSearch);
  const searchBtn = document.createElement("button");
  searchBtn.textContent = "Search";
  searchBtn.addEventListener("click", () => runSearch());
  a11y.append(searchBtn);
  if (results) {
    for (const card of results.slice(0, 40)) {
      const button = document.createElement("button");
      button.textContent = card.name;
      button.addEventListener("click", () => openInspector(card));
      a11y.append(button);
    }
  }
  app.render();
}

function pointerToLocal(event: PointerEvent): { x: number; y: number } {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - bounds.left) / bounds.width) * app.screen.width,
    y: ((event.clientY - bounds.top) / bounds.height) * app.screen.height,
  };
}

function applyRangePointer(pointX: number, key: import("./catalog-filters").RangeKey, which: "min" | "max"): void {
  const bounds = filterOptions.abilityRanges[key];
  const trackHit = filterHits.find((hit) => hit.id === `range:${key}:track`);
  const trackX = trackHit?.x ?? 32;
  const trackW = trackHit?.w ?? 216;
  const value = rangeValueAt(bounds, trackX, trackW, pointX);
  const minKey = `${key}Min` as const;
  const maxKey = `${key}Max` as const;
  let low = Number(filters[minKey] || bounds.min);
  let high = Number(filters[maxKey] || bounds.max);
  if (which === "min") low = Math.min(value, high);
  else high = Math.max(value, low);
  filters = { ...filters, [minKey]: String(low), [maxKey]: String(high) };
}

canvas.addEventListener("pointerdown", (event) => {
  if (inspector) return;
  const point = pointerToLocal(event);
  const filterHit = hitFilter(filterHits, point.x, point.y);
  if (filterHit?.id.startsWith("range:")) {
    const [, key, which] = filterHit.id.split(":") as ["range", import("./catalog-filters").RangeKey, "min" | "max" | "track"];
    const thumb = which === "track" ? "min" : which;
    rangeDrag = { key, which: thumb };
    applyRangePointer(point.x, key, thumb);
    canvas.setPointerCapture(event.pointerId);
    void render();
    return;
  }
  if (filterHit) {
    filters = applyFilterHit(filters, filterHit.id, filterOptions.abilityRanges);
    void render();
    return;
  }
  const gridHit = hitFilter(gridHits, point.x, point.y);
  if (gridHit?.id === "action:focus-search") {
    search.focus();
    return;
  }
  if (gridHit?.id === "action:search") {
    runSearch();
    return;
  }
  if (gridHit?.id === "scroll:thumb" && gridView) {
    scrollDrag = { mode: "thumb", lastY: point.y };
    canvas.setPointerCapture(event.pointerId);
    return;
  }
  if (gridHit?.id === "scroll:track" && gridView) {
    // Continuous scroll only: start dragging from the clicked track position.
    scrollDrag = { mode: "thumb", lastY: point.y };
    applyGridScroll(scrollFromThumbY(gridView.scrollBar, point.y));
    canvas.setPointerCapture(event.pointerId);
    return;
  }
  if (gridHit?.id.startsWith("card:") && results) {
    const id = gridHit.id.slice(5);
    const card = results.find((entry) => entry.id === id);
    if (card) void openInspector(card);
    return;
  }
  if (gridView && results && point.x >= gridView.resultsX && point.y >= gridView.gridTop) {
    scrollDrag = { mode: "grab", lastY: point.y };
    canvas.setPointerCapture(event.pointerId);
  }
});

canvas.addEventListener("pointermove", (event) => {
  if (inspector) return;
  const point = pointerToLocal(event);
  if (rangeDrag) {
    applyRangePointer(point.x, rangeDrag.key, rangeDrag.which);
    void render();
    return;
  }
  if (scrollDrag && gridView) {
    if (scrollDrag.mode === "thumb") {
      applyGridScroll(scrollFromThumbY(gridView.scrollBar, point.y));
    } else {
      const delta = scrollDrag.lastY - point.y;
      scrollDrag.lastY = point.y;
      applyGridScroll(gridScroll + delta);
    }
  }
});

canvas.addEventListener("pointerup", (event) => {
  rangeDrag = null;
  scrollDrag = null;
  try {
    canvas.releasePointerCapture(event.pointerId);
  } catch {
    /* already released */
  }
});

canvas.addEventListener("pointercancel", () => {
  rangeDrag = null;
  scrollDrag = null;
});

canvas.addEventListener(
  "wheel",
  (event) => {
    if (inspector) return;
    const point = pointerToLocal(event as unknown as PointerEvent);
    const delta = normalizeWheelDelta(event);
    if (point.x < 270 && app.screen.width >= 900) {
      event.preventDefault();
      filterScroll = Math.max(0, filterScroll + delta);
      void render();
      return;
    }
    if (results && gridView) {
      event.preventDefault();
      applyGridScroll(gridScroll + delta);
    } else if (results) {
      event.preventDefault();
      gridScroll = Math.max(0, gridScroll + delta);
      void render();
    }
  },
  { passive: false },
);

function readViewportSize(): { width: number; height: number } {
  const vv = window.visualViewport;
  if (vv && vv.width > 0 && vv.height > 0) {
    return { width: Math.max(1, Math.round(vv.width)), height: Math.max(1, Math.round(vv.height)) };
  }
  return {
    width: Math.max(1, Math.round(window.innerWidth || document.documentElement.clientWidth || 1)),
    height: Math.max(1, Math.round(window.innerHeight || document.documentElement.clientHeight || 1)),
  };
}

let viewportSyncQueued = false;
let lastViewportW = 0;
let lastViewportH = 0;
let viewportSyncGeneration = 0;

async function applyViewportSync(force = false): Promise<void> {
  const { width, height } = readViewportSize();
  const sizeChanged = force || width !== lastViewportW || height !== lastViewportH;
  const screenChanged = Math.round(app.screen.width) !== width || Math.round(app.screen.height) !== height;
  if (!sizeChanged && !screenChanged) return;
  lastViewportW = width;
  lastViewportH = height;
  const token = ++viewportSyncGeneration;
  app.renderer.resize(width, height);
  if (inspector && selected) {
    await openInspector(selected);
    return;
  }
  await render();
  if (token !== viewportSyncGeneration) return;
  app.render();
}

let pendingViewportForce = false;

/** Coalesce bursty resize/orientation events, but always after the browser has applied the new metrics. */
function queueViewportSync(force = false): void {
  pendingViewportForce = pendingViewportForce || force;
  if (viewportSyncQueued) return;
  viewportSyncQueued = true;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      viewportSyncQueued = false;
      const forced = pendingViewportForce;
      pendingViewportForce = false;
      void applyViewportSync(forced);
    });
  });
}

window.addEventListener("resize", () => queueViewportSync());
window.addEventListener("orientationchange", () => {
  queueViewportSync(true);
  // iOS often reports the old size on the first orientation event.
  window.setTimeout(() => queueViewportSync(true), 50);
  window.setTimeout(() => queueViewportSync(true), 250);
});
window.visualViewport?.addEventListener("resize", () => queueViewportSync());
const viewportObserver = new ResizeObserver(() => queueViewportSync());
viewportObserver.observe(document.documentElement);
viewportObserver.observe(canvas);

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && inspector) {
    event.preventDefault();
    closeInspector();
    return;
  }
  if (inspector || !gridView || !results) return;
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
  // Step scroll only — no Home/End jump-to-end.
  if (event.key === "ArrowDown") {
    event.preventDefault();
    applyGridScroll(gridScroll + 48);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    applyGridScroll(gridScroll - 48);
  } else if (event.key === "PageDown") {
    event.preventDefault();
    applyGridScroll(gridScroll + gridView.viewportH * 0.85);
  } else if (event.key === "PageUp") {
    event.preventDefault();
    applyGridScroll(gridScroll - gridView.viewportH * 0.85);
  }
});
await applyViewportSync(true);
