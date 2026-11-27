import { CanvasTextMetrics, Container, Graphics, Text, TextStyle } from "pixi.js";
import { conflictTextPages } from "./conflict-text-pages";
import { matchResult } from "./match-result";
import { actionMenuAttentionStyle, decisionActionAppearance, DecisionDockPlacement, layoutTurnActionPrompt, SUSTAIN_CHECKBOX_INSET, turnPromptPage, turnActionPrompt } from "./turn-action-prompt";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { ChatMessageView } from "@b5/protocol";
import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { ambassadorFaceForSeat, loadAmbassadorPortrait } from "./ambassador-portrait";
import { composeCard } from "./card-view";
import { decisionChoiceCard } from "./decision-card-choices";
import { layoutDiscardBrowser, publicDiscardPile } from "./discard-pile";
import { matchCardFace } from "./public-card-face";
import { playerResources, playerResourceLayout } from "./player-resources";
import { tutorialAreas2d } from "./tutorial-areas-2d";
import type { TutorialArea } from "@b5/protocol";
import {
  hitTable,
  layoutMatchTable,
  type ChatChannelId,
  type TableHitBox,
  type TableLayoutModel,
  type TableSocialLayoutOpts,
} from "./table-layout";

export type TableScreenHandlers = {
  onViewChange?: () => void;
  onGraphics?: () => void;
  onLeave: () => void;
  onAction: (actionId: string) => void;
  onInspect: (viewRef: string) => void;
  /** Read-only inspection, even when clicking the card itself would select a target. */
  onInspectSource?: (viewRef: string) => void;
  onRender?: () => void;
  onChatChannel?: (channel: ChatChannelId) => void;
  onChatSend?: (text: string) => void;
  onChatComposeFocus?: () => void;
  onMicToggle?: () => void;
  onSeatChat?: (seatId: string) => void;
  onLabSeat?: (seatId: string) => void;
};

export type TableSocialView = {
  enabled: boolean;
  channel: ChatChannelId;
  messages: ChatMessageView[];
  draft: string;
  speakingSeats: ReadonlySet<string>;
  micMuted: boolean;
  voiceStatus: string;
  humans: Array<{ seatId: string; displayName: string }>;
  catalog: readonly OwnerCardFace[];
};

export type TableLabView = {
  note: string;
  seats: Array<{ seatId: string; label: string }>;
  activeSeatId: string;
};

/**
 * Match table for the local seat.
 * Practice / 2-player: opponent across the board, own board, own hand at the bottom.
 * Legal card options highlight and can be chosen by tap; non-card options stay as action buttons.
 */
export class TableScreen {
  /** Draw pending intent over the current table, without awaiting art or re-layout. */
  showChoiceSubmission(prompt: string, refs: ReadonlySet<string>): void {
    if (!this.layout) return;
    this.stopTurnAttention();
    this.overlay.removeChildren();
    this.hits = this.hits.filter(hit => hit.kind !== "action" && !hit.id.startsWith("card:") && !hit.id.startsWith("turn-prompt:"));
    const placed = [...this.layout.ownHand, ...this.layout.ownBoard, ...this.layout.opponents.flatMap(lane => lane.board)];
    for (const entry of placed) if (refs.has(entry.card.viewRef))
      this.overlay.addChild(new Graphics().roundRect(entry.x - 4, entry.y - 4, entry.w + 8, entry.h + 8, 6).stroke({width:4,color:0xf5cf72}));
    const width = Math.min(480, Math.max(1, this.viewportWidth - 24)), x = 12, y = this.resourcesBottom + 12;
    this.overlay.addChild(new Graphics().roundRect(x, y, width, 64, 8).fill(0x102018).stroke({width:2,color:0xf5cf72}));
    const text = new Text({text:prompt,style:{fill:"#fff0b8",fontSize:16,wordWrap:true,wordWrapWidth:width-24}});
    text.position.set(x+12,y+12);this.overlay.addChild(text);
    this.handlers.onRender?.();
  }

  private viewportWidth = 0;
  readonly root = new Container();
  hits: TableHitBox[] = [];
  private layout: TableLayoutModel | null = null;
  private readonly faces = new Container();
  private readonly chrome = new Container();
  private readonly overlay = new Container();
  private readonly dialoguePreview = new Container();
  private dialoguePreviewToken = 0;
  private readonly resources = new Container();
  private resourcesBottom = 0;
  private resourcesTop = 0;
  private resourceRects: Array<{x:number;y:number;w:number;h:number}> = [];
  private renderToken = 0;
  private chatInput: HTMLInputElement | null = null;
  private draft = "";
  private actionPage = 0;
  private handPage = 0;
  getHandControls(): Array<{id:string;label:string}> {
    return (this.layout?.hits ?? []).filter(hit=>hit.id.startsWith("hand-page:")).map(({id,label})=>({id,label}));
  }
  changeHandPage(id: string): void {
    this.handPage = Math.max(0, this.handPage + (id.endsWith(":next") ? 1 : -1));
    this.viewChanged();
  }
  private actionContext = "";
  private dismissedTurnPrompt = "";
  private expandedTurnPrompt = "";
  private readonly decisionDock = new DecisionDockPlacement();
  private currentTurnPrompt = "";
  private currentPromptSource: { viewRef: string; name: string } | undefined;
  private turnPromptPageIndex = 0;
  private turnPromptVisible = false;
  private turnAttentionFrame: number | null = null;
  private redraw: (() => void) | null = null;
  private readonly conflictPages = new Map<string, number>();
  private conflictControls: Array<{ id: string; label: string }> = [];

  getConflictControls(): Array<{ id: string; label: string }> { return this.conflictControls; }
  getResourceRects(): Array<{x:number;y:number;w:number;h:number}> { return this.resourceRects; }
  getTutorialAreaRects(area: TutorialArea, width: number) {
    return this.layout ? tutorialAreas2d(area, this.layout, this.resourceRects, width) : [];
  }

