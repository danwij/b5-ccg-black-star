import type { SeatObservation } from "@b5/rules-api";

export interface TurnActionPrompt {
  key: string;
  question?: string;
  source?: { viewRef: string; name: string };
  actions: Array<{ id: string; label: string }>;
}

/** Only offer actions already authorized by the current recipient's projection. */
export function turnActionPrompt(observation: SeatObservation): TurnActionPrompt | null {
  const pending = observation.pending;
  if (pending && !pending.youAreChooser) return null;
  const decision = pending?.decision;
  const sourceRef = decision?.sourceCardRef ?? decision?.sourceRef;
  const sourceCard = sourceRef ? [...(observation.cards ?? []), ...(observation.hand ?? []), ...(decision?.sourceCard ? [decision.sourceCard] : [])]
    .find(card => card.viewRef === sourceRef && !card.hidden) : undefined;
  const sourceName = decision?.sourceCardName ?? sourceCard?.name;
  const source = sourceCard && sourceName ? { viewRef: sourceCard.viewRef, name: sourceName } : undefined;
  const text = decision?.prompt ?? pending?.publicPrompt;
  const question = !source && sourceName && text ? `${sourceName}: ${text}` : text;
  const actions = observation.legalActions.filter(action => pending?.youAreChooser || /^(continue|pass)\b/i.test(action.label))
    .map(({ id, label }) => ({ id, label }));
  if (!actions.length) return null;
  return { key: JSON.stringify([observation.recipient, observation.version, pending?.decisionId, source, question, actions]), source, question, actions };
}

/** Bound dense choices to the available board; both renderers use the same pages. */
export function turnPromptPage(prompt: TurnActionPrompt, board: PromptRect, requestedPage = 0) {
  const width = Math.min(360, Math.max(1, board.w - 24));
  const noteHeight = prompt.question
    ? Math.max(44, Math.ceil(prompt.question.length / Math.max(1, Math.floor((width - 24) / 8))) * 18 + 8) : 44;
  const sourceHeight = prompt.source ? Math.max(44, Math.ceil((prompt.source.name.length + 10) / Math.max(1, Math.floor((width - 48) / 9))) * 20 + 12) : 0;
  const noteTop = 44 + sourceHeight;
  const top = noteTop + 4 + noteHeight;
  // Long answers need the full panel width, with enough height for wrapped text.
  const columns = prompt.actions.some(action => action.label.length > 48) ? 1 : Math.min(2, prompt.actions.length);
  const buttonWidth = (width - 24 - (columns - 1) * 8) / columns;
  const charactersPerLine = Math.max(1, Math.floor((buttonWidth - 24) / 9));
  const lines = (label: string) => {
    let count = 1, used = 0;
    for (const word of label.split(/\s+/)) {
      if (used && used + 1 + word.length > charactersPerLine) { count++; used = 0; }
      used += (used ? 1 : 0) + word.length;
    }
    return count;
  };
  const buttonHeight = Math.max(60, ...prompt.actions.map(action => lines(action.label) * 20 + 16));
  const rowHeight = buttonHeight + 4;
  const rows = Math.max(1, Math.floor((board.h - 24 - top - 44) / rowHeight));
  const size = rows * columns;
  const pages = Math.ceil(prompt.actions.length / size);
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  return { actions: prompt.actions.slice(page * size, (page + 1) * size), page, pages, noteHeight, noteTop, sourceHeight, top, columns, buttonHeight, rowHeight,
    height: top + Math.ceil(Math.min(size, prompt.actions.length) / columns) * rowHeight + (pages > 1 ? 44 : 8) };
}

export interface PromptRect { x: number; y: number; w: number; h: number }

/** Prefer open board space. The prompt has no full-screen input shield. */
export function layoutTurnActionPrompt(board: PromptRect, count: number, obstacles: readonly PromptRect[] = [], height?: number): PromptRect {
  const w = Math.min(360, Math.max(1, board.w - 24));
  const h = height ?? 100 + Math.ceil(count / 2) * 52;
  const left = board.x + 12, right = board.x + board.w - w - 12;
  const top = board.y + 12, bottom = Math.max(top, board.y + board.h - h - 12);
  const candidates = [
    { x: right, y: top, w, h }, { x: left, y: top, w, h },
    { x: right, y: bottom, w, h }, { x: left, y: bottom, w, h },
  ];
  const overlap = (rect: PromptRect) => obstacles.reduce((sum, other) => sum
    + Math.max(0, Math.min(rect.x + rect.w, other.x + other.w) - Math.max(rect.x, other.x))
    * Math.max(0, Math.min(rect.y + rect.h, other.y + other.h) - Math.max(rect.y, other.y)), 0);
  return candidates.reduce((best, rect) => overlap(rect) < overlap(best) ? rect : best);
}
