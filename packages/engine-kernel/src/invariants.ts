import type { MatchState } from "./model";
import { activeFactions } from "./model";

export function invariantProblems(state: MatchState): string[] {
  const problems: string[] = [];
  for (const seat of activeFactions(state)) {
    if (seat.influenceRating < 3) problems.push("faction floor");
    if (seat.appliedInfluence < 0 || seat.appliedInfluence > seat.influenceRating) problems.push("applied influence");
    if (seat.unrest < 1 || seat.unrest > 5) problems.push("unrest");
  }
  if (state.babylon5Influence < 0 || state.shadowInfluence < 0 || state.vorlonInfluence < 0) problems.push("non-player influence");
  for (const tension of Object.values(state.tensions)) {
    if (tension < 1 || tension > 5) problems.push("tension");
  }
  const ids = new Set<string>();
  for (const card of Object.values(state.instances)) {
    if (ids.has(card.id)) problems.push("duplicate instance");
    ids.add(card.id);
    if (!card.zone || !card.ownerSeat) problems.push("zone or owner");
  }
  return problems;
}
