import { Container, Graphics, Text } from "pixi.js";
import { CARD_FRAME_WIDTH, CARD_FRAME_HEIGHT, type OwnerCardFace } from "@b5/card-catalog/face";
import { resolveContextualDeck, contextualDeckNotes } from "@b5/protocol";
import type { ComputerPlayerSummary, PracticeDeckSummary } from "@b5/protocol";
import { hitTest, type HitBox } from "./layout";
import { menuBackdrop, menuButtonBox, menuPanel } from "./menu-style";
import { composeCard } from "./card-view";
import { FACE_TEXTURE_WIDTH } from "./table-preview/card-textures";
import { getCardTextOutline } from "./card-text-outline";
import { getCardTextTexture } from "./card-text-texture";

interface CardTarget {
  face: OwnerCardFace;
  actionId?: string;
  x: number; y: number; w: number; h: number; rotation: number;
  clip: { x: number; y: number; w: number; h: number };
}

export function practiceCardContains(card: Omit<CardTarget, "face">, x: number, y: number): boolean {
  const clip = card.clip;
  if (x < clip.x || x > clip.x + clip.w || y < clip.y || y > clip.y + clip.h) return false;
  const dx = x - card.x, dy = y - card.y;
  const localX = dx * Math.cos(card.rotation) + dy * Math.sin(card.rotation) + card.w / 2;
  const localY = -dx * Math.sin(card.rotation) + dy * Math.cos(card.rotation) + card.h;
  return localX >= 0 && localX <= card.w && localY >= 0 && localY <= card.h;
}

async function deckCard(face: OwnerCardFace, width: number): Promise<Container> {
  const card = await composeCard(face, FACE_TEXTURE_WIDTH, undefined, {
    awaitArtwork: true, textOutline: getCardTextOutline(), textTexture: getCardTextTexture(),
  });
  card.scale.set(width / FACE_TEXTURE_WIDTH);
  return card;
}

export function practiceSetupLayout(width: number, height: number, playerSelector = false) {
  const short = width < 1000 && width > height && height < 500;
  const gap = 16, margin = 20, stacked = width < 800 && !short;
  const top = playerSelector ? short ? 118 : 142 : 82;
  const availableHeight = Math.max(short ? 1 : 200, height - top - (short ? 68 : 94));
  const panelWidth = stacked ? width - margin * 2 : (width - margin * 2 - gap) / 2;
  const panelHeight = stacked ? (availableHeight - gap) / 2 : availableHeight;
  return { panels: [
    { x: margin, y: top, w: panelWidth, h: panelHeight },
    { x: stacked ? margin : margin + panelWidth + gap, y: stacked ? top + panelHeight + gap : top, w: panelWidth, h: panelHeight },
  ], footerY: top + availableHeight + 12 };
}

export function practiceDeckLayout(width: number, height: number, contentTop = 82, cardCount = 60) {
  const gap = 10, availableWidth = Math.max(1, width - 40);
  const availableHeight = Math.max(1, height - contentTop - 94);
  const ratio = CARD_FRAME_HEIGHT / CARD_FRAME_WIDTH;
  // Fit the entire contact sheet when thumbnails remain recognizable. On small
  // screens, page at a larger size so touch targets and artwork remain useful.
  let cardW = 0, columns = 1, rows = 1;
  for (let candidateRows = 1; candidateRows <= Math.max(1, cardCount); candidateRows++) {
    const candidateColumns = Math.ceil(Math.max(1, cardCount) / candidateRows);
    const candidateWidth = Math.min(160,
      (availableWidth - (candidateColumns - 1) * gap) / candidateColumns,
      (availableHeight - (candidateRows - 1) * gap) / candidateRows / ratio);
    if (candidateWidth > cardW) { cardW = candidateWidth; columns = candidateColumns; rows = candidateRows; }
  }
  if (cardW < (width < 600 ? 96 : 72)) {
    columns = Math.max(1, Math.floor((availableWidth + gap) / (96 + gap)));
    cardW = Math.min(160, (availableWidth - (columns - 1) * gap) / columns, availableHeight / ratio);
    rows = Math.max(1, Math.floor((availableHeight + gap) / (cardW * ratio + gap)));
  }
  return { rows, columns, cardW, cardH: cardW * ratio, gap, pageSize: rows * columns, footerY: height - 60 };
}

interface SetupAction extends HitBox { disabled: boolean }

