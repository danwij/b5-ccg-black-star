import { Color3, DynamicTexture, Mesh, MeshBuilder, StandardMaterial, Texture, TransformNode, Vector3, VertexData, type Camera, type Scene } from "@babylonjs/core";
import { Control, Ellipse, Rectangle, StackPanel, TextBlock, TextWrapping, type AdvancedDynamicTexture, type Container } from "@babylonjs/gui";
import { cardSizeFactor } from "../card-size";
import { loadCollapsedSections, saveCollapsedSections, type PanelPlaces, type TableThemeSpec } from "../table-theme";
import type { CrystalInfluence } from "./influence-crystals";
import { projectToCanvas } from "./screen-projection";
import { STORY_PHASES, sidesLabel, strengthLabel, type StoryConflict, type StoryEvent, type TableStory } from "./table-story";

/** What a themed table adds to the board: lines between cards, the conflict list, what changed since your last turn, seat tags and marks on cards. */
export interface ThemeHooks {
  /** The card's node on the table, if it is on this view of the table. */
  node(ref: string): TransformNode | null | undefined;
  /** The camera that draws the table. On a phone the interface has a camera of its own, so labels on cards are placed through this one. */
  camera(): Camera | null | undefined;
  /** The player asked how a seat's power is worked out. */
  power(seatId: string): void;
}

// A line's kind shows in its pattern and its label as well as its colour.
const KIND = { support: { color: "#58E0A6", sign: "+", word: "support" }, oppose: { color: "#FFB347", sign: "−", word: "oppose" }, attack: { color: "#FF6A4D", sign: "", word: "attack" } } as const;
type Kind = keyof typeof KIND;
const RACE: Record<string, string> = { Human: "#D9A25C", Centauri: "#B884DC", Narn: "#E0694A", Minbari: "#62A4E6" };
/** Room between a panel's border and its text. */
const PAD = 14;
const COLUMN = 372, MIN_COLUMN = 320; // width of the lists down one side, and the least they narrow to before they fold instead
const tone = (race: string | null) => RACE[race ?? ""] ?? "#A8B3BF";
export const raceTone = tone;
/** Upper case marks a colour as the theme's own, so the table's re-tinting of older panels leaves it alone. */
const own = (color: string) => color.toUpperCase();
const LIFT = 0.06, PATTERN = 0.7, LEFT = Control.HORIZONTAL_ALIGNMENT_LEFT, TOP = Control.VERTICAL_ALIGNMENT_TOP;
const SEAT_ANCHOR = { player: new Vector3(5.4, 0, 5.6), opponent: new Vector3(2.0, 0, -5.7) }; // by the near-left of your rows and above the left of theirs; positive x is the viewer's left
const CORNER = { left: new Vector3(0.5, 0.05, -0.72), edge: new Vector3(-0.1, 0.05, -1.12), top: new Vector3(0, 0.05, -1.02) };

interface Bundle { conflict: string; kind: Kind; refs: string[]; to: string; chip: Rectangle; anchor: TransformNode; meshes: Mesh[]; key: string }
type TextOptions = { size?: number; bold?: boolean; italic?: boolean; left?: number; top?: number; width?: number; height?: number; align?: number };

export class TableThemeLayer {
  private readonly controls: Control[] = [];
  /** The lists and strips beside the table, kept apart from what is pinned to cards so folding one redraws only these. */
  private readonly panels: Control[] = [];
  private buildingPanels = false;
  private tickerOffset = 0;
  /** Room taken at the screen's edges by the table's own chrome: the lists start inside it. */
  private left = 0; private top = 0; private bottom = 0;
  /** False while the administrator's menu is open: it lists the same things and leaves no room beside it. */
  private lists = true;
  /** True when the lists would reach over the table, on a phone or in a narrow window: every section then starts folded and one opens at a time. */
  private tight = false;
  /** What the player opened while the lists are tight; it stays open only for this visit. */
  private readonly phoneOpen = new Set<string>();
  private readonly tags: { tag: Rectangle; anchor: TransformNode }[] = [];
  private columnBottom = 0;
  /** The lists' width: the full column, or what a narrow screen has. */
  private room = Infinity;
  /** The lists narrow to stand beside the table's far row, as far as they stay readable. */
  private get column(): number { return Math.min(COLUMN, this.width - this.left - 24, Math.max(MIN_COLUMN, this.room - 24)); }
  /** The lists' left edge, on the side the player chose for this theme. */
  /** Where the phase row and the lists under it stand, so other panels can keep off them. */
  get listsRect(): { x: number; y: number; w: number; h: number } | null {
    return this.columnBottom ? { x: this.listsX, y: this.top, w: this.column, h: this.columnBottom - this.top } : null;
  }
  private get listsX(): number { return this.places.lists === "right" ? this.width - 16 - this.column : this.left + 16; }
  /** The news strip's height when the player put it along the top, where the lists start under it. */
  private get newsInset(): number { return this.places.news === "top" && this.spec.recap !== "panel" ? 28 : 0; }
  private readonly badges = new Map<string, Ellipse>();
  private readonly marks: Mesh[] = [];
  private readonly pins: { anchor: TransformNode; ref: string; offset: Vector3 }[] = [];
  /** Everything pinned to a card: number badges, marks and line totals, each drawn `dx`, `dy` pixels from where its anchor shows on screen. */
  private readonly labels: { control: Control; anchor: TransformNode; dx: number; dy: number; ref?: string }[] = [];
  private readonly anchors: TransformNode[] = [];
  private readonly materials = new Map<string, StandardMaterial>();
  private readonly patterns: Texture[] = [];
  private readonly glowTexture: DynamicTexture;
  private readonly fill: string;
  private readonly lightPanel: boolean;
  private bundles: Bundle[] = [];
  private story: TableStory | null = null;
  private seats: readonly CrystalInfluence[] = [];
  private header = false;
  private key = "";
  private order = "";
  private focus = "";
  private known = new Set<string>();
  private readonly folded = loadCollapsedSections();
  private shown: string[] = [];
  private width = 1280; private height = 800; private compact = false;
  private clock = 0;
  private ticker: { strip: Rectangle; run: StackPanel } | null = null;
  private reel: { box: Rectangle; who: TextBlock; what: TextBlock; events: StoryEvent[] } | null = null;
  private reelKey = ""; private reelClock = 0;
  private seatLight: Mesh | null = null;
  private sweep: Mesh | null = null;

