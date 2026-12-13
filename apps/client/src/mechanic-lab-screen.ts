import { Application, Container, Graphics, Text } from "pixi.js";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { MechanicSummary } from "@b5/card-catalog/mechanic";
import { enlargedCardSize } from "./card-inspector";
import { composeCard } from "./card-view";
import { hitTest, type HitBox } from "./layout";
import { cachedMenuBackdrop, menuButtonBox, menuPanel, type MenuTone } from "./menu-style";

export type LabPlacementRequest = {
  key: string;
  definitionId: string;
  seatId: string;
  zone: "play" | "hand" | "discard";
  hostKey?: string;
};

export type LabStartRequest = {
  displayName: string;
  races: [string, string];
  extraInfluence: number;
  subjectId: string;
  placements: LabPlacementRequest[];
};

type BenchRow = {
  key: string;
  faceId: string;
  name: string;
  primaryType: string;
  canEnterPlay: boolean;
  seatId: "seat-1" | "seat-2";
  zone: "play" | "hand" | "discard";
  hostKey: string;
};

const SEAT_LABEL: Record<BenchRow["seatId"], string> = {
  "seat-1": "Human",
  "seat-2": "Narn",
};

/**
 * Canvas setup for the mechanic lab: search a printing, read its compiled mechanic, and bench cards for a sandbox table.
 */
export class MechanicLabScreen {
  readonly root = new Container();
  private readonly backdrop = cachedMenuBackdrop();
  private hits: HitBox[] = [];
  private query = "";
  private selected: OwnerCardFace | null = null;
  private summary: MechanicSummary | null = null;
  private summaryFor = "";
  private summaryToken = 0;
  private bench: BenchRow[] = [];
  private influence = 30;
  private serial = 1;
  private face: Container | null = null;
  private faceFor: string | null = null;
  private faceWidth = 0;
  private faceToken = 0;
  private localStatus = "";
  private status = "";
  private searchFocused = false;
  private readonly search: HTMLInputElement;

  constructor(
    private readonly app: Application,
    private readonly a11y: HTMLElement,
    private readonly catalog: readonly OwnerCardFace[],
    private readonly handlers: {
      onLeave: () => void;
      onStart: (request: LabStartRequest) => void;
      onRender: () => void;
    },
  ) {
    this.search = document.createElement("input");
    this.search.type = "text";
    this.search.setAttribute("aria-label", "Search cards for the mechanic lab");
    this.search.placeholder = "Name, id, or rules text";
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
    this.search.addEventListener("input", () => {
      this.query = this.search.value;
      this.draw();
    });
    this.search.addEventListener("focus", () => {
      this.searchFocused = true;
      this.draw();
    });
    this.search.addEventListener("blur", () => {
      this.searchFocused = false;
      this.draw();
    });
  }

  activate(): void {
    if (!this.search.isConnected) document.body.appendChild(this.search);
  }

  deactivate(): void {
    this.search.blur();
    this.search.remove();
    this.face?.destroy({ children: true });
    this.face = null;
    this.faceFor = null;
    this.faceWidth = 0;
    this.root.removeChildren();
  }

  async show(width: number, height: number, status = ""): Promise<void> {
    this.status = status;
    this.draw(width, height);
  }

  touchTarget(x: number, y: number): string | null { return hitTest(this.hits, x, y)?.id ?? null; }

  handlePointer(x: number, y: number): void {
    const hit = hitTest(this.hits, x, y);
    if (!hit) return;
    if (hit.id === "menu:back") this.handlers.onLeave();
    else if (hit.id === "menu:add") this.addSelected();
    else if (hit.id === "menu:start") this.requestStart();
    else if (hit.id === "influence:less") this.setInfluence(this.influence - 5);
    else if (hit.id === "influence:more") this.setInfluence(this.influence + 5);
    else if (hit.id.startsWith("result:")) this.select(hit.id.slice("result:".length));
    else if (hit.id.startsWith("bench:seat:")) this.cycleSeat(hit.id.slice("bench:seat:".length));
    else if (hit.id.startsWith("bench:zone:")) this.cycleZone(hit.id.slice("bench:zone:".length));
    else if (hit.id.startsWith("bench:host:")) this.cycleHost(hit.id.slice("bench:host:".length));
    else if (hit.id.startsWith("bench:remove:")) this.removeRow(hit.id.slice("bench:remove:".length));
  }

