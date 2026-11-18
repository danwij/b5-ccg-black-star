import type {CardDefinition} from "@b5/rules-api";
import type {CardInstance,MatchState} from "./model";
import {effectiveCatalogDefinition} from "./copied-definition";
import {factionEnhancementSeats} from "./faction-enhancement-targets";
import {getBehavior} from "@b5/card-behaviors";

const recipientScopes=new WeakMap<MatchState,CardInstance>();
export function effectRecipient(state:MatchState):CardInstance|undefined{return recipientScopes.get(state);}
export function withEffectRecipient<T>(state:MatchState,recipient:CardInstance|undefined,run:()=>T):T{
  const prior=recipientScopes.get(state);
  if(recipient)recipientScopes.set(state,recipient);else recipientScopes.delete(state);
  try{return run();}finally{if(prior)recipientScopes.set(state,prior);else recipientScopes.delete(state);}
}
export function unstuckPlaceholder(card:CardInstance|undefined):boolean{
  return !!card&&card.unstuckInTime?.generation===card.entryGeneration&&["support","innerCircle"].includes(card.zone);
}
const inPlay=(card:CardInstance)=>["support","innerCircle","agenda"].includes(card.zone);
export interface EffectSourceContext {
  actor?:string;
  factionTargets?:readonly string[];
  textActive?:(source:CardInstance)=>boolean;
}
/** Recipient immunity does not blank its sources for other recipients. */
export function cardEffectApplies(state:MatchState,source:CardInstance,recipient:CardInstance,catalog:ReadonlyMap<string,CardDefinition>,context:EffectSourceContext={}):boolean{
  if(unstuckPlaceholder(recipient))return false;
  if(!state.abandonedSources?.length)return true;
  const abandoned=state.abandonedSources.some(ref=>{
    const card=state.instances[ref.id];
    return !!card&&card.entryGeneration===ref.generation&&inPlay(card)&&!card.faceDown&&card.attachedTo===recipient.id&&!card.suppressed&&(!context.textActive||context.textActive(card));
  });
  if(!abandoned)return true;
  if(source.attachedTo===recipient.id&&inPlay(source))return true;
  const seat=recipient.controllerSeat,host=source.attachedTo?state.instances[source.attachedTo]:undefined;
  const factionTargets=context.factionTargets??[];
  const targets=factionEnhancementSeats(state,source,{textActive:entry=>!context.textActive||context.textActive(entry),identity:entry=>effectiveCatalogDefinition(catalog,entry,state)?.identityKey??entry.definitionId});
  if(factionTargets.includes(seat)||targets.includes(seat))return false;
  if(state.conflicts.some(conflict=>(conflict.cardInstanceId===source.id||conflict.generatedSource?.entry?.id===source.id)&&!conflict.targetCardId&&!conflict.targetLocationId&&conflict.targetFactionSeat===seat&&conflict.status!=="canceled"))return false;
  const definition=effectiveCatalogDefinition(catalog,source,state);
  const behavior=definition&&getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId]);
  const global=source.uncontrolledGlobal||source.convertedSubtypes?.some(type=>type.toLowerCase()==="global")||behavior?.enhancement?.global;
  if(inPlay(source)&&!global){
    const sourceSeat=host&&inPlay(host)?host.controllerSeat:source.enhancedFactionSeat??source.controllerSeat;
    if(sourceSeat===seat)return false;
  }
  // A currently resolving event belongs to its actual playing faction; its
  // eventual discard-pile owner is not an enduring faction source.
  if(context.actor===seat&&definition?.primaryType==="event"&&["hand","submitted","support"].includes(source.zone))return false;
  return true;
}