  constructor(private readonly scene: Scene, private readonly ui: AdvancedDynamicTexture, private readonly spec: TableThemeSpec, private readonly hooks: ThemeHooks, private readonly places: PanelPlaces = { lists: "left", news: "bottom" }) {
    this.fill = own(spec.panel) + Math.round(spec.panelAlpha * 255).toString(16).padStart(2, "0").toUpperCase();
    this.lightPanel = parseInt(spec.panel.slice(1, 3), 16) > 160;
    this.glowTexture = this.painted("theme-glow", 128, 128, (ctx) => {
      const fill = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      fill.addColorStop(0, "rgba(255,255,255,1)"); fill.addColorStop(0.35, "rgba(255,255,255,.4)"); fill.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = fill; ctx.fillRect(0, 0, 128, 128);
    });
    if (spec.ambient === "seat-light") this.seatLight = this.glow("theme-seat-light", spec.accent, 10, 3.6);
    if (spec.ambient === "sweep") this.buildSweep();
  }

  /** Show this state of the match. `header` says the match header above the table already shows the turn and whose move it is. */
  update(story: TableStory, seats: readonly CrystalInfluence[], header: boolean): void {
    const key = JSON.stringify([story, seats, header]);
    if (key === this.key) return;
    this.key = key; this.story = story; this.seats = seats; this.header = header;
    // A conflict newly started against you takes the focus; otherwise it stays where the player left it.
    const fresh = story.conflicts.find(conflict => conflict.againstYou && !this.known.has(conflict.id));
    this.known = new Set(story.conflicts.map(conflict => conflict.id));
    if (fresh) this.focus = fresh.id;
    else if (!story.conflicts.some(conflict => conflict.id === this.focus))
      this.focus = (story.conflicts.find(conflict => conflict.againstYou) ?? story.conflicts.find(conflict => conflict.yours) ?? story.conflicts[0])?.id ?? "";
    const reelKey = JSON.stringify(story.events);
    if (reelKey !== this.reelKey) { this.reelKey = reelKey; this.reelClock = 0; }
    this.rebuild();
  }

  /** `left`, `top` and `bottom` are the room the table's own chrome takes at those edges; `lists` is false while there is no room for the lists; `room` is the free width beside the table's cards on the lists' side. */
  layout(width: number, height: number, compact: boolean, left = 0, top = 0, bottom = 0, lists = true, room = Infinity): void {
    const tight = compact || room < 24 + MIN_COLUMN;
    if (room === this.room && width === this.width && height === this.height && compact === this.compact && left === this.left && top === this.top && bottom === this.bottom && lists === this.lists && tight === this.tight) return;
    this.width = width; this.height = height; this.compact = compact; this.left = left; this.top = top; this.bottom = bottom; this.lists = lists; this.tight = tight; this.room = room;
    this.rebuild();
  }

  /**
   * Once a frame: lines follow their cards, marks pulse and the news strip runs. `hoverRef` is the card under the pointer;
   * `preview` is where an enlarged card is shown on screen, in the canvas's own pixels.
   */
  frame(dt: number, reducedMotion: boolean, hoverRef: string | null, handHover: boolean, preview: { x: number; y: number; w: number; h: number } | null = null): void {
    const story = this.story;
    if (!story) return;
    this.clock += dt;
    const hovered = hoverRef && story.conflicts.find(conflict => conflict.ref === hoverRef);
    if (hovered) this.setFocus(hovered.id);
    if (this.conflictOrder().map(conflict => conflict.id).join() !== this.order) this.rebuild();
    for (const pin of this.pins) {
      const node = this.hooks.node(pin.ref);
      if (node) pin.anchor.position.copyFrom(node.getAbsolutePosition()).addInPlace(pin.offset);
    }
    for (const bundle of this.bundles) this.draw(bundle);
    // Labels are drawn over the 3D table, so one that would land on an enlarged card steps aside while the player reads it.
    // In a narrow window the lists reach over the table's edge: a label that would land on them hides too, so nothing is drawn across a list.
    const scale = this.ui.getSize().width / this.width, margin = 14, listsLeft = this.listsX - 6, listsRight = this.listsX + this.column + 6, camera = this.hooks.camera();
    for (const { control, anchor, dx, dy, ref } of this.labels) {
      // A card that has left the table has nowhere to carry its mark: without this it would sit at the table's centre.
      if (ref !== undefined && !this.hooks.node(ref)) { control.alpha = 0; continue; }
      const at = camera ? projectToCanvas(anchor.position, camera, this.width, this.height) : null;
      const x = (at?.x ?? 0) + dx, y = (at?.y ?? 0) + dy, half = control.widthInPixels / 2;
      control.leftInPixels = Math.round(x - half); control.topInPixels = Math.round(y - control.heightInPixels / 2);
      const onPreview = preview && x > preview.x - margin && x < preview.x + preview.w + margin && y > preview.y - margin && y < preview.y + preview.h + margin;
      const onLists = x + half > listsLeft && x - half < listsRight && y - 14 < this.columnBottom - 10 && y + 14 > this.top;
      control.alpha = !at || at.z < 0 || at.z > 1 || onPreview || onLists ? 0 : 1;
    }
    // A seat tag follows its seat on the table, but in a narrow window it stops at the lists and at the screen's edges.
    for (const { tag } of this.tags) {
      const half = tag.widthInPixels / 2, natural = tag.centerX / scale - tag.linkOffsetXInPixels;
      const beside = tag.centerY / scale - 15 < this.columnBottom, right = this.places.lists === "right";
      const least = (beside && !right ? this.listsX + this.column + 10 : 8) + half, most = (beside && right ? this.listsX - 10 : this.width - 8) - half;
      tag.linkOffsetXInPixels = Math.round(Math.min(Math.max(natural, least), Math.max(least, most)) - natural);
      // Like the labels, a tag that would lie across an enlarged card steps aside while the player reads it.
      const x = tag.centerX / scale, y = tag.centerY / scale, tall = tag.heightInPixels / 2;
      tag.alpha = preview && x + half > preview.x && x - half < preview.x + preview.w && y + tall > preview.y && y - tall < preview.y + preview.h ? 0 : 1;
    }
    const pulse = reducedMotion ? 0.8 : 0.55 + 0.45 * Math.sin(this.clock / 420);
    for (const mark of this.marks) if (mark.metadata?.pulse) {
      const node = this.hooks.node(mark.metadata.ref as string);
      mark.setEnabled(Boolean(node));
      if (node) { const at = node.getAbsolutePosition(); mark.position.set(at.x, 0.004, at.z); mark.visibility = mark.metadata.pulse * pulse; }
    }
    if (!reducedMotion) for (const pattern of this.patterns) pattern.uOffset -= dt * 0.0006; // the pattern runs towards the target
    if (this.seatLight) {
      this.seatLight.position.set(0, 0.003, story.yourMove ? 3.3 : -4.1);
      this.seatLight.visibility = reducedMotion ? 0.14 : 0.12 + 0.05 * Math.sin(this.clock / 1400);
    }
    if (this.sweep && !reducedMotion) this.sweep.rotation.y -= dt * 0.00035; // the bright edge leads and the fade trails behind it
    if (this.ticker) {
      // The strip steps aside while the player looks at a card in their hand.
      this.ticker.strip.isVisible = !handHover;
      const loop = this.ticker.run.widthInPixels / 2;
      if (!reducedMotion && loop > 0) { this.tickerOffset = (this.tickerOffset + dt * 0.045) % loop; this.ticker.run.leftInPixels = 62 - this.tickerOffset; }
    }
    if (this.reel) {
      this.reelClock += dt;
      const event = reducedMotion ? undefined : this.reel.events[Math.floor(this.reelClock / 2800)];
      this.reel.box.isVisible = Boolean(event) && !handHover;
      if (event && this.reel.what.text !== event.what) { this.reel.who.text = event.who.toUpperCase(); this.reel.what.text = event.what; }
    }
  }

