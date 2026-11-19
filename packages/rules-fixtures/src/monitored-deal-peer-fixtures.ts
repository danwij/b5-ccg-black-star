import {expect} from "vitest";
import type {CardDefinition,MonitoredTerms,MonitoredClause,AbilityName} from "@b5/rules-api";
import type {ServiceSetup} from "./finite-services-five-fixtures";
import {serviceResolve} from "./finite-services-five-fixtures";
import {monitoredSetup,monitoredPlay,monitoredAccept,HUMAN,NARN} from "./monitored-deal-native-fixtures";
import {probeMonitoredConflictPeer} from "./monitored-deal-conflict-peers";
import {preparePsiMonitoredPeer} from "./monitored-psi-peer-fixtures";
import {put,action,pick,owned,chooseAction} from "./ongoing-twenty-fixtures";
import {currentAbility} from "@b5/engine-kernel";
import {prepareTripleCrossPeer} from "./triple-cross-peer-setup";

function scenario(subject:CardDefinition){
 const s=monitoredSetup(subject.id);
 for(let n=0;n<3;n++)put(s,HUMAN,s.make(`monitored-peer-ic-${n}`,"character",{diplomacy:4,intrigue:4,psi:6,leadership:3}),"innerCircle");
 return s;
}
function drive(s:ServiceSetup,preferred:string[]=[],psi?:"ready"|"decline"){
 const remaining=[...preferred];
 for(let n=0;n<100;n++){
  const pending=s.engine.snapshot().pending;
  if(!pending||["action","aftermath","conflict","declare"].includes(pending.kind))return;
  if(pending.resume.flow==="monitored-psi"&&!psi)throw new Error("An unrelated sampled action incorrectly triggered Psi Arbitrators.");
  const index=remaining.findIndex(id=>pending.options.some(option=>option.id===id));
  const id=pending.resume.flow==="monitored-psi"?psi!:index>=0?remaining.splice(index,1)[0]:pending.options.find(option=>option.id==="decline")?.id??pending.options.find(option=>option.id==="done")?.id??pending.options.find(option=>option.id==="play")?.id??pending.options[0]?.id;
  if(!id)throw new Error("Empty monitored peer continuation "+pending.resume.flow);pick(s,id);
 }
 throw new Error("Unfinished monitored peer continuation");
}
function begin(subject:CardDefinition,s:ServiceSetup){return subject.id==="owner:1148"?preparePsiMonitoredPeer(s):monitoredPlay(s,true);}
function futureTerms(s:ServiceSetup):MonitoredTerms{return {parties:[HUMAN,NARN],clauses:[{id:"future-own-support",kind:"support",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"},minimum:1,existingContributions:false,conflict:{kind:"next",initiatorSeat:NARN,types:["psi"]}}]};}
function contractState(s:ServiceSetup,id:string){return s.engine.state.monitoredDeals!.contracts.find(contract=>contract.id===id)!;}
function assertUnmatchedDue(s:ServiceSetup,id:string){const contract=contractState(s,id);expect(contract.progress[0].status).toBe("due");expect(contract.progress[0].selectedConflictId).toBeUndefined();expect(contract.fulfillments).toEqual([]);expect(contract.penalties).toEqual([]);}
function publicConflict(s:ServiceSetup,type:"intrigue"|"military"|"leadership"="intrigue",actor=HUMAN){
 const ref=type==="military"?"fixture.agenda-round.military":"fixture.agenda-round.conflict";
 const definition={...s.make(`monitored-peer-conflict-${s.engine.state.nextSerial}`,"conflict",{},[],ref),printedCost:0};
 const source=put(s,actor,definition);
 const conflict=s.engine["addConflict"]({origin:"card",cardInstanceId:source.id,behaviorId:ref,type,initiatorSeat:actor,war:false,multiSide:false,automaticOpposition:0,resolveFirst:false,rewardMargin:null,faceDown:false,status:"initiated"});
 conflict.targetFactionSeat=actor===HUMAN?NARN:HUMAN;return conflict;
}
function pauseAftermath(s:ServiceSetup){put(s,NARN,s.make(`monitored-peer-pause-${s.engine.state.nextSerial}`,"aftermath",{},[],"fixture.services.pause-aftermath"),"hand");}
function factionForPrinting(s:ServiceSetup,peer:CardDefinition){
 const race=peer.printedRace;
 if(["Human","Narn","Centauri","Minbari","Non-Aligned"].includes(race??""))s.seat.race=race!;
 if(race==="Drakh"){
  // Drakh retains its original race; the native first Ambassador creates its designation.
  const ambassador=put(s,HUMAN,s.catalog.get("owner:286")!,"hand"),paid=s.seat.appliedInfluence;
  action(s,`drakh:${ambassador.id}`);drive(s,[s.hostId]);
  expect(s.seat.appliedInfluence-paid).toBe(7);expect(s.seat.drakh).toBe(true);expect(s.seat.race).toBe("Human");
  put(s,HUMAN,s.catalog.get("owner:967")!,"innerCircle");
 }
 if(["owner:1440","owner:1007"].includes(peer.id)){
  s.host.marks.conspiracy=1;
  const conversion=put(s,HUMAN,s.catalog.get("owner:1156")!,"hand"),paid=s.seat.appliedInfluence;
  action(s,`play:${conversion.id}`);drive(s);
  expect(s.seat.appliedInfluence-paid).toBe(12);expect(s.seat.psiCorps).toBe(true);expect(s.seat.designations).toContain("psi-corps");
 }
 for(const [mark,amount]of Object.entries(peer.printedMarks))if(amount)s.host.marks[mark as "destiny"]=Math.max(s.host.marks[mark as "destiny"]??0,amount);
}
function sponsorPeer(s:ServiceSetup,peer:CardDefinition){
 factionForPrinting(s,peer);const card=put(s,HUMAN,peer,"hand");let target:string|undefined,price=peer.printedCost??0;
 if(peer.id==="owner:1001"){s.other.unrest=4;target=NARN;}
 if(peer.id==="owner:1030")s.host.marks.vorlon=2;
 if(peer.id==="owner:1391")s.host.marks.conspiracy=1;
 if(peer.id==="owner:1232")target=put(s,HUMAN,s.make("monitored-laser-fleet","fleet",{military:6})).id;
 if(peer.id==="owner:1536"){const host=put(s,HUMAN,s.catalog.get("owner:1374")!);target=host.id;price=10;}
 if(peer.id==="owner:315")target=put(s,HUMAN,[...s.catalog.values()].find(d=>d.id.startsWith("owner:")&&d.name==="Susan Ivanova")!).id;
 const readyBefore=Object.fromEntries(Object.values(s.engine.state.instances).filter(c=>c.zone==="innerCircle"&&c.controllerSeat===HUMAN).map(c=>[c.id,c.rotated]));
 const paid=s.seat.appliedInfluence,unrest=s.seat.unrest;
 action(s,`sponsor:${card.id}`);drive(s,[...(target?[target]:[]),s.hostId]);
 expect(owned(s,card.id).definitionId).toBe(peer.id);expect(owned(s,card.id).zone).toBe(peer.primaryType==="agenda"?"agenda":"support");expect(s.seat.appliedInfluence-paid).toBe(price);
 if(peer.id==="owner:428")for(const [id,rotated]of Object.entries(readyBefore))expect(owned(s,id).rotated).toBe(rotated);
 if(peer.id==="owner:1224")expect(s.seat.unrest-unrest).toBe(1);
 if(peer.id==="owner:1030")expect(owned(s,card.id).uncontrolledGlobal).toBe(true);
 if(peer.primaryType==="enhancement"&&!["owner:1001","owner:1024"].includes(peer.id))expect(owned(s,card.id).attachedTo).toBe(target);
 return {cardId:card.id,price,target};
}
function expireEntry(subject:CardDefinition,peer:CardDefinition){
 const s=scenario(subject),entry=sponsorPeer(s,peer);begin(subject,s);
 const target=owned(s,entry.cardId),generation=target.entryGeneration,contract=monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[{id:"until-actual-entry-leaves",kind:"no-war",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"entry-leaves",entry:{id:target.id,generation}}}]});
 expect(contractState(s,contract.id).progress[0].status).toBe("due");const rating=s.seat.influenceRating;
 if(peer.primaryType==="enhancement"){
  const ties=peer.id==="owner:1536",removal=put(s,HUMAN,s.catalog.get(ties?"owner:703":"owner:436")!,"hand"),paid=s.seat.appliedInfluence;action(s,`play:${removal.id}`);drive(s,ties?[HUMAN,target.id]:[target.id]);expect(s.seat.appliedInfluence-paid).toBe(ties?3:Math.max(4,entry.price*2));expect(owned(s,target.id).zone).toBe("discard");
 }else if(peer.primaryType==="agenda"){
  const replacement=put(s,HUMAN,s.catalog.get(peer.id==="owner:1508"?"owner:558":peer.id==="owner:1313"?"owner:378":"owner:1313")!,"hand");
  if(peer.id==="owner:1313")s.host.marks.vorlon=Math.max(1,s.host.marks.vorlon??0);
  const paid=s.seat.appliedInfluence;action(s,`sponsor:${replacement.id}`);drive(s);expect(s.seat.appliedInfluence-paid).toBe(0);expect(owned(s,replacement.id).zone).toBe("agenda");expect(["removed","hand"]).toContain(owned(s,target.id).zone);
 }else if(peer.id==="owner:1030"){
  const event=put(s,HUMAN,s.catalog.get("owner:1687")!,"hand"),paid=s.seat.appliedInfluence;action(s,`play:${event.id}`);drive(s);expect(s.seat.appliedInfluence-paid).toBe(10);expect(owned(s,target.id).zone).toBe("removed");
 }else{
  const replacement=put(s,HUMAN,s.catalog.get("owner:389")!,"deck");
  s.engine.state.deckOrder[HUMAN]=[replacement.id,...s.engine.state.deckOrder[HUMAN].filter(id=>id!==replacement.id)];
  const event=put(s,HUMAN,s.catalog.get("owner:989")!,"hand"),paid=s.seat.appliedInfluence;action(s,`play:${event.id}`);drive(s,[target.id,"character"]);
  expect(s.seat.appliedInfluence-paid).toBe(1);expect(owned(s,target.id).zone).toBe("discard");expect(owned(s,replacement.id).zone).toBe("support");
 }
 const ended=contractState(s,contract.id);expect(ended.progress[0]).toMatchObject({status:"ended",reason:"public-entry-expiry"});expect(ended.status).toBe("ended");expect(ended.penalties).toEqual([]);expect(s.seat.influenceRating).toBe(rating);
}
function eventPeer(subject:CardDefinition,peer:CardDefinition){
 const s=scenario(subject),sample=put(s,HUMAN,peer,"hand");
 let target=s.hostId,conflict:ReturnType<typeof publicConflict>|undefined,member:ReturnType<typeof put>|undefined,cross:ReturnType<typeof prepareTripleCrossPeer>|undefined;
 if(peer.id==="owner:1563"){cross=prepareTripleCrossPeer(s,HUMAN);target=cross.opponentId;conflict=s.engine.state.conflicts.find(c=>c.id===cross!.conflictId)!;}
 if(peer.id==="owner:1104"){
  conflict=publicConflict(s,"intrigue");member=put(s,HUMAN,s.make("monitored-peer-old-commit","character",{intrigue:5}));action(s,`support:${member.id}:${conflict.id}`);drive(s);target=conflict.id;
 }
 let nightwatch:ReturnType<typeof put>|undefined,found:ReturnType<typeof put>[]=[];
 if(peer.id==="owner:1"){
  nightwatch=put(s,HUMAN,s.make("monitored-nightwatch-payer","character",{intrigue:4},["Nightwatch"]));target=nightwatch.id;
  found=[put(s,HUMAN,s.make("monitored-nightwatch-character","character",{},["Nightwatch"]),"deck"),put(s,HUMAN,s.make("monitored-nightwatch-group","group",{},["Nightwatch"]),"deck")];
 }
 if(peer.id==="owner:1282")found=[put(s,HUMAN,s.catalog.get("owner:1313")!,"deck"),put(s,HUMAN,s.catalog.get("owner:1197")!,"deck"),put(s,HUMAN,s.catalog.get("owner:329")!,"deck")];
 if(found.length)s.engine.state.deckOrder[HUMAN]=[...found.map(c=>c.id),...s.engine.state.deckOrder[HUMAN].filter(id=>!found.some(c=>c.id===id))];
 begin(subject,s);
 const terms=conflict?{parties:[HUMAN,NARN],clauses:[{id:"own-new-support",kind:"support",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"},minimum:peer.id==="owner:1563"?3:1,existingContributions:false,conflict:{kind:"exact",conflictId:conflict.id}}]} as MonitoredTerms:futureTerms(s);
 const contract=monitoredAccept(s,terms),paid=s.seat.appliedInfluence,vorlon=s.engine.state.vorlonInfluence,mark=s.engine["markTotal"](s.host,"vorlon"),strife=member?s.engine["markTotal"](owned(s,member.id),"strife"):0,conspiracy=s.engine["markTotal"](s.host,"conspiracy");
 action(s,`play:${sample.id}`);drive(s,[target,"3","decline"]);
 expect(s.engine.state.eventPlays.some(play=>play.sourceInstanceId===sample.id&&play.definitionId===peer.id&&!play.reversed)).toBe(true);expect(owned(s,sample.id).zone).toBe("discard");
 expect(s.seat.appliedInfluence-paid).toBe(({"owner:1":3,"owner:1104":1,"owner:1282":3,"owner:1563":0,"owner:274":1} as Record<string,number>)[peer.id]);
 if(peer.id==="owner:1"){expect(owned(s,nightwatch!.id).rotated).toBe(true);for(const card of found)expect(owned(s,card.id).zone).toBe("hand");}
 if(peer.id==="owner:1282"){expect(owned(s,found[0].id).zone).toBe("hand");expect(owned(s,found[1].id).zone).toBe("deck");expect(owned(s,found[2].id).zone).toBe("deck");}
 if(peer.id==="owner:274"){expect(s.engine.state.vorlonInfluence).toBe(vorlon+1);expect(s.engine["markTotal"](s.host,"vorlon")).toBe(mark+1);}
 if(peer.id==="owner:1104"){expect(s.engine["markTotal"](owned(s,member!.id),"strife")).toBe(strife+1);expect(owned(s,member!.id).rotated).toBe(true);}
 if(peer.id==="owner:1563"){expect(s.engine["markTotal"](s.host,"conspiracy")).toBe(conspiracy-1);expect(s.engine.state.conflicts.find(c=>c.id===conflict!.id)!.commitments.find(c=>c.instanceId===cross!.opponentId)!.role).toBe("support");expect(owned(s,cross!.opponentId).rotated).toBe(true);}
 if(conflict){expect(contractState(s,contract.id).progress[0].status).toBe("due");pauseAftermath(s);const rating=s.seat.influenceRating;serviceResolve(s,s.engine.state.conflicts.find(c=>c.id===conflict!.id)!);drive(s);expect(contractState(s,contract.id).progress[0].status).toBe("impossible");expect(s.seat.influenceRating).toBe(rating-2+(peer.id==="owner:1104"?2:0));expect(contractState(s,contract.id).penalties).toHaveLength(1);}
 else assertUnmatchedDue(s,contract.id);
}
function aftermathPeer(subject:CardDefinition,peer:CardDefinition){
 const s=scenario(subject),sample=put(s,HUMAN,peer,"hand"),conflict=publicConflict(s,peer.id==="owner:247"?"leadership":"military");
 const member=put(s,HUMAN,s.make("monitored-af-leader","character",{psi:13,leadership:3,intrigue:8,diplomacy:8}));
 const fleet=put(s,HUMAN,s.make("monitored-af-fleet","fleet",{military:4}));
 const donor=put(s,HUMAN,s.make("monitored-af-donor","fleet",{military:30}));
 begin(subject,s);const contract=monitoredAccept(s,futureTerms(s));
 if(peer.id==="owner:247"){
  action(s,`support:${member.id}:${conflict.id}`);drive(s);
  const change=put(s,NARN,s.catalog.get("owner:1409")!,"hand");action(s,`play:${change.id}`,NARN);drive(s,[conflict.id]);
  expect(s.engine.state.conflicts.find(c=>c.id===conflict.id)!.type).toBe("military");
 }else {action(s,`lead:${member.id}:${donor.id}`);drive(s);}
 action(s,`support:${donor.id}:${conflict.id}`);drive(s);
 action(s,`support:${fleet.id}:${conflict.id}`);drive(s);
 if(peer.id==="owner:1003"||peer.id==="owner:1004"){
  const attacker=put(s,NARN,s.make("monitored-af-hostile-fleet","fleet",{military:2}));
  action(s,`attack:${attacker.id}:${fleet.id}:${conflict.id}`,NARN);drive(s);
  expect(owned(s,fleet.id).normalDamage).toBe(2);expect(s.engine.state.attackHistory?.at(-1)?.attackerSeat).toBe(NARN);
 }
 if(peer.id==="owner:1229"){
  const victim=put(s,NARN,s.make("monitored-af-five-victim","fleet",{military:5}));
  const attacker=put(s,HUMAN,s.make("monitored-af-forty-attacker","fleet",{military:40}));
  action(s,`oppose:${victim.id}:${conflict.id}`,NARN);drive(s);
  action(s,`attack:${attacker.id}:${victim.id}:${conflict.id}`);drive(s);
  expect(s.engine.state.attackHistory?.at(-1)?.neutralized).toBe(true);
 }
 pauseAftermath(s);serviceResolve(s,s.engine.state.conflicts.find(c=>c.id===conflict.id)!);drive(s);
 const settled=s.engine.state.conflicts.find(c=>c.id===conflict.id)!;
 expect(settled.status).toBe("resolved");expect(settled.won).toBe(true);
 if(peer.id==="owner:1229")expect(settled.support-settled.opposition).toBeGreaterThanOrEqual(5);
 for(let n=0;n<12&&!s.engine.state.pending?.options.some(o=>o.id===`aftermath:${sample.id}`);n++)pick(s,"decline");
 expect(s.engine.state.pending?.options.some(o=>o.id===`aftermath:${sample.id}`)).toBe(true);
 const target=peer.id==="owner:1003"?fleet.id:["owner:1004","owner:1229"].includes(peer.id)?s.hostId:member.id;
 const host=owned(s,target),before={leadership:currentAbility(s.engine.state,host,s.catalog.get(host.definitionId)!,"leadership",s.catalog),diplomacy:currentAbility(s.engine.state,host,s.catalog.get(host.definitionId)!,"diplomacy",s.catalog),destiny:s.engine["markTotal"](host,"destiny"),vorlon:s.engine["markTotal"](host,"vorlon"),strife:s.engine["markTotal"](host,"strife"),rotated:host.rotated},paid=s.seat.appliedInfluence;
 pick(s,`aftermath:${sample.id}`);drive(s,[target,`seat:${NARN}`,NARN]);
 expect(s.seat.appliedInfluence-paid).toBe(0);expect(s.engine.state.aftermathPlays.some(play=>play.definitionId===peer.id&&play.conflictId===conflict.id)).toBe(true);
 expect(owned(s,sample.id).zone).toBe(["owner:1003","owner:247"].includes(peer.id)?"discard":"support");
 if(peer.id==="owner:1003")expect(owned(s,fleet.id).zone).toBe("discard");
 if(peer.id==="owner:247")expect(currentAbility(s.engine.state,owned(s,target),s.catalog.get(host.definitionId)!,"leadership",s.catalog)).toBe(before.leadership+1);
 if(peer.id==="owner:1229"){
  expect(currentAbility(s.engine.state,owned(s,target),s.catalog.get(host.definitionId)!,"leadership",s.catalog)).toBe(before.leadership+2);
  expect(currentAbility(s.engine.state,owned(s,target),s.catalog.get(host.definitionId)!,"diplomacy",s.catalog)).toBe(before.diplomacy+1);
  expect(s.engine["markTotal"](owned(s,target),"destiny")).toBe(before.destiny+1);
 }
 if(peer.id==="owner:1551"){expect(s.engine["markTotal"](owned(s,target),"vorlon")).toBe(before.vorlon+1);expect(s.engine["markTotal"](owned(s,target),"strife")).toBe(before.strife+1);}
 if(peer.id!=="owner:1003")expect(owned(s,target).rotated).toBe(before.rotated);
 assertUnmatchedDue(s,contract.id);
}
function contingencyPeer(subject:CardDefinition,peer:CardDefinition){
 const s=scenario(subject),sample=put(s,HUMAN,peer,"hand");
 let host=s.hostId,conflict:ReturnType<typeof publicConflict>|undefined,member:ReturnType<typeof put>|undefined;
 if(peer.id==="owner:1595")host=put(s,HUMAN,s.catalog.get("owner:570")!,"innerCircle").id;
 if(peer.id==="owner:399")host=put(s,HUMAN,s.make("monitored-cross-attacker","character",{intrigue:10})).id;
 if(peer.id==="owner:618")host=put(s,HUMAN,s.make("monitored-lessons-defender","character",{intrigue:4})).id;
 if(peer.id==="owner:1005")host=put(s,HUMAN,s.make("monitored-return-location","location",{military:20})).id;
 if(peer.id==="owner:1343"){
  const definition={...s.make("monitored-shady-conflict","conflict",{},[],"fixture.agenda-round.loss-conflict"),printedCost:0};
  const source=put(s,HUMAN,definition);conflict=s.engine["addConflict"]({origin:"card",cardInstanceId:source.id,behaviorId:"fixture.agenda-round.loss-conflict",type:"intrigue",initiatorSeat:HUMAN,war:false,multiSide:false,automaticOpposition:0,resolveFirst:false,rewardMargin:null,faceDown:false,status:"initiated"});conflict.targetFactionSeat=NARN;host=source.id;
  member=put(s,HUMAN,s.make("monitored-shady-participant","character",{intrigue:30}));
 }
 begin(subject,s);const contract=monitoredAccept(s,futureTerms(s));const paid=s.seat.appliedInfluence;
 action(s,`place:${sample.id}`);drive(s,[host]);expect(owned(s,sample.id).faceDown).toBe(true);expect(owned(s,sample.id).attachedTo).toBe(host);expect(s.seat.appliedInfluence-paid).toBe(0);
 if(peer.id==="owner:1005"){
  conflict=publicConflict(s,"military",NARN);conflict.targetFactionSeat=null;conflict.targetLocationId=host;conflict.targetLocationGeneration=owned(s,host).entryGeneration;
  const fleet=put(s,NARN,s.make("monitored-return-fleet","fleet",{military:5}));action(s,`support:${fleet.id}:${conflict.id}`,NARN);drive(s,[`reveal:${sample.id}`]);expect(owned(s,fleet.id).zone).toBe("discard");expect(owned(s,host).normalDamage).toBe(0);
 }else if(peer.id==="owner:1343"){
  action(s,`support:${member!.id}:${conflict!.id}`);drive(s);pauseAftermath(s);serviceResolve(s,s.engine.state.conflicts.find(c=>c.id===conflict!.id)!);drive(s,[`reveal:${sample.id}`,member!.id]);expect(owned(s,member!.id).zone).toBe("innerCircle");
 }else if(peer.id==="owner:618"){
  conflict=publicConflict(s,"intrigue",NARN);action(s,`oppose:${host}:${conflict.id}`);drive(s);
  const attacker=put(s,NARN,s.make("monitored-lessons-attacker","character",{intrigue:20}));action(s,`attack:${attacker.id}:${host}:${conflict.id}`,NARN);drive(s,[`reveal:${sample.id}`]);expect(owned(s,host).neutralized).toBe(true);expect(s.engine["markTotal"](owned(s,host),"strife")).toBe(1);
 }else if(peer.id==="owner:1595"){
  s.seat.unrest=1;s.other.unrest=2;const hand=s.engine["hand"](HUMAN).length,event=put(s,NARN,s.catalog.get("owner:704")!,"hand");action(s,`play:${event.id}`,NARN);drive(s,[HUMAN,"reveal",`reveal:${sample.id}`]);expect(s.seat.unrest).toBe(1);expect(s.other.unrest).toBe(3);expect(s.engine["hand"](HUMAN).length-hand).toBe(2);
 }else{
  expect(peer.id).toBe("owner:399");conflict=publicConflict(s,"intrigue",NARN);
  const victim=put(s,NARN,s.make("monitored-cross-victim","character",{intrigue:6})),supporter=put(s,HUMAN,s.make("monitored-cross-supporter","character",{intrigue:4}));
  action(s,`support:${supporter.id}:${conflict.id}`);drive(s);action(s,`support:${victim.id}:${conflict.id}`,NARN);drive(s);
  action(s,`attack:${host}:${victim.id}:${conflict.id}`);drive(s,[`reveal:${sample.id}`,"strife"]);expect(owned(s,host).normalDamage).toBe(3);expect(s.engine["markTotal"](owned(s,host),"strife")).toBe(1);
 }
 expect(owned(s,sample.id).zone).toBe("discard");expect(s.seat.appliedInfluence-paid).toBe(0);assertUnmatchedDue(s,contract.id);
}
/** Actual printings are never replaced with a synthetic peer or silently accepted on rejection. */
export function probeMonitoredDealPeer(subject:CardDefinition,peer:CardDefinition):void {
 if(["conflict","character","fleet"].includes(peer.primaryType)){probeMonitoredConflictPeer(subject,peer);return;}
 if(["agenda","enhancement","location","group"].includes(peer.primaryType)){expireEntry(subject,peer);return;}
 if(peer.primaryType==="event"){eventPeer(subject,peer);return;}
 if(peer.primaryType==="aftermath"){aftermathPeer(subject,peer);return;}
 if(peer.primaryType==="contingency"){contingencyPeer(subject,peer);return;}
 throw new Error(`Native monitored peer recipe not yet installed: ${subject.id} / ${peer.id}`);
}
