import type { SeatObservation } from "@b5/rules-api";
import { actionReferencesCard, cardTargetOption } from "./card-actions";
import { sortDecisionCardChoices } from "./decision-card-choices";
import { choiceIsSelected } from "./choice-selection";
import { CONFLICT_DETAILS_PREFIX } from "./conflict-briefing";

/** Preserve the authorized label and command; add a visual cue only to refusals. */
export function decisionActionAppearance(action: { id: string; label: string }) {
  const label = action.label.replace(/^× /, "");
  const decline = action.id.replace(/^(?:legal|action):/, "") === "decline" || /^decline\b/i.test(label);
  return { decline, label: decline ? `× ${label}` : action.label };
}

export interface TurnActionPrompt {
  /** Stable decision identity; content can refresh without reopening a hidden panel. */
  key: string;
  /** Changes when the displayed question or available answers change. */
  contentKey?: string;
  compact?: boolean;
  sustain?: boolean;
  startCollapsed?: boolean;
  /** The local player has a routine action opportunity. */
  attention?: boolean;
  label?: string;
  question?: string;
  source?: { viewRef: string; name: string };
  inspectionCards?: Array<{ viewRef: string; name: string }>;
  actions: Array<{ id: string; label: string; viewRef?: string; showFace?: boolean; selected?: boolean }>;
  commit?: { id: string; label: string; disabled: boolean };
}

/** Only offer actions already authorized by the current recipient's projection. */
export function turnActionPrompt(observation: SeatObservation): TurnActionPrompt | null {
  const pending = observation.pending;
  if (pending && !pending.youAreChooser) return null;
  const decision = pending?.decision;
  const sustain = decision?.kind === "sustain";
  const routine = decision?.kind === "action" || decision?.kind === "mercenary-action";
  const sourceRef = decision?.sourceCardRef ?? decision?.sourceRef;
  const sourceCard = sourceRef ? [...(observation.cards ?? []), ...(observation.hand ?? []), ...(decision?.sourceCard ? [decision.sourceCard] : [])]
    .find(card => card.viewRef === sourceRef && !card.hidden) : undefined;
  const sourceName = decision?.sourceCardName ?? sourceCard?.name;
  const source = sourceCard && sourceName ? { viewRef: sourceCard.viewRef, name: sourceName } : undefined;
  const text = decision?.prompt ?? pending?.publicPrompt;
  const question = !source && sourceName && text ? `${sourceName}: ${text}` : text;
  const selection = observation.legalActions.some(action => action.id.startsWith("local:selection:toggle:"));
  const confirm = observation.legalActions.find(action => action.id === "local:selection:confirm");
  const commit = selection ? { id: "local:selection:confirm", label: sustain ? confirm?.label ?? "Confirm sustain" : "Commit", disabled: !confirm } : undefined;
  const offered = observation.legalActions
    .filter(action => !commit || action.id !== commit.id)
    .filter(action => !routine || ![...(observation.cards ?? []), ...(observation.hand ?? [])].some(card =>
      !card.hidden && card.zone !== "discard" && card.zone !== "deck" && actionReferencesCard(action.id, card.viewRef)))
    .filter(action => (decision?.kind !== "hand-discard" && decision?.kind !== "discard") || !observation.hand.some(card => action.id === card.viewRef || action.id === `discard:${card.viewRef}`))
    .map(({ id, label }) => ({ id, label, ...(id.startsWith("local:selection:toggle:") ? {selected:choiceIsSelected(observation,id)} : {}) }));
  const hasConflictDetails = offered.some(action => action.id.startsWith(CONFLICT_DETAILS_PREFIX));
  const inspectedChoices = pending?.youAreChooser ? decision?.inspectionChoices : undefined;
  const actions = inspectedChoices?.length ? offered.map(action => {
    const card = inspectedChoices.find(choice => choice.optionId === action.id)?.card;
    return card && !card.hidden ? { ...action, viewRef: card.viewRef, showFace: true } : action;
  }) : hasConflictDetails ? offered : sortDecisionCardChoices(observation, offered);
  if (!actions.length) return null;
  const cards = [...(observation.cards ?? []), ...(observation.hand ?? []),
    ...(observation.conflicts ?? []).flatMap(conflict => conflict.tokenCard ? [conflict.tokenCard] : [])];
  const inspectionCards = decision?.kind === "hand-inspection" ? decision.inspectionCardRefs?.flatMap(viewRef => {
    const card = cards.find(card => card.viewRef === viewRef && !card.hidden);
    return card ? [{ viewRef, name: card.name ?? "Card" }] : [];
  }) : undefined;
  // A compact pending control keeps all answers available, including prices and declines.
  // Do not auto-answer even when only one legal option exists.
  const boardFirst = !hasConflictDetails && (decision?.kind === "target" || decision?.kind === "sponsor-pick") &&
    cards.some(card => !card.hidden && card.zone !== "deck" && card.zone !== "discard" && cardTargetOption(observation, card.viewRef));
  const compact = !sustain && (routine || boardFirst || Boolean(decision?.optional && decision.min === 1 && decision.max === 1 && actions.length <= 3));
  const label = sustain ? "Sustain actions" : decision?.kind === "sponsor-pick" ? "Choose sponsor" :
    decision?.kind === "action" || decision?.kind === "mercenary-action" ? "Your action" :
    decision?.kind === "target" ? "Choose target" : "Decision pending";
  return { key: JSON.stringify([observation.recipient, pending?.decisionId ?? observation.version]),
    contentKey: JSON.stringify([source, question, actions, commit, inspectionCards]), compact, ...(sustain ? { sustain } : {}),
    startCollapsed: routine || boardFirst, attention: routine,
    label, source, question, actions, ...(inspectionCards?.length ? { inspectionCards } : {}), ...(commit ? { commit } : {}) };
}

