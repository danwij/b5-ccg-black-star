import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {currentAbility,hostEffectSources} from "../../engine-kernel/src/stats";
import {unstuckPlaceholder} from "../../engine-kernel/src/card-effect-applicability";
import {serviceSetup,put,owned,action,pick,declare,settle,chooseAction,HUMAN,NARN} from "./ongoing-twenty-fixtures";
import {serviceChoice,serviceConflict,serviceResolve,serviceRestart} from "./finite-services-five-fixtures";
export const finalProtectionExchangeRefs:Record<string,string>={"owner:23":"aftermath.abandoned","owner:949":"conflict.muddy-the-waters","owner:1604":"aftermath.unstuck-in-time","owner:1614":"enhancement.valarius"};
export function protectionSetup(id:string){
  const s=serviceSetup(id);
  for(const [key,ref] of Object.entries(finalProtectionExchangeRefs))s.catalog.set(key,{...s.catalog.get(key)!,coverageByRuleset:{"published-original-v1":"enabled"},behaviorRefsByRuleset:{"published-original-v1":ref}});
  return s;
}
export type ProtectionSetup=ReturnType<typeof protectionSetup>;
function ability(s:ProtectionSetup,id:string,key:"diplomacy"|"intrigue"|"military"){
  const card=owned(s,id);return currentAbility(s.engine.state,card,s.catalog.get(card.definitionId)!,key,s.catalog);
}
function drive(s:ProtectionSetup,restart=false,preferred:string[]=[]){
  for(let n=0;n<100;n++){
    const p=s.engine.snapshot().pending;
    if(!p||["action","aftermath","declare","draw","discard"].includes(p.kind))return;
    const id=preferred.find(id=>p.options.some(option=>option.id===id))??p.options.find(option=>["decline","done","keep"].includes(option.id))?.id??p.options[0]?.id;
    if(!id)throw new Error(`Empty protection continuation ${p.resume.flow}`);
    pick(s,p.min>1?p.options.slice(0,p.min).map(option=>option.id):id,restart);
  }
  throw new Error("Unfinished protection continuation");
}
function playAftermath(s:ProtectionSetup,targetId:string,restart=false,forbiddenId?:string){
  for(let n=0;n<40;n++){
    const p=s.engine.snapshot().pending;
    if(!p)throw new Error("The native aftermath opportunity disappeared.");
    if(p.options.some(option=>option.id===`aftermath:${s.subjectId}`)){pick(s,`aftermath:${s.subjectId}`,restart);break;}
    const decline=p.options.find(option=>option.id==="decline");
    if(!decline)throw new Error(`Unexpected aftermath continuation ${p.resume.flow}`);
    pick(s,decline.id,restart);
  }
  const before=s.seat.appliedInfluence,p=s.engine.snapshot().pending!;
  if(forbiddenId){expect(p.options.some(option=>option.id===forbiddenId)).toBe(false);expect(serviceChoice(s,forbiddenId,restart).ok).toBe(false);}
  expect(p.options.some(option=>option.id===s.hostId)).toBe(false);
  expect(serviceChoice(s,s.hostId,restart).ok).toBe(false);
  expect(s.seat.appliedInfluence).toBe(before);
  pick(s,targetId,restart);drive(s,restart);
}
export function runAbandoned(s:ProtectionSetup,restart=false,peer?:CardDefinition){
  const target=put(s,HUMAN,peer?.primaryType==="character"?peer:s.make("abandoned-participant","character",{diplomacy:5,intrigue:4}));
  const excludedPeer=peer&&peer.primaryType!=="character"?put(s,HUMAN,peer,"hand"):undefined;
  const witness=put(s,HUMAN,s.make("abandoned-other","character",{diplomacy:4,intrigue:1}));
  const hope=[...s.catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="agenda.hope-of-peace")!;
  const agenda=put(s,HUMAN,hope,"agenda");
  const spoop=[...s.catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="enhancement.spoo")!;
  const attached=put(s,HUMAN,spoop);attached.attachedTo=target.id;
  const before=ability(s,target.id,"diplomacy"),otherBefore=ability(s,witness.id,"diplomacy");
  const conflict=serviceConflict(s,"intrigue");conflict.initiatorSeat=HUMAN;conflict.targetFactionSeat=NARN;
  const opposition=put(s,NARN,s.make("abandoned-opposition","character",{intrigue:30}));
  action(s,`support:${target.id}:${conflict.id}`);settle(s,restart);
  action(s,`oppose:${opposition.id}:${conflict.id}`,NARN);settle(s,restart);
  serviceResolve(s,conflict);playAftermath(s,target.id,restart,excludedPeer?.id);
  expect(owned(s,s.subjectId).attachedTo).toBe(target.id);
  expect(ability(s,target.id,"diplomacy")).toBe(before-1);
  expect(ability(s,witness.id,"diplomacy")).toBe(otherBefore);
  expect(owned(s,attached.id).attachedTo).toBe(target.id);
  // Both native events still pay their printed cost. The own-faction event is
  // ignored by this recipient; the same hostile direct-card event applies.
  s.engine.state.pending=null;s.engine.state.phase="action";s.engine.state.substep="actions";
  const junk=s.catalog.get("owner:742")!,own=put(s,HUMAN,junk,"hand"),foreign=put(s,NARN,junk,"hand");
  const guarded=ability(s,target.id,"diplomacy"),paid=s.seat.appliedInfluence,damage=owned(s,target.id).normalDamage;
  const printing=s.catalog.get(target.definitionId)!,human=printing.printedRace==="Human";
  const keys=["diplomacy","intrigue","psi","leadership","military"] as const;
  const values=keys.map(key=>currentAbility(s.engine.state,owned(s,target.id),printing,key,s.catalog));
  const highest=Math.max(...values),highestKey=keys[values.indexOf(highest)],dipHighest=values[0]===highest;
  action(s,`play:${own.id}`);drive(s,restart,[target.id]);
  expect(ability(s,target.id,"diplomacy")).toBe(guarded);expect(owned(s,target.id).normalDamage).toBe(damage);
  expect(s.seat.appliedInfluence-paid).toBe(junk.printedCost);
  action(s,`play:${foreign.id}`,NARN);drive(s,restart,[target.id]);
  if(human)expect(currentAbility(s.engine.state,owned(s,target.id),printing,highestKey,s.catalog)).toBe(highest+3);
  else expect(owned(s,target.id).normalDamage-damage).toBe(printing.species.includes("Pak'ma'ra")?2:1);
  // Leaving the current Abandoned entry restores only this recipient's source
  // applicability; the ordinary agenda was never globally blanked.
  const unprotected=human?guarded+1+(dipHighest?3:0):Math.max(0,guarded+1-1),protectedValue=ability(s,target.id,"diplomacy");
  owned(s,s.subjectId).suppressed=true;expect(ability(s,target.id,"diplomacy")).toBe(unprotected);
  owned(s,s.subjectId).suppressed=false;expect(ability(s,target.id,"diplomacy")).toBe(protectedValue);
  s.engine["removeInstance"](owned(s,s.subjectId),"discard");
  expect(ability(s,target.id,"diplomacy")).toBe(unprotected);
  expect(owned(s,agenda.id).zone).toBe("agenda");return s;
}
export function runUnstuck(s:ProtectionSetup,restart=false,peer?:CardDefinition){
  const printing=peer?.primaryType==="character"&&!peer.startingAmbassador?peer:s.make("unstuck-printing","character",{diplomacy:5,intrigue:6});
  const target=put(s,HUMAN,printing);target.controllerSeat=NARN;target.marks.destiny=2;
  const attached=put(s,HUMAN,[...s.catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="enhancement.spoo")!);attached.attachedTo=target.id;attached.rotated=true;
  for(const initial of s.engine["deck"](NARN))s.engine["removeInstance"](initial,"removed");
  const spare=put(s,NARN,peer??s.make("unstuck-deck-filler","event",{}),"deck"),spareKey=spare.secretKey;
  s.engine["rememberDeckPositions"](HUMAN,NARN,[{position:0,definitionId:spare.definitionId}]);
  expect(s.engine.state.deckObservations?.[HUMAN]?.[NARN]).toContainEqual({position:0,definitionId:spare.definitionId});
  const conflict=serviceConflict(s,"intrigue",s.catalog.get("owner:113")!);conflict.initiatorSeat=HUMAN;conflict.targetFactionSeat=NARN;
  const supporter=put(s,HUMAN,s.make("unstuck-supporter","character",{intrigue:1}));
  action(s,`support:${supporter.id}:${conflict.id}`);settle(s,restart);
  action(s,`oppose:${target.id}:${conflict.id}`,NARN);settle(s,restart);
  serviceResolve(s,conflict);playAftermath(s,target.id,restart);
  const placeholder=owned(s,s.subjectId);
  expect(unstuckPlaceholder(placeholder)).toBe(true);expect(placeholder.controllerSeat).toBe(NARN);
  for(const mark of ["destiny","doom","strife","conspiracy","shadow","vorlon"] as const)
    expect(s.engine["markTotal"](placeholder,mark)).toBe(printing.picturedMarksOnly?0:printing.printedMarks[mark]??0);
  expect(s.engine["def"](placeholder).printingCopyrightYear).toBe(s.catalog.get("owner:1604")!.printingCopyrightYear);
  expect(s.engine["def"](placeholder).printingCopyrightBasis).toBe(s.catalog.get("owner:1604")!.printingCopyrightBasis);
  expect(owned(s,target.id).zone).toBe("deck");expect(s.engine.state.deckOrder[NARN]).toContain(target.id);
  expect(s.engine.state.privateZoneCustody?.[target.id]?.seatId).toBe(NARN);
  expect(owned(s,target.id).ownerSeat).toBe(HUMAN);expect(owned(s,target.id).marks.destiny??0).toBe(0);
  expect(owned(s,attached.id).attachedTo).toBe(placeholder.id);expect(owned(s,attached.id).rotated).toBe(true);
  expect(ability(s,placeholder.id,"intrigue")).toBe(0);
  expect(chooseAction(s.engine,NARN,`support:${placeholder.id}:${conflict.id}`).ok).toBe(false);
  expect(JSON.stringify(s.engine.project(HUMAN))).not.toContain(owned(s,target.id).secretKey);
  expect(placeholder.unstuckInTime).not.toHaveProperty("originalId");
  // An exact replacement is a fresh hand entry, not an alias or extra marks.
  const wrong=put(s,NARN,{...printing,id:printing.id+"-other-print",identityKey:printing.identityKey},"hand");
  const incoming=put(s,NARN,printing,"hand");
  s.engine.state.pending=null;s.engine.state.phase="action";s.engine.state.substep="actions";
  expect(s.engine["unstuckReplacementActions"](NARN).some(option=>option.id.includes(wrong.id))).toBe(false);
  const replacement=s.engine["unstuckReplacementActions"](NARN).find(option=>option.id.includes(incoming.id));expect(replacement).toBeDefined();
  action(s,replacement!.id,NARN);drive(s,restart);
  expect(owned(s,s.subjectId).zone).toBe("removed");expect(owned(s,incoming.id).zone).toBe("support");
  expect(owned(s,attached.id).attachedTo).toBe(incoming.id);expect(owned(s,incoming.id).marks.destiny??0).toBe(printing.printedMarks.destiny??0);
  expect(owned(s,spare.id).zone).toBe("deck");expect(owned(s,spare.id).secretKey).not.toBe(spareKey);
  expect(s.engine.state.deckObservations?.[HUMAN]?.[NARN]??[]).toEqual([]);
  // Both purchases run the actual paid-draw continuation. The shuffled physical
  // card belongs in its custodian's hand even though its owner is another seat.
  s.engine.state.pending=null;s.engine.state.phase="draw";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(NARN);
  for(let n=0;n<2;n++){s.engine["offerBuy"](NARN);pick(s,"buy",restart);}
  expect(owned(s,target.id).zone).toBe("hand");expect(owned(s,target.id).ownerSeat).toBe(HUMAN);
  expect(s.engine["hand"](NARN).some(card=>card.id===target.id)).toBe(true);
  expect(s.engine["hand"](HUMAN).some(card=>card.id===target.id)).toBe(false);
  expect(JSON.stringify(s.engine.project(HUMAN).hand)).not.toContain(target.id);
  expect(JSON.stringify(s.engine.project(NARN).hand)).toContain(target.id);return s;
}
export function runValarius(s:ProtectionSetup,restart=false,peer?:CardDefinition){
  s.seat.race="Centauri";s.seat.originalRace="Centauri";
  const fleetDefinition={...s.make("valarius-fleet","fleet",{military:6}),printedRace:"Centauri"};
  const first=put(s,HUMAN,fleetDefinition),second=put(s,HUMAN,{...fleetDefinition,id: fleetDefinition.id+"-second",identityKey:fleetDefinition.id+"-second"});
  const excluded=put(s,HUMAN,{...fleetDefinition,id:fleetDefinition.id+"-human",identityKey:fleetDefinition.id+"-human",printedRace:"Human"});
  action(s,`sponsor:${s.subjectId}`);drive(s,restart,[first.id,s.hostId]);
  expect(owned(s,s.subjectId).attachedTo).toBe(first.id);expect(s.seat.appliedInfluence).toBe(8);
  const secondSponsor=put(s,HUMAN,{...s.make("valarius-second-sponsor","character",{diplomacy:4}),printedRace:"Centauri"},"innerCircle");
  const enhancement=peer??s.catalog.get("owner:1620")!;
  const candidate=put(s,HUMAN,enhancement,"hand");
  const forbidden=enhancement.primaryType!=="enhancement"||!enhancement.subtypes.some(type=>type.toLowerCase()==="fleet")||enhancement.undefinedInfluenceCost||enhancement.printedCost===null||["owner:134","owner:1232"].includes(enhancement.id)||enhancement.boldTraits.some(trait=>/Flagship/i.test(trait));
  const choice=s.engine["valariusSponsorshipActions"](HUMAN).find(option=>option.id.includes(candidate.id));
  if(forbidden){
    expect(choice).toBeUndefined();const unchanged=s.seat.appliedInfluence;
    expect(chooseAction(s.engine,HUMAN,`valarius-sponsor:${candidate.id}:${candidate.entryGeneration}:${s.subjectId}:${s.subject.entryGeneration}`).ok).toBe(false);
    expect(s.seat.appliedInfluence).toBe(unchanged);expect(owned(s,candidate.id).zone).toBe("hand");
  }
  const actual=forbidden||enhancement.id!=="owner:1620"?put(s,HUMAN,s.catalog.get("owner:1620")!,"hand"):candidate;
  const before=s.seat.appliedInfluence,option=s.engine["valariusSponsorshipActions"](HUMAN).find(option=>option.id.includes(actual.id));expect(option).toBeDefined();
  action(s,option!.id);drive(s,restart,[secondSponsor.id]);
  expect(s.seat.appliedInfluence-before).toBe(8);expect(owned(s,actual.id).attachedTo).toBeFalsy();
  expect(ability(s,first.id,"military")).toBe(7);expect(ability(s,second.id,"military")).toBe(7);expect(ability(s,excluded.id,"military")).toBe(6);
  expect(hostEffectSources(s.engine.state,owned(s,second.id),s.catalog).some(source=>source.id===actual.id)).toBe(true);
  const duplicate=put(s,HUMAN,s.catalog.get("owner:1620")!,"hand");
  expect(s.engine["valariusSponsorshipActions"](HUMAN).some(choice=>choice.id.includes(duplicate.id))).toBe(false);
  s.engine["removeInstance"](owned(s,s.subjectId),"discard");
  expect(ability(s,second.id,"military")).toBe(7);
  s.engine["removeInstance"](owned(s,first.id),"discard");
  expect(owned(s,actual.id).zone).toBe("support");expect(ability(s,second.id,"military")).toBe(7);return s;
}
export function runMuddy(s:ProtectionSetup,restart=false,peer?:CardDefinition){
  const initial=declare(s,s.subjectId,restart),support=put(s,HUMAN,s.make("muddy-supporter","character",{intrigue:8}));
  action(s,`support:${support.id}:${initial.id}`);settle(s,restart);serviceResolve(s,initial);
  expect(owned(s,s.subjectId).convertedCardType).toBe("enhancement");expect(owned(s,s.subjectId).enhancedFactionSeat).toBe(HUMAN);
  if(peer?.id==="owner:1006"){const hidden=put(s,NARN,s.catalog.get("owner:618")!);hidden.faceDown=true;hidden.attachedTo=s.other.ambassadorInstanceId;}
  if(peer?.id==="owner:110")put(s,NARN,s.make("muddy-pawn-target","character",{intrigue:4}));
  if(peer?.id==="owner:1537")put(s,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"discard");
  if(peer?.id==="owner:317"){s.host.marks.destiny=5;put(s,NARN,[...s.catalog.values()].find(card=>card.name==="Kosh Naranek")!);}
  const excluded=peer&&peer.primaryType!=="conflict"?put(s,HUMAN,peer,"hand"):undefined;
  const old=put(s,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"hand"),incoming=put(s,HUMAN,peer?.primaryType==="conflict"?peer:s.catalog.get("fixture.conflict.diplomacy")!,"hand");
  s.engine.state.pending=null;s.engine.state.turn++;for(const faction of s.engine.state.factions)faction.conflictDeclared=false;
  s.engine.state.phase="conflict";s.engine.state.substep="declare";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptConflict"]();pick(s,`declare:${old.id}`,restart);
  for(let n=0;n<70 && s.engine.snapshot().pending?.resume.flow!=="muddy-exchange";n++){
    const p=s.engine.snapshot().pending;if(!p)throw new Error("Missing next Conflict Round choice");
    pick(s,p.options.find(option=>option.id==="decline")?.id??p.options.find(option=>option.id===NARN)?.id??p.options[0].id,restart);
  }
  const pending=s.engine.snapshot().pending!;expect(pending.resume.flow).toBe("muddy-exchange");
  const rows=pending.resume.entries as Record<string,{newId:string}>;
  if(excluded){
    expect(Object.values(rows).some(row=>row.newId===excluded.id)).toBe(false);
    const unchanged=s.seat.appliedInfluence;expect(serviceChoice(s,excluded.id,restart).ok).toBe(false);
    expect(s.seat.appliedInfluence).toBe(unchanged);expect(owned(s,excluded.id).zone).toBe("hand");
  }
  const option=pending.options.find(option=>rows[option.id]?.newId===incoming.id);expect(option).toBeDefined();
  const oldConflict=s.engine.state.conflicts.find(conflict=>conflict.cardInstanceId===old.id)!,paid=s.seat.appliedInfluence;
  pick(s,option!.id,restart);
  if(s.engine.state.muddyExchange){
    const other=put(s,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"hand"),before=s.engine.snapshot();
    expect(()=>s.engine["resolveDeclare"](HUMAN,`declare:${other.id}`)).toThrow("Only the exact selected");
    expect(()=>s.engine["resolveDeclare"](NARN,`declare:${incoming.id}`)).toThrow("Only the exact selected");
    expect(s.engine.snapshot()).toEqual(before);
  }
  for(let n=0;n<70&&String(s.engine.state.phase)!=="action";n++){
    const p=s.engine.snapshot().pending;if(!p)break;
    pick(s,p.options.find(option=>option.id===NARN)?.id??p.options.find(option=>["decline","keep"].includes(option.id))?.id??p.options[0].id,restart);
  }
  expect(s.engine.state.phase).toBe("action");expect(owned(s,old.id).zone).toBe("hand");
  expect(s.engine.state.conflicts.find(conflict=>conflict.id===oldConflict.id)?.status).toBe("canceled");
  const replacement=s.engine.state.conflicts.find(conflict=>conflict.cardInstanceId===incoming.id)!;
  expect(replacement.status).toBe("initiated");expect(replacement.id).not.toBe(oldConflict.id);
  expect(s.seat.conflictDeclared).toBe(true);expect(s.seat.extraCardConflictsUsed??0).toBe(0);
  expect(s.seat.appliedInfluence-paid).toBe(peer?.primaryType==="conflict"?peer.printedCost??0:0);return s;
}
export function runProtection(s:ProtectionSetup,restart=false,peer?:CardDefinition){
  switch(s.definition.id){case "owner:23":return runAbandoned(s,restart,peer);case "owner:949":return runMuddy(s,restart,peer);case "owner:1604":return runUnstuck(s,restart,peer);default:return runValarius(s,restart,peer);}
}
export function protectionProperty(definition:CardDefinition){
  const s=protectionSetup(definition.id),before=s.engine.snapshot();runProtection(s);
  const after={state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)};
  s.engine.restore(before);runProtection(s);
  expect({state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)}).toEqual(after);
  serviceRestart(s);expect(s.engine.project(NARN)).toEqual(after.narn);
}

