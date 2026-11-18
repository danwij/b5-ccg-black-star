import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {AbilityName,CardDefinition,CardType} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,injectCard,must,conflictFor} from "./power-basis-card-fixtures";
export {HUMAN,NARN,injectCard,must,conflictFor};
export const growthIds=["owner:185","owner:497","owner:540","owner:1645","owner:1639"];
export function growthSetup(id:string,peer?:CardDefinition){
 const s=powerSetup(id,"hand");s.subject.marks={};s.seat.influenceRating=90;s.other.influenceRating=90;s.host.marks=id==="owner:1645"?{vorlon:8}:id==="owner:1639"?{vorlon:10}:{};s.engine.state.shadowWar=true;
 const create=(name:string,type:CardType="character",abilities:Partial<Record<AbilityName,number>>={diplomacy:3,intrigue:3,leadership:3,psi:3},race="Neutral",ref?:string):CardDefinition=>{const d:CardDefinition={...s.catalog.get("fixture.human.diplomat")!,id:`fixture.growth.${name}`,name,primaryType:type,subtypes:[],printedRace:race,printedCost:3,printedAbilities:abilities,printedMarks:{},personalityKey:null,identityKey:`fixture.growth.${name}`,identityClass:"multiple",boldTraits:[],behaviorRefsByRuleset:ref?{"published-original-v1":ref}:{}};s.catalog.set(d.id,d);return d;};
 const host=injectCard(s.engine,HUMAN,peer?.primaryType==="character"&&id==="owner:497"?peer:create("learner","character",{diplomacy:2,intrigue:2,leadership:2,psi:2},peer?.id==="owner:268"?"Human":"Neutral"),"support");host.marks={};
 const victim=injectCard(s.engine,NARN,peer&&(peer.primaryType==="character" || peer.primaryType==="fleet"&&["owner:1645","owner:1639"].includes(id))&&id!=="owner:497"?peer:create("victim",id==="owner:540"?"fleet":"character",id==="owner:540"?{military:7}:{diplomacy:4,intrigue:4,leadership:4,psi:4}),"support");victim.marks={};
 const peerCard=peer&&![host.definitionId,victim.definitionId].includes(peer.id)?injectCard(s.engine,peer.id==="owner:1312"?NARN:HUMAN,peer,"hand"):undefined;
 if(peer?.id==="owner:1312")s.engine.state.instances[s.other.ambassadorInstanceId!].marks.shadow=2;
 return {...s,learner:host,victim,peerCard,peer,create};
}
export type GrowthSetup=ReturnType<typeof growthSetup>;
export function refreshGrowth(s:GrowthSetup){for(const key of ["subject","host","learner","victim","peerCard"] as const){const c=s[key];if(c)(s as any)[key]=s.engine.state.instances[c.id];}s.seat=s.engine.state.factions.find(f=>f.seatId===HUMAN)!;s.other=s.engine.state.factions.find(f=>f.seatId===NARN)!;}
export function submitGrowth(s:GrowthSetup,ids:string|string[]){const p=s.engine.state.pending!;const result=s.engine.apply(p.chooserSeat,{matchId:s.engine.state.matchId,commandId:`growth-${s.engine.state.nextSerial}-${p.decisionId}-${Object.keys(s.engine.state.receipts).length}`,expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:typeof ids==="string"?[ids]:ids}});refreshGrowth(s);return result;}
export function actionGrowth(s:GrowthSetup,id:string,actor=HUMAN){s.engine.state.pending={decisionId:`growth-action-${s.engine.state.nextSerial++}`,chooserSeat:actor,kind:"action",optional:false,visibility:"public",prompt:"Action",publicPrompt:"Action",options:[{id,label:id}],min:1,max:1,resume:{flow:"action"}};s.engine.state.actionOpportunitySeat=actor;return submitGrowth(s,id);}
export function settleGrowth(s:GrowthSetup){for(let i=0;i<30&&s.engine.state.pending?.kind==="response";i++)must(submitGrowth(s,"decline"));}
export function sponsorGrowth(s:GrowthSetup){
 const before=s.seat.appliedInfluence;must(actionGrowth(s,`sponsor:${s.subject.id}`));
 for(let i=0;i<15;i++){const p=s.engine.state.pending;if(p?.resume.flow==="sponsor-pick")must(submitGrowth(s,s.host.id));else if(["sponsor-enhancement-host","attach-enhancement"].includes(String(p?.resume.flow)))must(submitGrowth(s,s.learner.id));else if(p?.resume.flow==="enhance-faction")must(submitGrowth(s,HUMAN));else if(p?.kind==="response")must(submitGrowth(s,"decline"));else break;}
 expect(s.subject.zone).toBe("support");expect(s.seat.appliedInfluence-before).toBe(Math.max(0,s.definition.printedCost!-(s.peer?.id==="owner:332" && s.definition.id==="owner:497"?3:0)));if(s.definition.id==="owner:497")expect(s.subject.attachedTo).toBe(s.learner.id);s.host.rotated=false;
}
export function forcedWar(s:GrowthSetup,count=1,peer?:typeof s.subject){
 s.engine.state.relations.push({id:`growth-war-${s.engine.state.nextSerial++}`,kind:"war",parties:[HUMAN,NARN],duringCivilWar:false});
 s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(NARN);s.other.conflictDeclared=false;s.engine["promptConflict"]();must(submitGrowth(s,"declare-war"));if(s.engine.state.pending?.resume.flow==="war-target")must(submitGrowth(s,`war-seat:${HUMAN}`));
 for(let i=0;i<10&&s.engine.snapshot().phase!=="action";i++){const p=s.engine.snapshot().pending;if(p?.kind==="conflict")must(submitGrowth(s,"pass"));else if(p?.kind==="response")must(submitGrowth(s,"decline"));else break;}
 const c=s.engine.state.conflicts.find(c=>c.war&&c.initiatorSeat===NARN)!;expect(c.status).toBe("initiated");
 for(let i=0;i<count;i++){const fleet=i===0&&peer?peer:injectCard(s.engine,NARN,s.create(`war-fleet-${i}`,"fleet",{military:7},"Narn"),"support");fleet.zone="support";fleet.faceDown=false;fleet.ownerSeat=NARN;fleet.controllerSeat=NARN;joinGrowth(s,fleet.id,c,"support",NARN);}
 return c;
}
export function markedGrowth(s:GrowthSetup,mark:"shadow"|"vorlon"="vorlon",type:AbilityName="intrigue"){
 const c=conflictFor(s.engine,s.victim.id,type);c.behaviorId=mark==="vorlon"?"fixture.conflict.vorlon-mark":"conflict.precision-strike";c.alternateParticipationAbilities=[];return c;
}
export function joinGrowth(s:GrowthSetup,cardId:string,c:ReturnType<typeof conflictFor>,role="support",actor=HUMAN){must(actionGrowth(s,`${role}:${cardId}:${c.id}`,actor));for(let i=0;i<8;i++){const p=s.engine.state.pending;if(p?.resume.flow==="participation-ability")must(submitGrowth(s,p.options.find(o=>o.id.endsWith(":half"))?.id??p.options[0].id));else if(p?.resume.flow==="participation-side")must(submitGrowth(s,actor));else break;}settleGrowth(s);expect(c.commitments.some(e=>e.instanceId===cardId&&e.role===role)).toBe(true);}
export function finishGrowthConflict(s:GrowthSetup,c:ReturnType<typeof conflictFor>){
 s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;s.engine.state.passMarks=[];s.engine.state.pending=null;s.engine.state.phase="resolution";s.engine.state.substep="resolve";s.engine.state.resolutionQueue=[c.id];s.engine.state.resolvingConflictId=c.id;s.engine.state.cursor=0;s.engine["resolveNextConflict"]();s.engine["pump"]();
 for(let i=0;i<20;i++){const p=s.engine.snapshot().pending;if(p?.kind==="aftermath")must(submitGrowth(s,"pass"));else if(p?.kind==="response")must(submitGrowth(s,"decline"));else break;}
 refreshGrowth(s);
}
export function abilityGrowth(s:GrowthSetup,id:string,ability:AbilityName){const c=s.engine.state.instances[id];return currentAbility(s.engine.state,c,s.catalog.get(c.definitionId)!,ability,s.catalog);}
export function runGrowth(s:GrowthSetup){
 sponsorGrowth(s);const id=s.definition.id;
 if(id==="owner:185"){
   const peer=s.peer?.primaryType==="character"?s.victim:s.learner;peer.controllerSeat=HUMAN;
   const type:AbilityName=s.peer?.id==="owner:1573"?"leadership":["owner:343","owner:344","owner:345"].includes(s.peer?.id??"")?"diplomacy":"intrigue";
   const c=conflictFor(s.engine,s.victim.id,type);c.commitments=[];c.alternateParticipationAbilities=["psi"];
   joinGrowth(s,s.subject.id,c);joinGrowth(s,peer.id,c);
   const enemy=injectCard(s.engine,NARN,s.create("attacker"),"support"),before=peer.normalDamage;
   must(actionGrowth(s,`attack:${enemy.id}:${peer.id}:${c.id}`,NARN));settleGrowth(s);expect(s.engine.state.attackHistory?.at(-1)?.damage).toBe(2);
   if(s.peerCard&&s.peer?.primaryType==="conflict"){const actual=conflictFor(s.engine,s.victim.id,"intrigue");actual.cardInstanceId=s.peerCard.id;actual.behaviorId=s.peer.behaviorRefsByRuleset["published-original-v1"]!;actual.type=(s.peer.subtypes[0]?.toLowerCase()??"untyped");actual.commitments=[];actual.alternateParticipationAbilities=getBehavior(actual.behaviorId)?.conflict?.allowAlternateParticipation??[];s.subject.rotated=false;
     if(actual.type==="military" || getBehavior(actual.behaviorId)?.conflict?.participationRequireInitiatorRace && s.engine["race"](s.subject)!==s.seat.race){expect(actionGrowth(s,`support:${s.subject.id}:${actual.id}`).ok).toBe(false);expect(actual.commitments.some(e=>e.instanceId===s.subject.id)).toBe(false);expect(s.subject.rotated).toBe(false);}else{joinGrowth(s,s.subject.id,actual);expect(s.engine["sameRoleProtection"](s.subject)).toBe(false);}}
 }else if(id==="owner:497"){
   let host=s.learner;let type:AbilityName="intrigue";let fleet:typeof host|undefined;
   if(s.peer?.primaryType==="character")type=(Object.entries(s.peer.printedAbilities).find(([,n])=>n!>0&&n!<5)?.[0]??Object.entries(s.peer.printedAbilities).find(([,n])=>n!>0)?.[0]??"leadership") as AbilityName;
   if(s.peer?.primaryType==="fleet"){fleet=s.peerCard!;fleet.zone="support";type="military";must(actionGrowth(s,`lead:${host.id}:${fleet.id}`));settleGrowth(s);}
   const c=conflictFor(s.engine,s.victim.id,type);c.commitments=[];
   if(s.peer?.primaryType==="conflict"){
     c.cardInstanceId=s.peerCard!.id;c.behaviorId=s.peer.behaviorRefsByRuleset["published-original-v1"]!;
     c.type=(s.peer.subtypes[0]?.toLowerCase()??"untyped");c.alternateParticipationAbilities=getBehavior(c.behaviorId)?.conflict?.allowAlternateParticipation??[];
     if(s.peer.id==="owner:1530"){
       // Thirdspace is a combined Intrigue/Military conflict, not an ability named by its composite subtype.
       // R2:p125:e1 excludes either single-type aftermath; this learner actually uses Intrigue.
       s.engine["moveZone"](s.peerCard!,"support");s.peerCard!.faceDown=false;
       c.type="untyped";c.recurringKind="thirdspace";c.chosenParticipationAbilities=["intrigue","military"];
       c.alternateParticipationAbilities=["intrigue","military"];c.alternateOppositionAbilities=["intrigue","military"];
       expect(s.engine.state.factions).toHaveLength(2);expect(s.engine["conflictStrength"](c).support).toBe(20);
       type="intrigue";
     }else type=(c.type==="untyped"?"diplomacy":c.type) as AbilityName;
     if(type==="military"){fleet=injectCard(s.engine,HUMAN,s.create("learner-fleet","fleet",{military:7}),"support");must(actionGrowth(s,`lead:${host.id}:${fleet.id}`));settleGrowth(s);}
   }
   const used=fleet?"leadership":type,printed=(s.catalog.get(host.definitionId)!.printedAbilities[used]??0)+(host.printedDelta[used]??0);
   joinGrowth(s,fleet?.id??host.id,c);if(s.peer?.id==="owner:1530")expect(c.commitments.find(entry=>entry.instanceId===host.id)?.sourceAbility).toBe("intrigue");const neutralizedAtEntry=s.engine.state.instances[host.id].neutralized;c.automaticOpposition=100;finishGrowthConflict(s,c);expect((s.catalog.get(host.definitionId)!.printedAbilities[used]??0)+(s.engine.state.instances[host.id].printedDelta[used]??0)).toBe(printed<5&&!neutralizedAtEntry?printed+1:printed);expect(s.subject.zone).toBe(neutralizedAtEntry?"discard":"support");
 }else if(id==="owner:540"){
   const c=forcedWar(s,1,s.peer?.primaryType==="fleet"?s.peerCard:undefined);finishGrowthConflict(s,c);expect(c.won).toBe(false);expect(c.rewardThresholdMet).toBe(false);
   if(s.peerCard&&s.peer?.primaryType==="conflict"){const actual=conflictFor(s.engine,s.victim.id,(s.peer.subtypes[0]?.toLowerCase()??"untyped") as AbilityName);actual.initiatorSeat=NARN;actual.targetFactionSeat=HUMAN;actual.cardInstanceId=s.peerCard.id;actual.behaviorId=s.peer.behaviorRefsByRuleset["published-original-v1"]!;actual.commitments=[];
     // Sampled damage conflicts need their actual target; Forced Commitment only restricts wars.
     let damageTarget:typeof s.subject|undefined;
     if(s.peer.id==="owner:317"){const kosh=injectCard(s.engine,HUMAN,s.catalog.get("owner:69")!,"support");actual.targetFactionSeat=null;actual.targetCardId=kosh.id;actual.targetCardGeneration=kosh.entryGeneration;}
     if(s.peer.id==="owner:1266"){damageTarget=injectCard(s.engine,HUMAN,s.create("sabotage-target","fleet",{military:7},"Human"),"support");actual.targetFactionSeat=null;actual.targetCardId=damageTarget.id;actual.targetCardGeneration=damageTarget.entryGeneration;actual.automaticOpposition=7;}
     if(s.peer.id==="owner:1472"){s.seat.race=s.other.race;damageTarget=injectCard(s.engine,HUMAN,s.create("terrorist-target","location",{military:30},s.other.race),"support");actual.targetFactionSeat=null;actual.targetLocationId=damageTarget.id;actual.targetLocationGeneration=damageTarget.entryGeneration;}
     if(s.peer.id==="owner:318"){damageTarget=injectCard(s.engine,HUMAN,s.create("death-location","location",{military:7},"Human"),"support");actual.targetFactionSeat=null;actual.targetLocationId=damageTarget.id;actual.targetLocationGeneration=damageTarget.entryGeneration;}
     actual.strengthAdjustments=[{id:"ordinary-support",amount:20,role:"support",sideSeat:NARN,sourceInstanceId:s.host.id}];s.engine.state.resolvingConflictId=actual.id;s.engine.state.phase="resolution";s.engine["scoreConflict"](actual);expect(actual.won).toBe(true);if(damageTarget&&s.peer.id==="owner:318")expect(s.engine.state.instances[damageTarget.id].zone).toBe("removed");else if(damageTarget)expect(s.engine.state.instances[damageTarget.id].normalDamage).toBe(actual.support-actual.opposition);}
 }else{
   if(s.peer?.primaryType==="fleet"){
     const c=markedGrowth(s,"vorlon","military"),half=Math.ceil(abilityGrowth(s,s.subject.id,"psi")/2);joinGrowth(s,s.subject.id,c);
     const incoming=s.peer.printedAbilities.military!+2*(s.peer.printedMarks.strife??0);
     must(actionGrowth(s,`attack:${s.victim.id}:${s.subject.id}:${c.id}`,NARN));settleGrowth(s);
     expect(s.engine.state.attackHistory?.at(-1)?.completed).toBe(true);expect(s.subject.normalDamage).toBe(incoming);
     expect(abilityGrowth(s,s.subject.id,"military")).toBe(Math.max(0,half-incoming));return s;
   }
   if(s.peerCard&&s.peer?.primaryType==="enhancement"){expect(s.engine["enhancementAttachmentLegal"](s.peerCard,s.subject)).toBe(false);expect(s.peerCard.zone).toBe("hand");}
   if(s.peerCard&&s.peer?.primaryType==="conflict"){const actual=conflictFor(s.engine,s.victim.id,(s.peer.subtypes[0]?.toLowerCase()??"untyped") as AbilityName);actual.cardInstanceId=s.peerCard.id;actual.behaviorId=s.peer.behaviorRefsByRuleset["published-original-v1"]!;if(s.peer.id==="owner:1312"){s.peerCard.zone="support";s.peerCard.faceDown=false;actual.initiatorSeat=NARN;actual.multiSide=true;actual.commitments=[];}if(s.peer.id==="owner:1312"&&s.definition.id==="owner:1645"){const half=Math.ceil(abilityGrowth(s,s.subject.id,"psi")/2);joinGrowth(s,s.subject.id,actual);const entry=actual.commitments.find(e=>e.instanceId===s.subject.id)!;expect(entry.sideSeat).toBe(HUMAN);expect(s.engine["contribution"](entry,actual)).toBe(half);return s;}expect(actionGrowth(s,`support:${s.subject.id}:${actual.id}`).ok).toBe(false);refreshGrowth(s);}
   const c=markedGrowth(s),psi=abilityGrowth(s,s.subject.id,"psi");joinGrowth(s,s.subject.id,c);
   const e=c.commitments.find(e=>e.instanceId===s.subject.id)!;expect(e.sourceAbility).toBe("intrigue");expect(e.asAbility).toBe("intrigue");expect(s.engine["contribution"](e,c)).toBe(Math.ceil(psi/2));
   s.subject.continuous.push({ability:"psi",amount:4,until:"endOfTurn",sourceId:s.host.id,createsPsi:false});expect(s.engine["contribution"](e,c)).toBe(Math.ceil(psi/2));
   s.subject.normalDamage=2;expect(s.engine["contribution"](e,c)).toBe(Math.ceil(psi/2)-2);
   if(s.peer?.primaryType==="character"){const attacker=s.victim;const t=s.catalog.get(attacker.definitionId)!;if((t.printedAbilities.intrigue??0)>0){must(actionGrowth(s,`attack:${attacker.id}:${s.subject.id}:${c.id}`,NARN));settleGrowth(s);expect(s.engine.state.attackHistory?.at(-1)?.completed).toBe(true);}else expect(actionGrowth(s,`attack:${attacker.id}:${s.subject.id}:${c.id}`,NARN).ok).toBe(false);}
 }
 return s;
}
export function probeGrowth(d:CardDefinition,peer?:CardDefinition){if(peer)runGrowth(growthSetup(d.id));runGrowth(growthSetup(d.id,peer));}
export function probeGrowthProperty(d:CardDefinition){const s=growthSetup(d.id),snapshot=structuredClone(s.engine.snapshot());runGrowth(s);const after={state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)};expect(after.state).not.toEqual(snapshot);s.engine.restore(snapshot);refreshGrowth(s);runGrowth(s);expect({state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)}).toEqual(after);const restarted=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},JSON.parse(JSON.stringify(s.engine.snapshot())));for(const view of[HUMAN,NARN,"spectator"])expect(restarted.project(view)).toEqual(s.engine.project(view));}
