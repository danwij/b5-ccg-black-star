import type { PublicCard, SeatObservation } from "@b5/rules-api";

/** Display markers only: keep them outside the instance/card and deck collections. */
export function conflictTokenCards(observation: SeatObservation): PublicCard[] {
  return (observation.conflicts ?? []).flatMap(conflict =>
    conflict.status !== "resolved" && conflict.status !== "canceled" && conflict.tokenCard ? [conflict.tokenCard] : []);
}
