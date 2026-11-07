import type { SeatObservation } from "@b5/rules-api";
import { cardTargetOption } from "../card-actions";
import { conflictPlaques } from "../conflict-briefing";

/** Focus only choices the recipient can currently make, using server-provided options. */
export function decisionFocus(observation: SeatObservation): { prompt: string; refs: ReadonlySet<string> } | undefined {
  const decision = observation.pending?.decision;
  if (!decision || decision.chooserSeat !== observation.recipient) return undefined;
  if (decision.conflictId) {
    const plaque = conflictPlaques(observation).find(entry => entry.id === decision.conflictId);
    const refs = new Set(observation.factions.flatMap(faction => faction.ambassadorViewRef && cardTargetOption(observation, faction.ambassadorViewRef) ? [faction.ambassadorViewRef] : []));
    const ambassadorChoice = refs.size > 0;
    if (!ambassadorChoice && plaque?.cardViewRef) refs.add(plaque.cardViewRef);
    return {
      prompt: [decision.prompt, plaque?.text, ambassadorChoice ? "Click a highlighted faction ambassador to choose that side." : "Choose one of the sides listed with this decision."].filter(Boolean).join("\n"),
      refs,
    };
  }
  const refs = new Set([...observation.cards, ...observation.hand]
    .filter(card => cardTargetOption(observation, card.viewRef)).map(card => card.viewRef));
  if (!refs.size) return undefined;
  if (decision.kind === "sponsor-pick") return {
    prompt: ["Choose a sponsor", "Click a highlighted Inner Circle character to complete sponsorship.",
      ...decision.options.filter(option => refs.has(option.id)).map(option => option.label)].join("\n"),
    refs,
  };
  if (decision.kind === "target") return {
    prompt: `${decision.prompt}\nClick a highlighted card to choose it.`, refs,
  };
  return undefined;
}