  isTurnPromptVisible(): boolean { return this.turnPromptVisible; }
  inspectPromptSource(): void {
    if (this.turnPromptVisible && this.currentPromptSource) this.handlers.onInspectSource?.(this.currentPromptSource.viewRef);
  }
  hideTurnPrompt(): void {
    this.expandedTurnPrompt = "";
    this.dismissedTurnPrompt = this.currentTurnPrompt;
    this.viewChanged();
  }
  showTurnPrompt(): void {
    this.expandedTurnPrompt = this.currentTurnPrompt;
    this.dismissedTurnPrompt = "";
    this.viewChanged();
  }

  /** Logical canvas rectangles, including card backs and deck/discard stacks. */
  getCardRects(): Array<{ x: number; y: number; w: number; h: number }> {
    const layout = this.layout;
    if (!layout) return [];
    return [...layout.ownHand, ...layout.ownBoard, layout.ownDeck, layout.ownDiscard,
      ...layout.opponents.flatMap(lane => [...lane.board, ...lane.handBacks, lane.deck, lane.discard])];
  }

  changeConflictPage(id: string): void {
    const control = this.conflictControls.find(control => control.id === id);
    if (!control) return;
    const [, direction, ...parts] = id.split(":");
    const conflictId = parts.join(":");
    this.conflictPages.set(conflictId, (this.conflictPages.get(conflictId) ?? 0) + (direction === "next" ? 1 : -1));
    this.viewChanged();
  }

  constructor(private readonly handlers: TableScreenHandlers) {
    this.root.addChild(this.chrome);
    this.root.addChild(this.faces);
    this.root.addChild(this.resources);
    this.root.addChild(this.overlay);
    this.dialoguePreview.eventMode = "none";
    this.root.addChild(this.dialoguePreview);
  }

  private browsingDiscardSeat: string | null = null;
  private discardPage = 0;

  openDiscard(seatId: string): void {
    if (this.browsingDiscardSeat !== seatId) this.discardPage = 0;
    this.browsingDiscardSeat = seatId;
    this.viewChanged();
  }

  closeDiscard(): void {
    this.browsingDiscardSeat = null;
    this.discardPage = 0;
    this.viewChanged();
  }

  private viewChanged(): void {
    if (this.handlers.onViewChange) this.handlers.onViewChange();
    else this.redraw?.();
  }

  discardBrowserSeat(): string | null {
    return this.browsingDiscardSeat;
  }