  dispose(): void {
    this.clear();
    for (const material of this.materials.values()) material.dispose();
    for (const pattern of this.patterns) pattern.dispose();
    this.seatLight?.dispose(false, true); this.sweep?.dispose(false, true);
    this.glowTexture.dispose();
  }

  private setFocus(id: string): void {
    if (id === this.focus) return;
    this.focus = id;
    // Only what shows the focus changes: the list, the numbers on the cards and the pads under them. The two affected lines redraw themselves.
    this.rebuildPanels(this.conflictOrder());
    for (const [conflict, badge] of this.badges) this.paintDot(badge, conflict === id);
    for (const mark of this.marks) if (mark.metadata?.conflict) mark.metadata.pulse = mark.metadata.conflict === id ? 0.5 : 0.22;
  }

  /** Conflicts in the table's own left-to-right order, so the numbers on the cards read in order. */
  private conflictOrder(): StoryConflict[] {
    const x = (conflict: StoryConflict, index: number) => (conflict.ref ? this.hooks.node(conflict.ref)?.getAbsolutePosition().x : undefined) ?? -100 - index;
    return (this.story?.conflicts ?? []).map((conflict, index) => ({ conflict, x: x(conflict, index) })).sort((a, b) => b.x - a.x).map(entry => entry.conflict);
  }

  private clearPanels(): void {
    for (const control of this.panels) control.dispose();
    for (const { anchor } of this.tags) anchor.dispose();
    this.panels.length = this.tags.length = 0; this.ticker = null; this.reel = null; this.shown = []; this.columnBottom = 0;
  }

  private clear(): void {
    this.clearPanels();
    for (const control of this.controls) control.dispose();
    for (const mesh of this.marks) mesh.dispose(false, true);
    for (const bundle of this.bundles) for (const mesh of bundle.meshes) mesh.dispose();
    for (const anchor of this.anchors) anchor.dispose();
    this.controls.length = this.marks.length = this.pins.length = this.anchors.length = this.labels.length = 0;
    this.bundles = []; this.badges.clear();
  }

  /** The lists and strips only: nothing pinned to a card is touched, so the lines and marks on the table do not blink. */
  private rebuildPanels(conflicts: StoryConflict[]): void {
    this.clearPanels();
    const story = this.story, spec = this.spec;
    if (!story) return;
    this.buildingPanels = true;
    let top = this.top + this.newsInset + 12;
    if (this.lists) {
      // A phone's match header already names the phase, and its screen has no room to say it twice.
      if (!(this.compact && this.header)) top = this.phaseStrip(story, top) + 10;
      if (spec.recap === "panel" && story.events.length) top = this.recapPanel(story.events, top) + 10;
      if (spec.lines) top = this.conflictList(conflicts, top) + 10;
      this.columnBottom = top;
    }
    if (spec.recap !== "panel" && story.events.length) this.newsStrip(story.events);
    // The match header already shows your own influence and power, so only the other seat gets a tag under it.
    if (!this.compact) for (const seat of this.seats) if (!(this.header && seat.seat === "player")) this.seatTag(seat, story);
    this.buildingPanels = false;
  }

  private rebuild(): void {
    this.clear();
    const story = this.story, spec = this.spec;
    if (!story) return;
    const conflicts = this.conflictOrder();
    this.order = conflicts.map(conflict => conflict.id).join();
    this.rebuildPanels(conflicts);
    conflicts.forEach((conflict, index) => {
      if (!conflict.ref) return;
      const focused = conflict.id === this.focus;
      if (spec.lines) {
        const badge = this.dot(String(index + 1), focused);
        this.badges.set(conflict.id, badge);
        this.pinTo(badge, conflict.ref, CORNER.left);
        for (const kind of ["support", "oppose", "attack"] as const) this.bundle(conflict, kind);
      } else {
        // No lines on the quiet table: each conflict card carries its own standing.
        const pill = this.pill(sidesLabel(conflict) ?? `${strengthLabel(conflict.support, conflict.resolutionSupport)} – ${strengthLabel(conflict.opposition, conflict.resolutionOpposition)}`, spec.ink, "#0B0E14E6", spec.accent);
        this.pinTo(pill, conflict.ref, CORNER.top);
      }
      if (spec.ambient === "sweep") this.marks.push(Object.assign(this.glow("theme-pad", spec.accent, 2.6, 3.2), { metadata: { ref: conflict.ref, conflict: conflict.id, pulse: focused ? 0.5 : 0.22 } }));
    });
    for (const event of story.events) if (event.ref) {
      this.marks.push(Object.assign(this.glow("theme-changed", event.hurt ? "#FF6A4D" : spec.accent === "#0d0d0f" ? "#F0C869" : spec.accent, 2.3, 2.9), { metadata: { ref: event.ref, pulse: 0.8 } }));
      if (event.mark) this.pinTo(event.hurt ? this.pill(event.mark, "#FFFFFF", "#B3261E", "#FFD0C4") : this.pill(event.mark, spec.onAccent, own(spec.accent), spec.onAccent), event.ref, spec.lines ? CORNER.edge : CORNER.left, this.compact ? -14 : 0); // a phone's cards are small: lift the mark clear of the number badge
    }
  }

