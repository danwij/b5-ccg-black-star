import { Container, Graphics, Text } from "pixi.js";
import type { SeatObservation } from "@b5/rules-api";
import { composeCard } from "./card-view";
import { ownerFaceFromPublic } from "./public-card-face";
import { hitTable, layoutMatchTable, type TableHitBox, type TableLayoutModel } from "./table-layout";

export type TableScreenHandlers = {
  onLeave: () => void;
  onAction: (actionId: string) => void;
  onInspect: (viewRef: string) => void;
  onRender?: () => void;
};

/**
 * Match table for the local seat.
 * Practice / 2-player: opponent across the board, own board, own hand at the bottom.
 * Legal card options highlight and can be chosen by tap; non-card options stay as action buttons.
 */
export class TableScreen {
  readonly root = new Container();
  hits: TableHitBox[] = [];
  private layout: TableLayoutModel | null = null;
  private readonly faces = new Container();
  private readonly chrome = new Container();
  private renderToken = 0;

  constructor(private readonly handlers: TableScreenHandlers) {
    this.root.addChild(this.chrome);
    this.root.addChild(this.faces);
  }

  async show(width: number, height: number, observation: SeatObservation, status: string): Promise<void> {
    const token = ++this.renderToken;
    this.chrome.removeChildren();
    this.faces.removeChildren();
    const layout = layoutMatchTable(width, height, observation);
    this.layout = layout;
    this.hits = layout.hits;

    const felt = new Graphics();
    felt.rect(0, 0, width, height).fill(0x102018);
    if (layout.arrangement === "duel") {
      felt.circle(width / 2, layout.prompt.y + 24, Math.min(width, height) * 0.22).stroke({ width: 2, color: 0x2a3d32, alpha: 0.7 });
    }
    this.chrome.addChild(felt);

    const drawSeat = (box: { x: number; y: number; w: number; h: number; label: string }, fill: number) => {
      const panel = new Graphics();
      panel.roundRect(box.x, box.y, box.w, box.h, 8).fill(fill);
      this.chrome.addChild(panel);
      const label = new Text({
        text: box.label,
        style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 12, wordWrap: true, wordWrapWidth: box.w - 12 },
      });
      label.x = box.x + 8;
      label.y = box.y + 8;
      this.chrome.addChild(label);
    };
    drawSeat(layout.ownSeat, 0x24352c);
    for (const lane of layout.opponents) drawSeat(lane.seat, 0x1b2a22);

    const drawPile = (box: { x: number; y: number; w: number; h: number; label: string }) => {
      if (box.w <= 0 || box.h <= 0) return;
      const pile = new Graphics();
      pile.roundRect(box.x, box.y, box.w, box.h, 4).fill(0x1b2a22).stroke({ width: 1, color: 0x3d5c49 });
      this.chrome.addChild(pile);
      const label = new Text({
        text: box.label,
        style: { fill: "#c8d2c4", fontFamily: "Georgia, serif", fontSize: 11, wordWrap: true, wordWrapWidth: Math.max(40, box.w - 6) },
      });
      label.x = box.x + 4;
      label.y = box.y + box.h + 2;
      this.chrome.addChild(label);
    };
    drawPile(layout.ownDeck);
    drawPile(layout.ownDiscard);
    for (const lane of layout.opponents) drawPile(lane.deck);

    for (const lane of layout.opponents) {
      for (const back of lane.handBacks) {
        const cardBack = new Graphics();
        cardBack.roundRect(back.x, back.y, back.w, back.h, 4).fill(0x3a1515).stroke({ width: 1, color: 0x8a3030 });
        this.chrome.addChild(cardBack);
      }
    }

    const prompt = new Graphics();
    prompt.roundRect(layout.prompt.x, layout.prompt.y, layout.prompt.w, layout.prompt.h, 8).fill({ color: 0x1a2420, alpha: 0.92 });
    this.chrome.addChild(prompt);
    const finished = observation.status === "finished";
    const promptBody = finished
      ? status || `Victory: ${observation.winners.map((winner) => winner.seatId).join(", ") || "match over"}`
      : layout.arrangement === "multi-pending"
        ? layout.prompt.text
        : status || layout.prompt.text;
    const promptText = new Text({
      text: promptBody,
      style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: layout.prompt.w - 20 },
    });
    promptText.x = layout.prompt.x + 12;
    promptText.y = layout.prompt.y + 14;
    this.chrome.addChild(promptText);

    const leave = layout.hits.find((hit) => hit.id === "menu:home");
    if (leave) {
      const button = new Graphics();
      button.roundRect(leave.x, leave.y, leave.w, leave.h, 4).fill(0x3d5c49);
      this.chrome.addChild(button);
      const label = new Text({
        text: leave.label,
        style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 13 },
      });
      label.x = leave.x + 14;
      label.y = leave.y + 9;
      this.chrome.addChild(label);
    }

    for (const action of layout.hits.filter((hit) => hit.kind === "action")) {
      const button = new Graphics();
      button.roundRect(action.x, action.y, action.w, action.h, 4).fill(0x3d5c49);
      this.chrome.addChild(button);
      const label = new Text({
        text: action.label,
        style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 13, wordWrap: true, wordWrapWidth: action.w - 16 },
      });
      label.x = action.x + 10;
      label.y = action.y + 10;
      this.chrome.addChild(label);
    }

    const raceBySeat = new Map(observation.factions.map((faction) => [faction.seatId, faction.race]));
    const placed = [...layout.ownHand, ...layout.ownBoard, ...layout.opponents.flatMap((lane) => lane.board)];
    for (const entry of placed) {
      if (layout.legalViewRefs.has(entry.card.viewRef)) {
        const glow = new Graphics();
        glow.roundRect(entry.x - 3, entry.y - 3, entry.w + 6, entry.h + 6, 6).stroke({ width: 3, color: 0xf4e7c5, alpha: 0.95 });
        this.chrome.addChild(glow);
      }
      const face = await composeCard(
        ownerFaceFromPublic(entry.card, raceBySeat.get(entry.card.controllerSeat) ?? null),
        entry.w,
        () => this.handlers.onRender?.(),
      );
      if (token !== this.renderToken) return;
      face.x = entry.x;
      face.y = entry.y;
      this.faces.addChild(face);
    }
    this.handlers.onRender?.();
  }

  handlePointer(x: number, y: number): void {
    const hit = hitTable(this.hits, x, y);
    if (!hit) return;
    if (hit.id === "menu:home") {
      this.handlers.onLeave();
      return;
    }
    if (hit.kind === "action") {
      this.handlers.onAction(hit.id.slice("action:".length));
      return;
    }
    if (hit.kind === "card" && hit.viewRef) {
      const optionId = this.layout?.optionByViewRef.get(hit.viewRef);
      if (optionId) {
        this.handlers.onAction(optionId);
        return;
      }
      this.handlers.onInspect(hit.viewRef);
    }
  }

  dispose(): void {
    this.renderToken += 1;
    this.root.destroy({ children: true });
  }
}
