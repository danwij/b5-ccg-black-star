import {prepareCurrentConflictPeer} from "./final-conflict-peer-context";
import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {powerOf,effectiveInfluenceRating} from "../../engine-kernel/src/stats";
import {serviceSetup,put,owned,action,pick,chooseAction,HUMAN,NARN} from "./ongoing-twenty-fixtures";
import {serviceChoice,serviceRestart,serviceConflict,serviceResolve} from "./finite-services-five-fixtures";

export const remainingTacticsRefs:Record<string,string>={
  "owner:22":"event.a-world-gone-mad","owner:199":"character.captain-sheridan-combat",
  "owner:499":"enhancement.fate-awaits","owner:633":"aftermath.hidden-agent",
  "owner:1712":"event.you-are-expendable","owner:249":"agenda.come-join-us",
  "owner:706":"event.interstellar-alliance"
};
export function remainingTacticsSetup(id:string){
  const s=serviceSetup(id);
  for(const [key,ref]of Object.entries(remainingTacticsRefs))s.catalog.set(key,{...s.catalog.get(key)!,coverageByRuleset:{"published-original-v1":"enabled"},behaviorRefsByRuleset:{"published-original-v1":ref}});
  s.seat.influenceRating=18;s.other.influenceRating=16;
  return s;
}
export type RemainingTacticsSetup=ReturnType<typeof remainingTacticsSetup>;
export function remainingThirdSeat(s:RemainingTacticsSetup){
  const id="seat-centauri",seat:typeof s.other={...structuredClone(s.other),diplomaticRatingBonus:0,seatId:id,factionId:"centauri-third",displayName:"Centauri",race:"Centauri",originalRace:"Centauri",drakh:false,psiCorps:false,homeFaction:false,ambassadorInstanceId:null,conflictDeclared:false,influenceRating:12,appliedInfluence:0,designations:[],mercenaryBids:{}};
  s.engine.state.factions.push(seat);s.engine.state.initiative.push(id);s.engine.state.deckOrder[id]=[];s.engine.state.preferences[id]={autoDeclineOptional:false};
  const d={...s.make("third-ambassador","character",{diplomacy:3,intrigue:3,psi:3}),printedRace:"Centauri",printedCost:null,startingAmbassador:true},amb=put(s,id,d,"innerCircle");seat.ambassadorInstanceId=amb.id;
  return {id,seat,amb};
}
export function remainingTacticsDrive(s:RemainingTacticsSetup,restart=false,preferred:string[]=[],answers:Record<string,string>={}){
  for(let n=0;n<150;n++){
    const p=s.engine.snapshot().pending;
    if(!p||["action","aftermath","draw","discard","declare","conflict"].includes(p.kind))return;
    const kind=p.resume.flow==="continuity-rule-choice"?s.engine.state.continuityRuleChoice?.kind:String(p.resume.kind??p.resume.flow);
    const chosen=answers[kind??""];
    if(p.min>1){const ordered=[...p.options.filter(o=>preferred.includes(o.id)),...p.options.filter(o=>!preferred.includes(o.id))];pick(s,ordered.slice(0,p.min).map(o=>o.id),restart);continue;}
    const id=chosen??preferred.find(id=>p.options.some(o=>o.id===id))??p.options.find(o=>o.id==="decline"||o.id==="done")?.id??p.options[0]?.id;
    if(!id)throw new Error("Empty remaining-tactics continuation");pick(s,id,restart);
  }
  throw new Error("Unsettled remaining-tactics continuation");
}
export function runRemainingFate(s:RemainingTacticsSetup,restart=false,peer?:CardDefinition){
  const holder=put(s,HUMAN,peer??s.make("fate-holder","character",{intrigue:4})),extra=put(s,HUMAN,s.make("fate-extra","character",{intrigue:4})),victim=put(s,NARN,s.make("fate-victim","character",{intrigue:4}));
  // The printed Master Manipulation action requires its target to bear a Lost aftermath.
  const lost=put(s,NARN,s.catalog.get("owner:150")!);lost.attachedTo=victim.id;
  // Explicit fixture printing provides the same native Master Manipulation action.
  const md={...s.make("fate-mark-payer","enhancement",{},[],"enhancement.master-manipulation"),printedCost:5},master=put(s,HUMAN,md);master.attachedTo=s.hostId;
  // Master Manipulation itself supplies one Conspiracy Mark to the ambassador.
  // Spend that real supplied mark through its native action before Fate enters,
  // leaving precisely the sampled holder's single mark for the negative case.
  const priorVictim=put(s,NARN,s.make("fate-prior-victim","character",{intrigue:4}));
  const priorLost=put(s,NARN,s.catalog.get("owner:150")!);priorLost.attachedTo=priorVictim.id;
  action(s,`activate:${master.id}`);
  remainingTacticsDrive(s,restart,[priorVictim.id,`${s.hostId}|0`]);
  expect(owned(s,priorVictim.id).rotated).toBe(true);
  expect(s.engine["markTotal"](owned(s,s.hostId),"conspiracy")).toBe(0);
  action(s,`sponsor:${s.subjectId}`);remainingTacticsDrive(s,restart,[s.hostId]);
  expect(s.seat.appliedInfluence).toBe(5);owned(s,holder.id).marks.conspiracy=Math.max(0,1-(peer?.printedMarks.conspiracy??0));
  const paid=s.seat.appliedInfluence;
  expect(chooseAction(s.engine,HUMAN,`activate:${master.id}`).ok).toBe(false);
  expect(s.seat.appliedInfluence).toBe(paid);expect(s.engine["markTotal"](owned(s,holder.id),"conspiracy")).toBe(1);
  owned(s,extra.id).marks.conspiracy=1;action(s,`activate:${master.id}`);
  remainingTacticsDrive(s,restart,[victim.id,`${holder.id}|0`,`${extra.id}|0`]);
  expect(owned(s,victim.id).rotated).toBe(true);
  expect(s.engine["markTotal"](owned(s,holder.id),"conspiracy")).toBe(0);
  expect(s.engine["markTotal"](owned(s,extra.id),"conspiracy")).toBe(0);
  const before=s.seat.appliedInfluence;action(s,`activate:${s.subjectId}`);remainingTacticsDrive(s,restart);
  expect(s.seat.appliedInfluence-before).toBe(5);
  const next=put(s,NARN,s.make("fate-next-victim","character",{intrigue:4}));
  const nextLost=put(s,NARN,s.catalog.get("owner:150")!);nextLost.attachedTo=next.id;
  owned(s,holder.id).marks.conspiracy=1;
  action(s,`activate:${master.id}`);remainingTacticsDrive(s,restart,[next.id,`${holder.id}|0`]);
  expect(owned(s,next.id).rotated).toBe(true);expect(s.engine["markTotal"](owned(s,holder.id),"conspiracy")).toBe(0);
  expect(s.engine["requiredPurgeAmount"](NARN,"conspiracy",1)).toBe(2);
  expect(owned(s,holder.id).definitionId).toBe((peer??s.catalog.get(holder.definitionId)!).id);return s;
}
export function runRemainingWorld(s:RemainingTacticsSetup,restart=false,peer?:CardDefinition){
  const target=put(s,NARN,peer??s.make("world-target","character",{intrigue:5}),peer?"support":"innerCircle");
  put(s,NARN,s.make("world-other-eligible","character",{intrigue:3}));
  const from=s.engine["politicalRace"](s.other),to=s.engine["politicalRace"](s.seat);s.engine.state.tensions[`${from}->${to}`]=5;
  const before=s.seat.appliedInfluence;action(s,`play:${s.subjectId}`);
  const p=s.engine.snapshot().pending!;expect(p.options.some(o=>o.id===s.other.ambassadorInstanceId)).toBe(false);
  expect(serviceChoice(s,s.other.ambassadorInstanceId!,restart).ok).toBe(false);expect(s.seat.appliedInfluence).toBe(before);
  remainingTacticsDrive(s,restart,[target.id,to]);expect(s.seat.appliedInfluence-before).toBe(5);
  expect(s.engine.state.worldGoneMad).toContainEqual(expect.objectContaining({targetId:target.id,race:to,due:2}));
  // Seed the independently relevant next-turn Draw boundary, then cross it by a
  // real draw-buy command; the penalty and all answers remain native continuations.
  s.engine.state.turn=2;s.engine.state.phase="draw";s.engine.state.pending=null;s.engine.state.cursor=s.engine["turnOrder"]().indexOf(NARN);s.engine["offerBuy"](NARN);
  pick(s,"decline",restart);remainingTacticsDrive(s,restart,[],{"world-penalty":peer?"discard":"demote"});
  expect(owned(s,target.id).zone).toBe(peer?"discard":"support");
  expect(s.engine.state.worldGoneMad?.find(r=>r.targetId===target.id)?.settled).toBe(true);return s;
}
export function runRemainingExpendable(s:RemainingTacticsSetup,restart=false,peer?:CardDefinition){
  const old=s.hostId,oldRace=s.seat.race,oldHome=s.seat.homeFaction;
  const ambassador=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="character.councilor-lashan")!;
  const incoming=put(s,HUMAN,ambassador,"deck"),sample=peer?put(s,HUMAN,peer,"deck"):undefined;
  put(s,HUMAN,[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="character.sharkali")!,"deck");
  const giftDefinition=[...s.catalog.values()].find(d=>d.primaryType==="group"&&d.printedRace==="Drakh"&&d.coverageByRuleset["published-original-v1"]==="enabled")!,gift=put(s,HUMAN,giftDefinition,"deck");
  s.host.marks.vorlon=1;const paid=s.seat.appliedInfluence;
  expect(chooseAction(s.engine,HUMAN,`play:${s.subjectId}`).ok).toBe(false);expect(s.seat.appliedInfluence).toBe(paid);s.host.marks.vorlon=0;
  action(s,`play:${s.subjectId}`);
  if(sample){const p=s.engine.snapshot().pending!;expect(p.options.some(o=>o.id===sample.id)).toBe(false);expect(serviceChoice(s,sample.id,restart).ok).toBe(false);}
  remainingTacticsDrive(s,restart,[incoming.id,"yes","search",gift.id]);
  expect(owned(s,old).zone).toBe("removed");expect(owned(s,incoming.id).zone).toBe("innerCircle");expect(s.seat.ambassadorInstanceId).toBe(incoming.id);
  expect(s.seat.drakh).toBe(true);expect(s.seat.race).toBe(oldRace);expect(s.seat.homeFaction).toBe(oldHome);expect(s.seat.standardVictoryEligible).toBe(false);
  expect(s.seat.appliedInfluence-paid).toBe(0);expect(owned(s,gift.id).zone).toBe("hand");
  if(sample)expect(owned(s,sample.id).zone).toBe("deck");
  const another=put(s,HUMAN,s.catalog.get("owner:1712")!,"hand");expect(chooseAction(s.engine,HUMAN,`play:${another.id}`).ok).toBe(false);return s;
}
export function runRemainingJoin(s:RemainingTacticsSetup,restart=false,peer?:CardDefinition){
  const definition=peer??s.catalog.get("owner:63")!,agenda=put(s,NARN,definition,"hand");
  if(definition.id==="owner:1007"){s.other.race="Human";s.other.psiCorps=true;}
  if(definition.id==="owner:1508"){
    const d=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="character.rimush")!,drakh=put(s,NARN,d,"innerCircle");s.other.drakh=true;s.other.ambassadorInstanceId=drakh.id;
  }
  action(s,`sponsor:${agenda.id}`,NARN);remainingTacticsDrive(s,restart,[s.other.ambassadorInstanceId!]);
  action(s,`sponsor:${s.subjectId}`);remainingTacticsDrive(s,restart,[s.hostId]);
  const third=remainingThirdSeat(s);put(s,third.id,s.make("join-third-agenda","agenda",{}),"agenda");
  const wrong=put(s,NARN,s.make("join-wrong","character",{psi:4}));
  const paid=s.seat.appliedInfluence;action(s,`activate:${s.subjectId}`);expect(serviceChoice(s,wrong.id,restart).ok).toBe(false);expect(s.seat.appliedInfluence).toBe(paid);
  remainingTacticsDrive(s,restart,[agenda.id]);
  const c=s.engine.state.conflicts.find(c=>c.behaviorId==="conflict.come-join-us")!;expect(c.targetCardId).toBe(agenda.id);
  const member=put(s,HUMAN,s.make("join-member","character",{psi:20})),opponent=put(s,NARN,s.make("join-opponent","character",{intrigue:2}));
  action(s,`support:${member.id}:${c.id}`);remainingTacticsDrive(s,restart);
  action(s,`oppose:${opponent.id}:${c.id}`,NARN);remainingTacticsDrive(s,restart);
  expect(c.commitments.find(e=>e.instanceId===opponent.id)?.sourceAbility).toBe("intrigue");
  if(definition.id==="owner:63"){s.engine.state.babylon5Influence=20;s.engine.state.babylonReachedTwentyBeforeShadowWar=true;}
  const before=powerOf(s.seat,s.engine.state,s.catalog),amb=owned(s,s.other.ambassadorInstanceId!),marks=s.engine["markTotal"](amb,"conspiracy");
  serviceResolve(s,c);remainingTacticsDrive(s,restart);
  expect(s.engine.state.conflicts.find(x=>x.id===c.id)?.won).toBe(true);
  expect(owned(s,agenda.id).effectCounters?.comeJoinMarks).toBe(1);expect(s.engine["markTotal"](owned(s,amb.id),"conspiracy")).toBe(marks+1);
  expect(powerOf(s.seat,s.engine.state,s.catalog)-before).toBe(definition.id==="owner:63"||definition.behaviorRefsByRuleset["published-original-v1"]==="agenda.strength-in-adversity"?1:0);
  expect(owned(s,agenda.id).definitionId).toBe(definition.id);return s;
}
export function runRemainingIsa(s:RemainingTacticsSetup,restart=false,peer?:CardDefinition){
  const before=effectiveInfluenceRating(s.engine.state,s.seat,s.catalog),other=effectiveInfluenceRating(s.engine.state,s.other,s.catalog);
  action(s,`play:${s.subjectId}`);remainingTacticsDrive(s,restart,[HUMAN,NARN,"yes"]);
  expect(s.engine.state.isa.members.slice().sort()).toEqual([HUMAN,NARN].sort());expect(s.subject.convertedCardType).toBe("aftermath");expect(s.subject.zone).toBe("support");
  expect(effectiveInfluenceRating(s.engine.state,s.seat,s.catalog)).toBe(before+1);expect(effectiveInfluenceRating(s.engine.state,s.other,s.catalog)).toBe(other+1);
  const again=put(s,HUMAN,s.catalog.get("owner:706")!,"hand"),paid=s.seat.appliedInfluence;
  expect(chooseAction(s.engine,HUMAN,`play:${again.id}`).ok).toBe(false);expect(s.seat.appliedInfluence).toBe(paid);
  const third=remainingThirdSeat(s),joinPaid=third.seat.appliedInfluence;
  expect(s.engine["responseVictoryPenalty"](third.id)).toBe(4);
  action(s,`activate:${s.subjectId}`,third.id);remainingTacticsDrive(s,restart,["yes"]);
  expect(s.engine.state.factions.find(f=>f.seatId===third.id)!.appliedInfluence-joinPaid).toBe(5);
  expect(s.engine.state.isa.members).toContain(third.id);
  expect(effectiveInfluenceRating(s.engine.state,s.seat,s.catalog)).toBe(before+2);
  expect(effectiveInfluenceRating(s.engine.state,s.engine.state.factions.find(f=>f.seatId===third.id)!,s.catalog)).toBe(14);
  expect(chooseAction(s.engine,third.id,`activate:${s.subjectId}`).ok).toBe(false);
  if(peer){
    const target=put(s,NARN,s.make("isa-peer-character","character",{intrigue:4})),location=put(s,NARN,s.make("isa-peer-location","location",{military:4}));
    const donorHost=put(s,NARN,s.make("isa-peer-donor-fleet","fleet",{military:6})),copyHost=put(s,HUMAN,s.make("isa-peer-copy-fleet","fleet",{military:6}));
    const donor=put(s,NARN,s.catalog.get("owner:1338")!);donor.attachedTo=donorHost.id;
    const cont=put(s,NARN,s.catalog.get("owner:618")!,"hand");action(s,`place:${cont.id}`,NARN);remainingTacticsDrive(s,restart,[s.other.ambassadorInstanceId!]);
    const nativeContext=prepareCurrentConflictPeer(s,peer,HUMAN,NARN);const sample=put(s,HUMAN,peer,"hand"),paid=s.seat.appliedInfluence;
    s.engine.state.phase="conflict";s.engine.state.cursor=0;s.engine.state.pending=null;s.engine.state.conflicts=[];
    for(const f of s.engine.state.factions)f.conflictDeclared=false;s.engine["promptConflict"]();
    const result=serviceChoice(s,`declare:${sample.id}`,restart);
    if(peer.id==="owner:153"){
      // The only location belongs to an ISA member; the printed Military
      // declaration therefore has no lawful target under the formed ISA.
      expect(result.ok).toBe(false);expect(s.seat.appliedInfluence).toBe(paid);expect(owned(s,sample.id).zone).toBe("hand");
      const witness=put(s,HUMAN,{...s.make("isa-legal-conflict","conflict",{},[],"conflict.diplomacy"),printedCost:null,printedRace:null},"hand");
      s.engine.state.pending=null;s.engine["promptConflict"]();pick(s,`declare:${witness.id}`,restart);
    }else expect(result.ok).toBe(true);
    for(let n=0;n<100&&s.engine.state.phase==="conflict";n++){
      const p=s.engine.snapshot().pending;if(!p)break;
      const id=p.kind==="declare"?"decline":[nativeContext.targetId,target.id,location.id,donor.id,`host:${copyHost.id}`,NARN,"none"].find(id=>p.options.some(o=>o.id===id))??p.options.find(o=>o.id==="decline")?.id??p.options[0].id;
      pick(s,id,restart);
    }
    if(peer.id!=="owner:153"){
      expect(s.engine.state.conflicts.find(c=>c.cardInstanceId===sample.id)?.status).toBe("initiated");
      expect(owned(s,sample.id).zone).toBe("support");expect(owned(s,sample.id).definitionId).toBe(peer.id);
    }
    expect(s.engine.state.isa.members).toHaveLength(3);
  }
  return s;
}
export function propertyRemainingTactics(d:CardDefinition){
  const s=remainingTacticsSetup(d.id),before=s.engine.snapshot(),run=()=>runRemainingTactics(s,false);
  run();const expected={state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)};
  s.engine.restore(before);run();expect({state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)}).toEqual(expected);
  serviceRestart(s);expect(s.engine.project(HUMAN)).toEqual(expected.human);
}
export function runRemainingTactics(s:RemainingTacticsSetup,restart=false,peer?:CardDefinition):RemainingTacticsSetup{
  if(s.definition.id==="owner:199")return runRemainingCaptain(s,restart,peer);
  if(s.definition.id==="owner:633")return runRemainingHidden(s,restart,peer);
  if(s.definition.id==="owner:22")return runRemainingWorld(s,restart,peer);
  if(s.definition.id==="owner:499")return runRemainingFate(s,restart,peer);
  if(s.definition.id==="owner:1712")return runRemainingExpendable(s,restart,peer);
  if(s.definition.id==="owner:249")return runRemainingJoin(s,restart,peer);
  if(s.definition.id==="owner:706")return runRemainingIsa(s,restart,peer);
  throw new Error("Remaining native fixture not yet installed: "+s.definition.id);
}
export function probeRemainingTactics(d:CardDefinition,peer?:CardDefinition){return runRemainingTactics(remainingTacticsSetup(d.id),false,peer);}
export function runRemainingCaptain(s:RemainingTacticsSetup,restart=false,peer?:CardDefinition,blank=false){
  s.engine["enterPlay"](s.subject,"innerCircle",HUMAN,"putIntoPlay");s.engine["assignAmbassador"](HUMAN,s.subject);
  const fleetMode=peer?.primaryType==="fleet",target=fleetMode?put(s,HUMAN,peer):s.subject;
  if(fleetMode){action(s,`lead:${s.subjectId}:${target.id}`);remainingTacticsDrive(s,restart,["leadership"]);}
  s.subject.marks.destiny=1;s.subject.suppressed=blank;
  const c=serviceConflict(s,fleetMode?"military":"intrigue");c.type=fleetMode?"military":"intrigue";c.initiatorSeat=NARN;c.targetFactionSeat=HUMAN;
  const attacker=put(s,NARN,peer?.primaryType==="character"?peer:s.make("captain-attacker",fleetMode?"fleet":"character",fleetMode?{military:8}:{intrigue:5}));
  if(fleetMode)attacker.printedDelta.military=20;
  const invalid=put(s,HUMAN,peer?.primaryType==="contingency"?peer:s.catalog.get("owner:309")!,"deck"),first=put(s,HUMAN,s.catalog.get(fleetMode?"owner:457":"owner:657")!,"deck"),later=put(s,HUMAN,s.catalog.get(fleetMode?"owner:1281":"owner:1690")!,"deck");
  s.engine["setDeckOrder"](HUMAN,[invalid.id,first.id,later.id,...s.engine.state.deckOrder[HUMAN].filter(id=>![invalid.id,first.id,later.id].includes(id))]);
  action(s,`oppose:${target.id}:${c.id}`);remainingTacticsDrive(s,restart);
  const hand=s.engine["hand"](NARN).length;
  action(s,`attack:${attacker.id}:${target.id}:${c.id}`,NARN);
  remainingTacticsDrive(s,restart,[`captain-search:${s.subjectId}`,target.id,s.subjectId]);
  if(blank){expect(owned(s,first.id).zone).toBe("deck");expect(owned(s,invalid.id).zone).toBe("deck");return s;}
  expect(owned(s,first.id).zone).toBe("discard");expect(owned(s,invalid.id).zone).toBe("deck");expect(owned(s,later.id).zone).toBe("deck");
  expect(s.engine.state.attackHistory?.at(-1)?.completed).toBe(true);
  if(fleetMode)expect(s.engine.state.attackHistory?.at(-1)?.damage).toBe(8);
  else{
    expect(s.engine["hand"](NARN).length).toBe(hand-1);
    const d=peer?.primaryType==="character"?peer:s.catalog.get(attacker.definitionId)!;
    expect(s.engine.state.attackHistory?.at(-1)?.damage).toBe((d.printedAbilities.intrigue??0)+2*(d.printedMarks.strife??0));
    // Native neutralization clears normal damage at the printed greatest-ability
    // threshold. The two weak sampled characters have threshold two exactly.
    if(d.id==="owner:1012"||d.id==="owner:1197"){
      expect(owned(s,attacker.id).neutralized).toBe(true);
      expect(owned(s,attacker.id).normalDamage).toBe(0);
      expect(owned(s,attacker.id).severeDamage).toBe(0);
    }else expect(owned(s,attacker.id).normalDamage).toBe(2);
  }
  const john=put(s,HUMAN,[...s.catalog.values()].find(d=>d.name==="John Sheridan")!,"hand"),paid=s.seat.appliedInfluence;
  action(s,`replace:${s.subjectId}:${john.id}`);remainingTacticsDrive(s,restart);
  expect(s.subject.zone).toBe("removed");expect(owned(s,john.id).zone).toBe("innerCircle");expect(s.seat.appliedInfluence-paid).toBe(10);
  expect(s.engine["markTotal"](owned(s,john.id),"destiny")).toBeGreaterThanOrEqual(1);expect(s.engine.state.sinclairAssumedReplaced).toBe(true);
  return s;
}
export function runRemainingHidden(s:RemainingTacticsSetup,restart=false,peer?:CardDefinition,reverseOrder=false,cycle=false){
  const participant=put(s,NARN,peer??s.make("hidden-participant","character",{intrigue:5})),own=put(s,HUMAN,s.make("hidden-own","character",{intrigue:50}));
  const opposing=put(s,NARN,s.catalog.get("owner:633")!);opposing.attachedTo=s.other.ambassadorInstanceId!;opposing.hiddenAgentTarget=HUMAN;
  const c=serviceConflict(s,"intrigue");c.type="intrigue";c.initiatorSeat=HUMAN;c.targetFactionSeat=NARN;
  action(s,`support:${own.id}:${c.id}`);remainingTacticsDrive(s,restart);action(s,`oppose:${participant.id}:${c.id}`,NARN);remainingTacticsDrive(s,restart);
  serviceResolve(s,c);expect(s.engine.state.conflicts.find(x=>x.id===c.id)?.won).toBe(true);
  pick(s,`aftermath:${s.subjectId}`,restart);remainingTacticsDrive(s,restart,[s.hostId,NARN]);
  expect(s.subject.attachedTo).toBe(s.hostId);expect(s.subject.hiddenAgentTarget).toBe(NARN);expect(owned(s,opposing.id).zone).toBe("discard");
  const cf=(name:string)=>({...s.make(name,"conflict",{},[],"conflict.diplomacy"),printedCost:null,printedRace:null}),human=put(s,HUMAN,cf("hidden-human-card"),"hand"),narn=put(s,NARN,cf("hidden-narn-card"),"hand");
  let third:ReturnType<typeof remainingThirdSeat>|undefined,thirdCard:ReturnType<typeof put>|undefined;
  if(cycle){
    third=remainingThirdSeat(s);thirdCard=put(s,third.id,cf("hidden-centauri-card"),"hand");
    const b=put(s,NARN,s.catalog.get("owner:633")!),z=put(s,third.id,s.catalog.get("owner:633")!);b.attachedTo=s.other.ambassadorInstanceId!;b.hiddenAgentTarget=third.id;z.attachedTo=third.amb.id;z.hiddenAgentTarget=HUMAN;
  }
  s.engine.state.turn=2;s.engine.state.phase="conflict";s.engine.state.pending=null;s.engine.state.conflicts=[];s.engine.state.cursor=0;s.engine.state.initiative=reverseOrder?[NARN,HUMAN]:[HUMAN,NARN,...(third?[third.id]:[])];
  for(const f of s.engine.state.factions)f.conflictDeclared=false;
  s.engine["promptConflict"]();
  if(cycle){
    const p=s.engine.snapshot().pending!;expect(p.chooserSeat).toBe(HUMAN);expect(p.options.map(o=>o.id)).toEqual(["decline"]);
    expect(serviceChoice(s,`declare:${human.id}`,restart).ok).toBe(false);expect(owned(s,human.id).zone).toBe("hand");pick(s,"decline",restart);
    expect(s.engine.snapshot().pending?.chooserSeat).toBe(third!.id);pick(s,`declare:${thirdCard!.id}`,restart);
    expect(s.engine.snapshot().pending?.chooserSeat).toBe(NARN);
    expect(JSON.stringify(s.engine.project(HUMAN))).not.toContain("hidden-centauri-card");
    remainingTacticsDrive(s,restart);expect(s.engine.snapshot().pending?.chooserSeat).toBe(NARN);pick(s,`declare:${narn.id}`,restart);remainingTacticsDrive(s,restart);
    expect(owned(s,human.id).zone).toBe("hand");expect(s.engine.state.conflicts.filter(c=>c.status==="initiated")).toHaveLength(2);return s;
  }
  expect(s.engine.snapshot().pending?.chooserSeat).toBe(NARN);pick(s,`declare:${narn.id}`,restart);
  expect(s.engine.snapshot().pending?.chooserSeat).toBe(HUMAN);expect(s.engine.snapshot().pending?.resume.flow).toBe("hand-inspection");
  expect(JSON.stringify(s.engine.project(HUMAN))).toContain("hidden-narn-card");
  remainingTacticsDrive(s,restart);expect(s.engine.snapshot().pending?.kind).toBe("declare");expect(s.engine.snapshot().pending?.chooserSeat).toBe(HUMAN);
  pick(s,`declare:${human.id}`,restart);remainingTacticsDrive(s,restart);
  expect(s.engine.state.conflicts.filter(c=>c.status==="initiated")).toHaveLength(2);expect(owned(s,participant.id).definitionId).toBe((peer??s.catalog.get(participant.definitionId)!).id);return s;
}