  // ---- Panels ----
  private add<T extends Control>(control: T, parent: Container | AdvancedDynamicTexture = this.ui): T {
    control.isPointerBlocker = false; control.isHitTestVisible = false;
    parent.addControl(control);
    if (parent === this.ui) { control.zIndex = this.buildingPanels ? 1 : 2; (this.buildingPanels ? this.panels : this.controls).push(control); } // labels on cards stay above the lists
    return control;
  }

  private panel(width: number, height: number, left: number, top: number, parent?: Container): Rectangle {
    const box = new Rectangle("theme-panel");
    box.widthInPixels = width; box.heightInPixels = height; box.leftInPixels = left; box.topInPixels = top;
    box.horizontalAlignment = LEFT; box.verticalAlignment = TOP;
    box.background = this.fill; box.color = own(this.spec.edge); box.thickness = this.spec.thickness; box.cornerRadius = this.spec.radius;
    return this.add(box, parent);
  }

  private text(parent: Container, value: string, color: string, options: TextOptions = {}): TextBlock {
    const text = new TextBlock("theme-text", this.spec.upper ? value.toUpperCase() : value);
    text.color = own(color); text.fontFamily = this.spec.font; text.fontSize = options.size ?? 13;
    text.fontWeight = options.bold ? "bold" : "normal"; text.fontStyle = options.italic ? "italic" : "normal";
    text.textHorizontalAlignment = options.align ?? LEFT;
    if (options.width === undefined) text.resizeToFit = true;
    else { text.widthInPixels = options.width; text.textWrapping = TextWrapping.Ellipsis; }
    text.heightInPixels = options.height ?? 24;
    if (options.left !== undefined || options.top !== undefined) {
      text.horizontalAlignment = LEFT; text.verticalAlignment = TOP;
      text.leftInPixels = options.left ?? 0; text.topInPixels = options.top ?? 0;
    }
    return this.add(text, parent);
  }

  private row(parent: Container | AdvancedDynamicTexture, height: number, left = 0, top = 0): StackPanel {
    const row = new StackPanel("theme-row");
    row.isVertical = false; row.heightInPixels = height; row.horizontalAlignment = LEFT; row.verticalAlignment = TOP;
    row.leftInPixels = left; row.topInPixels = top;
    return this.add(row, parent);
  }

  private gap(row: StackPanel, width: number, color?: string, height = 9): void {
    const gap = new Rectangle("theme-gap");
    gap.widthInPixels = width; gap.heightInPixels = height; gap.thickness = 0;
    if (color) gap.background = own(color);
    this.add(gap, row);
  }

  /** The same folding as the arrows, for the keyboard and screen readers. */
  foldActions(): { id: string; label: string; disabled: false }[] {
    const names: Record<string, string> = { recap: "what changed since your last turn", "recap-all": "every change since your last turn", conflicts: "the conflict list", news: "the news row" };
    return this.shown.map(id => ({ id: `fold:${id}`, label: `${this.closed(id) ? "Expand" : "Collapse"} ${names[id] ?? id}`, disabled: false }));
  }

  private closed(id: string): boolean {
    if (id === "recap-all") return !this.recapAll;
    return this.tight ? !this.phoneOpen.has(id) : this.folded.has(id);
  }

  toggleFold(id: string): void {
    if (id === "recap-all") { this.recapAll = !this.recapAll; this.rebuildPanels(this.conflictOrder()); return; }
    if (this.tight) {
      // One open section at a time: there is room for no more over the table.
      const open = this.phoneOpen.has(id);
      this.phoneOpen.clear();
      if (!open) this.phoneOpen.add(id);
    } else {
      const saved = loadCollapsedSections(); // read again: the right-hand panel keeps its own entry here
      if (this.folded.delete(id)) saved.delete(id); else { this.folded.add(id); saved.add(id); }
      saveCollapsedSections(saved);
    }
    this.rebuildPanels(this.conflictOrder());
  }

  /** Makes a folded section's whole line a button that opens it: a larger target than the arrow, for touch. */
  private opens(bar: Rectangle, id: string): void {
    bar.isHitTestVisible = true; bar.isPointerBlocker = true; bar.hoverCursor = "pointer";
    bar.onPointerClickObservable.add(() => this.toggleFold(id));
  }

  /** A small arrow in the margin beside a section's first line folds the section to that line and back, so folding costs the section no room. */
  private fold(id: string, top: number, height: number): boolean {
    const closed = this.closed(id), button = new Rectangle("theme-fold");
    this.shown.push(id);
    // The arrow is drawn in the 16px margin, but it answers to a 30 by 44 area around it, so a finger can find it.
    button.widthInPixels = 30; button.heightInPixels = 44; button.leftInPixels = this.listsX - 16; button.topInPixels = top - (44 - height) / 2; button.thickness = 0;
    button.horizontalAlignment = LEFT; button.verticalAlignment = TOP;
    this.add(button);
    button.zIndex = 1.5; // above the lists it reaches over, below what is pinned to cards
    button.isHitTestVisible = true; button.isPointerBlocker = true; button.hoverCursor = "pointer";
    button.onPointerClickObservable.add(() => this.toggleFold(id));
    this.text(button, closed ? "▸" : "▾", "#EEF3F7", { size: 17, height }).leftInPixels = -7; // drawn in the margin, left of the area's centre; no fixed width: a narrow cell would cut the arrow to an ellipsis
    return closed;
  }

