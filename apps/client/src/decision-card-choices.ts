import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { actionReferencesCard } from "./card-actions";

/** Resolve identities from the recipient's projection, never from a displayed name. */
export function decisionChoiceCard(observation: SeatObservation, actionId: string): PublicCard | undefined {
  const id = actionId.replace(/^local:selection:toggle:/, "");
  const decision = observation.pending?.decision;
  const inspected = observation.pending?.youAreChooser && decision?.inspectionChoices?.find(choice => choice.optionId === id)?.card;
  if (inspected && !inspected.hidden) return inspected;
  const cards = [...new Map([...(observation.cards ?? []), ...(observation.hand ?? []),
    ...(observation.conflicts ?? []).flatMap(conflict => conflict.tokenCard ? [conflict.tokenCard] : []),
    ...(decision?.sourceCard ? [decision.sourceCard] : [])].map(card => [card.viewRef, card])).values()].filter(card => !card.hidden);
  const option = decision?.options.find(option => option.id === actionId || option.id === id);
  const explicit = cards.filter(card => option?.targetRefs?.includes(card.viewRef));
  if (explicit.length === 1) return explicit[0];
  const conflict = option?.conflictId === id ? observation.conflicts?.find(entry => entry.id === id) : undefined;
  const conflictRef = conflict?.tokenCard?.viewRef ?? conflict?.cardViewRef;
  if (conflictRef) return cards.find(card => card.viewRef === conflictRef);
  const ambassador = observation.factions?.find(faction => faction.seatId === id)?.ambassadorViewRef;
  const matches = cards.filter(card => actionReferencesCard(id, card.viewRef) || card.viewRef === ambassador);
  return matches.length === 1 ? matches[0] : undefined;
}

export function sortDecisionCardChoices<T extends { id: string; label: string }>(observation: SeatObservation, actions: readonly T[]): Array<T & { viewRef?: string }> {
  const entries = actions.map((action, index) => {
    const card = decisionChoiceCard(observation, action.id);
    const faction = observation.factions?.find(faction => faction.seatId === card?.controllerSeat);
    return { action: card ? { ...action, viewRef: card.viewRef } : action, card, index,
      race: card?.race ?? faction?.race ?? "", faction: faction?.displayName ?? faction?.factionId ?? card?.controllerSeat ?? "" };
  });
  entries.sort((a, b) => {
    if (!a.card || !b.card) return a.card ? -1 : b.card ? 1 : a.index - b.index;
    return a.race.localeCompare(b.race) || a.faction.localeCompare(b.faction) ||
      (a.card.name ?? "").localeCompare(b.card.name ?? "") || a.index - b.index;
  });
  return entries.map(entry => entry.action);
}
