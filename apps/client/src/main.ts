import { Application, Container, Graphics, Text } from "pixi.js";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { buildCardInspector, type CardInspectorHandle } from "./card-inspector";
import {
  cardMatchesFilters,
  collectFilterOptions,
  emptyFilterState,
  loadOwnedIds,
  loadWishlistedIds,
  persistOwnedIds,
  persistWishlistedIds,
  type CatalogFilterState,
} from "./catalog-filters";
import { composeCard } from "./card-view";
import { applyFilterHit, buildFilterUi, hitFilter, rangeValueAt, type FilterHit } from "./filter-ui";

const canvas = document.querySelector<HTMLCanvasElement>("#table");
const a11y = document.querySelector<HTMLDivElement>("#a11y");
if (!canvas || !a11y) throw new Error("Missing canvas.");

const app = new Application();
await app.init({ canvas, resizeTo: window, background: "#102018", antialias: true });
app.ticker.stop();
app.stage.sortableChildren = true;

const catalog = (await fetch("/catalog").then((response) => response.json())) as OwnerCardFace[];
const abilityRanges = (await fetch("/catalog/ranges").then((response) => response.json())) as import("./catalog-filters").CatalogFilterOptions["abilityRanges"];
const filterOptions = collectFilterOptions(catalog, abilityRanges);
let filters: CatalogFilterState = emptyFilterState();
let rangeDrag: { key: import("./catalog-filters").RangeKey; which: "min" | "max" } | null = null;
let ownedIds = loadOwnedIds();
let wishlistedIds = loadWishlistedIds();
/** Null until the user runs Search — nothing is shown before that. */
let results: OwnerCardFace[] | null = null;
let selected: OwnerCardFace | null = null;
let gridScroll = 0;
let filterScroll = 0;
let renderGeneration = 0;
let inspector: CardInspectorHandle | null = null;
let bridgeField: HTMLTextAreaElement | null = null;
let filterHits: FilterHit[] = [];
let gridHits: FilterHit[] = [];
let searchFocused = false;
const numberInputs = new Map<string, HTMLInputElement>();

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
  const ownedBtn = document.createElement("button");
  ownedBtn.textContent = ownedIds.has(card.id) ? "Unmark owned" : "Mark owned";
  ownedBtn.addEventListener("click", () => toggleOwned(card));
  const wishBtn = document.createElement("button");
  wishBtn.textContent = wishlistedIds.has(card.id) ? "Unwishlist" : "Wishlist";
  wishBtn.addEventListener("click", () => toggleWishlist(card));
  a11y.append(closeBtn, copyBtn, ownedBtn, wishBtn, bridgeField);
  app.render();
}

function toggleOwned(card: OwnerCardFace): void {
  const next = new Set(ownedIds);
  if (next.has(card.id)) next.delete(card.id);
  else next.add(card.id);
  ownedIds = next;
  persistOwnedIds(ownedIds);
  void render();
}

function toggleWishlist(card: OwnerCardFace): void {
  const next = new Set(wishlistedIds);
  if (next.has(card.id)) next.delete(card.id);
  else next.add(card.id);
  wishlistedIds = next;
  persistWishlistedIds(wishlistedIds);
  void render();
}

function runSearch(): void {
  results = catalog.filter((card) => cardMatchesFilters(card, filters, ownedIds, wishlistedIds));
  gridScroll = 0;
  selected = results[0] ?? null;
  void render();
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
  stage.removeChildren();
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
    const cardW = phone ? Math.min(280, resultsW - 8) : 280;
    const gap = 10;
    const cols = Math.max(1, Math.floor((resultsW + gap) / (cardW + gap)));
    const rowH = cardW * (510 / 356) + gap;
    const maxScroll = Math.max(0, Math.ceil(results.length / cols) * rowH - (gridH - 28));
    gridScroll = Math.min(gridScroll, maxScroll);

    const grid = new Container();
    grid.y = gridTop + 28 - gridScroll;
    const mask = new Graphics();
    mask.rect(resultsX, gridTop + 24, resultsW, gridH - 24).fill(0xffffff);
    stage.addChild(mask);
    grid.mask = mask;
    stage.addChild(grid);

    const startRow = Math.max(0, Math.floor(gridScroll / rowH) - 1);
    const endRow = Math.ceil((gridScroll + gridH) / rowH) + 1;
    const startIndex = startRow * cols;
    const endIndex = Math.min(results.length, endRow * cols);

    for (let index = startIndex; index < endIndex; index += 1) {
      const card = results[index];
      const col = index % cols;
      const row = Math.floor(index / cols);
      const x = resultsX + col * (cardW + gap);
      const y = row * rowH;
      const face = await composeCard(card, cardW);
      if (generation !== renderGeneration) return;
      face.x = x;
      face.y = y;
      face.eventMode = "static";
      face.cursor = "pointer";
      face.on("pointertap", () => openInspector(card));
      grid.addChild(face);
      gridHits.push({
        id: `card:${card.id}`,
        x,
        y: gridTop + 28 - gridScroll + y,
        w: cardW,
        h: cardW * (510 / 356),
      });
    }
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
  if (gridHit?.id.startsWith("card:") && results) {
    const id = gridHit.id.slice(5);
    const card = results.find((entry) => entry.id === id);
    if (card) void openInspector(card);
  }
});

canvas.addEventListener("pointermove", (event) => {
  if (!rangeDrag || inspector) return;
  const point = pointerToLocal(event);
  applyRangePointer(point.x, rangeDrag.key, rangeDrag.which);
  void render();
});

canvas.addEventListener("pointerup", (event) => {
  if (!rangeDrag) return;
  rangeDrag = null;
  try {
    canvas.releasePointerCapture(event.pointerId);
  } catch {
    /* already released */
  }
});

canvas.addEventListener("pointercancel", () => {
  rangeDrag = null;
});

canvas.addEventListener(
  "wheel",
  (event) => {
    if (inspector) return;
    const point = pointerToLocal(event as unknown as PointerEvent);
    if (point.x < 270 && app.screen.width >= 900) {
      event.preventDefault();
      filterScroll = Math.max(0, filterScroll + Math.sign(event.deltaY) * 36);
      void render();
      return;
    }
    if (results) {
      event.preventDefault();
      gridScroll = Math.max(0, gridScroll + Math.sign(event.deltaY) * 48);
      void render();
    }
  },
  { passive: false },
);

window.addEventListener("resize", () => {
  if (inspector && selected) {
    void openInspector(selected);
    return;
  }
  void render();
});
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && inspector) {
    event.preventDefault();
    closeInspector();
  }
});
await render();