/** A slow gold pulse keeps the collapsed action control discoverable. */
export function actionMenuAttentionStyle(elapsedMs: number, reducedMotion: boolean) {
  const wave = reducedMotion ? 0.65 : (1 - Math.cos(elapsedMs * Math.PI / 900)) / 2;
  const rgb = [Math.round(205 + wave * 50), Math.round(153 + wave * 66), Math.round(47 + wave * 82)];
  return { color: `#${rgb.map(value => value.toString(16).padStart(2, "0")).join("")}`, width: 2.5 + wave * 1.5 };
}

/** Bound dense choices to the available board; both renderers use the same pages. */
export const SUSTAIN_CHECKBOX_INSET = 46;

export function turnPromptPage(prompt: TurnActionPrompt, board: PromptRect, requestedPage = 0) {
  const width = Math.min(360, Math.max(1, board.w - 24));
  const question = prompt.commit ? prompt.question?.replace(/\b\d+ selected\b/g, "000 selected") : prompt.question;
  const noteHeight = question
    ? Math.max(44, Math.ceil(question.length / Math.max(1, Math.floor((width - 24) / 8))) * 18 + 8) : 44;
  const sourceHeight = prompt.source ? Math.max(44, Math.ceil((prompt.source.name.length + 10) / Math.max(1, Math.floor((width - 48) / 9))) * 20 + 12) : 0;
  const noteTop = 44 + sourceHeight;
  const cardTop = noteTop + 4 + noteHeight;
  const cardCount = prompt.inspectionCards?.length ?? 0;
  const cardWidth = cardCount ? Math.max(1, Math.min(96, Math.floor((width - 24 - (cardCount - 1) * 8) / cardCount))) : 0;
  const cardHeight = Math.round(cardWidth * 510 / 356);
  const top = cardTop + (cardCount ? cardHeight + 8 : 0);
  // Long answers need the full panel width, with enough height for wrapped text.
  const faceWidth = prompt.actions.some(action => action.showFace) ? 56 : 0;
  const faceHeight = Math.round(faceWidth * 510 / 356);
  const columns = prompt.sustain || faceWidth || prompt.actions.some(action => action.label.length > 48) ? 1 : Math.min(2, prompt.actions.length);
  const buttonWidth = (width - 24 - (columns - 1) * 8) / columns;
  const lines = (label: string, face: boolean | undefined) => {
    const inset = prompt.sustain ? SUSTAIN_CHECKBOX_INSET : face ? faceWidth + 16 : 0;
    const charactersPerLine = Math.max(1, Math.floor((buttonWidth - 24 - inset) / 9));
    return label.split("\n").reduce((total, line) => {
      let count = 1, used = 0;
      for (const word of line.split(/\s+/)) {
        if (used && used + 1 + word.length > charactersPerLine) { count++; used = 0; }
        used += (used ? 1 : 0) + word.length;
      }
      return total + count;
    }, 0);
  };
  const buttonHeight = Math.max(60, faceHeight + 16, ...prompt.actions.map(action => lines(decisionActionAppearance(action).label, action.showFace) * 20 + 16));
  const rowHeight = buttonHeight + 4;
  const commitHeight = prompt.commit ? 48 : 0;
  const rows = Math.max(1, Math.floor((board.h - 24 - top - 44 - commitHeight) / rowHeight));
  const size = rows * columns;
  const pages = Math.ceil(prompt.actions.length / size);
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  return { actions: prompt.actions.slice(page * size, (page + 1) * size), page, pages, noteHeight, noteTop, sourceHeight, cardTop, cardWidth, cardHeight, faceWidth, faceHeight, top, columns, buttonHeight, rowHeight,
    commitHeight, height: top + Math.ceil(Math.min(size, prompt.actions.length) / columns) * rowHeight + (pages > 1 ? 44 : 8) + commitHeight };
}

