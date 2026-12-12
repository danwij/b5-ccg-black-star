import { privateRandomWord } from "./private-random";
import {isCurrentZathrasCharacter} from "./zathras-family";
import {zoneCustodian} from "./zone-custody";
import {cardEffectApplies,effectRecipient,withEffectRecipient,unstuckPlaceholder} from "./card-effect-applicability";
import { effectiveCatalogDefinition, effectiveInstanceDefinition } from "./copied-definition";
import {sheridanMarkCount} from "./mark-reinterpretation";
import { checkPlanningDeadline } from "./planning-deadline";
import { PaymentRejection, planInfluencePayment } from "./influence-payment";
import { contextualMarkTotal } from "./contextual-marks";
import {conflictCanChangeBabylon} from "./conflict-outcomes";
import { factionEnhancementSeats } from "./faction-enhancement-targets";
import { composePower } from "./power-basis";
import { ongoingActionActive, ledFleetIds, actionActive, actionGrantAmount } from "./action-lifetime";
import {normalizedCharacterRoles} from "@b5/rules-api";
import type { AbilityName, CardDefinition, MarkName } from "@b5/rules-api";
import { getBehavior, type Behavior, type AbilityWhileBonus, type MilitaryWhileBonus } from "@b5/card-behaviors";
import type { CardInstance, FactionState, MatchState } from "./model";
import {tensionKey} from "./model";
import {theoActionNeutralizationAllowed} from "./action-lifetime";

/** A Rumor Mongers card is an enhancement, not a second character body or text provider. */
export function rumorEnhancement(card:CardInstance):boolean{return card.convertedCardType==="enhancement"&&card.entryPromotionRumor?.generation===card.entryGeneration&&["support","innerCircle"].includes(card.zone);}
export function hiveCharacterEnhancement(card:CardInstance):boolean {
  return card.convertedCardType==="enhancement" && card.leadersWorldHive?.generation===card.entryGeneration && ["support","innerCircle"].includes(card.zone);
}
export function hiveDormantAttachment(state: MatchState, card: CardInstance): boolean {
  const host = state.instances[card.attachedTo ?? ""];
  const original = host?.leadersWorldHiveAttachments;
  return !!host && hiveCharacterEnhancement(host) && original?.generation === host.entryGeneration &&
    original.attachments.some(entry => entry.id === card.id && entry.generation === card.entryGeneration);
}
export function inactiveCharacterBody(card:CardInstance):boolean {
  return rumorEnhancement(card)||hiveCharacterEnhancement(card);
}
/** R1 loyalty, with the printed Pak enhancement's explicit four-loyalty exception. */
export function effectiveLoyalties(card:CardInstance,definition:CardDefinition,state?:MatchState,catalog?:Map<string,CardDefinition>):Array<string|null>{
  if(state&&catalog&&(state.abandonedSources?.length||effectRecipient(state))&&effectRecipient(state)!==card)return recipientStatRead(state,card,catalog,()=>effectiveLoyalties(card,definition,state,catalog));
  definition=effectiveInstanceDefinition(card,definition,state,catalog);
  if(state&&catalog&&definition.primaryType==="character"&&definition.printedRace!=="Drakh"&&["support","innerCircle"].includes(card.zone)){
    if(definition.name!=="Ambassador Kosh"){const ruler=activeStatSources(state).find(source=>source.controllerSeat===card.controllerSeat&&["support","innerCircle"].includes(source.zone)&&getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.factionCharacterLoyalty&&!cardTextBlanked(state,source,catalog));if(ruler)return [getBehavior(effectiveCatalogDefinition(catalog, ruler, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])!.character!.factionCharacterLoyalty!];}
    const sources=effectAttachments(state,card.id,catalog),preferred=sources.find(source=>getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.hostImplantsPsiWard&&!source.neutralized&&["support","innerCircle"].includes(source.zone)&&!cardTextBlanked(state,source,catalog));const source=preferred??sources.find(source=>!source.neutralized&&["support","innerCircle"].includes(source.zone)&&(getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.hostRace||getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.hostLoyalties)&&!cardTextBlanked(state,source,catalog));
    if(source){const effect=getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])!.enhancement!;return effect.hostLoyalties?[...effect.hostLoyalties]:[effect.hostRace!];}
  }
  if(state&&catalog&&getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.psiCorpsFactionIdentity&&state.factions.some(seat=>seat.seatId===card.controllerSeat&&seat.psiCorps)&&!cardTextBlanked(state,card,catalog))return ["Human"];
  return [["character","location"].includes(definition.primaryType)&&definition.printedRace!=="Drakh"&&["support","innerCircle"].includes(card.zone)?card.loyaltyRace??definition.printedRace:definition.printedRace];
}
export function effectiveRace(card:CardInstance,definition:CardDefinition,state?:MatchState,catalog?:Map<string,CardDefinition>):string|null{
  definition=effectiveInstanceDefinition(card,definition,state,catalog);return effectiveLoyalties(card,definition,state,catalog)[0]??null;}
export function cardLoyalTo(card:CardInstance,definition:CardDefinition,race:string|null|undefined,state?:MatchState,catalog?:Map<string,CardDefinition>):boolean{
  definition=effectiveInstanceDefinition(card,definition,state,catalog);return race!==undefined&&effectiveLoyalties(card,definition,state,catalog).includes(race);}
export function cardsShareLoyalty(left:CardInstance,leftDefinition:CardDefinition,right:CardInstance,rightDefinition:CardDefinition,state?:MatchState,catalog?:Map<string,CardDefinition>):boolean{const races=effectiveLoyalties(left,leftDefinition,state,catalog);return effectiveLoyalties(right,rightDefinition,state,catalog).some(race=>races.includes(race));}
/** Live leader, attachment, Psi and Shadow-fleet checks; faction race never changes. */
export function implantsPsiProtected(state:MatchState,fleet:CardInstance,catalog:Map<string,CardDefinition>):boolean{const d=effectiveCatalogDefinition(catalog, fleet, state);return !!d&&d.primaryType==="fleet"&&cardLoyalTo(fleet,d,"Shadow",state,catalog)&&["support","innerCircle"].includes(fleet.zone)&&leadersForFleet(state,fleet.id).some(leader=>!leader.neutralized&&currentAbility(state,leader,effectiveCatalogDefinition(catalog, leader, state)!,"psi",catalog)>0&&effectAttachments(state,leader.id,catalog).some(source=>["support","innerCircle"].includes(source.zone)&&!source.neutralized&&!cardTextBlanked(state,source,catalog)&&getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.hostImplantsPsiWard));}
export function opposingImplantsPsiWard(state:MatchState,fleet:CardInstance,catalog:Map<string,CardDefinition>):boolean{const ctx=state.attackContext;if(!ctx||![ctx.attackerId,ctx.targetId].includes(fleet.id))return false;const other=state.instances[ctx.attackerId===fleet.id?ctx.targetId:ctx.attackerId];return !!other&&implantsPsiProtected(state,other,catalog);}

/** R2 Oversight Committee, 30 Nov 1999: Senator Young qualifies by his title. */
export function hasCharacterTrait(card: CardInstance | undefined, definition: CardDefinition, trait: string, state?: MatchState, catalog?: Map<string, CardDefinition>): boolean {
  definition=effectiveInstanceDefinition(card,definition,state,catalog);
  if ((card?.convertedCardType??definition.primaryType) !== "character") return false;
  // Titles explicitly named by Prime Minister Refa count as Lords, Ladies and Ministers.
  if (["lord","lady","minister","prime minister"].includes(trait.toLowerCase()) && new RegExp(`\\b${trait}\\b`,"i").test(definition.name)) return true;
  if (trait.toLowerCase() === "senator" && /^senator\b/i.test(definition.name)) return true;
  return (state && catalog && card ? effectiveTraits(state, card, definition, catalog) : [...definition.boldTraits,...(definition.normalizedTraits??[]),...normalizedCharacterRoles(definition.primaryType,definition.printedRace,definition.boldTraits)]).some(text => !(card?.suppressedBoldTraits??[]).some(suppressed => suppressed.toLowerCase() === text.toLowerCase()) && text.toLowerCase().includes(trait.toLowerCase()));
}

/** Visible, unblanked agenda policies only; a hidden agenda grants no public continuous effect. */
export function activeAgendaPolicies(state:MatchState,seatId:string,catalog:Map<string,CardDefinition>){
  const scope = projectionBlanking.get(state);
  if (!scope || scope.catalog !== catalog) return uncachedAgendaPolicies(state, seatId, catalog);
  const cached = scope.agendas?.get(seatId);
  if (cached) return cached;
  const value = uncachedAgendaPolicies(state, seatId, catalog);
  (scope.agendas ??= new Map()).set(seatId, value);
  return value;
}
function uncachedAgendaPolicies(state:MatchState,seatId:string,catalog:Map<string,CardDefinition>){
  return activeStatSources(state).filter(source=>source.zone==="agenda" && source.controllerSeat===seatId && !source.faceDown && !cardTextBlanked(state,source,catalog)).flatMap(source=>{const effect=getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda;return effect?[effect]:[];});
}
function councilAmbassadorPolicies(state:MatchState,card:CardInstance,catalog:Map<string,CardDefinition>){
  if(!state.factions.some(seat=>seat.seatId===card.controllerSeat && seat.ambassadorInstanceId===card.id))return [];
  const def=effectiveCatalogDefinition(catalog, card, state)!;
  return activeAgendaPolicies(state,card.controllerSeat,catalog).flatMap(effect=>{const rule=effect.homeCouncil?.ambassador;return rule && (rule.names?.includes(def.name) || rule.traits?.some(trait=>hasCharacterTrait(card,def,trait,state,catalog)))?[rule]:[];});
}

