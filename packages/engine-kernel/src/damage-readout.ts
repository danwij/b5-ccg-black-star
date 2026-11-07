import type { CardDefinition, DamageReadout, DamageReadoutKind } from "@b5/rules-api";
import { getBehavior } from "@b5/card-behaviors";
import { actionGrantAmount } from "./action-lifetime";
import type { CardInstance, MatchState } from "./model";
import { ABILITIES, cardTextBlanked, currentAbility, preDamageAbility } from "./stats";

/**
 * R1 ability damage: each point of normal damage lowers every ability by one, to a minimum of 0.
 * A neutralized card's abilities are 0. Severe damage is leftover harm, not a further ability loss.
 * The displayed current value is currentAbility; this only classifies why it differs from the pre-damage value.
 */
export function damageReadout(
  state: MatchState,
  card: CardInstance,
  definition: CardDefinition,
  catalog: Map<string, CardDefinition>,
): DamageReadout | undefined {
  if (card.normalDamage <= 0 && card.severeDamage <= 0 && !card.neutralized) return undefined;
  const behavior = getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId]);
  const ignoresDamage = Boolean(card.ignoreNormalDamageUntilEot)
    || actionGrantAmount(state, card, "ignoreDamage") > 0
    || Boolean(behavior?.character?.ignoresDamageAbilityReduction && !cardTextBlanked(state, card, catalog));
  const abilities = ABILITIES.flatMap((ability) => {
    const beforeDamage = preDamageAbility(state, card, definition, ability, catalog);
    const current = currentAbility(state, card, definition, ability, catalog);
    return beforeDamage > 0 || current > 0 ? [{ ability, beforeDamage, current }] : [];
  });
  const kind = readoutKind(card, ignoresDamage, abilities);
  if (!kind) return undefined;
  if (kind !== "neutralized" && kind !== "severe" && abilities.length === 0) return undefined;
  return {
    kind,
    normalDamage: card.normalDamage,
    severeDamage: card.severeDamage,
    neutralized: card.neutralized,
    abilities,
  };
}

function readoutKind(
  card: CardInstance,
  ignoresDamage: boolean,
  abilities: DamageReadout["abilities"],
): DamageReadoutKind | undefined {
  const matches = (expected: (before: number) => number) => abilities.every((line) => line.current === expected(line.beforeDamage));
  if (card.neutralized) return "neutralized";
  if (ignoresDamage && card.normalDamage > 0) return matches((before) => before) ? "ignored" : "altered";
  if (card.normalDamage > 0) return matches((before) => Math.max(0, before - card.normalDamage)) ? "ordinary" : "altered";
  if (card.severeDamage > 0) return matches((before) => before) ? "severe" : "altered";
  return undefined;
}
