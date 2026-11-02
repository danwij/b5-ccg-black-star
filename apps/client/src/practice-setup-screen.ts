import { Assets, Container, Graphics, Sprite, Text } from "pixi.js";
import { CARD_FRAME_WIDTH, CARD_FRAME_HEIGHT, type OwnerCardFace } from "@b5/card-catalog/face";
import type { PracticeDeckSummary } from "@b5/protocol";
import { hitTest, type HitBox } from "./layout";
import { cardImageUrl } from "./card-assets";

export function practiceSetupLayout(width: number, height: number) {
  const gap = 16, margin = 20, stacked = width < 800;
  const availableHeight = Math.max(320, height - 176);
  const panelWidth = stacked ? width - margin * 2 : (width - margin * 2 - gap) / 2;
  const panelHeight = stacked ? (availableHeight - gap) / 2 : availableHeight;
  return { panels: [
    { x: margin, y: 82, w: panelWidth, h: panelHeight },
    { x: stacked ? margin : margin + panelWidth + gap, y: stacked ? 82 + panelHeight + gap : 82, w: panelWidth, h: panelHeight },
  ], footerY: 82 + availableHeight + 12 };
}

interface SetupAction extends HitBox { disabled: boolean }

export class PracticeSetupScreen {
  readonly root = new Container();
  decks: PracticeDeckSummary[] = [];
  busy = false;
  loaded = false;
  private selected = [0, 0];
  private actions: SetupAction[] = [];
  private focused = "";
  constructor(private readonly handlers: { onBack: () => void; onStart: (player: string, computer: string) => void; onChange: () => void; onRender?: () => void }) {}

  setDecks(decks: PracticeDeckSummary[]): void {
    this.decks = decks; this.loaded = true;
    this.selected = [Math.max(0, decks.findIndex(deck => deck.id === "human-diplomacy" && !deck.unavailableReason)),
      Math.max(0, decks.findIndex(deck => deck.id === "narn-war" && !deck.unavailableReason))];
  }

  getActions(): SetupAction[] { return this.actions; }
  selectionDescription(): string {
    return this.selected.map((index, side) => { const deck = this.decks[index]; return deck ? `${side === 0 ? "Your deck" : "Computer deck"}: ${deck.title}. ${deck.race}, ${deck.cardCount} cards. Opening: ${deck.opening.join(", ")}. ${deck.unavailableReason ?? deck.description}` : "Loading decks."; }).join("\n");
  }
  focus(id: string): void { this.focused = id; this.handlers.onChange(); }
  hit(x: number, y: number): void { const hit = hitTest(this.actions, x, y); if (hit) this.perform(hit.id); }
  perform(id: string): void {
    if (!this.actions.some(action => action.id === id && !action.disabled)) return;
    if (id === "back") { this.handlers.onBack(); return; }
    if (id === "start") { this.handlers.onStart(this.decks[this.selected[0]!]!.id, this.decks[this.selected[1]!]!.id); return; }
    const [side, direction] = id.split(":");
    const index = side === "player" ? 0 : 1;
    this.selected[index] = (this.selected[index]! + (direction === "next" ? 1 : -1) + this.decks.length) % this.decks.length;
    this.handlers.onChange();
  }