/** Extra boundaries use native plays and payments; direct mutations establish only
 * the independently specified starting marks, round, and replacement printing. */
export function runRemainingFateBoundaries(s:RemainingTacticsSetup,restart=false){
  const victim=put(s,NARN,s.make("fate-fixed-purge-victim","character",{intrigue:4}));
  const printing=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.purge-strife")!;
  const purge=put(s,HUMAN,printing,"hand");
  action(s,`sponsor:${s.subjectId}`);remainingTacticsDrive(s,restart);
  owned(s,victim.id).marks.strife=1;
  const paid=s.seat.appliedInfluence;
  expect(chooseAction(s.engine,HUMAN,`play:${purge.id}`).ok).toBe(false);
  expect(s.seat.appliedInfluence).toBe(paid);
  expect(s.engine["markTotal"](owned(s,victim.id),"strife")).toBe(1);
  owned(s,victim.id).marks.strife=2;
  action(s,`play:${purge.id}`);remainingTacticsDrive(s,restart,[victim.id]);
  expect(s.engine["markTotal"](owned(s,victim.id),"strife")).toBe(0);
  action(s,`activate:${s.subjectId}`);remainingTacticsDrive(s,restart);
  expect(s.engine["requiredPurgeAmount"](HUMAN,"strife",1)).toBe(1);
  expect(s.engine["requiredPurgeAmount"](NARN,"strife",1)).toBe(2);
  if(restart)serviceRestart(s);
  expect(s.engine["requiredPurgeAmount"](HUMAN,"strife",1)).toBe(1);
  s.engine.state.turn++;
  expect(s.engine["requiredPurgeAmount"](HUMAN,"strife",1)).toBe(2);
  owned(s,s.subjectId).suppressed=true;
  expect(s.engine["requiredPurgeAmount"](NARN,"strife",1)).toBe(1);
  owned(s,s.subjectId).suppressed=false;
  expect(s.engine["requiredPurgeAmount"](NARN,"strife",1)).toBe(2);
  const oldGeneration=owned(s,s.subjectId).entryGeneration;
  s.engine.state.fateIgnores=[{sourceId:s.subjectId,generation:oldGeneration,actor:HUMAN,turn:s.engine.state.turn}];
  owned(s,s.subjectId).entryGeneration++;
  expect(s.engine["requiredPurgeAmount"](HUMAN,"strife",1)).toBe(2);
  return s;
}
export function runRemainingWorldWin(s:RemainingTacticsSetup,restart=false){
  const target=put(s,NARN,s.make("world-win-target","character",{diplomacy:4}),"innerCircle");
  s.engine.state.tensions[`${s.engine["politicalRace"](s.other)}->${s.engine["politicalRace"](s.seat)}`]=5;
  action(s,`play:${s.subjectId}`);remainingTacticsDrive(s,restart,[target.id,"Human"]);
  s.engine.state.turn=2;
  const conflict=serviceConflict(s,"diplomacy"),supporter=put(s,NARN,s.make("world-win-supporter","character",{diplomacy:20}));
  conflict.initiatedTurn=2;
  action(s,`support:${supporter.id}:${conflict.id}`,NARN);remainingTacticsDrive(s,restart);
  serviceResolve(s,conflict);remainingTacticsDrive(s,restart);
  expect(s.engine.state.conflicts.find(c=>c.id===conflict.id)?.won).toBe(true);
  expect(s.engine.state.conflicts.find(c=>c.id===conflict.id)?.worldTargetRaces).toContain("Human");
  s.engine.state.phase="draw";s.engine.state.pending=null;s.engine.state.cursor=s.engine["turnOrder"]().indexOf(NARN);
  s.engine["offerBuy"](NARN);pick(s,"decline",restart);remainingTacticsDrive(s,restart);
  expect(owned(s,target.id).zone).toBe("innerCircle");
  expect(s.engine.state.worldGoneMad?.find(d=>d.targetId===target.id)?.settled).toBe(true);
  return s;
}
export function runRemainingExpendableCosts(s:RemainingTacticsSetup,restart=false){
  const host=owned(s,s.hostId),raw=s.catalog.get(host.definitionId)!;
  // The existing G'Kar printing is the source of the four-card replacement cost.
  const costPrinting=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="character.gkar-four-cards")!;
  s.catalog.set(raw.id,{...raw,behaviorRefsByRuleset:{"published-original-v1":costPrinting.behaviorRefsByRuleset["published-original-v1"]}});
  const costs=Array.from({length:4},(_,n)=>put(s,HUMAN,s.make(`expendable-cost-${n}`,"event",{}),"hand"));
  const incoming=put(s,HUMAN,[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="character.councilor-lashan")!,"deck");
  const gift=put(s,HUMAN,[...s.catalog.values()].find(d=>d.primaryType==="group"&&d.printedRace==="Drakh"&&d.coverageByRuleset["published-original-v1"]==="enabled")!,"deck");
  action(s,`play:${s.subjectId}`);
  remainingTacticsDrive(s,restart,[incoming.id,...costs.map(c=>c.id),"yes","search",gift.id]);
  expect(owned(s,incoming.id).zone).toBe("innerCircle");
  for(const cost of costs)expect(owned(s,cost.id).zone).toBe("discard");
  expect(owned(s,gift.id).zone).toBe("hand");
  expect(s.engine.state.factions.find(f=>f.seatId===HUMAN)!.ambassadorInstanceId).toBe(incoming.id);
  return s;
}
export function runRemainingJoinReceipt(s:RemainingTacticsSetup,restart=false){
  runRemainingJoin(s,restart);
  const receipt=s.engine.state.operations.find(op=>op.kind==="agendaConspiracy")!;
  expect(receipt).toEqual(expect.objectContaining({amount:1,targetEntryGeneration:owned(s,receipt.targetInstanceId!).entryGeneration}));
  const target=owned(s,receipt.targetInstanceId!),amb=owned(s,s.other.ambassadorInstanceId!);
  target.suppressed=true;
  // Blanking the marked agenda's text cannot erase a separately acquired mark.
  expect(s.engine["markTotal"](amb,"conspiracy")).toBeGreaterThanOrEqual(1);
  s.engine["reverseBenefit"](receipt);
  expect(owned(s,target.id).effectCounters?.comeJoinMarks).toBe(0);
  expect(receipt.reversed).toBe(true);
  return s;
}
