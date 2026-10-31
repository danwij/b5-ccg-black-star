import type { DecisionBudget, SeatObservation } from "@b5/rules-api";

/** Input for bounded public-position planning. Never an Engine snapshot. */
export function createPlanningContext(observation: SeatObservation, budget: DecisionBudget) {
  if (!observation.factions.some(f => f.seatId === observation.recipient)) throw new Error("Planning requires a seated recipient.");
  if (!Number.isInteger(budget.maxSteps) || budget.maxSteps < 0 || !Number.isFinite(budget.deadlineMs) || budget.deadlineMs <= 0) throw new Error("Invalid planning budget.");
  const decision = observation.pending?.decision;
  if (!decision || decision.chooserSeat !== observation.recipient || decision.decisionId !== observation.pending?.decisionId) throw new Error("Planning requires a current authorized decision.");
  const cards = [...observation.cards, ...observation.hand].filter(c => !c.hidden).map(c => ({
    ref: c.viewRef, definitionId: c.definitionId, owner: c.ownerSeat, controller: c.controllerSeat,
    zone: c.zone, rotated: c.rotated, neutralized: c.neutralized, normalDamage: c.normalDamage,
    severeDamage: c.severeDamage, abilities: { ...c.abilities }, marks: { ...c.marks },
  }));
  return {
    recipient: observation.recipient, version: observation.version, decisionId: decision.decisionId,
    // Unknown identities/order are deliberately not reconstructed from the catalog.
    unknown: { hands: { ...observation.opponentHandCounts }, decks: { ...observation.deckCounts },
      concealedInPlay: observation.cards.filter(c => c.hidden).length },
    cards,
    conflicts: observation.conflicts.filter(c => !c.faceDown && c.status === "initiated" && c.currentStrength).map(c => ({
      id: c.id, initiator: c.initiatorSeat, type: c.type, strength: { ...c.currentStrength! },
    })),
    legalFirstActions: decision.options.map(o => o.id),
    maxExpansions: Math.min(budget.maxSteps, 256),
    engineRollout: { supported: false as const, reason: "Public action lifetimes and effect continuations are not yet reconstructible from SeatObservation." },
  };
}