  show(width: number, height: number, message: string, catalog: readonly OwnerCardFace[] = []): void {
    for (const child of this.root.removeChildren()) child.destroy({ children: true });
    this.actions = [];
    const text = (parent: Container, value: string, x: number, y: number, w: number, size = 16, color = "#e2e9ef") => {
      const label = new Text({ text: value, style: { fontFamily: "Georgia, serif", fontSize: size, fill: color, wordWrap: true, wordWrapWidth: Math.max(1, w) } });
      label.position.set(x, y); parent.addChild(label); return label;
    };
    text(this.root, "Practice against the computer", 20, 16, width - 40, width < 600 ? 22 : 28);
    text(this.root, "Choose both decks. Each uses its saved opening cards.", 20, 52, width - 40, 14);
    const { panels, footerY } = practiceSetupLayout(width, height);
    const button = (id: string, label: string, x: number, y: number, w: number, disabled: boolean) => {
      this.actions.push({ id, label, x, y, w, h: 40, kind: "menu", disabled });
      const box = new Graphics().roundRect(x, y, w, 40, 6).fill(disabled ? 0x24313b : 0x26475d);
      if (this.focused === id) box.stroke({ color: 0xf4e7c5, width: 3 });
      this.root.addChild(box); text(this.root, label, x + 10, y + 11, w - 20, 14, disabled ? "#7d8c98" : "#f4e7c5");
    };
    panels.forEach((panel, index) => {
      this.root.addChild(new Graphics().roundRect(panel.x, panel.y, panel.w, panel.h, 8).fill(0x162635));
      const content = new Container(); this.root.addChild(content);
      const mask = new Graphics().rect(panel.x + 12, panel.y + 8, panel.w - 24, panel.h - 62).fill(0xffffff);
      this.root.addChild(mask); content.mask = mask;
      const deck = this.decks[this.selected[index]!];
      const x = panel.x + 16, w = panel.w - 32;
      text(content, index === 0 ? "YOUR DECK" : "COMPUTER DECK", x, panel.y + 12, w, 14, "#92b6ce");
      if (deck) {
        const cardW = Math.min(220, w * 0.4, (panel.h - 104) * CARD_FRAME_WIDTH / CARD_FRAME_HEIGHT);
        const cardH = cardW * CARD_FRAME_HEIGHT / CARD_FRAME_WIDTH;
        const cardY = panel.y + 36;
        content.addChild(new Graphics().roundRect(x, cardY, cardW, cardH, 6).fill(0x0c1720).stroke({ color: 0x456079, width: 1 }));
        const face = catalog.find(card => card.printingId === deck.ambassadorPrintingId);
        const url = face ? cardImageUrl(face) : null;
        const placeholder = text(content, url ? "Loading ambassador…" : "Ambassador image unavailable", x + 8, cardY + 16, cardW - 16, 13, "#92b6ce");
        if (url) void Assets.load(url).then(texture => {
          // A deck change/resize destroys this panel; late images must not replace its successor.
          if (content.destroyed) return;
          const image = new Sprite(texture);
          image.scale.set(Math.min(cardW / texture.width, cardH / texture.height));
          image.position.set(x + (cardW - image.width) / 2, cardY + (cardH - image.height) / 2);
          placeholder.visible = false;
          content.addChild(image);
          this.handlers.onRender?.();
        }).catch(() => {
          if (content.destroyed) return;
          placeholder.text = "Ambassador image unavailable";
          this.handlers.onRender?.();
        });
        const detailX = x + cardW + 16, detailW = w - cardW - 16;
        const title = text(content, deck.title, detailX, panel.y + 36, detailW, width < 800 ? 17 : 20);
        let y = title.y + title.height + 8;
        const meta = text(content, `${deck.race} · ${deck.cardCount} cards · ${this.selected[index]! + 1}/${this.decks.length}`, detailX, y, detailW, 14);
        y += meta.height + 8;
        const opening = text(content, deck.unavailableReason ? `Unavailable: ${deck.unavailableReason}` : `Opening: ${deck.opening.join(", ")}`, detailX, y, detailW, 14, deck.unavailableReason ? "#f4b0a0" : "#e2e9ef");
        y += opening.height + 12;
        text(content, deck.description, detailX, y, detailW, 15);
      } else text(content, this.loaded ? "No decks available." : "Loading decks…", x, panel.y + 48, w);
      const side = index === 0 ? "player" : "computer";
      const bw = (panel.w - 40) / 2;
      button(`${side}:previous`, "Previous deck", x, panel.y + panel.h - 48, bw, this.busy || !this.decks.length);
      button(`${side}:next`, "Next deck", x + bw + 8, panel.y + panel.h - 48, bw, this.busy || !this.decks.length);
    });
    const selected = this.selected.map(index => this.decks[index]);
    button("back", "Back", 20, footerY, 100, this.busy);
    button("start", this.busy ? "Starting…" : "Start match", 132, footerY, Math.min(220, width - 152), this.busy || selected.some(deck => !deck || Boolean(deck.unavailableReason)));
    if (message) text(this.root, message, 20, footerY + 44, width - 40, 13, "#f4c98c");
  }
}
