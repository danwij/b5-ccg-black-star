import { Container, Graphics, Text } from "pixi.js";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { ReplayFrame, ReplaySummary } from "@b5/protocol";
import type { PublicCard } from "@b5/rules-api";
import { hitTest, type HitBox } from "./layout";
import { TableScreen } from "./table-screen";
import { liveMatchView } from "./table-preview/live-match-view";
import type { TablePreviewScreen } from "./table-preview/table-preview-screen";
import type { TableGraphics } from "./table-graphics";
import { ReplayPlayback } from "./replay-playback";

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
  private cardPage = 0;
  private handSeat: string | null = null;
  private opponent: string | undefined;
  private fallback = false;
  private drawing = false;
  private drawFinished: Promise<void> = Promise.resolve();
  private active = false;
  private width = 1000;
  private height = 800;
  constructor(private readonly catalog: OwnerCardFace[], private readonly canvas: HTMLCanvasElement,
    private readonly a11y: HTMLElement, private readonly graphics: () => TableGraphics,
    private readonly visible3d: (visible: boolean) => void, private readonly paint: () => void,
    private readonly leave: () => void, private readonly inspect: (card: PublicCard) => void) {
    this.table = new TableScreen({ onLeave: () => this.perform("archive"), onAction: id => this.perform(id),
      onInspect: ref => this.inspectRef(ref), onRender: paint });
  }
  async activate(): Promise<void> { this.active = true; await this.list(); }
  private async list(): Promise<void> {
    this.stopTable(); this.summary = null; this.playback = null; this.browsingCards = false;
    const generation = this.generation;
    try { this.games = await get(`/replays?offset=${this.offset}`); this.message = this.games.length ? "" : "No recorded games yet."; }
    catch (error) { this.message = String(error); }
    if (!this.active || generation !== this.generation) return;
    await this.show(this.width, this.height);
  }
  private stopTable(): void {
    this.playback?.pause(); this.generation++;
    if (this.timer) clearInterval(this.timer); this.timer = null;
    this.abort?.abort(); this.abort = null;
    this.live?.dispose(); this.live = null; this.visible3d(false);
  }
  deactivate(): void { this.active = false; this.stopTable(); }
  pause(): void { this.playback?.pause(); }
  private controls(): Array<{ id: string; label: string; disabled: boolean }> {
    const p = this.playback!;
    return [
      { id: "archive", label: "Recorded games", disabled: false },
      { id: "copy-id", label: "Copy game UUID", disabled: false },
      { id: "play", label: p.ended ? "Replay ended" : p.paused ? "Play (2 seconds per action)" : "Pause", disabled: p.ended },
      { id: "step", label: "Next action (2s minimum)", disabled: p.ended },
      { id: "cards", label: "Inspect all players’ cards / hands", disabled: false },
      ...p.frame.observation.factions.map(seat => ({ id: `hand:${seat.seatId}`,
        label: `Inspect hand: ${seat.displayName}`, disabled: false })),
      ...p.frame.observation.factions.filter(seat => seat.seatId !== p.frame.observation.recipient).map(seat => ({
        id: `opponent:${seat.seatId}`, label: `View opponent: ${seat.displayName}`, disabled: false })),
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
      this.hits = []; this.a11y.replaceChildren();
      if (!this.playback || this.browsingCards) { this.showList(); return; }
      const p = this.playback, observation = p.frame.observation;
      // Never expose stored choices as interactive game commands.
      const viewObservation = { ...observation, legalActions: [], pending: null };
      if (this.graphics() !== "2d" && !this.fallback) {
        const generation = this.generation;
        const view = liveMatchView(viewObservation, this.catalog, this.status(), this.graphics(), {
          enabled: false, channel: "all", messages: [], draft: "", speakingSeats: new Set(), micMuted: true,
          voiceStatus: "", humans: [], catalog: this.catalog,
        }, null, this.opponent, id => this.perform(id), ref => this.inspectRef(ref), () => {});
        view.actions = this.controls(); view.summary = this.status().split("\n")[0];
        view.onPreview = () => {
          this.pause(); view.actions = this.controls(); view.summary = this.status().split("\n")[0]; this.syncA11y();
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
        this.visible3d(false); this.root.addChild(this.table.root);
        // Local viewer controls use the table's existing canvas action layout.
        await this.table.show(width, height, { ...viewObservation, legalActions: this.controls().filter(a => !a.disabled)
          .map(action => ({ id: action.id, label: action.label, explanation: "Replay viewer control" })) }, this.status());
        this.syncA11y();
      }
      this.paint();
    } finally { this.drawing = false; finish(); }
  }
  private syncA11y(): void {
    if (!this.playback || this.browsingCards) return;
    this.a11y.replaceChildren();
    const note = document.createElement("div"); note.textContent = this.status(); this.a11y.append(note);
    for (const action of this.live?.getActions() ?? this.controls()) {
      const button = document.createElement("button"); button.textContent = action.label; button.disabled = action.disabled;
      button.addEventListener("click", () => this.live ? this.live.perform(action.id) : this.perform(action.id));
      button.addEventListener("focus", () => this.live?.focusAction(action.id)); this.a11y.append(button);
    }
  }
  private showList(): void {
    this.visible3d(false);
    const cards = this.browsingCards ? [...new Map([...this.playback!.frame.observation.cards,
      ...this.playback!.frame.observation.hand].map(card => [card.viewRef, card])).values()]
      .filter(card => !this.handSeat || card.ownerSeat === this.handSeat && card.zone === "hand") : [];
    const rows = this.browsingCards ? cards.map(card => ({ id: `inspect:${card.viewRef}`,
      label: `${this.summary!.players.find(p => p.seatId === card.ownerSeat)?.name ?? card.ownerSeat} · ${card.zone} · ${card.name}` }))
      : this.games.map(game => ({ id: `game:${game.id}`, label: `Game UUID: ${game.id}\n${new Date(game.startedAt).toLocaleString()} · ${game.hasHuman ? "Human involved" : "Bots only"} · ${game.status} · ${game.lastSequence} actions\n${game.players.map(p => `${p.name}: ${p.deckName}`).join(" · ")}` }));
    const rowStep = this.browsingCards ? 82 : 110;
    const capacity = this.rowsPerPage();
    if (this.browsingCards) this.cardPage = Math.min(this.cardPage, Math.max(0, Math.ceil(cards.length / capacity) - 1));
    const page = this.browsingCards ? this.cardPage : 0;
    const title = new Text({ text: this.browsingCards ? `${this.handSeat ? "Hand" : "All cards"} · playback paused` : "Recorded games", style: { fill: "#f4e7c5", fontSize: 26 } });
    title.position.set(24, 16); this.root.addChild(title);
    const add = (id: string, label: string, x: number, y: number, w: number, h: number) => {
      this.hits.push({ id, label, x, y, w, h, kind: "menu" });
      const bg = new Graphics().roundRect(x, y, w, h, 6).fill(0x3d5c49); this.root.addChild(bg);
      const text = new Text({ text: label, style: { fill: "#f7f3ea", fontSize: 14, wordWrap: true, wordWrapWidth: w - 20, breakWords: true } });
      text.position.set(x + 10, y + 8); this.root.addChild(text);
      const mask = new Graphics().rect(x, y, w, h).fill(0xffffff); this.root.addChild(mask); text.mask = mask;
      const button = document.createElement("button"); button.textContent = label;
      button.addEventListener("click", () => this.perform(id)); this.a11y.append(button);
    };
    const buttonW = Math.min(180, (this.width - 72) / 4);
    add(this.browsingCards ? "board" : "home", this.browsingCards ? "Board" : "Home", 24, 55, buttonW, 48);
    add("previous", "Previous", 32 + buttonW, 55, buttonW, 48); add("next", "Next", 40 + buttonW * 2, 55, buttonW, 48);
    if (!this.browsingCards) add("reload", "Refresh", 48 + buttonW * 3, 55, buttonW, 48);
    rows.slice(page * capacity, (page + 1) * capacity).forEach((row, i) => add(row.id, row.label, 24, 116 + i * rowStep, this.width - 48, rowStep - 8));
    const note = new Text({ text: this.message, style: { fill: "#d1d9c8", fontSize: 14 } }); note.position.set(24, this.height - 45); this.root.addChild(note);
    // API pagination follows the visible page size, so short windows never lose rows.
    if (!this.browsingCards) this.visibleCount = Math.min(capacity, rows.length);
    this.paint();
  }
  private visibleCount = 1;
  private rowsPerPage(): number { return Math.max(1, Math.floor((this.height - 190) / (this.browsingCards ? 82 : 110))); }
  perform(id: string): void {
    if (id === "home") { this.deactivate(); this.leave(); return; }
    if (id === "archive") { void this.list(); return; }
    if (id === "reload") { void this.list(); return; }
    if (id === "copy-id" && this.summary) {
      const uuid = this.summary.id;
      void (async () => {
        try { await navigator.clipboard.writeText(uuid); this.message = `Game UUID copied: ${uuid}`; }
        catch { this.message = `Copy unavailable. Game UUID: ${uuid}`; }
        if (this.active && this.summary?.id === uuid) await this.show(this.width, this.height);
      })(); return;
    }
    if (id === "next" || id === "previous") {
      if (this.browsingCards) this.cardPage = Math.max(0, this.cardPage + (id === "next" ? 1 : -1));
      else { this.offset = Math.max(0, this.offset + (id === "next" ? this.visibleCount || 1 : -this.rowsPerPage())); void this.list(); return; }
    } else if (id.startsWith("game:")) { void this.open(id.slice(5)); return; }
    else if (id.startsWith("inspect:")) { this.inspectRef(id.slice(8)); return; }
    else if (id === "play") { if (this.playback?.paused) this.playback.play(); else this.pause(); }
    else if (id === "step") { this.pause(); void this.advance(true); }
    else if (id === "cards" || id.startsWith("hand:")) {
      this.pause(); this.browsingCards = true; this.cardPage = 0; this.handSeat = id === "cards" ? null : id.slice(5);
    }
    else if (id === "board") this.browsingCards = false;
    else if (id.startsWith("opponent:")) this.opponent = id.slice(9);
    void this.show(this.width, this.height);
  }
  private async open(id: string): Promise<void> {
    this.stopTable();
    const generation = this.generation;
    try {
      const summary = await get<ReplaySummary>(`/replays/${encodeURIComponent(id)}`);
      if (summary.schemaVersion !== 1) throw new Error("This recording uses an unsupported replay format.");
      const frames = await get<ReplayFrame[]>(`/replays/${encodeURIComponent(id)}/frames`);
      if (!this.active || generation !== this.generation) return;
      this.summary = summary;
      if (!frames[0]) throw new Error("Recording has no board frames.");
      this.message = ""; this.opponent = undefined; this.fallback = false;
      this.playback = new ReplayPlayback(frames[0], summary.lastSequence,
        async after => (await get<ReplayFrame[]>(`/replays/${encodeURIComponent(id)}/frames?after=${after}`))[0],
        async () => { await this.show(this.width, this.height); });
      await this.show(this.width, this.height);
      if (!this.active || generation !== this.generation) return;
      this.timer = setInterval(() => void this.advance(), 250);
    } catch (error) { if (!this.active || generation !== this.generation) return; this.message = String(error); this.playback = null; await this.show(this.width, this.height); }
  }
  private async advance(manual = false): Promise<void> {
    if (this.drawing || this.browsingCards || !this.playback) return;
    try { await this.playback.advance(manual); }
    catch (error) { this.pause(); this.message = String(error); await this.show(this.width, this.height); }
  }
  private inspectRef(ref: string): void {
    const card = [...(this.playback?.frame.observation.cards ?? []), ...(this.playback?.frame.observation.hand ?? [])].find(card => card.viewRef === ref);
    if (card) { this.pause(); this.inspect(card); }
  }
  pointer(x: number, y: number): void {
    if (!this.playback || this.browsingCards) { const hit = hitTest(this.hits, x, y); if (hit) this.perform(hit.id); }
    else if (!this.live) this.table.handlePointer(x, y);
  }
  key(event: KeyboardEvent): void {
    if (event.key === "Escape") this.perform(this.browsingCards ? "board" : "archive");
    else this.live?.handleKey(event);
  }
}
