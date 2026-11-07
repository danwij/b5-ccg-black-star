import type { SeatObservation } from "@b5/rules-api";

export interface ConflictPlaque {
  id: string;
  text: string;
  highlighted: boolean;
  cardViewRef?: string;
}

function factionName(observation: SeatObservation, seatId: string | null): string {
  if (!seatId) return "no faction";
  return observation.factions.find(seat => seat.seatId === seatId)?.displayName ?? seatId;
}

/** Readable public standing for every conflict still being fought. Uses the projection only. */
export function conflictPlaques(observation: SeatObservation): ConflictPlaque[] {
  const focus = observation.pending?.decision?.conflictId;
  return (observation.conflicts ?? []).filter(conflict => conflict.status === "initiated").map(conflict => {
    const briefing = conflict.briefing;
    const named = conflict.tokenCard?.name ?? conflict.name ?? conflict.type;
    const type = conflict.tokenCard?.conflictToken?.type ?? (conflict.tokenCard?.conflictToken?.participationAbilities.join(" / ") || conflict.type);
    const title = conflict.faceDown ? "Face-down conflict" : named.toLowerCase() === type.toLowerCase() ? named : `${named} · ${type}`;
    const lines = [title, `Started by ${factionName(observation, conflict.initiatorSeat)}${briefing?.targetLabel ? ` against ${briefing.targetLabel}` : ""}`];
    const standing = briefing?.standing;
    if (!standing || standing.concealed) lines.push("Strength concealed");
    else if (standing.sides) {
      const entries = Object.entries(standing.sides);
      lines.push(entries.length ? entries.map(([seat, amount]) => `${factionName(observation, seat)} ${amount}`).join(" · ") : "No strength on any side yet");
    } else lines.push(`Support ${standing.support ?? 0} · Opposition ${standing.opposition ?? 0}${standing.requiredMargin !== undefined ? ` · needs ${standing.requiredMargin}` : ""}`);
    const participants = briefing?.participants ?? [];
    if (!participants.length) lines.push("No committed strength yet");
    for (const participant of participants) {
      const verb = participant.role === "oppose" ? "opposes" : participant.role === "attack" ? "attacks for" : participant.role === "leader" ? "leads for" : "supports";
      const amount = participant.amount !== undefined ? ` (${participant.amount})` : "";
      lines.push(`${participant.name ?? "A hidden card"} ${verb} ${factionName(observation, participant.sideSeat)}${amount}`);
    }
    return { id: conflict.id, text: lines.join("\n"), highlighted: focus === conflict.id, cardViewRef: conflict.tokenCard?.viewRef ?? conflict.cardViewRef };
  });
}
