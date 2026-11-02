import type { CardPlacementPreview, SeatObservation } from "@b5/rules-api";

export interface LivePlacement {
  target: CardPlacementPreview["targets"][number];
  actionId: string;
}

/** Spatial shortcuts for authorized actions only. The server still performs all play/payment checks. */
export function livePlacements(observation: SeatObservation): Map<string, LivePlacement[]> {
  const result = new Map<string, LivePlacement[]>();
  const decision = observation.pending?.decision;
  if (!decision || decision.chooserSeat !== observation.recipient) return result;
  // Once the server requests an event target, expose its actual offered cards.
  if (decision.sourceRef && observation.hand.some(card => card.viewRef === decision.sourceRef)) {
    const targets = decision.options.flatMap(option => {
      const target = observation.cards.find(card => card.viewRef === option.id && !card.hidden);
      return target ? [{ actionId: option.id, target: { id: target.viewRef, kind: "card" as const, label: option.label } }] : [];
    });
    if (targets.length) result.set(decision.sourceRef, targets);
  }
  for (const card of observation.hand) {
    const options = decision.options.filter(option => ["sponsor:", "play:", "declare:"].some(prefix => option.id === prefix + card.viewRef));
    for (const option of options) {
      const area = card.primaryType === "conflict" ? "conflict" : card.primaryType === "event" ? "event" : card.primaryType === "agenda" ? "agenda" : "support";
      const entries = result.get(card.viewRef) ?? [];
      entries.push({ actionId: option.id, target: { id: area, kind: "area", seat: "player", label: option.label } });
      result.set(card.viewRef, entries);
    }
  }
  return result;
}