function presidentialClark(state:MatchState,card:CardInstance,definition:CardDefinition,catalog:Map<string,CardDefinition>):boolean{
  definition=effectiveInstanceDefinition(card,definition,state,catalog);return definition.name==="William Morgan Clark" && ["support","innerCircle"].includes(card.zone) && Object.values(state.instances).some(c=>["support","innerCircle"].includes(c.zone) && getBehavior(effectiveCatalogDefinition(catalog, c, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.presidentialCoup);}

/** Printed traits plus reviewed "treat as" effects, without modifying catalog provenance. */
export function effectiveTraits(state: MatchState, card: CardInstance, definition: CardDefinition, catalog: Map<string, CardDefinition>): string[] {
  if((state.abandonedSources?.length||effectRecipient(state))&&effectRecipient(state)!==card)return recipientStatRead(state,card,catalog,()=>effectiveTraits(state,card,definition,catalog));
  definition=effectiveInstanceDefinition(card,definition,state,catalog);
  if(inactiveCharacterBody(card))return [];
  const acquired=["support","innerCircle","agenda"].includes(card.zone) ? (card.acquiredTraits??[]).filter(grant=>grant.generation===card.entryGeneration).map(grant=>grant.trait) : [];
  const aliases = [...(cardTextBlanked(state, card, catalog) ? [] : getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.inherentTraits ?? []),...(getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.inherentTraits??[])];
  const granted = effectAttachments(state, card.id,catalog).flatMap(source => {
    if (source.attachedTo !== card.id || source.neutralized || !["support", "innerCircle"].includes(source.zone) || cardTextBlanked(state, source, catalog)) return [];
    return getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.hostBoldTraits ?? [];
  });
  const drakhAssistant=definition.primaryType==="character" && cardLoyalTo(card,definition,"Drakh",state,catalog) && !state.factions.some(f=>f.ambassadorInstanceId===card.id) && !card.suppressedBoldTraits.some(t=>/\bDrakh Ambassador\b(?!['’]s)/i.test(t)) && (getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.drakhAmbassador || [...definition.boldTraits,...aliases,...granted,...acquired].some(t=>/\bDrakh Ambassador\b(?!['’]s)/i.test(t))) && Object.values(state.instances).some(source=>["support","innerCircle"].includes(source.zone) && !source.faceDown && !cardTextBlanked(state,source,catalog) && getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.group?.drakhEntire)?["Drakh Ambassador's Assistant"]:[];
  const contextualAssistant=!cardTextBlanked(state,card,catalog)&&getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.assistantWithoutIvanova&&!Object.values(state.instances).some(c=>["support","innerCircle"].includes(c.zone)&&["Susan Ivanova","Commander Ivanova"].includes(effectiveCatalogDefinition(catalog, c, state)?.name??""))?["Human Ambassador's Assistant"]:[];
  const loseMercenary=["support","innerCircle","agenda"].includes(card.zone)&&Object.values(state.instances).some(c=>c.controllerSeat===card.controllerSeat&&["support","innerCircle"].includes(c.zone)&&!c.faceDown&&!cardTextBlanked(state,c,catalog)&&getBehavior(effectiveCatalogDefinition(catalog, c, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.factionMercenariesLoseText);
  const contextualCorps=getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.psiCorpsFactionIdentity && state.factions.some(seat=>seat.seatId===card.controllerSeat && seat.psiCorps) && !cardTextBlanked(state,card,catalog)?["Psi Corps"]:[];
  const isa=activeRangers(state,catalog) && (babylon5Fleet(definition) || [...definition.boldTraits,...aliases,...granted,...acquired].some(trait=>/\bRanger\b/i.test(trait))) ? ["ISA"] : [];
  const forbidCorps=(!cardTextBlanked(state,card,catalog) && !!getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.cannotBePsiCorps) || effectAttachments(state, card.id,catalog).some(source=>source.attachedTo===card.id && !source.neutralized && ["support","innerCircle"].includes(source.zone) && !cardTextBlanked(state,source,catalog) && getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.hostCannotBePsiCorps);
  const president=presidentialClark(state,card,definition,catalog);
  return [...new Set([...(president?["Earth Alliance President"]:[]),...definition.boldTraits,...(definition.normalizedTraits??[]), ...aliases, ...granted,...acquired,...isa,...contextualCorps,...drakhAssistant,...contextualAssistant,...normalizedCharacterRoles(definition.primaryType,definition.printedRace,[...definition.boldTraits,...aliases,...granted,...acquired,...drakhAssistant]),...(card.racialHomeworldRace && ["support","innerCircle"].includes(card.zone)?[`${card.racialHomeworldRace} Homeworld`]:[])])].filter(trait => !(loseMercenary && /^Mercenary[.]?$/i.test(trait)) && !(president && /Earth Alliance Vice President/i.test(trait)) && !(forbidCorps && /psi corps/i.test(trait)) && !card.suppressedBoldTraits.some(suppressed => suppressed.toLowerCase() === trait.toLowerCase()));
}

/** Attack-local White Star Fleet permission; never a placed or permanent mark. */
export function elderFleetAssaultActive(state: MatchState, source: CardInstance, catalog: Map<string, CardDefinition>): boolean {
  if(state.attackContext?.attackerId!==source.id || cardTextBlanked(state,source,catalog))return false;
  const target=state.instances[state.attackContext.targetId],definition=target&&effectiveCatalogDefinition(catalog, target, state);
  return Boolean(getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.fleet?.elderFleetAssault && definition?.primaryType==="fleet" && effectiveLoyalties(target,definition,state,catalog).some(race=>["Shadow","Vorlon"].includes(race??"")));
}

/** Source-bestowed participation and leadership marks, never permanent tokens. */
export function conditionalAttachedMarkTotal(state: MatchState, host: CardInstance, mark: MarkName, catalog: Map<string, CardDefinition>): number {
  if(unstuckPlaceholder(host))return 0;
  if((state.abandonedSources?.length||effectRecipient(state))&&effectRecipient(state)!==host)return recipientStatRead(state,host,catalog,()=>conditionalAttachedMarkTotal(state,host,mark,catalog));
  if(inactiveCharacterBody(host))return 0;
  // Reuse blanking checks only within this synchronous read; never across mutations.
  if (projectionBlanking.get(state)?.catalog !== catalog) return withProjectionStatCache(state, catalog, () => conditionalAttachedMarkTotal(state, host, mark, catalog));
  if (host.zone !== "support" && host.zone !== "innerCircle") return 0;
  const definition=effectiveCatalogDefinition(catalog, host, state)!;
  const own=getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.selfTraitMark;
  const ownAmount=own?.mark===mark && !cardTextBlanked(state,host,catalog) && hasCharacterTrait(host,definition,own.trait,state,catalog)?own.amount:0;
  const leading = leadersForFleet(state, host.id).reduce((sum, source) => {
    // Most cards do not lead this host. Avoid an expensive text-blanking scan for them.
    if (source.neutralized || cardTextBlanked(state, source, catalog)) return sum;
    const effect = getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.ledFleetMark;
    return sum + (effect?.mark === mark ? effect.amount : 0);
  }, 0);
  const countedMark=!cardTextBlanked(state,host,catalog)?getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.markPerOtherControlledTrait:undefined;
  const otherMark=countedMark?.mark===mark && Object.values(state.instances).filter(card=>card.id!==host.id && card.controllerSeat===host.controllerSeat && ["support","innerCircle"].includes(card.zone) && hasCharacterTrait(card,effectiveCatalogDefinition(catalog, card, state)!,countedMark.trait,state,catalog)).length>=countedMark.minimum?countedMark.amount:0;
  const joinMarks=mark==="conspiracy"&&state.factions.some(f=>f.seatId===host.controllerSeat&&f.ambassadorInstanceId===host.id)?controlled(state,host.controllerSeat,"agenda").filter(c=>!c.faceDown).reduce((n,c)=>n+(c.effectCounters?.comeJoinMarks??0),0):0;
  const ambassadorAgendaMarks=state.factions.some(seat=>seat.seatId===host.controllerSeat && seat.ambassadorInstanceId===host.id)?activeAgendaPolicies(state,host.controllerSeat,catalog).reduce((n,e)=>n+(e.ambassadorMarks?.[mark]??0),0)+joinMarks:0;
  const agendaStrife=mark==="strife" && ["character","fleet"].includes(definition.primaryType) ? activeAgendaPolicies(state,host.controllerSeat,catalog).reduce((n,p)=>n+(p.allCharactersAndFleetsStrife??0),0):0;
  const locationStrife=mark==="strife" && definition.primaryType==="fleet" && !host.faceDown ? Object.values(state.instances).filter(source=>{
    if(!["support","innerCircle"].includes(source.zone) || source.faceDown || source.neutralized)return false;
    const race=getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.location?.fleetStrifeWhileInPlay;
    return Boolean(race && cardLoyalTo(host,definition,race,state,catalog) && !cardTextBlanked(state,source,catalog));
  }).length : 0;
  const ambassadorProvided=tableEnhancements(state,catalog).reduce((n,{source})=>{const grant=source.providedAmbassadorMarks?.[host.controllerSeat];return n+(grant?.active && grant.sourceGeneration===source.entryGeneration && grant.hostId===host.id && grant.hostGeneration===host.entryGeneration && state.factions.some(f=>f.seatId===host.controllerSeat && f.ambassadorInstanceId===host.id) && factionEnhancementSeats(state,source,{textActive:c=>!cardTextBlanked(state,c,catalog),identity:c=>effectiveCatalogDefinition(catalog, c, state)!.identityKey}).includes(host.controllerSeat)?grant.marks[mark]??0:0);},0);
  return ambassadorProvided + locationStrife + agendaStrife + otherMark + ambassadorAgendaMarks + councilAmbassadorPolicies(state,host,catalog).reduce((n,rule)=>n+(rule.marks?.[mark]??0),0) + ownAmount + (mark === "strife" && elderFleetAssaultActive(state, host, catalog) ? 1 : 0) + leading + effectAttachments(state, host.id,catalog).reduce((sum, source) => {
    if (source.attachedTo !== host.id || source.neutralized || (source.zone !== "support" && source.zone !== "innerCircle") || cardTextBlanked(state, source, catalog)) return sum;
    const enhancement=getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement;
    const typeMark=enhancement?.hostMarkWhileConflictType;
    const typeAmount=typeMark?.mark===mark && state.conflicts.some(conflict=>["initiated","resolved"].includes(conflict.status) && conflict.type===typeMark.type && conflict.commitments.some(entry=>entry.instanceId===host.id && (entry.entryGeneration===undefined || entry.entryGeneration===host.entryGeneration) && actionActive(state,entry.cardActionId)))?typeMark.amount:0;
    const effect = enhancement?.hostMarkWhileParticipatingUsing;
    if (!effect || effect.mark !== mark) return sum+typeAmount;
    return sum + typeAmount + (state.conflicts.some(conflict => (conflict.status === "initiated" || conflict.status === "resolved") && conflict.commitments.some(entry => entry.instanceId === host.id && entry.asAbility === effect.ability && (entry.entryGeneration === undefined || entry.entryGeneration === host.entryGeneration))) ? effect.amount : 0);
  }, 0);
}

export function agendaPowerAllowed(state:MatchState,seatId:string,definition:CardDefinition,catalog:Map<string,CardDefinition>):boolean {
  return !definition.printedRace || ["Neutral","None"].includes(definition.printedRace) || !controlled(state,seatId).some(card=>["support","innerCircle"].includes(card.zone) && !cardTextBlanked(state,card,catalog) && getBehavior(effectiveCatalogDefinition(catalog, card, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.forbidRacialAgendaPower);
}

export function factionTension(state:MatchState,from:FactionState,to:FactionState):number {
  const same=from.race===to.race;
  const left=same || state.civilWarRaces.includes(from.race)?from.factionId:from.race;
  const right=same || state.civilWarRaces.includes(to.race)?to.factionId:to.race;
  return state.tensions[tensionKey(left,right)]??state.tensions[tensionKey(from.race,to.race)]??2;
}
export function tensionRaceCount(state:MatchState,seat:FactionState,mutual:boolean):number {
  return new Set(state.factions.filter(other=>!other.eliminated && other.seatId!==seat.seatId && factionTension(state,other,seat)===1 && (!mutual || factionTension(state,seat,other)===1)).map(other=>other.race)).size;
}
export function conflictTargetsSeat(state:MatchState,conflict:MatchState["conflicts"][number],seatId:string):boolean {
 const seat=state.factions.find(f=>f.seatId===seatId),target=state.instances[conflict.targetCardId??conflict.targetLocationId??""];
 return conflict.targetFactionSeat===seatId || Boolean(seat&&conflict.targetRace===seat.race) || Boolean(target&&!target.uncontrolledGlobal&&target.controllerSeat===seatId);
}

/** Shared possessed faction-mark accounting, including source-bestowed and purged grants. */
export function factionMarkCount(state: MatchState, seat: FactionState, mark: MarkName, catalog: Map<string, CardDefinition>): number {
  const inPlay = (card: CardInstance) => ["support", "innerCircle", "agenda"].includes(card.zone);
  const definition = (card: CardInstance) => effectiveCatalogDefinition(catalog, card, state)!;
  const behavior = (card: CardInstance) => getBehavior(definition(card).behaviorRefsByRuleset[state.manifest.rulesetId]);
  const temporary = (card: CardInstance) => (card.temporaryMarkGrants ?? []).filter(grant => grant.mark === mark && grant.turn >= state.turn).reduce((sum, grant) => sum + grant.amount, 0);
  const instances = Object.values(state.instances);
  let total = 0;
  for (const card of instances.filter(card => card.controllerSeat === seat.seatId && inPlay(card))) {
    total+=recipientStatRead(state,card,catalog,()=>{
      let amount=0;
    if(unstuckPlaceholder(card))return definition(card).picturedMarksOnly?0:definition(card).printedMarks[mark]??0;
    if(inactiveCharacterBody(card)||continuityMarksSuppressed(state,card,catalog))return 0;
    if(!cardTextBlanked(state,card,catalog) && behavior(card)?.character?.ignoredMarks?.includes(mark))return 0;
    const bestowed = behavior(card)?.enhancement?.hostGrantsPrintedMarks || behavior(card)?.aftermath?.hostGrantsPrintedMarks;
    const groupBestowed = behavior(card)?.symbolicMarks || behavior(card)?.group?.ambassadorGrantsPrintedMarks || behavior(card)?.group?.entryCharacterMarks;
    if (bestowed && card.attachedTo) return 0;
    amount += contextualMarkTotal(state, card, mark, source => !cardTextBlanked(state, source, catalog), catalog) + (card.marks[mark] ?? 0) + (bestowed || groupBestowed || behavior(card)?.enhancement?.hostMarkWhileParticipatingUsing?.mark === mark ? 0 : Math.max(0, (definition(card).printedMarks[mark] ?? 0) - (card.purgedPrintedMarks?.[mark] ?? 0)));
    let granted = temporary(card) + conditionalAttachedMarkTotal(state, card, mark, catalog);
    if (card.id === seat.ambassadorInstanceId) granted += instances.filter(source => inPlay(source) && source.controllerSeat === seat.seatId &&
      behavior(source)?.group?.ambassadorGrantsPrintedMarks && !cardTextBlanked(state, source, catalog)).reduce((sum, source) => sum + (definition(source).printedMarks[mark] ?? 0), 0);
    for (const attached of instances) {
      if (attached.attachedTo !== card.id || !inPlay(attached) || attached.neutralized || !behavior(attached)?.aftermath?.hostGrantsPrintedMarks && cardTextBlanked(state, attached, catalog) || !(behavior(attached)?.aftermath?.hostGrantsPrintedMarks || behavior(attached)?.enhancement?.hostGrantsPrintedMarks || behavior(attached)?.enhancement?.hostMarks)) continue;
      granted += (attached.marks[mark] ?? 0) + (definition(attached).printedMarks[mark] ?? 0) + (behavior(attached)?.enhancement?.hostMarks?.[mark] ?? 0) + temporary(attached);
      const diverted=attached.unsungHostDiversions;if(diverted&&diverted.generation===attached.entryGeneration&&diverted.hostId===card.id&&diverted.hostGeneration===card.entryGeneration)granted-=diverted.marks[mark]??0;
    }
    amount += Math.max(0, granted - (card.purgedAttachedMarks?.[mark] ?? 0));
    if(higherCallingMultiplier(state,card,mark,catalog)>1)amount+=rawCharacterMarkCount(state,card,mark,catalog);
    if(mark==="destiny"||mark==="doom"){const raw=rawCharacterMarkCount(state,card,mark,catalog);amount+=sheridanMarkCount(state,card,mark,raw,()=>rawCharacterMarkCount(state,card,"destiny",catalog),c=>!cardTextBlanked(state,c,catalog))-raw;}

      return amount;
    });
  }
  return total;
}

/** Current possessed marks on one character, including source-bestowed and purged grants. */
export function continuityPolicy(state:MatchState,card:CardInstance,catalog:Map<string,CardDefinition>){const b=getBehavior(effectiveCatalogDefinition(catalog, card, state)?.behaviorRefsByRuleset[state.manifest.rulesetId]);return b?.agenda?.continuityPolicy??b?.fleet?.continuityPolicy??b?.conflict?.continuityPolicy??b?.character?.continuityPolicy??b?.enhancement?.continuityPolicy??b?.aftermath?.continuityPolicy??b?.group?.continuityPolicy??b?.location?.continuityPolicy??b?.event?.continuityPolicy;}
export function continuityCards(state:MatchState,catalog:Map<string,CardDefinition>,kind:import("@b5/card-behaviors").ContinuityCardPolicy){return activeStatSources(state).filter(c=>["support","innerCircle","agenda"].includes(c.zone)&&!c.faceDown&&continuityPolicy(state,c,catalog)===kind&&!cardTextBlanked(state,c,catalog));}
export function continuityMarksSuppressed(state:MatchState,card:CardInstance,catalog:Map<string,CardDefinition>):boolean{return card.neutralized&&effectAttachments(state,card.id,catalog).some(s=>s.attachedTo===card.id&&["support","innerCircle"].includes(s.zone)&&!s.faceDown&&continuityPolicy(state,s,catalog)==="injury"&&!cardTextBlanked(state,s,catalog));}
export function continuityCultureCount(state:MatchState,entry:FactionState,catalog:Map<string,CardDefinition>):number{return continuityCards(state,catalog,"culture").filter(c=>state.factions.find(f=>f.seatId===c.enhancedFactionSeat)?.race===entry.race).length;}
export function refreshContinuityApplications(state:MatchState,catalog:Map<string,CardDefinition>):void{const active=state.turnRules?.some(r=>r.kind==="balance"&&r.startTurn<=state.turn&&r.endTurn>=state.turn&&actionActive(state,r.cardActionId)),limit=active?Math.min(...state.factions.filter(f=>!f.eliminated).map(f=>effectiveInfluenceRating(state,f,catalog))):undefined;for(const entry of state.factions){if(entry.continuityApplication?.turn!==state.turn)entry.continuityApplication={turn:state.turn,applied:0};entry.continuityApplication.limit=limit;}}
const continuityVictoryStates=new WeakSet<MatchState>();
export function continuityVictoryActive(state:MatchState){return continuityVictoryStates.has(state);}
export function withContinuityVictory<T>(state:MatchState,fn:()=>T):T{continuityVictoryStates.add(state);try{return fn();}finally{continuityVictoryStates.delete(state);}}
function continuityVictoryPower(value:number,entry:FactionState,state?:MatchState,catalog?:Map<string,CardDefinition>):number{if(!state||!catalog||!continuityVictoryStates.has(state))return value;return continuityCards(state,catalog,"heavy").some(c=>c.effectCounters?.heavyActive===1&&!c.continuityHeavyExempt?.some(e=>e.generation===c.entryGeneration&&e.seat===entry.seatId&&(!e.operationId||state.operations.some(o=>o.id===e.operationId&&!o.reversed))))?Math.min(value,19):value;}

export function higherCallingMultiplier(state:MatchState,card:CardInstance,mark:MarkName,catalog:Map<string,CardDefinition>):number{if(unstuckPlaceholder(card))return 1;return ["shadow","vorlon"].includes(mark)&&(card.convertedCardType??effectiveCatalogDefinition(catalog, card, state)?.primaryType)==="character"&&["support","innerCircle"].includes(card.zone)&&continuityCards(state,catalog,"higher-calling").length?2:1;}
export function characterMarkCount(state: MatchState,card:CardInstance,mark:MarkName,catalog:Map<string,CardDefinition>):number {
  if(state.abandonedSources?.length&&effectRecipient(state)!==card)return recipientStatRead(state,card,catalog,()=>characterMarkCount(state,card,mark,catalog));
  return sheridanMarkCount(state,card,mark,rawCharacterMarkCount(state,card,mark,catalog),()=>rawCharacterMarkCount(state,card,"destiny",catalog),c=>!cardTextBlanked(state,c,catalog))*higherCallingMultiplier(state,card,mark,catalog);}
function rawCharacterMarkCount(state: MatchState,card:CardInstance,mark:MarkName,catalog:Map<string,CardDefinition>):number {
  if(unstuckPlaceholder(card)){const definition=effectiveCatalogDefinition(catalog,card,state)!;return definition.picturedMarksOnly?0:definition.printedMarks[mark]??0;}
  if(inactiveCharacterBody(card))return 0;
  if(continuityMarksSuppressed(state,card,catalog))return 0;
  if(!cardTextBlanked(state,card,catalog) && getBehavior(effectiveCatalogDefinition(catalog, card, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.ignoredMarks?.includes(mark))return 0;
  const seat=state.factions.find(seat=>seat.seatId===card.controllerSeat)!;
  const inPlay = (card: CardInstance) => ["support", "innerCircle", "agenda"].includes(card.zone);
  const definition = (card: CardInstance) => effectiveCatalogDefinition(catalog, card, state)!;
  const behavior = (card: CardInstance) => getBehavior(definition(card).behaviorRefsByRuleset[state.manifest.rulesetId]);
  const temporary = (card: CardInstance) => (card.temporaryMarkGrants ?? []).filter(grant => grant.mark === mark && grant.turn >= state.turn).reduce((sum, grant) => sum + grant.amount, 0);
  const instances = activeStatSources(state);
    const bestowed = behavior(card)?.enhancement?.hostGrantsPrintedMarks || behavior(card)?.aftermath?.hostGrantsPrintedMarks;
    const groupBestowed = behavior(card)?.symbolicMarks || behavior(card)?.group?.ambassadorGrantsPrintedMarks || behavior(card)?.group?.entryCharacterMarks;
    if (bestowed && card.attachedTo) return 0;
    const basic = contextualMarkTotal(state, card, mark, source => !cardTextBlanked(state, source, catalog), catalog) + (card.marks[mark] ?? 0) + (bestowed || groupBestowed || behavior(card)?.enhancement?.hostMarkWhileParticipatingUsing?.mark === mark ? 0 : Math.max(0, (definition(card).printedMarks[mark] ?? 0) - (card.purgedPrintedMarks?.[mark] ?? 0)));
    let granted = temporary(card) + conditionalAttachedMarkTotal(state, card, mark, catalog);
    if (card.id === seat.ambassadorInstanceId) granted += instances.filter(source => inPlay(source) && source.controllerSeat === seat.seatId &&
      behavior(source)?.group?.ambassadorGrantsPrintedMarks && !cardTextBlanked(state, source, catalog)).reduce((sum, source) => sum + (definition(source).printedMarks[mark] ?? 0), 0);
    for (const attached of effectAttachments(state, card.id,catalog)) {
      if (attached.attachedTo !== card.id || !inPlay(attached) || attached.neutralized || !behavior(attached)?.aftermath?.hostGrantsPrintedMarks && cardTextBlanked(state, attached, catalog) || !(behavior(attached)?.aftermath?.hostGrantsPrintedMarks || behavior(attached)?.enhancement?.hostGrantsPrintedMarks || behavior(attached)?.enhancement?.hostMarks)) continue;
      granted += (attached.marks[mark] ?? 0) + (definition(attached).printedMarks[mark] ?? 0) + (behavior(attached)?.enhancement?.hostMarks?.[mark] ?? 0) + temporary(attached);
      const diverted=attached.unsungHostDiversions;if(diverted&&diverted.generation===attached.entryGeneration&&diverted.hostId===card.id&&diverted.hostGeneration===card.entryGeneration)granted-=diverted.marks[mark]??0;
    }
    return basic + Math.max(0, granted - (card.purgedAttachedMarks?.[mark] ?? 0));
}

function conflictTargetsController(state: MatchState, conflict: MatchState["conflicts"][number], seatId: string): boolean {
  if (conflict.targetFactionSeat === seatId || conflict.pairTargets?.includes(seatId)) return true;
  if (conflict.targetLocationId) {
    const location = state.instances[conflict.targetLocationId];
    if (location?.controllerSeat === seatId) return true;
  }
  if (conflict.targetCardId) {
    const target = state.instances[conflict.targetCardId];
    if (target?.controllerSeat === seatId) return true;
  }
  return false;
}

function controllerAtWar(state: MatchState, seatId: string): boolean {
  return state.relations.some((relation) => relation.kind === "war" && relation.parties.includes(seatId));
}

function fleetMatchesLeadingFilters(
  state: MatchState,
  fleet: CardInstance,
  bonus: Pick<
    AbilityWhileBonus,
    "leadingFleetRace" | "leadingFleetTrait" | "leadingFleetName"
  >,
  catalog: Map<string, CardDefinition> | undefined,
): boolean {
  const definition = effectiveCatalogDefinition(catalog, fleet, state);
  if (!definition) return false;
  if (bonus.leadingFleetName && definition.name !== bonus.leadingFleetName) return false;
  if (bonus.leadingFleetRace && !cardLoyalTo(fleet,definition,bonus.leadingFleetRace,state,catalog)) return false;
  if (bonus.leadingFleetTrait) {
    const needle = bonus.leadingFleetTrait.toLowerCase();
    if (!definition.boldTraits.some((trait) => trait.toLowerCase().includes(needle))) return false;
  }
  return true;
}

function conflictHasBoldTrait(
  state: MatchState,
  conflict: MatchState["conflicts"][number],
  trait: string,
  catalog?: Map<string, CardDefinition>,
): boolean {
  const needle = trait.toLowerCase();
  if (conflict.cardInstanceId) {
    const instance = state.instances[conflict.cardInstanceId];
    const definition = instance ? effectiveCatalogDefinition(catalog, instance, state) : undefined;
    if (definition?.boldTraits.some((entry) => entry.toLowerCase().includes(needle))) return true;
  }
  return false;
}

function whileBonusApplies(
  state: MatchState,
  card: CardInstance,
  bonus: Pick<
    MilitaryWhileBonus & AbilityWhileBonus,
    | "role"
    | "conflictType"
    | "targetsController"
    | "targetsFactionOnly"
    | "targetsLocation"
    | "controllerTargetedWithoutParticipation"
    | "selfIsConflictTarget"
    | "whileAtWar"
    | "whileLeading"
    | "leadingFleetRace"
    | "leadingFleetTrait"
    | "leadingFleetName"
    | "leadingFleetRole"
    | "whileInitiatorIsController"
    | "conflictBoldTrait"
    | "anyParticipationRole"
  >,
  catalog?: Map<string, CardDefinition>,
): boolean {
  if (bonus.whileAtWar && !controllerAtWar(state, card.controllerSeat)) return false;

  const active = state.conflicts.filter(
    (conflict) => conflict.status === "initiated" || conflict.status === "resolved",
  );

  if (bonus.whileLeading) {
    return ledFleetIds(state, card).some(fleetId => {
    const fleet = state.instances[fleetId];
    if (!fleet || fleet.neutralized) return false;
    if (!fleetMatchesLeadingFilters(state, fleet, bonus, catalog)) return false;

    // Leading-only bonuses with no conflict gate (Harkar / Shakiri).
    if (
      !bonus.role &&
      !bonus.leadingFleetRole &&
      !bonus.conflictType &&
      !bonus.targetsController &&
      !bonus.targetsLocation &&
      !bonus.whileInitiatorIsController
    ) {
      return true;
    }

    for (const conflict of active) {
      if (bonus.conflictType && conflict.type !== bonus.conflictType) continue;
    if (bonus.targetsFactionOnly && conflict.targetFactionSeat !== card.controllerSeat && !conflict.pairTargets?.includes(card.controllerSeat)) continue;
      if (bonus.targetsController && !conflictTargetsController(state, conflict, card.controllerSeat)) continue;
      if (bonus.targetsLocation && !conflict.targetLocationId) continue;
      if (bonus.whileInitiatorIsController && conflict.initiatorSeat !== card.controllerSeat) continue;
      const fleetCommitment = conflict.commitments.find(
        (entry) => entry.instanceId === fleet.id && entry.role !== "leader" &&
          (entry.entryGeneration === undefined || entry.entryGeneration === fleet.entryGeneration) && actionActive(state, entry.cardActionId),
      );
      if (!fleetCommitment) continue;
      if (bonus.leadingFleetRole === "support" && fleetCommitment.role !== "support") continue;
      if (bonus.leadingFleetRole === "oppose" && fleetCommitment.role !== "oppose") continue;
      return true;
    }
    return false;
    });
  }

  // War-only bonuses with no conflict participation gate still apply.
  if (
    bonus.whileAtWar &&
    !bonus.role &&
    !bonus.conflictType &&
    !bonus.targetsController &&
    !bonus.targetsLocation &&
    !bonus.selfIsConflictTarget &&
    !bonus.controllerTargetedWithoutParticipation &&
    !bonus.whileInitiatorIsController
  ) {
    return true;
  }

  for (const conflict of active) {
    if (bonus.conflictType && conflict.type !== bonus.conflictType) continue;
    if (bonus.targetsFactionOnly && conflict.targetFactionSeat !== card.controllerSeat && !conflict.pairTargets?.includes(card.controllerSeat)) continue;
    if (bonus.conflictBoldTrait && !conflictHasBoldTrait(state, conflict, bonus.conflictBoldTrait, catalog)) continue;
    if (bonus.targetsController && !conflictTargetsController(state, conflict, card.controllerSeat)) continue;
    if (bonus.targetsLocation && !conflict.targetLocationId) continue;
    if (bonus.selfIsConflictTarget && conflict.targetCardId !== card.id) continue;
    if (bonus.whileInitiatorIsController && conflict.initiatorSeat !== card.controllerSeat) continue;

    if (bonus.controllerTargetedWithoutParticipation) {
      if (conflictTargetsController(state, conflict, card.controllerSeat)) return true;
      continue;
    }

    if (bonus.selfIsConflictTarget) return true;

    const commitment = conflict.commitments.find((entry) => {
      if (entry.instanceId !== card.id) return false;
      if ((entry.entryGeneration !== undefined && entry.entryGeneration !== card.entryGeneration) || !actionActive(state, entry.cardActionId)) return false;
      if (bonus.anyParticipationRole) {
        if(entry.role==="leader")return entry.leadingFleetId ? ledFleetIds(state,card).includes(entry.leadingFleetId) : ledFleetIds(state,card).some(id=>conflict.commitments.some(other=>other.instanceId===id && other.role!=="leader"));
        return true;
      }
      return entry.role !== "leader";
    });
    if (!commitment) continue;
    if (bonus.role === "support" && commitment.role !== "support") continue;
    if (bonus.role === "oppose" && commitment.role !== "oppose") continue;
    return true;
  }
  return false;
}

function militaryWhileBonus(state: MatchState, card: CardInstance, bonus: MilitaryWhileBonus): number {
  return whileBonusApplies(state, card, bonus) ? bonus.amount : 0;
}

function abilityWhileBonus(
  state: MatchState,
  card: CardInstance,
  bonus: AbilityWhileBonus,
  ability: AbilityName,
  catalog?: Map<string, CardDefinition>,
): number {
  if (bonus.ability !== ability) return 0;
  return whileBonusApplies(state, card, bonus, catalog) ? bonus.amount : 0;
}

export const ABILITIES: readonly AbilityName[] = ["diplomacy", "intrigue", "psi", "military", "leadership"];

export interface Rng {
  float(label: string): number;
  shuffle<T>(items: readonly T[], label: string): T[];
  state(): number;
}

export function makeRng(state: MatchState): Rng {
  return {
    float(label: string) {
      state.randomState = state.privateRandom ? privateRandomWord(state.privateRandom)
        : (Math.imul(1664525, state.randomState) + 1013904223) >>> 0;
      state.randomLog.push(`${label}:${state.randomState}`);
      return state.randomState / 4294967296;
    },
    shuffle(items, label) {
      const arr = [...items];
      for (let i = arr.length - 1; i > 0; i -= 1) {
        const j = Math.floor(this.float(label) * (i + 1));
        const swap = arr[i];
        arr[i] = arr[j];
        arr[j] = swap;
      }
      return arr;
    },
    state: () => state.randomState,
  };
}

export function faction(state: MatchState, seatId: string): FactionState {
  const found = state.factions.find((entry) => entry.seatId === seatId);
  if (!found) throw new Error(`Unknown seat ${seatId}`);
  return found;
}

export function instancesOf(state: MatchState, seatId: string, zone?: CardInstance["zone"]): CardInstance[] {
  if(state.privateZoneCustody&&zone&&["hand","deck","submitted","crusade"].includes(zone))return Object.values(state.instances).filter(card=>card.zone===zone&&zoneCustodian(state,card)===seatId);
  const scope = projectionBlanking.get(state);
  if (scope) {
    if (!scope.owned) {
      scope.owned = new Map();
      for (const id in state.instances) {
        if (!Object.hasOwn(state.instances, id)) continue;
        const card = state.instances[id], cards = scope.owned.get(card.ownerSeat) ?? [];
        cards.push(card); scope.owned.set(card.ownerSeat, cards);
      }
    }
    const cards = scope.owned.get(seatId) ?? [];
    return zone ? cards.filter(card => card.zone === zone) : cards.slice();
  }
  const cards: CardInstance[] = [];
  for (const id in state.instances) {
    if (!Object.hasOwn(state.instances, id)) continue;
    const card = state.instances[id];
    if (card.ownerSeat === seatId && (!zone || card.zone === zone)) cards.push(card);
  }
  return cards;
}

export function controlled(state: MatchState, seatId: string, zone?: CardInstance["zone"]): CardInstance[] {
  const scope = projectionBlanking.get(state);
  if (!scope) {
    const cards: CardInstance[] = [];
    for (const id in state.instances) {
      if (!Object.hasOwn(state.instances, id)) continue;
      const card = state.instances[id];
      if (!card.uncontrolledGlobal && card.controllerSeat === seatId && (!zone || card.zone === zone)) cards.push(card);
    }
    return cards;
  }
  if (!scope.controlled) {
    scope.controlled = new Map();
    for (const id in state.instances) {
      if (!Object.hasOwn(state.instances, id)) continue;
      const card = state.instances[id];
      if (card.uncontrolledGlobal) continue;
      const cards = scope.controlled.get(card.controllerSeat) ?? [];
      cards.push(card); scope.controlled.set(card.controllerSeat, cards);
    }
  }
  const cards = scope.controlled.get(seatId) ?? [];
  return zone ? cards.filter(card => card.zone === zone) : cards.slice();
}

export function availableOrdinary(entry: FactionState): number {
  return Math.max(0,entry.influenceRating - entry.appliedInfluence - restrictedRestored(entry));
}

export function restrictedRestored(entry:FactionState):number{return Math.min(Math.max(0,entry.influenceRating-entry.appliedInfluence),(entry.restrictedRestorations??[]).reduce((sum,grant)=>sum+grant.remaining,0));}
export function reconcileRestrictedInfluence(entry:FactionState):void{
 let excess=Math.max(0,(entry.restrictedRestorations??[]).reduce((sum,grant)=>sum+grant.remaining,0)-Math.max(0,entry.influenceRating-entry.appliedInfluence));
 for(const grant of entry.restrictedRestorations??[]){const lost=Math.min(excess,grant.remaining);grant.remaining-=lost;excess-=lost;}
}
export function developmentSpendable(entry:FactionState):number{return spendable(entry)+restrictedRestored(entry);}
/** Restored influence is reserved for promotion and fleet repair, never sponsorship. */
export function applyDevelopmentInfluence(entry:FactionState,amount:number):string|null{
 reconcileRestrictedInfluence(entry);
 if(amount<0 || !Number.isFinite(amount))return "Influence costs cannot be negative.";
 if(developmentSpendable(entry)<amount)return "Not enough influence.";
 if(entry.continuityApplication?.limit!==undefined&&amount>entry.continuityApplication.limit-entry.continuityApplication.applied)return "Balance prevents this influence application.";
 let restricted=Math.min(amount,restrictedRestored(entry)),used=restricted;
 const error=applyInfluence(entry,amount-restricted);if(error)return error;
 for(const grant of entry.restrictedRestorations??[]){const spent=Math.min(grant.remaining,restricted);grant.remaining-=spent;restricted-=spent;}
 if(entry.continuityApplication)entry.continuityApplication.applied+=used;entry.appliedInfluence+=used;return null;
}

export function spendable(entry: FactionState): number {
  return Math.min(availableOrdinary(entry) + entry.temporaryInfluence+(entry.reactionBudgetQuote?.active?entry.reactionBudgetQuote.amount:0),entry.continuityApplication?.limit===undefined?Infinity:Math.max(0,entry.continuityApplication.limit-entry.continuityApplication.applied));
}

export function applyInfluence(entry: FactionState, amount: number, payment?: { ordinary?: number; temporary?: number }): string | null {
  if (amount < 0) return "Influence costs cannot be negative.";
  if (amount === 0) return null;
  const planned = planInfluencePayment(amount, availableOrdinary(entry), entry.temporaryInfluence,
    entry.continuityApplication?.limit === undefined ? Infinity : spendable(entry),
    payment?.ordinary ?? 0, payment?.temporary ?? 0,
    payment?.ordinary === undefined && payment?.temporary === undefined);
  if (typeof planned === "number") {
    switch (planned) {
      case PaymentRejection.Balance: return "Balance prevents this influence application.";
      case PaymentRejection.IncorrectTotal: return "Payment does not match the cost.";
      case PaymentRejection.InsufficientInfluence: return "Not enough influence.";
    }
  }
  const [ordinary, temporary] = planned;
  if(entry.continuityApplication)entry.continuityApplication.applied+=amount;
  entry.appliedInfluence += ordinary;
  entry.temporaryInfluence -= temporary;
  let expiringPayment = temporary;
  for (const grant of entry.scheduledInfluence ?? []) if (grant.activated && !grant.suspended && !grant.purpose && expiringPayment > 0) { const used = Math.min(expiringPayment, grant.remaining ?? grant.amount); grant.remaining = (grant.remaining ?? grant.amount) - used;if(grant.allowanceSpent!==undefined)grant.allowanceSpent+=used; expiringPayment -= used; }
  return null;
}

export function conflictSupporterCount(state: MatchState, conflict: MatchState["conflicts"][number]): number {
  const live = (entry: MatchState["conflicts"][number]["commitments"][number]) => {
    const card = state.instances[entry.instanceId];
    return card && (card.zone === "support" || card.zone === "innerCircle") && (entry.entryGeneration === undefined || entry.entryGeneration === card.entryGeneration);
  };
  return new Set(conflict.commitments.filter(entry => live(entry) && actionActive(state,entry.cardActionId) && (entry.role === "support" || (entry.role === "leader" && conflict.commitments.some(fleet => fleet.role === "support" && live(fleet) && fleet.instanceId === (entry.leadingFleetId ?? state.instances[entry.instanceId]?.leaderOf))))).map(entry => entry.instanceId)).size;
}

export function gainInfluence(
  state: MatchState,
  entry: FactionState,
  amount: number,
  opts?: { conflictId?: string; printedReward?:boolean; catalog?:Map<string,CardDefinition> },
): void {
  if(amount>0&&!opts?.conflictId&&opts?.catalog&&tableEnhancements(state,opts.catalog).some(({effect})=>effect.ongoingPolicy==="worth"))return;
  if(amount>0&&state.turnRules?.some(r=>r.kind==="influence-gain-ban"&&r.targetSeat===entry.seatId&&r.startTurn<=state.turn&&r.endTurn>=state.turn))return;
  if(amount>0&&state.isa.exists&&state.isa.members.includes(entry.seatId)&&state.turnRules?.some(r=>r.kind==="allies-income-ban"&&r.actorSeat!==entry.seatId&&r.startTurn<=state.turn&&r.endTurn>=state.turn))return;
  const conflict = opts?.conflictId ? state.conflicts.find(entry => entry.id === opts.conflictId) : undefined;
  if(conflict && getBehavior(conflict.behaviorId)?.conflict?.printedInfluenceOnly && !conflict.declarationBlankedAtReveal && !opts?.printedReward)return;
  if(conflict?.incomeVeto && entry.seatId===conflict.initiatorSeat)return;
  if (conflict && conflict.initiatorSeat === entry.seatId && (conflict.supportingParticipantCount ?? conflictSupporterCount(state, conflict)) <= 3 && state.conflictPolicies?.some(effect => effect.kind === "insufficient-support" && effect.conflictId === conflict.id && effect.startTurn <= state.turn && effect.endTurn >= state.turn)) return;
  if(conflict && state.conflictPolicies?.some(effect=>effect.kind==="no-conflict-gains" && effect.conflictId===conflict.id && effect.startTurn<=state.turn && effect.endTurn>=state.turn))return;
  if(conflict && state.turnRules?.some(effect=>effect.kind==="no-conflict-income" && effect.targetSeat===entry.seatId && effect.startTurn<=state.turn && effect.endTurn>=state.turn))return;
  if(conflict && amount>0){for(const redirect of state.conflictIncomeRedirects??[])if(!redirect.canceled && redirect.conflictId===conflict.id && redirect.turn===state.turn){const recipient=state.factions.find(f=>f.seatId===redirect.actor && !f.eliminated);if(recipient)entry=recipient;}}
  if(conflict && state.turnRules?.some(effect=>effect.kind==="no-conflict-income" && effect.targetSeat===entry.seatId && effect.startTurn<=state.turn && effect.endTurn>=state.turn))return;
  if(amount>0 && state.phase==="action"){
    let recipient=entry;
    for(const actor of state.initiative.length?state.initiative:state.factions.map(f=>f.seatId))for(const effect of state.zathrasEffects??[]){
      if(effect.kind!=="intercept-influence" || effect.actor!==actor || effect.target!==recipient.seatId || effect.turn!==state.turn || !actionActive(state,effect.cardActionId))continue;
      const next=state.factions.find(f=>f.seatId===actor);if(next && !next.eliminated)recipient=next;
    }
    entry=recipient;
  }
  if(amount>0&&Object.values(state.instances).some(c=>["support","innerCircle"].includes(c.zone)&&!c.faceDown&&c.demonstrativeVictims?.includes(entry.seatId)&&!(opts?.catalog?cardTextBlanked(state,c,opts.catalog):c.suppressed))&&!(opts?.catalog&&Object.values(state.instances).some(c=>["support","innerCircle"].includes(c.zone)&&(c.racialHomeworldRace??effectiveRace(c,effectiveCatalogDefinition(opts.catalog!, c, state)!,state,opts.catalog))===entry.race&&(c.racialHomeworldRace||getBehavior(effectiveCatalogDefinition(opts.catalog!, c, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.location?.racialHomeworld))))amount=Math.min(amount,Math.max(0,1-state.operations.filter(o=>o.kind==="gainInfluence"&&o.seatId===entry.seatId&&o.effectTurn===state.turn&&o.amount>0).reduce((n,o)=>n+o.amount,0)));
  const qualifiesHeavy=amount>0&&opts?.conflictId&&opts.catalog&&powerOf(entry,state,opts.catalog)>=19;
  const operationId=`op-${state.nextSerial}`;
  if(qualifiesHeavy)for(const source of continuityCards(state,opts!.catalog!,"heavy"))if(source.effectCounters?.heavyActive===1)(source.continuityHeavyExempt??=[]).push({seat:entry.seatId,generation:source.entryGeneration,operationId});
  entry.influenceRating += amount;
  if(opts?.catalog)refreshContinuityApplications(state,opts.catalog);
  state.operations.push({
    id: `op-${state.nextSerial++}`,
    kind: "gainInfluence",
    effectPhase:state.phase,
    effectTurn:state.turn,
    seatId: entry.seatId,
    amount,
    reversible: true,
    reversed: false,
    conflictId: opts?.conflictId,
  });
}

/** Only active public sources contribute table policies; the raw catalog is never mutated. */
export function tableEnhancements(state:MatchState,catalog:Map<string,CardDefinition>) {
  const scope = projectionBlanking.get(state);
  if (!scope || scope.catalog !== catalog) return uncachedTableEnhancements(state, catalog);
  return scope.enhancements ??= uncachedTableEnhancements(state, catalog);
}
function uncachedTableEnhancements(state:MatchState,catalog:Map<string,CardDefinition>) {
  return activeStatSources(state).flatMap(source=>{
    const effect=getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement;
    return effect && (!effect.activated?.requireFactionEnhancement || Boolean(source.enhancedFactionSeat)) && ["support","innerCircle"].includes(source.zone) && !source.neutralized && !source.faceDown && !cardTextBlanked(state,source,catalog) ? [{source,effect}] : [];
  });
}

/** A suspended treaty remains on the board, but supplies no trade permission or income. */
/** Global aftermath policies become active only after their successful conflict conversion. */
export function activeIsaAftermaths(state:MatchState,catalog:Map<string,CardDefinition>,kind:"free-trade"|"universal-policeman"):CardInstance[]{
  return Object.values(state.instances).filter(source=>source.activeIsaAftermathPolicy && source.zone==="support" && !source.faceDown && !cardTextBlanked(state,source,catalog) && getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.isaAftermathPolicy===kind);
}
/** R1 Civil War: agreements survive reunification and are suppressed outside their signing phase. */
export function diplomaticStateActive(state:MatchState,relation:Pick<MatchState["relations"][number],"id"|"kind"|"parties"> & {duringCivilWar?:boolean;civilWarRacesAtCreation?:string[]}):boolean{
  if(relation.kind==="war")return true;
  const races=[...new Set(relation.parties.map(id=>state.factions.find(f=>f.seatId===id)?.race).filter((race):race is string=>Boolean(race)))];
  if(relation.civilWarRacesAtCreation)return races.every(race=>state.civilWarRaces.includes(race)===relation.civilWarRacesAtCreation!.includes(race));
  return (relation.duringCivilWar??false)===races.some(race=>state.civilWarRaces.includes(race));
}
export function activeFreeTrade(state:MatchState,relation:Pick<MatchState["relations"][number],"id"|"kind"|"parties"> & {duringCivilWar?:boolean;civilWarRacesAtCreation?:string[]},catalog:Map<string,CardDefinition>):boolean {
  if(!diplomaticStateActive(state,relation))return false;
  if(state.stateNegations?.some(n=>n.relationId===relation.id && n.turn===state.turn))return false;
  if(relation.kind!=="free-trade" || relation.parties.length!==2)return false;
  if(state.isa.exists && relation.parties.some(seat=>state.isa.members.includes(seat)) && activeIsaAftermaths(state,catalog,"free-trade").length)return false;
  if(tableEnhancements(state,catalog).some(({effect})=>effect.suspendAllFreeTrade))return false;
  const policies=tableEnhancements(state,catalog).filter(({effect})=>effect.suspendFreeTradeAtTension!==undefined);
  if(!policies.length)return true;
  const seats=relation.parties.map(id=>state.factions.find(seat=>seat.seatId===id));
  if(seats.some(seat=>!seat || seat.eliminated))return false;
  const [a,b]=seats;
  return !policies.some(({effect})=>
    [state.tensions[tensionKey(a!.race,b!.race)] ?? 2,state.tensions[tensionKey(b!.race,a!.race)] ?? 2,
     ...(a!.race===b!.race ? [state.tensions[tensionKey(a!.factionId,b!.factionId)] ?? 2,state.tensions[tensionKey(b!.factionId,a!.factionId)] ?? 2] : [])].some(t=>t>=effect.suspendFreeTradeAtTension!));
}

export function shadowWarThreshold(state:MatchState,catalog:Map<string,CardDefinition>):number {
  if (projectionBlanking.get(state)?.catalog !== catalog) return withProjectionStatCache(state,catalog,()=>shadowWarThreshold(state,catalog));
  const locations=activeStatSources(state).reduce((sum,card)=>{
    if(!["support","innerCircle"].includes(card.zone) || card.faceDown || card.neutralized)return sum;
    const adjustment=getBehavior(effectiveCatalogDefinition(catalog, card, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.location?.shadowWarThresholdAdjustment;
    if(adjustment===undefined || cardTextBlanked(state,card,catalog))return sum;
    return sum+adjustment;
  },0);
  return 20+locations+tableEnhancements(state,catalog).reduce((sum,{effect})=>sum+(effect.shadowWarThresholdAdjustment??0)+(effect.shadowWarThresholdPerBabylon ? Math.floor(effectiveBabylonInfluence(state,catalog)/effect.shadowWarThresholdPerBabylon) : 0),0);
}

/** Live resistance counts Members, not every character with a Kha'Ri title. */
export function tableCharacterResistance(state:MatchState,card:CardInstance,catalog:Map<string,CardDefinition>,trace?:(source:CardInstance|undefined,amount:number,condition?:string)=>void):number {
  const def=effectiveCatalogDefinition(catalog, card, state)!;
  if(!["support","innerCircle"].includes(card.zone) || def.primaryType!=="character")return 0;
  const council=councilAmbassadorPolicies(state,card,catalog).reduce((n,rule)=>n+(rule.resistance??0),0);
  if(council && trace){const source=activeStatSources(state).find(source=>source.zone==="agenda" && source.controllerSeat===card.controllerSeat && !source.faceDown && !cardTextBlanked(state,source,catalog) && getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda?.homeCouncil);trace(source,council,"Council ambassador protection");}
  return council+tableEnhancements(state,catalog).reduce((total,{source,effect})=>{
    const members=effect.characterTraitAura?.resistMembers;
    if(!members || !hasCharacterTrait(card,def,members.trait,state,catalog))return total;
    const amount=Math.floor(Object.values(state.instances).filter(member=>["support","innerCircle"].includes(member.zone) && hasCharacterTrait(member,effectiveCatalogDefinition(catalog, member, state)!,members.trait,state,catalog)).length/members.per);
    trace?.(source,amount,`From ${members.trait} characters in play`);
    return total+amount;
  },0);
}

/** Effective influence rating including continuous location Free Trade bonuses. */
/** Distinct active diplomatic states, independent of the reconciled application ledger. */
/**
 * Ongoing Influence Rating bonuses the engine folds into the stored rating (R1 p. 8): distinct active diplomatic
 * states, ISA membership and its Free Trade aftermaths, and locations paying their controller while in Free Trade.
 * `reconcileDiplomaticRatings` applies the change, so spending, building and initiative see it (R1 pp. 11, 20).
 */
export function diplomaticRatingBonusFor(state:MatchState,entry:FactionState,catalog:Map<string,CardDefinition>):number {
  if(entry.eliminated)return 0;
  let bonus=ongoingRatingBonusFor(state,entry,catalog);
  if(!state.relations.some(r=>r.ratingBonus && r.parties.includes(entry.seatId)))return bonus;
  const groups=new Map<string,number>();
  for(const relation of state.relations){
    if(!relation.ratingBonus || !relation.parties.includes(entry.seatId) || !(relation.kind==="free-trade"?activeFreeTrade(state,relation,catalog):diplomaticStateActive(state,relation)))continue;
    const key=relation.treaty?.id??relation.id;groups.set(key,Math.max(groups.get(key)??0,relation.ratingBonus));
  }
  for(const value of groups.values())bonus+=value;
  return bonus;
}

function ongoingRatingBonusFor(state:MatchState,entry:FactionState,catalog:Map<string,CardDefinition>):number {
  let bonus = state.isa.exists && state.isa.members.includes(entry.seatId) ? 2*activeIsaAftermaths(state,catalog,"free-trade").length : 0;
  if(state.isa.exists&&state.isa.sourceId&&state.isa.members.includes(entry.seatId)){
    const endpoint=(f:FactionState)=>state.civilWarRaces.includes(f.race)?f.factionId:f.race,own=endpoint(entry);
    bonus+=new Set(state.factions.filter(f=>!f.eliminated&&state.isa.members.includes(f.seatId)&&endpoint(f)!==own).map(endpoint)).size;
  }
  const hasFreeTrade = state.relations.some(
    (relation) => activeFreeTrade(state,relation,catalog) && relation.parties.includes(entry.seatId),
  );
  if (hasFreeTrade) {
    for (const card of Object.values(state.instances)) {
      if (card.controllerSeat !== entry.seatId) continue;
      if (card.zone !== "support" && card.zone !== "innerCircle") continue;
      const definition = effectiveCatalogDefinition(catalog, card, state);
      if (!definition || definition.primaryType !== "location" || cardTextBlanked(state, card, catalog)) continue;
      const behaviorId =
        definition.behaviorRefsByRuleset[state.manifest.rulesetId] ?? Object.values(definition.behaviorRefsByRuleset)[0];
      const amount = getBehavior(behaviorId)?.location?.controllerInfluenceWhileFreeTrade ?? 0;
      bonus += amount;
    }
  }
  return bonus;
}

export function effectiveInfluenceRating(
  state: MatchState,
  entry: FactionState,
  catalog: Map<string, CardDefinition>,
): number {
  let bonus=continuityCards(state,catalog,"nexus").filter(c=>c.zone==="agenda"&&c.controllerSeat===entry.seatId).length*Math.floor(factionMarkCount(state,entry,"destiny",catalog)/3)-(entry.reactionNexusRating??0);
  // Bonuses not yet folded into the stored rating by the next reconciliation.
  bonus+=diplomaticRatingBonusFor(state,entry,catalog)-(entry.diplomaticRatingBonus??0);
  return entry.influenceRating + bonus;
}

export function loseInfluence(entry: FactionState, amount: number, floor: number): number {
  const actual = Math.min(amount, Math.max(0, entry.influenceRating - floor));
  const fromApplied = Math.min(entry.appliedInfluence, actual);
  entry.appliedInfluence -= fromApplied;
  entry.influenceRating -= actual;
  reconcileRestrictedInfluence(entry);
  return actual;
}

export function loseNonPlayer(current: number, amount: number): number {
  return Math.max(0, current - amount);
}

export function transferInfluence(from: FactionState, to: FactionState, amount: number, conflictGain?: { state: MatchState; conflictId?: string; catalog?:Map<string,CardDefinition>; gain?:(to:FactionState,amount:number)=>void }): string | null {
  if (from.influenceRating - amount < 3) return "That transfer would drop the donor below 3 influence.";
  loseInfluence(from, amount, 3);
  if(conflictGain?.gain)conflictGain.gain(to,amount);
  else if (conflictGain) gainInfluence(conflictGain.state, to, amount, { conflictId: conflictGain.conflictId,catalog:conflictGain.catalog });
  else to.influenceRating += amount;
  return null;
}

function continuousActive(state: MatchState | undefined, mod: CardInstance["continuous"][number], catalog?:Map<string,CardDefinition>): boolean {
  if (!state) return true;
  const recipient=effectRecipient(state),effectSource=state.instances[mod.sourceId];
  if(recipient&&effectSource&&catalog&&(mod.sourceGeneration===undefined||mod.sourceGeneration===effectSource.entryGeneration)&&!cardEffectApplies(state,effectSource,recipient,catalog,{textActive:source=>withEffectRecipient(state,undefined,()=>!cardTextBlanked(state,source,catalog))}))return false;
  if (!ongoingActionActive(state, mod)) return false;
  if (mod.until === "endOfTurn" || mod.until === "permanent") return true;
  const source = state.instances[mod.sourceId];
  if(mod.family==="oblivion"&&source&&catalog&&cardTextBlanked(state,source,catalog))return false;
  if (!source || (source.neutralized && !state.sourceActions?.some(action=>action.id===mod.cardActionId && action.boost?.spec.worksWhileNeutralized) && !theoActionNeutralizationAllowed(state,source,mod.cardActionId)) || (mod.sourceGeneration !== undefined && (source.entryGeneration !== mod.sourceGeneration || (source.zone !== "support" && source.zone !== "innerCircle")))) return false;
  if (mod.until === "whileSourceRotated") return (!catalog || mod.family==="assistant" || mod.family==="assistant-printed-bonus" || !cardTextBlanked(state,source,catalog)) && (mod.cardActionId ? true : source.rotated);
  if (mod.until === "whileSourceInPlay") {
    return source.zone === "support" || source.zone === "innerCircle" || source.zone === "agenda";
  }
  return true;
}

export function markedSupporterOppositionBonus(state:MatchState,card:CardInstance,ability:AbilityName,catalog:Map<string,CardDefinition>):number {
  const definition=effectiveCatalogDefinition(catalog, card, state)!;
  if(definition.primaryType!=="character")return 0;
  let total=0;
  for(const source of activeStatSources(state)) {
    const effect=getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.group?.opposingCharacterBonusAgainstMarkedSupporter;
    if(!effect || !["support","innerCircle"].includes(source.zone) || cardTextBlanked(state,source,catalog) || !cardLoyalTo(card,definition,effect.race,state,catalog))continue;
    const applies=conflictsForCard(state, card.id).some(conflict=>(conflict.status==="initiated"||conflict.status==="resolved") && conflict.commitments.some(entry=>entry.instanceId===card.id && entry.role==="oppose" && entry.asAbility===ability && (entry.entryGeneration===undefined||entry.entryGeneration===card.entryGeneration)) && conflict.commitments.some(entry=>{const supporter=state.instances[entry.instanceId];return entry.role==="support" && supporter && ["support","innerCircle"].includes(supporter.zone) && (entry.entryGeneration===undefined||entry.entryGeneration===supporter.entryGeneration) && effectiveCatalogDefinition(catalog, supporter, state)?.primaryType==="character" && characterMarkCount(state,supporter,effect.mark,catalog)>0;}));
    if(applies)total+=effect.amount;
  }
  return total;
}

export function agendaRoundSpecies(card:CardInstance,definition:CardDefinition,species:string,state:MatchState,catalog:Map<string,CardDefinition>):boolean{
  definition=effectiveInstanceDefinition(card,definition,state,catalog);if(!cardLoyalTo(card,definition,"Non-Aligned",state,catalog))return false;return definition.species.some(s=>s.toLowerCase()===species.toLowerCase())||`${definition.name} ${[...definition.boldTraits,...(definition.normalizedTraits??[])].join(" ")}`.toLowerCase().includes(species.toLowerCase());}

/** The printed layer includes reviewed agenda changes, before ordinary bonuses. */
export function effectivePrintedAbility(card:CardInstance,definition:CardDefinition,ability:AbilityName,state?:MatchState,catalog?:Map<string,CardDefinition>):number {
  if(state&&catalog&&state.abandonedSources?.length&&effectRecipient(state)!==card)
    return recipientStatRead(state,card,catalog,()=>effectivePrintedAbility(card,definition,ability,state,catalog));
  if(state&&unstuckPlaceholder(card))return 0;
  definition=effectiveInstanceDefinition(card,definition,state,catalog);
  if(inactiveCharacterBody(card))return 0;
  const chosen=state&&catalog&&["character","location"].includes(card.convertedCardType??definition.primaryType)&&["support","innerCircle"].includes(card.zone)&&Object.values(state.instances).some(source=>source.controllerSeat===card.controllerSeat&&source.zone==="agenda"&&!source.faceDown&&!source.neutralized&&!cardTextBlanked(state,source,catalog)&&getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda?.agendaRoundPolicy==="chosen"&&!!source.agendaRoundData?.species&&agendaRoundSpecies(card,definition,source.agendaRoundData.species,state,catalog));
  const ignoredDelta=state&&catalog&&state.abandonedSources?.length ? state.operations.filter(operation=>
    operation.kind==="printedAbility" && !operation.reversed && operation.targetInstanceId===card.id &&
    operation.targetEntryGeneration===card.entryGeneration && operation.ability===ability && operation.sourceInstanceId &&
    state.instances[operation.sourceInstanceId]?.entryGeneration===operation.sourceGeneration &&
    !cardEffectApplies(state,state.instances[operation.sourceInstanceId],card,catalog,{textActive:entry=>withEffectRecipient(state,undefined,()=>!cardTextBlanked(state,entry,catalog))})).reduce((sum,operation)=>sum+operation.amount,0) : 0;
  let value=Math.max(0,(definition.printedAbilities[ability]??0)*(chosen?2:1)+(card.printedDelta[ability]??0)-ignoredDelta);
  if(state && catalog && ability==="leadership" && definition.primaryType==="character" && ["support","innerCircle"].includes(card.zone) && hasCharacterTrait(card,definition,"Ranger",state,catalog))for(const policy of activeAgendaPolicies(state,card.controllerSeat,catalog))value=Math.max(value,policy.rangerPrintedLeadership??0);
  return value;
}

function attachedAbilityAmount(state:MatchState|undefined,card:CardInstance,sourceId:string,ability:AbilityName,amount:number,catalog:Map<string,CardDefinition>|undefined):number{if(ability!=="psi"||amount<=0||!state||!catalog||!["support","innerCircle"].includes(card.zone)||cardTextBlanked(state,card,catalog)||!getBehavior(effectiveCatalogDefinition(catalog, card, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.doubleAttachedPsiBonuses)return amount;const source=state.instances[sourceId],def=source&&effectiveCatalogDefinition(catalog, source, state);return source&&source.attachedTo===card.id&&["support","innerCircle"].includes(source.zone)&&["enhancement","aftermath"].includes(source.convertedCardType??def?.primaryType??"")?2*amount:amount;}

export function baseAbility(
  card: CardInstance,
  definition: CardDefinition,
  ability: AbilityName,
  state?: MatchState,
  catalog?:Map<string,CardDefinition>,
): number {
  definition=effectiveInstanceDefinition(card,definition,state,catalog);
  if (card.zeroed) return 0;
  const printed = Math.max(0,effectivePrintedAbility(card,definition,ability,state,catalog)+(state&&catalog?effectAttachments(state,card.id,catalog).filter(s=>s.attachedTo===card.id&&["support","innerCircle"].includes(s.zone)&&!cardTextBlanked(state,s,catalog)).reduce((n,s)=>n+(s.cyborgReconstruction?.[ability]??0),0):0));
  const continuousAmount = (mod: CardInstance["continuous"][number]): number => {
    const scaled =
      mod.perMark && mod.perMarkAmount
        ? (card.marks[mod.perMark] ?? 0) * mod.perMarkAmount
        : 0;
    return attachedAbilityAmount(state,card,mod.sourceId,ability,mod.amount+scaled,catalog);
  };
  const continuous = card.continuous
    .filter((mod) => mod.ability === ability && !mod.afterModifiers && continuousActive(state, mod,catalog))
    .reduce((sum, mod) => sum + continuousAmount(mod), 0);
  if (ability === "psi" && printed <= 0) {
    const allowed = card.continuous
      .filter((mod) => mod.ability === "psi" && !mod.afterModifiers && mod.createsPsi && continuousActive(state, mod,catalog))
      .reduce((sum, mod) => sum + continuousAmount(mod), 0);
    return Math.max(0, printed + allowed);
  }
  return Math.max(0, printed + continuous);
}

function fleetLeadershipBonus(state: MatchState, leader: CardInstance, catalog: Map<string, CardDefinition>): number {
  const fleets = ledFleetIds(state, leader);
  if (!fleets.length) return 0;
  if (Object.values(state.instances).some(source => source.attachedTo === leader.id && !source.neutralized &&
    (source.zone === "support" || source.zone === "innerCircle") && !cardTextBlanked(state, source, catalog) &&
    getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.aftermath?.hostCannotIncreaseAbilitiesExceptHealing)) return 0;
  return fleets.reduce((sum, id) => {
    const fleet = state.instances[id], definition = fleet && effectiveCatalogDefinition(catalog, fleet, state);
    const teepBonus = !opposingImplantsPsiWard(state,fleet,catalog) && preDamageAbility(state,leader,effectiveCatalogDefinition(catalog, leader, state)!,"psi",catalog)>0 && tableEnhancements(state,catalog).some(({source,effect})=>source.attachedTo===id && effect.hostLeaderHalfPsiBonus)
      ? Math.ceil(currentAbility(state,leader,effectiveCatalogDefinition(catalog, leader, state)!,"psi",catalog)/2) : 0;
    return sum + teepBonus + (fleet && definition && fleet.fleetMode === "leadership" && (fleet.zone === "support" || fleet.zone === "innerCircle") &&
      !cardTextBlanked(state, fleet, catalog) && getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.fleet?.sponsorModeChoice ? 2 : 0);
  }, 0);
}

/** Participants on a binary side, or the same chosen multi-side, independent of controller. */
export function sameSideFleetPeers(state:MatchState,source:CardInstance,catalog:Map<string,CardDefinition>):CardInstance[]{
  const spec=getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.fleet?.sameSideFleetAura;
  if(!spec || source.neutralized || !["support","innerCircle"].includes(source.zone) || cardTextBlanked(state,source,catalog))return [];
  const result=new Map<string,CardInstance>();
  for(const conflict of state.conflicts){
    if(!["initiated","resolved"].includes(conflict.status) || conflict.type!==spec.conflictType)continue;
    const valid=conflict.commitments.filter(entry=>{const card=state.instances[entry.instanceId];return card && ["support","innerCircle"].includes(card.zone) && (entry.entryGeneration===undefined || entry.entryGeneration===card.entryGeneration) && actionActive(state,entry.cardActionId);});
    const own=valid.find(entry=>entry.instanceId===source.id && ["support","oppose"].includes(entry.role));if(!own)continue;
    const side=(entry:typeof own):string=>conflict.multiSide?entry.sideSeat:entry.role==="oppose"?"opposition":entry.role==="support"?"support":entry.sideSeat===conflict.initiatorSeat?"support":"opposition";
    for(const entry of valid){const peer=state.instances[entry.instanceId],definition=effectiveCatalogDefinition(catalog, peer, state)!;
      if(peer.id!==source.id && ["support","oppose"].includes(entry.role) && !peer.neutralized && definition.primaryType==="fleet" && cardLoyalTo(peer,definition,spec.race,state,catalog) && side(entry)===side(own))result.set(peer.id,peer);
    }
  }
  return [...result.values()];
}

/** Completed values belong only to the existing synchronous, immutable stat scope.
 * Recursive target guards have distinct semantics and deliberately bypass memoization. */
function recipientStatRead<T>(state:MatchState,card:CardInstance,catalog:Map<string,CardDefinition>,run:()=>T):T{
  const prior=effectRecipient(state);
  if(!state.abandonedSources?.length&&!unstuckPlaceholder(card)&&!prior)return run();
  if(prior===card)return run();
  return withEffectRecipient(state,card,()=>withoutProjectionStatCache(state,()=>withProjectionStatCache(state,catalog,run)));
}
export function preDamageAbility(state: MatchState, card: CardInstance, definition: CardDefinition, ability: AbilityName, catalog: Map<string, CardDefinition>, checkingTargets?: ReadonlySet<string>): number {
  if((state.abandonedSources?.length||unstuckPlaceholder(card)||effectRecipient(state))&&effectRecipient(state)!==card)return recipientStatRead(state,card,catalog,()=>preDamageAbility(state,card,definition,ability,catalog,checkingTargets));
  if(unstuckPlaceholder(card))return 0;
  definition=effectiveInstanceDefinition(card,definition,state,catalog);
  const scope = projectionBlanking.get(state);
  if (!scope || scope.catalog !== catalog) return withProjectionStatCache(state, catalog, () => preDamageAbility(state, card, definition, ability, catalog, checkingTargets));
  if (checkingTargets !== undefined) return uncachedPreDamageAbility(state, card, definition, ability, catalog, checkingTargets);
  const cards = scope.preDamageAbilities ??= new Map();
  let definitions = cards.get(card);if (!definitions) cards.set(card, definitions = new Map());
  let abilities = definitions.get(definition);if (!abilities) definitions.set(definition, abilities = new Map());
  const cached = abilities.get(ability);if (cached !== undefined) return cached;
  const value = uncachedPreDamageAbility(state, card, definition, ability, catalog);
  abilities.set(ability, value);
  return value;
}

function higherCallingDestiny(state:MatchState,c:MatchState["conflicts"][number],seatId:string,catalog:Map<string,CardDefinition>):boolean{
 if((state.conflictPolicies??[]).some(p=>p.kind==="stakes-marks"&&p.conflictId===c.id&&p.startTurn<=state.turn&&p.endTurn>=state.turn))return true;
 if(c.initiatorSeat!==seatId||c.declarationBlankedAtReveal)return false;
 const rule=getBehavior(c.behaviorId)?.conflict;
 const has=(ops:readonly import("@b5/card-behaviors").EffectOp[]):boolean=>ops.some(op=>op.op==="addMark"&&op.mark==="destiny"&&!!op.toActorAmbassador||("ops" in op&&Array.isArray(op.ops)&&has(op.ops)));
 if(rule?.settlement==="destiny"||has([...(rule?.onWin??[]),...(rule?.onLose??[]),...(rule?.winMarginOps?.ops??[])]))return true;
 const card=c.cardInstanceId&&state.instances[c.cardInstanceId],b4=!!card&&effectiveCatalogDefinition(catalog, card, state)?.subtypes.some(t=>/Babylon\s*4/i.test(t));
 return !!b4&&controlled(state,seatId).some(s=>["support","innerCircle"].includes(s.zone)&&!cardTextBlanked(state,s,catalog)&&getBehavior(effectiveCatalogDefinition(catalog, s, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.destinyOnBabylon4Win)&&c.commitments.some(e=>{const s=state.instances[e.instanceId];return s&&s.controllerSeat===seatId&&s.zone==="innerCircle"&&(e.entryGeneration===undefined||e.entryGeneration===s.entryGeneration)&&characterMarkCount(state,s,"destiny",catalog)===0;});
}
function uncachedPreDamageAbility(state: MatchState, card: CardInstance, definition: CardDefinition, ability: AbilityName, catalog: Map<string, CardDefinition>, checkingTargets?: ReadonlySet<string>): number {
  definition=effectiveInstanceDefinition(card,definition,state,catalog);
  if(inactiveCharacterBody(card))return 0;
  // Reuse blanking checks only within this synchronous read; never across mutations.
  if (projectionBlanking.get(state)?.catalog !== catalog) return withProjectionStatCache(state, catalog, () => preDamageAbility(state, card, definition, ability, catalog, checkingTargets));
  if(card.abilityZeroUntilTurn?.[ability]===state.turn)return 0;
  // R2 Nowhere But Down, 12 August 1999: positive card bonuses have no effect while targeted.
  const blocksIncrease = effectAttachments(state, card.id,catalog).some(source => hostEffectApplies(state,source,card,catalog) && !source.neutralized && (source.zone === "support" || source.zone === "innerCircle") && !cardTextBlanked(state, source, catalog) && getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.aftermath?.hostCannotIncreaseAbilitiesExceptHealing);

  let total = baseAbility(card, definition, ability, state,catalog);
  const characterSources = (card.convertedCardType ?? definition.primaryType) === "character" ? characterAbilitySources(state) : undefined;
  if (!blocksIncrease && characterSources) {
    for (const source of characterSources.hive) {
      const hive = source.leadersWorldHive;
      if (hive?.hostGeneration === card.entryGeneration &&
          hostEffectApplies(state,source,card,catalog) && !cardTextBlanked(state, source, catalog))
        total += hive.abilities[ability] ?? 0;
    }
  }

  for (const source of characterSources?.rumors.get(definition.name) ?? []) {
    const rumor = source.entryPromotionRumor!;
    const group = state.instances[source.attachedTo ?? ""];
    if (group?.entryGeneration === rumor.groupGeneration && ["support", "innerCircle"].includes(group.zone)
        && !cardTextBlanked(state, group, catalog)
        && getBehavior(effectiveCatalogDefinition(catalog, group, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.group?.entryPromotionRumors) total--;
  }
  if(ability==="psi"&&!blocksIncrease&&definition.primaryType==="character"&&["support","innerCircle"].includes(card.zone)&&cardLoyalTo(card,definition,"Neutral",state,catalog)&&!checkingTargets?.has("@colony")&&activeAgendaPolicies(state,card.controllerSeat,catalog).some(a=>a.continuityPolicy==="colony")){
    const guard=new Set(checkingTargets);guard.add("@colony");
    if(uncachedPreDamageAbility(state,{...card,neutralized:false,normalDamage:0},definition,"psi",catalog,guard)>0)total+=controlled(state,card.controllerSeat).filter(other=>{const d=effectiveCatalogDefinition(catalog, other, state);return !!d&&["support","innerCircle"].includes(other.zone)&&d.primaryType==="character"&&cardLoyalTo(other,d,"Neutral",state,catalog)&&uncachedPreDamageAbility(state,{...other,neutralized:false,normalDamage:0},d,"psi",catalog,guard)>0;}).length;
  }
  if(ability==="military"&&definition.primaryType==="location"&&getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.location?.continuityPolicy==="syria")for(const leader of leadersForFleet(state,card.id)){if(leader.neutralized)continue;const a=[...(state.sourceActions??[])].reverse().find(a=>a.sourceId===leader.id&&a.generation===leader.entryGeneration&&a.leadingFleetId===card.id&&a.leadingFleetGeneration===card.entryGeneration&&actionActive(state,a.id));total+=currentAbility(state,leader,effectiveCatalogDefinition(catalog, leader, state)!,a?.leadAbility??"leadership",catalog);}
  if(!blocksIncrease&&definition.primaryType==="character"&&card.id===state.factions.find(f=>f.seatId===card.controllerSeat)?.ambassadorInstanceId&&activeAgendaPolicies(state,card.controllerSeat,catalog).some(a=>a.continuityPolicy==="higher-calling")&&conflictsForCard(state,card.id).some(c=>["initiated","resolved"].includes(c.status)&&c.commitments.some(e=>e.instanceId===card.id&&(e.entryGeneration===undefined||e.entryGeneration===card.entryGeneration))&&higherCallingDestiny(state,c,card.controllerSeat,catalog)))total+=4;

  if(!blocksIncrease&&card.zone==="innerCircle"&&definition.primaryType==="character"&&ability==="diplomacy")total+=Object.values(state.instances).filter(s=>s.controllerSeat===card.controllerSeat&&["support","innerCircle"].includes(s.zone)&&!cardTextBlanked(state,s,catalog)&&getBehavior(effectiveCatalogDefinition(catalog, s, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.characterPolicy==="sprach").length;
  if(state.isa.exists&&state.isa.members.includes(card.controllerSeat))total-=2*state.conflicts.filter(c=>["initiated","resolved"].includes(c.status)&&!c.declarationBlankedAtReveal&&getBehavior(c.behaviorId)?.conflict?.cosmicOutcome==="arrogant"&&c.commitments.some(e=>e.instanceId===card.id&&(e.entryGeneration===undefined||e.entryGeneration===card.entryGeneration)&&actionActive(state,e.cardActionId))).length;
  if(definition.primaryType==="character" && state.factions.some(f=>f.ambassadorInstanceId===card.id))for(const {source,effect} of tableEnhancements(state,catalog))if(effect.teamPlayer && source.controllerSeat===card.controllerSeat && state.instances[source.attachedTo??""]?.zone==="agenda")total-=faction(state,card.controllerSeat).unrest;
  if(!blocksIncrease && ability==="diplomacy" && presidentialClark(state,card,definition,catalog))total+=5;
  const floorValue=!blocksIncrease && ["support","innerCircle"].includes(card.zone)?Math.max(0,...tableEnhancements(state,catalog).filter(({source,effect})=>source.attachedTo===card.id && effect.hostAbilityFloor?.ability===ability).map(({effect})=>effect.hostAbilityFloor!.value)):0;
  if(floorValue && !card.zeroed){
    const printed=baseAbility({...card,continuous:[]},definition,ability,state,catalog);
    const modifiers=card.continuous.filter(mod=>mod.ability===ability && !mod.createsPsi && !mod.afterModifiers && continuousActive(state,mod,catalog)).reduce((sum,mod)=>sum+mod.amount+(mod.perMark&&mod.perMarkAmount?(card.marks[mod.perMark]??0)*mod.perMarkAmount:0),0);
    total=Math.max(printed,floorValue)+modifiers;
  }

  if(definition.primaryType==="character")total-=(state.characterPenalties??[]).filter(p=>p.turn===state.turn && p.seatId===card.controllerSeat).reduce((sum,p)=>sum+p.amount,0);
  if(ability==="military" && !blocksIncrease && !card.uncontrolledGlobal && !card.neutralized && !card.faceDown && ["support","innerCircle"].includes(card.zone) && (definition.primaryType==="fleet" || definition.primaryType==="location")){
    for(const {source,effect} of tableEnhancements(state,catalog)){
      const aura=effect.factionMilitaryAura;
      if(!aura || source.convertedCardType!=="enhancement" || aura.recipients!==definition.primaryType || !factionEnhancementSeats(state,source,{textActive:entry=>!cardTextBlanked(state,entry,catalog),identity:entry=>effectiveCatalogDefinition(catalog, entry, state)?.identityKey??entry.definitionId}).includes(card.controllerSeat))continue;
      const extra=aura.extraWhileMilitaryTarget && state.conflicts.some(conflict=>conflict.type==="military" && conflict.status==="initiated" && (conflictTargetsSeat(state,conflict,card.controllerSeat) || conflict.pairTargets?.includes(card.controllerSeat)))?aura.extraWhileMilitaryTarget:0;
      total+=(aura.halfVorlonInfluence?Math.ceil(state.vorlonInfluence/2):(aura.amount??0))+extra;
    }
  }

  if(!blocksIncrease && definition.primaryType==="character" && ["support","innerCircle"].includes(card.zone)) {
    for(const {effect} of tableEnhancements(state,catalog)) {
      const aura=effect.characterTraitAura;
      if(aura?.abilities.includes(ability) && hasCharacterTrait(card,definition,aura.trait,state,catalog))total+=aura.amount;
    }
  }
  for (const mod of card.continuous) {
    const source = state.instances[mod.sourceId];
    if(mod.assistantPrintedExtra && mod.ability===ability && continuousActive(state,mod,catalog) && source && cardTextBlanked(state,source,catalog))total-=mod.assistantPrintedExtra;
    const legacyPrintedBonus = mod.family === "assistant" && state.sourceActions?.find(action => action.id === mod.cardActionId)?.boost?.spec.assistantPrintedBonus === undefined && source && getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.assistantDiplomacyBonus;
    if ((mod.family === "assistant-printed-bonus" || legacyPrintedBonus) && mod.ability === ability && mod.amount > 1 && continuousActive(state, mod,catalog) && source && cardTextBlanked(state, source, catalog)) total -= mod.amount - 1;
  }
  const behaviorId =
    definition.behaviorRefsByRuleset[state.manifest.rulesetId] ??
    Object.values(definition.behaviorRefsByRuleset)[0];
  const behavior = getBehavior(behaviorId);
  if(!blocksIncrease&&ability==="military"&&definition.primaryType==="fleet")for(const {source,effect}of tableEnhancements(state,catalog))if(hostEffectApplies(state,source,card,catalog)){if(effect.fleetPolicy==="shadow-tech")total+=effectivePrintedAbility(card,definition,"military",state,catalog);if(effect.fleetPolicy==="mass-drivers"&&(state.attackContext?.attackerId===card.id&&effectiveCatalogDefinition(catalog, state.instances[state.attackContext.targetId], state)?.primaryType==="location"||state.conflicts.some(c=>["initiated","resolved"].includes(c.status)&&c.targetLocationId&&c.commitments.some(e=>e.instanceId===card.id&&e.role==="support"&&(e.entryGeneration===undefined||e.entryGeneration===card.entryGeneration)&&actionActive(state,e.cardActionId)))))total+=10;}
  if(!blocksIncrease && ability==="military" && definition.primaryType==="fleet" && state.attackContext?.attackerId===card.id){
    const target=state.instances[state.attackContext.targetId],targetDef=target&&effectiveCatalogDefinition(catalog, target, state);
    if(target && targetDef?.primaryType==="fleet")for(const source of controlled(state,card.controllerSeat,"agenda")){
      const effect=!source.faceDown && !source.neutralized && !cardTextBlanked(state,source,catalog)?getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda?.fleetMilitaryWhenAttackingRace:undefined;
      if(effect&&cardLoyalTo(target,targetDef,effect.race,state,catalog))total+=effect.amount;
    }
  }
  if (!blocksIncrease && ability === "military" && definition.primaryType === "fleet" && ["support", "innerCircle"].includes(card.zone)) {
    for (const source of controlled(state,card.controllerSeat,"agenda")) if (!source.faceDown && !source.neutralized && !cardTextBlanked(state,source,catalog))
      total += getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda?.controlledFleetMilitary ?? 0;
  }
  if (ability === "leadership") total += fleetLeadershipBonus(state, card, catalog);
  const targetBonus = behavior?.character?.bonusWhileTargetingNonCorpsTeep;
  if (targetBonus?.abilities.includes(ability) && (card.zone === "support" || card.zone === "innerCircle") && !blocksIncrease && !cardTextBlanked(state, card, catalog) && !checkingTargets?.has(card.id)) {
    const next = new Set(checkingTargets); next.add(card.id);
    const applies = state.conflicts.some(conflict => {
      if (conflict.status !== "initiated" && conflict.status !== "resolved") return false;
      if (!conflict.commitments.some(entry => entry.instanceId === card.id && actionActive(state, entry.cardActionId) &&
        (entry.entryGeneration === undefined || entry.entryGeneration === card.entryGeneration))) return false;
      const target = conflict.targetCardId ? state.instances[conflict.targetCardId] : undefined, targetDefinition = target && effectiveCatalogDefinition(catalog, target, state);
      return !!target && !!targetDefinition && targetDefinition.primaryType === "character" && (target.zone === "support" || target.zone === "innerCircle") &&
        (conflict.targetCardGeneration === undefined || conflict.targetCardGeneration === target.entryGeneration) &&
        !hasCharacterTrait(target, targetDefinition, "Psi Corps", state, catalog) && preDamageAbility(state, target, targetDefinition, "psi", catalog, next) > 0;
    });
    if (applies) total += targetBonus.amount;
  }
  if(ability==="leadership"&&!cardTextBlanked(state,card,catalog)&&behavior?.character?.ongoingPolicy==="lochley"&&ledFleetIds(state,card).some(id=>attachedCards(state,id).some(a=>["support","innerCircle"].includes(a.zone)&&!cardTextBlanked(state,a,catalog)&&getBehavior(effectiveCatalogDefinition(catalog, a, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.squadron)))total+=3;
  if ((behavior?.character?.destinyToDiplomacyLeadership||behavior?.character?.entryPromotionPresident&&card.entryPromotionPresident?.generation===card.entryGeneration&&card.entryPromotionPresident.profile==="reborn") && !cardTextBlanked(state,card,catalog) && (ability === "diplomacy" || ability === "leadership")) {
    total += characterMarkCount(state,card,"destiny",catalog);
  }
  if(["support","innerCircle"].includes(card.zone) && !cardTextBlanked(state,card,catalog)){
    if(ability==="psi" && behavior?.character?.readyPsiGrowth)total+=card.effectCounters?.readyPsi??0;
    const own=behavior?.character?.abilityPerOwnMark;if(own?.ability===ability && !blocksIncrease)total+=characterMarkCount(state,card,own.mark,catalog)*own.amount;
    if(!blocksIncrease){
      const ambassador=state.instances[state.factions.find(seat=>seat.seatId===card.controllerSeat)?.ambassadorInstanceId??""];
      for(const bonus of behavior?.character?.ambassadorTraitBonuses??[])if(bonus.ability===ability && ambassador && ["support","innerCircle"].includes(ambassador.zone) && hasCharacterTrait(ambassador,effectiveCatalogDefinition(catalog, ambassador, state)!,bonus.trait,state,catalog))total+=bonus.amount;
      const emperorBonus=behavior?.character?.psiWhileForeignEmperorTargeted;
      if(ability==="psi" && emperorBonus && state.conflicts.some(conflict=>{
        const target=state.instances[conflict.targetCardId??""];const def=target?effectiveCatalogDefinition(catalog, target, state):undefined;
        return (conflict.status==="initiated" || conflict.status==="resolved") && conflict.initiatorSeat!==card.controllerSeat && target && def?.primaryType==="character" && ["support","innerCircle"].includes(target.zone) && cardLoyalTo(target,def,"Centauri",state,catalog) && hasCharacterTrait(target,def,"Emperor",state,catalog);
      }))total+=emperorBonus;
    }
    for(const spec of behavior?.character?.selfCountedBonuses??[]){if(spec.ability!==ability || (blocksIncrease && spec.amount>0))continue;total+=Object.values(state.instances).filter(member=>{const def=effectiveCatalogDefinition(catalog, member, state);return !!def && (spec.allFactions || member.controllerSeat===card.controllerSeat) && (spec.neutralized===undefined || !!member.neutralized===spec.neutralized) && ["support","innerCircle"].includes(member.zone) && (member.convertedCardType??def.primaryType)==="character" && (!spec.innerCircle || member.zone==="innerCircle") && (!spec.race || cardLoyalTo(member,def,spec.race,state,catalog)) && (!spec.notRace || !cardLoyalTo(member,def,spec.notRace,state,catalog)) && (!spec.trait || hasCharacterTrait(member,def,spec.trait,state,catalog));}).length*spec.amount;}
  }
  const ownTraitBonuses=[...(behavior?.character?.selfTraitAbilityBonuses??[]),...(behavior?.character?.selfTraitAbilityBonus?[behavior.character.selfTraitAbilityBonus]:[])];
  if(!blocksIncrease && definition.primaryType==="character"){
    for(const effect of activeAgendaPolicies(state,card.controllerSeat,catalog)){
      const member=effect.homeCouncil?.member;
      if(member && member.ability===ability && (!member.innerCircleOnly || card.zone==="innerCircle") && (!member.race || cardLoyalTo(card,definition,member.race,state,catalog)) && (!member.traits || member.traits.some(trait=>hasCharacterTrait(card,definition,trait,state,catalog))))total+=member.amount;
    }
    total+=councilAmbassadorPolicies(state,card,catalog).reduce((n,rule)=>n+(rule.ability===ability?rule.amount??0:0),0);
  }
  if(!blocksIncrease && definition.primaryType==="location" && ability==="military")total+=activeAgendaPolicies(state,card.controllerSeat,catalog).reduce((n,e)=>n+(e.controlledLocationMilitary??0),0);
  for(const ownTraitBonus of ownTraitBonuses)if(ownTraitBonus && ownTraitBonus.ability===ability && !cardTextBlanked(state,card,catalog) && hasCharacterTrait(card,definition,ownTraitBonus.trait,state,catalog) && !(blocksIncrease && ownTraitBonus.amount>0))total+=ownTraitBonus.amount;
  if (behavior?.character?.abilityWhile && !cardTextBlanked(state, card, catalog) && !(blocksIncrease && behavior.character.abilityWhile.amount > 0)) {
    total += abilityWhileBonus(state, card, behavior.character.abilityWhile, ability, catalog);
  }
  if (!cardTextBlanked(state, card, catalog)) {
    const inner = behavior?.character?.abilityPerInnerCircle;
    if (inner?.ability === ability) {
      total += Object.values(state.instances).filter((member) => {
        if (member.zone !== "innerCircle" || member.controllerSeat !== card.controllerSeat) return false;
        const definition = effectiveCatalogDefinition(catalog, member, state);
        if (definition?.primaryType !== "character") return false;
        if (inner.race && !cardLoyalTo(member,definition,inner.race,state,catalog)) return false;
        if (inner.trait) {
          if(!hasCharacterTrait(member,definition,inner.trait,state,catalog))return false;
        }
        return true;
      }).length;
    }
    for (const mod of behavior?.character?.countedAbilityModifiers ?? []) {
      if (mod.ability !== ability || (mod.amount > 0 && blocksIncrease)) continue;
      const count = Object.values(state.instances).filter(member => {
        const def = effectiveCatalogDefinition(catalog, member, state);
        return (mod.otherFaction ? member.controllerSeat !== card.controllerSeat : member.controllerSeat === card.controllerSeat) && (member.zone === "support" || member.zone === "innerCircle") && (!mod.zone || member.zone === mod.zone) && def?.primaryType === "character" &&
          (!mod.race || cardLoyalTo(member,def,mod.race,state,catalog)) && (!mod.notRace || !cardLoyalTo(member,def,mod.notRace,state,catalog)) && (!mod.trait || hasCharacterTrait(member, def, mod.trait,state,catalog));
      }).length;
      total += count * mod.amount;
    }
    if(!blocksIncrease&&ability==="leadership"&&behavior?.character?.babylonFleetLeadership&&ledFleetIds(state,card).some(id=>{const fleet=state.instances[id];return fleet&&babylon5Fleet(effectiveCatalogDefinition(catalog, fleet, state)!);}))total+=effectiveBabylonInfluence(state,catalog);
    if(!blocksIncrease)for(const spec of behavior?.character?.abilitiesPerBabylonInfluence??[])if(spec.ability===ability)total+=Math.floor(effectiveBabylonInfluence(state,catalog)/spec.per);
    const babylon = behavior?.character?.abilityPerBabylonInfluence;
    if (!blocksIncrease && babylon?.ability === ability) total += Math.floor(effectiveBabylonInfluence(state, catalog) / babylon.per);
    const marks = behavior?.character?.abilityPerMarksInPlay;
    if (marks?.ability === ability) {
      const count = state.factions.reduce((sum, seat) => sum + factionMarkCount(state, seat, marks.mark, catalog), 0);
      total += Math.floor(count / marks.per);
    }
  }
  for (const source of abilityModifierSources(state, catalog, ability, "ready")) {
    if (source.rotated || source.neutralized || (source.zone !== "support" && source.zone !== "innerCircle")) continue;
    const sourceDef = effectiveCatalogDefinition(catalog, source, state);
    const aura = sourceDef && getBehavior(sourceDef.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.readyCharacterAbilityAura;
    if (aura?.ability === ability && !cardTextBlanked(state, source, catalog) && definition.primaryType === "character" && cardLoyalTo(card,definition,aura.printedRace,state,catalog) && card.zone === aura.zone) total += aura.amount;
  }
  // Passive text survives neutralization (C20); only live Inner Circle membership and text matter.
  if (definition.primaryType === "character" && card.zone === "innerCircle") for (const source of abilityModifierSources(state, catalog, ability, "inner")) {
    if (source.zone !== "innerCircle" || source.controllerSeat !== card.controllerSeat) continue;
    const sourceDef = effectiveCatalogDefinition(catalog, source, state);
    const aura = sourceDef && getBehavior(sourceDef.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.innerCircleAbilityAura;
    if (aura?.ability === ability && !cardTextBlanked(state, source, catalog) && !hasCharacterTrait(card, definition, aura.excludeTrait,state,catalog)) total += aura.amount;
  }
  // Attached permanent aftermaths (United Front), group ability auras, and agenda ambassador bonuses.
  let attachedPsiBonus = 0;
  for (const other of abilityModifierSources(state, catalog, ability, "shared")) {
    if (other.neutralized) continue;
    if (other.zone !== "support" && other.zone !== "innerCircle" && other.zone !== "agenda") continue;
    const otherDef = effectiveCatalogDefinition(catalog, other, state);
    if (!otherDef) continue;
    const otherBehaviorId =
      otherDef.behaviorRefsByRuleset[state.manifest.rulesetId] ?? Object.values(otherDef.behaviorRefsByRuleset)[0];
    const otherBehavior = getBehavior(otherBehaviorId);
    if (
      (other.zone === "support" || other.zone === "innerCircle") &&
      otherBehavior?.aftermath?.hostAbilityWhile &&
      (hostEffectApplies(state,other,card,catalog) || otherBehavior.aftermath.factionAftermath && state.factions.some(f=>f.seatId===card.controllerSeat && f.ambassadorInstanceId===card.id) && factionEnhancementSeats(state,other,{textActive:source=>!cardTextBlanked(state,source,catalog),identity:source=>effectiveCatalogDefinition(catalog, source, state)!.identityKey}).includes(card.controllerSeat)) && !cardTextBlanked(state, other, catalog)
    ) {
      total += attachedAbilityAmount(state,card,other.id,ability,abilityWhileBonus(state, card, otherBehavior.aftermath.hostAbilityWhile, ability, catalog),catalog);
    }
    if(other.attachedTo===card.id && other.convertedCardType==="aftermath" && otherBehavior?.aftermath?.hostAbilityPenaltyPerMargin && !cardTextBlanked(state,other,catalog))total-=Math.floor((other.conversionMargin??0)/otherBehavior.aftermath.hostAbilityPenaltyPerMargin);
    if (hostEffectApplies(state,other,card,catalog) && otherBehavior?.aftermath?.hostAbilityBonus?.ability === ability && !blocksIncrease && !cardTextBlanked(state, other, catalog)) {
      const amount = attachedAbilityAmount(state,card,other.id,ability,otherBehavior.aftermath.hostAbilityBonus.amount,catalog);
      if (ability === "psi" && amount > 0) attachedPsiBonus += amount;
      else total += amount;
    }
    if(other.attachedTo===card.id && !blocksIncrease && !cardTextBlanked(state,other,catalog))total+=attachedAbilityAmount(state,card,other.id,ability,otherBehavior?.aftermath?.hostAbilityBonuses?.[ability]??0,catalog);
    if (hostEffectApplies(state,other,card,catalog) && otherBehavior?.aftermath?.chooseAbilityPerSupportingFaction &&
        other.aftermathDevelopment?.hostGeneration === card.entryGeneration && other.aftermathDevelopment.ability === ability && !blocksIncrease && !cardTextBlanked(state, other, catalog)) total += attachedAbilityAmount(state,card,other.id,ability,other.aftermathDevelopment.amount??0,catalog);
    if ((other.zone === "support" || other.zone === "innerCircle" || other.zone === "agenda") && !cardTextBlanked(state, other, catalog)) {
      if (definition.primaryType === "character" && (card.zone === "support" || card.zone === "innerCircle")) {
        const ambassadorBonus=otherBehavior?.enhancement?.ambassadorAllAbilities;
        if(ambassadorBonus && (ability!=="psi" || total>0) && !blocksIncrease && !other.neutralized && state.factions.some(f=>f.seatId===card.controllerSeat && f.ambassadorInstanceId===card.id) && factionEnhancementSeats(state,other,{textActive:source=>!cardTextBlanked(state,source,catalog),identity:source=>effectiveCatalogDefinition(catalog, source, state)!.identityKey}).includes(card.controllerSeat))total+=ambassadorBonus;
        const factionAbility=otherBehavior?.enhancement?.factionCharacterAbility;
        if(factionAbility?.ability===ability && (!blocksIncrease || factionAbility.amount<0) && !other.neutralized && factionEnhancementSeats(state,other,{textActive:source=>!cardTextBlanked(state,source,catalog),identity:source=>effectiveCatalogDefinition(catalog, source, state)!.identityKey}).includes(card.controllerSeat))total+=factionAbility.amount;
        for (const aura of otherBehavior?.group?.characterAbilityAuras ?? []) {
          if ((blocksIncrease && aura.amount > 0) || (aura.scope !== "all" && other.controllerSeat !== card.controllerSeat) || !aura.abilities.includes(ability) || (aura.printedRace && !cardLoyalTo(card,definition,aura.printedRace,state,catalog))) continue;
          const traits = definition.boldTraits.filter(trait => !card.suppressedBoldTraits.some(value => value.toLowerCase() === trait.toLowerCase()));
          if (aura.traitsAny && !aura.traitsAny.some(need => hasCharacterTrait(card, definition, need,state,catalog))) continue;
          if (aura.whileControllerTargetOfWar && !state.conflicts.some(conflict => conflict.war && (conflict.status === "initiated" || conflict.status === "resolved") &&
              (conflict.targetFactionSeat === card.controllerSeat || (conflict.targetLocationId && state.instances[conflict.targetLocationId]?.controllerSeat === card.controllerSeat) || (conflict.targetCardId && state.instances[conflict.targetCardId]?.controllerSeat === card.controllerSeat)))) continue;
          total += aura.amount;
        }
      }
      if (definition.primaryType==="character" && ["support","innerCircle"].includes(card.zone)) {
        if(otherBehavior?.group?.familyZathras && !other.neutralized && !blocksIncrease && isCurrentZathrasCharacter(card,definition)){
          const instances=Object.fromEntries(Object.values(state.instances).map(member=>[member.id,getBehavior(effectiveCatalogDefinition(catalog, member, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.group?.familyZathras?{...member,suppressed:true}:member]));
          if(preDamageAbility({...state,instances},instances[card.id],definition,ability,catalog)>0)total+=Object.values(state.instances).filter(member=>member.id!==card.id && ["support","innerCircle"].includes(member.zone) && isCurrentZathrasCharacter(member,effectiveCatalogDefinition(catalog,member,state))).length;
        }
        const psiAura=otherBehavior?.group?.psiPerMarkAura;
        if(psiAura && ability==="psi" && !blocksIncrease) total += (cardLoyalTo(card,definition,psiAura.race,state,catalog) ? characterMarkCount(state,card,psiAura.mark,catalog) : 0) + (hasCharacterTrait(card,definition,psiAura.ambassadorTrait,state,catalog)?psiAura.ambassadorBonus:0);
        for(const aura of otherBehavior?.group?.countedCharacterAuras ?? []) {
          if((aura.recipientTrait && !hasCharacterTrait(card,definition,aura.recipientTrait,state,catalog)) || (aura.recipientNames && !aura.recipientNames.includes(definition.name)) || (blocksIncrease && aura.amount>0) || ability==="military")continue;
          const count=Object.values(state.instances).filter(member=>["support","innerCircle"].includes(member.zone) && hasCharacterTrait(member,effectiveCatalogDefinition(catalog, member, state)!,aura.countTrait,state,catalog)).length;
          if(aura.nonzeroOnly) {
            const instances=Object.fromEntries(Object.values(state.instances).map(member=>[member.id,getBehavior(effectiveCatalogDefinition(catalog, member, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.group?.countedCharacterAuras ? {...member,suppressed:true} : member]));
            if(preDamageAbility({...state,instances},instances[card.id],definition,ability,catalog)<=0)continue;
          }
          total+=count*aura.amount;
        }
      }
      const innerAura=otherBehavior?.agenda?.innerCircleAbilityBonus;
      if(other.zone==="agenda" && !other.faceDown && other.controllerSeat===card.controllerSeat && definition.primaryType==="character" && card.zone==="innerCircle" && innerAura?.ability===ability && !(blocksIncrease && innerAura.amount>0))total+=innerAura.amount;
      const characterBonus = otherBehavior?.agenda?.controlledCharactersAbilityBonus;
      if (other.zone === "agenda" && !other.faceDown && other.controllerSeat === card.controllerSeat && definition.primaryType === "character" && (card.zone === "support" || card.zone === "innerCircle") && characterBonus?.ability === ability && !(blocksIncrease && characterBonus.amount > 0)) total += characterBonus.amount;
      const aura = otherBehavior?.group?.abilityAura;
      if (
        aura &&
        aura.ability === ability &&
        other.controllerSeat === card.controllerSeat &&
        definition.primaryType === "character"
      ) {
        if (aura.printedRace && !cardLoyalTo(card,definition,aura.printedRace,state,catalog)) continue;
        if (aura.minPrintedAbility !== undefined && (definition.printedAbilities[ability] ?? 0) < aura.minPrintedAbility) {
          continue;
        }
        total += aura.amount;
      }
    }
    if (
      (other.zone === "agenda" || (!!otherBehavior?.group?.ambassadorAbilityBonus && (other.zone === "support" || other.zone === "innerCircle") && !other.neutralized)) &&
      other.controllerSeat === card.controllerSeat &&
      !other.suppressed &&
      !effectAttachments(state, other.id,catalog).some((attached) => {
        if (attached.attachedTo !== other.id) return false;
        if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) return false;
        const blank = getBehavior(
          effectiveCatalogDefinition(catalog, attached, state)?.behaviorRefsByRuleset[state.manifest.rulesetId] ??
            Object.values(effectiveCatalogDefinition(catalog, attached, state)?.behaviorRefsByRuleset ?? {})[0],
        )?.enhancement?.blankHostWhileAttached || getBehavior(effectiveCatalogDefinition(catalog, attached, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.aftermath?.blankHostWhileAttached;
        return Boolean(blank);
      })
    ) {
      const bonus = otherBehavior?.agenda?.ambassadorAbilityBonus ?? (!blocksIncrease && !cardTextBlanked(state,other,catalog)?otherBehavior?.group?.ambassadorAbilityBonus:undefined);
      if (
        bonus &&
        bonus.ability === ability &&
        definition.primaryType === "character" &&
        state.factions.some((seat) => seat.ambassadorInstanceId === card.id && seat.seatId === card.controllerSeat)
      ) {
        total += bonus.amount;
      }
    }
  }
  if (ability === "military" && definition.primaryType === "fleet") {
    const countedTrait=!cardTextBlanked(state,card,catalog)?behavior?.fleet?.militaryPerControlledCharacterTrait:undefined;
    if(countedTrait && !blocksIncrease)total+=Object.values(state.instances).filter(c=>c.controllerSeat===card.controllerSeat && ["support","innerCircle"].includes(c.zone) && (c.convertedCardType??effectiveCatalogDefinition(catalog, c, state)?.primaryType)==="character" && hasCharacterTrait(c,effectiveCatalogDefinition(catalog, c, state)!,countedTrait,state,catalog)).length;

    for (const source of abilityModifierSources(state, catalog, ability, "fleet-defense")) {
      if ((source.zone !== "support" && source.zone !== "innerCircle") || source.controllerSeat !== card.controllerSeat || cardTextBlanked(state, source, catalog)) continue;
      const sourceDef = effectiveCatalogDefinition(catalog, source, state), aura = sourceDef && getBehavior(sourceDef.behaviorRefsByRuleset[state.manifest.rulesetId])?.location?.controlledFleetMilitaryOnDefense;
      if (!aura || !cardLoyalTo(card,definition,aura.printedRace,state,catalog)) continue;
      const targetedParticipant = state.conflicts.some(conflict => (conflict.status === "initiated" || conflict.status === "resolved") && conflictTargetsController(state, conflict, card.controllerSeat) && conflict.commitments.some(commitment => commitment.instanceId === card.id));
      if (state.attackContext?.targetId === card.id || targetedParticipant) total += aura.amount;
    }
    for (const source of controlled(state, card.controllerSeat, "agenda")) {
      const aura = getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda?.fleetMilitaryWhenControllerTargeted;
      if (aura && !source.faceDown && !cardTextBlanked(state, source, catalog) && state.conflicts.some(conflict => (conflict.status === "initiated" || conflict.status === "resolved") && conflict.type === aura.conflictType && conflictTargetsController(state, conflict, card.controllerSeat))) total += aura.amount;
    }
    const leaders = leadersForFleet(state, card.id);
    if (!(card.combatRestrictions??[]).some(effect=>effect.kind==="ignore-leader-military" && effect.generation===card.entryGeneration && effect.untilTurn>=state.turn)) {
      for (const leader of leaders) {
        if (leader.neutralized) continue;
        const leaderDef = effectiveCatalogDefinition(catalog, leader, state);
        if (leaderDef) {
          const diplomacyLead = !cardTextBlanked(state, card, catalog) && behavior?.fleet?.unitedFleet === "ambassador-diplomacy-lead" &&
            state.factions.some(seat => seat.ambassadorInstanceId === leader.id && seat.seatId === card.controllerSeat);
          const defensive=state.sourceActions?.some(a=>a.sourceId===leader.id&&a.generation===leader.entryGeneration&&a.leadingFleetId===card.id&&a.leadingFleetGeneration===card.entryGeneration&&a.leadForResistance&&!a.stopped&&actionActive(state,a.id))&&tableEnhancements(state,catalog).some(({source,effect})=>source.attachedTo===leader.id&&effect.defensiveLeadership);if(defensive)continue;
          const selected=[...(state.sourceActions??[])].reverse().find(a=>a.sourceId===leader.id&&a.generation===leader.entryGeneration&&a.leadingFleetId===card.id&&a.leadingFleetGeneration===card.entryGeneration&&!a.stopped&&actionActive(state,a.id))?.leadAbility;
          if(selected==="psi"&&opposingImplantsPsiWard(state,card,catalog))continue;
          const value=currentAbility(state, leader, leaderDef, selected??(diplomacyLead ? "diplomacy" : "leadership"), catalog);
          const alyt=(state.sourceActions??[]).some(a=>a.sourceId===leader.id && a.generation===leader.entryGeneration && a.leadingFleetId===card.id && a.leadingFleetGeneration===card.entryGeneration && a.halfLeadership && !a.stopped && actionActive(state,a.id));
          total += alyt?Math.ceil(value/2):value;
        }
      }
    }
    if(ability==="military")total+=tableEnhancements(state,catalog).filter(({source,effect})=>effect.ongoingPolicy==="gear"&&factionEnhancementSeats(state,source,{textActive:c=>!cardTextBlanked(state,c,catalog),identity:c=>effectiveCatalogDefinition(catalog, c, state)!.identityKey}).includes(card.controllerSeat)).reduce((n,{source})=>n+Math.floor((source.effectCounters?.mobilization??0)/2),0);
    if(!cardTextBlanked(state,card,catalog) && behavior?.fleet?.militaryPerIsaMember && state.isa.exists)total+=behavior.fleet.militaryPerIsaMember*state.factions.filter(seat=>!seat.eliminated&&state.isa.members.includes(seat.seatId)).length;
    const outcomeBonus=!cardTextBlanked(state,card,catalog)?behavior?.fleet?.militaryForBabylonOutcome:0;
    if(outcomeBonus && state.conflicts.some(conflict=>(conflict.status==="initiated" || conflict.status==="resolved") && conflict.commitments.some(entry=>entry.instanceId===card.id && (entry.entryGeneration===undefined || entry.entryGeneration===card.entryGeneration) && actionActive(state,entry.cardActionId) && (entry.role==="support" && conflictCanChangeBabylon(conflict,"gain") || entry.role==="oppose" && conflictCanChangeBabylon(conflict,"lose")))))total+=outcomeBonus;
    const markedLeader = !cardTextBlanked(state, card, catalog) ? behavior?.fleet?.militaryWhileLedByMark : undefined;
    if (markedLeader && leaders.some(leader => !leader.neutralized && characterMarkCount(state, leader, markedLeader.mark, catalog) > 0)) total += markedLeader.amount;
    const named = !cardTextBlanked(state, card, catalog) ? behavior?.fleet?.militaryIfNamedInPlay : undefined;
    if (named && Object.values(state.instances).some((source) =>
      (source.zone === "support" || source.zone === "innerCircle") && effectiveCatalogDefinition(catalog, source, state)?.name === named.name)) total += named.amount;
    const militaryWhile = !cardTextBlanked(state, card, catalog) ? behavior?.fleet?.militaryWhile : undefined;
    if (militaryWhile) total += militaryWhileBonus(state, card, militaryWhile);
    for (const other of abilityModifierSources(state, catalog, ability, "fleet-grant")) {
      if (other.neutralized || (other.zone !== "support" && other.zone !== "innerCircle")) continue;
      const otherDef = effectiveCatalogDefinition(catalog, other, state);
      if (!otherDef) continue;
      const otherBehaviorId =
        otherDef.behaviorRefsByRuleset[state.manifest.rulesetId] ?? Object.values(otherDef.behaviorRefsByRuleset)[0];
      const grant = getBehavior(otherBehaviorId)?.enhancement?.controlledFleetsMilitaryWhile;
      if (grant && !cardTextBlanked(state,other,catalog) && factionEnhancementSeats(state,other,{textActive:source=>!cardTextBlanked(state,source,catalog),identity:source=>effectiveCatalogDefinition(catalog, source, state)?.identityKey??source.definitionId,defaultTarget:source=>getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.controlledFleetsMilitaryWhile?source.controllerSeat:undefined}).includes(card.controllerSeat)) total += militaryWhileBonus(state, card, grant);
    }
  }
  let councilReduction=0,councilMinimum=0;
  for (const attached of effectAttachments(state, card.id,catalog)) {
    if (!hostEffectApplies(state,attached,card,catalog)) continue;
    if (attached.neutralized || (attached.zone !== "support" && attached.zone !== "innerCircle")) continue;
    const attachedDef = effectiveCatalogDefinition(catalog, attached, state);
    if (!attachedDef) continue;
    const attachedBehaviorId =
      attachedDef.behaviorRefsByRuleset[state.manifest.rulesetId] ??
      Object.values(attachedDef.behaviorRefsByRuleset)[0];
    const enhancement = attached.faceDown || cardTextBlanked(state, attached, catalog) ? undefined : getBehavior(attachedBehaviorId)?.enhancement;
    if(!blocksIncrease&&enhancement?.responsePolicy==="why-here"&&(!["psi","military"].includes(ability)||total>0))total+=attachedAbilityAmount(state,card,attached.id,ability,5,catalog);
    if(!blocksIncrease&&enhancement?.hostAllAbilitiesPerMark&&(ability!=="psi"||total>0))total+=attachedAbilityAmount(state,card,attached.id,ability,characterMarkCount(state,card,enhancement.hostAllAbilitiesPerMark.mark,catalog)*enhancement.hostAllAbilitiesPerMark.amount,catalog);
    if(!blocksIncrease && enhancement?.hostChosenNonzeroAbilityBonus && attached.hostAbilitySelection?.ability===ability && attached.hostAbilitySelection.hostGeneration===card.entryGeneration)total+=attachedAbilityAmount(state,card,attached.id,ability,enhancement.hostChosenNonzeroAbilityBonus,catalog);
    if (!blocksIncrease && enhancement?.hostHighestAbilityBonus && attached.hostAbilitySelection?.ability === ability && attached.hostAbilitySelection.hostGeneration === card.entryGeneration) total += attachedAbilityAmount(state,card,attached.id,ability,enhancement.hostHighestAbilityBonus,catalog);
    if(!blocksIncrease && enhancement?.initiativeAbilitySnapshot?.ability===ability && attached.hostAbilitySnapshot?.hostGeneration===card.entryGeneration)total+=attachedAbilityAmount(state,card,attached.id,ability,attached.hostAbilitySnapshot.amount,catalog);
    if(ability==="diplomacy" && enhancement?.hostDiplomacyPerCouncilNo)total-=attached.effectCounters?.councilNo??0;
    const counter=enhancement?.readyHostCounter;
    if(!blocksIncrease && attached.convertedCardType==="enhancement" && counter?.ability===ability)total+=attachedAbilityAmount(state,card,attached.id,ability,Math.min(counter.maximum,card.effectCounters?.[counter.name]??0),catalog);
    const shadowTargeted=enhancement?.hostBonusWhenShadowTargeted;
    if(!blocksIncrease && shadowTargeted?.ability===ability && state.conflicts.some(conflict=>["initiated","resolved"].includes(conflict.status) && (conflict.targetLocationId===card.id || conflict.targetCardId===card.id) && (conflict.targetCardGeneration===undefined || conflict.targetCardGeneration===card.entryGeneration) && (getBehavior(conflict.behaviorId)?.conflict?.requireFactionMarks?.mark==="shadow" && (getBehavior(conflict.behaviorId)?.conflict?.requireFactionMarks?.amount??0)>0)))total+=attachedAbilityAmount(state,card,attached.id,ability,shadowTargeted.amount,catalog);
    const targeted = enhancement?.hostAbilityWhenFactionTargeted;
    if (!blocksIncrease && targeted?.ability === ability && state.conflicts.some(conflict => (conflict.status === "initiated" || conflict.status === "resolved") && conflict.type === targeted.conflictType && conflictTargetsController(state, conflict, targeted.faction === "source" ? attached.controllerSeat : card.controllerSeat))) total += attachedAbilityAmount(state,card,attached.id,ability,targeted.amount,catalog);
    const penalty=enhancement?.councilHostPenalty;if(attached.councilPenaltyActive && penalty?.ability===ability){councilReduction+=Math.ceil(effectiveBabylonInfluence(state,catalog)/penalty.per);councilMinimum=Math.max(councilMinimum,penalty.minimum);}
    const scaled = enhancement?.hostAbilityPerBabylonInfluence;
    if (scaled?.ability === ability) total += attachedAbilityAmount(state,card,attached.id,ability,scaled.base+Math.floor(effectiveBabylonInfluence(state, catalog)/scaled.per),catalog);
    const hostAbilities = enhancement?.hostAbilities?.length
      ? enhancement.hostAbilities
      : enhancement?.hostAbility
        ? [enhancement.hostAbility]
        : [];
    for (const hostAbility of hostAbilities) {
      if (!(floorValue && ability==="psi" && enhancement?.hostAbilityRequirePrintedPsi===0) && (!enhancement?.hostAbilityRequiresReadySource || !attached.rotated) && hostAbility.ability === ability && (enhancement?.hostAbilityRequirePrintedPsi === undefined || (definition.printedAbilities.psi ?? 0)+(card.printedDelta.psi??0) === enhancement.hostAbilityRequirePrintedPsi)) total += attachedAbilityAmount(state,card,attached.id,ability,hostAbility.amount,catalog);
    }
  }
  if(!blocksIncrease && definition.primaryType==="character" && ["support","innerCircle"].includes(card.zone)){
    const printed=Object.entries(definition.printedAbilities).filter(([,value])=>value>0);
    if(printed.length===1 && printed[0][0]===ability){
      let best=0;
      for(const {source,effect} of tableEnhancements(state,catalog)){
        const roles=effect.racialSingleAbilityRoles,host=state.instances[source.attachedTo??""],hostDef=host && effectiveCatalogDefinition(catalog, host, state);
        if(roles && host && hostDef?.primaryType==="location" && ["support","innerCircle"].includes(host.zone) && cardLoyalTo(host,hostDef,effectiveRace(card,definition,state,catalog),state,catalog) && roles.roles.some(role=>new RegExp(`\\b${role}\\b`,"i").test(definition.name)))best=Math.max(best,roles.amount);
      }
      total+=best;
    }
  }
  if(!blocksIncrease && ability==="diplomacy" && definition.primaryType==="character" && state.phase==="resolution"){
    const conflict=state.conflicts.find(c=>c.id===state.resolvingConflictId && !c.completeSupportFinished && !c.declarationBlankedAtReveal && c.status!=="canceled" && getBehavior(c.behaviorId)?.conflict?.resolutionPackage==="complete-support");
    if(conflict && ["support","innerCircle"].includes(card.zone) && cardLoyalTo(card,definition,state.factions.find(f=>f.seatId===conflict.initiatorSeat)?.race,state,catalog))total+=1;
  }
  if(!blocksIncrease && ability==="diplomacy" && definition.primaryType==="character" && state.phase==="resolution" && effectiveLoyalties(card,definition,state,catalog).some(race=>["Narn","Centauri"].includes(race??""))){const c=state.conflicts.find(c=>c.id===state.resolvingConflictId && c.status!=="canceled" && !c.declarationBlankedAtReveal && getBehavior(c.behaviorId)?.conflict?.civicOutcome==="euphrates");if(c && c.commitments.some(e=>e.instanceId===card.id && (e.entryGeneration===undefined || e.entryGeneration===card.entryGeneration) && actionActive(state,e.cardActionId)))total+=2;}
  // R2:p12:e12: tied highest abilities receive no Abyss bonus.
  const abyssGuard=`abyss:${card.id}`;
  if(!blocksIncrease && state.participationPolicies?.some(p=>p.kind==="abyss" && p.turn===state.turn && p.actorSeat===card.controllerSeat && actionActive(state,p.cardActionId)) && definition.primaryType==="character" && !checkingTargets?.has(abyssGuard) && ["Nightwatch","Psi Corps"].some(t=>hasCharacterTrait(card,definition,t,state,catalog)) && state.conflicts.some(c=>["initiated","resolved"].includes(c.status) && c.commitments.some(e=>e.instanceId===card.id && (e.entryGeneration===undefined || e.entryGeneration===card.entryGeneration) && actionActive(state,e.cardActionId) && (e.role!=="leader" || ledFleetIds(state,card).some(id=>c.commitments.some(f=>f.instanceId===id)))))){
    const copies=(state.participationPolicies??[]).filter(p=>p.kind==="abyss" && p.turn===state.turn && p.actorSeat===card.controllerSeat && actionActive(state,p.cardActionId)).length;
    if(copies){const check=new Set(checkingTargets);check.add(abyssGuard);const values=ABILITIES.map(key=>({key,value:preDamageAbility(state,card,definition,key,catalog,check)})),best=Math.max(...values.map(v=>v.value)),leaders=values.filter(v=>v.value===best);
      if(leaders.length===1 && leaders[0].key===ability)total+=copies*Object.values(state.instances).filter(c=>c.zone==="innerCircle" && c.controllerSeat===card.controllerSeat && hasCharacterTrait(c,effectiveCatalogDefinition(catalog, c, state)!,"Nightwatch",state,catalog)).length;
    }
  }
  if(!blocksIncrease && ["support","innerCircle"].includes(card.zone) && ability==="military" && definition.primaryType==="fleet")for(const source of activeStatSources(state)){
    if(source.rotated || source.neutralized || (source.zone!=="support" && source.zone!=="innerCircle") || cardTextBlanked(state,source,catalog))continue;
    const aura=getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.fleet?.readyFleetAura;
    if(aura && cardLoyalTo(card,definition,aura.race,state,catalog))total+=aura.amount;
  }
  if(!blocksIncrease && ["support","innerCircle"].includes(card.zone) && ability==="military" && definition.primaryType==="fleet")for(const source of activeStatSources(state))if(sameSideFleetPeers(state,source,catalog).some(peer=>peer.id===card.id))total+=getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])!.fleet!.sameSideFleetAura!.amount;
  if(!blocksIncrease && total>0 && definition.primaryType==="character" && state.phase==="resolution"){
    const conflict=state.conflicts.find(c=>c.id===state.resolvingConflictId && ["initiated","resolved"].includes(c.status));
    if(conflict && conflict.initiatorSeat===card.controllerSeat && conflict.commitments.some(entry=>entry.instanceId===card.id && (entry.entryGeneration===undefined || entry.entryGeneration===card.entryGeneration) && actionActive(state,entry.cardActionId)))for(const {source,effect}of tableEnhancements(state,catalog)){
      const bonus=effect.resolutionParticipantNonzeroBonus;if(bonus && factionEnhancementSeats(state,source,{textActive:c=>!cardTextBlanked(state,c,catalog),identity:c=>effectiveCatalogDefinition(catalog, c, state)!.identityKey}).includes(card.controllerSeat) && hasCharacterTrait(card,definition,bonus.trait,state,catalog))total+=bonus.amount+characterMarkCount(state,card,bonus.perMark,catalog);
    }
  }
  if (!floorValue && ability === "psi" && (definition.printedAbilities.psi ?? 0)+(card.printedDelta.psi??0) <= 0 && total > 0) total += card.continuous.filter(mod => mod.ability === "psi" && mod.requiresExistingPsi && !mod.afterModifiers && continuousActive(state, mod,catalog)).reduce((sum, mod) => sum + mod.amount, 0);
  // A Psi aftermath can improve existing Psi, including Psi granted by another card.
  if (attachedPsiBonus && total > 0 && !card.zeroed) total += attachedPsiBonus;
  if(!blocksIncrease && ability==="psi" && total>0 && state.conflicts.some(conflict=>(conflict.status==="initiated" || conflict.status==="resolved") && state.factions.find(seat=>seat.seatId===conflict.initiatorSeat)?.psiCorps && conflict.commitments.some(entry=>entry.instanceId===card.id && entry.role==="oppose" && (entry.entryGeneration===undefined || entry.entryGeneration===card.entryGeneration) && actionActive(state,entry.cardActionId))))for(const {source,effect}of tableEnhancements(state,catalog))if(source.attachedTo===card.id && effect.hostPsiOpposingCorpsFaction)total+=attachedAbilityAmount(state,card,source.id,ability,effect.hostPsiOpposingCorpsFaction,catalog);
  if(!blocksIncrease && ability==="diplomacy")for(const {source,effect}of tableEnhancements(state,catalog))if(source.attachedTo===card.id && effect.hostDiplomacyPerCouncilYes)total+=1+(source.effectCounters?.councilYes??0);
  if(!blocksIncrease && total>0)for(const {source,effect} of tableEnhancements(state,catalog))if(source.attachedTo===card.id && source.convertedCardType==="enhancement" && effect.nonzeroAbilityBonus)total+=attachedAbilityAmount(state,card,source.id,ability,effect.nonzeroAbilityBonus,catalog);
  if(!blocksIncrease && total>0 && definition.primaryType==="character" && ["support","innerCircle"].includes(card.zone))for(const policy of activeAgendaPolicies(state,card.controllerSeat,catalog)){const bonus=policy.characterTraitNonzeroBonus;if(bonus && hasCharacterTrait(card,definition,bonus.trait,state,catalog))total+=bonus.amount;}
  if(!blocksIncrease && (ability!=="psi" || total>0) && (ability!=="military" || definition.primaryType==="fleet" || definition.printedAbilities.military!==undefined)){
    for(const conflict of state.conflicts)if(["initiated","resolved"].includes(conflict.status) && conflict.feintFirst?.id===card.id && conflict.feintFirst.generation===card.entryGeneration && state.feintDuties?.some(d=>d.id===conflict.feintDutyId&&!d.canceled) && conflict.commitments.some(e=>e.instanceId===card.id&&e.role==="support"&&(e.entryGeneration===undefined||e.entryGeneration===card.entryGeneration)&&actionActive(state,e.cardActionId)))total+=5;
  }
  const allBonus=behavior?.character?.allAbilitiesWhileConflictTrait;
  if(allBonus && !blocksIncrease && ability!=="military" && (ability!=="psi" || total>0) && !cardTextBlanked(state,card,catalog) && whileBonusApplies(state,card,{conflictBoldTrait:allBonus.trait,anyParticipationRole:true},catalog))total+=allBonus.amount;
  if(!blocksIncrease)for(const policy of state.participationPolicies??[]){
    if(policy.turn!==state.turn || policy.actorSeat!==card.controllerSeat)continue;
    const conflict=state.conflicts.find(c=>c.id===policy.conflictId && c.status!=="canceled");
    const members=conflict?.commitments.filter(e=>{const target=state.instances[e.instanceId];return target && ["support","innerCircle"].includes(target.zone) && (e.entryGeneration===undefined || e.entryGeneration===target.entryGeneration) && actionActive(state,e.cardActionId) && (e.role!=="leader" || !e.leadingFleetId || ledFleetIds(state,target).includes(e.leadingFleetId));})??[];
    if(!members.some(e=>e.instanceId===card.id))continue;
    if(policy.kind==="leadership-risk" && definition.primaryType==="character" && ability==="leadership")total+=2;
    if(policy.kind==="racial-fleet-bonus" && definition.primaryType==="fleet" && ability==="military"){
      const races=new Set(members.map(e=>state.instances[e.instanceId]).filter(c=>effectiveCatalogDefinition(catalog, c, state)?.primaryType==="fleet").map(c=>effectiveRace(c,effectiveCatalogDefinition(catalog, c, state)!,state,catalog)).filter(race=>race && race!=="Neutral" && race!=="None"));if(races.size<3)total+=2;
    }
  }
  if(!blocksIncrease)total += markedSupporterOppositionBonus(state,card,ability,catalog);
  total-=Math.min(councilReduction,Math.max(0,total-councilMinimum));
  total += card.continuous.filter(mod => mod.afterModifiers && mod.ability === ability && continuousActive(state, mod,catalog)).reduce((sum, mod) => sum + attachedAbilityAmount(state,card,mod.sourceId,ability,mod.amount,catalog), 0);
  for(const source of attachedCards(state,card.id))if(source.convertedCardType==="aftermath" && source.hostAbilitySelection?.ability===ability && source.hostAbilitySelection.hostGeneration===card.entryGeneration && source.hostAbilitySnapshot?.hostGeneration===card.entryGeneration && getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.conflict?.targetConversion==="hole" && !cardTextBlanked(state,source,catalog))total+=attachedAbilityAmount(state,card,source.id,ability,source.hostAbilitySnapshot.amount,catalog);
  for (const rule of state.turnRules ?? []) {
    if (rule.kind !== "halve-sponsored-abilities" || rule.startTurn > state.turn || rule.endTurn < state.turn || !actionActive(state, rule.cardActionId)) continue;
    const receipt = rule.sponsoredAbilityReductions?.find(entry => entry.id === card.id && entry.generation === card.entryGeneration);
    total += receipt?.amounts[ability] ?? 0;
  }
  if(definition.primaryType==="character"&&["support","innerCircle"].includes(card.zone))for(const effect of state.markAbilityEffects??[]){
    if(effect.canceled||effect.turn!==state.turn||effect.targetId!==card.id||effect.targetGeneration!==card.entryGeneration||effect.amount>0&&(blocksIncrease||ability==="psi"&&total<=0))continue;
    total+=characterMarkCount(state,card,effect.mark,catalog)*effect.amount;
  }
  if(!state.isa.exists||!state.isa.members.includes(card.controllerSeat))for(const c of state.conflicts)if(["initiated","resolved"].includes(c.status)&&!c.declarationBlankedAtReveal&&getBehavior(c.behaviorId)?.conflict?.councilPolicy==="allies"&&c.commitments.some(e=>e.instanceId===card.id&&(e.entryGeneration===undefined||e.entryGeneration===card.entryGeneration)&&actionActive(state,e.cardActionId)))total=Math.ceil(total/2);
  // This is an ongoing ability multiplier, not a resolution-only contribution bonus.
  if(!blocksIncrease && behavior?.character?.doubleAbilitiesWhenTargetParticipant && !cardTextBlanked(state,card,catalog) && state.conflicts.some(c=>["initiated","resolved"].includes(c.status) && c.targetCardId===card.id && (c.targetCardGeneration===undefined || c.targetCardGeneration===card.entryGeneration) && c.commitments.some(k=>k.instanceId===card.id && (k.entryGeneration===undefined || k.entryGeneration===card.entryGeneration) && actionActive(state,k.cardActionId))))total*=2;
  if(!blocksIncrease&&definition.primaryType==="character"&&["support","innerCircle"].includes(card.zone)&&hasCharacterTrait(card,definition,"Ranger",state,catalog)&&state.factions.some(f=>activeAgendaPolicies(state,f.seatId,catalog).some(a=>a.conditionAgenda==="eyes"))){const guard=`eyes-highest:${card.id}`;if(!checkingTargets?.has(guard)){const check=new Set(checkingTargets);check.add(guard);const values=(["diplomacy","intrigue","psi","leadership","military"] as AbilityName[]).map(key=>({key,value:preDamageAbility(state,card,definition,key,catalog,check)}));const best=Math.max(...values.map(v=>v.value));if(values.some(v=>v.key===ability&&v.value===best)&&(ability!=="psi"||baseAbility(card,definition,"psi",state,catalog)>0))total+=2;}}
  if(total>0&&!blocksIncrease&&["character","fleet"].includes(card.convertedCardType??definition.primaryType))for(const source of Object.values(state.instances)){
    if(source.controllerSeat===card.controllerSeat&&source.convertedCardType==="aftermath"&&["support","innerCircle"].includes(source.zone)&&!source.faceDown&&!cardTextBlanked(state,source,catalog)&&getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.conflict?.lateConflictKind==="tyranny")total++;
  }
  if(!blocksIncrease && definition.primaryType==="character" && ["support","innerCircle"].includes(card.zone)){
    const seat=state.factions.find(f=>f.seatId===card.controllerSeat),agenda=activeAgendaPolicies(state,card.controllerSeat,catalog);
    const ambassador=seat?.ambassadorInstanceId===card.id;
    if(ambassador&&total>0)total+=2*agenda.filter(a=>a.ongoingPolicy==="master-all").length;
    if(ambassador && ability==="diplomacy" && state.conflicts.some(c=>["initiated","resolved"].includes(c.status) && conflictTargetsSeat(state,c,card.controllerSeat) && c.commitments.some(e=>e.instanceId===card.id && e.role==="oppose" && (e.entryGeneration===undefined||e.entryGeneration===card.entryGeneration) && actionActive(state,e.cardActionId))))total+=agenda.reduce((n,e)=>n+(e.ambassadorOppositionDiplomacy??0),0);
    if(ambassador && ability==="leadership" && state.relations.some(r=>r.kind==="war" && r.parties.includes(card.controllerSeat)))total+=2*agenda.filter(e=>e.totalWar).length;
    const bonus=agenda.reduce((n,e)=>n+(e.neutralUniqueHighestAbility??0),0),guard=`neutral-highest:${card.id}`;
    if(bonus && cardLoyalTo(card,definition,"Neutral",state,catalog) && !checkingTargets?.has(guard)){
      const check=new Set(checkingTargets);check.add(guard);const values=(["diplomacy","intrigue","psi","leadership","military"] as AbilityName[]).map(key=>({key,value:preDamageAbility(state,card,definition,key,catalog,check)}));
      const best=Math.max(...values.map(e=>e.value)),leaders=values.filter(e=>e.value===best);if(leaders.length===1 && leaders[0].key===ability)total+=bonus;
    }
  }
  if(!blocksIncrease && ["support","innerCircle"].includes(card.zone) && ability==="military" && definition.primaryType==="fleet")for(const owner of state.factions){
    if(owner.seatId===card.controllerSeat || !activeAgendaPolicies(state,owner.seatId,catalog).some(e=>e.totalWar))continue;
    const opposing=state.conflicts.some(c=>["initiated","resolved"].includes(c.status) && c.initiatorSeat===owner.seatId && c.commitments.some(e=>e.instanceId===card.id&&e.role==="oppose"&&(e.entryGeneration===undefined||e.entryGeneration===card.entryGeneration)&&actionActive(state,e.cardActionId)));
    const ctx=state.attackContext,target=ctx?state.instances[ctx.targetId]:undefined;
    if(opposing || ctx?.attackerId===card.id && target?.controllerSeat===owner.seatId && effectiveCatalogDefinition(catalog, target, state)?.primaryType==="fleet")total+=1;
  }
  return total;
}

export function isaMemberSeats(state:MatchState):string[]{return state.isa.exists?state.factions.filter(seat=>!seat.eliminated && state.isa.members.includes(seat.seatId)).map(seat=>seat.seatId):[];}
export function babylon5Fleet(definition:CardDefinition):boolean{return definition.primaryType==="fleet" && (definition.printedRace==="Babylon 5" || definition.subtypes.some(type=>type.toLowerCase()==="babylon 5"));}
export function cardIrrevocable(state:MatchState,card:CardInstance,catalog:Map<string,CardDefinition>):boolean{
  if(!["support","innerCircle","agenda"].includes(card.zone)||card.faceDown)return false;
  if (card.sponsoredIrrevocable) return true;
  const definition=effectiveCatalogDefinition(catalog, card, state),behavior=getBehavior(definition?.behaviorRefsByRuleset[state.manifest.rulesetId]),effect=behavior?.enhancement;
  if (behavior?.crusade && !card.suppressed && !card.textSuppressions?.some(entry => entry.generation === card.entryGeneration && actionActive(state, entry.cardActionId) && entry.turn >= state.turn)) return true;
  if(effect?.irrevocableAtIsaMembers!==undefined)return isaMemberSeats(state).length>=effect.irrevocableAtIsaMembers;
  return Boolean(definition?.irrevocable || effect?.irrevocable);
}
export function activeRangers(state:MatchState,catalog:Map<string,CardDefinition>):boolean{
  const scope = projectionBlanking.get(state);
  if (scope?.catalog === catalog && scope.rangers !== undefined) return scope.rangers;
  const value = Object.values(state.instances).some(source=>["support","innerCircle"].includes(source.zone) && !source.faceDown && getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.rangersIsaPolicy && !cardTextBlanked(state,source,catalog));
  if (scope?.catalog === catalog) scope.rangers = value;
  return value;
}
export function declarationBlanks(state:MatchState,card:CardInstance,catalog:Map<string,CardDefinition>):boolean{
  if(!isaMemberSeats(state).includes(card.controllerSeat))return false;
  const definition=effectiveCatalogDefinition(catalog, card, state);if(!definition)return false;
  const agenda=getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda;
  const selected=["Chosen of God","Defense in Depth","Full Mobilization","Seizing Advantage","Show the Colors","War Footing"].includes(definition.name) || (definition.primaryType==="agenda" && ((definition.printedMarks.shadow??0)>0 || (definition.printedMarks.vorlon??0)>0 || (definition.printedVorlonRequirement??0)>0 || agenda?.requireMark==="shadow" || agenda?.requireMark==="vorlon" || (Boolean(definition.printedRace) && /\bcount\b/i.test(definition.effectiveTextByRuleset[state.manifest.rulesetId]??definition.printedText))));
  if(!selected)return false;
  return Object.values(state.instances).some(source=>["support","innerCircle"].includes(source.zone) && !source.faceDown && getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.declarationOfPrinciples && !cardTextBlanked(state,source,catalog));
}
function zathrasTextRestored(state:MatchState,card:CardInstance):boolean{return Boolean(state.zathrasEffects?.some(effect=>{const source=state.instances[effect.sourceId];return effect.kind==="restore-text" && effect.target===card.id && effect.targetGeneration===card.entryGeneration && actionActive(state,effect.cardActionId) && source && source.entryGeneration===effect.sourceGeneration && ["support","innerCircle"].includes(source.zone) && !source.neutralized && (()=>{const action=state.sourceActions?.find(a=>a.id===effect.cardActionId);return action?.preserved || source.rotated && (!action || action.rotationSequence===source.rotationSequence);})();}));}
// Projection and individual stat calculations are synchronous, read-only traversals.
// Never retain derived results or attachment indexes across one of these scopes.
interface AttackQueryValues {
  candidates: readonly CardInstance[];
  factionWards: ReadonlyMap<string,ReadonlySet<string|null>>;
  warFleetEntries: ReadonlyMap<string,ReadonlySet<number|undefined>>;
}
interface CharacterAbilitySources {
  hive: CardInstance[];
  rumors: Map<string, CardInstance[]>;
}

/** Index structural candidates once per read scope. Host and text checks stay live. */
function characterAbilitySources(state: MatchState): CharacterAbilitySources {
  const scope = projectionBlanking.get(state);
  if (scope?.characterAbilitySources) return scope.characterAbilitySources;
  const sources: CharacterAbilitySources = { hive: [], rumors: new Map() };
  for (const card of Object.values(state.instances)) {
    if (hiveCharacterEnhancement(card)) sources.hive.push(card);
    if (!rumorEnhancement(card)) continue;
    const name = card.entryPromotionRumor!.version;
    const matching = sources.rumors.get(name);
    if (matching) matching.push(card);
    else sources.rumors.set(name, [card]);
  }
  if (scope) scope.characterAbilitySources = sources;
  return sources;
}

const projectionBlanking = new WeakMap<MatchState, { attackQueries?: Partial<AttackQueryValues>; catalog: Map<string, CardDefinition>; values: Map<CardInstance, boolean>; owned?: Map<string, CardInstance[]>; resistanceSources?: Map<string, CardInstance[]>; cardBehaviors?: Map<CardInstance, Behavior | undefined>; preDamageAbilities?: Map<CardInstance, Map<CardDefinition, Map<AbilityName, number>>>; printedAftermaths?: Map<Behavior, Map<string, Behavior>>; controlled?: Map<string, CardInstance[]>; rangers?: boolean; attachments?: Map<string | null | undefined, CardInstance[]>; leaders?: Map<string, CardInstance[]>; participation?: Map<string, MatchState["conflicts"]>; activeSources?: CardInstance[]; participantCaps?: CardInstance[]; sustainedResistance?: CardInstance[]; abilitySources?: Map<string, CardInstance[]>; characterAbilitySources?: CharacterAbilitySources; agendas?: Map<string, ReturnType<typeof uncachedAgendaPolicies>>; enhancements?: ReturnType<typeof uncachedTableEnhancements>; sponsorshipCosts?: Map<CardDefinition, Map<FactionState, Map<string, number | "illegal">>> }>();

export function withProjectionStatCache<T>(state: MatchState, catalog: Map<string, CardDefinition>, read: () => T): T {
  const previous = projectionBlanking.get(state);
  // Nested synchronous readers see the same state; retain their shared lookup indexes.
  if (previous?.catalog === catalog) return read();
  projectionBlanking.set(state, { catalog, values: new Map() });
  try {
    return read();
  } finally {
    if (previous) projectionBlanking.set(state, previous);
    else projectionBlanking.delete(state);
  }
}

/** Attack facts are shared only inside the existing synchronous, read-only scope. */
export function scopedAttackQuery<K extends keyof AttackQueryValues>(state:MatchState,catalog:Map<string,CardDefinition>,key:K,read:()=>AttackQueryValues[K]):AttackQueryValues[K] {
  const scope=projectionBlanking.get(state);
  if(scope?.catalog!==catalog)return read();
  const queries=scope.attackQueries??={},cached=queries[key];
  if(cached!==undefined)return cached;
  const value=read();queries[key]=value;return value;
}

/** Includes event mode, converted printing, reveal blanking and printed aftermath semantics. */
export function scopedCardBehavior(state: MatchState, catalog: Map<string, CardDefinition>, card: CardInstance, read: () => Behavior | undefined): Behavior | undefined {
  const scope = projectionBlanking.get(state);
  if (scope?.catalog !== catalog) return read();
  const behaviors = scope.cardBehaviors ??= new Map();
  if (behaviors.has(card)) return behaviors.get(card);
  const value = read();
  behaviors.set(card, value);
  return value;
}

/** Quotes belong to the current read scope, which is discarded on mutation or return. */
export function scopedSponsorshipCost(state: MatchState, definition: CardDefinition, seat: FactionState,
  hostId: string | undefined, sponsorId: string | undefined, assistantDiscount: number,
  read: () => number | "illegal"): number | "illegal" {
  const scope = projectionBlanking.get(state);
  if (!scope) return read();
  const definitions = scope.sponsorshipCosts ??= new Map();
  let seats = definitions.get(definition);
  if (!seats) definitions.set(definition, seats = new Map());
  let quotes = seats.get(seat);
  if (!quotes) seats.set(seat, quotes = new Map());
  const key = JSON.stringify([hostId, sponsorId, assistantDiscount]);
  if (quotes.has(key)) return quotes.get(key)!;
  const cost = read();
  quotes.set(key, cost);
  return cost;
}

/** Suspend derived caches for a speculative mutation; never reuse pre-mutation values.
 * Even restored card fields can leave other derived state changed by normal engine hooks.
 */
export function withoutProjectionStatCache<T>(state: MatchState, mutate: () => T): T {
  const previous = projectionBlanking.get(state);
  if (!previous) return mutate();
  projectionBlanking.delete(state);
  try { return mutate(); }
  finally { projectionBlanking.set(state, { catalog: previous.catalog, values: new Map() }); }
}

/** Printing-specific wrappers are reused only within a read-only query. */
export function printedAftermathBehavior(state: MatchState, catalog: Map<string, CardDefinition>, original: Behavior, name: string): Behavior {
  if (!original.aftermath) return original;
  const scope = projectionBlanking.get(state);
  if (scope?.catalog !== catalog) return {...original, aftermath: {...original.aftermath, negationPrintingName: name}};
  const byBehavior = scope.printedAftermaths ??= new Map();
  let byName = byBehavior.get(original);
  if (!byName) { byName = new Map(); byBehavior.set(original, byName); }
  let result = byName.get(name);
  if (!result) { result = {...original, aftermath: {...original.aftermath, negationPrintingName: name}}; byName.set(name, result); }
  return result;
}

export function activeGroupSuppressions(state:MatchState,card:CardInstance){return (card.groupSuppressions??[]).filter(effect=>card.rotated && effect.generation===card.entryGeneration && effect.rotationSequence===(card.rotationSequence??0) && actionActive(state,effect.actionId));}

export function cardTextBlanked(state: MatchState, card: CardInstance, catalog: Map<string, CardDefinition>): boolean {
  const recipient=effectRecipient(state);
  if(recipient&&!cardEffectApplies(state,card,recipient,catalog,{textActive:source=>withEffectRecipient(state,undefined,()=>!uncachedCardTextBlanked(state,source,catalog))}))return true;

  const scope = projectionBlanking.get(state);
  if (!scope || scope.catalog !== catalog) return uncachedCardTextBlanked(state, card, catalog);
  const cached = scope.values.get(card);
  if (cached !== undefined) return cached;
  // Cache only completed evaluations; recursive source checks retain their existing semantics.
  const value = uncachedCardTextBlanked(state, card, catalog);
  scope.values.set(card, value);
  return value;
}

/** Structural candidates only. Callers still apply their exact visibility/effect rules. */
function activeStatSources(state: MatchState): CardInstance[] {
  const scope = projectionBlanking.get(state);
  if (scope?.activeSources) return scope.activeSources;
  const sources: CardInstance[] = [];
  for (const id in state.instances) {
    if (!Object.hasOwn(state.instances, id)) continue;
    const card = state.instances[id];
    if (!inactiveCharacterBody(card)&&!hiveDormantAttachment(state,card)&&(!scope || card.zone === "support" || card.zone === "innerCircle" || card.zone === "agenda")) sources.push(card);
  }
  if (scope) scope.activeSources = sources;
  return sources;
}

/** Printing-level candidates only; callers retain live blanking, control and timing checks. */
export function attackResistanceSources(state: MatchState, catalog: Map<string, CardDefinition>, kind: "fleet" | "character" | "conditional"): CardInstance[] {
  const scope = projectionBlanking.get(state);
  // Outside an immutable read preserve the original scan, including its trace calls.
  if (scope?.catalog !== catalog) return Object.values(state.instances);
  const cached = scope.resistanceSources?.get(kind);
  if (cached) return cached;
  const sources = activeStatSources(state).filter(source => {
    const definition = effectiveCatalogDefinition(catalog, source, state);
    const effect = getBehavior(definition?.behaviorRefsByRuleset[state.manifest.rulesetId]);
    if (kind === "fleet") return Boolean(effect?.fleet?.coParticipantFleetResistance);
    const aura = effect?.group?.controlledCharactersAttackDamageResist ?? effect?.enhancement?.controlledCharactersAttackDamageResist;
    if (kind === "conditional") return Boolean(effect?.agenda?.safetyInNumbers || aura);
    return effect?.group?.senatorAttackDamageResist !== undefined || Boolean(aura);
  });
  (scope.resistanceSources ??= new Map()).set(kind, sources);
  return sources;
}

/** Structural candidates only; callers retain native readiness/text/generation checks. */
export function participationCapSources(state: MatchState, catalog: Map<string, CardDefinition>): CardInstance[] {
  const scope = projectionBlanking.get(state);
  if (scope?.catalog === catalog && scope.participantCaps) return scope.participantCaps;
  const sources = activeStatSources(state).filter(source =>
    Boolean(getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.participantCapAtUnrest));
  if (scope?.catalog === catalog) scope.participantCaps = sources;
  return sources;
}

/** Include preserved and legacy boost sources even when the source has left play. */
export function sustainedResistanceSources(state: MatchState): CardInstance[] {
  const scope = projectionBlanking.get(state);
  if (scope?.sustainedResistance) return scope.sustainedResistance;
  const ids = new Set((state.sourceActions ?? []).filter(action => action.boost?.spec.damageResist).map(action => action.sourceId));
  const sources: CardInstance[] = [];
  for (const id in state.instances) {
    if (!Object.hasOwn(state.instances, id)) continue;
    const source = state.instances[id];
    if (ids.has(source.id) || source.sustainedAbility?.spec.damageResist) sources.push(source);
  }
  if (scope) scope.sustainedResistance = sources;
  return sources;
}

/** Index possible providers only; resolution still checks all live restrictions below. */
function abilityModifierSources(state: MatchState, catalog: Map<string, CardDefinition>, ability: AbilityName,
  kind: "ready" | "inner" | "shared" | "fleet-defense" | "fleet-grant"): CardInstance[] {
  const scope = projectionBlanking.get(state);
  const key = `${kind}:${ability}`;
  const cached = scope?.catalog === catalog ? scope.abilitySources?.get(key) : undefined;
  if (cached) return cached;
  const sources = activeStatSources(state).filter(source => {
    const definition = effectiveCatalogDefinition(catalog, source, state);
    if (!definition) return false;
    // Conservative fallback includes legacy providers; each resolution path retains its own lookup.
    const effect = getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId] ?? Object.values(definition.behaviorRefsByRuleset)[0]);
    if (kind === "ready") return effect?.character?.readyCharacterAbilityAura?.ability === ability;
    if (kind === "inner") return effect?.character?.innerCircleAbilityAura?.ability === ability;
    if (kind === "fleet-defense") return Boolean(effect?.location?.controlledFleetMilitaryOnDefense);
    if (kind === "fleet-grant") return Boolean(effect?.enhancement?.controlledFleetsMilitaryWhile);
    const group = effect?.group, agenda = effect?.agenda;
    // Keep all aftermath providers: some affect every ability or a runtime-selected ability.
    return Boolean(effect?.aftermath || effect?.enhancement?.ambassadorAllAbilities || effect?.enhancement?.factionCharacterAbility?.ability === ability ||
      group?.characterAbilityAuras?.some(aura => aura.abilities.includes(ability)) || group?.familyZathras ||
      (ability === "psi" && group?.psiPerMarkAura) || group?.countedCharacterAuras?.length ||
      group?.abilityAura?.ability === ability || group?.ambassadorAbilityBonus?.ability === ability ||
      agenda?.innerCircleAbilityBonus?.ability === ability || agenda?.controlledCharactersAbilityBonus?.ability === ability ||
      agenda?.ambassadorAbilityBonus?.ability === ability);
  });
  if (scope?.catalog === catalog) (scope.abilitySources ??= new Map()).set(key, sources);
  return sources;
}

/** Structural indexes live only within a read-only stat scope. */
export function leadersForFleet(state: MatchState, fleetId: string): CardInstance[] {
  const scope = projectionBlanking.get(state);
  if (!scope) {
    const leaders: CardInstance[] = [];
    for (const id in state.instances) {
      if (!Object.hasOwn(state.instances, id)) continue;
      const card = state.instances[id];
      if (ledFleetIds(state, card).includes(fleetId)) leaders.push(card);
    }
    return leaders;
  }
  if (!scope.leaders) {
    scope.leaders = new Map();
    for (const id in state.instances) {
      if (!Object.hasOwn(state.instances, id)) continue;
      const card = state.instances[id];
      if (!card.leaderOf && !card.additionalLeaderOf?.length) continue;
      for (const id of ledFleetIds(state, card)) {
        const leaders = scope.leaders.get(id) ?? [];
        leaders.push(card); scope.leaders.set(id, leaders);
      }
    }
  }
  return scope.leaders.get(fleetId) ?? [];
}

function conflictsForCard(state: MatchState, cardId: string): MatchState["conflicts"] {
  const scope = projectionBlanking.get(state);
  if (!scope) return state.conflicts;
  if (!scope.participation) {
    scope.participation = new Map();
    for (const conflict of state.conflicts) {
      for (const id of new Set(conflict.commitments.map(entry => entry.instanceId))) {
        const conflicts = scope.participation.get(id) ?? [];
        conflicts.push(conflict); scope.participation.set(id, conflicts);
      }
    }
  }
  return scope.participation.get(cardId) ?? [];
}

/** Physical attachments and independent faction enhancements that affect this host.
 * Cleanup and custody must keep using attachedCards: a fleet is not the owner of
 * a Valarius faction enhancement and cannot take it out of play on departure.
 */
const virtualHostReads = new WeakMap<MatchState, Set<string>>();
export function hostEffectSources(state: MatchState, host: CardInstance, catalog: Map<string, CardDefinition>): CardInstance[] {
  const physical = blankingAttachments(state, host.id);
  const definition = effectiveCatalogDefinition(catalog, host, state);
  if (definition?.primaryType !== "fleet" || !["support", "innerCircle"].includes(host.zone)) return physical;
  const reading = virtualHostReads.get(state) ?? new Set<string>();
  if (reading.has(host.id)) return physical;
  virtualHostReads.set(state, reading);
  reading.add(host.id);
  try {
    if (!cardLoyalTo(host, definition, "Centauri", state, catalog)) return physical;
    const shared = Object.values(state.instances).filter(source => {
      const grant = source.valariusFaction;
      return grant?.generation === source.entryGeneration && grant.seatId === host.controllerSeat &&
        ["support", "innerCircle"].includes(source.zone) && !source.faceDown &&
        cardEffectApplies(state, source, host, catalog,{textActive:entry=>withEffectRecipient(state,undefined,()=>!cardTextBlanked(state,entry,catalog))});
    });
    return [...physical, ...shared.filter(source => !physical.some(card => card.id === source.id))];
  } finally {
    reading.delete(host.id);
    if (!reading.size) virtualHostReads.delete(state);
  }
}
function hostEffectApplies(state:MatchState, source:CardInstance, host:CardInstance, catalog:Map<string,CardDefinition>):boolean {
  return source.attachedTo===host.id || source.valariusFaction?.generation===source.entryGeneration &&
    hostEffectSources(state,host,catalog).some(candidate=>candidate.id===source.id);
}
function effectAttachments(state: MatchState, hostId: string | null | undefined, catalog: Map<string, CardDefinition> | undefined): CardInstance[] {
  const host = hostId ? state.instances[hostId] : undefined;
  return host && catalog ? hostEffectSources(state, host, catalog) : blankingAttachments(state, hostId);
}

export function attachedCards(state: MatchState, hostId: string): CardInstance[] {
  return blankingAttachments(state, hostId);
}

export function someAttachedCard(state: MatchState, hostId: string, test: (source: CardInstance) => boolean): boolean {
  const sources = projectionBlanking.has(state) ? blankingAttachments(state, hostId) : Object.values(state.instances);
  return sources.some(source => source.attachedTo === hostId && test(source));
}

// Preserve own-property order without an intermediate whole-board array.
function scanAttachments(state: MatchState, hostId: string | null | undefined): CardInstance[] {
  const attached: CardInstance[] = [];
  for (const id in state.instances) {
    if (!Object.hasOwn(state.instances, id)) continue;
    const source = state.instances[id];
    if (source.attachedTo === hostId) attached.push(source);
  }
  return attached;
}

/** Index only structural attachment relationships inside a read-only scope. */
function blankingAttachments(state: MatchState, hostId: string | null | undefined): CardInstance[] {
  const scope = projectionBlanking.get(state);
  if (!scope) return scanAttachments(state, hostId);
  if (!scope.attachments) {
    scope.attachments = new Map();
    for (const id in state.instances) {
      if (!Object.hasOwn(state.instances, id)) continue;
      const source = state.instances[id];
      // Most cards are unattached. Do not retain a redundant bucket for them.
      if (source.attachedTo == null) continue;
      let attached = scope.attachments.get(source.attachedTo);
      if (!attached) scope.attachments.set(source.attachedTo, attached = []);
      attached.push(source);
    }
  }
  // Internal agenda lookups can have an absent ambassador. Preserve exact
  // null/undefined matching, but materialize these uncommon buckets on demand.
  if (hostId == null && !scope.attachments.has(hostId)) scope.attachments.set(hostId, scanAttachments(state, hostId));
  return scope.attachments.get(hostId) ?? [];
}

function uncachedCardTextBlanked(state: MatchState, card: CardInstance, catalog: Map<string, CardDefinition>): boolean {
  if(rumorEnhancement(card)||hiveDormantAttachment(state,card))return true;
  if(card.continuityStops?.convertedHere&&card.continuityStops.generation===card.entryGeneration)return true;
  if(getBehavior(effectiveCatalogDefinition(catalog, card, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.presidentialCoup)return false;
  if(!hiveCharacterEnhancement(card)&&getBehavior(effectiveCatalogDefinition(catalog, card, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.cannotBeBlanked || getBehavior(effectiveCatalogDefinition(catalog, card, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda?.cannotBeBlanked || getBehavior(effectiveCatalogDefinition(catalog,card,state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.cannotBeBlanked)return false;
  if(zathrasTextRestored(state,card))return false;
  if(cardIrrevocable(state,card,catalog))return false;
  if(card.rotated&&card.reactionNuclearBlanks?.some(g=>g.generation===card.entryGeneration&&g.rotation===(card.rotationSequence??0)))return true;
  if((state.sourceActions??[]).some(a=>{const source=state.instances[a.sourceId];const provider=state.instances[a.boost?.spec.permissionSourceId??""];return a.boost?.spec.blankText&&a.boost.targets.some(t=>t.id===card.id&&t.generation===card.entryGeneration)&&(!a.boost.spec.mindwalkers||provider&&provider.entryGeneration===a.boost.spec.permissionSourceGeneration&&["support","innerCircle"].includes(provider.zone)&&!cardTextBlanked(state,provider,catalog))&&actionActive(state,a.id)&&source&&source.entryGeneration===a.generation&&["support","innerCircle"].includes(source.zone)&&source.rotated&&(a.preserved||source.rotationSequence===a.rotationSequence)&&a.boost.targets.some(t=>t.id===card.id&&t.generation===card.entryGeneration);} ))return true;
  if(activeGroupSuppressions(state,card).length)return true;
  if(card.zone==="agenda" && blankingAttachments(state,state.factions.find(f=>f.seatId===card.controllerSeat)?.ambassadorInstanceId).some(source=>["support","innerCircle"].includes(source.zone) && source.attachedTo===state.factions.find(f=>f.seatId===card.controllerSeat)?.ambassadorInstanceId && getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.aftermath?.disruptHostFactionAgenda && !cardTextBlanked(state,source,catalog)))return true;
  if(card.neutralized && card.neutralizationBlanking?.some(effect=>effect.generation===card.entryGeneration && effect.sequence===card.neutralizedAtSequence))return true;
  if(declarationBlanks(state,card,catalog))return true;
  if(effectiveCatalogDefinition(catalog, card, state)?.primaryType==="location"&&(state.factions.find(f=>f.seatId===card.controllerSeat)?.unrest??0)>=4&&effectAttachments(state,card.id,catalog).some(s=>s.attachedTo===card.id&&["support","innerCircle"].includes(s.zone)&&!s.neutralized&&getBehavior(effectiveCatalogDefinition(catalog, s, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.attachmentPolicy==="independence"&&!cardTextBlanked(state,s,catalog)))return true;
  const inherentCaptureException=card.capturedFromSeat && card.suppressedUntilTurn===null && (card.colonyTextPermission?.generation===card.entryGeneration&&card.colonyTextPermission.controller===card.controllerSeat||getBehavior(effectiveCatalogDefinition(catalog, card, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.location?.usableTextWhileCaptured);
  const restoredCapture = inherentCaptureException || card.capturedFromSeat && card.suppressedUntilTurn === null && effectAttachments(state,card.id,catalog).some(source => hostEffectApplies(state,source,card,catalog) && (source.zone === "support" || source.zone === "innerCircle") && !source.neutralized && !cardTextBlanked(state, source, catalog) && getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.restoreCapturedLocationText);
  if ((card.suppressed && !restoredCapture && actionGrantAmount(state,card,"clearSuppression")===0) || card.textSuppressions?.some(effect => effect.generation === card.entryGeneration && actionActive(state, effect.cardActionId) && effect.turn >= state.turn)) return true;
  return effectAttachments(state,card.id,catalog).some((source) => {
    if (hiveDormantAttachment(state,source) || source.continuityStops?.convertedHere || source.attachedTo !== card.id || source.neutralized || ((source.suppressed || source.textSuppressions?.some(effect => effect.generation === source.entryGeneration && actionActive(state,effect.cardActionId) && effect.turn >= state.turn)) && !zathrasTextRestored(state,source)) || (source.zone !== "support" && source.zone !== "innerCircle")) return false;
    const definition = effectiveCatalogDefinition(catalog, source, state);
    return Boolean(definition && (getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.blankHostWhileAttached || getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.aftermath?.friendlessForgotten || getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.aftermath?.blankHostWhileAttached));
  });
}

export function effectiveBabylonInfluence(state: MatchState, catalog: Map<string, CardDefinition>): number {
  let total = state.babylon5Influence;
  for (const source of Object.values(state.instances)) {
    if (source.zone !== "support" && source.zone !== "innerCircle" && source.zone !== "agenda") continue;
    const definition = effectiveCatalogDefinition(catalog, source, state);
    const behavior = definition && getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId]);
    if ((!behavior?.enhancement?.babylonInfluenceWhileInPlay && !behavior?.character?.babylonInfluenceWhileInPlay) || cardTextBlanked(state, source, catalog)) continue;
    if (!source.neutralized) total += behavior?.enhancement?.babylonInfluenceWhileInPlay ?? 0;
    total += behavior?.character?.babylonInfluenceWhileInPlay ?? 0;
  }
  return total;
}

export function currentAbility(state: MatchState, card: CardInstance, definition: CardDefinition, ability: AbilityName, catalog: Map<string, CardDefinition>): number {
  if((state.abandonedSources?.length||unstuckPlaceholder(card)||effectRecipient(state))&&effectRecipient(state)!==card)return recipientStatRead(state,card,catalog,()=>currentAbility(state,card,definition,ability,catalog));
  if(unstuckPlaceholder(card))return 0;
  definition=effectiveInstanceDefinition(card,definition,state,catalog);
  checkPlanningDeadline();
  // Reuse blanking checks only within this synchronous read; never across mutations.
  if (projectionBlanking.get(state)?.catalog !== catalog) return withProjectionStatCache(state, catalog, () => currentAbility(state, card, definition, ability, catalog));
  if (card.neutralized || card.zeroed) return 0;
  if(ability==="military"&&definition.primaryType==="location"&&card.agendaVictoryHomeCaptureRevision!==undefined&&card.agendaVictoryHomeCaptureRevision===card.locationControlRevision&&card.agendaVictoryHome?.some(home=>home.generation===card.entryGeneration&&home.actor===card.controllerSeat))return 0;
  if (hostZeroHighestAbility(state, card, definition, ability, catalog)) return 0;
  const behavior = getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId]);
  const ignoresDamage = card.ignoreNormalDamageUntilEot || actionGrantAmount(state, card, "ignoreDamage") > 0 || (behavior?.character?.ignoresDamageAbilityReduction && !cardTextBlanked(state, card, catalog));
  let total = Math.max(0, preDamageAbility(state, card, definition, ability, catalog) - (ignoresDamage ? 0 : card.normalDamage));
  const doubled = behavior?.character?.doubleAbilityWhile;

  const blocksIncrease = Boolean((doubled?.ability===ability || ability==="leadership" && state.participationPolicies?.some(p=>p.kind==="fight-legends" && p.turn===state.turn && p.targetId===card.id && p.generation===card.entryGeneration)) && effectAttachments(state, card.id,catalog).some(source => hostEffectApplies(state,source,card,catalog) && !source.neutralized && (source.zone === "support" || source.zone === "innerCircle") && !cardTextBlanked(state, source, catalog) && getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.aftermath?.hostCannotIncreaseAbilitiesExceptHealing));
  if (!blocksIncrease && doubled?.ability === ability && !cardTextBlanked(state, card, catalog) &&
      ((doubled.attacked && state.attackContext?.targetId === card.id) ||
       (doubled.opposingConflictType && state.conflicts.some(conflict => (conflict.status === "initiated" || conflict.status === "resolved") && conflict.type === doubled.opposingConflictType && conflict.commitments.some(entry => entry.instanceId === card.id && entry.role === "oppose" && (entry.entryGeneration === undefined || entry.entryGeneration === card.entryGeneration)))))) total *= 2;
  if(!blocksIncrease && ability==="leadership" && state.attackContext){
    const ctx=state.attackContext,led=ledFleetIds(state,card),otherId=led.includes(ctx.attackerId)?ctx.targetId:led.includes(ctx.targetId)?ctx.attackerId:undefined,other=otherId?state.instances[otherId]:undefined;
    if(other && effectiveCatalogDefinition(catalog, other, state)?.primaryType==="fleet" && effectiveLoyalties(other,effectiveCatalogDefinition(catalog, other, state)!,state,catalog).some(race=>["Shadow","Vorlon"].includes(race??"")))for(const p of state.participationPolicies??[])if(p.kind==="fight-legends" && p.turn===state.turn && p.targetId===card.id && p.generation===card.entryGeneration && actionActive(state,p.cardActionId))total*=2;
  }
  return total;
}

/** Protests: attached aftermath zeroes the host's highest ability value(s). */
function hostZeroHighestAbility(
  state: MatchState,
  card: CardInstance,
  definition: CardDefinition,
  ability: AbilityName,
  catalog: Map<string, CardDefinition>,
): boolean {
  definition=effectiveInstanceDefinition(card,definition,state,catalog);
  let active = false;
  for (const other of effectAttachments(state, card.id,catalog)) {
    if (!hostEffectApplies(state,other,card,catalog)) continue;
    if (other.neutralized || (other.zone !== "support" && other.zone !== "innerCircle")) continue;
    const otherDef = effectiveCatalogDefinition(catalog, other, state);
    if (!otherDef) continue;
    const otherBehaviorId =
      otherDef.behaviorRefsByRuleset[state.manifest.rulesetId] ?? Object.values(otherDef.behaviorRefsByRuleset)[0];
    if (getBehavior(otherBehaviorId)?.aftermath?.hostZeroHighestAbility) {
      if (cardTextBlanked(state, other, catalog)) continue;
      active = true;
      break;
    }
  }
  if (!active) return false;
  const values = ABILITIES.map((entry) => preDamageAbility(state, card, definition, entry, catalog));
  const highest = Math.max(0, ...values);
  if (highest <= 0) return false;
  return preDamageAbility(state, card, definition, ability, catalog) === highest;
}

export function greatestPreDamage(state: MatchState, card: CardInstance, definition: CardDefinition, catalog: Map<string, CardDefinition>): number {
  definition=effectiveInstanceDefinition(card,definition,state,catalog);
  // All five reads see the same state; share indexes without retaining values across mutations.
  if (projectionBlanking.get(state)?.catalog !== catalog) return withProjectionStatCache(state, catalog, () => greatestPreDamage(state, card, definition, catalog));
  return Math.max(0, ...ABILITIES.map((ability) => preDamageAbility(state, card, definition, ability, catalog)));
}

export function possessedMarks(card: CardInstance, definition: CardDefinition): Partial<Record<MarkName, number>> {
  definition=effectiveInstanceDefinition(card,definition);
  return { ...card.marks };
}

export function picturedMarks(definition: CardDefinition): Partial<Record<MarkName, number>> {
  return definition.picturedMarksOnly ? { ...definition.printedMarks } : {};
}

export function clampTension(value: number): number {
  return Math.max(1, Math.min(5, value));
}

export function powerOf(
  entry: FactionState,
  state?: MatchState,
  catalog?: Map<string, CardDefinition>,
  omitLeaderMatch=false,
  breakdown?: Array<{label:string;amount:number;sourceId?:string}>,
  omitJoinUs=false,
): number {
  if(state && catalog && projectionBlanking.get(state)?.catalog!==catalog)return withProjectionStatCache(state,catalog,()=>powerOf(entry,state,catalog,omitLeaderMatch,breakdown,omitJoinUs));
  const rating =
    state && catalog ? effectiveInfluenceRating(state, entry, catalog) : entry.influenceRating;
  breakdown?.push({label:"Influence rating (spent influence still counts)",amount:rating});
  const sourceName = (source?: CardInstance) => source?.faceDown ? "Face-down card effect" : catalog?.get(source?.definitionId ?? "")?.name ?? "Card effect";
  if (state && catalog) {
    const bound = state.influenceOnlyAgendaBindings?.some(binding => binding.seatId === entry.seatId && state.instances[binding.agendaId]?.zone === "agenda" && state.instances[binding.agendaId].entryGeneration === binding.generation);
    const restricted = tableEnhancements(state,catalog).some(({source,effect}) => effect.influenceOnlyPower === "global" || (effect.influenceOnlyPower === "target" && factionEnhancementSeats(state,source,{textActive:card=>!cardTextBlanked(state,card,catalog),identity:card=>effectiveCatalogDefinition(catalog, card, state)?.identityKey??card.definitionId}).includes(entry.seatId)));
    if ((bound || restricted) && !activeAgendaPolicies(state,entry.seatId,catalog).some(agenda=>agenda.ignoreInfluenceOnlyPower)) {
      breakdown?.push({label:"Power restricted to influence only; other bonuses and penalties do not count",amount:0});
      return continuityVictoryPower(composePower({influenceRating:rating,bankedPower:0,agendaPower:0,powerPenalty:0},"influence-only"),entry,state,catalog);
    }
  }
  let penalty = 0;
  if (state && catalog) {
    for (const source of activeStatSources(state)) {
      if ((source.zone !== "support" && source.zone !== "innerCircle") || cardTextBlanked(state, source, catalog)) continue;
      const definition = effectiveCatalogDefinition(catalog, source, state);
      if (definition && getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.globalPowerPenaltyUnrestMinusOne) {
        penalty += entry.unrest - 1;
        if(entry.unrest!==1)breakdown?.push({label:`${sourceName(source)}: unrest ${entry.unrest} minus 1`,amount:-(entry.unrest-1)});
      }
      const effect = definition && getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.racePowerPenaltyPerFactionMarks;
      if (effect?.race !== entry.race) continue;
      const count = controlled(state, entry.seatId).filter((card) => card.zone === "support" || card.zone === "innerCircle" || card.zone === "agenda")
        .reduce((sum, card) => sum + (card.marks[effect.mark] ?? 0), 0);
      penalty += Math.floor(count / effect.per);
      if(count>=effect.per)breakdown?.push({label:`${sourceName(source)}: ${count} ${effect.mark} marks / ${effect.per} (rounded down)`,amount:-Math.floor(count/effect.per)});
    }
  }
  let agendaPower = 0;
  if (state && catalog) for (const source of activeStatSources(state)) {
    if (source.controllerSeat !== entry.seatId || source.zone !== "agenda" || source.faceDown || source.neutralized || cardTextBlanked(state, source, catalog)) continue;
    const definition = effectiveCatalogDefinition(catalog, source, state), per = definition && getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda?.powerPerBabylonInfluence;
    let sourcePower=0;
    const babylonPowerAllowed=!tableEnhancements(state,catalog).some(({source,effect})=>effect.responsePolicy==="hope"&&source.effectCounters?.hopeActive);
    if (per&&babylonPowerAllowed) sourcePower += Math.floor(effectiveBabylonInfluence(state, catalog) / per);
    const agenda = definition && getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda;
    if(agenda?.agendaRoundPolicy==="forging")sourcePower+=source.agendaRoundData?.races?.length??0;
    if(agenda?.continuityPolicy==="feast")sourcePower+=source.chaos;
    if(agenda?.responsePolicy==="power-supreme")sourcePower+=source.effectCounters?.power??0;
    if(agenda?.ongoingPolicy==="manifest")sourcePower+=controlled(state,entry.seatId).filter(c=>!c.uncontrolledGlobal&&["support","innerCircle"].includes(c.zone)&&effectiveCatalogDefinition(catalog, c, state)?.primaryType==="location"&&!cardLoyalTo(c,effectiveCatalogDefinition(catalog, c, state)!,entry.race,state,catalog)).length;
    if(agenda?.powerFromSameRaceInfluenceGap && !state.civilWarRaces.includes(entry.race)){
      const others=state.factions.filter(f=>!f.eliminated && f.seatId!==entry.seatId && f.race===entry.race);
      if(others.length)sourcePower+=rating-Math.max(...others.map(f=>effectiveInfluenceRating(state,f,catalog)));
    }
    if(agenda?.powerMatchLeaderWithin && !omitLeaderMatch){
      const own=powerOf(entry,state,catalog,true),leader=Math.max(own,...state.factions.filter(f=>!f.eliminated && f.seatId!==entry.seatId).map(f=>powerOf(f,state,catalog,true))),gap=leader-own;
      if(gap>0 && gap<=agenda.powerMatchLeaderWithin)sourcePower+=gap;
    }
    if(agenda?.powerFromFactionMarks)sourcePower+=agenda.powerFromFactionMarks.reduce((n,mark)=>n+factionMarkCount(state,entry,mark,catalog),0);
    if(agenda?.safetyInNumbers)sourcePower+=Math.floor(controlled(state,entry.seatId,"innerCircle").filter(card=>(card.convertedCardType??effectiveCatalogDefinition(catalog, card, state)?.primaryType)==="character" && cardLoyalTo(card,effectiveCatalogDefinition(catalog, card, state)!,"Non-Aligned",state,catalog) && hasCharacterTrait(card,effectiveCatalogDefinition(catalog, card, state)!,agenda.safetyInNumbers!.ambassadorTrait,state,catalog)).length/2);
    if(agenda?.powerPerIncomingOneRace)sourcePower+=tensionRaceCount(state,entry,false);
    if(agenda?.powerPerAlliance)sourcePower+=new Set(state.relations.filter(r=>r.kind==="alliance" && r.parties.includes(entry.seatId) && diplomaticStateActive(state,r)).map(r=>r.treaty?.id??r.id)).size;
    if(agenda?.continuityPolicy==="colony")sourcePower+=controlled(state,entry.seatId).filter(c=>["support","innerCircle"].includes(c.zone)&&effectiveCatalogDefinition(catalog, c, state)?.primaryType==="location"&&c.sponsoredBySeat!==undefined&&c.sponsoredBySeat!==entry.seatId).length;
    if(agenda?.continuityPolicy==="maintain")sourcePower+=source.effectCounters?.peace??0;
    if(agenda?.continuityPolicy==="gather")sourcePower+=controlled(state,entry.seatId).filter(c=>["support","innerCircle"].includes(c.zone)&&!rumorEnhancement(c)&&!!getBehavior(effectiveCatalogDefinition(catalog, c, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.disaffectedSponsorRace).length;
    if(agenda?.continuityPolicy==="higher-calling")sourcePower+=Math.floor(controlled(state,entry.seatId).filter(c=>["support","innerCircle"].includes(c.zone)&&(c.convertedCardType??effectiveCatalogDefinition(catalog, c, state)?.primaryType)==="character").reduce((n,c)=>n+characterMarkCount(state,c,"destiny",catalog),0)/2);
    if(agenda?.powerPerFactionMark)sourcePower+=Math.floor(factionMarkCount(state,entry,agenda.powerPerFactionMark.mark,catalog)/agenda.powerPerFactionMark.per);
    if(agenda?.powerPerForeignLostAftermath){
      const count=activeStatSources(state).filter(card=>{
        const def=effectiveCatalogDefinition(catalog, card, state)!;if(!["support","innerCircle","agenda"].includes(card.zone) || (card.convertedCardType??def.primaryType)!=="aftermath" || !(card.convertedSubtypes??def.subtypes).some(t=>t.toLowerCase()==="lost"))return false;
        const host=card.attachedTo?state.instances[card.attachedTo]:undefined,target=host && ["support","innerCircle","agenda"].includes(host.zone)?host.controllerSeat:card.enhancedFactionSeat;
        return !!target && target!==entry.seatId && state.factions.some(f=>f.seatId===target&&!f.eliminated);
      }).length;sourcePower+=Math.floor(count/agenda.powerPerForeignLostAftermath);
    }
    if (agenda?.powerFromHighestOwnTension) sourcePower += Math.max(0, ...Object.entries(state.tensions).filter(([key]) => key.startsWith(`${entry.race}->`) || key.startsWith(`${entry.factionId}->`)).map(([,value]) => value));
    if(agenda?.powerFromTensionToward)sourcePower+=state.tensions[tensionKey(entry.race,agenda.powerFromTensionToward)]??2;
    if(agenda?.elderPower==="shadow-minus-vorlon")sourcePower+=state.shadowInfluence-state.vorlonInfluence;
    if(agenda?.elderPower==="vorlon-minus-shadow")sourcePower+=state.vorlonInfluence-state.shadowInfluence;
    if(babylonPowerAllowed&&agenda?.elderPower==="babylon-minus-average")sourcePower+=effectiveBabylonInfluence(state,catalog)-Math.ceil((state.shadowInfluence+state.vorlonInfluence)/2);
    if(agenda?.elderPower==="lower-minus-half-higher"){const low=Math.min(state.shadowInfluence,state.vorlonInfluence),high=Math.max(state.shadowInfluence,state.vorlonInfluence);sourcePower+=low-Math.ceil(high/2);}
    if(babylonPowerAllowed&&agenda?.babylonPowerAfterPrewarTwenty && (state.babylonReachedTwentyBeforeShadowWar || (!state.shadowWar && !state.shadowWarHasBegun && !state.shadowVorlonInfluenceLocked && effectiveBabylonInfluence(state,catalog)>=20)))sourcePower+=effectiveBabylonInfluence(state,catalog);
    const readyTrait=agenda?.powerPerReadyInnerCircleTrait;
    if(readyTrait)sourcePower+=Math.floor(controlled(state,entry.seatId,"innerCircle").filter(card=>!card.rotated && !card.neutralized && hasCharacterTrait(card,effectiveCatalogDefinition(catalog, card, state)!,readyTrait.trait,state,catalog)).length/readyTrait.per);
    const readyTotal=agenda?.powerPerReadyCharacterAbilityTotal;
    if(readyTotal && readyTotal.per>0){
      const amount=controlled(state,entry.seatId).filter(card=>(card.zone==="support" || card.zone==="innerCircle") && !card.rotated && !card.neutralized && (card.convertedCardType??effectiveCatalogDefinition(catalog, card, state)?.primaryType)==="character").reduce((sum,card)=>sum+currentAbility(state,card,effectiveCatalogDefinition(catalog, card, state)!,readyTotal.ability,catalog),0);
      sourcePower+=Math.floor(amount/readyTotal.per);
    }
    if(agenda?.powerPerCharacterWithMark)sourcePower+=controlled(state,entry.seatId).filter(card=>(card.zone==="support" || card.zone==="innerCircle") && (card.convertedCardType??effectiveCatalogDefinition(catalog, card, state)?.primaryType)==="character" && characterMarkCount(state,card,agenda.powerPerCharacterWithMark!,catalog)>0).length;
    if (agenda?.powerPerInnerCircleRace) sourcePower += new Set(controlled(state, entry.seatId, "innerCircle").filter(card => (card.convertedCardType??effectiveCatalogDefinition(catalog, card, state)?.primaryType) === "character").map(card => effectiveRace(card, effectiveCatalogDefinition(catalog, card, state)!,state,catalog) ?? "Neutral")).size;
    if (agenda?.powerPerReadyFleetUnmodifiedAbove !== undefined) sourcePower += controlled(state, entry.seatId).filter(card => (card.zone === "support" || card.zone === "innerCircle") && !card.rotated && !card.neutralized && effectiveCatalogDefinition(catalog, card, state)?.primaryType === "fleet" && (effectiveCatalogDefinition(catalog, card, state)!.printedAbilities.military ?? 0) > agenda.powerPerReadyFleetUnmodifiedAbove!).length;
    const threshold = definition && getBehavior(definition.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda?.powerPerReadyCharacterAbilityThreshold;
    if (threshold) sourcePower += controlled(state, entry.seatId).filter(card => (card.zone === "support" || card.zone === "innerCircle") && !card.rotated && !card.neutralized && (card.convertedCardType??effectiveCatalogDefinition(catalog, card, state)?.primaryType) === "character" && ["diplomacy", "intrigue", "psi", "leadership"].some(ability => currentAbility(state, card, effectiveCatalogDefinition(catalog, card, state)!, ability as AbilityName, catalog) >= threshold)).length;
    const policies=tableEnhancements(state,catalog);
    const duplicate=policies.some(({effect})=>effect.suppressDuplicateAgendaPower) && activeStatSources(state).filter(other=>other.zone==="agenda" && !other.faceDown && effectiveCatalogDefinition(catalog, other, state)?.identityKey===definition!.identityKey).length>1;
    const suppressed=activeStatSources(state).some(modifier=>modifier.attachedTo===source.id && modifier.zone==="support" && !modifier.faceDown && !modifier.neutralized && !cardTextBlanked(state,modifier,catalog) && getBehavior(effectiveCatalogDefinition(catalog, modifier, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.aftermath?.suppressHostAgendaPower);
    const forbidden=definition ? !agendaPowerAllowed(state,entry.seatId,definition,catalog) : false;
    if(!duplicate && !suppressed && !forbidden){
      const halves=policies.filter(({source:modifier,effect})=>effect.halveHostAgendaPower && modifier.attachedTo===source.id).length;
      if(source.continuityInertia?.generation===source.entryGeneration&&continuityCards(state,catalog,"inertia").some(c=>source.continuityInertia!.sources.some(s=>s.id===c.id&&s.generation===c.entryGeneration)))sourcePower=Math.min(sourcePower,source.continuityInertia.limit);
      agendaPower+=Math.ceil(sourcePower/(2**halves));
      if(sourcePower)breakdown?.push({label:`${sourceName(source)}: agenda power${halves ? " (reduced by attached effects, rounded up)" : ""}`,amount:Math.ceil(sourcePower/(2**halves)),sourceId:source.id});
    }
  }
  if(state&&catalog&&!omitJoinUs){
    const agendas=Object.values(state.instances).filter(c=>c.zone==="agenda"&&!c.faceDown&&!c.neutralized&&!cardTextBlanked(state,c,catalog));
    const copies=agendas.filter(c=>getBehavior(effectiveCatalogDefinition(catalog,c,state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.agenda?.comeJoinUs);
    if(copies.some(c=>c.controllerSeat===entry.seatId)){
      const values=new Map<string,number>(),base=new Map<string,number>();
      for(const agenda of agendas){
        const owner=state.factions.find(f=>f.seatId===agenda.controllerSeat)!,parts:Array<{label:string;amount:number;sourceId?:string}>=[];
        powerOf(owner,state,catalog,omitLeaderMatch,parts,true);
        const ongoing=parts.filter(p=>p.sourceId===agenda.id).reduce((n,p)=>n+p.amount,0);
        const permanent=(owner.permanentAgendaPower??[]).filter(g=>g.sourceId!==undefined?g.sourceId===agenda.id&&g.sourceGeneration===agenda.entryGeneration:g.definitionId===agenda.definitionId).reduce((n,g)=>n+g.amount,0)
          +state.operations.filter(o=>o.kind==="powerBonus"&&!o.reversed&&o.seatId===owner.seatId&&o.sourceInstanceId===agenda.id&&(o.sourceGeneration===undefined||o.sourceGeneration===agenda.entryGeneration)).reduce((n,o)=>n+o.amount,0);
        base.set(agenda.id,Math.max(0,ongoing+permanent));values.set(agenda.id,Math.max(0,ongoing+permanent));
      }
      // Monotone capped equations give mutual copied gains a finite least fixed point.
      let changed=true;while(changed){changed=false;const next=new Map(values);for(const copy of copies){const value=(base.get(copy.id)??0)+agendas.filter(c=>c.id!==copy.id).reduce((n,c)=>n+Math.min(Math.max(0,c.effectCounters?.comeJoinMarks??0),values.get(c.id)??0),0);if(value!==values.get(copy.id)){next.set(copy.id,value);changed=true;}}for(const [id,value]of next)values.set(id,value);}
      for(const source of copies.filter(c=>c.controllerSeat===entry.seatId)){const amount=(values.get(source.id)??0)-(base.get(source.id)??0);agendaPower+=amount;if(amount)breakdown?.push({label:"Come Join Us: marked agenda power",amount,sourceId:source.id});}
    }
  }
  const tyrannyPower=state&&catalog?Object.values(state.instances).filter(source=>source.controllerSeat===entry.seatId&&source.convertedCardType==="aftermath"&&["support","innerCircle"].includes(source.zone)&&!source.faceDown&&!cardTextBlanked(state,source,catalog)&&getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.conflict?.lateConflictKind==="tyranny").length*state.isa.members.filter(id=>state.factions.some(seat=>seat.seatId===id&&!seat.eliminated)).length:0;
  const enhancementPower=state && catalog?tableEnhancements(state,catalog).reduce((sum,{source,effect})=>sum+(source.controllerSeat===entry.seatId && (effectiveCatalogDefinition(catalog, source, state)?.primaryType!=="conflict" || source.convertedCardType==="enhancement") ? effect.powerWhileInPlay??0:0),0):0;
  const excludedPermanentAgendaPower=state&&catalog?(entry.permanentAgendaPower??[]).reduce((sum,gain)=>{const raw=catalog.get(gain.definitionId),definition=raw&&gain.printedRace!==undefined?{...raw,printedRace:gain.printedRace}:raw;return sum+(definition&&!agendaPowerAllowed(state,entry.seatId,definition,catalog)?gain.amount:0);},0):0;
  const characterPower=state&&catalog?controlled(state,entry.seatId).filter(card=>["support","innerCircle"].includes(card.zone)&&!cardTextBlanked(state,card,catalog)&&getBehavior(effectiveCatalogDefinition(catalog, card, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.character?.powerPerMutualOneRace).length*tensionRaceCount(state,entry,true):0;
  if(breakdown){
    let recorded=0;
    if(state && catalog)for(const operation of state.operations){
      if(operation.kind!=="powerBonus" || operation.seatId!==entry.seatId || operation.reversed || !operation.amount)continue;
      const event=state.eventPlays.find(play=>play.operationIds.includes(operation.id));
      const aftermath=state.aftermathPlays.find(play=>play.id===operation.aftermathPlayId);
      const conflict=state.conflicts.find(conflict=>conflict.id===operation.conflictId);
      const source=state.instances[operation.sourceInstanceId??""];
      const definitionId=event?.definitionId??aftermath?.definitionId;
      const label=source?sourceName(source):definitionId?catalog.get(definitionId)?.name:conflict?.cardInstanceId?sourceName(state.instances[conflict.cardInstanceId]):undefined;
      const payoff = source && !source.faceDown && getBehavior(effectiveCatalogDefinition(catalog, source, state)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.contingency?.voteResponse === "cancel-payoff";
      breakdown.push({label:payoff?`${label}: power cost to cancel a council vote`:label?`${label}: previous ${event?"event":aftermath?"aftermath":conflict?"conflict reward":"action"}`:"Previous power effect",amount:operation.amount});
      recorded+=operation.amount;
    }
    if(catalog){
      const agendaGains=new Map<string,number>();
      for(const gain of entry.permanentAgendaPower??[]){
        const name=catalog.get(gain.definitionId)?.name;
        if(!name || !gain.amount)continue;
        agendaGains.set(name,(agendaGains.get(name)??0)+gain.amount);
        recorded+=gain.amount;
      }
      for(const [name,amount] of agendaGains)breakdown.push({label:`${name} permanent power`,amount});
    }
    if(entry.powerBonus!==recorded)breakdown.push({label:"Other permanent power gains / losses from previous effects",amount:entry.powerBonus-recorded});
    if(excludedPermanentAgendaPower)breakdown.push({label:"Permanent agenda power excluded by current effects",amount:-excludedPermanentAgendaPower});
    if(enhancementPower)breakdown.push({label:"Power from enhancements in play",amount:enhancementPower});
    if(tyrannyPower)breakdown.push({label:"Tyranny Enthroned: ISA membership power",amount:tyrannyPower});
    if(characterPower)breakdown.push({label:"Character power from mutual tensions of 1",amount:characterPower});
  }
  return continuityVictoryPower(composePower({ influenceRating: rating, bankedPower: entry.powerBonus-excludedPermanentAgendaPower+enhancementPower+characterPower+tyrannyPower, agendaPower, powerPenalty: penalty }),entry,state,catalog);
}

export function roundUpFraction(numerator: number, denominator: number): number {
  return Math.ceil(numerator / denominator);
}

export function completedGroups(total: number, size: number): number {
  return Math.floor(total / size);
}