export function probeFinalProtectionExchange(definition:CardDefinition,peer?:CardDefinition){return runProtection(protectionSetup(definition.id),false,peer);}

export function abandonedForeignFactionSource(restart=false){
  const s=protectionSetup("owner:23"),target=put(s,HUMAN,s.make("abandoned-faction-target","fleet",{military:5})),other=put(s,HUMAN,s.make("abandoned-faction-witness","fleet",{military:5}));
  // Legal board precondition: an established base still targets Human after its
  // controller changes. Faction recipient and controller are separate facts.
  const definition=[...s.catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="conflict.establish-base")!;
  const base=put(s,NARN,definition);base.convertedCardType="enhancement";base.convertedSubtypes=["Faction"];base.enhancedFactionSeat=HUMAN;
  const direct=put(s,HUMAN,s.catalog.get("owner:1620")!);direct.attachedTo=target.id;
  expect(ability(s,target.id,"military")).toBe(7);expect(ability(s,other.id,"military")).toBe(6);
  const conflict=serviceConflict(s,"military");conflict.initiatorSeat=HUMAN;conflict.targetFactionSeat=NARN;
  const enemy=put(s,NARN,s.make("abandoned-faction-opposition","fleet",{military:30}));
  action(s,`support:${target.id}:${conflict.id}`);settle(s,restart);
  action(s,`oppose:${enemy.id}:${conflict.id}`,NARN);settle(s,restart);
  serviceResolve(s,conflict);playAftermath(s,target.id,restart);
  expect(ability(s,target.id,"military")).toBe(6);expect(ability(s,other.id,"military")).toBe(6);
  expect(owned(s,base.id).controllerSeat).toBe(NARN);expect(owned(s,base.id).enhancedFactionSeat).toBe(HUMAN);
  expect(owned(s,direct.id).attachedTo).toBe(target.id);
}

