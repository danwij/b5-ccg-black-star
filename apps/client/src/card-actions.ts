import type { SeatObservation } from "@b5/rules-api";

/** Match complete instance references, including actions involving a host and another card. */
export function actionReferencesCard(id: string, ref: string): boolean {
  return id === ref || id.endsWith(`:${ref}`) || id.includes(`:${ref}:`);
}

export function legalCardActions(observation: SeatObservation, ref: string) {
  return observation.legalActions.filter(action => actionReferencesCard(action.id, ref));
}

/** Board target selection must select an offered target, never implicitly invoke a card action. */
export function cardTargetOption(observation: SeatObservation, ref: string): string | undefined {
  const decision = observation.pending?.decision;
  if (!decision || decision.chooserSeat !== observation.recipient) return undefined;
  const token = observation.conflicts?.find(conflict => conflict.tokenCard?.viewRef === ref && conflict.status !== "resolved" && conflict.status !== "canceled");
  if (token) return decision.options.find(option => option.id === token.id)?.id;
  const sideSeat = decision.conflictId ? observation.factions.find(faction => faction.ambassadorViewRef === ref)?.seatId : undefined;
  const options = decision.options.filter(option => option.id === ref || ((decision.kind === "hand-discard" || decision.kind === "discard") && option.id === `discard:${ref}`) || (decision.kind === "target" && option.targetRefs?.includes(ref)) ||
    (sideSeat && option.id === sideSeat && option.conflictId === decision.conflictId) ||
    ["target:", "char-target:", "fleet-target:", "location-target:"].some(prefix => option.id === prefix + ref));
  // A target shared by multiple actions still needs an explicit action choice.
  return options.length === 1 ? options[0]!.id : undefined;
}

export function targetedCardActions(observation: SeatObservation, source: string, kind: "attack" | "lead") {
  return legalCardActions(observation, source).flatMap(action => {
    const prefix = `${kind}:${source}:`;
    if (!action.id.startsWith(prefix)) return [];
    const rest = action.id.slice(prefix.length);
    const target = observation.cards.find(card => !card.hidden && (rest === card.viewRef || rest.startsWith(`${card.viewRef}:`)));
    return target ? [{ ...action, targetRefs: [target.viewRef] }] : [];
  });
}