export interface PromptRect { x: number; y: number; w: number; h: number }

/** Keep a decision dock stable while cards move; reconsider on resize or a new decision. */
export class DecisionDockPlacement {
  private decision = "";
  private positions = new Map<string, PromptRect>();
  place(decision: string, board: PromptRect, obstacles: readonly PromptRect[], width = 200, height = 44): PromptRect {
    if (decision !== this.decision) {this.decision = decision; this.positions.clear();}
    const key = JSON.stringify([board, width, height]);
    let rect = this.positions.get(key);
    if (!rect) {rect = layoutDecisionDock(board, obstacles, width, height); this.positions.set(key, rect);}
    return {...rect};
  }
}

/** Prefer a free lower edge; fall back to the least occupied edge on dense tables. */
export function layoutDecisionDock(board: PromptRect, obstacles: readonly PromptRect[] = [], width = 200, height = 44): PromptRect {
  const w = Math.min(width, Math.max(1, board.w - 24)), h = Math.min(height, board.h);
  const left = board.x + Math.min(12, Math.max(0, board.w - w) / 2);
  const right = board.x + board.w - w - Math.min(12, Math.max(0, board.w - w) / 2);
  const bottom = board.y + Math.max(0, board.h - h - 8), top = board.y + Math.min(8, Math.max(0, board.h - h));
  const candidates = [{x:right,y:bottom,w,h},{x:left,y:bottom,w,h},{x:right,y:top,w,h},{x:left,y:top,w,h}];
  const overlap = (rect: PromptRect) => obstacles.reduce((sum, other) => sum +
    Math.max(0, Math.min(rect.x + rect.w, other.x + other.w) - Math.max(rect.x, other.x)) *
    Math.max(0, Math.min(rect.y + rect.h, other.y + other.h) - Math.max(rect.y, other.y)), 0);
  return candidates.reduce((best, rect) => overlap(rect) < overlap(best) ? rect : best);
}

/** Center decisions in the usable board. Renderers reserve persistent chrome separately.
 * Cards may remain underneath; Hide decision gives access without answering it.
 */
export function layoutTurnActionPrompt(board: PromptRect, count: number, _obstacles: readonly PromptRect[] = [], height?: number): PromptRect {
  const w = Math.min(360, Math.max(1, board.w - 24));
  const h = height ?? 100 + Math.ceil(count / 2) * 52;
  return {x: board.x + (board.w - w) / 2, y: Math.max(board.y + 12, board.y + (board.h - h) / 2), w, h};
}