export function unstuckDroneSponsoredBoundary(restart=false){
  const s=protectionSetup("owner:1604");s.seat.drakh=true;s.host.marks.conspiracy=3;
  const donor=put(s,HUMAN,s.catalog.get("owner:437")!),original=put(s,HUMAN,s.catalog.get("owner:414")!,"hand");
  action(s,`sponsor:${original.id}`);settle(s,restart,donor.id,s.hostId);
  expect(owned(s,original.id).copiedCard?.scope).toBe("drone");
  expect(ability(s,original.id,"military")).toBe(s.catalog.get("owner:437")!.printedAbilities.military);
  const conflict=serviceConflict(s,"intrigue",s.catalog.get("owner:113")!);conflict.initiatorSeat=HUMAN;conflict.targetFactionSeat=NARN;
  const opposition=put(s,NARN,s.make("unstuck-drone-opposition","character",{intrigue:30}));
  action(s,`support:${original.id}:${conflict.id}`);settle(s,restart);
  action(s,`oppose:${opposition.id}:${conflict.id}`,NARN);settle(s,restart);
  serviceResolve(s,conflict);playAftermath(s,original.id,restart);
  expect(owned(s,s.subjectId).unstuckInTime?.definitionId).toBe("owner:414");
  const replacement=put(s,HUMAN,s.catalog.get("owner:414")!,"hand");
  s.engine.state.pending=null;s.engine.state.phase="action";s.engine.state.substep="actions";
  const option=s.engine["unstuckReplacementActions"](HUMAN).find(option=>option.id.includes(replacement.id));expect(option).toBeDefined();
  const before=s.seat.appliedInfluence;action(s,option!.id);settle(s,restart);
  expect(owned(s,replacement.id).zone).toBe("support");expect(owned(s,replacement.id).copiedCard).toBeUndefined();
  expect(s.engine["def"](owned(s,replacement.id)).behaviorRefsByRuleset["published-original-v1"]).toBe("fleet.drone-fleet");
  expect(ability(s,replacement.id,"military")).toBe(s.catalog.get("owner:414")!.printedAbilities.military??0);
  expect(s.seat.appliedInfluence-before).toBe(0);expect(owned(s,original.id).zone).toBe("deck");
  expect(owned(s,donor.id).zone).toBe("support");
}