export class PracticeSetupScreen {
  readonly root = new Container();
  decks: PracticeDeckSummary[] = [];
  busy = false;
  loaded = false;
  players: ComputerPlayerSummary[] = [];
  private playerIndex = 0;
  private selected = [0, 0];
  private actions: SetupAction[] = [];
  private focused = "";
  private cards: CardTarget[] = [];
  private hovered: CardTarget | undefined;
  private hoverLayer: Container | undefined;
  private viewport = { w: 0, h: 0 };
  private deckBrowser: { side: number; page: number } | undefined;
  private catalog: readonly OwnerCardFace[] = [];
  private deckPageSize = 1;
  constructor(private readonly handlers: { onBack: () => void; onStart: (player: string, computer: string, computerPlayerId?: string) => void; onChange: () => void; onRender?: () => void; onInspect?: (face: OwnerCardFace) => void; onChoose?: (side: number) => void }) {}

  setPlayers(players: ComputerPlayerSummary[]): void {
    const selected = this.players[this.playerIndex]?.id;
    this.players = players; this.playerIndex = Math.max(0, players.findIndex(player => player.id === selected));
  }

  clearHover(): void {
    this.hovered = undefined;
    this.hoverLayer?.destroy({ children: true });
    this.hoverLayer = undefined;
    this.handlers.onRender?.();
  }

  private cardAt(x: number, y: number): CardTarget | undefined {
    return [...this.cards].reverse().find(card => practiceCardContains(card, x, y));
  }

  hover(x: number, y: number): void {
    const target = this.cardAt(x, y);
    if (target === this.hovered) return;
    this.clearHover();
    if (!target) return;
    this.hovered = target;
    const layer = new Container();
    layer.eventMode = "none";
    this.hoverLayer = layer;
    this.root.addChild(layer);
    const w = Math.min(356, this.viewport.w - 32, (this.viewport.h - 32) * CARD_FRAME_WIDTH / CARD_FRAME_HEIGHT);
    const h = w * CARD_FRAME_HEIGHT / CARD_FRAME_WIDTH;
    // Enlarge over the card's original center, straightening the fan rotation.
    // Keep the original hit regions stationary so moving along the fan is stable.
    const centerX = target.x + Math.sin(target.rotation) * target.h / 2;
    const centerY = target.y - Math.cos(target.rotation) * target.h / 2;
    layer.position.set(
      Math.max(16, Math.min(this.viewport.w - w - 16, centerX - w / 2)),
      Math.max(16, Math.min(this.viewport.h - h - 16, centerY - h / 2)),
    );
    layer.addChild(new Graphics().roundRect(-6, -6, w + 12, h + 12, 8).fill(0x0c1720).stroke({ color: 0xf4e7c5, width: 2 }));
    void deckCard(target.face, w).then(card => {
      if (layer.destroyed) { card.destroy({ children: true }); return; }
      layer.addChild(card);
      this.handlers.onRender?.();
    }).catch(() => { if (!layer.destroyed) this.clearHover(); });
    this.handlers.onRender?.();
  }

  setDecks(decks: PracticeDeckSummary[]): void {
    const previous = this.selected.map(index => this.decks[index]?.id);
    this.decks = decks; this.loaded = true;
    this.selected = ["human-diplomacy", "narn-war"].map((fallback, side) => {
      const index = decks.findIndex(deck => deck.id === (previous[side] ?? fallback) && !deck.unavailableReason);
      return previous[side] ? index : Math.max(0, index);
    });
  }

  selectDeck(side: number, id: string): void {
    const index = this.decks.findIndex(deck => deck.id === id && !deck.unavailableReason);
    if (index < 0) return;
    this.selected[side] = index;
    this.handlers.onChange();
  }

