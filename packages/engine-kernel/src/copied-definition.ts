import type { CardDefinition } from "@b5/rules-api";
import type { CardInstance, MatchState } from "./model";
import { actionActive } from "./action-lifetime";
import { cardTextBlanked } from "./stats";
import { copiedTextBehaviorRef } from "@b5/card-behaviors";

/** Resolve an entry snapshot without mutating either the printing or its physical card. */
const resolvingCopies=new WeakMap<MatchState,Set<string>>();
export function effectiveInstanceDefinition(card: CardInstance | undefined, base: CardDefinition, state?:MatchState,catalog?:ReadonlyMap<string,CardDefinition>): CardDefinition {
  const copy = card?.copiedCard;
  if(!copy || copy.generation !== card?.entryGeneration)return base;
  if(copy.scope!=="text")return copy.definition;
  if(!state||!catalog||!copy.grantingSource)return base;
  const source=state.instances[copy.grantingSource.id];
  if(!source||source.entryGeneration!==copy.grantingSource.generation||source.attachedTo!==card!.id||source.faceDown||!["support","innerCircle"].includes(source.zone)||!source.rotated||source.neutralized||!copy.actionId||!actionActive(state,copy.actionId)||!actionActive(state,copy.grantingActionId))return base;
  if(!state.sourceActions?.some(action=>action.id===copy.actionId&&action.sourceId===card!.id&&action.generation===card!.entryGeneration))return base;
  if(copy.grantingActionId&&!state.sourceActions?.some(action=>action.id===copy.grantingActionId&&action.sourceId===source.id&&action.generation===source.entryGeneration&&(action.rotationSequence===undefined||action.preserved||action.rotationSequence===source.rotationSequence)))return base;
  const checking=resolvingCopies.get(state)??new Set<string>();
  if(checking.has(card!.id))return base;
  resolvingCopies.set(state,checking);checking.add(card!.id);
  try{return cardTextBlanked(state,source,catalog as Map<string,CardDefinition>)?base:copy.definition;}finally{checking.delete(card!.id);if(!checking.size)resolvingCopies.delete(state);}
}
export function effectiveCatalogDefinition(catalog: ReadonlyMap<string,CardDefinition> | undefined, card:CardInstance | undefined,state?:MatchState):CardDefinition | undefined {
  const base = card && catalog?.get(card.definitionId);
  return base && effectiveInstanceDefinition(card,base,state,catalog);
}
export function effectiveCardDefinition(state:MatchState,card:CardInstance,catalog:Map<string,CardDefinition>):CardDefinition | undefined {
  return effectiveCatalogDefinition(catalog,card,state);
}

/** Bold/classification text stays with the physical character (R2:p17:e12). */
function ordinaryCopiedText(text:string,donor:CardDefinition):string {
  const headers=["Unique.","Limited.","Multiple.",...donor.boldTraits.map(trait=>trait.trim().endsWith(".")?trait.trim():trait.trim()+".")];
  let result=text.trim(),changed=true;
  while(changed){changed=false;for(const header of headers){const token=header.trim();if(token&&result.toLowerCase().startsWith(token.toLowerCase())&&(!result[token.length]||/\s|[.]/.test(result[token.length]))){result=result.slice(token.length).replace(/^[.\s]+/,"");changed=true;break;}}}
  return result;
}
/** Copy scope is defined by the granting card, not by which consumers happen to read it. */
export function composeCopiedDefinition(raw:CardDefinition,donor:CardDefinition,scope:"all"|"drone"|"text"|"event"):CardDefinition {
  if(scope==="all")return {...structuredClone(donor),id:raw.id,printingIds:raw.printingIds,imageRefs:raw.imageRefs,printingCopyrightYear:raw.printingCopyrightYear,printingCopyrightBasis:raw.printingCopyrightBasis};
  const text={printedText:donor.printedText,effectiveTextByRuleset:structuredClone(donor.effectiveTextByRuleset),behaviorRefsByRuleset:structuredClone(donor.behaviorRefsByRuleset)};
  if(scope==="drone")return {...structuredClone(raw),...text,printedCost:donor.printedCost,undefinedInfluenceCost:donor.undefinedInfluenceCost,printedAbilities:{...raw.printedAbilities,military:donor.printedAbilities.military},identityClass:donor.identityClass,irrevocable:donor.irrevocable};
  const refs=Object.fromEntries(Object.entries(donor.behaviorRefsByRuleset).map(([ruleset,ref])=>[ruleset,copiedTextBehaviorRef(ref,raw.behaviorRefsByRuleset[ruleset],donor.name,raw.name,donor.effectiveTextByRuleset[ruleset]??donor.printedText)]));
  return {...structuredClone(raw),...text,printedText:ordinaryCopiedText(donor.printedText,donor),effectiveTextByRuleset:Object.fromEntries(Object.entries(donor.effectiveTextByRuleset).map(([ruleset,value])=>[ruleset,ordinaryCopiedText(value,donor)])),behaviorRefsByRuleset:refs};
}