export function abandonedAmbassadorMarks(restart=false){
  const s=protectionSetup("owner:23"),definition=[...s.catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="group.thieves-guild")!;
  const guild=put(s,HUMAN,definition);
  expect(s.engine["markTotal"](owned(s,s.hostId),"doom")).toBe(1);
  expect(s.engine["factionMarkTotal"](s.seat,"doom")).toBe(1);
  const conflict=serviceConflict(s,"intrigue");conflict.initiatorSeat=HUMAN;conflict.targetFactionSeat=NARN;
  const opposition=put(s,NARN,s.make("abandoned-ambassador-opposition","character",{intrigue:30}));
  action(s,`support:${s.hostId}:${conflict.id}`);settle(s,restart);
  action(s,`oppose:${opposition.id}:${conflict.id}`,NARN);settle(s,restart);serviceResolve(s,conflict);
  for(let n=0;n<20&&!s.engine.snapshot().pending?.options.some(option=>option.id===`aftermath:${s.subjectId}`);n++)pick(s,"decline",restart);
  pick(s,`aftermath:${s.subjectId}`,restart);
  expect(s.engine.snapshot().pending?.options.some(option=>option.id===s.hostId)).toBe(true);
  pick(s,s.hostId,restart);drive(s,restart);
  expect(owned(s,s.subjectId).attachedTo).toBe(s.hostId);
  expect(s.engine["markTotal"](owned(s,s.hostId),"doom")).toBe(0);
  expect(s.engine["factionMarkTotal"](s.seat,"doom")).toBe(0);
  expect(owned(s,guild.id).zone).toBe("support");
  owned(s,s.subjectId).suppressed=true;
  expect(s.engine["markTotal"](owned(s,s.hostId),"doom")).toBe(1);
  expect(s.engine["factionMarkTotal"](s.seat,"doom")).toBe(1);
}
