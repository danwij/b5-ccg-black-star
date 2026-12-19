import { getCardStyle } from "./card-style";
import { Application, Container, Graphics, Text } from "pixi.js";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { buildCardInspector, type CardInspectorHandle } from "./card-inspector";
import {
  cardMatchesFilters,
  collectFilterOptions,
  emptyFilterState,
  FILTER_PANEL_LABELS,
  type FilterPanelId,
  type CatalogFilterState,
  type RangeKey,
} from "./catalog-filters";
import {
  clampScroll,
  drawScrollbar,
  normalizeWheelDelta,
  scrollFromThumbY,
  scrollbarMetrics,
  virtualWindow,
} from "./catalog-scroll";
import { TouchGesture } from "./touch-gesture";
import { cachedMenuBackdrop, menuButtonBox } from "./menu-style";
import { composeCard } from "./card-view";
import { applyFilterHit, buildFilterUi, hitFilter, rangeValueAt, type FilterHit } from "./filter-ui";

export type CatalogScreenHandlers = {
  onLeave: () => void;
  onRender: () => void;
};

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

/**
 * Catalog search mode — separate from match table play; shares composeCard for faces.
 */
export class CatalogScreen {
  readonly root = new Container();
  private readonly backdrop = cachedMenuBackdrop();
  private readonly overlay = new Container();
  private filters: CatalogFilterState = emptyFilterState();
  private results: OwnerCardFace[] | null = null;
  private selected: OwnerCardFace | null = null;
  private gridScroll = 0;
  private filterScroll = 0;
  private filtersOpen = false;
  private filterFocusPanel: FilterPanelId | null = null;
  private filterBounds: { x: number; y: number; w: number; h: number } | null = null;
  private renderGeneration = 0;
  private scrollSyncToken = 0;
  private inspector: CardInspectorHandle | null = null;
  private inspectorToken = 0;
  private bridgeField: HTMLTextAreaElement | null = null;
  private filterHits: FilterHit[] = [];
  private gridHits: FilterHit[] = [];
  private searchFocused = false;
  private searchChrome: Container | null = null;
  private searchLayout: { resultsX: number; searchW: number } | null = null;
  private rangeDrag: { key: RangeKey; which: "min" | "max" } | null = null;
  private scrollDrag: { mode: "thumb" | "grab"; lastY: number } | null = null;
  private readonly touchGesture = new TouchGesture();
  private touchStart: { event: PointerEvent; canvas: HTMLCanvasElement; hitId?: string; scroll: "grid" | "filters" | null } | null = null;
  private gridView: GridView | null = null;
  private readonly numberInputs = new Map<string, HTMLInputElement>();
  private readonly faceCache = new Map<string, Container>();
  private readonly facePending = new Map<string, Promise<Container>>();
  private readonly FACE_CACHE_LIMIT = 48;
  private cachedCardW = 0;
  private scrollSyncQueued = false;
  private readonly search: HTMLInputElement;
  private readonly filterOptions: ReturnType<typeof collectFilterOptions>;
  private overlayHost: Container | null = null;
  private active = false;