  handleKey(event: KeyboardEvent): void {
    if (event.key === "Escape" && document.activeElement !== this.search) {
      event.preventDefault();
      this.handlers.onLeave();
    }
  }

  private requestStart(): void {
    const request = this.buildRequest();
    if (typeof request === "string") {
      this.localStatus = request;
      this.draw();
      return;
    }
    this.localStatus = "";
    this.handlers.onStart(request);
  }

  buildRequest(): LabStartRequest | string {
    for (const row of this.bench) {
      if (row.primaryType === "enhancement" && row.zone === "play" && !row.hostKey) {
        return "Choose a host for each enhancement in play.";
      }
    }
    return {
      displayName: "Mechanic lab",
      races: ["Human", "Narn"],
      extraInfluence: this.influence,
      subjectId: (this.selected && this.bench.some((row) => row.faceId === this.selected?.id) ? this.selected.id : this.bench[0]?.faceId) ?? "",
      placements: this.bench.map((row) => {
        const placement: LabPlacementRequest = {
          key: row.key,
          definitionId: row.faceId,
          seatId: row.seatId,
          zone: row.zone,
        };
        if (row.primaryType === "enhancement" && row.zone === "play" && row.hostKey) placement.hostKey = row.hostKey;
        return placement;
      }),
    };
  }

  private setInfluence(value: number): void {
    this.influence = Math.max(0, Math.min(60, value));
    this.draw();
  }

  private select(id: string): void {
    const card = this.catalog.find((entry) => entry.id === id);
    if (!card) return;
    this.selected = card;
    this.summary = null;
    this.summaryFor = "";
    void this.loadSummary(card);
    this.draw();
  }

  private async loadSummary(card: OwnerCardFace): Promise<void> {
    const token = ++this.summaryToken;
    const response = await fetch(`/lab/mechanic?id=${encodeURIComponent(card.id)}`);
    const summary = (await response.json()) as MechanicSummary;
    if (token !== this.summaryToken || this.selected?.id !== card.id) return;
    this.summary = summary;
    this.summaryFor = card.id;
    this.draw();
  }

  private async ensureFace(card: OwnerCardFace, cardW: number): Promise<void> {
    if (this.faceFor === card.id && this.faceWidth === cardW && this.face) return;
    const token = ++this.faceToken;
    const face = await composeCard(card, cardW, () => this.handlers.onRender());
    if (token !== this.faceToken) {
      face.destroy({ children: true });
      return;
    }
    this.face?.destroy({ children: true });
    this.face = face;
    this.faceFor = card.id;
    this.faceWidth = cardW;
    this.draw();
  }

  private addSelected(): void {
    const summary = this.summary;
    const card = this.selected;
    if (!summary || !card || summary.requestedId !== card.id || !summary.placeable) return;
    const seatId: BenchRow["seatId"] = "seat-1";
    const zone = summary.canEnterPlay ? "play" : "hand";
    this.bench.push({
      key: `bench-${this.serial++}`,
      faceId: card.id,
      name: summary.name || card.name,
      primaryType: summary.primaryType || card.primaryType.toLowerCase(),
      canEnterPlay: summary.canEnterPlay,
      seatId,
      zone,
      hostKey: `ambassador:${seatId}`,
    });
    this.draw();
  }

  private cycleSeat(key: string): void {
    const row = this.bench.find((entry) => entry.key === key);
    if (!row) return;
    row.seatId = row.seatId === "seat-1" ? "seat-2" : "seat-1";
    if (row.hostKey.startsWith("ambassador:")) row.hostKey = `ambassador:${row.seatId}`;
    this.draw();
  }

  private cycleZone(key: string): void {
    const row = this.bench.find((entry) => entry.key === key);
    if (!row) return;
    const order: BenchRow["zone"][] = row.canEnterPlay ? ["play", "hand", "discard"] : ["hand", "discard"];
    const index = order.indexOf(row.zone);
    row.zone = order[(index + 1) % order.length] ?? order[0];
    this.draw();
  }