  private phaseStrip(story: TableStory, top: number): number {
    const spec = this.spec;
    const move = this.header ? "" : story.move, phaseName = STORY_PHASES[story.phase] ?? "";
    let width = 0, height = 32;
    const strip = this.panel(10, height, this.listsX, top), row = this.row(strip, height);
    const natural = (label: string) => Math.max(58, Math.ceil(label.length * (spec.upper ? 8.6 : 7.6)) + 22);
    // On the right the other side's piles stand beside the lists, so the row of phases keeps to the lists' width there.
    const tabs = [...(this.header ? [] : [`Turn ${story.turn}`]), ...STORY_PHASES, ...(move ? [move] : [])].reduce((sum, label) => sum + natural(label), 0);
    const fit = spec.phase === "tabs" && this.places.lists === "right" ? Math.max(0.8, Math.min(1, this.column / tabs)) : 1;
    const cell = (label: string, color: string, bold = false, back?: string) => {
      const cellWidth = Math.floor(natural(label) * fit);
      const holder = new Rectangle("theme-cell");
      holder.widthInPixels = cellWidth; holder.heightInPixels = height; holder.thickness = 0;
      if (back) holder.background = own(back);
      this.add(holder, row);
      this.text(holder, label, color, { bold, width: cellWidth, height, size: fit < 1 ? 12 : 13, align: Control.HORIZONTAL_ALIGNMENT_CENTER });
      width += cellWidth;
    };
    if (spec.phase === "tabs") {
      if (!this.header) cell(`Turn ${story.turn}`, spec.ink, true);
      STORY_PHASES.forEach((name, index) => index === story.phase ? cell(name, spec.onAccent, true, spec.accent) : cell(name, spec.dim));
      if (move) cell(move, story.yourMove && !this.lightPanel ? spec.chrome.accent : spec.ink, true);
    } else {
      this.gap(row, 12); width += 12;
      STORY_PHASES.forEach((_, index) => {
        const dot = new Ellipse("theme-phase"), size = index === story.phase ? 14 : 9;
        dot.widthInPixels = dot.heightInPixels = size; dot.thickness = 1; dot.color = own(index <= story.phase ? spec.accent : spec.dim);
        if (index <= story.phase) dot.background = own(index === story.phase ? spec.accent : spec.dim);
        this.add(dot, row); this.gap(row, 9); width += size + 9;
      });
      cell(move && spec.ambient !== "heading" ? `${phaseName} · ${move}` : phaseName, spec.ink);
    }
    strip.widthInPixels = width + 2 * spec.thickness;
    if (this.places.lists === "right") strip.leftInPixels = this.listsX + this.column - strip.widthInPixels; // ends where the lists end
    if (spec.ambient !== "heading" || !story.yourMove) return top + height;
    // The quiet table says the one thing that matters in large type.
    this.text(this.ui as unknown as Container, story.move, spec.ink, { size: 30, width: this.column, height: 40, left: this.listsX + 12, top: top + height + 4 });
    return top + height + 44;
  }

  private eventRow(row: StackPanel, event: StoryEvent): void {
    this.gap(row, 9, tone(event.race)); this.gap(row, 7);
    const size = this.spec.upper ? 12 : 13;
    this.text(row, event.who, this.lightPanel || !event.race ? this.spec.ink : tone(event.race), { bold: true, size });
    this.gap(row, 5);
    this.text(row, event.what, this.spec.ink, { size });
  }

  private recapAll = false;
  private ruler = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");

  /** How wide a piece of text is drawn; a guess from its letters where there is no canvas to ask. */
  private wide(value: string, size: number, bold = false): number {
    if (!this.ruler) return value.length * size * 0.65;
    this.ruler.font = `${bold ? "bold " : ""}${size}px ${this.spec.font}`;
    return this.ruler.measureText(this.spec.upper ? value.toUpperCase() : value).width;
  }

  private recapPanel(events: StoryEvent[], top: number): number {
    const closed = this.fold("recap", top, 30), shown = closed ? [] : this.recapAll ? events : events.slice(0, 6), more = closed ? 0 : events.length - shown.length;
    // A line too long for the panel puts what happened under who did it, wrapped, so nothing is cut off.
    const size = this.spec.upper ? 12 : 13, room = this.column - 2 * PAD - 21;
    const lines = shown.map(event => this.wide(event.who, size, true) + 5 + this.wide(event.what, size) <= room ? 0 : Math.ceil(this.wide(event.what, size) * 1.15 / room)); // 15% spare: words break lines early
    const body = lines.reduce((sum, count) => sum + 24 + count * 18, 0);
    const height = closed ? 30 : 46 + body + (more ? 22 : 0), titleTop = closed ? 3 : 8;
    const box = this.panel(this.column, height, this.listsX, top);
    box.clipChildren = true;
    if (closed) this.opens(box, "recap");
    this.text(box, this.spec.recapTitle, this.spec.ink, { bold: true, left: PAD, top: titleTop, size: 12 });
    this.text(box, `${events.length} ${events.length === 1 ? "change" : "changes"}`, this.spec.dim, { left: this.column - 86 - PAD, top: titleTop, width: 86, size: 12, align: Control.HORIZONTAL_ALIGNMENT_RIGHT });
    let y = 34;
    shown.forEach((event, index) => {
      const count = lines[index] ?? 0;
      this.eventRow(this.row(box, 24, PAD, y), count ? { ...event, what: "" } : event);
      if (count) {
        const what = this.text(box, event.what, this.spec.ink, { size, width: room, height: count * 18, left: PAD + 16, top: y + 22 });
        what.textWrapping = TextWrapping.WordWrap; what.textVerticalAlignment = TOP;
      }
      y += 24 + count * 18;
    });
    if (more) {
      const rest = this.text(box, `and ${more} more ▾`, this.spec.dim, { left: PAD, top: y, size: 12 });
      this.shown.push("recap-all");
      rest.isHitTestVisible = true; rest.isPointerBlocker = true; rest.hoverCursor = "pointer";
      rest.onPointerClickObservable.add(() => this.toggleFold("recap-all"));
    }
    return top + height;
  }

