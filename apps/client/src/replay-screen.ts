import { Container, Graphics, Text } from "pixi.js";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { canExportRecording, type ReplayFrame, type ReplaySummary } from "@b5/protocol";
import type { PublicCard } from "@b5/rules-api";
import { hitTest, type HitBox } from "./layout";
import { TableScreen } from "./table-screen";
import { publicDiscardPile } from "./discard-pile";
import { liveMatchView } from "./table-preview/live-match-view";
import type { TablePreviewScreen } from "./table-preview/table-preview-screen";
import type { TableGraphics } from "./table-graphics";
import { openingSequence, ReplayFrameCache, ReplayPlayback } from "./replay-playback";
import { layoutReplayTransport, REPLAY_HEADER_HEIGHT, replayTransportHeight, sequenceFromSlider, thumbCenter, transportControl, type ReplayTransportLayout } from "./replay-transport";
import { replayArchiveLayout } from "./replay-archive-layout";
import { playerResources, resourceDescription } from "./player-resources";
import { conflictInspectionCard, conflictPlaques } from "./conflict-briefing";
import { replayPerspective } from "./replay-perspective";

async function get<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(response.status === 409 ? "This human match is still in progress." : "Unable to load recording.");
  return response.json();
}

/** Canvas archive and read-only match viewer, independent of live sessions. */
export class ReplayScreen {
  readonly root = new Container();
  private hits: HitBox[] = [];
  private games: ReplaySummary[] = [];
  private offset = 0;
  private message = "Loading recorded games…";
  private summary: ReplaySummary | null = null;
  private playback: ReplayPlayback | null = null;
  private table: TableScreen;
  private live: TablePreviewScreen | null = null;
  private abort: AbortController | null = null;
  private generation = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private browsingCards = false;
  private browsingPerspective = false;
  private perspective: string | undefined;
  private restorePerspectiveFocus = false;
  private cardPage = 0;
  private handSeat: string | null = null;
  private opponent: string | undefined;
  private fallback = false;
  private drawing = false;
  private drawFinished: Promise<void> = Promise.resolve();
  private active = false;
  private width = 1000;
  private height = 800;
  private readonly cache = new ReplayFrameCache();
  private gameId: string | null = null;
  private seekTimer: ReturnType<typeof setTimeout> | null = null;
  private seekGeneration = 0;
  private draggingSlider = false;
  private readonly headerButtons = new Map<string, { background: Graphics; rect: ReplayTransportLayout["back"] }>();
  private transportLayout: ReplayTransportLayout | null = null;
  private listBody: Container | null = null;
  private listBounds: { x: number; y: number; w: number; h: number } | null = null;
  private listScroll = 0;
  private listMaxScroll = 0;
  private rowHits: HitBox[] = [];
  constructor(private readonly catalog: OwnerCardFace[], private readonly canvas: HTMLCanvasElement,
    private readonly a11y: HTMLElement, private readonly graphics: () => TableGraphics,
    private readonly visible3d: (visible: boolean) => void, private readonly paint: () => void,
    private readonly leave: () => void, private readonly inspect: (card: PublicCard, cards?: readonly PublicCard[]) => void) {
    this.table = new TableScreen({ onLeave: () => this.perform("archive"), onAction: id => this.perform(id),
      onInspect: ref => this.inspectRef(ref), onRender: paint, onViewChange: () => void this.show(this.width, this.height) });
  }
  async activate(): Promise<void> { this.active = true; await this.list(); }
  private async list(): Promise<void> {
    this.stopTable(); this.summary = null; this.playback = null; this.browsingCards = false; this.browsingPerspective = false;
    this.listScroll = 0;
    const generation = this.generation;
    try { this.games = await get(`/replays?offset=${this.offset}`); this.message = this.games.length ? "" : "No recorded games yet."; }
    catch (error) { this.message = String(error); }
    if (!this.active || generation !== this.generation) return;
    await this.show(this.width, this.height);
  }
  private stopTable(): void {
    this.playback?.pause(); this.generation++;
    this.cancelQueuedSeek(); this.cache.clear(); this.gameId = null; this.draggingSlider = false; this.transportLayout = null; this.headerButtons.clear();
    if (this.timer) clearInterval(this.timer); this.timer = null;
    this.abort?.abort(); this.abort = null;
    this.live?.dispose(); this.live = null; this.visible3d(false);
  }
  deactivate(): void { this.active = false; this.stopTable(); }
  pause(): void { this.playback?.pause(); }
  private observation() { return replayPerspective(this.playback!.frame.observation, this.perspective); }
  private perspectiveLabel(): string {
    const observation = this.observation();
    return `Perspective: ${observation.factions.find(seat => seat.seatId === observation.recipient)?.displayName ?? observation.recipient} ▾`;
  }
  private controls(): Array<{ id: string; label: string; disabled: boolean }> {
    const p = this.playback!;
    return [
      { id: "archive", label: "Back to recorded games", disabled: false },
      { id: "perspective", label: this.perspectiveLabel(), disabled: false },
      { id: "export", label: "Export game (JSON)", disabled: false },
      { id: "copy-id", label: "Copy game UUID", disabled: false },
      { id: "compact", label: "Clean up recording", disabled: this.summary?.status !== "finished" },
      { id: "cards", label: "Inspect all players’ cards / hands", disabled: false },
      ...conflictPlaques(p.frame.observation).flatMap(conflict => conflict.cardViewRef ? [{
        id: `conflict-info:${conflict.cardViewRef}`, label: `Conflict details: ${conflict.text.split("\n")[0]}`, disabled: false,
      }] : []),
      ...p.frame.observation.factions.map(seat => ({ id: `hand:${seat.seatId}`,
        label: `Inspect hand: ${seat.displayName}`, disabled: false })),
      ...p.frame.observation.factions.filter(seat => seat.seatId !== this.observation().recipient).map(seat => ({
        id: `opponent:${seat.seatId}`, label: `Opponent shown: ${seat.displayName}${seat.seatId === this.opponent ? " ✓" : ""}`, disabled: false })),
    ];
  }
  private status(): string {
    const p = this.playback!, s = this.summary!;
    const name = s.players.find(seat => seat.seatId === p.frame.actor)?.name ?? "Setup";
    const action = p.frame.actionLabel ?? p.frame.command?.kind.replace(/([a-z])([A-Z])/g, "$1 $2") ?? "initial board";
    return `${p.paused ? "Paused" : "Playing"} · Action ${p.frame.sequence}/${p.lastSequence} · ${name}: ${action}\nGame UUID: ${s.id}\n${new Date(s.startedAt).toLocaleString()} · ${s.status}${s.status !== "finished" ? " (partial recording)" : ""}\n${s.players.map(seat => `${seat.name}: ${seat.deckName} (${seat.controller})`).join(" · ")}${this.message ? `\n${this.message}` : ""}`;
  }
  async show(width: number, height: number): Promise<void> {
    this.width = width; this.height = height;
    if (!this.active) return;
    if (this.drawing) { await this.drawFinished; return this.show(this.width, this.height); }
    this.live?.resize(width, height);
    this.drawing = true;
    let finish!: () => void;
    this.drawFinished = new Promise(resolve => { finish = resolve; });
    try {
      for (const child of this.root.removeChildren()) if (child !== this.table.root) child.destroy({ children: true });
      this.headerButtons.clear();
      this.hits = []; this.rowHits = []; this.listBody = null; this.listBounds = null; this.a11y.replaceChildren();
      if (!this.playback || this.browsingCards || this.browsingPerspective) { this.showList(); return; }
      const observation = this.observation();
      // Never expose stored choices as interactive game commands.
      const viewObservation = { ...observation, legalActions: [], pending: null };
      if (this.graphics() !== "2d" && !this.fallback) {
        this.transportLayout = null;
        const generation = this.generation;
        const view = liveMatchView(viewObservation, this.catalog, this.status(), this.graphics(), {
          enabled: false, channel: "all", messages: [], draft: "", speakingSeats: new Set(), micMuted: true,
          voiceStatus: "", humans: [], catalog: this.catalog,
        }, null, this.opponent, id => this.perform(id), ref => this.inspectRef(ref), () => {});
        const replaySummary = () => [this.status().split("\n")[0], ...conflictPlaques(observation).map(conflict => conflict.text.split("\n").slice(0, 5).join("\n"))].join("\n\n");
        view.actions = this.controls(); view.summary = replaySummary(); view.transport = this.transportState();
        view.onPreview = () => {
          this.pause(); view.actions = this.controls(); view.summary = replaySummary();
          view.transport = this.transportState(); this.live?.refreshChrome(); this.syncA11y();
        };
        try {
          if (!this.live) {
            this.abort = new AbortController();
            const { TablePreviewScreen } = await import("./table-preview/table-preview-screen");
            if (generation !== this.generation) return;
            const screen = await TablePreviewScreen.createLive(this.canvas, {
              onExit: () => this.perform("archive"), onAccessibility: () => this.syncA11y(),
              onContextLost: () => { this.stopTable(); this.fallback = true; this.pause(); void this.show(width, height); },
            }, view, this.graphics(), this.abort.signal);
            if (generation !== this.generation) { screen.dispose(); return; }
            this.live = screen; screen.activate();
          } else await this.live.updateLive(view);
          if (generation !== this.generation) return;
          this.visible3d(true); this.syncA11y();
        } catch (error) {
          if (generation !== this.generation) return;
          this.stopTable(); this.fallback = true; this.message = "3D unavailable; using the 2D match table.";
          queueMicrotask(() => void this.show(width, height));
        }
      } else {
        this.visible3d(false); this.transportLayout = null; this.root.addChild(this.table.root);
        // The film bar owns the bottom strip, so the near hand stays above it.
        this.table.root.y = REPLAY_HEADER_HEIGHT;
        await this.table.show(width, Math.max(1, height - replayTransportHeight(width) - REPLAY_HEADER_HEIGHT), { ...viewObservation, legalActions: this.controls().filter(a => !a.disabled)
          .map(action => ({ id: action.id, label: action.label, explanation: "Replay viewer control" })) }, this.status());
        this.drawTransport();
        this.syncA11y();
      }
      this.paint();
    } finally { this.drawing = false; finish(); }
  }
  private syncA11y(): void {
    if (!this.playback || this.browsingCards || this.browsingPerspective) return;
    this.a11y.replaceChildren();
    const note = document.createElement("div"); note.setAttribute("aria-live", "polite");
    note.textContent = `${this.perspectiveLabel()}\n${this.status()}\n${playerResources(this.observation()).map(resourceDescription).join("\n")}`; this.a11y.append(note);
    for (const action of this.live?.getActions() ?? this.controls()) {
      const button = document.createElement("button"); button.textContent = action.label; button.disabled = action.disabled;
      button.addEventListener("click", () => this.live ? this.live.perform(action.id) : this.perform(action.id));
      button.addEventListener("focus", () => {
        this.live?.focusAction(action.id);
        this.paintHeaderFocus(action.id, true);
      });
      button.addEventListener("blur", () => {
        this.live?.focusAction(null);
        this.paintHeaderFocus(action.id, false);
      }); this.a11y.append(button);
      if (action.id === "perspective" && this.restorePerspectiveFocus) { this.restorePerspectiveFocus = false; button.focus(); }
    }
    if (!this.live) {
      for (const control of this.table.getConflictControls()) {
        const button = document.createElement("button"); button.textContent = control.label;
        button.onclick = () => this.table.changeConflictPage(control.id); this.a11y.append(button);
      }
      const observation = this.playback.frame.observation;
      for (const faction of observation.factions) {
        const pile = publicDiscardPile(observation, faction.seatId);
        const open = document.createElement("button"); open.textContent = `Examine ${faction.displayName}'s discard (${pile.count})`;
        open.onclick = () => this.table.openDiscard(faction.seatId); this.a11y.append(open);
        if (this.table.discardBrowserSeat() !== faction.seatId) continue;
        for (const card of pile.cards) {
          const inspect = document.createElement("button"); inspect.textContent = `Inspect discarded ${card.name ?? "card"}`;
          inspect.onclick = () => this.inspectRef(card.viewRef); this.a11y.append(inspect);
        }
        const close = document.createElement("button"); close.textContent = "Close discard pile";
        close.onclick = () => this.table.closeDiscard(); this.a11y.append(close);
      }
    }
    this.appendTransportA11y();
  }
  private transportState() {
    if (!this.playback) return undefined;
    const playback = this.playback;
    return { sequence: playback.frame.sequence, lastSequence: playback.lastSequence, paused: playback.paused,
      ended: playback.ended, caption: this.status().split("\n")[0] ?? "", perspectiveLabel: this.perspectiveLabel() };
  }
  private appendTransportA11y(): void {
    const transport = this.transportState();
    if (!transport) return;
    const button = (label: string, id: string, disabled: boolean) => {
      const element = document.createElement("button"); element.textContent = label; element.disabled = disabled;
      element.addEventListener("click", () => this.perform(id)); this.a11y.append(element);
    };
    button(transport.ended ? "Replay ended" : transport.paused ? "Play" : "Pause", "play", transport.ended);
    button("Previous action", "step-previous", transport.sequence <= 0);
    button("Next action", "step-next", transport.ended);
    const range = document.createElement("input");
    range.type = "range"; range.min = "0"; range.max = String(transport.lastSequence); range.step = "1";
    range.value = String(transport.sequence); range.disabled = transport.lastSequence <= 0;
    range.setAttribute("aria-label", "Replay action");
    range.addEventListener("input", () => this.perform(`seek:${range.value}`));
    this.a11y.append(range);
  }
  private paintHeaderFocus(id: string, focused: boolean): void {
    const button = this.headerButtons.get(id);
    if (!button) return;
    const { background, rect } = button;
    background.clear().roundRect(rect.x, rect.y, rect.w, rect.h, 6).fill(0x3d5c49)
      .stroke({ color: focused ? 0xf4e7c5 : 0x8aa0b4, width: focused ? 3 : 1 });
    this.paint();
  }
  private drawTransport(): void {
    const transport = this.transportState();
    if (!transport) { this.transportLayout = null; return; }
    const layout = layoutReplayTransport(this.width, this.height);
    this.transportLayout = layout;
    this.root.addChild(new Graphics().rect(layout.bar.x, layout.bar.y, layout.bar.w, layout.bar.h).fill(0x102018));
    const caption = new Text({ text: this.width < 640 ? `${transport.paused ? "Paused" : "Playing"} · Action ${transport.sequence}/${transport.lastSequence}` : transport.caption, style: { fill: "#f4e7c5", fontSize: 14, wordWrap: true, wordWrapWidth: Math.max(40, layout.caption.w) } });
    caption.position.set(layout.caption.x, layout.caption.y); this.root.addChild(caption);
    const button = (rect: ReplayTransportLayout["play"], label: string, enabled: boolean) => {
      this.root.addChild(new Graphics().roundRect(rect.x, rect.y, rect.w, rect.h, 6).fill(enabled ? 0x3d5c49 : 0x2a3330));
      const text = new Text({ text: label, style: { fill: enabled ? "#f7f3ea" : "#8a938c", fontSize: 15 } });
      text.position.set(rect.x + 10, rect.y + 14); this.root.addChild(text);
    };
    this.root.addChild(new Graphics().rect(0, 0, this.width, REPLAY_HEADER_HEIGHT).fill(0x102018));
    const headerButton = (id: string, rect: ReplayTransportLayout["back"], label: string, wrap = false) => {
      const background = new Graphics();
      this.root.addChild(background); this.headerButtons.set(id, { background, rect }); this.paintHeaderFocus(id, false);
      const text = new Text({ text: label, style: { fill: "#f7f3ea", fontSize: 14, wordWrap: wrap, wordWrapWidth: rect.w - 16, breakWords: true } });
      text.position.set(rect.x + 8, rect.y + (wrap ? 5 : 14)); this.root.addChild(text);
      const mask = new Graphics().rect(rect.x, rect.y, rect.w, rect.h).fill(0xffffff);
      this.root.addChild(mask); text.mask = mask;
    };
    headerButton("archive", layout.back, "← Back");
    headerButton("perspective", layout.perspective, this.perspectiveLabel(), true);
    headerButton("export", layout.export, "Export JSON");
    button(layout.play, transport.ended ? "Ended" : transport.paused ? "Play" : "Pause", !transport.ended);
    button(layout.previous, "Prev", transport.sequence > 0);
    button(layout.next, "Next", !transport.ended);
    this.root.addChild(new Graphics().roundRect(layout.slider.x, layout.slider.y + 16, layout.slider.w, 16, 8).fill(0x253646));
    const center = thumbCenter(transport.sequence, layout.slider, transport.lastSequence);
    this.root.addChild(new Graphics().roundRect(center - 9, layout.slider.y + 8, 18, 32, 6).fill(0xf4e7c5));
  }
  private showList(): void {
    this.visible3d(false);
    const cards = this.browsingCards ? [...new Map([...this.playback!.frame.observation.cards,
      ...this.playback!.frame.observation.hand].map(card => [card.viewRef, card])).values()]
      .filter(card => !this.handSeat || card.ownerSeat === this.handSeat && card.zone === "hand") : [];
    const rows: Array<{ id: string; label: string; exportId?: string }> = this.browsingPerspective ? this.observation().factions.map(seat => ({ id: `perspective:${seat.seatId}`,
      label: `${seat.seatId === this.observation().recipient ? "✓ " : ""}${seat.displayName} · ${seat.race}` })) : this.browsingCards ? cards.map(card => ({ id: `inspect:${card.viewRef}`,
      label: `${this.summary!.players.find(p => p.seatId === card.ownerSeat)?.name ?? card.ownerSeat} · ${card.zone} · ${card.name}` }))
      : this.games.map(game => ({ id: `game:${game.id}`, exportId: canExportRecording(game) ? game.id : undefined,
        label: `Game UUID: ${game.id}\n${new Date(game.startedAt).toLocaleString()} · ${game.hasHuman ? "Human involved" : "Bots only"} · ${game.status} · ${game.lastSequence} actions\n${game.players.map(p => `${p.name}: ${p.deckName}`).join(" · ")}` }));
    const rowStep = this.browsingCards || this.browsingPerspective ? 82 : 110;
    const capacity = this.rowsPerPage();
    if (this.browsingCards || this.browsingPerspective) this.cardPage = Math.min(this.cardPage, Math.max(0, Math.ceil(rows.length / capacity) - 1));
    const page = this.browsingCards || this.browsingPerspective ? this.cardPage : 0;
    const layout = replayArchiveLayout(this.width,this.height,this.browsingCards || this.browsingPerspective);
    const title = new Text({ text: this.browsingPerspective ? "Choose perspective" : this.browsingCards ? `${this.handSeat ? "Hand" : "All cards"} · ${layout.compact ? "paused" : "playback paused"}` : "Recorded games", style: { fill: "#f4e7c5", fontSize: 26 } });
    title.position.set(24, 16); this.root.addChild(title);
    const add = (id: string, label: string, x: number, y: number, w: number, h: number, parent = this.root,
      row = false, wrap = row, accessibleLabel = label) => {
      const text = new Text({ text: label, style: { fill: "#f7f3ea", fontSize: 14, wordWrap: true, wordWrapWidth: w - 20, breakWords: true } });
      if (layout.compact && wrap) h = Math.max(h,text.height + 20);
      const hit = { id, label, x, y, w, h, kind: "menu" as const };
      (row && layout.compact ? this.rowHits : this.hits).push(hit);
      const bg = new Graphics().roundRect(x, y, w, h, 6).fill(0x3d5c49); parent.addChild(bg);
      text.position.set(x + 10, y + 8); parent.addChild(text);
      const mask = new Graphics().rect(x, y, w, h).fill(0xffffff); parent.addChild(mask); text.mask = mask;
      const button = document.createElement("button"); button.textContent = accessibleLabel;
      button.addEventListener("click", () => this.perform(id)); this.a11y.append(button);
      button.addEventListener("focus", () => { bg.stroke({ color: 0xf4e7c5, width: 3 }); this.paint(); });
      button.addEventListener("blur", () => { bg.clear().roundRect(x, y, w, h, 6).fill(0x3d5c49); this.paint(); });
      if (this.browsingPerspective && id === `perspective:${this.observation().recipient}`) button.focus();
      return h;
    };
    const viewing = this.browsingCards || this.browsingPerspective;
    const navigation = [[viewing ? "board" : "home",viewing ? "Board" : "Home"],["previous","Previous"],["next","Next"],[this.browsingPerspective ? "board" : "reload",this.browsingPerspective ? "Cancel" : "Refresh"]];
    layout.buttons.forEach((rect,index) => add(navigation[index][0],navigation[index][1],rect.x,rect.y,rect.w,rect.h));
    let parent = this.root, y = layout.body.y;
    if (layout.compact) {
      parent = this.listBody = new Container(); this.root.addChild(parent); this.listBounds = layout.body;
      const mask = new Graphics().rect(layout.body.x,layout.body.y,layout.body.w,layout.body.h).fill(0xffffff);
      this.root.addChild(mask); parent.mask = mask;
    }
    for (const row of rows.slice(page * capacity, (page + 1) * capacity)) {
      const exportWidth = 104;
      const detailsWidth = layout.body.w - (row.exportId ? exportWidth + 8 : 0);
      const rowHeight = add(row.id, row.label, layout.body.x, y, detailsWidth, rowStep - 8, parent, true);
      if (row.exportId) add(`export:${row.exportId}`, "Export JSON", layout.body.x + detailsWidth + 8, y, exportWidth, 48,
        parent, true, false, `Export game ${row.exportId} as JSON`);
      y += rowHeight + 8;
    }
    const hint = this.browsingPerspective ? "Changes your seat view. All recorded cards remain available to inspect." : this.message;
    const note = new Text({ text: hint, style: { fill: "#d1d9c8", fontSize: 14, wordWrap: true, wordWrapWidth: this.width-48, breakWords: true } });
    note.position.set(24,layout.compact ? y + 8 : this.height-45); parent.addChild(note);
    if (layout.compact) {
      this.listMaxScroll = Math.max(0,y + (hint ? note.height+16 : 0)-layout.body.y-layout.body.h);
      this.listScroll = Math.min(this.listScroll,this.listMaxScroll); parent.y = -this.listScroll;
    }
    // API pagination follows the visible page size, so short windows never lose rows.
    if (!viewing) this.visibleCount = Math.min(capacity, rows.length);
    this.paint();
  }
  private visibleCount = 1;
  private rowsPerPage(): number { return Math.max(1, Math.floor((this.height - 190) / (this.browsingCards || this.browsingPerspective ? 82 : 110))); }
  perform(id: string): void {
    if (id === "home") { this.deactivate(); this.leave(); return; }
    if (id === "archive") { void this.list(); return; }
    if (id === "reload") { void this.list(); return; }
    if (id.startsWith("conflict-info:")) { this.inspectRef(id.slice("conflict-info:".length)); return; }
    if (id === "compact") {
      if (this.summary?.status !== "finished") return;
      this.pause();
      const uuid = this.summary.id;
      void (async () => {
        try {
          const response = await fetch(`/replays/${encodeURIComponent(uuid)}/compact`, { method: "POST" });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error ?? "Unable to clean up recording.");
          if (this.summary?.id !== uuid) return;
          const saved = Math.max(0, result.beforeBytes - result.afterBytes);
          this.message = `Recording cleaned up. Saved ${(saved / 1048576).toFixed(2)} MB; match preserved.`;
          this.cache.clear();
        } catch (error) { if (this.summary?.id === uuid) this.message = error instanceof Error ? error.message : "Cleanup failed."; }
        if (this.active && this.summary?.id === uuid) await this.show(this.width, this.height);
      })(); return;
    }
    if (id === "export" || id.startsWith("export:")) {
      const game = id === "export" ? this.summary : this.games.find(game => game.id === id.slice("export:".length));
      if (!game || !canExportRecording(game)) return;
      const link = document.createElement("a");
      link.href = `/replays/${encodeURIComponent(game.id)}/export`;
      link.download = `b5-game-${game.id.replace(/[^a-zA-Z0-9-]/g, "_")}.json`;
      link.hidden = true; document.body.append(link); link.click(); link.remove();
      if (id === "export" && this.playback && !this.playback.paused) {
        this.pause();
        void this.show(this.width, this.height);
      }
      return;
    }
    if (id === "copy-id" && this.summary) {
      const uuid = this.summary.id;
      void (async () => {
        try { await navigator.clipboard.writeText(uuid); this.message = `Game UUID copied: ${uuid}`; }
        catch { this.message = `Copy unavailable. Game UUID: ${uuid}`; }
        if (this.active && this.summary?.id === uuid) await this.show(this.width, this.height);
      })(); return;
    }
    if (id === "next" || id === "previous") {
      this.listScroll = 0;
      if (this.browsingCards || this.browsingPerspective) this.cardPage = Math.max(0, this.cardPage + (id === "next" ? 1 : -1));
      else { this.offset = Math.max(0, this.offset + (id === "next" ? this.visibleCount || 1 : -this.rowsPerPage())); void this.list(); return; }
    } else if (id.startsWith("game:")) { void this.open(id.slice(5)); return; }
    else if (id.startsWith("inspect:")) { this.inspectRef(id.slice(8)); return; }
    else if (id === "play") { this.cancelQueuedSeek(); if (this.playback?.paused) this.playback.play(); else this.pause(); }
    else if (id === "step-next") { this.cancelQueuedSeek(); this.pause(); void this.advance(true); return; }
    else if (id === "step-previous") { this.cancelQueuedSeek(); void this.seekTo((this.playback?.frame.sequence ?? 1) - 1); return; }
    else if (id.startsWith("seek:")) { this.queueSeek(Number(id.slice(5))); return; }
    else if (id === "cards" || id.startsWith("hand:")) {
      this.pause(); this.browsingCards = true; this.cardPage = 0; this.listScroll = 0; this.handSeat = id === "cards" ? null : id.slice(5);
    }
    else if (id === "perspective" && this.playback) {
      this.cancelQueuedSeek(); this.pause(); this.browsingPerspective = true; this.cardPage = 0; this.listScroll = 0;
    }
    else if (id.startsWith("perspective:") && this.playback) {
      const seat = id.slice("perspective:".length);
      if (!this.playback.frame.observation.factions.some(faction => faction.seatId === seat)) return;
      this.cancelQueuedSeek(); this.pause(); this.perspective = seat; this.browsingPerspective = false;
      this.restorePerspectiveFocus = true;
      if (!this.opponent || this.opponent === seat) this.opponent = this.playback.frame.observation.factions.find(faction => faction.seatId !== seat)?.seatId;
    }
    else if (id === "board") { this.restorePerspectiveFocus = this.browsingPerspective; this.browsingCards = false; this.browsingPerspective = false; }
    else if (id.startsWith("opponent:")) this.opponent = id.slice(9);
    void this.show(this.width, this.height);
  }
  private async open(id: string): Promise<void> {
    this.stopTable();
    const generation = this.generation;
    try {
      const summary = await get<ReplaySummary>(`/replays/${encodeURIComponent(id)}`);
      if (summary.schemaVersion !== 1) throw new Error("This recording uses an unsupported replay format.");
      this.gameId = id;
      const opening = await this.loadOpening(id, summary.lastSequence, generation);
      if (!this.active || generation !== this.generation) return;
      this.summary = summary;
      this.message = ""; this.perspective = opening.observation.recipient; this.opponent = undefined; this.fallback = false; this.browsingPerspective = false;
      this.playback = new ReplayPlayback(opening, summary.lastSequence,
        after => this.loadFrame(after),
        async () => { await this.show(this.width, this.height); });
      await this.show(this.width, this.height);
      if (!this.active || generation !== this.generation) return;
      this.timer = setInterval(() => void this.advance(), 250);
    } catch (error) { if (!this.active || generation !== this.generation) return; this.message = String(error); this.playback = null; await this.show(this.width, this.height); }
  }
  private async advance(manual = false): Promise<void> {
    if (this.drawing || this.browsingCards || this.browsingPerspective || !this.playback) return;
    try { await this.playback.advance(manual); }
    catch (error) { this.pause(); this.message = String(error); await this.show(this.width, this.height); }
  }
  private inspectRef(ref: string): void {
    const card = this.playback && conflictInspectionCard(this.playback.frame.observation, ref);
    if (card) { this.pause(); this.inspect(card, this.playback!.frame.observation.cards); }
  }
  pointer(x: number, y: number): void {
    if (this.playback && !this.browsingCards && !this.browsingPerspective && this.transportLayout && !this.live) {
      const action = transportControl(this.transportLayout, x, y);
      if (action === "slider") {
        this.draggingSlider = true;
        this.perform(`seek:${sequenceFromSlider(x, this.transportLayout.slider, this.playback.lastSequence)}`);
        return;
      }
      if (action === "bar") return;
      if (action === "play" && this.playback.ended) return;
      if (action === "step-next" && this.playback.ended) return;
      if (action === "step-previous" && this.playback.frame.sequence <= 0) return;
      if (action) { this.perform(action); return; }
    }
    if (!this.playback || this.browsingCards || this.browsingPerspective) { const hit = this.listHit(x,y); if (hit) this.perform(hit.id); }
    else if (!this.live && y >= REPLAY_HEADER_HEIGHT) this.table.handlePointer(x, y - REPLAY_HEADER_HEIGHT);
  }
  pointerMove(x: number, y: number): void {
    if (!this.draggingSlider || !this.playback || !this.transportLayout || this.live) return;
    this.perform(`seek:${sequenceFromSlider(x, this.transportLayout.slider, this.playback.lastSequence)}`);
  }
  pointerUp(): void { this.draggingSlider = false; }
  sliderDragging(): boolean { return this.draggingSlider; }
  private listHit(x: number, y: number): HitBox | null {
    const navigation = hitTest(this.hits,x,y); if (navigation) return navigation;
    const bounds = this.listBounds;
    if (!bounds || x < bounds.x || x >= bounds.x+bounds.w || y < bounds.y || y >= bounds.y+bounds.h) return null;
    return hitTest(this.rowHits,x,y+this.listScroll);
  }
  touchEnabled(x: number, y: number): boolean {
    // A slider owns its complete gesture, even when the finger leaves its track.
    if (this.draggingSlider) return false;
    if (!this.playback || this.browsingCards || this.browsingPerspective) return true;
    return !this.live && (!this.transportLayout || transportControl(this.transportLayout,x,y) !== "slider");
  }
  touchTarget(x: number, y: number): string | null {
    if (!this.playback || this.browsingCards || this.browsingPerspective) return this.listHit(x,y)?.id ?? null;
    const control = this.transportLayout && transportControl(this.transportLayout,x,y);
    if (control === "archive" || control === "perspective" || control === "export") return control;
    return control ? `transport:${this.playback.frame.sequence}:${control}` : y < REPLAY_HEADER_HEIGHT ? null : this.table.touchTarget(x,y - REPLAY_HEADER_HEIGHT);
  }
  scrollAt(x: number, y: number, delta: number): boolean {
    const bounds = this.listBounds;
    if (!bounds || !this.listBody || x < bounds.x || x >= bounds.x+bounds.w || y < bounds.y || y >= bounds.y+bounds.h) return false;
    this.listScroll = Math.max(0,Math.min(this.listMaxScroll,this.listScroll+delta));
    this.listBody.y = -this.listScroll; this.paint(); return true;
  }
  key(event: KeyboardEvent): void {
    const target = event.target;
    if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "BUTTON")) {
      if (event.key === "Escape") this.perform(this.browsingCards || this.browsingPerspective ? "board" : "archive");
      return;
    }
    if (event.key === "Escape") { this.perform(this.browsingCards || this.browsingPerspective ? "board" : "archive"); return; }
    if (!this.browsingCards && !this.browsingPerspective && this.playback) {
      if (event.key === " " || event.key === "Spacebar") { event.preventDefault(); this.perform("play"); return; }
      if (event.key === "ArrowLeft") { event.preventDefault(); this.perform("step-previous"); return; }
      if (event.key === "ArrowRight") { event.preventDefault(); this.perform("step-next"); return; }
    }
    if (!this.browsingCards && !this.browsingPerspective) this.live?.handleKey(event);
  }
  private cancelQueuedSeek(): void {
    if (this.seekTimer) clearTimeout(this.seekTimer);
    this.seekTimer = null; this.seekGeneration += 1;
  }
  private queueSeek(sequence: number): void {
    if (!this.playback || !Number.isFinite(sequence)) return;
    this.playback.pause();
    const generation = ++this.seekGeneration;
    if (this.seekTimer) clearTimeout(this.seekTimer);
    this.seekTimer = setTimeout(() => {
      this.seekTimer = null;
      if (generation !== this.seekGeneration) return;
      void this.seekTo(sequence);
    }, 150);
  }
  private async seekTo(sequence: number): Promise<void> {
    if (!this.playback) return;
    const generation = this.seekGeneration;
    if (this.drawing) await this.drawFinished;
    if (!this.active || !this.playback || generation !== this.seekGeneration) return;
    try { await this.playback.seek(sequence); }
    catch (error) { this.pause(); this.message = String(error); await this.show(this.width, this.height); }
  }
  private async loadFrame(after: number): Promise<ReplayFrame | undefined> {
    const cached = this.cache.get(after + 1);
    if (cached) return cached;
    const id = this.gameId;
    if (!id) return undefined;
    const next = (await get<ReplayFrame[]>(`/replays/${encodeURIComponent(id)}/frames?after=${after}`))[0];
    if (this.gameId !== id) return undefined;
    if (next) this.cache.put(next);
    return next;
  }
  private async loadOpening(id: string, lastSequence: number, generation: number): Promise<ReplayFrame> {
    const gathered: ReplayFrame[] = [];
    let after = -1;
    while (gathered.length < 64 && generation === this.generation) {
      const batch = await get<ReplayFrame[]>(`/replays/${encodeURIComponent(id)}/frames?after=${after}&limit=16`);
      if (generation !== this.generation) break;
      if (!batch.length) break;
      for (const frame of batch) { this.cache.put(frame); gathered.push(frame); }
      if (batch.some(frame => frame.observation.status === "playing")) break;
      const tail = batch[batch.length - 1];
      if (!tail || tail.sequence >= lastSequence) break;
      after = tail.sequence;
    }
    if (!gathered[0]) throw new Error("Recording has no board frames.");
    const sequence = openingSequence(gathered);
    return this.cache.get(sequence) ?? gathered.find(frame => frame.sequence === sequence) ?? gathered[0];
  }
}