  private cycleHost(key: string): void {
    const row = this.bench.find((entry) => entry.key === key);
    if (!row) return;
    const options = this.hostOptions(row);
    const index = options.findIndex((option) => option.key === row.hostKey);
    row.hostKey = options[(index + 1) % options.length]?.key ?? options[0].key;
    this.draw();
  }

  private removeRow(key: string): void {
    this.bench = this.bench.filter((entry) => entry.key !== key);
    this.draw();
  }

  private hostOptions(row: BenchRow): Array<{ key: string; label: string }> {
    const options = [{ key: `ambassador:${row.seatId}`, label: "Starting ambassador" }];
    for (const other of this.bench) {
      if (other.key === row.key || other.seatId !== row.seatId || other.zone !== "play") continue;
      if (other.primaryType === "enhancement") continue;
      options.push({ key: other.key, label: other.name });
    }
    return options;
  }

  private results(): OwnerCardFace[] {
    const query = this.query.trim().toLowerCase();
    if (query.length < 2) return [];
    const found: OwnerCardFace[] = [];
    for (const card of this.catalog) {
      if (
        card.name.toLowerCase().includes(query) ||
        card.id.toLowerCase().includes(query) ||
        card.rulesText.toLowerCase().includes(query)
      ) {
        found.push(card);
        if (found.length >= 16) break;
      }
    }
    return found;
  }

  private draw(width = this.app.screen.width, height = this.app.screen.height): void {
    this.root.removeChildren();
    this.root.addChild(this.backdrop(width, height));
    this.hits = [];
    const phone = width < 980;
    const margin = 16;
    const faceSize = this.selected ? enlargedCardSize(width, height) : null;
    if (this.selected && faceSize) void this.ensureFace(this.selected, faceSize.cardW);
    const cardW = faceSize?.cardW ?? 0;
    const cardH = faceSize?.cardH ?? 0;
    let leftW = phone ? width - margin * 2 : 260;
    let rightW = phone ? width - margin * 2 : 340;
    if (!phone && cardW > 0) {
      const gaps = 24;
      let spare = width - margin * 2 - leftW - rightW - gaps - (cardW + 24);
      if (spare < 160) {
        const takeRight = Math.min(Math.max(0, 160 - spare), rightW - 280);
        rightW -= takeRight;
        spare += takeRight;
      }
      if (spare < 0) {
        leftW -= Math.min(-spare, leftW - 200);
      }
    }
    const leftX = margin;
    const rightX = phone ? margin : width - rightW - margin;
    const midX = phone ? margin : leftX + leftW + 12;
    const midW = phone ? width - margin * 2 : Math.max(cardW + 24, rightX - midX - 12);
    const resultsY = 108;
    const results = this.results();

    const title = new Text({
      text: "Mechanic lab",
      style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: phone ? 22 : 28, fontWeight: "700" },
    });
    title.x = 150;
    title.y = 16;
    this.root.addChild(title);

    this.button("menu:back", margin, 14, 120, 36, "Back");
    this.paintSearch(leftX, leftW);

    const hint = new Text({
      text: this.query.trim().length < 2 ? "Type at least two letters to search the catalog." : `${results.length} shown`,
      style: { fill: "#8a9688", fontFamily: "Georgia, serif", fontSize: 13 },
    });
    hint.x = leftX;
    hint.y = 96;
    this.root.addChild(hint);

    const listTop = 122;
    const listH = phone ? 180 : height - listTop - 24;
    results.forEach((card, index) => {
      const y = listTop + index * 34;
      if (y + 32 > listTop + listH) return;
      const selected = this.selected?.id === card.id;
      this.button(`result:${card.id}`, leftX, y, leftW, 30, card.name, selected ? "selected" : "quiet");
    });