  handleKey(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !this.browsingDiscardSeat) return;
    event.preventDefault();
    this.closeDiscard();
  }

  getComposeDraft(): string {
    return this.chatInput?.value ?? this.draft;
  }

  setComposeDraft(value: string): void {
    this.draft = value;
    if (this.chatInput) this.chatInput.value = value;
  }

  focusCompose(): void {
    this.chatInput?.focus();
  }

  async show(
    width: number,
    height: number,
    observation: SeatObservation,
    status: string,
    social: TableSocialView | null = null,
    lab: TableLabView | null = null,
    cardActionsOnCards = false,
    selectedOpponent?: string,
  ): Promise<void> {
    this.viewportWidth = width;
    const token = ++this.renderToken;
    this.clearPromptPreview();
    const context = observation.recipient + ":" + (observation.pending?.decisionId ?? observation.version);
    if (context !== this.actionContext) { this.actionPage = 0; this.actionContext = context; }
    this.redraw = () => { void this.show(width, height, observation, status, social, lab, cardActionsOnCards, selectedOpponent); };
    this.chrome.removeChildren();
    this.faces.removeChildren();
    this.stopTurnAttention();
    this.overlay.removeChildren();
    for (const child of this.resources.removeChildren()) child.destroy({children:true});
    const socialOpts: TableSocialLayoutOpts | null =
      social?.enabled
        ? {
            enabled: true,
            humans: social.humans,
            you: observation.recipient,
            channel: social.channel,
          }
        : null;
    const labInset = lab ? (width < 800 ? 72 : 44) : 0;
    const resources = playerResourceLayout(width,playerResources(observation));
    this.resourcesTop=labInset;
    this.resourceRects=[{x:0,y:labInset,w:width,h:resources.height}];
    this.resourcesBottom=labInset+resources.height;
    const commandPrompt = turnActionPrompt(observation);
    const expandedDecision = Boolean(commandPrompt && commandPrompt.key !== this.dismissedTurnPrompt &&
      (!commandPrompt.startCollapsed || commandPrompt.key === this.expandedTurnPrompt) && !this.browsingDiscardSeat);
    const layout = layoutMatchTable(width, height, observation, socialOpts, this.resourcesBottom, this.actionPage, cardActionsOnCards, selectedOpponent,
      {handPage:this.handPage,hideActionBar:expandedDecision});
    this.handPage = layout.handPage ?? 0;
    const leaveControl = layout.hits.find(hit=>hit.id==="menu:home");if(leaveControl)leaveControl.y+=this.resourcesBottom;
    this.layout = layout;
    this.actionPage = layout.actionPage;
    this.hits = [...layout.hits];
    this.draft = social?.draft ?? this.draft;

    const felt = new Graphics();
    felt.rect(0, 0, width, height).fill(0x102018);
    if (layout.arrangement === "duel") {
      felt.circle(width / 2, layout.prompt.y + 24, Math.min(width, height) * 0.22).stroke({ width: 2, color: 0x2a3d32, alpha: 0.7 });
    }
    this.chrome.addChild(felt);
    const graphics = new Text({ text: "Graphics settings", style: { fill: "#f4e7c5", fontSize: 14 } });
    graphics.x = width - 160; graphics.y = height - 24;
    graphics.zIndex = 10;
    this.hits.push({ id: "menu:graphics", x: width - 168, y: height - 36, w: 168, h: 36, label: "Graphics settings", kind: "menu", band: "chrome" });
    if (lab) this.drawLabBar(width, labInset, lab);
    this.resources.addChild(new Graphics().rect(0,labInset,width,resources.height).fill(0x102018));
    for (const cell of resources.cells) {
      const text = new Text({text:`${cell.name}\n${cell.metrics}`,style:{fill:"#f7f3ea",fontSize:13,fontFamily:"Arial, sans-serif"}});
      text.position.set(cell.x,labInset+cell.y+4);this.resources.addChild(text);
    }

    const catalog = social?.catalog ?? [];
    const speaking = social?.speakingSeats ?? new Set<string>();

    const prompt = new Graphics();
    prompt.roundRect(layout.prompt.x, layout.prompt.y, layout.prompt.w, layout.prompt.h, 8).fill({ color: 0x1a2420, alpha: 0.92 });
    this.chrome.addChild(prompt);
    const finished = observation.status === "finished";
    const promptBody = finished
      ? matchResult(observation)!.announcement
      : observation.pending?.youAreChooser || layout.arrangement === "multi-pending"
        ? layout.prompt.text
        : status || layout.prompt.text;
    const promptText = new Text({
      text: expandedDecision ? "" : promptBody,
      style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: layout.prompt.w - 20 },
    });
    promptText.x = layout.prompt.x + 12;
    promptText.y = layout.prompt.y + 14;
    this.chrome.addChild(promptText);

    // Paint decision feedback before any portrait or card artwork awaits.
    this.handlers.onRender?.();

    await this.drawSeatPanel(layout.ownSeat, 0x24352c, observation, observation.recipient, catalog, speaking.has(observation.recipient), token);
    for (const lane of layout.opponents) {
      await this.drawSeatPanel(lane.seat, 0x1b2a22, observation, lane.seatId, catalog, speaking.has(lane.seatId), token);
    }
    if (token !== this.renderToken) return;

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
    for (const lane of layout.opponents) {
      drawPile(lane.deck);
      drawPile(lane.discard);
    }

    for (const lane of layout.opponents) {
      for (const back of lane.handBacks) {
        const cardBack = new Graphics();
        cardBack.roundRect(back.x, back.y, back.w, back.h, 4).fill(0x3a1515).stroke({ width: 1, color: 0x8a3030 });
        this.chrome.addChild(cardBack);
      }
    }

    this.conflictControls = [];
    for (const conflict of layout.conflicts) {
      const panel = new Graphics();
      panel.roundRect(conflict.x, conflict.y, conflict.w, conflict.h, 8)
        .fill({ color: conflict.highlighted ? 0x3d3420 : 0x1a2420, alpha: 0.94 })
        .stroke({ width: conflict.highlighted ? 3 : 1, color: conflict.highlighted ? 0xf5cf72 : 0x8aa0b4 });
      this.chrome.addChild(panel);
      const style = new TextStyle({ fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 13, lineHeight: 16 });
      const textInset = conflict.tokenCard ? 80 : 8;
      const pages = conflictTextPages(conflict.text, Math.max(1, conflict.w - textInset - 64), text => CanvasTextMetrics.measureText(text, style).width);
      const page = Math.max(0, Math.min(pages.length - 1, this.conflictPages.get(conflict.id) ?? 0));
      this.conflictPages.set(conflict.id, page);
      const body = new Text({ text: pages[page], style });
      body.x = conflict.x + textInset;
      body.y = conflict.y + 6;
      this.chrome.addChild(body);
      const mask = new Graphics().rect(conflict.x + textInset, conflict.y + 6, conflict.w - textInset - 64, conflict.h - 12).fill(0xffffff);
      this.chrome.addChild(mask); body.mask = mask;
      if (pages.length > 1) {
        const count = new Text({ text: `${page + 1}/${pages.length}`, style: { fill: "#a8b8b0", fontSize: 10 } });
        count.position.set(conflict.x + 8, conflict.y + conflict.h - 15); this.chrome.addChild(count);
      }
      for (const [direction, enabled, y, caption] of [
        ["previous", page > 0, conflict.y + 2, "▲"],
        ["next", page + 1 < pages.length, conflict.y + 46, "▼"],
      ] as const) {
        if (!enabled) continue;
        const id = `conflict-page:${direction}:${conflict.id}`;
        const label = `${direction === "next" ? "Next" : "Previous"} conflict details (${page + 1}/${pages.length}): ${conflict.text.split("\n")[0]}`;
        this.conflictControls.push({ id, label });
        const x = conflict.x + conflict.w - 52;
        this.chrome.addChild(new Graphics().roundRect(x, y, 44, 40, 4).fill(0x3d5c49));
        const text = new Text({ text: caption, style: { fill: "#ffffff", fontSize: 16 } });
        text.position.set(x + 14, y + 10); this.chrome.addChild(text);
        this.hits.push({ id, label, x, y, w: 44, h: 40, kind: "menu", band: "center" });
      }
    }

    // Preserve the original final layering above the conflict panels.
    this.chrome.addChild(prompt, promptText);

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

    if (social?.enabled && layout.chat) {
      await this.drawChatPanel(layout, observation, social, token);
    } else {
      this.clearChatInput();
    }
    if (token !== this.renderToken) return;

    const raceBySeat = new Map(observation.factions.map((faction) => [faction.seatId, faction.race]));
    const placed = [...layout.ownHand, ...layout.ownBoard, ...layout.opponents.flatMap((lane) => lane.board),
      ...layout.conflicts.flatMap(conflict => conflict.tokenCard ? [{card: conflict.tokenCard, x: conflict.x + 8, y: conflict.y + 6, w: 64, h: 64 * 510 / 356}] : [])];
    for (const entry of placed) {
      if (layout.legalViewRefs.has(entry.card.viewRef)) {
        const glow = new Graphics();
        glow.roundRect(entry.x - 3, entry.y - 3, entry.w + 6, entry.h + 6, 6).stroke({ width: 3, color: 0xf4e7c5, alpha: 0.95 });
        this.chrome.addChild(glow);
      }
      const face = await composeCard(
        matchCardFace(entry.card, catalog, raceBySeat.get(entry.card.controllerSeat) ?? null),
        entry.w,
        () => this.handlers.onRender?.(),
      );
      if (token !== this.renderToken) return;
      face.x = entry.x;
      face.y = entry.y;
      this.faces.addChild(face);
    }
    const paintDiscardTop = async (seatId: string, box: { x: number; y: number; w: number; h: number }) => {
      const pile = publicDiscardPile(observation, seatId);
      const top = pile.ordered || pile.knownTopCount ? pile.cards[0] : undefined;
      if (!top || box.w <= 0) return;
      const face = await composeCard(
        matchCardFace(top, catalog, raceBySeat.get(top.controllerSeat) ?? null),
        box.w,
        () => this.handlers.onRender?.(),
      );
      if (token !== this.renderToken) return;
      face.x = box.x;
      face.y = box.y;
      this.faces.addChild(face);
    };
    await paintDiscardTop(observation.recipient, layout.ownDiscard);
    for (const lane of layout.opponents) await paintDiscardTop(lane.seatId, lane.discard);
    if (token !== this.renderToken) return;
    this.drawTurnPrompt(width, height, observation, catalog);
    this.drawDiscardBrowser(width, height, observation);
    this.faces.addChild(graphics);
    this.handlers.onRender?.();
  }

  private clearPromptPreview(): void {
    this.dialoguePreviewToken++;
    for (const child of this.dialoguePreview.removeChildren()) child.destroy({ children: true });
    this.handlers.onRender?.();
  }

  private async previewPromptCard(ref: string, observation: SeatObservation, width: number, height: number, catalog: readonly OwnerCardFace[]): Promise<void> {
    this.clearPromptPreview();
    const token = this.dialoguePreviewToken;
    const inspected = observation.pending?.youAreChooser ? observation.pending.decision?.inspectionChoices?.map(choice => choice.card) ?? [] : [];
    const card = [...observation.cards, ...observation.hand, ...inspected, ...(observation.pending?.decision?.sourceCard ? [observation.pending.decision.sourceCard] : [])]
      .find(card => card.viewRef === ref && !card.hidden);
    if (!card) return;
    const face = matchCardFace(card, catalog, observation.factions.find(faction => faction.seatId === card.controllerSeat)?.race ?? null);
    const size = Math.min(320, width * 0.42, (height - 24) * 356 / 510);
    const node = await composeCard(face, size, () => this.handlers.onRender?.());
    if (token !== this.dialoguePreviewToken || this.root.destroyed) { node.destroy({ children: true }); return; }
    node.position.set(width - size - 12, (height - size * 510 / 356) / 2);
    this.dialoguePreview.addChild(node); this.handlers.onRender?.();
  }

  private drawTurnPrompt(width: number, height: number, observation: SeatObservation, catalog: readonly OwnerCardFace[] = []): void {
    this.stopTurnAttention();
    const prompt = turnActionPrompt(observation);
    this.currentPromptSource = prompt?.source;
    if (this.currentTurnPrompt !== prompt?.key) this.turnPromptPageIndex = 0;
    this.currentTurnPrompt = prompt?.key ?? "";
    this.turnPromptVisible = Boolean(prompt && prompt.key !== this.dismissedTurnPrompt &&
      (!prompt.startCollapsed || prompt.key === this.expandedTurnPrompt) && !this.browsingDiscardSeat);
    if (!prompt || this.browsingDiscardSeat) return;
    const board = { x: 0, y: this.resourcesBottom, w: width, h: height - this.resourcesBottom };
    if (!this.turnPromptVisible) {
      const rect = this.decisionDock.place(prompt.key, board, [...this.getCardRects(), ...this.hits.filter(hit => hit.band === "chrome")], prompt.commit ? 320 : 200);
      const showWidth = prompt.commit ? rect.w - 108 : rect.w;
      this.overlay.addChild(new Graphics().roundRect(rect.x, rect.y, rect.w, rect.h, 6).fill(0x1a3348));
      if (prompt.attention) this.drawTurnAttention({ ...rect, w: showWidth });
      const label = new Text({text: prompt.label ?? "Decision pending", style: {fill: "#f7f3ea", fontSize: 16}});
      label.anchor.set(0.5); label.position.set(rect.x + showWidth / 2, rect.y + rect.h / 2);
      this.overlay.addChild(label);
      this.hits.push({...rect, w: showWidth, id: "turn-prompt:show", label: prompt.label ?? "Decision pending", kind: "menu", band: "chrome"});
      if (prompt.commit) {
        const commitRect = {x:rect.x + rect.w - 100,y:rect.y,w:100,h:rect.h};
        const text = new Text({text:prompt.commit.label,style:{fill:prompt.commit.disabled?"#7c8994":"#f7f3ea",fontSize:16}});
        text.anchor.set(0.5); text.position.set(commitRect.x + 50, commitRect.y + commitRect.h / 2);
        this.overlay.addChild(text);
        if (!prompt.commit.disabled) this.hits.push({...commitRect,id:`action:${prompt.commit.id}`,label:prompt.commit.label,kind:"action",band:"chrome"});
      }
      return;
    }
    const page = turnPromptPage(prompt, board, this.turnPromptPageIndex);
    this.turnPromptPageIndex = page.page;
    const obstacles = [...this.getCardRects(), ...this.hits.filter(hit => hit.band === "chrome")];
    const rect = layoutTurnActionPrompt({x:0,y:0,w:width,h:height}, page.actions.length, obstacles, page.height);
    const panel = new Graphics().roundRect(rect.x, rect.y, rect.w, rect.h, 8)
      .fill(0x102018).stroke({ width: 2, color: 0xf5cf72 });
    this.overlay.addChild(panel);
    const title = new Text({ text: prompt.label ?? "Your decision", style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 18 } });
    title.position.set(rect.x + 12, rect.y + 14); this.overlay.addChild(title);
    const note = new Text({ text: prompt.question ?? "Choose an action.",
      style: { fill: "#c8d2c4", fontSize: 14, wordWrap: true, wordWrapWidth: rect.w - 24 } });
    note.position.set(rect.x + 12, rect.y + page.noteTop + 2); this.overlay.addChild(note);
    this.hits.push({ id: "turn-prompt:panel", ...rect, label: "Your decision", kind: "menu", band: "chrome" });
    const inspectionCards = prompt.inspectionCards ?? [];
    const cardLeft = (rect.w - inspectionCards.length * (page.cardWidth + 8) + 8) / 2;
    const token = this.renderToken;
    const drawFace = (card: PublicCard, x: number, y: number, w: number) => {
      const face = matchCardFace(card, catalog, observation.factions.find(faction => faction.seatId === card.controllerSeat)?.race ?? null);
      const tile = new Container();
      tile.eventMode = "none"; tile.position.set(x, y); this.overlay.addChild(tile);
      void composeCard(face, w, () => this.handlers.onRender?.()).then(node => {
        if (token !== this.renderToken || !tile.parent) { node.destroy({ children: true }); return; }
        tile.addChild(node); this.handlers.onRender?.();
      });
    };
    inspectionCards.forEach(({ viewRef, name }, index) => {
      const x = rect.x + cardLeft + index * (page.cardWidth + 8), y = rect.y + page.cardTop;
      this.hits.push({ id: `turn-prompt:review:${viewRef}`, label: `Inspect ${name}`, viewRef, kind: "menu", band: "chrome",
        x, y, w: page.cardWidth, h: page.cardHeight });
      const card = observation.cards.find(card => card.viewRef === viewRef && !card.hidden);
      if (card) drawFace(card, x, y, page.cardWidth);
    });
    const columns = page.columns, buttonWidth = (rect.w - 24 - (columns - 1) * 8) / columns;
    const controls: Array<{id:string;label:string;x:number;y:number;w:number;h:number;kind:"menu"|"action";disabled?:boolean}> = [
      { id: "turn-prompt:hide", label: "×", x: rect.x + rect.w - 48, y: rect.y + 4, w: 44, h: 40, kind: "menu" as const },
      ...(prompt.source ? [{ id: "turn-prompt:inspect", label: `${prompt.source.name} · Inspect`,
        x: rect.x + 12, y: rect.y + 44, w: rect.w - 24, h: page.sourceHeight, kind: "menu" as const }] : []),
      ...page.actions.map((action, index) => ({ id: `action:${action.id}`, label: action.label,
        x: rect.x + 12 + index % columns * (buttonWidth + 8), y: rect.y + page.top + Math.floor(index / columns) * page.rowHeight,
        w: buttonWidth, h: page.buttonHeight, kind: "action" as const })),
    ];
    if (prompt.commit) controls.push({ id: `action:${prompt.commit.id}`, label: prompt.commit.label,
      x: rect.x + 12, y: rect.y + rect.h - 48, w: rect.w - 24, h: 44, kind: "action", disabled: prompt.commit.disabled });
    if (page.pages > 1) {
      if (page.page > 0) controls.push({ id: "turn-prompt:previous", label: "Previous answers", x: rect.x + 12, y: rect.y + rect.h - 44 - page.commitHeight, w: (rect.w - 32) / 2, h: 40, kind: "menu" });
      if (page.page + 1 < page.pages) controls.push({ id: "turn-prompt:next", label: "More answers", x: rect.x + rect.w / 2 + 4, y: rect.y + rect.h - 44 - page.commitHeight, w: (rect.w - 32) / 2, h: 40, kind: "menu" });
    }
    for (const control of controls) {
      const appearance = decisionActionAppearance(control);
      if (!control.disabled) this.hits.push({ ...control, band: "chrome" });
      const action = page.actions.find(action => `action:${action.id}` === control.id);
      const selected = action?.selected;
      const background = new Graphics().roundRect(control.x, control.y, control.w, control.h, 6).fill(selected ? 0x355e44 : appearance.decline ? 0x38251e : 0x1a3348);
      if (appearance.decline) background.stroke({width: 2, color: 0xe8ad8a});
      this.overlay.addChild(background);
      if (control.disabled) background.alpha = 0.45;
      const ref = control.id === "turn-prompt:inspect" ? prompt.source?.viewRef : action?.viewRef;
      if (ref) {
        background.eventMode = "static";
        background.on("pointerenter", () => { void this.previewPromptCard(ref, observation, width, height, catalog); });
        background.on("pointerleave", () => this.clearPromptPreview());
      }
      const card = action?.showFace ? decisionChoiceCard(observation, action.id) : undefined;
      if (card) drawFace(card, control.x + 8, control.y + (control.h - page.faceHeight) / 2, page.faceWidth);
      const hasCheckbox = prompt.sustain && selected !== undefined;
      if (hasCheckbox) {
        const x = control.x + 12, y = control.y + (control.h - 22) / 2;
        const checkbox = new Graphics().roundRect(x, y, 22, 22, 3)
          .fill(selected ? 0xf5cf72 : 0x102018).stroke({ width: 1.5, color: selected ? 0xf5cf72 : 0xaabbb2 });
        if (selected) checkbox.moveTo(x + 5, y + 11).lineTo(x + 9, y + 15).lineTo(x + 17, y + 7)
          .stroke({ width: 2, color: 0x102018 });
        this.overlay.addChild(checkbox);
      }
      const textInset = hasCheckbox ? SUSTAIN_CHECKBOX_INSET : card ? page.faceWidth + 16 : 0;
      const text = new Text({ text: appearance.label,
        style: { fill: selected ? "#fff0b8" : appearance.decline ? "#ffe1cd" : control.id === "turn-prompt:inspect" ? "#f5cf72" : "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 16, wordWrap: true, wordWrapWidth: control.w - 16 - textInset } });
      text.anchor.set(hasCheckbox ? 0 : 0.5, 0.5);
      text.position.set(control.x + (hasCheckbox ? textInset : (control.w + textInset) / 2), control.y + control.h / 2);
      text.eventMode = "none";
      this.overlay.addChild(text);
    }
  }

  private drawDiscardBrowser(width: number, height: number, observation: SeatObservation): void {
    const seatId = this.browsingDiscardSeat;
    const faction = seatId ? observation.factions.find(seat => seat.seatId === seatId) : undefined;
    if (!seatId || !faction) {
      this.browsingDiscardSeat = null;
      return;
    }
    const pile = publicDiscardPile(observation, seatId);
    const layout = layoutDiscardBrowser(width, height, pile, seatId === observation.recipient ? "Your discard pile" : `${faction.displayName}'s discard pile`, this.discardPage);
    this.discardPage = layout.page;
    const dim = new Graphics();
    dim.rect(0, 0, width, height).fill({ color: 0x07110c, alpha: 0.72 });
    this.overlay.addChild(dim);
    const panel = new Graphics();
    panel.roundRect(layout.panel.x, layout.panel.y, layout.panel.w, layout.panel.h, 8).fill(0x102018).stroke({ width: 1, color: 0x8aa0b4 });
    this.overlay.addChild(panel);
    const title = new Text({
      text: layout.title,
      style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: 18, wordWrap: true, wordWrapWidth: layout.panel.w - 24 },
    });
    title.x = layout.panel.x + 12;
    title.y = layout.panel.y + 12;
    this.overlay.addChild(title);
    const note = new Text({
      text: layout.note,
      style: { fill: "#d7e0d4", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: layout.panel.w - 24 },
    });
    note.x = layout.panel.x + 12;
    note.y = layout.panel.y + 44;
    this.overlay.addChild(note);
    const paintControl = (control: { id: string; label: string; x: number; y: number; w: number; h: number; viewRef?: string }) => {
      const button = new Graphics();
      button.roundRect(control.x, control.y, control.w, control.h, 4).fill(0x3d5c49);
      this.overlay.addChild(button);
      const label = new Text({
        text: control.label,
        style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: Math.max(40, control.w - 16) },
      });
      label.x = control.x + 8;
      label.y = control.y + 10;
      this.overlay.addChild(label);
      this.hits.push({
        id: control.id,
        x: control.x,
        y: control.y,
        w: control.w,
        h: control.h,
        label: control.label,
        kind: control.viewRef ? "card" : "menu",
        band: "chrome",
        viewRef: control.viewRef,
        seatId,
      });
    };
    this.hits = [{ id: "discard:panel", x: layout.panel.x, y: layout.panel.y, w: layout.panel.w, h: layout.panel.h, label: layout.title, kind: "menu", band: "chrome" }];
    for (const row of layout.rows) paintControl(row);
    if (layout.previous) paintControl(layout.previous);
    if (layout.next) paintControl(layout.next);
    paintControl(layout.close);
  }

  private drawLabBar(width: number, inset: number, lab: TableLabView): void {
    const bar = new Graphics();
    bar.rect(0, 0, width, inset).fill({ color: 0x1a2420, alpha: 0.96 });
    this.chrome.addChild(bar);
    let x = 12;
    for (const seat of lab.seats) {
      const active = seat.seatId === lab.activeSeatId;
      const w = 148;
      this.hits.push({
        id: `lab:seat:${seat.seatId}`,
        x,
        y: 8,
        w,
        h: 32,
        label: seat.label,
        kind: "menu",
        band: "chrome",
      });
      const button = new Graphics();
      button.roundRect(x, 8, w, 32, 4).fill(active ? 0x5d7a52 : 0x3d5c49);
      this.chrome.addChild(button);
      const text = new Text({
        text: active ? `Viewing ${seat.label}` : `View ${seat.label}`,
        style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 13 },
      });
      text.x = x + 8;
      text.y = 14;
      this.chrome.addChild(text);
      x += w + 8;
    }
    const note = new Text({
      text: lab.note,
      style: {
        fill: "#f4e7c5",
        fontFamily: "Georgia, serif",
        fontSize: 13,
        wordWrap: true,
        wordWrapWidth: Math.max(80, width - x - 170),
      },
    });
    note.x = x;
    note.y = inset > 44 ? 44 : 14;
    this.chrome.addChild(note);
  }

  touchTarget(x: number, y: number): string | null {
    if(!this.browsingDiscardSeat && y>=this.resourcesTop && y<this.resourcesBottom)return "resources";
    const settings = this.hits.find(hit => hit.id === "menu:graphics");
    if (settings && x >= settings.x && y >= settings.y && x < settings.x + settings.w && y < settings.y + settings.h) return settings.id;
    return hitTable(this.hits, x, y)?.id ?? null;
  }

  handlePointer(x: number, y: number): void {
    if(!this.browsingDiscardSeat && y>=this.resourcesTop && y<this.resourcesBottom)return;
    const settings = this.hits.find(hit => hit.id === "menu:graphics");
    if (settings && x >= settings.x && y >= settings.y && x < settings.x + settings.w && y < settings.y + settings.h) {
      this.handlers.onGraphics?.(); return;
    }
    const hit = hitTable(this.hits, x, y);
    if (!hit) return;
    if (hit.id === "turn-prompt:show") { this.showTurnPrompt(); return; }
    if (hit.id === "turn-prompt:inspect") { this.inspectPromptSource(); return; }
    if (hit.id.startsWith("turn-prompt:review:") && hit.viewRef) {
      (this.handlers.onInspectSource ?? this.handlers.onInspect)(hit.viewRef);
      return;
    }
    if (hit.id === "turn-prompt:next" || hit.id === "turn-prompt:previous") {
      this.turnPromptPageIndex = Math.max(0, this.turnPromptPageIndex + (hit.id.endsWith(":next") ? 1 : -1));
      this.viewChanged(); return;
    }
    if (hit.id === "turn-prompt:hide") { this.hideTurnPrompt(); return; }
    if (hit.id === "turn-prompt:panel") return;
    if (hit.id.startsWith("conflict-page:")) { this.changeConflictPage(hit.id); return; }
    if (hit.id.startsWith("hand-page:")) { this.changeHandPage(hit.id); return; }
    if (hit.id === "action:local:actions:next" || hit.id === "action:local:actions:previous") {
      this.actionPage += hit.id.endsWith(":next") ? 1 : -1;
      this.redraw?.(); return;
    }
    if (hit.id === "discard:close") {
      this.closeDiscard();
      return;
    }
    if (hit.id === "discard:panel") return;
    if (hit.id === "discard:page:prev" || hit.id === "discard:page:next") {
      this.discardPage += hit.id.endsWith(":next") ? 1 : -1;
      this.redraw?.();
      return;
    }
    if (hit.id === "pile:own-discard" || hit.id.startsWith("pile:discard:")) {
      if (hit.seatId) this.openDiscard(hit.seatId);
      return;
    }
    if (hit.id === "menu:home") {
      this.handlers.onLeave();
      return;
    }
    if (hit.id.startsWith("lab:seat:")) {
      this.handlers.onLabSeat?.(hit.id.slice("lab:seat:".length));
      return;
    }
    if (hit.id.startsWith("chat:tab:")) {
      const channel = hit.id.slice("chat:tab:".length) as ChatChannelId;
      this.handlers.onChatChannel?.(channel);
      return;
    }
    if (hit.id === "chat:compose") {
      this.focusCompose();
      this.handlers.onChatComposeFocus?.();
      return;
    }
    if (hit.id === "chat:send") {
      const text = this.getComposeDraft().trim();
      if (text) {
        this.handlers.onChatSend?.(text);
        this.setComposeDraft("");
      }
      return;
    }
    if (hit.id === "chat:mic") {
      this.handlers.onMicToggle?.();
      return;
    }
    if (hit.kind === "seat" && hit.seatId && hit.id !== "seat:own") {
      this.handlers.onSeatChat?.(hit.seatId);
      return;
    }
    if (hit.kind === "action") {
      this.handlers.onAction(hit.id.slice("action:".length));
      return;
    }
    if (hit.kind === "conflict" && hit.viewRef) {
      this.handlers.onInspect(hit.viewRef);
      return;
    }
    if (hit.kind === "card" && hit.viewRef) {
      this.handlers.onInspect(hit.viewRef);
    }
  }

  dispose(): void {
    this.stopTurnAttention();
    this.renderToken += 1;
    this.redraw = null;
    this.actionContext = ""; this.actionPage = 0;
    this.clearChatInput();
    this.root.destroy({ children: true });
  }

  private stopTurnAttention(): void {
    if (this.turnAttentionFrame !== null) window.cancelAnimationFrame?.(this.turnAttentionFrame);
    this.turnAttentionFrame = null;
  }

  private drawTurnAttention(rect: { x: number; y: number; w: number; h: number }): void {
    const border = new Graphics();
    border.eventMode = "none";
    this.overlay.addChild(border);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const start = performance.now();
    const draw = (now: number) => {
      this.turnAttentionFrame = null;
      if (this.root.destroyed || border.destroyed || border.parent !== this.overlay) return;
      const style = actionMenuAttentionStyle(now - start, reduced);
      border.clear().roundRect(rect.x + 2, rect.y + 2, rect.w - 4, rect.h - 4, 6).stroke({ color: style.color, width: style.width });
      this.handlers.onRender?.();
      if (!reduced && window.requestAnimationFrame) this.turnAttentionFrame = window.requestAnimationFrame(draw);
    };
    draw(start);
  }

  private clearChatInput(): void {
    this.chatInput?.remove();
    this.chatInput = null;
  }

  /** Position the invisible chat input using the active canvas element. */
  positionChatInput(canvas: HTMLCanvasElement, screenW: number, screenH: number): void {
    const compose = this.layout?.chat?.compose;
    if (!compose) {
      this.clearChatInput();
      return;
    }
    const bounds = canvas.getBoundingClientRect();
    let input = this.chatInput;
    if (!input) {
      input = document.createElement("input");
      input.type = "text";
      input.maxLength = 280;
      input.setAttribute("aria-label", "Chat message");
      input.autocomplete = "off";
      input.style.position = "absolute";
      input.style.opacity = "0.01";
      input.style.border = "0";
      input.style.background = "transparent";
      input.style.color = "transparent";
      input.style.caretColor = "#f7f3ea";
      input.style.zIndex = "5";
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          const text = input!.value.trim();
          if (text) {
            this.handlers.onChatSend?.(text);
            input!.value = "";
            this.draft = "";
          }
        }
      });
      input.addEventListener("input", () => {
        this.draft = input!.value;
      });
      document.body.appendChild(input);
      this.chatInput = input;
    }
    input.value = this.draft;
    input.style.left = `${bounds.left + (compose.x / screenW) * bounds.width}px`;
    input.style.top = `${bounds.top + (compose.y / screenH) * bounds.height}px`;
    input.style.width = `${(compose.w / screenW) * bounds.width}px`;
    input.style.height = `${(compose.h / screenH) * bounds.height}px`;
  }

  private async drawSeatPanel(
    box: { x: number; y: number; w: number; h: number; label: string },
    fill: number,
    observation: SeatObservation,
    seatId: string,
    catalog: readonly OwnerCardFace[],
    speaking: boolean,
    token: number,
  ): Promise<void> {
    const panel = new Graphics();
    panel.roundRect(box.x, box.y, box.w, box.h, 8).fill(fill);
    this.chrome.addChild(panel);
    const iconSize = Math.min(48, box.h - 12);
    const face = ambassadorFaceForSeat(observation, seatId, catalog);
    const portrait = await loadAmbassadorPortrait(face, iconSize, () => this.handlers.onRender?.());
    if (token !== this.renderToken) return;
    portrait.x = box.x + 6;
    portrait.y = box.y + Math.round((box.h - iconSize) / 2);
    this.chrome.addChild(portrait);
    if (speaking) {
      const glow = new Graphics();
      glow.roundRect(portrait.x - 2, portrait.y - 2, iconSize + 4, iconSize + 4, 8).stroke({ width: 3, color: 0xf4e7c5, alpha: 0.95 });
      this.chrome.addChild(glow);
    }
    const label = new Text({
      text: box.label,
      style: {
        fill: "#f7f3ea",
        fontFamily: "Georgia, serif",
        fontSize: 12,
        wordWrap: true,
        wordWrapWidth: box.w - iconSize - 18,
      },
    });
    label.x = box.x + iconSize + 12;
    label.y = box.y + 8;
    this.chrome.addChild(label);
  }

  private async drawChatPanel(
    layout: TableLayoutModel,
    observation: SeatObservation,
    social: TableSocialView,
    token: number,
  ): Promise<void> {
    const chat = layout.chat!;
    const panel = new Graphics();
    panel.roundRect(chat.panel.x, chat.panel.y, chat.panel.w, chat.panel.h, 8).fill({ color: 0x15201a, alpha: 0.94 }).stroke({ width: 1, color: 0x3d5c49 });
    this.chrome.addChild(panel);

    for (const tab of chat.tabs) {
      const tabGfx = new Graphics();
      tabGfx.roundRect(tab.x, tab.y, tab.w, tab.h, 4).fill(tab.active ? 0x3d5c49 : 0x24352c);
      this.chrome.addChild(tabGfx);
      const tabLabel = new Text({
        text: tab.label,
        style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 12 },
      });
      tabLabel.x = tab.x + 8;
      tabLabel.y = tab.y + 6;
      this.chrome.addChild(tabLabel);
    }

    const visible = social.messages.filter((message) => {
      if (social.channel === "all") return message.channel === "all";
      if (message.channel === "all") return false;
      if (typeof message.channel === "object" && "dm" in message.channel) {
        const other = social.channel;
        return (
          (message.fromSeatId === observation.recipient && message.channel.dm === other) ||
          (message.fromSeatId === other && message.channel.dm === observation.recipient)
        );
      }
      return false;
    });
    const rowH = 28;
    const maxRows = Math.max(1, Math.floor(chat.messages.h / rowH));
    const rows = visible.slice(-maxRows);
    let rowY = chat.messages.y;
    for (const message of rows) {
      const face = ambassadorFaceForSeat(observation, message.fromSeatId, social.catalog);
      const icon = await loadAmbassadorPortrait(face, 22, () => this.handlers.onRender?.());
      if (token !== this.renderToken) return;
      icon.x = chat.messages.x;
      icon.y = rowY + 2;
      this.chrome.addChild(icon);
      const text = new Text({
        text: message.text,
        style: {
          fill: "#e8efe4",
          fontFamily: "Georgia, serif",
          fontSize: 12,
          wordWrap: true,
          wordWrapWidth: chat.messages.w - 30,
        },
      });
      text.x = chat.messages.x + 28;
      text.y = rowY + 4;
      this.chrome.addChild(text);
      rowY += rowH;
    }

    const composeBg = new Graphics();
    composeBg.roundRect(chat.compose.x, chat.compose.y, chat.compose.w, chat.compose.h, 4).fill(0x1b2a22).stroke({ width: 1, color: 0x3d5c49 });
    this.chrome.addChild(composeBg);
    const draftPreview = new Text({
      text: this.draft || "Message…",
      style: { fill: this.draft ? "#f7f3ea" : "#8a9a88", fontFamily: "Georgia, serif", fontSize: 12 },
    });
    draftPreview.x = chat.compose.x + 8;
    draftPreview.y = chat.compose.y + 8;
    this.chrome.addChild(draftPreview);

    const micLabel = social.micMuted ? "Mic off" : "Mic on";
    const micBg = new Graphics();
    micBg.roundRect(chat.mic.x, chat.mic.y, chat.mic.w, chat.mic.h, 4).fill(social.micMuted ? 0x5c3d3d : 0x3d5c49);
    this.chrome.addChild(micBg);
    const micText = new Text({
      text: micLabel,
      style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 11 },
    });
    micText.x = chat.mic.x + 8;
    micText.y = chat.mic.y + 8;
    this.chrome.addChild(micText);

    const sendBg = new Graphics();
    sendBg.roundRect(chat.send.x, chat.send.y, chat.send.w, chat.send.h, 4).fill(0x3d5c49);
    this.chrome.addChild(sendBg);
    const sendText = new Text({
      text: "Send",
      style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 12 },
    });
    sendText.x = chat.send.x + 10;
    sendText.y = chat.send.y + 8;
    this.chrome.addChild(sendText);

    const voiceHint = new Text({
      text: social.voiceStatus === "connected" ? "Voice on" : social.voiceStatus === "denied" ? "No mic" : social.voiceStatus === "connecting" ? "Voice…" : "",
      style: { fill: "#a8b8a4", fontFamily: "Georgia, serif", fontSize: 10 },
    });
    voiceHint.x = chat.panel.x + 10;
    voiceHint.y = chat.panel.y + chat.panel.h - 14;
    this.chrome.addChild(voiceHint);
  }
}
