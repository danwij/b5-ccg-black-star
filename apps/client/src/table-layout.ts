import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { publicDiscardPile } from "./discard-pile";
import { cardOptions, nonCardOptions } from "./choice-targeting";
import { actionReferencesCard, cardTargetOption, legalCardActions } from "./card-actions";
import { conflictPlaques } from "./conflict-briefing";
import { orderedHand } from "./hand-order";

export type TableBand =
  | "opponentHand"
  | "opponentBoard"
  | "center"
  | "ownBoard"
  | "ownHand"
  | "chrome"
  | "action";

/** Where a non-you seat sits relative to the local player. */
export type OpponentTableRole = "facing" | "left" | "right" | "far";

/**
 * Phase-2 practice uses the classic dual-band board (one opponent across the table).
 * Three-to-five player tables need a different presentation (side/far lanes or a focus seat);
 * those matches use `arrangement: "multi-pending"` until that UX is designed.
 */
export type TableArrangement = "duel" | "multi-pending";

export interface TableHitBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  kind: "card" | "menu" | "action" | "pile" | "seat" | "conflict";
  band: TableBand;
  viewRef?: string;
  seatId?: string;
}

export interface PlacedCard {
  card: PublicCard;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OpponentLane {
  seatId: string;
  role: OpponentTableRole;
  seat: { x: number; y: number; w: number; h: number; label: string };
  board: PlacedCard[];
  handBacks: Array<{ x: number; y: number; w: number; h: number; index: number }>;
  deck: { x: number; y: number; w: number; h: number; label: string };
  discard: { x: number; y: number; w: number; h: number; label: string };
}

export type ChatChannelId = "all" | string;

export interface TableSocialLayoutOpts {
  enabled: boolean;
  humans: Array<{ seatId: string; displayName: string }>;
  you: string | null;
  channel: ChatChannelId;
}

export interface ChatPanelLayout {
  panel: { x: number; y: number; w: number; h: number };
  tabs: Array<{ id: ChatChannelId; label: string; x: number; y: number; w: number; h: number; active: boolean }>;
  messages: { x: number; y: number; w: number; h: number };
  compose: { x: number; y: number; w: number; h: number };
  mic: { x: number; y: number; w: number; h: number; label: string };
  send: { x: number; y: number; w: number; h: number };
}

export interface TableLayoutModel {
  handPage?: number;
  handPages?: number;
  actionPage: number;
  actionPages: number;
  arrangement: TableArrangement;
  phone: boolean;
  cardW: number;
  cardH: number;
  hits: TableHitBox[];
  ownHand: PlacedCard[];
  ownBoard: PlacedCard[];
  /** All non-you seats. Duel has length 1 with role `facing`. */
  opponents: OpponentLane[];
  ownSeat: { x: number; y: number; w: number; h: number; label: string };
  ownDeck: { x: number; y: number; w: number; h: number; label: string };
  ownDiscard: { x: number; y: number; w: number; h: number; label: string };
  prompt: { x: number; y: number; w: number; h: number; text: string };
  /** One readable panel per initiated conflict, above the decision prompt. */
  conflicts: Array<{ id: string; x: number; y: number; w: number; h: number; text: string; highlighted: boolean; cardViewRef?: string; tokenCard?: PublicCard }>;
  /** Card viewRefs that are legal targets for the current decision. */
  legalViewRefs: Set<string>;
  /** optionId keyed by viewRef for tap-to-choose. */
  optionByViewRef: Map<string, string>;
  /** Convenience for duel renderers — facing opponent board, else empty. */
  opponentBoard: PlacedCard[];
  opponentHandBacks: Array<{ x: number; y: number; w: number; h: number; index: number }>;
  opponentSeat: { x: number; y: number; w: number; h: number; label: string };
  opponentDeck: { x: number; y: number; w: number; h: number; label: string };
  chat: ChatPanelLayout | null;
}

function influenceText(
  seat: { availableInfluence: number; influenceRating?: number; temporaryInfluence: number } | undefined,
  withRating: boolean,
): string {
  if (!seat) return withRating ? "Infl 0/0" : "Infl 0";
  const temp = seat.temporaryInfluence > 0 ? `+${seat.temporaryInfluence} temp` : "";
  if (!withRating) return `Infl ${seat.availableInfluence}${temp}`;
  return `Infl ${seat.availableInfluence}${temp}/${seat.influenceRating ?? 0}`;
}

function isBoardZone(zone: string): boolean {
  return zone === "innerCircle" || zone === "support";
}

function assignOpponentRoles(count: number): OpponentTableRole[] {
  if (count <= 1) return ["facing"];
  if (count === 2) return ["left", "right"];
  if (count === 3) return ["left", "facing", "right"];
  return ["left", "far", "facing", "right"].slice(0, count) as OpponentTableRole[];
}

export function pageTableActions(actions: Array<{ id: string; label: string }>, phone: boolean, requestedPage = 0) {
  const limit = phone ? 4 : 8;
  const size = actions.length > limit ? limit - 2 : limit;
  const pages = Math.max(1, Math.ceil(actions.length / size));
  const page = Math.max(0, Math.min(pages - 1, Math.floor(requestedPage)));
  const choices = actions.slice(page * size, (page + 1) * size);
  const options = [...choices];
  if (page > 0) options.push({ id: "local:actions:previous", label: "Previous choices" });
  if (page + 1 < pages) options.push({ id: "local:actions:next", label: "Next choices" });
  return { choices, options, page, pages };
}

function placeRow(cards: PublicCard[], y: number, maxVisible: number, width: number, margin: number, cardW: number, cardH: number, phone: boolean): PlacedCard[] {
  const visible = cards.slice(0, maxVisible);
  const gap = phone ? 6 : 10;
  const total = visible.length * cardW + Math.max(0, visible.length - 1) * gap;
  const startX = Math.max(margin + (phone ? 70 : 110), Math.round((width - total) / 2));
  return visible.map((card, index) => ({
    card,
    x: startX + index * (cardW + gap),
    y,
    w: cardW,
    h: cardH,
  }));
}

function handBacks(count: number, y: number, width: number, margin: number, cardW: number, cardH: number, phone: boolean, centerX?: number) {
  const backW = Math.round(cardW * 0.72);
  const backH = Math.round(cardH * 0.55);
  const backGap = 6;
  const visible = Math.min(count, phone ? 7 : 10);
  const backTotal = visible * backW + Math.max(0, visible - 1) * backGap;
  const origin = centerX ?? width / 2;
  const backStart = Math.max(margin + 8, Math.round(origin - backTotal / 2));
  return Array.from({ length: visible }, (_, index) => ({
    x: backStart + index * (backW + backGap),
    y,
    w: backW,
    h: backH,
    index,
  }));
}

/**
 * Match table geometry for the local seat.
 * Duel (exactly one opponent): Arena-style bands — opponent across, own board, own hand at bottom.
 * Multi-seat: provisional top dock of opponent seats only; full ring/side lanes are not designed yet.
 */
export function layoutMatchTable(
  width: number,
  height: number,
  observation: SeatObservation,
  social: TableSocialLayoutOpts | null = null,
  topInset = 0,
  actionPage = 0,
  cardActionsOnCards = false,
  selectedOpponent?: string,
  presentation: { handPage?: number; hideActionBar?: boolean } = {},
): TableLayoutModel {
  const phone = width < 900;
  const cardW = phone ? 72 : 96;
  const cardH = Math.round(cardW * (510 / 356));
  const you = observation.recipient;
  const ownFaction = observation.factions.find((faction) => faction.seatId === you);
  const allOthers = observation.factions.filter((faction) => faction.seatId !== you);
  const otherFactions = selectedOpponent ? [allOthers.find(f=>f.seatId===selectedOpponent)??allOthers[0]].filter((f): f is NonNullable<typeof f>=>Boolean(f)) : allOthers;
  const arrangement: TableArrangement = otherFactions.length <= 1 ? "duel" : "multi-pending";
  const roles = assignOpponentRoles(otherFactions.length);

  const decision = observation.pending?.youAreChooser ? observation.pending.decision : null;
  const allChromeActions = decision && observation.pending?.youAreChooser ? nonCardOptions(decision) : observation.legalActions.map(action => ({ id: action.id, label: action.label }));
  const chromeActions = cardActionsOnCards ? allChromeActions.filter(action =>
    ![...observation.hand, ...observation.cards].some(card => card.zone !== "discard" && actionReferencesCard(action.id, card.viewRef))) : allChromeActions;
  const pagedActions = pageTableActions(chromeActions, phone, actionPage);
  const discardPage = decision?.kind === "hand-discard" ? new Set(pagedActions.choices.map(option => option.id)) : null;
  const ownHandCards = orderedHand(observation.hand.filter((card) => !card.hidden && (!discardPage || discardPage.has(card.viewRef))));
  const conflictCardRefs = new Set((observation.conflicts ?? []).flatMap(conflict =>
    conflict.status === "initiated" && conflict.cardViewRef ? [conflict.cardViewRef] : []));
  const ownBoardCards = observation.cards.filter((card) => card.controllerSeat === you && isBoardZone(card.zone) && !card.hidden && !conflictCardRefs.has(card.viewRef));

  const margin = phone ? 10 : 16;
  const handCapacity = Math.max(1, Math.min(phone ? 6 : 10, Math.floor((width - margin * 2 - (phone ? 70 : 110) + (phone ? 6 : 10)) / (cardW + (phone ? 6 : 10)))));
  const handPages = Math.max(1, Math.ceil(ownHandCards.length / handCapacity));
  const handPage = Math.max(0, Math.min(handPages - 1, presentation.handPage ?? 0));
  const handY = height - cardH - margin;
  const ownBoardY = handY - cardH - (phone ? 12 : 18) - (handPages > 1 ? 48 : 0);
  const opponentHandY = margin + topInset;
  const opponentBoardY = opponentHandY + Math.round(cardH * 0.55) + (phone ? 10 : 14);
  const centerY = Math.round((ownBoardY + opponentBoardY + cardH) / 2) - 24;

  const ownHand = placeRow(ownHandCards.slice(handPage * handCapacity, (handPage + 1) * handCapacity), handY, handCapacity, width, margin, cardW, cardH, phone);
  // A live inspection shows those few revealed cards. A full archival deck has no pending choice, so the board stays in play.
  const inspecting = Boolean(observation.pending?.youAreChooser && observation.pending.decision?.kind === "hand-inspection");
  const revealed = (seatId: string) => inspecting
    ? observation.cards.filter(card => card.ownerSeat === seatId && (card.zone === "hand" || card.zone === "deck") && !card.hidden)
    : [];
  const shownDeck = revealed(you).filter(card => card.zone === "deck");
  const ownBoard = placeRow(shownDeck.length ? shownDeck : ownBoardCards, ownBoardY, phone ? 5 : 8, width, margin, cardW, cardH, phone);

  const seatW = phone ? 140 : 180;
  const seatH = 64;
  const pileW = phone ? 52 : 64;
  const pileH = Math.round(pileW * (510 / 356));
  const ownDeckCount = observation.deckCounts[you] ?? 0;
  const ownDiscardCount = publicDiscardPile(observation, you).count;

  const ownSeat = {
    x: margin,
    y: handY + Math.round(cardH * 0.15),
    w: seatW,
    h: seatH,
    label: `${ownFaction?.displayName ?? "You"} · ${influenceText(ownFaction, true)}`,
  };
  const ownDeck = {
    x: margin,
    y: ownBoardY + cardH - pileH,
    w: pileW,
    h: pileH,
    label: `Deck ${ownDeckCount}`,
  };
  const ownDiscard = {
    x: margin + pileW + 8,
    y: ownBoardY + cardH - pileH,
    w: pileW,
    h: pileH,
    label: `Discard ${ownDiscardCount}`,
  };

  const opponents: OpponentLane[] = [];

  if (arrangement === "duel" && otherFactions[0]) {
    const opponent = otherFactions[0];
    const boardCards = observation.cards.filter(
      (card) => card.controllerSeat === opponent.seatId && isBoardZone(card.zone) && !card.hidden && !conflictCardRefs.has(card.viewRef),
    );
    const handCount = observation.opponentHandCounts[opponent.seatId] ?? 0;
    const shownHand = revealed(opponent.seatId);
    opponents.push({
      seatId: opponent.seatId,
      role: "facing",
      seat: {
        x: margin,
        y: opponentHandY,
        w: seatW,
        h: seatH,
        label: `${opponent.displayName} · ${influenceText(opponent, true)}`,
      },
      board: placeRow(shownHand.length ? shownHand : boardCards, opponentBoardY, phone ? 5 : 8, width, margin, cardW, cardH, phone),
      handBacks: shownHand.length ? [] : handBacks(handCount, opponentHandY, width, margin, cardW, cardH, phone),
      deck: {
        x: width - margin - pileW,
        y: opponentBoardY,
        w: pileW,
        h: pileH,
        label: `Deck ${observation.deckCounts[opponent.seatId] ?? 0}`,
      },
      discard: {
        x: width - margin - pileW,
        y: opponentHandY,
        w: pileW,
        h: pileH,
        label: `Discard ${publicDiscardPile(observation, opponent.seatId).count}`,
      },
    });
  } else {
    // Provisional multi-seat dock: identity + hand count only. Do not stretch the duel mirror
    // across every opponent — board cards stay inspectable via a single compressed strip later.
    const dockH = seatH;
    const gap = 8;
    const dockW = Math.min(seatW, Math.floor((width - margin * 2 - gap * Math.max(0, otherFactions.length - 1)) / Math.max(1, otherFactions.length)));
    otherFactions.forEach((opponent, index) => {
      const handCount = observation.opponentHandCounts[opponent.seatId] ?? 0;
      const x = margin + index * (dockW + gap);
      const dockPileW = Math.min(pileW, Math.max(28, Math.floor((dockW - 4) / 2)));
      const dockPileH = Math.round(dockPileW * (510 / 356));
      opponents.push({
        seatId: opponent.seatId,
        role: roles[index] ?? "far",
        seat: {
          x,
          y: opponentHandY,
          w: dockW,
          h: dockH,
          label: `${opponent.displayName} · ${handCount} in hand · ${influenceText(opponent, false)}`,
        },
        board: placeRow(revealed(opponent.seatId),
          opponentHandY + dockH + 6 + pileH + 6, 3, width, margin,
          Math.round(Math.min(cardH, Math.max(64, centerY - (opponentHandY + dockH + 6 + pileH) - 12)) * 356 / 510),
          Math.min(cardH, Math.max(64, centerY - (opponentHandY + dockH + 6 + pileH) - 12)), phone),
        handBacks: [],
        deck: {
          x,
          y: opponentHandY + dockH + 6,
          w: dockPileW,
          h: dockPileH,
          label: `Deck ${observation.deckCounts[opponent.seatId] ?? 0}`,
        },
        discard: {
          x: x + dockPileW + 4,
          y: opponentHandY + dockH + 6,
          w: dockPileW,
          h: dockPileH,
          label: `Discard ${publicDiscardPile(observation, opponent.seatId).count}`,
        },
      });
    });
  }

  const facing = opponents.find((lane) => lane.role === "facing") ?? opponents[0];
  const sidePrompt = observation.pending?.youAreChooser && observation.pending.decision?.conflictId
    ? observation.pending.decision.prompt
    : null;
  const promptText = sidePrompt
    ?? (observation.pending?.youAreChooser
      ? observation.pending.decision?.kind === "hand-inspection" ? observation.pending.decision.prompt : observation.pending.publicPrompt
      : arrangement === "multi-pending"
        ? `Multi-seat table (${otherFactions.length} opponents) — provisional dock; dual-band layout is for 2-player.`
        : `${observation.phase} · turn ${observation.turn}${observation.activeSeat === you ? " · your action" : ""}`);
  const prompt = {
    x: phone ? margin : Math.round(width / 2 - 220),
    y: centerY,
    w: phone ? width - margin * 2 : 440,
    h: sidePrompt ? 88 : arrangement === "multi-pending" ? 64 : 48,
    text: promptText,
  };
  const plaques = conflictPlaques(observation);
  const conflictRowH = plaques.some(plaque => observation.conflicts.find(conflict => conflict.id === plaque.id)?.tokenCard) ? 116 : 96;
  const conflicts = plaques.map((plaque, index) => ({
    id: plaque.id,
    x: prompt.x,
    y: Math.max(margin, prompt.y - plaques.length * conflictRowH - 8) + index * conflictRowH,
    w: prompt.w,
    h: conflictRowH - 8,
    text: plaque.text,
    highlighted: plaque.highlighted,
    cardViewRef: plaque.cardViewRef,
    tokenCard: observation.conflicts.find(conflict => conflict.id === plaque.id)?.tokenCard,
  }));

  const hits: TableHitBox[] = [];
  hits.push({ id: "menu:home", x: width - 150 - pileW - 8, y: 12, w: 130, h: 36, label: "Game menu", kind: "menu", band: "chrome" });
  for (const conflict of conflicts) {
    hits.push({
      id: `conflict:${conflict.id}`,
      x: conflict.x,
      y: conflict.y,
      w: conflict.w,
      h: conflict.h,
      label: conflict.text,
      kind: "conflict",
      band: "center",
      viewRef: conflict.cardViewRef,
    });
  }
  hits.push({ id: "seat:own", ...ownSeat, kind: "seat", band: "chrome", seatId: you });
  hits.push({ id: "pile:own-deck", ...ownDeck, kind: "pile", band: "chrome" });
  hits.push({ id: "pile:own-discard", ...ownDiscard, kind: "pile", band: "chrome", seatId: you });

  for (const lane of opponents) {
    hits.push({
      id: `seat:${lane.seatId}`,
      ...lane.seat,
      kind: "seat",
      band: "chrome",
      seatId: lane.seatId,
    });
    hits.push({
      id: `pile:deck:${lane.seatId}`,
      ...lane.deck,
      kind: "pile",
      band: "chrome",
      seatId: lane.seatId,
    });
    hits.push({
      id: `pile:discard:${lane.seatId}`,
      ...lane.discard,
      kind: "pile",
      band: "chrome",
      seatId: lane.seatId,
    });
    for (const entry of lane.board) {
      hits.push({
        id: `card:${entry.card.viewRef}`,
        x: entry.x,
        y: entry.y,
        w: entry.w,
        h: entry.h,
        label: entry.card.name ?? "Card",
        kind: "card",
        band: "opponentBoard",
        viewRef: entry.card.viewRef,
        seatId: lane.seatId,
      });
    }
  }

  for (const entry of ownHand) {
    hits.push({
      id: `card:${entry.card.viewRef}`,
      x: entry.x,
      y: entry.y,
      w: entry.w,
      h: entry.h,
      label: entry.card.name ?? "Card",
      kind: "card",
      band: "ownHand",
      viewRef: entry.card.viewRef,
      seatId: you,
    });
  }
  for (const entry of ownBoard) {
    hits.push({
      id: `card:${entry.card.viewRef}`,
      x: entry.x,
      y: entry.y,
      w: entry.w,
      h: entry.h,
      label: entry.card.name ?? "Card",
      kind: "card",
      band: "ownBoard",
      viewRef: entry.card.viewRef,
      seatId: you,
    });
  }

  const targeted = cardOptions(decision);
  const legalViewRefs = new Set(targeted.map((entry) => entry.viewRef));
  for (const card of [...observation.cards, ...observation.hand]) {
    if (cardTargetOption(observation, card.viewRef) || legalCardActions(observation, card.viewRef).length) legalViewRefs.add(card.viewRef);
  }
  const optionByViewRef = new Map(targeted.map((entry) => [entry.viewRef, entry.optionId]));
  (presentation.hideActionBar ? [] : pagedActions.options).forEach((action, index) => {
    hits.push({
      id: `action:${action.id}`,
      x: phone ? margin : width - 320,
      y: phone ? ownBoardY - 52 - index * 44 : 96 + index * 48,
      w: phone ? width - margin * 2 : 290,
      h: 40,
      label: action.label,
      kind: "action",
      band: "action",
    });
  });

  if (handPages > 1) {
    const w = (width - margin * 2 - 8) / 2;
    if (handPage > 0) hits.push({id:"hand-page:previous",label:`Previous hand cards (${handPage}/${handPages})`,x:margin,y:handY-48,w,h:44,kind:"action",band:"chrome"});
    if (handPage + 1 < handPages) hits.push({id:"hand-page:next",label:`Next hand cards (${handPage+2}/${handPages})`,x:margin+w+8,y:handY-48,w,h:44,kind:"action",band:"chrome"});
  }

  const emptySeat = { x: 0, y: 0, w: 0, h: 0, label: "" };
  const emptyPile = { x: 0, y: 0, w: 0, h: 0, label: "" };

  let chat: ChatPanelLayout | null = null;
  if (social?.enabled) {
    const chatW = phone ? Math.min(width - margin * 2, 320) : 280;
    const chatH = phone ? 160 : 220;
    const chatX = phone ? margin : width - margin - chatW;
    const chatY = phone ? Math.max(margin + 44, centerY - 40) : Math.max(margin + 52, centerY - 80);
    const tabH = 28;
    const tabY = chatY + 8;
    const others = social.humans.filter((seat) => seat.seatId !== social.you);
    const tabs: ChatPanelLayout["tabs"] = [
      {
        id: "all",
        label: "All",
        x: chatX + 8,
        y: tabY,
        w: 52,
        h: tabH,
        active: social.channel === "all",
      },
      ...others.map((seat, index) => {
        const tw = Math.min(100, Math.floor((chatW - 72) / Math.max(1, others.length)));
        return {
          id: seat.seatId,
          label: seat.displayName.slice(0, 10),
          x: chatX + 68 + index * (tw + 4),
          y: tabY,
          w: tw,
          h: tabH,
          active: social.channel === seat.seatId,
        };
      }),
    ];
    const composeH = 32;
    const micW = 72;
    const sendW = 56;
    const composeY = chatY + chatH - composeH - 8;
    const messages = {
      x: chatX + 8,
      y: tabY + tabH + 8,
      w: chatW - 16,
      h: composeY - (tabY + tabH + 16),
    };
    const compose = {
      x: chatX + 8,
      y: composeY,
      w: chatW - 16 - micW - sendW - 12,
      h: composeH,
    };
    const mic = {
      x: compose.x + compose.w + 6,
      y: composeY,
      w: micW,
      h: composeH,
      label: "Mic",
    };
    const send = {
      x: mic.x + mic.w + 6,
      y: composeY,
      w: sendW,
      h: composeH,
    };
    chat = { panel: { x: chatX, y: chatY, w: chatW, h: chatH }, tabs, messages, compose, mic, send };
    for (const tab of tabs) {
      hits.push({
        id: `chat:tab:${tab.id}`,
        x: tab.x,
        y: tab.y,
        w: tab.w,
        h: tab.h,
        label: tab.label,
        kind: "menu",
        band: "chrome",
        seatId: tab.id === "all" ? undefined : tab.id,
      });
    }
    hits.push({
      id: "chat:compose",
      ...compose,
      label: "Chat message",
      kind: "menu",
      band: "chrome",
    });
    hits.push({
      id: "chat:mic",
      x: mic.x,
      y: mic.y,
      w: mic.w,
      h: mic.h,
      label: mic.label,
      kind: "menu",
      band: "chrome",
    });
    hits.push({
      id: "chat:send",
      ...send,
      label: "Send",
      kind: "menu",
      band: "chrome",
    });
  }

  return {
    handPage,
    handPages,
    actionPage: pagedActions.page,
    actionPages: pagedActions.pages,
    arrangement,
    phone,
    cardW,
    cardH,
    hits,
    ownHand,
    ownBoard,
    opponents,
    ownSeat,
    ownDeck,
    ownDiscard,
    prompt,
    conflicts,
    legalViewRefs,
    optionByViewRef,
    opponentBoard: facing?.board ?? [],
    opponentHandBacks: facing?.handBacks ?? [],
    opponentSeat: facing?.seat ?? emptySeat,
    opponentDeck: facing?.deck ?? emptyPile,
    chat,
  };
}

export function hitTable(hits: readonly TableHitBox[], x: number, y: number): TableHitBox | null {
  for (let index = hits.length - 1; index >= 0; index -= 1) {
    const hit = hits[index];
    if (x >= hit.x && y >= hit.y && x <= hit.x + hit.w && y <= hit.y + hit.h) return hit;
  }
  return null;
}