    const summaryTop = phone ? listTop + Math.min(listH, results.length * 34) + 12 : resultsY;
    const summaryH = phone ? Math.max(cardH + 80, 220) : height - resultsY - 24;
    this.drawSummary(midX, summaryTop, midW, summaryH, cardW, cardH);
    const benchTop = phone ? summaryTop + summaryH + 12 : resultsY;
    this.drawBench(rightX, benchTop, rightW, phone ? 260 : height - resultsY - 24, this.localStatus || this.status);
    this.syncA11y(results);
    this.handlers.onRender();
  }

  private drawSummary(x: number, y: number, width: number, height: number, cardW: number, cardH: number): void {
    this.root.addChild(menuPanel(x, y, width, height));
    const summary = this.summaryFor === this.selected?.id ? this.summary : null;
    const lines: string[] = [];
    if (!this.selected) lines.push("Select a card to read its compiled mechanic.");
    else if (!summary) lines.push(`Reading ${this.selected.name}…`);
    else {
      lines.push(summary.name || this.selected.name);
      lines.push(`${summary.primaryType} · ${summary.coverage}`);
      lines.push(summary.behaviorId ? `Behavior ${summary.behaviorId}` : "No behavior id");
      lines.push(summary.placeable ? "Placeable in the lab." : "Inspect only. Cannot be placed.");
      lines.push(summary.coverageNote);
      const priority = summary.fields.filter((field) => /cost|target| ops$/i.test(field.label));
      const rest = summary.fields.filter((field) => !priority.includes(field));
      for (const field of [...priority, ...rest].slice(0, 14)) lines.push(`${field.label}: ${field.value}`);
      if (summary.effectiveText && summary.effectiveText !== summary.printedText) {
        lines.push("");
        lines.push(`Effective: ${clip(summary.effectiveText, 360)}`);
      }
    }
    const showFace = Boolean(this.face && this.selected && this.faceFor === this.selected.id && this.faceWidth === cardW && cardW > 0);
    const faceX = x + 12;
    const faceY = y + 12;
    const beside = showFace && width - (cardW + 36) >= 160;
    const textX = beside ? faceX + cardW + 12 : x + 12;
    const textY = beside || !showFace ? y + 12 : faceY + cardH + 12;
    const textW = Math.max(120, beside ? x + width - textX - 12 : width - 24);
    const textOffset = summary?.placeable ? 44 : 0;
    const body = new Text({
      text: lines.join("\n"),
      style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: textW },
    });
    body.x = textX;
    body.y = textY + textOffset;
    this.root.addChild(body);
    if (showFace && this.face) {
      this.face.x = faceX;
      this.face.y = faceY;
      this.root.addChild(this.face);
    }
    if (summary?.placeable) this.button("menu:add", textX, textY, 160, 36, "Add to bench");
  }

  private drawBench(x: number, y: number, width: number, height: number, status: string): void {
    this.root.addChild(menuPanel(x, y, width, height));
    const header = new Text({
      text: "Bench",
      style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: 18, fontWeight: "700" },
    });
    header.x = x + 12;
    header.y = y + 10;
    this.root.addChild(header);
    const auto = new Text({
      text: "Each seat starts with its ambassador in the Inner Circle and a small draw deck so the turn can continue.\nExtra influence is temporary: it pays costs and does not raise power.",
      style: { fill: "#c8d2c4", fontFamily: "Georgia, serif", fontSize: 13, wordWrap: true, wordWrapWidth: width - 24 },
    });
    auto.x = x + 12;
    auto.y = y + 36;
    this.root.addChild(auto);
    this.button("influence:less", x + 12, y + 92, 36, 32, "–");
    const influence = new Text({
      text: `Extra influence ${this.influence}`,
      style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 15 },
    });
    influence.x = x + 56;
    influence.y = y + 98;
    this.root.addChild(influence);
    this.button("influence:more", x + width - 48, y + 92, 36, 32, "+");

    let rowY = y + 136;
    for (const row of this.bench) {
      if (rowY > y + height - 92) break;
      const label = new Text({
        text: row.name,
        style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: width - 24 },
      });
      label.x = x + 12;
      label.y = rowY;
      this.root.addChild(label);
      rowY += 22;
      this.button(`bench:seat:${row.key}`, x + 12, rowY, 88, 28, SEAT_LABEL[row.seatId]);
      this.button(`bench:zone:${row.key}`, x + 108, rowY, 78, 28, zoneLabel(row.zone));
      if (row.primaryType === "enhancement" && row.zone === "play") {
        const host = this.hostOptions(row).find((option) => option.key === row.hostKey)?.label ?? "Host";
        this.button(`bench:host:${row.key}`, x + 194, rowY, Math.max(70, width - 280), 28, clip(host, 18));
      }
      this.button(`bench:remove:${row.key}`, x + width - 72, rowY, 60, 28, "Remove");
      rowY += 36;
    }
    if (status) {
      const note = new Text({
        text: status,
        style: { fill: "#e0b4a0", fontFamily: "Georgia, serif", fontSize: 13, wordWrap: true, wordWrapWidth: width - 24 },
      });
      note.x = x + 12;
      note.y = y + height - 84;
      this.root.addChild(note);
    }
    this.button("menu:start", x + 12, y + height - 48, width - 24, 36, "Start lab");
  }

  private paintSearch(x: number, width: number): void {
    const box = new Graphics();
    box.roundRect(x, 56, width, 36, 4).fill(this.searchFocused ? 0x24352c : 0x1b2a22).stroke({
      width: this.searchFocused ? 2 : 1,
      color: this.searchFocused ? 0xf4e7c5 : 0x3d5c49,
    });
    this.root.addChild(box);
    const canvas = this.app.canvas;
    const bounds = canvas.getBoundingClientRect();
    const scaleX = bounds.width / Math.max(1, this.app.screen.width);
    const scaleY = bounds.height / Math.max(1, this.app.screen.height);
    if (document.activeElement !== this.search && this.search.value !== this.query) this.search.value = this.query;
    this.search.style.left = `${bounds.left + x * scaleX}px`;
    this.search.style.top = `${bounds.top + 56 * scaleY}px`;
    this.search.style.width = `${width * scaleX}px`;
    this.search.style.height = `${36 * scaleY}px`;
    this.search.style.fontSize = `${14 * Math.min(scaleX, scaleY)}px`;
  }

  private button(id: string, x: number, y: number, w: number, h: number, label: string, tone: MenuTone = id === "menu:start" || id === "menu:add" ? "primary" : id === "menu:back" ? "quiet" : "normal"): void {
    const hit: HitBox = { id, x, y, w, h, label, kind: "menu" };
    this.hits.push(hit);
    this.root.addChild(menuButtonBox(new Graphics(), hit, tone));
    const text = new Text({
      text: label,
      style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 14 },
    });
    text.x = x + 8;
    text.y = y + Math.max(4, (h - 18) / 2);
    this.root.addChild(text);
  }

  private syncA11y(results: readonly OwnerCardFace[]): void {
    this.a11y.replaceChildren();
    const back = document.createElement("button");
    back.textContent = "Back to home";
    back.addEventListener("click", () => this.handlers.onLeave());
    const add = document.createElement("button");
    add.textContent = "Add selected card to bench";
    add.addEventListener("click", () => this.addSelected());
    const start = document.createElement("button");
    start.textContent = "Start mechanic lab";
    start.addEventListener("click", () => this.requestStart());
    this.a11y.append(back, add, start);
    for (const card of results) {
      const button = document.createElement("button");
      button.textContent = `Select ${card.name}`;
      button.addEventListener("click", () => this.select(card.id));
      this.a11y.append(button);
    }
    for (const row of this.bench) {
      const seat = document.createElement("button");
      seat.textContent = `Seat for ${row.name}`;
      seat.addEventListener("click", () => this.cycleSeat(row.key));
      const zone = document.createElement("button");
      zone.textContent = `Zone for ${row.name}`;
      zone.addEventListener("click", () => this.cycleZone(row.key));
      const remove = document.createElement("button");
      remove.textContent = `Remove ${row.name}`;
      remove.addEventListener("click", () => this.removeRow(row.key));
      this.a11y.append(seat, zone, remove);
    }
  }
}

function zoneLabel(zone: BenchRow["zone"]): string {
  if (zone === "play") return "In play";
  if (zone === "hand") return "Hand";
  return "Discard";
}

function clip(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1)}…`;
}