  getActions(): SetupAction[] { return [...this.actions, ...this.cards.flatMap((card, index): SetupAction[] => card.actionId ? [] : [{
    id: `inspect:${index}`, label: `Inspect ${card.face.name}`, x: card.x, y: card.y, w: 0, h: 0, kind: "menu", disabled: false,
  }])]; }
  contextualDeck(side: number): PracticeDeckSummary | undefined {
    const deck = this.decks[this.selected[side]!];
    return deck ? resolveContextualDeck(deck, this.opponentRaces(side)) : undefined;
  }
  private opponentRaces(side: number): string[] {
    const other = this.decks[this.selected[side === 0 ? 1 : 0]!];
    return other ? [other.race] : [];
  }
  private contextNote(side: number): string {
    const deck = this.decks[this.selected[side]!];
    return deck ? contextualDeckNotes(deck, this.opponentRaces(side)) : "";
  }
  private factionConflict(): string {
    const [player, computer] = this.selected.map(index => this.decks[index]);
    return player && computer && player.race === computer.race
      ? "Players must use different factions. Choose a deck from another faction." : "";
  }
  selectionDescription(): string {
    if (this.deckBrowser) {
      const deck = this.contextualDeck(this.deckBrowser.side)!;
      return `${deck.title}. Full deck: ${deck.cardCount} cards. ${this.contextNote(this.deckBrowser.side)} Select a card to inspect its text and artwork.`;
    }
    return [this.players[this.playerIndex] ? `Computer version: ${this.players[this.playerIndex]!.title}. ${this.players[this.playerIndex]!.description}` : "",
      this.factionConflict(),
      ...this.selected.map((index, side) => { const deck = this.contextualDeck(side); return deck ? `${side === 0 ? "Your deck" : "Computer deck"}: ${deck.title}. ${deck.race}, ${deck.cardCount} cards. Opening: ${deck.opening.join(", ")}. ${this.contextNote(side)} ${deck.unavailableReason ?? deck.description}` : "Loading decks."; })].filter(Boolean).join("\n");
  }
  focus(id: string): void { this.focused = id; this.handlers.onChange(); }
  focusedAction(): string { return this.focused; }
  inspectorNavigation(face: OwnerCardFace) {
    if (!this.deckBrowser) return undefined;
    const deck = this.contextualDeck(this.deckBrowser.side)!;
    const entries = deck.cards.filter(entry => this.catalog.some(card => card.printingId === entry.printingId));
    const index = entries.findIndex(entry => entry.printingId === face.printingId);
    if (index < 0 || entries.length < 2) return undefined;
    const move = (direction: number) => {
      const entry = entries[(index + direction + entries.length) % entries.length]!;
      const next = this.catalog.find(card => card.printingId === entry.printingId)!;
      const deckIndex = deck.cards.indexOf(entry);
      this.focused = `deck:card:${deckIndex}`;
      this.deckBrowser!.page = Math.floor(deckIndex / this.deckPageSize);
      this.clearHover();
      this.handlers.onInspect?.(next);
    };
    return { label: `${index + 1} / ${entries.length}`, previous: () => move(-1), next: () => move(1) };
  }
  closeDeck(): void {
    if (!this.deckBrowser) return;
    this.focused = `${this.deckBrowser.side === 0 ? "player" : "computer"}:deck`;
    this.deckBrowser = undefined;
    this.handlers.onChange();
  }
  touchTarget(x: number, y: number): string | null {
    const card = this.cardAt(x, y);
    if (card) return card.actionId ?? `inspect:${card.face.id}`;
    return hitTest(this.actions, x, y)?.id ?? null;
  }
  hit(x: number, y: number): void {
    const card = this.cardAt(x, y);
    if (card) {
      if (card.actionId) { this.perform(card.actionId); return; }
      this.clearHover(); this.handlers.onInspect?.(card.face); return;
    }
    const hit = hitTest(this.actions, x, y); if (hit) this.perform(hit.id);
  }
  perform(id: string): void {
    if (id.startsWith("inspect:")) {
      const card = this.cards[Number(id.split(":")[1])];
      if (card) { this.clearHover(); this.handlers.onInspect?.(card.face); }
      return;
    }
    if (!this.actions.some(action => action.id === id && !action.disabled)) return;
    this.focused = id;
    if (this.deckBrowser) {
      if (id === "deck:close") { this.closeDeck(); return; }
      if (id === "deck:previous" || id === "deck:next") {
        this.deckBrowser.page += id === "deck:next" ? 1 : -1;
        this.handlers.onChange(); return;
      }
      if (id.startsWith("deck:card:")) {
        const deck = this.contextualDeck(this.deckBrowser.side)!;
        const entry = deck.cards[Number(id.split(":")[2])];
        const face = this.catalog.find(card => card.printingId === entry?.printingId);
        if (face) { this.clearHover(); this.handlers.onInspect?.(face); }
      }
      return;
    }
    if (id === "back") { this.handlers.onBack(); return; }
    if (id === "start") {
      if (this.busy || this.factionConflict()) return;
      const player = this.players[this.playerIndex];
      if (player) this.handlers.onStart(this.decks[this.selected[0]!]!.id, this.decks[this.selected[1]!]!.id, player.id);
      else this.handlers.onStart(this.decks[this.selected[0]!]!.id, this.decks[this.selected[1]!]!.id);
      return;
    }
    if (id === "version:previous" || id === "version:next") {
      this.playerIndex = (this.playerIndex + (id === "version:next" ? 1 : -1) + this.players.length) % this.players.length;
      this.handlers.onChange(); return;
    }
    const [side, direction] = id.split(":");
    const index = side === "player" ? 0 : 1;
    if (direction === "choose") { this.handlers.onChoose?.(index); return; }
    if (direction === "deck") {
      this.clearHover();
      this.deckBrowser = { side: index, page: 0 };
      this.focused = "deck:close";
      this.handlers.onChange(); return;
    }
    this.selected[index] = (this.selected[index]! + (direction === "next" ? 1 : -1) + this.decks.length) % this.decks.length;
    this.handlers.onChange();
  }

