import {prepareCurrentConflictPeer} from "./final-conflict-peer-context";
import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {factionStatSetup,statPeer} from "./faction-stat-fixtures";
import {conflictFor} from "./passive-wave-fixtures";
import {chooseAction} from "./aftermath-response-five-fixtures";
import {HUMAN,NARN,must} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {OWNER_POOL} from "@b5/card-catalog";
export {HUMAN,NARN,must,chooseAction,injectCard,OWNER_POOL,conflictFor};
export const enhancementTimingIds=["owner:190","owner:283","owner:687","owner:1083","owner:1140"];
export function timingSetup(id:string,peer?:CardDefinition){
 const s=factionStatSetup(id),catalog=s.engine["deps"].catalog;
 s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;
 s.engine.state.factions.forEach(seat=>{seat.influenceRating=60;seat.appliedInfluence=0;});
 let host=peer?.primaryType==="character"?injectCard(s.engine,HUMAN,peer,"innerCircle"):statPeer(s,"Human","character",20,HUMAN);
 host.zone="innerCircle";host.lastEntryMethod="sponsor";host.faceDown=false;host.marks={};host.rotated=false;
 s.engine.state.relations.push({id:`timing-war-${s.engine.state.nextSerial++}`,kind:"war",parties:[HUMAN,NARN]});
 return {...s,catalog,host,peer,subjectId:s.subject.id,hostId:host.id,sponsorId:s.sponsor.id};
}
export type TimingSetup=ReturnType<typeof timingSetup>;
export function refreshTiming(s:TimingSetup){s.subject=s.engine.state.instances[s.subjectId];s.host=s.engine.state.instances[s.hostId];s.sponsor=s.engine.state.instances[s.sponsorId];s.seat=s.engine.state.factions.find(f=>f.seatId===HUMAN)!;}
export function timingChoice(s:TimingSetup,id:string){const e=s.engine,p=e.state.pending!;const result=e.apply(p.chooserSeat,{matchId:e.state.matchId,commandId:`timing-${e.state.nextSerial}-${p.decisionId}-${Object.keys(e.state.receipts).length}`,expectedVersion:e.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:[id]}});refreshTiming(s);return result;}
export function restartTiming(s:TimingSetup){s.engine=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},JSON.parse(JSON.stringify(s.engine.snapshot())));refreshTiming(s);}
export function enterTiming(s:TimingSetup,restart=false){
 must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
 for(let i=0;i<20;i++){
  const p=s.engine.state.pending;if(!p || p.resume.flow==="action")break;
  if(restart)restartTiming(s);
  const next=s.engine.state.pending!,flow=next.resume.flow;
  const option=flow==="sponsor-pick"?s.sponsor.id:next.kind==="response"?"decline":flow==="enhance-faction"?HUMAN:flow==="propaganda-race"?(next.options.some(o=>o.id==="Narn")?"Narn":next.options[0].id):s.host.id;
  must(timingChoice(s,option));
 }
 expect(s.subject.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(Math.max(0,s.definition.printedCost!-(s.peer?.id==="owner:332" && ["owner:687","owner:1083"].includes(s.definition.id)?3:0)));return s;
}
export function declareTimingPeer(s:TimingSetup,peer:CardDefinition,actor=HUMAN){
 const enemy=actor===HUMAN?NARN:HUMAN,definition=peer,card=injectCard(s.engine,actor,definition,"hand"),effect=getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.conflict!;
 const member=statPeer(s,"Human","character",10,enemy);member.marks.destiny=2;
 const reverseDonor=peer.id==="owner:1250"?injectCard(s.engine,enemy,OWNER_POOL.find(c=>c.id==="owner:339")!,"support"):undefined;
 if(reverseDonor)reverseDonor.attachedTo=member.id;
 const reverseHost=s.engine.state.factions.find(f=>f.seatId===actor)!.ambassadorInstanceId!;
 const nativeContext=prepareCurrentConflictPeer(s,peer,actor,enemy);const kosh=effect.deathOfKosh?s.engine.state.instances[nativeContext.targetId!]:undefined;
 const fleet=statPeer(s,"Narn","fleet",5,enemy),location=injectCard(s.engine,enemy,OWNER_POOL.find(c=>c.name==="Transfer Point Io")!,"support");
 if(effect.requireControlledTrait==="Techno-mage")injectCard(s.engine,actor,OWNER_POOL.find(c=>c.id==="owner:1454")!,"support");
 if(effect.targetFaction?.requireFactionMarks?.mark==="vorlon"){s.engine.state.instances[s.engine.state.factions.find(f=>f.seatId===enemy)!.ambassadorInstanceId!].marks.vorlon=1;}
 if(effect.targetLocation?.loyaltyRaceMatchActor||effect.targetLocation?.sameRaceController){s.engine.state.factions.find(f=>f.seatId===actor)!.race="Human";s.engine.state.factions.find(f=>f.seatId===enemy)!.race="Human";}
 if(effect.targetFaction?.requireContingency){const contingency=injectCard(s.engine,s.definition.id==="owner:283"?actor:enemy,OWNER_POOL.find(c=>c.name==="Hard Lessons")!,"support");contingency.faceDown=true;contingency.attachedTo=s.engine.state.factions.find(f=>f.seatId===contingency.controllerSeat)!.ambassadorInstanceId;}
 if(effect.continuityPolicy==="defuse"){s.engine.state.conflicts=[];const target=conflictFor(s.engine,fleet.id,"military");target.initiatorSeat=enemy;target.status="initiated";target.faceDown=false;s.engine.state.phase="action";s.engine.state.substep="action";s.engine.state.actionChances={};s.engine.state.actionOrdinal[actor]=0;must(chooseAction(s.engine,actor,`drakh-first-conflict:${card.id}:${card.entryGeneration}`));for(let n=0;n<60;n++){const p=s.engine.snapshot().pending;if(!p||p.kind==="action")break;must(timingChoice(s,p.options.find(o=>o.id===target.id)?.id??p.options.find(o=>o.id==="decline"||o.id==="pass")?.id??p.options[0].id));}const c=s.engine.state.conflicts.find(c=>c.cardInstanceId===card.id)!;expect(c?.additionalDeclaration).toBe(true);expect(c.targetConflictId).toBe(target.id);return c;}
 s.engine.state.phase="conflict";s.engine.state.substep="declare";s.engine.state.conflicts=[];s.engine.state.factions.forEach(seat=>seat.conflictDeclared=false);s.engine.state.cursor=s.engine["turnOrder"]().indexOf(actor);s.engine["promptConflict"]();
 must(timingChoice(s,`declare:${card.id}`));
 for(let i=0;i<40&&s.engine.snapshot().phase!=="action";i++){
  const p=s.engine.state.pending;if(!p)break;
  const target=nativeContext.targetId??(reverseDonor?reverseDonor.id:kosh?kosh.id:effect.targetCharacter?member.id:effect.targetFleet?fleet.id:effect.targetLocation?location.id:s.definition.id==="owner:283"&&!effect.targetFaction?.otherFaction?actor:enemy);
  const offered=reverseDonor&&p.resume.flow==="copy-enhancement-destination"?p.options.find(o=>o.id===`host:${reverseHost}`):p.options.find(o=>o.id.includes(target));
  if(offered)must(timingChoice(s,offered.id));else if(p.options.some(o=>o.id==="decline"))must(timingChoice(s,"decline"));else must(timingChoice(s,p.options[0].id));
 }
 const conflict=s.engine.state.conflicts.find(c=>c.cardInstanceId===card.id)!;expect(conflict).toBeDefined();expect(card.zone).toBe("support");
 if(reverseDonor){expect(conflict.targetCardId).toBe(reverseDonor.id);expect(conflict.targetFactionSeat??null).toBeNull();expect(conflict.copyConflictPlan?.destination).toBe(`host:${reverseHost}`);}
 return conflict;
}
export function timingResolution(s:TimingSetup,peer?:CardDefinition,won=true){
 const supportRace=peer && getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict?.participationRequireInitiatorRace?s.seat.race:"Narn";
 const printedType=peer?getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict?.conflictType:"diplomacy",ability=(printedType==="untyped"?"diplomacy":printedType) as AbilityName,supporter=statPeer(s,supportRace,ability==="military"?"fleet":"character",20,NARN);
 supporter.printedDelta[ability]=30;const conflict=peer?declareTimingPeer(s,peer):conflictFor(s.engine,supporter.id,ability);
 conflict.commitments=[];s.engine.state.phase="action";s.engine.state.substep="action";must(chooseAction(s.engine,NARN,`support:${supporter.id}:${conflict.id}`));
 for(let i=0;i<12;i++){const p=s.engine.state.pending;if(!p)break;if(p.kind==="response")must(timingChoice(s,"decline"));else if(p.resume.flow==="participation-ability")must(timingChoice(s,p.options[0].id));else if(p.resume.flow==="participation-side"){const side=p.options.find(o=>o.id.includes(won?conflict.initiatorSeat:NARN));expect(side).toBeDefined();must(timingChoice(s,side!.id));}else break;}
 expect(supporter.rotated).toBe(true);expect(conflict.commitments.some(c=>c.instanceId===supporter.id&&c.role==="support")).toBe(true);
 if(conflict.multiSide){conflict.sides=s.engine["liveMultiSideTotals"](conflict);conflict.support=conflict.sides[conflict.initiatorSeat]??0;}
 conflict.resolvedSupportBySeat=s.engine["supportProviders"](conflict);conflict.won=won;conflict.status="resolved";s.engine.state.phase="resolution";s.engine.state.substep="resolve";s.engine.state.resolvingConflictId=conflict.id;s.engine.state.pending=null;s.engine["continueResolvedConflict"](conflict);return conflict;
}
export function timingAttack(s:TimingSetup,peer?:CardDefinition,kill=true,expectedDraw=kill?1:0){
 const ownRace=peer?.printedRace??"Human",enemyRace=ownRace==="Narn"?"Human":"Narn";
 s.seat.race=ownRace;s.engine.state.factions.find(f=>f.seatId===NARN)!.race=enemyRace;s.subject.designatedRace=enemyRace;
 const fleet=statPeer(s,enemyRace,"fleet",5,NARN);fleet.marks={};
 const attacker=peer?injectCard(s.engine,HUMAN,peer,"support"):statPeer(s,ownRace,"fleet",kill?100:1,HUMAN);
 if(peer)attacker.continuous.push({ability:"military",amount:100,until:"permanent",sourceId:attacker.id,createsPsi:false});
 const conflict=conflictFor(s.engine,fleet.id,"military");conflict.targetFactionSeat=NARN;
 const hand=Object.values(s.engine.state.instances).filter(c=>c.ownerSeat===HUMAN&&c.zone==="hand").length;
 must(chooseAction(s.engine,HUMAN,`attack:${attacker.id}:${fleet.id}:${conflict.id}`));
 for(let i=0;i<20&&s.engine.state.pending?.kind==="response";i++)must(timingChoice(s,"decline"));
 expect(fleet.neutralized).toBe(kill);expect(Object.values(s.engine.state.instances).filter(c=>c.ownerSeat===HUMAN&&c.zone==="hand")).toHaveLength(hand+(peer?.subtypes.some(t=>t.toLowerCase()==="babylon 5")&&ownRace!=="Babylon 5"?0:expectedDraw));return {fleet,attacker,conflict};
}
export function timingProbe(d:CardDefinition,peer?:CardDefinition){
 const s=enterTiming(timingSetup(d.id,peer),true);

 if(d.id==="owner:190"){
  s.engine.state.initiative=[NARN,HUMAN];s.engine.state.phase="action";s.engine.state.pending=null;s.engine["promptActionStartPayments"]();expect(s.engine.snapshot().pending?.resume.flow).toBe("calling-shots");restartTiming(s);must(timingChoice(s,"first"));expect(s.engine["turnOrder"]()).toEqual([HUMAN,NARN]);expect(s.engine.state.initiative).toEqual([NARN,HUMAN]);
 }else if(d.id==="owner:283"){
  if(peer?.primaryType==="agenda"){const agenda=injectCard(s.engine,HUMAN,peer,"agenda");s.engine["reconcileTimingEnhancements"]();expect(s.subject.zone).toBe("support");expect(agenda.zone).toBe("agenda");}
  const location=injectCard(s.engine,HUMAN,peer?.primaryType==="location"?peer:s.catalog.get("fixture.location.homeworld")??OWNER_POOL.find(c=>c.primaryType==="location")!,"support");
  for(const card of Object.values(s.engine.state.instances))if(card.id!==location.id&&s.catalog.get(card.definitionId)!.primaryType==="location"&&["support","innerCircle"].includes(card.zone))s.engine["removeInstance"](card,"discard");
  // Resist may name any Vorlon-marked player, but its initiator must have no Vorlon Marks; the protected opponent is its only possible initial target.
  if(peer?.primaryType==="conflict"&&(getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict?.targetFaction?.otherFaction||peer.id==="owner:1242")){const card=injectCard(s.engine,NARN,peer,"hand");s.host.marks.vorlon=1;s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(NARN);s.engine["promptConflict"]();expect(s.engine.state.pending?.options.some(o=>o.id===`declare:${card.id}`)).toBe(false);expect(timingChoice(s,`declare:${card.id}`).ok).toBe(false);expect(card.zone).toBe("hand");return s;}
  if(peer?.primaryType==="conflict"){expect(s.engine["corporateProtection"](HUMAN)).toBe(true);const c=declareTimingPeer(s,peer,NARN);expect(c.status).toBe("initiated");expect(c.targetFactionSeat!==HUMAN || !!c.targetCardId || !!c.targetLocationId).toBe(true);}
  const gate=peer?.primaryType==="conflict"?getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict?.targetFaction:undefined;
  const partial={type:"diplomacy" as const,behaviorId:"conflict.diplomacy"};
  expect(s.engine["factionConflictTargetLegal"](NARN,s.seat,gate??{otherFaction:true},partial)).toBe(false);
  expect(s.engine["corporateProtection"](HUMAN)).toBe(true);expect(s.engine["corporateRaceProtection"]("Human")).toBe(true);
  for(const owned of Object.values(s.engine.state.instances))if(owned.controllerSeat===HUMAN && s.catalog.get(owned.definitionId)!.primaryType==="location")s.engine["removeInstance"](owned,"discard");expect(s.engine["corporateProtection"](HUMAN)).toBe(false);
  const defense=injectCard(s.engine,HUMAN,OWNER_POOL.find(c=>c.name==="Defense in Depth")!,"hand");expect(s.engine["canSponsor"](s.seat,defense)).toBe(false);
 }else if(d.id==="owner:687"){
  expect(s.subject.attachedTo).toBe(s.host.id);
  if(peer?.primaryType==="contingency"){const contingency=injectCard(s.engine,HUMAN,peer,"hand"),effect=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])!.contingency!;expect(s.engine["contingencyHosts"](HUMAN,contingency,effect).some(c=>c.id===s.subject.id)).toBe(false);}
  const before=s.engine.state.factions.find(f=>f.seatId===NARN)!.influenceRating;
  if(peer?.primaryType==="conflict" && getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict?.multiSide){timingResolution(s,peer,false);expect(s.engine.snapshot().pending?.resume.flow).not.toBe("timing-resolution");expect(s.subject.zone).toBe("support");timingResolution(s,undefined,false);}else timingResolution(s,peer?.primaryType==="conflict"?peer:undefined,false);expect(s.engine.snapshot().pending?.resume.flow).toBe("timing-resolution");restartTiming(s);must(timingChoice(s,NARN));expect(s.engine.state.factions.find(f=>f.seatId===NARN)!.influenceRating).toBe(before+1+(peer?.id==="owner:1265"?1:0));expect(s.subject.zone).toBe("discard");
 }else if(d.id==="owner:1083"){
  expect(s.subject.attachedTo).toBe(s.host.id);if(peer?.primaryType==="conflict"){timingResolution(s,peer);expect(s.engine.snapshot().pending?.resume.flow).toBe("timing-resolution");restartTiming(s);must(timingChoice(s,"discard"));expect(s.subject.zone).toBe("discard");expect(s.host.zone).toBe("innerCircle");return s;}const hostKey=s.host.secretKey,sourceKey=s.subject.secretKey;s.engine["damage"](s.host,200,false);expect(s.host.zone).toBe("hand");expect(s.subject.zone).toBe("hand");expect(s.host.secretKey).not.toBe(hostKey);expect(s.subject.secretKey).not.toBe(sourceKey);expect(s.host.normalDamage+s.host.severeDamage).toBe(0);expect(s.host.marks).toEqual({});expect(s.host.continuous).toEqual([]);
 }else{expect(s.subject.designatedRace).toBe("Narn");timingAttack(s,peer?.primaryType==="fleet"?peer:undefined);}
 return s;
}
export function timingProperty(d:CardDefinition){
 const s=timingSetup(d.id),sameEngine=s.engine,before=s.engine.snapshot();
 const run=()=>{enterTiming(s);if(d.id==="owner:190"){s.engine.state.initiative=[NARN,HUMAN];s.engine.state.pending=null;s.engine["promptActionStartPayments"]();must(timingChoice(s,"first"));}else if(d.id==="owner:283"){const defense=injectCard(s.engine,HUMAN,OWNER_POOL.find(c=>c.name==="Defense in Depth")!,"hand");expect(s.engine["canSponsor"](s.seat,defense)).toBe(false);}else if(d.id==="owner:687"){timingResolution(s);must(timingChoice(s,NARN));}else if(d.id==="owner:1083"){s.engine["damage"](s.host,200,false);}else timingAttack(s);};
 run();expect(s.engine).toBe(sameEngine);const after={state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)};s.engine.restore(before);refreshTiming(s);run();expect(s.engine).toBe(sameEngine);expect({state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)}).toEqual(after);restartTiming(s);expect(s.engine.project(HUMAN)).toEqual(after.h);expect(s.engine.project(NARN)).toEqual(after.n);
}
