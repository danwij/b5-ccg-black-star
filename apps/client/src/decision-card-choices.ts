import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { actionReferencesCard } from "./card-actions";

/** The faction an answer stands for, when the answer is a whole faction. */
export function choiceFaction(observation: SeatObservation, actionId: string) {
  const seatId = actionId.replace(/^local:selection:toggle:/, "").replace(/^(?:faction-target|seat):/, "");
  return observation.factions?.find(faction => faction.seatId === seatId);
}

/** The engine may name a faction by its race alone, which two seats can share: say whose it is and who leads it. */
export function nameFactionChoices(observation: SeatObservation): SeatObservation {
  const pending = observation.pending, decision = pending?.decision;
  // Border Raid has its own summary of each target.
  if (!pending?.youAreChooser || !decision || decision.borderRaidTargets) return observation;
  const named = <T extends { id: string; label: string }>(option: T): T => {
    const faction = choiceFaction(observation, option.id);
    if (!faction || option.label !== faction.race && option.label !== faction.displayName) return option;
    const leader = observation.cards?.find(card => card.viewRef === faction.ambassadorViewRef && !card.hidden)?.name;
    const name = [faction.seatId === observation.recipient && "You", !faction.displayName.includes(faction.race) && faction.race, faction.displayName].filter(Boolean).join(" · ");
    return { ...option, label: leader ? `${name}\n${leader}` : name };
  };
  const legalActions = observation.legalActions.map(named), options = decision.options.map(named);
  // Callers compare by identity to see that nothing changed.
  if (legalActions.every((action, i) => action === observation.legalActions[i]) && options.every((option, i) => option === decision.options[i])) return observation;
  return { ...observation, legalActions,
    pending: { ...pending, decision: { ...decision, options } } };
}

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
  const ambassador = choiceFaction(observation, id)?.ambassadorViewRef;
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