  show(width: number, height: number, message: string, catalog: readonly OwnerCardFace[] = []): void {
    const short = width < 1000 && width > height && height < 500;
    this.clearHover();
    this.cards = [];
    this.viewport = { w: width, h: height };
    this.catalog = catalog;
    for (const child of this.root.removeChildren()) child.destroy({ children: true });
    this.root.addChild(menuBackdrop(width, height));
    this.actions = [];
    const text = (parent: Container, value: string, x: number, y: number, w: number, size = 16, color = "#e2e9ef") => {
      const label = new Text({ text: value, style: { fontFamily: "Georgia, serif", fontSize: size, fill: color, wordWrap: true, wordWrapWidth: Math.max(1, w) } });
      label.position.set(x, y); parent.addChild(label); return label;
    };
    const { panels, footerY } = practiceSetupLayout(width, height, this.players.length > 0);
    const button = (id: string, label: string, x: number, y: number, w: number, disabled: boolean) => {
      const h = short ? 44 : 40;
      this.actions.push({ id, label, x, y, w, h, kind: "menu", disabled });
      this.root.addChild(menuButtonBox(new Graphics(), { x, y, w, h }, disabled ? "disabled" : id === "start" ? "primary" : id === "back" || id === "deck:close" ? "quiet" : "normal", this.focused === id));
      const caption = text(this.root, label, x + 10, y + 4, w - 20, 14, disabled ? "#7d8c84" : "#f4e7c5");
      if (caption.height > 32) caption.scale.set(32 / caption.height);
      caption.y = y + (h - caption.height) / 2;
    };
    if (this.deckBrowser) {
      const deck = this.contextualDeck(this.deckBrowser.side)!;
      const title = text(this.root, deck.title, 20, 16, width - 40, width < 600 ? 22 : 28);
      const subtitle = text(this.root, `${deck.cardCount} cards · Select a card to inspect`, 20, Math.max(52, title.y + title.height + 8), width - 40, 14);
      const note = this.contextNote(this.deckBrowser.side);
      const context = note ? text(this.root, note, 20, subtitle.y + subtitle.height + 8, width - 40, 14, "#f4c98c") : subtitle;
      const contentTop = context.y + context.height + 16;
      const entries = deck.cards ?? [];
      const { columns, cardW, cardH, gap, pageSize, footerY } = practiceDeckLayout(width, height, contentTop, entries.length);
      this.deckPageSize = pageSize;
      const pages = Math.max(1, Math.ceil(entries.length / pageSize));
      this.deckBrowser.page = Math.min(this.deckBrowser.page, pages - 1);
      const start = this.deckBrowser.page * pageSize;
      const gridX = (width - (columns * cardW + (columns - 1) * gap)) / 2;
      entries.slice(start, start + pageSize).forEach((entry, offset) => {
        const face = catalog.find(card => card.printingId === entry.printingId);
        const id = `deck:card:${start + offset}`;
        const x = gridX + offset % columns * (cardW + gap);
        const y = contentTop + Math.floor(offset / columns) * (cardH + gap);
        const slot = new Container(); slot.position.set(x, y); this.root.addChild(slot);
        slot.addChild(new Graphics().roundRect(0, 0, cardW, cardH, 4).fill(0x14241d));
        const placeholder = text(slot, face?.name ?? `Card ${entry.printingId} unavailable`, 6, 8, cardW - 12, 12, "#9ebcb0");
        this.actions.push({ id, label: `Inspect ${face?.name ?? `card ${entry.printingId}`} (${entry.count} copies)`, x, y, w: cardW, h: cardH, kind: "menu", disabled: !face });
        if (face) {
          this.cards.push({ face, actionId: id, x: x + cardW / 2, y: y + cardH, w: cardW, h: cardH, rotation: 0,
            clip: { x, y, w: cardW, h: cardH } });
          void deckCard(face, cardW).then(card => {
            if (slot.destroyed) { card.destroy({ children: true }); return; }
            placeholder.visible = false;
            slot.addChildAt(card, 1);
            this.handlers.onRender?.();
          }).catch(() => { if (!slot.destroyed) { placeholder.text = `${face.name}\nArtwork unavailable`; this.handlers.onRender?.(); } });
        }
        slot.addChild(new Graphics().roundRect(0, 0, cardW, cardH, 4).stroke({ color: this.focused === id ? 0xf4e7c5 : 0x47695a, width: this.focused === id ? 3 : 1 }));
        slot.addChild(new Graphics().roundRect(cardW - 36, cardH - 26, 34, 24, 4).fill(0x0c1720));
        text(slot, `×${entry.count}`, cardW - 31, cardH - 23, 28, 14, "#f4e7c5");
      });
      const y = footerY;
      const bw = (width - 56) / 3;
      button("deck:close", "Back to decks", 20, y, bw, false);
      button("deck:previous", "Previous", 28 + bw, y, bw, this.deckBrowser.page === 0);
      button("deck:next", "Next", 36 + bw * 2, y, bw, this.deckBrowser.page >= pages - 1);
      text(this.root, `Page ${this.deckBrowser.page + 1} of ${pages}`, 20, y - 24, width - 40, 14);
      return;
    }
    text(this.root, "Practice against the computer", 20, short ? 12 : 16, width - 40, short || width < 600 ? 22 : 28);
    text(this.root, "Choose both decks. Each uses its saved opening cards.", 20, short ? 40 : 52, width - 40, 14);
    if (this.players.length) {
      button("version:previous", "‹", 20, short ? 62 : 86, 44, this.busy || this.players.length < 2);
      button("version:next", "›", width - 64, short ? 62 : 86, 44, this.busy || this.players.length < 2);
      this.actions.find(action => action.id === "version:previous")!.label = "Previous computer version";
      this.actions.find(action => action.id === "version:next")!.label = "Next computer version";
      const player = this.players[this.playerIndex]!;
      const label = text(this.root, `Opponent: ${player.title}${player.calibration === "experimental" ? " · Experimental" : ""}`, 76, short ? 63 : 87, width - 152, 15);
      if (label.height > 36) label.scale.set(36 / label.height);
    }
    panels.forEach((panel, index) => {
      this.root.addChild(menuPanel(panel.x, panel.y, panel.w, panel.h));
      const content = new Container(); this.root.addChild(content);
      const mask = new Graphics().rect(panel.x + 12, panel.y + 8, panel.w - 24, panel.h - (short ? 62 : 110)).fill(0xffffff);
      this.root.addChild(mask); content.mask = mask;
      const deck = this.contextualDeck(index);
      const x = panel.x + 16, w = panel.w - 32;
      text(content, index === 0 ? "YOUR DECK" : "COMPUTER DECK", x, panel.y + 12, w, 14, "#9ebcb0");
      if (deck) {
        const galleryW = short ? 0 : Math.min(300, w * 0.52), galleryH = panel.h - 152;
        const galleryY = panel.y + 36;
        const ratio = CARD_FRAME_HEIGHT / CARD_FRAME_WIDTH;
        const addCard = (printingId: number, cardW: number, centerX: number, bottomY: number, rotation = 0) => {
          if (cardW <= 0) return;
          const cardH = cardW * ratio;
          // Reserve ordered containers before loading so artwork latency cannot reorder the fan.
          const slot = new Container();
          slot.pivot.set(cardW / 2, cardH);
          slot.position.set(centerX, bottomY); slot.rotation = rotation;
          content.addChild(slot);
          slot.addChild(new Graphics().roundRect(0, 0, cardW, cardH, 4).fill(0x0c1720).stroke({ color: 0x47695a, width: 1 }));
          const face = catalog.find(card => card.printingId === printingId);
          if (face) {
            const id = `inspect:${this.cards.length}`;
            this.cards.push({ face, x: centerX, y: bottomY, w: cardW, h: cardH, rotation,
              clip: { x: panel.x + 12, y: panel.y + 8, w: panel.w - 24, h: panel.h - 110 } });
            if (this.focused === id) slot.addChild(new Graphics().rect(-2, -2, cardW + 4, cardH + 4).stroke({ color: 0xf4e7c5, width: 3 }));
          }
          const placeholder = text(slot, face ? face.name : "Card unavailable", 6, 10, cardW - 12, Math.min(13, cardW / 7), "#9ebcb0");
          if (face) void deckCard(face, cardW).then(card => {
            if (slot.destroyed) { card.destroy({ children: true }); return; }
            placeholder.visible = false;
            slot.addChild(card);
            this.handlers.onRender?.();
          }).catch(() => {
            if (slot.destroyed) return;
            placeholder.text = "Card unavailable";
            this.handlers.onRender?.();
          });
        };
        const ambassadors = [deck.ambassadorPrintingId, ...(deck.secondaryAmbassadorPrintingId ? [deck.secondaryAmbassadorPrintingId] : [])];
        const ambassadorW = Math.min(210, (galleryW - 12) / ambassadors.length, galleryH * 0.5 / ratio);
        ambassadors.forEach((id, i) => addCard(id, ambassadorW,
          x + galleryW / 2 + (i - (ambassadors.length - 1) / 2) * (ambassadorW + 8), galleryY + ambassadorW * ratio));
        const opening = deck.openingPrintingIds ?? [];
        const handW = Math.min(galleryW / (1.5 + Math.max(0, opening.length - 1) * 0.52), galleryH * 0.42 / ratio);
        opening.forEach((id, i) => {
          const offset = i - (opening.length - 1) / 2;
          const fan = opening.length > 1 ? offset / ((opening.length - 1) / 2) : 0;
          addCard(id, handW, x + galleryW / 2 + offset * handW * 0.52,
            galleryY + galleryH - 4 - Math.abs(fan) * handW * 0.08, fan * Math.PI / 18);
        });
        const detailX = short ? x : x + galleryW + 16, detailW = short ? w : w - galleryW - 16;
        const title = text(content, deck.title, detailX, panel.y + (short ? 30 : 36), detailW, short || width < 800 ? 17 : 20);
        if (!short) {
          let y = title.y + title.height + 8;
          const meta = text(content, `${deck.race} · ${deck.cardCount} cards · ${this.selected[index]! + 1}/${this.decks.length}`, detailX, y, detailW, 14);
          y += meta.height + 8;
          const openingText = text(content, deck.unavailableReason ? `Unavailable: ${deck.unavailableReason}` : `Opening: ${deck.opening.join(", ")}`, detailX, y, detailW, 14, deck.unavailableReason ? "#f4b0a0" : "#e2e9ef");
          y += openingText.height + 12;
          text(content, `${this.contextNote(index)} ${deck.description}`.trim(), detailX, y, detailW, 15);
        }
      } else text(content, this.loaded ? this.decks.length ? "Choose a deck for this seat." : "No decks available." : "Loading decks…", x, panel.y + 48, w);
      const side = index === 0 ? "player" : "computer";
      const bw = (panel.w - 40) / 2;
      if (this.handlers.onChoose) {
        const y = panel.y + panel.h - 48;
        button(`${side}:choose`, "Choose deck", x, y, bw, this.busy || !this.decks.length);
        button(`${side}:deck`, "Inspect deck", x + bw + 8, y, bw, !deck?.cards?.length);
      } else if (short) {
        const y = panel.y + panel.h - 48;
        button(`${side}:deck`, "Inspect full deck", x, y, w - 104, !deck?.cards?.length);
        button(`${side}:previous`, "‹", x + w - 96, y, 44, this.busy || !this.decks.length);
        button(`${side}:next`, "›", x + w - 44, y, 44, this.busy || !this.decks.length);
        this.actions.find(action => action.id === `${side}:previous`)!.label = "Previous deck";
        this.actions.find(action => action.id === `${side}:next`)!.label = "Next deck";
      } else {
        button(`${side}:deck`, "Inspect full deck", x, panel.y + panel.h - 96, w, !deck?.cards?.length);
        button(`${side}:previous`, "Previous deck", x, panel.y + panel.h - 48, bw, this.busy || !this.decks.length);
        button(`${side}:next`, "Next deck", x + bw + 8, panel.y + panel.h - 48, bw, this.busy || !this.decks.length);
      }
    });
    const selected = this.selected.map(index => this.decks[index]);
    button("back", "Back", 20, footerY, 100, this.busy);
    button("start", this.busy ? "Starting…" : "Start match", 132, footerY, Math.min(220, width - 152), this.busy || Boolean(this.factionConflict()) || selected.some(deck => !deck || Boolean(deck.unavailableReason)));
    const notice = this.factionConflict() || message;
    if (notice) text(this.root, notice, 20, footerY + 44, width - 40, 13, "#f4c98c");
  }
}