  constructor(
    private readonly app: Application,
    private readonly a11y: HTMLElement,
    private readonly catalog: OwnerCardFace[],
    abilityRanges: import("./catalog-filters").CatalogFilterOptions["abilityRanges"],
    private readonly handlers: CatalogScreenHandlers,
    isAdmin = false,
  ) {
    this.filterOptions = collectFilterOptions(catalog, abilityRanges, isAdmin);
    this.overlay.zIndex = 1000;
    this.search = document.createElement("input");
    this.search.type = "text";
    this.search.setAttribute("aria-label", "Name or effect text");
    this.search.placeholder = "Name or effect text";
    // Native overlay input (same idea as filter number fields): browser owns caret + editing.
    this.search.style.position = "absolute";
    this.search.style.zIndex = "2";
    this.search.style.boxSizing = "border-box";
    this.search.style.margin = "0";
    this.search.style.border = "0";
    this.search.style.outline = "none";
    this.search.style.background = "transparent";
    this.search.style.color = "#f7f3ea";
    this.search.style.caretColor = "#f4e7c5";
    this.search.style.fontFamily = "Georgia, serif";
    this.search.style.fontSize = "14px";
    this.search.style.padding = "0 12px";
    this.search.style.width = "280px";
    this.search.style.height = "36px";
    this.search.style.left = "280px";
    this.search.style.top = "52px";
    this.search.addEventListener("input", () => {
      this.filters = { ...this.filters, query: this.search.value };
    });
    this.search.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        this.runSearch();
      }
    });
    this.search.addEventListener("focus", () => {
      this.searchFocused = true;
      this.rebuildSearchChrome();
    });
    this.search.addEventListener("blur", () => {
      this.searchFocused = false;
      queueMicrotask(() => {
        if (!this.searchFocused) this.rebuildSearchChrome();
      });
    });
  }

  activate(): void {
    this.active = true;
    this.setSearchInputInteractive(true);
    this.ensureOverlayAttached();
    if (!this.search.isConnected) document.body.appendChild(this.search);
  }

  deactivate(): void {
    this.active = false;
    this.cancelPointer();
    this.closeInspector();
    this.search.blur();
    this.search.remove();
    this.searchChrome = null;
    this.searchLayout = null;
    for (const input of this.numberInputs.values()) input.remove();
    this.numberInputs.clear();
    this.root.removeChildren();
    this.overlay.removeChildren();
    if (this.overlay.parent) this.overlay.parent.removeChild(this.overlay);
  }

  attachOverlay(stage: Container): void {
    this.overlayHost = stage;
    this.ensureOverlayAttached();
  }

  /** Home deactivation removes the inspector layer; put it back before any card can open. */
  private ensureOverlayAttached(): void {
    const host = this.overlayHost;
    if (!host || this.overlay.parent === host) return;
    host.addChild(this.overlay);
  }

  async show(): Promise<void> {
    if (!this.active) return;
    await this.render();
  }

  handlePointerDown(point: { x: number; y: number }, event: PointerEvent, canvas: HTMLCanvasElement): boolean {
    if (event.pointerType !== "touch") return this.activatePointerDown(point, event, canvas);
    if (!this.active || this.inspector) return this.active;
    canvas.setPointerCapture(event.pointerId);
    if (!this.touchGesture.down(event.pointerId, event.clientX, event.clientY)) {
      this.touchStart = null;
      this.rangeDrag = null;
      this.scrollDrag = null;
      return true;
    }
    const hit = hitFilter(this.filterHits, point.x, point.y) ?? hitFilter(this.gridHits, point.x, point.y);
    const direct = hit?.id.startsWith("range:") || hit?.id.startsWith("scroll:");
    const grid = this.gridView;
    this.touchStart = { event, canvas, hitId: hit?.id,
      scroll: direct ? null : this.overFilters(point) ? "filters" : grid && point.x >= grid.resultsX && point.x <= grid.resultsX + grid.resultsW && point.y >= grid.gridTop && point.y <= grid.gridTop + grid.gridH
        ? "grid" : this.app.screen.width >= 900 && point.x < 270 && point.y >= 96 ? "filters" : null };
    // Sliders and scrollbars are continuous controls, rather than tap actions.
    if (direct) { this.touchStart.hitId = undefined; this.activatePointerDown(point, event, canvas); }
    return true;
  }

  private activatePointerDown(point: { x: number; y: number }, event: PointerEvent, canvas: HTMLCanvasElement): boolean {
    if (!this.active) return false;
    if (this.inspector) return true;
    const filterHit = hitFilter(this.filterHits, point.x, point.y);
    if (filterHit?.id.startsWith("range:")) {
      const [, key, which] = filterHit.id.split(":") as ["range", RangeKey, "min" | "max" | "track"];
      const thumb = which === "track" ? "min" : which;
      this.rangeDrag = { key, which: thumb };
      this.applyRangePointer(point.x, key, thumb);
      canvas.setPointerCapture(event.pointerId);
      void this.render();
      return true;
    }
    if (filterHit) {
      this.filters = applyFilterHit(this.filters, filterHit.id, this.filterOptions.abilityRanges);
      if (this.filtersOpen && filterHit.id.startsWith("open:")) this.filterFocusPanel = filterHit.id.slice(5) as FilterPanelId;
      if (filterHit.id === "clear") this.filterScroll = 0;
      void this.render();
      return true;
    }
    const gridHit = hitFilter(this.gridHits, point.x, point.y);
    if (gridHit?.id === "action:filters") { this.toggleFilters(); return true; }
    if (gridHit?.id === "action:apply-filters") { this.runSearch(); return true; }
    if (gridHit?.id === "menu:home") {
      this.handlers.onLeave();
      return true;
    }
    if (gridHit?.id === "action:focus-search") {
      this.search.focus();
      return true;
    }
    if (gridHit?.id === "action:search") {
      this.runSearch();
      return true;
    }
    if (gridHit?.id === "scroll:thumb" && this.gridView) {
      this.scrollDrag = { mode: "thumb", lastY: point.y };
      canvas.setPointerCapture(event.pointerId);
      return true;
    }
    if (gridHit?.id === "scroll:track" && this.gridView) {
      this.scrollDrag = { mode: "thumb", lastY: point.y };
      this.applyGridScroll(scrollFromThumbY(this.gridView.scrollBar, point.y));
      canvas.setPointerCapture(event.pointerId);
      return true;
    }
    if (gridHit?.id.startsWith("card:") && this.results) {
      const id = gridHit.id.slice(5);
      const card = this.results.find((entry) => entry.id === id);
      if (card) void this.openInspector(card);
      return true;
    }
    if (this.gridView && this.results && point.x >= this.gridView.resultsX && point.y >= this.gridView.gridTop) {
      this.scrollDrag = { mode: "grab", lastY: point.y };
      canvas.setPointerCapture(event.pointerId);
      return true;
    }
    return false;
  }

  handlePointerMove(point: { x: number; y: number }, event?: PointerEvent): boolean {
    if (event?.pointerType === "touch") {
      const delta = this.touchGesture.move(event.pointerId, event.clientX, event.clientY);
      const start = this.touchStart;
      if (!start || start.event.pointerId !== event.pointerId) return true;
      if (start.scroll) {
        const dy = delta * this.app.screen.height / Math.max(1, start.canvas.getBoundingClientRect().height);
        if (dy && start.scroll === "grid") this.applyGridScroll(this.gridScroll + dy);
        else if (dy) { this.filterScroll = Math.max(0, this.filterScroll + dy); void this.render(); }
        return true;
      }
    }
    if (!this.active || this.inspector) return this.active;
    if (this.rangeDrag) {
      this.applyRangePointer(point.x, this.rangeDrag.key, this.rangeDrag.which);
      void this.render();
      return true;
    }
    if (this.scrollDrag && this.gridView) {
      if (this.scrollDrag.mode === "thumb") {
        this.applyGridScroll(scrollFromThumbY(this.gridView.scrollBar, point.y));
      } else {
        const delta = this.scrollDrag.lastY - point.y;
        this.scrollDrag.lastY = point.y;
        this.applyGridScroll(this.gridScroll + delta);
      }
      return true;
    }
    return false;
  }

  handlePointerUp(point?: { x: number; y: number }, event?: PointerEvent): void {
    if (event?.pointerType === "touch") {
      const tap = this.touchGesture.up(event.pointerId, event.clientX, event.clientY);
      const start = this.touchStart;
      if (start?.event.pointerId !== event.pointerId) return;
      this.touchStart = null;
      if (tap && point && start.hitId) {
        const hit = hitFilter(this.filterHits, point.x, point.y) ?? hitFilter(this.gridHits, point.x, point.y);
        if (hit?.id === start.hitId) this.activatePointerDown(point, start.event, start.canvas);
      }
    }
    this.rangeDrag = null;
    this.scrollDrag = null;
  }

  cancelPointer(pointerId?: number): void {
    if (pointerId === undefined) this.touchGesture.reset();
    else this.touchGesture.cancel(pointerId);
    this.touchStart = null;
    this.rangeDrag = null;
    this.scrollDrag = null;
  }

  handleWheel(point: { x: number; y: number }, event: WheelEvent): boolean {
    if (!this.active || this.inspector) return this.active;
    const delta = normalizeWheelDelta(event);
    if (this.overFilters(point) || point.x < 270 && this.app.screen.width >= 900) {
      event.preventDefault();
      this.filterScroll = Math.max(0, this.filterScroll + delta);
      void this.render();
      return true;
    }
    if (this.results && this.gridView) {
      event.preventDefault();
      this.applyGridScroll(this.gridScroll + delta);
      return true;
    }
    if (this.results) {
      event.preventDefault();
      this.gridScroll = Math.max(0, this.gridScroll + delta);
      void this.render();
      return true;
    }
    return false;
  }

  handleKey(event: KeyboardEvent): boolean {
    if (!this.active) return false;
    if (event.key === "Escape" && this.inspector) {
      event.preventDefault();
      this.closeInspector();
      return true;
    }
    if (event.key === "Escape" && this.filtersOpen) { event.preventDefault(); this.toggleFilters(); return true; }
    if (this.inspector || !this.gridView || !this.results) return Boolean(this.inspector);
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return false;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      this.applyGridScroll(this.gridScroll + 48);
      return true;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      this.applyGridScroll(this.gridScroll - 48);
      return true;
    }
    if (event.key === "PageDown") {
      event.preventDefault();
      this.applyGridScroll(this.gridScroll + this.gridView.viewportH * 0.85);
      return true;
    }
    if (event.key === "PageUp") {
      event.preventDefault();
      this.applyGridScroll(this.gridScroll - this.gridView.viewportH * 0.85);
      return true;
    }
    return false;
  }

  dispose(): void {
    this.deactivate();
    this.clearFaceCache();
    this.root.destroy({ children: true });
    this.overlay.destroy({ children: true });
  }

  private clearInspectorBridge(): void {
    this.bridgeField?.remove();
    this.bridgeField = null;
  }

  private dismissInspector(): void {
    this.inspectorToken += 1;
    this.inspector?.dispose();
    this.inspector = null;
    this.clearInspectorBridge();
    this.overlay.removeChildren();
    this.handlers.onRender();
  }

  private setSearchInputInteractive(interactive: boolean): void {
    // Keep the text visible. Hiding the overlay input made a failed inspector look like a wiped field.
    this.search.style.visibility = "visible";
    this.search.style.pointerEvents = interactive ? "auto" : "none";
    if (!interactive) this.search.blur();
  }

  private closeInspector(): void {
    this.dismissInspector();
    this.setSearchInputInteractive(true);
    void this.render();
  }

  private async openInspector(card: OwnerCardFace): Promise<void> {
    this.ensureOverlayAttached();
    this.dismissInspector();
    this.search.blur();
    this.selected = card;
    const token = ++this.inspectorToken;
    try {
      const handle = await buildCardInspector(
        card,
        this.app.screen.width,
        this.app.screen.height,
        () => this.closeInspector(),
        () => this.handlers.onRender(),
        { headerText: card.edition, showUtilityRow: false },
      );
      if (token !== this.inspectorToken) {
        handle.dispose();
        return;
      }
      this.inspector = handle;
      this.overlay.addChild(handle.root);
      this.setSearchInputInteractive(false);
      this.bridgeField = document.createElement("textarea");
      this.bridgeField.readOnly = true;
      this.bridgeField.value = handle.plainText;
      this.bridgeField.setAttribute("aria-label", `Card text for ${card.name}`);
      this.bridgeField.style.position = "absolute";
      this.bridgeField.style.opacity = "0";
      this.bridgeField.style.pointerEvents = "none";
      this.bridgeField.style.width = "1px";
      this.bridgeField.style.height = "1px";
      document.body.appendChild(this.bridgeField);
      this.a11y.replaceChildren();
      const closeBtn = document.createElement("button");
      const edition = card.edition.trim();
      closeBtn.textContent = edition ? `Close inspector for ${card.name}, ${edition}` : `Close inspector for ${card.name}`;
      closeBtn.addEventListener("click", () => this.closeInspector());
      this.a11y.append(closeBtn, this.bridgeField);
      this.handlers.onRender();
    } catch {
      if (token === this.inspectorToken) this.setSearchInputInteractive(true);
    }
  }

  private runSearch(): void {
    this.filtersOpen = false;
    if (this.app.screen.width < 900) this.search.blur();
    this.results = this.catalog.filter((card) => cardMatchesFilters(card, this.filters));
    this.gridScroll = 0;
    this.selected = this.results[0] ?? null;
    void this.render();
  }

  /** Canvas draws only the search box chrome; the overlay HTML input owns text and caret. */
  private rebuildSearchChrome(): void {
    if (!this.active || !this.searchLayout) return;
    const { resultsX, searchW } = this.searchLayout;
    if (!this.searchChrome || this.searchChrome.destroyed) {
      this.searchChrome = new Container();
      this.root.addChild(this.searchChrome);
    }
    this.searchChrome.removeChildren();

    const searchBox = new Graphics();
    searchBox
      .roundRect(resultsX, this.app.screen.width < 900 ? 64 : 52, searchW, this.app.screen.width < 900 ? 44 : 36, 4)
      .fill(this.searchFocused ? 0x24352c : 0x1b2a22)
      .stroke({ width: this.searchFocused ? 2 : 1, color: this.searchFocused ? 0xf4e7c5 : 0x3d5c49 });
    this.searchChrome.addChild(searchBox);

    this.positionSearchInput(resultsX, searchW);
    this.handlers.onRender();
  }

  private positionSearchInput(resultsX: number, searchW: number): void {
    const canvas = this.app.canvas;
    const bounds = canvas.getBoundingClientRect();
    const scaleX = bounds.width / Math.max(1, this.app.screen.width);
    const scaleY = bounds.height / Math.max(1, this.app.screen.height);
    // Never clobber in-progress typing; only pull value when the field is not focused.
    if (document.activeElement !== this.search && this.search.value !== this.filters.query) {
      this.search.value = this.filters.query;
    }
    this.search.style.left = `${bounds.left + resultsX * scaleX}px`;
    this.search.style.top = `${bounds.top + (this.app.screen.width < 900 ? 64 : 52) * scaleY}px`;
    this.search.style.width = `${searchW * scaleX}px`;
    this.search.style.height = `${(this.app.screen.width < 900 ? 44 : 36) * scaleY}px`;
    this.search.style.fontSize = `${(this.app.screen.width < 900 ? 16 : 14) * Math.min(scaleX, scaleY)}px`;
    this.search.style.padding = `0 ${12 * scaleX}px`;
  }

  private clearFaceCache(): void {
    for (const face of this.faceCache.values()) {
      if (!face.destroyed) face.destroy({ children: true });
    }
    this.faceCache.clear();
    this.facePending.clear();
  }

  private faceKey(cardId: string, width: number): string {
    return `${cardId}@${Math.round(width)}@${getCardStyle()}`;
  }

  private touchFaceCache(key: string, face: Container): void {
    this.faceCache.delete(key);
    this.faceCache.set(key, face);
    while (this.faceCache.size > this.FACE_CACHE_LIMIT) {
      const oldest = this.faceCache.keys().next().value as string | undefined;
      if (!oldest) break;
      const evicted = this.faceCache.get(oldest);
      this.faceCache.delete(oldest);
      if (evicted && !evicted.destroyed && !evicted.parent) evicted.destroy({ children: true });
    }
  }

  private async getCachedFace(card: OwnerCardFace, width: number): Promise<Container> {
    const key = this.faceKey(card.id, width);
    const existing = this.faceCache.get(key);
    if (existing && !existing.destroyed) {
      this.touchFaceCache(key, existing);
      return existing;
    }
    const pending = this.facePending.get(key);
    if (pending) return pending;
    const job = composeCard(card, width, () => this.handlers.onRender()).then((face) => {
      this.facePending.delete(key);
      this.touchFaceCache(key, face);
      return face;
    });
    this.facePending.set(key, job);
    return job;
  }

  private rebuildCardHits(): void {
    if (!this.gridView || !this.results) return;
    this.gridHits = this.gridHits.filter((hit) => !hit.id.startsWith("card:") && !hit.id.startsWith("scroll:"));
    const { cardW, cardH, cols, gap, rowH, resultsX, resultsW, gridTop, viewportH, startIndex, endIndex } = this.gridView;
    for (let index = startIndex; index < endIndex; index += 1) {
      const card = this.results[index];
      const col = index % cols;
      const row = Math.floor(index / cols);
      const x = resultsX + col * (cardW + gap);
      const y = gridTop + 28 - this.gridScroll + row * rowH;
      // Match the rendered mask: overscan cards must not intercept header controls
      // or clicks outside the visible grid when scrolled partly out of view.
      const hitTop = Math.max(y, gridTop + 24);
      const hitRight = Math.min(x + cardW, resultsX + resultsW - 14);
      const hitBottom = Math.min(y + cardH, gridTop + 24 + viewportH);
      if (hitRight <= x || hitBottom <= hitTop) continue;
      this.gridHits.push({
        id: `card:${card.id}`,
        x,
        y: hitTop,
        w: hitRight - x,
        h: hitBottom - hitTop,
      });
    }
    const bar = this.drawScrollbarHits();
    this.gridHits.push({ ...bar.trackHit, id: "scroll:track" });
    this.gridHits.push({ ...bar.thumbHit, id: "scroll:thumb" });
  }

  private drawScrollbarHits(): { trackHit: FilterHit; thumbHit: FilterHit } {
    if (!this.gridView) {
      return {
        trackHit: { id: "scroll:track", x: 0, y: 0, w: 0, h: 0 },
        thumbHit: { id: "scroll:thumb", x: 0, y: 0, w: 0, h: 0 },
      };
    }
    this.gridView.chrome.removeChildren();
    const trackW = 10;
    const trackX = this.gridView.resultsX + this.gridView.resultsW - trackW;
    const trackY = this.gridView.gridTop + 24;
    const trackH = Math.max(40, this.gridView.viewportH);
    this.gridView.scrollBar = scrollbarMetrics(
      trackX,
      trackY,
      trackW,
      trackH,
      this.gridScroll,
      this.gridView.maxScroll,
      this.gridView.contentH,
      this.gridView.viewportH,
    );
    const drawn = drawScrollbar(this.gridView.chrome, this.gridView.scrollBar);
    return {
      trackHit: { id: "scroll:track", ...drawn.trackHit },
      thumbHit: { id: "scroll:thumb", ...drawn.thumbHit },
    };
  }

  private async syncVisibleCards(token: number): Promise<void> {
    if (!this.gridView || !this.results) return;
    const { content, cardW, cols, gap, rowH, resultsX, viewportH } = this.gridView;
    content.y = this.gridView.gridTop + 28 - this.gridScroll;
    const window = virtualWindow(this.gridScroll, rowH, viewportH, cols, this.results.length, 1);
    this.gridView.startIndex = window.startIndex;
    this.gridView.endIndex = window.endIndex;

    const needed = this.results.slice(window.startIndex, window.endIndex);
    const faces = await Promise.all(needed.map((card) => this.getCachedFace(card, cardW)));
    if (token !== this.scrollSyncToken) return;

    const keep = new Set<Container>();
    for (let offset = 0; offset < faces.length; offset += 1) {
      const index = window.startIndex + offset;
      const card = this.results[index];
      const face = faces[offset];
      const col = index % cols;
      const row = Math.floor(index / cols);
      face.x = resultsX + col * (cardW + gap);
      face.y = row * rowH;
      // Hits go through canvas gridHits only — a Pixi pointertap here double-fired openInspector
      // and cancelled the first open, leaving the search overlay hidden.
      face.eventMode = "none";
      face.cursor = "pointer";
      face.removeAllListeners();
      if (face.parent !== content) content.addChild(face);
      keep.add(face);
    }
    for (const child of [...content.children]) {
      if (!keep.has(child as Container)) content.removeChild(child);
    }
    this.rebuildCardHits();
    this.handlers.onRender();
  }

  private queueVisibleCardSync(): void {
    if (this.scrollSyncQueued) return;
    this.scrollSyncQueued = true;
    requestAnimationFrame(() => {
      this.scrollSyncQueued = false;
      const token = ++this.scrollSyncToken;
      void this.syncVisibleCards(token);
    });
  }

  private applyGridScroll(nextScroll: number): void {
    if (!this.gridView || !this.results) return;
    const clamped = clampScroll(nextScroll, this.gridView.maxScroll);
    if (clamped === this.gridScroll) return;
    this.gridScroll = clamped;
    this.gridView.content.y = this.gridView.gridTop + 28 - this.gridScroll;
    this.rebuildCardHits();
    this.handlers.onRender();
    this.queueVisibleCardSync();
  }

  private syncNumberInputs(fields: ReturnType<typeof buildFilterUi>["numberFields"]): void {
    const live = new Set(fields.map((field) => field.key));
    for (const [key, input] of this.numberInputs) {
      if (!live.has(key)) {
        input.remove();
        this.numberInputs.delete(key);
      }
    }
    for (const field of fields) {
      let input = this.numberInputs.get(field.key);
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
          this.filters = { ...this.filters, [field.key]: input!.value } as CatalogFilterState;
          void this.render();
        });
        document.body.appendChild(input);
        this.numberInputs.set(field.key, input);
      }
      input.setAttribute("aria-label", field.label);
      input.value = field.value;
      input.style.left = `${field.x}px`;
      input.style.top = `${field.y}px`;
      input.style.width = `${field.w}px`;
      input.style.height = `${field.h}px`;
      input.style.fontSize = this.app.screen.width < 900 ? "16px" : "";
    }
  }

  private drawButton(x: number, y: number, w: number, h: number, label: string, hitId: string | null, onTap?: () => void): void {
    const row = menuButtonBox(new Graphics(), { x, y, w, h }, hitId === "menu:home" ? "quiet" : hitId === "action:search" || hitId === "action:apply-filters" ? "primary" : "normal");
    row.eventMode = "static";
    row.cursor = "pointer";
    if (onTap) row.on("pointertap", onTap);
    this.root.addChild(row);
    const text = new Text({
      text: label,
      style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 14 },
    });
    text.x = x + 14;
    text.y = y + (h - 18) / 2;
    this.root.addChild(text);
    if (hitId) this.gridHits.push({ id: hitId, x, y, w, h });
  }

  private applyRangePointer(pointX: number, key: RangeKey, which: "min" | "max"): void {
    const bounds = this.filterOptions.abilityRanges[key];
    const trackHit = this.filterHits.find((hit) => hit.id === `range:${key}:track`);
    const trackX = trackHit?.x ?? 32;
    const trackW = trackHit?.w ?? 216;
    const value = rangeValueAt(bounds, trackX, trackW, pointX);
    const minKey = `${key}Min` as const;
    const maxKey = `${key}Max` as const;
    let low = Number(this.filters[minKey] || bounds.min);
    let high = Number(this.filters[maxKey] || bounds.max);
    if (which === "min") low = Math.min(value, high);
    else high = Math.max(value, low);
    this.filters = { ...this.filters, [minKey]: String(low), [maxKey]: String(high) };
  }

  private overFilters(point: { x: number; y: number }): boolean {
    const box = this.filterBounds;
    return Boolean(box && point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h);
  }

  private toggleFilters(): void {
    this.cancelPointer(); this.search.blur(); this.filtersOpen = !this.filtersOpen;
    if (this.filtersOpen) this.filterScroll = 0;
    void this.render();
  }

  private renderPhoneFilters(width: number, height: number): void {
    const title = new Text({ text: "Catalog filters", style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: 22 } });
    title.position.set(16, 16); this.root.addChild(title);
    this.drawButton(width - 116, 12, 100, 44, "Close", "action:filters", () => this.toggleFilters());
    this.drawButton(16, height - 60, width - 32, 44, "Apply filters", "action:apply-filters", () => this.runSearch());
    const x = (width - 248) / 2, y = 72, h = Math.max(44, height - 144);
    this.filterBounds = { x: 0, y, w: width, h };
    let ui = buildFilterUi(this.filters, this.filterOptions, x, y, h, this.filterScroll, true);
    const desiredOffset = this.filterFocusPanel ? ui.panelOffsets[this.filterFocusPanel] ?? this.filterScroll : this.filterScroll;
    this.filterFocusPanel = null;
    const offset = Math.max(0, Math.min(desiredOffset, ui.height - h));
    if (offset !== this.filterScroll) {
      ui.root.destroy({ children: true }); this.filterScroll = offset;
      ui = buildFilterUi(this.filters, this.filterOptions, x, y, h, offset, true);
    }
    this.root.addChild(ui.root); this.filterHits = ui.hits; this.syncNumberInputs(ui.numberFields);
    this.a11y.replaceChildren();
    const button = (label: string, invoke: () => void) => {
      const node = document.createElement("button"); node.textContent = label; node.addEventListener("click", invoke); this.a11y.append(node); return node;
    };
    button("Close filters", () => this.toggleFilters());
    button("Apply filters", () => this.runSearch());
    this.appendFilterAccessibility(ui.hits);
    this.handlers.onRender();
  }

  private appendFilterAccessibility(hits: readonly FilterHit[]): void {
    for (const hit of hits) {
      if (hit.id.startsWith("range:")) continue;
      const [kind, panel, ...value] = hit.id.split(":");
      const label = kind === "set" ? `${FILTER_PANEL_LABELS[panel as FilterPanelId] ?? panel}: ${value.join(":")}`
        : kind === "open" ? `Add ${FILTER_PANEL_LABELS[panel as FilterPanelId]} filter`
        : kind === "close" ? `Close ${FILTER_PANEL_LABELS[panel as FilterPanelId]} filter` : "Clear filters";
      const control = document.createElement("button");
      control.textContent = label;
      control.addEventListener("click", () => {
        this.filters = applyFilterHit(this.filters, hit.id, this.filterOptions.abilityRanges);
        if (kind === "open") this.filterFocusPanel = panel as FilterPanelId;
        if (kind === "clear") this.filterScroll = 0;
        void this.render();
      });
      this.a11y.append(control);
      if (kind === "set") {
        const selected = this.filters[panel as "types" | "subtypes" | "marks" | "races" | "editions" | "rarity" | "rulesImplementation"];
        control.setAttribute("aria-pressed", String(selected.has(value.join(":"))));
      }
    }
  }

  private async render(): Promise<void> {
    if (!this.active) return;
    if (this.inspector) {
      this.handlers.onRender();
      return;
    }
    const generation = ++this.renderGeneration;
    this.scrollSyncToken += 1;
    this.root.removeChildren();
    this.root.addChild(this.backdrop(this.app.screen.width, this.app.screen.height));
    this.gridView = null;
    this.gridHits = [];
    this.searchChrome = null;
    const width = this.app.screen.width;
    const height = this.app.screen.height;
    const phone = width < 900;
    if (!phone && this.filtersOpen) { this.filtersOpen = false; this.filterScroll = 0; }
    this.filterBounds = null;
    this.search.style.visibility = this.filtersOpen ? "hidden" : "visible";
    if (phone && this.filtersOpen) {
      this.renderPhoneFilters(width, height);
      return;
    }
    const filterX = 16;
    const filterY = 96;
    const filterH = height - filterY - 16;
    const resultsX = phone ? 16 : 280;
    const resultsW = width - resultsX - 16;

    this.drawButton(phone ? width - 116 : width - 150, 12, phone ? 100 : 130, phone ? 44 : 36, "Home", "menu:home", () => this.handlers.onLeave());

    const title = new Text({
      text: phone && width < 400 ? "Catalog" : "Card catalog",
      style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: phone ? 22 : 28 },
    });
    title.x = resultsX;
    title.y = 12;
    this.root.addChild(title);

    const searchW = Math.min(320, resultsW - 120);
    this.searchLayout = { resultsX, searchW };
    this.rebuildSearchChrome();
    this.gridHits.push({ id: "action:focus-search", x: resultsX, y: phone ? 64 : 52, w: searchW, h: phone ? 44 : 36 });

    this.drawButton(resultsX + searchW + 10, phone ? 64 : 52, 100, phone ? 44 : 36, "Search", "action:search", () => this.runSearch());
    if (phone) this.drawButton(width - 212, 12, 88, 44, "Filters", "action:filters", () => this.toggleFilters());

    if (!phone) {
      const filterUi = buildFilterUi(this.filters, this.filterOptions, filterX, filterY, filterH, this.filterScroll);
      this.root.addChild(filterUi.root);
      this.filterHits = filterUi.hits;
      this.syncNumberInputs(filterUi.numberFields);
    } else {
      this.filterHits = [];
      this.syncNumberInputs([]);
    }

    const gridTop = phone ? 120 : 100;
    const gridH = height - gridTop - 16;

    if (this.results === null) {
      const hint = new Text({
        text: "Set filters if you like, then search. Results appear here as a card grid.",
        style: { fill: "#8a9688", fontFamily: "Georgia, serif", fontSize: 16, wordWrap: true, wordWrapWidth: resultsW - 24 },
      });
      hint.x = resultsX;
      hint.y = gridTop + 24;
      this.root.addChild(hint);
    } else {
      const count = new Text({
        text: `${this.results.length} card${this.results.length === 1 ? "" : "s"} found`,
        style: { fill: "#c8d2c4", fontFamily: "Georgia, serif", fontSize: 14 },
      });
      count.x = resultsX;
      count.y = gridTop;
      this.root.addChild(count);

      const scrollGutter = 14;
      const cardW = phone ? Math.min(280, resultsW - scrollGutter - 8) : 280;
      if (cardW !== this.cachedCardW) {
        this.clearFaceCache();
        this.cachedCardW = cardW;
      }
      const gap = 10;
      const cols = Math.max(1, Math.floor((resultsW - scrollGutter + gap) / (cardW + gap)));
      const cardH = cardW * (510 / 356);
      const rowH = cardH + gap;
      const viewportH = gridH - 28;
      const contentH = Math.ceil(this.results.length / cols) * rowH;
      const maxScroll = Math.max(0, contentH - viewportH);
      this.gridScroll = clampScroll(this.gridScroll, maxScroll);

      const content = new Container();
      content.y = gridTop + 28 - this.gridScroll;
      const mask = new Graphics();
      mask.rect(resultsX, gridTop + 24, resultsW - scrollGutter, viewportH).fill(0xffffff);
      this.root.addChild(mask);
      content.mask = mask;
      this.root.addChild(content);

      const chrome = new Container();
      this.root.addChild(chrome);

      this.gridView = {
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

      const syncToken = ++this.scrollSyncToken;
      await this.syncVisibleCards(syncToken);
      if (generation !== this.renderGeneration) return;
    }

    this.a11y.replaceChildren();
    const homeBtn = document.createElement("button");
    homeBtn.textContent = "Home";
    homeBtn.addEventListener("click", () => this.handlers.onLeave());
    this.a11y.append(homeBtn);
    const focusSearch = document.createElement("button");
    focusSearch.textContent = "Focus search";
    focusSearch.addEventListener("click", () => this.search.focus());
    this.a11y.append(focusSearch);
    const searchBtn = document.createElement("button");
    searchBtn.textContent = "Search";
    searchBtn.addEventListener("click", () => this.runSearch());
    this.a11y.append(searchBtn);
    if (!phone) this.appendFilterAccessibility(this.filterHits);
    if (phone) {
      const filters = document.createElement("button"); filters.textContent = "Filters";
      filters.addEventListener("click", () => this.toggleFilters()); this.a11y.append(filters);
    }
    if (this.results) {
      for (const card of this.results.slice(0, 40)) {
        const button = document.createElement("button");
        button.textContent = card.name;
        button.addEventListener("click", () => this.openInspector(card));
        this.a11y.append(button);
      }
    }
    this.handlers.onRender();
  }

  async onViewportChanged(): Promise<void> {
    this.cancelPointer();
    if (!this.active) return;
    if (this.inspector && this.selected) {
      await this.openInspector(this.selected);
      return;
    }
    await this.render();
  }
}
