import type { SeatObservation } from "@b5/rules-api";
import { cardTargetOption } from "../card-actions";

/** Focus only choices the recipient can currently make, using server-provided options. */
export function decisionFocus(observation: SeatObservation): { prompt: string; refs: ReadonlySet<string> } | undefined {
  const decision = observation.pending?.decision;
  if (!decision || decision.chooserSeat !== observation.recipient) return undefined;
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
