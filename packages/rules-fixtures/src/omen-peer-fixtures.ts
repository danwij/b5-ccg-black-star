import {configureCurrentConflictPeer} from "./final-conflict-peer-context";
// Native paired scenarios retain the sampled printing in its declared interaction role.
import {expect} from "vitest";
import {prepareTripleCrossPeer} from "./triple-cross-peer-setup";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {omenSetup,runOmen,omenDrive,omenPlace,omenAssistant,omenEvent,omenResolved,HUMAN,NARN,put,owned,action,pick,chooseAction} from "./omen-five-fixtures";
import {serviceChoice,serviceConflict,serviceResolve} from "./finite-services-five-fixtures";
import {powerOf,currentAbility} from "../../engine-kernel/src/stats";
function peerPrintHost(d:CardDefinition){return d.primaryType==="character"&&d.printedCost!==null&&d.printedCost>=4&&/Human Ambassador['’]s Assistant/i.test(d.printedText+" "+d.boldTraits.join(" "))&&!/cannot (?:be (?:the )?target of|host|have).{0,20}contingenc/i.test(d.printedText);}
function spareAssistant(s:ReturnType<typeof omenSetup>){const d={...s.make("omen-spare-assistant","character",{intrigue:3},["Human Ambassador's Assistant."]),printedCost:4};return put(s,HUMAN,d);}
function prepareOmenEventPeer(s:ReturnType<typeof omenSetup>,peer:CardDefinition,conflictId:string,rotatingId:string):string[] {
 if(peer.id==="owner:1563"){const actual=prepareTripleCrossPeer(s,NARN);return [actual.opponentId,"decline"];}
 if(peer.id==="owner:1295") {
  // Secret Strike requires no conflict initiated by its actor this turn.
  s.engine.state.conflicts.find(c=>c.id===conflictId)!.initiatorSeat=HUMAN;
  const declaration=put(s,NARN,s.catalog.get("fixture.conflict.diplomacy")!,"hand");
  return [rotatingId,`declare:${declaration.id}`,HUMAN,s.hostId];
 }
 if(peer.id==="owner:1564") {
  // Supply a real, recorded three-influence gain to its actual target.
  const income=omenEvent(s,HUMAN,"fixture.omen.gain","omen-trivial-gains-target-income");
  const before=s.seat.influenceRating;
  action(s,`play:${income.id}`);omenDrive(s);
  expect(s.seat.influenceRating-before).toBe(3);
  expect(s.engine["turnInfluenceGains"](HUMAN)).toBe(3);
  return [s.hostId,`seat:${HUMAN}`,HUMAN];
 }
 return [];
}
function outfoxedSourcePeer(peer:CardDefinition){
 const s=omenSetup("owner:1053"),host=omenAssistant(s);omenPlace(s,host.id);const sample=put(s,NARN,peer,"hand"),rating=s.other.influenceRating;
 const cancel={"omen-outfoxed":"reveal","omen-outfoxed-mark":"strife"};
 if(peer.primaryType==="event"){
  const nightwatch=put(s,NARN,s.make("outfoxed-source-nightwatch","character",{intrigue:4},["Nightwatch."])),c=serviceConflict(s,"intrigue");
  if(peer.id==="owner:1"){put(s,NARN,s.make("outfoxed-source-search-character","character",{intrigue:2},["Nightwatch."]),"deck");put(s,NARN,s.make("outfoxed-source-search-fleet","fleet",{military:3},["Nightwatch."]),"deck");}
  if(peer.id==="owner:1282"){const agenda=put(s,NARN,s.catalog.get("owner:642")!,"deck");s.engine.state.deckOrder[NARN]=[agenda.id,...s.engine.state.deckOrder[NARN].filter(id=>id!==agenda.id)];}
  if(peer.id==="owner:1556"){
   const paid=s.other.appliedInfluence;
   expect(chooseAction(s.engine,NARN,`play:${sample.id}`).ok).toBe(false);
   expect(s.other.appliedInfluence).toBe(paid);
   s.engine.state.relations.push({id:"outfoxed-trade",kind:"free-trade",parties:[HUMAN,NARN]});
   action(s,`play:${sample.id}`,NARN);omenDrive(s,false,cancel);
   expect(s.other.appliedInfluence-paid).toBe(7);
   expect(s.other.influenceRating).toBe(rating);
   expect(s.subject.zone).toBe("discard");
   expect(s.engine["markTotal"](owned(s,host.id),"strife")).toBe(1);
   expect(s.engine.state.eventPlays.some(p=>p.sourceInstanceId===sample.id&&!p.reversed)).toBe(true);
   return s;
  }
  const nativePreferred=prepareOmenEventPeer(s,peer,c.id,nightwatch.id),paid=s.other.appliedInfluence;
  action(s,`play:${sample.id}`,NARN);omenDrive(s,false,{},[...nativePreferred,nightwatch.id,c.id,"1",s.other.ambassadorInstanceId!]);
  expect(s.engine.state.eventPlays.some(p=>p.sourceInstanceId===sample.id&&p.definitionId===peer.id&&!p.reversed)).toBe(true);expect(s.other.influenceRating).toBe(rating);
  if(peer.id==="owner:1295") {expect(owned(s,nightwatch.id).rotated).toBe(true);expect(s.other.appliedInfluence-paid).toBe(5);expect(s.engine.state.conflicts.some(c=>c.initiatorSeat===NARN&&c.status==="initiated")).toBe(true);}
  if(peer.id==="owner:1564") {expect(s.other.appliedInfluence-paid).toBe(9);expect(s.engine["turnInfluenceGains"](HUMAN)).toBe(3);expect(s.seat.influenceRating).toBe(90);}
 }else if(peer.primaryType==="agenda"){
  if(peer.id==="owner:1007"){s.other.race="Human";s.other.psiCorps=true;}if(peer.id==="owner:1322")s.other.race="Minbari";
  if(peer.id==="owner:1508"){s.other.drakh=true;s.other.race="Drakh";}
  owned(s,s.other.ambassadorInstanceId!).marks.destiny=4;action(s,`sponsor:${sample.id}`,NARN);omenDrive(s,false,{},[s.other.ambassadorInstanceId!]);expect(owned(s,sample.id).zone).toBe("agenda");
  if(peer.id==="owner:1007"){
   owned(s,sample.id).effectCounters={"psi-win":3};action(s,`activate:${sample.id}`,NARN);omenDrive(s,false,cancel);expect(owned(s,sample.id).effectCounters?.["psi-win"]).toBe(0);expect(s.other.influenceRating).toBe(rating+1);expect(s.subject.faceDown).toBe(true);
  }
  if(peer.id==="owner:1322"){
   const card=put(s,NARN,[...s.catalog.values()].find(d=>(d.printedMarks.vorlon??0)>0)!,"deck");s.engine.state.deckOrder[NARN]=[card.id,...s.engine.state.deckOrder[NARN].filter(id=>id!==card.id)];action(s,`activate:${sample.id}`,NARN);omenDrive(s);expect(owned(s,card.id).zone).toBe("hand");
  }else if(peer.id==="owner:1534"){
   const c=serviceConflict(s,"intrigue"),member=put(s,NARN,s.make("outfoxed-thought-police-opposition","character",{intrigue:30}));c.initiatorSeat=HUMAN;c.targetFactionSeat=NARN;action(s,`oppose:${member.id}:${c.id}`,NARN);omenDrive(s);const power=s.other.powerBonus;serviceResolve(s,c);omenDrive(s);expect(s.other.powerBonus).toBe(power+1);
  }else if(peer.id==="owner:42"){
   const c=serviceConflict(s,"military"),fleet=put(s,NARN,s.make("outfoxed-first-ones-fleet","fleet",{military:30}));c.cardInstanceId=null;c.generatedSource=s.engine["conflictSource"](owned(s,sample.id));c.origin="agenda";c.behaviorId="conflict.against-the-first-ones";c.elderTarget="shadow";c.targetFactionSeat=null;c.initiatorSeat=NARN;action(s,`support:${fleet.id}:${c.id}`,NARN);omenDrive(s);serviceResolve(s,c);omenDrive(s);expect(s.other.influenceRating).toBe(rating+1);
  }else if(peer.id==="owner:1313"){
   const event=omenEvent(s,HUMAN,"fixture.agenda-round.doom-unrest","outfoxed-seeds-trigger"),doom=s.engine["markTotal"](owned(s,s.hostId),"doom"),unrest=s.seat.unrest;
   action(s,`play:${event.id}`);omenDrive(s,false,cancel);
   expect(s.engine["markTotal"](owned(s,s.hostId),"doom")).toBe(doom+1);
   expect(s.seat.unrest).toBe(unrest+1);
   expect(s.other.influenceRating).toBe(rating);
   expect(s.subject.zone).toBe("discard");
   expect(s.engine["markTotal"](owned(s,host.id),"strife")).toBe(1);
   expect(owned(s,sample.id).zone).toBe("agenda");return s;
  }else if(peer.id==="owner:1508"){
   // Sponsoring this actual Drakh agenda causes no income occurrence.
   expect(s.other.influenceRating).toBe(rating);
   expect(owned(s,sample.id).zone).toBe("agenda");
  }else if(peer.id==="owner:378") {
   const ambassador=owned(s,s.other.ambassadorInstanceId!),marks=s.engine["markTotal"](ambassador,"vorlon"),paid=s.other.appliedInfluence;
   action(s,`activate:${sample.id}`,NARN);omenDrive(s,false,{},["mark",ambassador.id]);
   expect(s.engine["markTotal"](owned(s,ambassador.id),"vorlon")).toBe(marks+1);
   expect(s.other.appliedInfluence-paid).toBe(7);expect(s.other.influenceRating).toBe(rating);
  }else if(peer.id==="owner:63") {
   const babylon=s.engine.state.babylon5Influence;
   action(s,`babylon-transfer:${sample.id}`,NARN);omenDrive(s);
   expect(s.engine.state.babylon5Influence).toBe(babylon+1);expect(s.other.influenceRating).toBe(rating-1);
  }else if(peer.id!=="owner:1007"){expect(peer.id).toBe("owner:642");const active=powerOf(s.other,s.engine.state,s.catalog);owned(s,sample.id).suppressed=true;expect(powerOf(s.other,s.engine.state,s.catalog)).toBe(active-2);owned(s,sample.id).suppressed=false;}
 }else{
  expect(peer.primaryType).toBe("contingency");let target=s.other.ambassadorInstanceId!,c:ReturnType<typeof serviceConflict>|undefined,member:ReturnType<typeof put>|undefined;
  if(peer.id==="owner:1595")s.other.unrest=1;
  if(peer.id==="owner:399")target=put(s,NARN,s.make("outfoxed-cross-host","character",{intrigue:10})).id;
  if(peer.id==="owner:1005")target=put(s,NARN,s.make("outfoxed-no-return-location","location",{military:20})).id;
  if(peer.id==="owner:370")target=put(s,NARN,s.make("outfoxed-dire-mage","character",{intrigue:30},["Techno-mage"])).id;
  if(peer.id==="owner:618")target=put(s,NARN,s.make("outfoxed-hard-lessons","character",{intrigue:4})).id;
  if(peer.id==="owner:1343"){
   c=serviceConflict(s,"intrigue");const source=put(s,NARN,{...s.make("outfoxed-shady-conflict","conflict",{},[],"fixture.agenda-round.loss-conflict"),printedText:"Won: target faction loses 1 influence.",printedCost:null});c.cardInstanceId=source.id;c.behaviorId="fixture.agenda-round.loss-conflict";c.initiatorSeat=NARN;c.targetFactionSeat=HUMAN;target=source.id;member=put(s,NARN,s.make("outfoxed-shady-member","character",{intrigue:30}));
  }
  action(s,`place:${sample.id}`,NARN);omenDrive(s,false,{},[target]);expect(owned(s,sample.id).attachedTo).toBe(target);expect(owned(s,sample.id).faceDown).toBe(true);
  if(peer.id==="owner:1595"){
   const event=put(s,HUMAN,s.catalog.get("owner:704")!,"hand"),unrest=s.seat.unrest;
   action(s,`play:${event.id}`);omenDrive(s,false,{"unity":"reveal"},[target,`seat:${NARN}`,NARN,"reveal"]);
   expect(s.other.unrest).toBe(1);expect(s.seat.unrest).toBe(unrest+1);
  }else if(peer.id==="owner:399"){
   c=serviceConflict(s,"intrigue");c.type="intrigue";c.initiatorSeat=HUMAN;c.targetFactionSeat=NARN;
   const victim=put(s,HUMAN,s.make("outfoxed-cross-victim","character",{intrigue:6}));
   const supporter=put(s,NARN,s.make("outfoxed-cross-supporter","character",{intrigue:4}));
   action(s,`support:${supporter.id}:${c.id}`,NARN);omenDrive(s);
   action(s,`support:${victim.id}:${c.id}`);omenDrive(s);
   action(s,`attack:${target}:${victim.id}:${c.id}`,NARN);omenDrive(s,false,{},[`reveal:${sample.id}`,"strife"]);
   expect(owned(s,target).normalDamage).toBe(3);
   expect(s.engine["markTotal"](owned(s,target),"strife")).toBe(1);
  }else if(peer.id==="owner:1005"){
   c=serviceConflict(s,"military");c.initiatorSeat=HUMAN;c.targetFactionSeat=NARN;c.targetLocationId=target;c.targetLocationGeneration=owned(s,target).entryGeneration;const fleet=put(s,HUMAN,s.make("outfoxed-no-return-fleet","fleet",{military:5}));action(s,`support:${fleet.id}:${c.id}`);omenDrive(s,false,{},[`reveal:${sample.id}`]);expect(owned(s,fleet.id).zone).toBe("discard");
  }else if(peer.id==="owner:1343"){
   action(s,`support:${member!.id}:${c!.id}`,NARN);omenDrive(s);serviceResolve(s,c!);omenDrive(s,false,{},[`reveal:${sample.id}`,member!.id]);expect(owned(s,member!.id).zone).toBe("innerCircle");
  }else if(peer.id==="owner:370"){
   c=serviceConflict(s,"intrigue");c.initiatorSeat=HUMAN;c.targetFactionSeat=NARN;action(s,`oppose:${target}:${c.id}`,NARN);omenDrive(s);const ownRating=s.seat.influenceRating;serviceResolve(s,c);omenDrive(s,false,cancel,[`reveal:${sample.id}`]);expect(s.other.influenceRating).toBe(rating);expect(s.seat.influenceRating).toBe(ownRating-1);expect(s.subject.zone).toBe("discard");expect(owned(s,sample.id).zone).toBe("discard");return s;
  }else if(peer.id==="owner:618"){
   c=serviceConflict(s,"intrigue");c.initiatorSeat=HUMAN;c.targetFactionSeat=NARN;action(s,`oppose:${target}:${c.id}`,NARN);omenDrive(s);const attacker=put(s,HUMAN,s.make("outfoxed-hard-attacker","character",{intrigue:20}));action(s,`attack:${attacker.id}:${target}:${c.id}`);omenDrive(s,false,{},[`reveal:${sample.id}`]);expect(owned(s,target).neutralized).toBe(true);expect(s.engine["markTotal"](owned(s,target),"strife")).toBe(1);
  }else {
   expect(peer.id).toBe("owner:1591");c=omenResolved(s);const af=put(s,HUMAN,s.make("outfoxed-rumors-af","aftermath",{},[],"fixture.agenda-round.foreign-af"),"hand");s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine.state.aftermathMarks=[];s.engine["promptAftermath"]();pick(s,`aftermath:${af.id}`);omenDrive(s,false,{},[target,`${sample.id}|rumors`,sample.id,`reveal:${sample.id}`]);expect(owned(s,af.id).zone).toBe("discard");expect(owned(s,target).continuous.some(m=>m.sourceId===af.id)).toBe(false);
  }
  expect(owned(s,sample.id).zone,JSON.stringify({peer:peer.id,host:owned(s,target),sample:owned(s,sample.id),plays:s.engine.state.eventPlays,log:s.engine.state.changeLog,pending:s.engine.state.pending})).toBe("discard");expect(s.other.influenceRating).toBe(rating);
 }
 expect(s.subject.faceDown).toBe(true);expect(s.subject.zone).toBe("support");expect(s.engine["markTotal"](owned(s,host.id),"strife")).toBe(0);
 // The actual nonincome source has completed first. The same engine now supplies a
 // distinct printed-income occurrence as the positive cancellation witness.
 s.engine.state.phase="action";delete s.engine.state.resolvingConflictId;s.engine.state.pending=null;s.engine.state.passMarks=[];s.engine["promptAction"](false);const event=omenEvent(s,NARN,"fixture.omen.gain",`outfoxed-witness-${peer.id}`),before=s.other.influenceRating;action(s,`play:${event.id}`,NARN);omenDrive(s,false,cancel);expect(s.other.influenceRating).toBe(before);expect(s.engine["markTotal"](owned(s,host.id),"strife")).toBe(1);expect(s.subject.zone).toBe("discard");expect(owned(s,sample.id).definitionId).toBe(peer.id);return s;
}

export function probeOmenPeer(d:CardDefinition,peer?:CardDefinition){if(!peer)return runOmen(omenSetup(d.id));
 if(d.id==="owner:1053"&&["agenda","event","contingency"].includes(peer.primaryType))return outfoxedSourcePeer(peer);
 if(d.id==="owner:1053"){
  const s=omenSetup(d.id),host=omenAssistant(s),spare=spareAssistant(s),sample=put(s,HUMAN,peer,peer.primaryType==="agenda"?"agenda":"support"),legal=peerPrintHost(peer);action(s,`place:${s.subjectId}`);const p=s.engine.state.pending!;expect(p.options.some(o=>o.id===sample.id)).toBe(legal);if(!legal){expect(serviceChoice(s,sample.id).ok).toBe(false);pick(s,host.id);}else pick(s,sample.id);omenDrive(s);const target=legal?sample:host,before=s.engine["markTotal"](owned(s,target.id),"strife"),event=omenEvent(s),rating=s.other.influenceRating;action(s,`play:${event.id}`,NARN);omenDrive(s,false,{"omen-outfoxed":"reveal","omen-outfoxed-mark":"strife"});expect(s.other.influenceRating).toBe(rating);expect(s.engine["markTotal"](owned(s,target.id),"strife")).toBe(before+1);expect(s.subject.zone).toBe("discard");expect(owned(s,sample.id).definitionId).toBe(peer.id);expect(spare.id).toBeDefined();return s;
 }
 if(d.id==="owner:1733"&&peer.primaryType==="event"){
  const s=omenSetup(d.id);s.host.marks.destiny=2;omenPlace(s);const sample=put(s,NARN,peer,"hand"),nightwatch=put(s,NARN,s.make("omen-peer-nightwatch","character",{intrigue:5},["Nightwatch."]));const c=serviceConflict(s,"intrigue"),nw=put(s,NARN,s.make("omen-peer-search-nightwatch","character",{intrigue:2},["Nightwatch."]),"deck");const required=/requires?\s+\d+\s+(?:Shadow|Vorlon)\s+Marks?|purge (?:a|one|\d+) (?:Shadow|Vorlon) Mark/i.test(peer.printedText);expect(required,"Review native Zog event recipe for "+peer.name).toBe(false);
  if(peer.id==="owner:1556"){
    // Trade Windfall's printed condition needs a real Free Trade state.
    const paid=s.other.appliedInfluence;
    expect(chooseAction(s.engine,NARN,`play:${sample.id}`).ok).toBe(false);
    expect(s.other.appliedInfluence).toBe(paid);expect(owned(s,sample.id).zone).toBe("hand");
    s.engine.state.relations.push({id:"zog-peer-free-trade",kind:"free-trade",parties:[HUMAN,NARN]});
  }
  const nativePreferred=prepareOmenEventPeer(s,peer,c.id,nightwatch.id);
  const peerRating=s.other.influenceRating,peerPaid=s.other.appliedInfluence;
  action(s,`play:${sample.id}`,NARN);
  for(let n=0;n<60;n++){const p=s.engine.state.pending;if(!p||["action","discard","aftermath"].includes(p.kind))break;if(p.resume.flow==="card-play-negation"){expect(p.options.some(o=>o.id===`${s.subjectId}|zog`)).toBe(false);pick(s,"decline");}else omenDrive(s,false,{},[...nativePreferred,c.id,s.hostId,nightwatch.id,"0"]);}
  expect(s.subject.faceDown).toBe(true);expect(s.engine.state.eventPlays.some(p=>p.definitionId===peer.id&&!p.reversed)).toBe(true);expect(owned(s,nw.id).definitionId).toBe(nw.definitionId);
  if(peer.id==="owner:1556"){expect(s.other.influenceRating-peerRating).toBe(1);expect(s.other.appliedInfluence-peerPaid).toBe(7);}
  if(peer.id==="owner:1295"){expect(owned(s,nightwatch.id).rotated).toBe(true);expect(s.other.appliedInfluence-peerPaid).toBe(5);expect(s.engine.state.conflicts.some(c=>c.initiatorSeat===NARN&&c.status==="initiated")).toBe(true);}
  if(peer.id==="owner:1564"){expect(s.other.appliedInfluence-peerPaid).toBe(9);expect(s.seat.influenceRating).toBe(90);}
  const actual=omenEvent(s,NARN,"fixture.omen.elder","omen-peer-positive-elder");owned(s,s.other.ambassadorInstanceId!).marks.shadow=1;const rating=s.other.influenceRating;action(s,`play:${actual.id}`,NARN);for(let n=0;n<12&&!s.engine.state.pending?.options.some(o=>o.id===`${s.subjectId}|zog`);n++)pick(s,"decline");pick(s,`${s.subjectId}|zog`);omenDrive(s,false,{"omen-zog-return":"discard"});expect(s.other.influenceRating).toBe(rating);expect(s.subject.zone).toBe("discard");return s;
 }
 if(d.id==="owner:1733"&&peer.primaryType==="conflict"){
  const s=omenSetup(d.id);s.seat.influenceRating=8;s.other.influenceRating=8;s.host.marks.destiny=3;omenPlace(s);const c=serviceConflict(s,undefined,peer),targeted=/\bTarget\s/i.test(peer.printedText);c.targetFactionSeat=targeted?HUMAN:null;
  if(peer.id==="owner:110"){const target=put(s,HUMAN,s.make("paired-zog-pawns"));c.targetFactionSeat=null;c.targetCardId=target.id;c.targetCardGeneration=target.entryGeneration;owned(s,s.other.ambassadorInstanceId!).marks.doom=1;}
  const specialPeer=["owner:1537","owner:317"].includes(peer.id);
  const context=specialPeer?configureCurrentConflictPeer(s,c,peer,HUMAN):{targets:[]};
  // Time Jump targets a discard entry, not this faction. Death of Kosh's
  // actual Vorlon targets prevent Zog's explicit no-Vorlon prerequisite.
  const zogApplies=targeted&&!specialPeer;
  // Resist Control was legally initiated while its target had a Vorlon Mark; that
  // mark was purged before this resolution. Its target remains the same player.
  c.strengthAdjustments=[{id:"omen-paired-support",sourceInstanceId:c.cardInstanceId!,role:"support",sideSeat:NARN,amount:100}];s.engine.state.passMarks=[];s.engine.state.pending=null;s.engine["promptAction"](false);
  for(let n=0;n<8&&s.engine.state.phase==="action";n++){action(s,"pass",s.engine.state.pending!.chooserSeat);omenDrive(s,false,{"omen-zog-resolution":"reveal","omen-zog-return":"discard"});}
  const actual=s.engine.state.conflicts.find(x=>x.id===c.id)!,opposition=()=>(actual.strengthAdjustments??[]).filter(x=>x.id.startsWith("zog-")).reduce((n,x)=>n+x.amount,0);expect(opposition()).toBe(zogApplies?3:0);expect(actual.status).toBe("resolved");expect(owned(s,c.cardInstanceId!).definitionId).toBe(peer.id);
  if(!zogApplies){
   expect(s.subject.faceDown).toBe(true);
   s.engine.state.turn++;s.engine.state.phase="action";s.engine.state.passMarks=[];
   s.engine.state.pending=null;s.engine["promptAction"](false);
   // Preserve real printed Vorlon marks. Remove surviving legal Kosh targets
   // through the ordinary targeted-event pipeline before the positive witness.
   for(const target of context.targets){
    if(!["support","innerCircle"].includes(owned(s,target.id).zone))continue;
    const clear=omenEvent(s,HUMAN,"fixture.omen.discard","zog-clear-real-vorlon");
    action(s,`play:${clear.id}`,HUMAN);omenDrive(s,false,{},[target.id]);
    expect(owned(s,target.id).zone).toBe("discard");
   }
   const witness=serviceConflict(s);witness.targetFactionSeat=HUMAN;
   witness.strengthAdjustments=[{id:"omen-targeted-witness",sourceInstanceId:witness.cardInstanceId!,role:"support",sideSeat:NARN,amount:2}];
   s.engine.state.pending=null;s.engine["promptAction"](false);
   for(let n=0;n<8&&s.engine.state.phase==="action";n++){
    action(s,"pass",s.engine.state.pending!.chooserSeat);
    omenDrive(s,false,{"omen-zog-resolution":"reveal","omen-zog-return":"discard"});
   }
   expect((s.engine.state.conflicts.find(x=>x.id===witness.id)!.strengthAdjustments??[]).filter(x=>x.id.startsWith("zog-")).reduce((n,x)=>n+x.amount,0)).toBe(3);
  }
  expect(s.subject.zone).toBe("discard");return s;
 }
 if(d.id==="owner:1733"){
  const s=omenSetup(d.id);s.host.marks.destiny=2;const spare=put(s,HUMAN,s.make("omen-zog-spare")),sample=put(s,HUMAN,peer,peer.primaryType==="agenda"?"agenda":"support"),elder=peer.primaryType==="character"&&((peer.printedMarks.shadow??0)>0||(peer.printedMarks.vorlon??0)>0);
  if(elder){expect(chooseAction(s.engine,HUMAN,`place:${s.subjectId}`).ok).toBe(false);const discard=omenEvent(s,HUMAN,"fixture.omen.discard","omen-peer-clear-elder");action(s,`play:${discard.id}`);omenDrive(s,false,{},[sample.id]);expect(owned(s,sample.id).zone).toBe("discard");}
  const legal=!elder&&peer.primaryType==="character"&&!/cannot (?:be (?:the )?target of|host|have).{0,20}contingenc/i.test(peer.printedText);action(s,`place:${s.subjectId}`);const p=s.engine.state.pending!;expect(p.options.some(o=>o.id===sample.id)).toBe(legal);if(!legal){expect(serviceChoice(s,sample.id).ok).toBe(false);pick(s,s.hostId);}else pick(s,sample.id);omenDrive(s);
  const event=omenEvent(s,NARN,"fixture.omen.elder","omen-peer-zog-elder");owned(s,s.other.ambassadorInstanceId!).marks.shadow=1;const rating=s.other.influenceRating;action(s,`play:${event.id}`,NARN);for(let n=0;n<12&&!s.engine.state.pending?.options.some(o=>o.id===`${s.subjectId}|zog`);n++)pick(s,"decline");pick(s,`${s.subjectId}|zog`);omenDrive(s,false,{"omen-zog-return":"discard"});expect(s.other.influenceRating).toBe(rating);expect(s.subject.zone).toBe("discard");expect(owned(s,sample.id).definitionId).toBe(peer.id);expect(spare.id).toBeDefined();return s;
 }
 if(d.id==="owner:1570"&&peer.primaryType==="character"){
  const s=omenSetup(d.id),host=put(s,HUMAN,s.make("tunnel-actual-peer-teep","character",{psi:8,intrigue:4})),victim=put(s,HUMAN,peer),one=put(s,HUMAN,s.catalog.get("owner:1634")!),two=put(s,HUMAN,s.catalog.get("owner:1634")!);one.attachedTo=victim.id;two.attachedTo=victim.id;omenPlace(s,host.id);const event=omenEvent(s,HUMAN,"fixture.omen.discard","tunnel-discard-actual-peer");action(s,`play:${event.id}`);omenDrive(s,false,{"omen-tunnel":"reveal","omen-tunnel-transfer":[one.id,two.id]},[victim.id]);expect(owned(s,victim.id).definitionId).toBe(peer.id);expect(owned(s,victim.id).zone).toBe("discard");expect(owned(s,one.id).attachedTo).toBe(host.id);expect(owned(s,two.id).attachedTo).toBe(host.id);expect(owned(s,one.id).zone).toBe("support");expect(owned(s,two.id).zone).toBe("support");expect(s.subject.zone).toBe("discard");return s;
 }
 if(d.id==="owner:1570"){
  const s=omenSetup(d.id),host=put(s,HUMAN,s.make("paired-tunnel-teep","character",{psi:8,intrigue:4})),victim=put(s,HUMAN,peer.id==="owner:315"?s.catalog.get("owner:1437")!:s.make("paired-tunnel-victim")),text=peer.printedText;
  const legal=["enhancement","aftermath"].includes(peer.primaryType)&&!/discard (?:this aftermath )?after play/i.test(text)&&(peer.id==="owner:315"||/(?:^|[.]\s*)Target\b[^.]*\b(?:character|ambassador|teep)|play on[^.]*(?:character|teep)/i.test(text));
  const sample=put(s,HUMAN,peer,legal?"support":"hand"),one=legal?sample:put(s,HUMAN,s.catalog.get("owner:1634")!),two=put(s,HUMAN,s.catalog.get("owner:1634")!);one.attachedTo=victim.id;two.attachedTo=victim.id;omenPlace(s,host.id);const event=omenEvent(s,HUMAN,"fixture.omen.discard","paired-tunnel-discard");action(s,`play:${event.id}`,HUMAN);omenDrive(s,false,{"omen-tunnel":"reveal"},[victim.id],["omen-tunnel-transfer"]);expect(s.engine.state.pending!.options.some(o=>o.id===sample.id)).toBe(legal);if(!legal)expect(serviceChoice(s,sample.id).ok).toBe(false);pick(s,one.id);omenDrive(s,false,{"omen-tunnel-transfer":two.id});expect(owned(s,one.id).attachedTo).toBe(host.id);expect(owned(s,two.id).attachedTo).toBe(host.id);expect(owned(s,victim.id).zone).toBe("discard");expect(owned(s,sample.id).zone).toBe(legal?"support":"hand");return s;
 }
 if(d.id==="owner:691"&&peer.primaryType==="aftermath"){
  const s=omenSetup(d.id),sample=put(s,HUMAN,peer,"deck"),c=omenResolved(s);s.engine.state.deckOrder[HUMAN]=[sample.id,...s.engine.state.deckOrder[HUMAN].filter(id=>id!==sample.id)];
  const member=put(s,HUMAN,s.make("paired-inevitable-member","character",{intrigue:8})),fleet=put(s,HUMAN,s.make("paired-inevitable-fleet","fleet",{military:4}));
  c.commitments=[{instanceId:member.id,entryGeneration:member.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"intrigue",asAbility:"intrigue"},{instanceId:fleet.id,entryGeneration:fleet.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"military",asAbility:"military"}];
  if(["owner:1229","owner:1551","owner:271"].includes(peer.id)){
   // The actual won Intrigue fixture history fails Military-only, Psi 13, and lost-conflict requirements respectively.
   expect(c.type).toBe("intrigue");expect(c.won).toBe(true);
   expect(s.catalog.get(member.definitionId)!.printedAbilities.psi??0).toBe(0);
   const fallback=put(s,HUMAN,s.make("inevitable-eligible-after-sampled-skip","aftermath",{},[],"fixture.omen.boost"),"deck");
   s.engine.state.deckOrder[HUMAN]=[sample.id,fallback.id,...s.engine.state.deckOrder[HUMAN].filter(id=>id!==sample.id&&id!==fallback.id)];
   const ambassador=owned(s,s.hostId);
   const before=currentAbility(s.engine.state,ambassador,s.catalog.get(ambassador.definitionId)!,"intrigue",s.catalog);
   pick(s,`aftermath:${s.subjectId}`);omenDrive(s,false,{},[member.id,s.hostId]);
   expect(owned(s,sample.id).definitionId).toBe(peer.id);
   expect(owned(s,sample.id).zone).toBe("deck");
   expect(owned(s,fallback.id).zone).toBe("support");
   expect(owned(s,fallback.id).attachedTo).toBe(s.hostId);
   expect(currentAbility(s.engine.state,owned(s,s.hostId),s.catalog.get(ambassador.definitionId)!,"intrigue",s.catalog)).toBe(before+2);
   expect(s.engine.state.aftermathPlays.some(play=>play.definitionId===peer.id)).toBe(false);
   expect(s.engine.state.aftermathPlays.some(play=>play.definitionId===fallback.definitionId&&play.conflictId===c.id)).toBe(true);
   expect(s.subject.zone).toBe("discard");expect(s.engine.state.omenInevitable??[]).toEqual([]);
   return s;
  }
  let expected="support";
  if(peer.id==="owner:1003"){c.type="military";const card=put(s,HUMAN,s.catalog.get("owner:79")!);c.cardInstanceId=card.id;c.behaviorId=s.catalog.get(card.definitionId)!.behaviorRefsByRuleset["published-original-v1"];fleet.normalDamage=2;fleet.normalDamageTaken={turn:s.engine.state.turn,amount:2};expected="discard";}
  else if(peer.id==="owner:1004"){c.type="military";const card=put(s,HUMAN,s.catalog.get("owner:79")!);c.cardInstanceId=card.id;c.behaviorId=s.catalog.get(card.definitionId)!.behaviorRefsByRuleset["published-original-v1"];(c.attacks??=[]).push({attackerSeat:NARN,targetSeat:HUMAN,targetType:"fleet",attackerId:owned(s,s.other.ambassadorInstanceId!).id,targetId:fleet.id} as any);}
  else if(peer.id==="owner:1221"){put(s,HUMAN,s.make("paired-inevitable-sacrifice"),"innerCircle");}
  else if(peer.id==="owner:247"){expect(c.type).toBe("intrigue");expect(s.catalog.get(member.definitionId)!.printedAbilities.intrigue).toBe(8);
   // A valid result after Strange Happenings: earlier Intrigue participants
   // remain participants when the conflict changes to Military (owner:1409).
   c.type="military";}
  else if(peer.id==="owner:27"){c.type="diplomacy";}
  else if(peer.id==="owner:1544"){
   // Actual earlier native reward receipt is the historical conflict precondition.
   c.initiatorSeat=NARN;c.targetFactionSeat=HUMAN;c.resolvedSupportBySeat={[HUMAN]:8,[NARN]:0};s.host.marks.shadow=3;const printed=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="conflict.pull-from-behind")!,source=put(s,NARN,printed);c.cardInstanceId=source.id;c.behaviorId="conflict.pull-from-behind";c.type="diplomacy";c.targetFactionSeat=null;c.commitments=c.commitments.filter(e=>e.instanceId===member.id).map(e=>({...e,sourceAbility:"diplomacy",asAbility:"diplomacy"}));s.catalog.set(member.definitionId,{...s.catalog.get(member.definitionId)!,printedRace:"Narn",printedAbilities:{diplomacy:8}});s.engine["withConflictBenefit"](c,()=>s.engine["applyOps"](NARN,source,[{op:"powerBonus",amount:1}],[]));expected="discard";
  }else throw new Error("Review Inevitable Destiny paired aftermath prerequisites: "+peer.name);
  delete c.aftermathOutcome;const before=s.other.powerBonus;pick(s,`aftermath:${s.subjectId}`);omenDrive(s,false,{},[member.id,s.hostId,`seat:${HUMAN}`,`seat:${NARN}`]);expect(owned(s,sample.id).zone).toBe(expected);if(peer.id==="owner:1544")expect(s.engine.state.specialCardPlayHistory?.some(p=>p.definitionId===peer.id)).toBe(true);else expect(s.engine.state.aftermathPlays.some(p=>p.definitionId===peer.id&&p.conflictId===c.id)).toBe(true);expect(s.subject.zone).toBe("discard");expect(s.engine.state.omenInevitable??[]).toEqual([]);
  if(peer.id==="owner:1003")expect(owned(s,fleet.id).zone).toBe("discard");if(peer.id==="owner:1544"){expect(s.other.powerBonus).toBe(before-1);expect(s.seat.powerBonus).toBeGreaterThanOrEqual(1);}if(["owner:27","owner:247"].includes(peer.id))expect(owned(s,sample.id).attachedTo).toBe(member.id);if(peer.id==="owner:247")expect(currentAbility(s.engine.state,owned(s,member.id),s.catalog.get(member.definitionId)!,"leadership",s.catalog)).toBe(1);return s;
 }
 return runOmen(omenSetup(d.id),false,peer);
}