  /** Returns where the list ends. */
  private conflictList(conflicts: StoryConflict[], top: number): number {
    const spec = this.spec, good = this.lightPanel ? "#0F6B45" : KIND.support.color, bad = this.lightPanel ? "#8A4B00" : KIND.oppose.color;
    if (!conflicts.length) return top - 10;
    if (this.fold("conflicts", top, 30)) {
      // Folded: one line that still says how many there are and how many are aimed at you.
      const row = this.panel(this.column, 30, this.listsX, top), against = conflicts.filter(conflict => conflict.againstYou).length;
      this.text(row, `${conflicts.length} ${conflicts.length === 1 ? "conflict" : "conflicts"}`, spec.ink, { bold: true, left: PAD, top: 3, size: 12 });
      if (against) this.text(row, `${against} against you`, this.lightPanel ? "#9A2A14" : KIND.attack.color, { bold: true, left: this.column - 140 - PAD, top: 3, width: 140, size: 12, align: Control.HORIZONTAL_ALIGNMENT_RIGHT });
      this.opens(row, "conflicts");
      return top + 30;
    }
    let y = top;
    conflicts.forEach((conflict, index) => {
      // Who the conflict is aimed at gets a second line, in the attack colour when that is you.
      // A many-sided conflict has no support against opposition: its sides get a line of their own.
      const aim = conflict.againstYou ? "Target: you" : conflict.target ? `Target: ${conflict.target}` : "", sides = sidesLabel(conflict), height = 30 + (aim ? 16 : 0) + (sides ? 16 : 0);
      const focused = conflict.id === this.focus, row = this.panel(this.column, height, this.listsX, y);
      y += height + 3;
      if (aim) this.text(row, aim, conflict.againstYou ? this.lightPanel ? "#9A2A14" : KIND.attack.color : spec.dim, { left: 110, top: 20, width: this.column - 110 - PAD, size: 12, bold: conflict.againstYou });
      if (focused) { row.thickness = 2; row.color = own(this.lightPanel ? spec.ink : spec.accent); }
      // Pointing at a row, or tapping it, brings that conflict's lines forward.
      row.isHitTestVisible = true; row.isPointerBlocker = true;
      row.onPointerEnterObservable.add(() => this.setFocus(conflict.id));
      row.onPointerClickObservable.add(() => this.setFocus(conflict.id));
      const number = this.dot(String(index + 1), focused, row);
      number.horizontalAlignment = LEFT; number.leftInPixels = 8; number.verticalAlignment = TOP; number.topInPixels = 4;
      this.text(row, conflict.yours ? "You" : conflict.race || conflict.owner, this.lightPanel ? spec.ink : tone(conflict.race), { left: 40, top: 3, width: 68, bold: conflict.againstYou });
      this.text(row, conflict.name, spec.ink, { left: 110, top: 3, width: sides ? this.column - 110 - PAD : this.column - 290, italic: true });
      if (sides) { this.text(row, sides, good, { left: 110, top: aim ? 36 : 20, width: this.column - 110 - PAD, size: 12, bold: true }); return; }
      this.text(row, strengthLabel(conflict.support, conflict.resolutionSupport), good, { left: this.column - 174, top: 3, width: 64, bold: true, align: Control.HORIZONTAL_ALIGNMENT_RIGHT });
      const total = (conflict.support ?? 0) + (conflict.opposition ?? 0), tug = this.panel(44, 6, this.column - 104, 12, row);
      tug.thickness = 0; tug.cornerRadius = 3; tug.background = total ? bad : own(spec.dim);
      if (total) { const part = this.panel(Math.round(44 * (conflict.support ?? 0) / total), 6, 0, 0, tug); part.thickness = 0; part.cornerRadius = 0; part.background = good; }
      this.text(row, strengthLabel(conflict.opposition, conflict.resolutionOpposition), bad, { left: this.column - 54, top: 3, width: 50, bold: true });
    });
    return y - 6;
  }

  private seatTag(seat: CrystalInfluence, story: TableStory): void {
    const spec = this.spec, tag = new Rectangle("theme-seat");
    tag.heightInPixels = 30; tag.adaptWidthToChildren = true;
    tag.background = this.fill; tag.color = own(spec.edge); tag.thickness = spec.thickness; tag.cornerRadius = spec.radius;
    this.add(tag);
    tag.isHitTestVisible = true; tag.isPointerBlocker = true;
    tag.onPointerClickObservable.add(() => this.hooks.power(seat.seatId));
    const row = this.row(tag, 30);
    this.gap(row, 5, tone(story.factions.find(faction => faction.seat === seat.seatId)?.race ?? null), 30); this.gap(row, PAD - 2);
    this.text(row, seat.name, spec.ink, { bold: true, size: 14 }); this.gap(row, 12);
    this.text(row, "◆", this.lightPanel ? "#1C6F8C" : "#5FD6F0", { size: 12 }); this.gap(row, 5);
    this.text(row, String(seat.available), spec.ink, { bold: true, size: 15 }); this.gap(row, 4);
    this.text(row, `of ${seat.rating}`, spec.dim); this.gap(row, 14);
    this.text(row, String(seat.power ?? "—"), spec.ink, { bold: true, size: 15 }); this.gap(row, 4);
    this.text(row, "power", spec.dim); this.gap(row, PAD);
    const anchor = new TransformNode("theme-seat-anchor", this.scene);
    anchor.position.copyFrom(SEAT_ANCHOR[seat.seat]);
    if (seat.seat === "opponent") anchor.position.z *= cardSizeFactor(); // their rows reach further out with larger cards
    this.tags.push({ tag, anchor });
    tag.linkWithMesh(anchor);
  }

  /** What changed since your last turn as a running strip along the bottom, or the top if the player chose so; the broadcast theme first presents each item once. */
  private newsStrip(events: StoryEvent[]): void {
    // The badge at the left end folds the strip down to itself and back.
    const spec = this.spec, closed = this.closed("news"), above = this.newsInset > 0;
    const strip = this.panel(closed ? 62 : this.width - this.left, 28, this.left, above ? this.top : -this.bottom);
    if (!above) strip.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
    strip.thickness = 0; strip.cornerRadius = 0; strip.clipChildren = true;
    this.shown.push("news");
    const run = this.row(strip, 28, 70);
    if (!closed) for (const event of [...events, ...events]) { this.eventRow(run, event); this.gap(run, 46); } // twice, so the strip loops without a gap
    const badge = this.panel(62, 28, 0, 0, strip);
    badge.isHitTestVisible = true; badge.isPointerBlocker = true; badge.hoverCursor = "pointer";
    badge.onPointerClickObservable.add(() => this.toggleFold("news"));
    badge.thickness = 0; badge.cornerRadius = 0; badge.background = spec.recap === "reel" ? "#C8281E" : own(spec.accent);
    this.text(badge, `${spec.recapTitle} ${closed ? "▸" : "▾"}`, spec.recap === "reel" ? "#FFFFFF" : spec.onAccent, { bold: true, size: 12, height: 28 });
    run.leftInPixels = 62 - this.tickerOffset; // carries on from where it was
    this.ticker = { strip, run };
    if (spec.recap !== "reel" || closed || this.compact) return; // a phone has no room for the presenter's box
    // Under a strip along the top the box is centred, over the far edge of the table and not over a side panel; it covers the seat tag there while it shows.
    const boxWidth = Math.min(560, this.width - this.left - 32);
    const box = this.panel(boxWidth, 64, above ? this.left + (this.width - this.left - boxWidth) / 2 : this.left + 16, above ? this.top + 28 : -38 - this.bottom);
    if (above) box.zIndex = 2.5; else box.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
    box.background = "#F4F6FB"; box.thickness = 0; box.isVisible = false;
    const bar = this.panel(8, 64, 0, 0, box); bar.thickness = 0; bar.background = "#C8281E";
    const who = this.text(box, "", "#C8281E", { bold: true, size: 12, left: 22, top: 7, width: 500 });
    const what = this.text(box, "", "#0B1A3A", { bold: true, size: 17, left: 22, top: 30, width: Math.min(520, this.width - this.left - 70) });
    this.reel = { box, who, what, events };
  }

