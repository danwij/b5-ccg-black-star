import type { AbilityPaymentPreview } from "@b5/rules-api";

export interface AbilityPaymentPlan { refs: string[]; influenceCost: number; readinessCost: number }

/** Bounded 0/1 payment optimization over engine quotes, never authoritative state. */
export function planAbilityPayment(preview: AbilityPaymentPreview, readinessCost: (ref: string) => number,
  spendingCost: (price: number) => number): AbilityPaymentPlan | undefined {
  const goal = Math.max(0, preview.required - preview.selectedAbility);
  const budget = preview.availableInfluence - preview.selectedInfluenceCost;
  if (budget < 0) return undefined;
  let steps = 0;
  const states = new Map<string, AbilityPaymentPlan & { strength: number }>();
  states.set("0:0", { refs: [], influenceCost: 0, readinessCost: 0, strength: 0 });
  for (const candidate of preview.candidates) {
    for (const entry of [...states.values()]) {
      // Avoid unbounded computation on unusual future card pools. Optional actions
      // then remain deferred; mandatory choices still use the legal fallback.
      if (++steps > 100_000) return undefined;
      if (entry.strength >= goal) continue;
      const price = entry.influenceCost + candidate.influenceCost;
      if (price > budget || candidate.ability <= 0) continue;
      const strength = Math.min(goal, entry.strength + candidate.ability);
      const cost = entry.readinessCost + readinessCost(candidate.cardRef);
      const key = `${strength}:${price}`, previous = states.get(key);
      if (!previous || cost < previous.readinessCost) states.set(key, {
        refs: [...entry.refs, candidate.cardRef], influenceCost: price, readinessCost: cost, strength,
      });
    }
  }
  return [...states.values()].filter(entry => entry.strength >= goal).sort((a, b) =>
    a.readinessCost + spendingCost(a.influenceCost + preview.selectedInfluenceCost) -
    b.readinessCost - spendingCost(b.influenceCost + preview.selectedInfluenceCost))[0];
}
