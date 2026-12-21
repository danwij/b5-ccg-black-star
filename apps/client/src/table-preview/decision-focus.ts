import type { SeatObservation } from "@b5/rules-api";
import { choiceIsSelected } from "../choice-selection";
import { answersAreCards, cardTargetOption } from "../card-actions";
import { conflictPlaques } from "../conflict-briefing";

/** Focus only choices the recipient can currently make, using server-provided options. */
export function decisionFocus(observation: SeatObservation): { prompt: string; refs: ReadonlySet<string> } | undefined {
  const decision = observation.pending?.decision;
  if (!decision || decision.chooserSeat !== observation.recipient) return undefined;
  if (decision.borderRaidTargets) {
    const selected = decision.options.find(option => choiceIsSelected(observation, option.id));
    return {prompt:decision.prompt, refs:new Set(selected?.targetRefs ?? [])};
  }
  if (decision.conflictId) {
    const plaque = conflictPlaques(observation).find(entry => entry.id === decision.conflictId);
    const refs = new Set(observation.factions.flatMap(faction => faction.ambassadorViewRef && cardTargetOption(observation, faction.ambassadorViewRef) ? [faction.ambassadorViewRef] : []));
    const ambassadorChoice = refs.size > 0;
    if (!ambassadorChoice && plaque?.cardViewRef) refs.add(plaque.cardViewRef);
    return {
      prompt: [decision.prompt, plaque?.tally, ambassadorChoice ? "Choose a highlighted ambassador." : ""].filter(Boolean).join("\n"),
      refs,
    };
  }
  const refs = new Set([...observation.cards, ...observation.hand]
    .filter(card => cardTargetOption(observation, card.viewRef)).map(card => card.viewRef));
  if (!refs.size) return undefined;
  if (decision.kind === "sponsor-pick") return {
    prompt: "Choose a sponsor.",
    refs,
  };
  if (decision.kind === "target" || answersAreCards(observation)) return {
    prompt: decision.prompt, refs,
  };
  return undefined;
}
