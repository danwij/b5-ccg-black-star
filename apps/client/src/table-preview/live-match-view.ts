import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { SeatObservation } from "@b5/rules-api";
import type { TableLabView } from "../table-screen";
import { graphicsLabel, type TableGraphics } from "../table-graphics";
import { matchPresentation } from "./match-presentation";
import type { LiveTableView, PreviewAction } from "./table-preview-screen";
import { cardOptions, optionViewRef } from "../choice-targeting";
import { livePlacements } from "./live-placement";
import { actionReferencesCard, cardTargetOption, legalCardActions } from "../card-actions";
import { decisionFocus } from "./decision-focus";
import { conflictPlaques } from "../conflict-briefing";
import { discardPileViews } from "../discard-pile";
import { matchResult } from "../match-result";
import { ACTION_MENU, turnActionPrompt } from "../turn-action-prompt";
import { conflictTokenCards } from "../conflict-tokens";

export function liveMatchView(observation: SeatObservation, catalog: readonly OwnerCardFace[], status: string,
  quality: TableGraphics, lab: TableLabView | null,
  opponentSeat: string | undefined, onAction: (id: string) => void, onCard: (id: string) => void): LiveTableView {
  const lines = [`Turn ${observation.turn} · ${observation.phase} · ${observation.substep}`,
    matchResult(observation)?.announcement ?? observation.pending?.publicPrompt ?? "Waiting for the next decision.", status];
  for (const seat of observation.factions) {
    lines.push(`${seat.displayName}${seat.seatId === observation.recipient ? " (you)" : ""}: influence ${seat.availableInfluence}/${seat.influenceRating}, applied ${seat.appliedInfluence}, temporary ${seat.temporaryInfluence}, power ${seat.power}, unrest ${seat.unrest}. Deck ${observation.deckCounts[seat.seatId] ?? 0}, discard ${observation.discardCounts[seat.seatId] ?? 0}, hand ${seat.seatId === observation.recipient ? observation.hand.length : observation.opponentHandCounts[seat.seatId] ?? 0}`);
  }
  for (const plaque of conflictPlaques(observation)) lines.push(plaque.text);
  const presentation = matchPresentation(observation, catalog, opponentSeat);
  if (presentation.diplomaticStates) lines.push(presentation.diplomaticStates);
  const actions: PreviewAction[] = [];
  const add = (id: string, label: string) => actions.push({ id, label, disabled: false });
  add("graphics", `Graphics: ${graphicsLabel(quality)}`);
  add("leave", "Game menu");
  const conflicts = conflictPlaques(observation);
  for (const conflict of conflicts) if (conflict.cardViewRef)
    add(`conflict-info:${conflict.cardViewRef}`, `Conflict details: ${conflict.text.split("\n")[0]}`);
  const cards = new Map([...observation.cards, ...observation.hand, ...conflictTokenCards(observation)].map(card => [card.viewRef, card]));
  // Discards can be awaiting an order and therefore have no selectable table mesh.
  // Keep their rule choices in the action menu even when they reference a card.
  const tableCards = [...cards.values()].filter(card => card.zone !== "discard");
  // Card commands and target choices live on the cards, not in the table menu.
  for (const action of observation.legalActions) {
    const onCard = tableCards.some(card => actionReferencesCard(action.id, card.viewRef) || cardTargetOption(observation, card.viewRef) === action.id);
    if (!onCard) add(`legal:${action.id}`, action.label);
  }
  if (observation.factions.length > 2) for (const seat of observation.factions.filter(seat => seat.seatId !== observation.recipient))
    add(`opponent:${seat.seatId}`, `View opponent: ${seat.displayName}${seat.seatId === opponentSeat ? " (shown)" : ""}`);
  if (lab) for (const seat of lab.seats) add(`lab:${seat.seatId}`, `${seat.seatId === lab.activeSeatId ? "Viewing" : "View as"} ${seat.label}`);
  const commandPrompt = turnActionPrompt(observation);
  for (const action of commandPrompt?.actions ?? []) if (action.id.startsWith(ACTION_MENU))
    add(`legal:${action.id}`, [action.label, action.detail].filter(Boolean).join(". "));
  const summary = [lines[0], observation.pending?.youAreChooser && commandPrompt ? "" :
    observation.pending?.decision?.prompt ?? lines[1],
    ...conflicts.map(conflict => `${[conflict.text.split("\n")[0], conflict.initiator, conflict.target].filter(Boolean).join(" · ")}\n${conflict.tally}`)].filter(Boolean).join("\n\n");
  return { observation, presentation, summary, status: lines.filter(Boolean).join("\n\n"), actions,
    turnPrompt: commandPrompt,
    boardChoiceActions: observation.legalActions.map(action => ({ id: `legal:${action.id}`, label: action.label, disabled: false })),
    discardPiles: discardPileViews(observation),
    decisionFocus: decisionFocus(observation),
    legalCardRefs: new Set([...cards.keys()].filter(ref => cardTargetOption(observation, ref) || legalCardActions(observation, ref).length).concat([...cardOptions(observation.pending?.decision).map(option => option.viewRef),
      ...(observation.pending?.decision?.options ?? []).filter(option => cards.has(option.id)).map(option => option.id),
      ...observation.legalActions.map(action => optionViewRef(action.id)).filter((ref): ref is string => ref !== null)])),
    conflictBriefings: new Map(conflicts.flatMap(conflict => conflict.cardViewRef
      ? [[conflict.cardViewRef, [conflict.initiator, conflict.target, conflict.tally].filter(Boolean).join("\n")] as const] : [])),
    placements: livePlacements(observation),
    targetCardRefs: new Set([...cards.keys()].filter(ref => cardTargetOption(observation, ref))),
    attachmentCards: observation.cards,
    onAction, onInspectCard: onCard, onCard: id => {
      const option = cardTargetOption(observation, id);
      if (option) onAction(`legal:${option}`);
      else onCard(id);
    } };
}

/** Per-owner cache of immutable observation presentations; fresh callbacks on every draw. */
export function createLiveMatchView(): typeof liveMatchView & { clear(): void } {
  let generation: SeatObservation | undefined;
  let catalogGeneration: readonly OwnerCardFace[] | undefined;
  const views = new Map<string, LiveTableView>();
  const clear = () => { generation = undefined; catalogGeneration = undefined; views.clear(); };
  const render: typeof liveMatchView = (observation, catalog, status, quality, lab, opponentSeat, onAction, onCard) => {
    if (generation !== observation || catalogGeneration !== catalog) {
      views.clear(); generation = observation; catalogGeneration = catalog;
    }
    // Local status can change without a new authoritative observation.
    const key = JSON.stringify([opponentSeat, status, quality, lab]);
    let view = views.get(key);
    if (!view) {
      view = liveMatchView(observation, catalog, status, quality, lab, opponentSeat, onAction, onCard);
      if (views.size >= 16) views.delete(views.keys().next().value!);
      views.set(key, view);
    }
    return { ...view, onAction, onInspectCard: onCard, onCard: id => {
      const option = cardTargetOption(observation, id);
      if (option) onAction(`legal:${option}`); else onCard(id);
    } };
  };
  return Object.assign(render, { clear });
}
