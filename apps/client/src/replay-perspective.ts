import type { SeatObservation } from "@b5/rules-api";

/** Reorient an authorized full archive, without modifying the recorded frame. */
export function replayPerspective(observation: SeatObservation, seatId?: string): SeatObservation {
  const recipient = observation.factions.find(seat => seat.seatId === seatId)?.seatId ?? observation.recipient;
  const cards = [...new Map([...(observation.cards ?? []), ...(observation.hand ?? [])].map(card => [card.viewRef, card])).values()];
  return { ...observation, recipient, cards,
    hand: cards.filter(card => card.zone === "hand" && card.controllerSeat === recipient),
    ownDeckList: undefined, deckKnowledge: undefined,
    legalActions: [], pending: null };
}