  // ---- Labels that sit on cards ----
  private dot(label: string, focused: boolean, parent?: Container): Ellipse {
    const dot = new Ellipse("theme-number");
    dot.widthInPixels = dot.heightInPixels = 22; dot.thickness = 1.5;
    dot.color = own(this.lightPanel ? this.spec.ink : this.spec.accent);
    this.add(dot, parent);
    this.text(dot, label, "#FFFFFF", { bold: true, size: 12, width: 22, height: 22, align: Control.HORIZONTAL_ALIGNMENT_CENTER });
    this.paintDot(dot, focused);
    return dot;
  }

  private paintDot(dot: Ellipse, focused: boolean): void {
    dot.background = focused ? own(this.lightPanel ? this.spec.onAccent : this.spec.accent) : "#0B1016E6";
    (dot.children[0] as TextBlock).color = own(focused ? (this.lightPanel ? this.spec.accent : this.spec.onAccent) : "#FFFFFF");
  }

  private pill(label: string, color: string, back: string, edge: string): Rectangle {
    const pill = new Rectangle("theme-pill");
    pill.heightInPixels = 24; pill.adaptWidthToChildren = true; pill.cornerRadius = Math.min(11, this.spec.radius + 3);
    pill.background = back; pill.color = own(edge); pill.thickness = 1.5;
    this.add(pill);
    const text = this.text(pill, label, color, { bold: true, size: 12, height: 24 });
    text.paddingLeftInPixels = text.paddingRightInPixels = 10;
    return pill;
  }

  private pinTo(control: Control, ref: string, offset: Vector3, dy = 0): void {
    const anchor = new TransformNode("theme-pin", this.scene), node = this.hooks.node(ref);
    if (node) anchor.position.copyFrom(node.getAbsolutePosition()).addInPlace(offset);
    this.pins.push({ anchor, ref, offset }); this.place(control, anchor, 0, dy, ref);
  }

  /** Keeps a label where its anchor shows on screen. Not Babylon's own mesh link: on a phone that would project it through the interface's camera. */
  private place(control: Control, anchor: TransformNode, dx = 0, dy = 0, ref?: string): void {
    control.horizontalAlignment = LEFT; control.verticalAlignment = TOP;
    this.anchors.push(anchor); this.labels.push({ control, anchor, dx, dy, ref });
  }

  // ---- Lines between cards ----
  private bundle(conflict: StoryConflict, kind: Kind): void {
    // A card that has attacked points at the card it attacked; one still only committed to attack points at the conflict.
    const attacked = new Set(kind === "attack" ? conflict.attacks.flatMap(attack => attack.from) : []);
    if (kind === "attack") for (const attack of conflict.attacks)
      this.line(conflict, kind, attack.from, attack.to, attack.damage ? `−${attack.damage} damage` : KIND.attack.word);
    const parts = (kind === "support" ? conflict.supportParts : kind === "oppose" ? conflict.opposeParts : conflict.attackParts).filter(part => part.ref !== conflict.ref && !attacked.has(part.ref));
    if (!conflict.ref) return;
    // One faction's cards acting on a conflict share a trunk, and the label beside it is their total. Factions never share one.
    for (const seat of new Set(parts.map(part => part.seat))) {
      const cards = parts.filter(part => part.seat === seat);
      const total = cards.every(part => part.amount !== null) ? cards.reduce((sum, part) => sum + (part.amount ?? 0), 0) : null;
      this.line(conflict, kind, cards.map(part => part.ref), conflict.ref, total === null ? KIND[kind].word : `${KIND[kind].sign}${total} ${KIND[kind].word}`);
    }
  }

  private line(conflict: StoryConflict, kind: Kind, refs: string[], to: string, label: string): void {
    const chip = this.pill(label, "#FFFFFF", "#0B1016E6", KIND[kind].color);
    // An attack often comes from the same row as support, so its label sits one row up.
    chip.isVisible = false;
    const anchor = new TransformNode("theme-chip-anchor", this.scene);
    this.place(chip, anchor, this.compact ? 86 : 64, kind === "attack" ? -26 : 0); // further out on a phone, clear of the lifted mark
    this.bundles.push({ conflict: conflict.id, kind, refs, to, chip, anchor, meshes: [], key: "" });
  }

  private draw(bundle: Bundle): void {
    const end = this.hooks.node(bundle.to), starts = bundle.refs.flatMap(ref => this.hooks.node(ref) ?? []), focused = bundle.conflict === this.focus;
    // Just above each card, so a line clears a pile at either end.
    const flat = (node: TransformNode) => { const at = node.getAbsolutePosition(); return new Vector3(at.x, at.y + LIFT, at.z); };
    const key = end && starts.length ? [focused, end, ...starts].map(item => typeof item === "boolean" ? item : `${item.getAbsolutePosition().x.toFixed(2)}:${item.getAbsolutePosition().z.toFixed(2)}`).join() : "";
    if (key === bundle.key) return;
    bundle.key = key;
    for (const mesh of bundle.meshes) mesh.dispose();
    bundle.meshes = []; bundle.chip.isVisible = false;
    if (!end || !starts.length) return;
    const target = flat(end), points = starts.map(flat), centre = points.reduce((sum, point) => sum.addInPlace(point), Vector3.Zero()).scaleInPlace(1 / points.length);
    const dir = target.subtract(centre); dir.y = 0;
    if (dir.lengthSquared() < 0.01) return;
    dir.normalize();
    const tip = target.subtract(dir.scale(0.78)), width = focused ? 0.075 : 0.028, material = this.lineMaterial(bundle.kind), solid = this.flatMaterial(KIND[bundle.kind].color);
    const curve = (from: Vector3, control: Vector3, to: Vector3) => Array.from({ length: 15 }, (_, step) => {
      const t = step / 14, u = 1 - t;
      return from.scale(u * u).addInPlace(control.scale(2 * u * t)).addInPlace(to.scale(t * t));
    });
    // Your own cards are drawn in the table's foreground pass; the lines join it so they show over both sides' cards and under your hand.
    const put = (mesh: Mesh, material: StandardMaterial) => { mesh.material = material; mesh.isPickable = false; mesh.renderingGroupId = 1; mesh.visibility = focused ? 1 : 0.4; bundle.meshes.push(mesh); };
    let chipAt: Vector3;
    if (points.length === 1) {
      const side = new Vector3(-dir.z, 0, dir.x).scaleInPlace(Vector3.Distance(points[0]!, tip) * 0.22), path = curve(points[0]!, points[0]!.add(tip).scaleInPlace(0.5).addInPlace(side), tip);
      put(this.ribbon(path, width * 1.3), material); chipAt = path[7]!;
    } else {
      const join = Vector3.Lerp(centre, tip, 0.5);
      for (const point of points) put(this.ribbon(curve(point, join.subtract(dir.scale(Vector3.Distance(point, join) * 0.55)), join), width), material);
      put(this.ribbon([join, tip], width * 1.8), material); chipAt = Vector3.Lerp(join, tip, 0.5);
    }
    // Direction: a ring where a line leaves a card and an arrowhead where it lands.
    const head = MeshBuilder.CreateDisc("theme-arrow", { radius: focused ? 0.2 : 0.1, tessellation: 3 }, this.scene);
    head.position.copyFrom(tip); head.rotation.set(Math.PI / 2, Math.atan2(-dir.z, dir.x), 0);
    put(head, solid);
    if (focused) for (const point of points) {
      const ring = MeshBuilder.CreateTorus("theme-ring", { diameter: 0.22, thickness: 0.045, tessellation: 18 }, this.scene);
      ring.position.copyFrom(point); put(ring, solid);
    }
    bundle.anchor.position.copyFrom(chipAt); bundle.chip.isVisible = focused;
  }

  private ribbon(points: Vector3[], width: number): Mesh {
    const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
    let run = 0;
    points.forEach((point, index) => {
      const before = points[Math.max(0, index - 1)]!, after = points[Math.min(points.length - 1, index + 1)]!;
      const dx = after.x - before.x, dz = after.z - before.z, length = Math.hypot(dx, dz) || 1, nx = -dz / length * width / 2, nz = dx / length * width / 2;
      if (index) run += Vector3.Distance(point, points[index - 1]!);
      positions.push(point.x + nx, point.y, point.z + nz, point.x - nx, point.y, point.z - nz);
      normals.push(0, 1, 0, 0, 1, 0); uvs.push(run / PATTERN, 0, run / PATTERN, 1);
      if (index) { const at = index * 2; indices.push(at - 2, at - 1, at, at - 1, at + 1, at); }
    });
    const mesh = new Mesh("theme-line", this.scene), data = new VertexData();
    data.positions = positions; data.normals = normals; data.uvs = uvs; data.indices = indices;
    data.applyToMesh(mesh);
    return mesh;
  }

  // ---- Materials ----
  private painted(name: string, width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void): DynamicTexture {
    const texture = new DynamicTexture(name, { width, height }, this.scene, false);
    paint(texture.getContext() as CanvasRenderingContext2D);
    texture.update(); texture.hasAlpha = true;
    return texture;
  }

  private flatMaterial(color: string, name = `theme-flat-${color}`): StandardMaterial {
    let material = this.materials.get(name);
    if (!material) {
      material = new StandardMaterial(name, this.scene);
      material.emissiveColor = Color3.FromHexString(color.slice(0, 7)); material.diffuseColor = Color3.Black(); material.specularColor = Color3.Black();
      material.disableLighting = true; material.backFaceCulling = false;
      this.materials.set(name, material);
    }
    return material;
  }

  /** Attack is dashed, opposition is dash-dot, support is solid with a brighter bead running along it. */
  private lineMaterial(kind: Kind): StandardMaterial {
    const name = `theme-line-${kind}`;
    if (this.materials.has(name)) return this.flatMaterial(KIND[kind].color, name);
    const material = this.flatMaterial(KIND[kind].color, name), pattern = this.painted(name, 128, 8, (ctx) => {
      ctx.fillStyle = kind === "support" ? "rgba(255,255,255,.72)" : "rgba(255,255,255,1)";
      if (kind === "support") { ctx.fillRect(0, 0, 128, 8); ctx.fillStyle = "#fff"; ctx.fillRect(52, 0, 24, 8); }
      else if (kind === "attack") ctx.fillRect(0, 0, 78, 8);
      else { ctx.fillRect(0, 0, 62, 8); ctx.fillRect(84, 0, 18, 8); }
    });
    pattern.wrapU = Texture.WRAP_ADDRESSMODE;
    material.opacityTexture = pattern; material.disableDepthWrite = true;
    this.patterns.push(pattern);
    return material;
  }

  private glow(name: string, color: string, width: number, depth: number): Mesh {
    const mesh = MeshBuilder.CreatePlane(name, { width, height: depth }, this.scene), material = new StandardMaterial(name, this.scene);
    material.emissiveColor = Color3.FromHexString(color.slice(0, 7).toLowerCase() === "#0d0d0f" ? "#F0C869" : color.slice(0, 7)); material.diffuseColor = Color3.Black(); material.specularColor = Color3.Black();
    material.opacityTexture = this.glowTexture; material.alphaMode = 1; material.disableLighting = true; material.backFaceCulling = false; material.disableDepthWrite = true;
    mesh.material = material; mesh.isPickable = false; mesh.rotation.x = Math.PI / 2; mesh.position.y = 0.004;
    return mesh;
  }

  /** The holo table's range rings with a slow sweep turning over them. */
  private buildSweep(): void {
    const mesh = MeshBuilder.CreatePlane("theme-sweep", { size: 15 }, this.scene), material = new StandardMaterial("theme-sweep", this.scene);
    material.emissiveColor = Color3.FromHexString(this.spec.accent); material.diffuseColor = Color3.Black(); material.specularColor = Color3.Black();
    material.opacityTexture = this.painted("theme-sweep", 512, 512, (ctx) => {
      ctx.strokeStyle = "rgba(255,255,255,.5)"; ctx.lineWidth = 2;
      for (const radius of [84, 168, 250]) { ctx.beginPath(); ctx.arc(256, 256, radius, 0, Math.PI * 2); ctx.stroke(); }
      const wedge = ctx.createConicGradient(0, 256, 256);
      wedge.addColorStop(0, "rgba(255,255,255,.34)"); wedge.addColorStop(0.12, "rgba(255,255,255,0)"); wedge.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = wedge; ctx.beginPath(); ctx.arc(256, 256, 250, 0, Math.PI * 2); ctx.fill();
    });
    material.alphaMode = 1; material.disableLighting = true; material.backFaceCulling = false; material.disableDepthWrite = true;
    mesh.material = material; mesh.isPickable = false; mesh.rotation.x = Math.PI / 2; mesh.position.y = 0.002; mesh.visibility = 0.45;
    this.sweep = mesh;
  }
}
