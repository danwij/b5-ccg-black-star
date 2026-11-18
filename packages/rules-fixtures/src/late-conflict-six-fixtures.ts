import {expect} from "vitest";
import {currentAbility} from "@b5/engine-kernel";
import {powerOf} from "../../engine-kernel/src/stats";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {serviceSetup,put,pick,settle,action,declare,HUMAN,NARN,serviceRestart,chooseAction} from "./ongoing-twenty-fixtures";
import type {ServiceSetup} from "./finite-services-five-fixtures";
export const lateConflictIds=["owner:29","owner:458","owner:1191","owner:1366","owner:1487","owner:1572"];
export const lateConflictBindings:Record<string,string>={"owner:29":"conflict.acknowledge-legitimacy","owner:458":"conflict.errand-of-mercy","owner:1572":"conflict.tyranny-enthroned","owner:1191":"conflict.raid-shipping","owner:1366":"conflict.sleeper-personality","owner:1487":"conflict.the-great-machine"};
const reviewedLatePeers=new Set(["owner:329","owner:343","owner:1012","owner:1021","owner:1028","owner:1197","owner:1286","owner:1307","owner:1582","owner:1618"]);
function latePeerPrintedPermission(peer:CardDefinition,types:readonly string[]):boolean|undefined {
  if(!reviewedLatePeers.has(peer.id))return undefined;
  return (peer.primaryType==="character"||peer.primaryType==="fleet")&&types.some(type=>(peer.printedAbilities[type as AbilityName]??0)>0);
}
export function lateConflictSetup(id:string,peer?:CardDefinition){
  const s=serviceSetup(id,peer);
  for(const [key,ref]of Object.entries(lateConflictBindings))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
  put(s,HUMAN,s.make("late-conflict-pause","aftermath",{},[],"fixture.services.pause-aftermath"),"hand");
  s.seat.influenceRating=60;
  s.other.influenceRating=40;
  return s;
}
function finish(s:ServiceSetup,restart=false,independentAftermaths=false,theft?:string){
  const aftermathConflicts=new Set<string>();
  const playedAftermathConflicts=new Set<string>();
  s.engine.state.passMarks=[];
  s.engine.state.cursor=0;
  s.engine["promptAction"](false);
  for(let n=0;n<120;n++){
    const p=s.engine.snapshot().pending;
    if(!p||!["action","resolution"].includes(s.engine.state.phase))break;
    if(p.resume.flow==="action"){action(s,"pass",p.chooserSeat);continue;}
    if(p.kind==="aftermath"){
      if(theft&&p.chooserSeat===NARN&&p.options.some(o=>o.id===`aftermath:${theft}`)){pick(s,`aftermath:${theft}`,restart);continue;}
      const current=s.engine["currentResolving"]();
      if(current)aftermathConflicts.add(current.id);
      const play=independentAftermaths&&current&&!playedAftermathConflicts.has(current.id)?p.options.find(o=>o.id.startsWith("aftermath:")&&s.catalog.get(s.engine.state.instances[o.id.slice(10)].definitionId)?.behaviorRefsByRuleset["published-original-v1"]==="aftermath.won"):undefined;
      if(play){playedAftermathConflicts.add(current!.id);pick(s,play.id,restart);continue;}
    }
    const id=p.options.find(o=>o.id==="pass"||o.id==="decline")?.id??p.options[0]?.id;
    if(!id)throw Error("Missing native late-conflict option");
    pick(s,id,restart);
  }
  expect(s.engine.state.conflicts.some(c=>["declared","initiated"].includes(c.status))).toBe(false);
  return aftermathConflicts;
}
export function nativeLateDual(s:ServiceSetup,restart=false,peer?:CardDefinition,loseFirst=false,loseSecond=false,independentAftermaths=false,neutralizedTarget=false,approval=false){
  const kind=s.definition.id;
  let target:string|undefined;
  let victim:string|undefined;
  let attachment:string|undefined,targetGeneration:number|undefined;
  if(kind==="owner:1191"){
    s.engine.state.tensions["Human->Narn"]=3;
    target="Narn";
  }
  if(kind==="owner:1366"){
    if(approval)s.other.race="Minbari";
    const definition=approval?{...s.make("late-sleeper-target","character",undefined,["Grey Council"]),printedRace:"Minbari"}:s.make("late-sleeper-target");
    const card=put(s,NARN,definition,"innerCircle");
    target=card.id;victim=card.id;targetGeneration=card.entryGeneration;
    card.marks.destiny=2;card.normalDamage=1;card.severeDamage=1;
    if(neutralizedTarget){card.neutralized=true;card.normalDamage=20;}
    const enhancement=put(s,NARN,approval?s.catalog.get("owner:83")!:s.make("sleeper-attached-card","enhancement",{}));
    enhancement.attachedTo=card.id;attachment=enhancement.id;
    if(approval){
      enhancement.ongoingPromotion={sourceGeneration:enhancement.entryGeneration,hostId:card.id,hostGeneration:card.entryGeneration,controllerSeat:NARN,active:true};
      serviceRestart(s);
    }
  }
  if(independentAftermaths)for(let n=0;n<2;n++)put(s,HUMAN,s.make(`independent-aftermath-${n}`,"aftermath",{},[],"aftermath.won"),"hand");
  const b5=s.engine.state.babylon5Influence;
  declare(s,s.subjectId,restart,target);
  const pair=s.engine.state.conflicts.filter(c=>c.cardInstanceId===s.subjectId);
  expect(pair).toHaveLength(2);
  expect(pair.map(c=>c.type)).toEqual(kind==="owner:1191"?["military","intrigue"]:kind==="owner:1366"?["intrigue","psi"]:["diplomacy","military"]);
  expect(new Set(pair.map(c=>c.lateConflictRootId)).size).toBe(1);
  if(kind==="owner:1191")expect(s.engine.state.babylon5Influence).toBe(b5-1);
  if(victim)for(const c of pair)expect(c.targetCardId).toBe(victim);
  const actual=peer?put(s,HUMAN,peer):undefined;
  if(actual&&peer)actual.marks={...peer.printedMarks};
  if(actual){
    const expected=latePeerPrintedPermission(peer!,pair.map(c=>c.type));
    const candidate=pair.find(c=>s.engine["canParticipate"](actual,c,"support"));
    if(expected!==undefined)expect(!!candidate).toBe(expected);
    if(candidate){action(s,`support:${actual.id}:${candidate.id}`);settle(s,restart,HUMAN);expect(s.engine.state.conflicts.find(c=>c.id===candidate.id)!.commitments.some(e=>e.instanceId===actual.id)).toBe(true);}
    else{const before=structuredClone(s.engine.state.instances);expect(chooseAction(s.engine,HUMAN,`support:${actual.id}:${pair[0].id}`).ok).toBe(false);expect(s.engine.state.instances).toEqual(before);}
  }
  if(kind==="owner:1487"){
    const payer=put(s,HUMAN,s.make("late-machine-sacrifice"),"innerCircle");
    const option=`machine-sacrifice:${pair[0].id}:${payer.id}:${payer.entryGeneration}`;
    action(s,option);settle(s,restart);
    expect(s.engine.state.instances[payer.id].zone).toBe("discard");
    expect(s.engine["lateConflictMachineActions"](NARN)).toEqual([]);
    expect(s.engine["conflictStrength"](s.engine.state.conflicts.find(c=>c.id===pair[0].id)!).support).toBeGreaterThanOrEqual(5);
  }
  for(const [index,c]of pair.entries()){
    const body=put(s,HUMAN,s.make(`late-${c.type}-support`,c.type==="military"?"fleet":"character",{[c.type]:loseFirst&&index===0||loseSecond&&index===1?1:100}));
    action(s,`support:${body.id}:${c.id}`);settle(s,restart,HUMAN);
  }
  if(loseFirst||loseSecond){
    const selected=pair[loseSecond?1:0];
    const opposing=put(s,NARN,s.make("late-real-opposition",selected.type==="military"?"fleet":"character",{[selected.type]:200}));
    action(s,`${kind==="owner:1487"?"support":"oppose"}:${opposing.id}:${selected.id}`,NARN);settle(s,restart,NARN);
  }
  const before=s.seat.influenceRating,other=s.other.influenceRating;
  const windows=finish(s,restart,independentAftermaths);
  expect(windows.size).toBe(2);
  if(independentAftermaths){
    const plays=s.engine.state.aftermathPlays.filter(play=>s.catalog.get(play.definitionId)?.behaviorRefsByRuleset["published-original-v1"]==="aftermath.won");
    expect(plays).toHaveLength(2);
    expect(new Set(plays.map(play=>play.conflictId)).size).toBe(2);
  }
  if(kind==="owner:1191")expect(s.other.influenceRating).toBe(other-(loseFirst?0:1));
  if(kind==="owner:1366"){
    const current=s.engine.state.instances[victim!];
    expect(current.zone).toBe(loseFirst||loseSecond?"innerCircle":neutralizedTarget?"discard":"support");
    if(!neutralizedTarget){
      expect(current.controllerSeat).toBe(loseFirst||loseSecond?NARN:HUMAN);
      expect(current.entryGeneration).toBe(targetGeneration);
      expect(current.marks.destiny).toBe(2);
      expect(current.normalDamage).toBe(1);
      expect(current.severeDamage).toBe(1);
      expect(s.engine.state.instances[attachment!].attachedTo).toBe(victim);
      expect(s.engine.state.instances[attachment!].zone).toBe("support");
      if(approval)expect(s.engine.state.instances[attachment!].ongoingPromotion?.active).toBe(false);
    }else expect(s.engine.state.instances[attachment!].zone).toBe("discard");
  }
  if(kind==="owner:1487"){
    expect(s.seat.influenceRating-before).toBe((loseFirst||loseSecond?0:3)+(independentAftermaths?2:0));
    expect(s.engine.state.babylon5Influence).toBe(b5+(loseFirst||loseSecond?3:0));
  }
  expect(s.subject.zone).toBe("discard");
  return s;
}
export function probeLateConflict(d:CardDefinition,peer?:CardDefinition){return nativeLateConflict(lateConflictSetup(d.id,peer),false,peer);}
export function propertyLateConflict(d:CardDefinition){
  const s=lateConflictSetup(d.id),before=s.engine.snapshot();
  nativeLateConflict(s);
  const after={state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)};
  s.engine.restore(before);nativeLateConflict(s);
  expect({state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)}).toEqual(after);
  serviceRestart(s);expect(s.engine.project(HUMAN)).toEqual(after.h);
}
export function nativeLateConflict(s:ServiceSetup,restart=false,peer?:CardDefinition,steal=false,presidentLeaves=false,canceledMilitaryHistory=false):ServiceSetup {
  if(["owner:1191","owner:1366","owner:1487"].includes(s.definition.id))return nativeLateDual(s,restart,peer);
  let target:string|undefined;
  let president:ReturnType<typeof put>|undefined;
  if(s.definition.id==="owner:29"){
    s.seat.homeFaction=true;
    target=put(s,steal?HUMAN:NARN,s.make("legitimacy-human-target")).id;
    const invalid=put(s,NARN,{...s.make("legitimacy-narn-target"),printedRace:"Narn"});
    expect(s.engine["lateConflictTarget"](HUMAN,s.engine["behavior"](s.subject)!.conflict!,invalid.id)).toBe(false);
  }
  if(s.definition.id==="owner:458"){
    s.engine.state.isa={exists:true,founderSeat:HUMAN,members:[HUMAN,NARN]};
    expect(s.engine["lateConflictAdmission"](HUMAN,s.subject)).toBe(false);
    const history=s.engine["addConflict"]({origin:"card",initiatorSeat:NARN,type:"military",status:"resolved",cardInstanceId:null,behaviorId:"conflict.military",faceDown:false,resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0});
    history.initiatedTurn=s.engine.state.turn-1;history.initiatedType="military";
    if(canceledMilitaryHistory){
      history.status="canceled";history.declaredTurn=s.engine.state.turn-1;
      delete history.initiatedTurn;
      expect(s.engine["lateConflictAdmission"](HUMAN,s.subject)).toBe(false);
      history.initiatedTurn=s.engine.state.turn-1;
      expect(s.engine["lateConflictAdmission"](HUMAN,s.subject)).toBe(true);
    }
    s.other.unrest=2;s.engine.state.tensions["Human->Narn"]=0;target="Narn";
  }
  if(s.definition.id==="owner:1572"){
    s.engine.state.isa={exists:true,founderSeat:HUMAN,members:[HUMAN,NARN]};
    president=put(s,HUMAN,s.catalog.get("owner:671")!);
    president.attachedTo=s.seat.ambassadorInstanceId!;
  }
  let c=declare(s,s.subjectId,restart,target);
  if(presidentLeaves){
    s.engine.state.isa.members=[NARN];
    s.engine["reconcileContinuityCards"]();
    expect(s.engine.state.instances[president!.id].zone).toBe("discard");
  }
  const actual=peer?put(s,HUMAN,peer):undefined;
  if(actual&&peer)actual.marks={...peer.printedMarks};
  if(actual){
    const allowed=s.definition.id==="owner:29"?["diplomacy"]:s.definition.id==="owner:458"?["diplomacy","intrigue","leadership","military","psi"]:["diplomacy","intrigue","military"];
    const expected=latePeerPrintedPermission(peer!,allowed);
    if(expected!==undefined)expect(s.engine["canParticipate"](actual,c,"support")).toBe(expected);
    if(s.engine["canParticipate"](actual,c,"support")){
      action(s,`support:${actual.id}:${c.id}`);settle(s,restart,HUMAN);
      expect(c.commitments.some(e=>e.instanceId===actual.id)).toBe(true);
    }else{
      const before=structuredClone(s.engine.state.instances);
      expect(chooseAction(s.engine,HUMAN,`support:${actual.id}:${c.id}`).ok).toBe(false);
      expect(s.engine.state.instances).toEqual(before);
    }
  }
  const ability=s.definition.id==="owner:29"?"diplomacy":"intrigue";
  const body=put(s,HUMAN,s.make("late-single-win","character",{[ability]:100}));
  action(s,`support:${body.id}:${c.id}`);settle(s,restart,HUMAN);
  let theft:string|undefined;
  if(steal){
    s.engine.state.instances[s.other.ambassadorInstanceId!].marks.shadow=3;
    theft=put(s,NARN,s.catalog.get("owner:1544")!,"hand").id;
    const ally=put(s,NARN,s.make("late-victor-support","character",{[ability]:1000}));
    action(s,`support:${ally.id}:${c.id}`,NARN);settle(s,restart,NARN);
  }
  finish(s,restart,false,theft);
  c=s.engine.state.conflicts.find(current=>current.id===c.id)!;
  expect(c.won).toBe(true);
  if(presidentLeaves){
    expect(s.subject.convertedCardType).toBe("aftermath");
    expect(s.engine.state.instances[president!.id].zone).toBe("discard");
    const unit=put(s,HUMAN,s.make("tyranny-without-president","fleet",{military:7}));
    expect(currentAbility(s.engine.state,unit,s.catalog.get(unit.definitionId)!,"military",s.catalog)).toBe(8);
    const power=powerOf(s.seat,s.engine.state,s.catalog);
    s.engine.state.isa.members=[];
    expect(power-powerOf(s.seat,s.engine.state,s.catalog)).toBe(1);
    s.engine.state.isa.members=[NARN];
    nativeLateVote(s,restart,1,HUMAN);
    return s;
  }
  if(steal){
    expect(s.subject.controllerSeat).toBe(NARN);
    expect(s.subject.convertedCardType).toBe("aftermath");
    if(s.definition.id==="owner:29"){
      expect(s.subject.designatedPlayer?.seatId).toBe(NARN);
      nativeLateVote(s,restart,2,NARN);
      const transferred=s.engine.state.operations.find(op=>op.kind==="lateConflictAftermath"&&op.seatId===NARN)!;
      s.engine["reverseBenefit"](transferred);
      expect(s.subject.controllerSeat).toBe(HUMAN);
      expect(s.subject.designatedPlayer).toBeUndefined();
      nativeLateVote(s,restart,2,[NARN,HUMAN]);
    }
    if(president){
      expect(s.engine.state.instances[president.id].controllerSeat).toBe(NARN);
      expect(s.engine.state.instances[president.id].attachedTo).toBe(s.other.ambassadorInstanceId);
      s.engine["reconcileConditionalEnhancements"]();
      expect(s.engine.state.instances[president.id].attachedTo).toBe(s.other.ambassadorInstanceId);
    }
    return s;
  }
  if(s.definition.id==="owner:29"){
    expect(c.support).toBeGreaterThanOrEqual(200);
    expect(s.subject.convertedCardType).toBe("aftermath");
    expect(s.subject.attachedTo).toBe(target);
    expect(s.engine.state.lateConflictCouncilUsedRaces).toContain("Human");
    expect(s.engine.state.operations.some(op=>op.kind==="lateConflictAftermath"&&op.targetInstanceId===s.subjectId)).toBe(false);
    expect(s.engine["lateConflictTarget"](HUMAN,s.engine["behavior"](s.subject)!.conflict!,target!)).toBe(false);
    nativeLateVote(s,restart,2,NARN);
    nativeLateVote(s,restart,2,NARN,true);
    const ostracized=put(s,HUMAN,s.catalog.get("owner:1048")!);
    ostracized.enhancedFactionSeat=HUMAN;
    nativeLateVote(s,restart,2,NARN,true,"Human");
    expect(s.engine.state.instances[ostracized.id].zone).toBe("discard");
    const citizen=put(s,NARN,s.catalog.get("owner:235")!);
    citizen.faceDown=false;
    const order:string[]=[];
    s.engine.state.voteRound={id:"legitimacy-ban-check",kind:"council",phase:"before",yesAmbassadors:[]};
    s.engine["lateConflictExtraBallots"](order);
    expect(order).not.toContain(target);
  }
  if(s.definition.id==="owner:458"){
    expect(s.other.unrest).toBe(3);
    expect(s.engine.state.tensions["Human->Narn"]).toBe(1);
    const sanction=s.engine.state.lateConflictSanctions!.find(e=>e.seat===NARN)!;
    expect(sanction.untilTurn).toBe(s.engine.state.turn+3);
    const military=put(s,NARN,s.make("mercy-zero-military","fleet",{military:0}),"hand"),paid=s.other.appliedInfluence;
    expect(chooseAction(s.engine,NARN,`sponsor:${military.id}`).ok).toBe(false);
    expect(s.other.appliedInfluence).toBe(paid);
    expect(military.zone).toBe("hand");
    expect(s.engine["responseMilitaryAllowed"](NARN,"military","conflict.military")).toBe(false);
    s.engine.state.turn=sanction.untilTurn+1;
    expect(s.engine["responseMilitaryAllowed"](NARN,"military","conflict.military")).toBe(true);
    expect(s.subject.zone).toBe("discard");
  }
  if(s.definition.id==="owner:1572"){
    expect(s.subject.convertedCardType).toBe("aftermath");
    expect(s.subject.convertedSubtypes).toContain("Global");
    expect(s.engine.state.instances[president!.id].attachedTo).toBe(s.seat.ambassadorInstanceId);
    const unit=put(s,HUMAN,s.make("tyranny-zero-and-positive","fleet",{military:7,psi:0}));
    expect(currentAbility(s.engine.state,unit,s.catalog.get(unit.definitionId)!,"military",s.catalog)).toBe(8);
    expect(currentAbility(s.engine.state,unit,s.catalog.get(unit.definitionId)!,"psi",s.catalog)).toBe(0);
    const power=powerOf(s.seat,s.engine.state,s.catalog);
    s.engine.state.isa.members=[HUMAN];
    expect(power-powerOf(s.seat,s.engine.state,s.catalog)).toBe(1);
    s.engine.state.isa.members=[HUMAN,NARN];
    expect(s.engine["canRotateCard"](unit,HUMAN)).toBe(true);
    expect(s.engine["canRotateCard"](unit,NARN)).toBe(false);
    s.engine["removeInstance"](s.engine.state.instances[president!.id],"discard");
    expect(s.engine.state.instances[president!.id].zone).toBe("support");
    nativeLateVote(s,restart,2,HUMAN);
  }
  return s;
}
function nativeLateVote(s:ServiceSetup,restart:boolean,count:number,chooser:string|readonly string[],structured=false,forcedRace?:string):void {
  s.engine.state.phase="action";s.engine.state.pending=null;s.engine.state.passMarks=[];
  s.engine["promptAction"](false);
  const event=put(s,HUMAN,s.make(`late-vote-event-${structured}-${forcedRace??"ordinary"}`,"event",{},[],forcedRace?"event.invent-the-future":structured?"event.machiavellian-politics":"event.call-vote"),"hand");
  if(forcedRace){s.engine.state.shadowInfluence=10;s.engine.state.vorlonInfluence=10;}
  action(s,`play:${event.id}`);
  let ballots=0,forcedBallots=0;
  const ballotIds=new Set<string>();
  for(let n=0;n<40;n++){
    const p=s.engine.snapshot().pending;
    if(!p||p.resume.flow==="action")break;
    if(p.resume.flow==="vote"){
      for(const id of p.resume.order as string[])ballotIds.add(id);
      expect(p.chooserSeat).toBe(typeof chooser==="string"?chooser:chooser[ballots]);
      const ballotId=(p.resume.order as string[])[Number(p.resume.index)],host=s.engine.state.instances[ballotId];
      const representedRace=host?s.engine["race"](host):s.engine.state.factions.find(seat=>seat.seatId===p.resume.ballotSeat)!.race;
      if(forcedRace&&representedRace===forcedRace){
        expect(p.options.map(option=>option.id)).toEqual(["abstain"]);forcedBallots++;pick(s,"abstain",restart);
      }else pick(s,"yes",restart);
      ballots++;
    }else pick(s,p.options.find(o=>o.id==="decline")?.id??p.options[0].id,restart);
  }
  expect(ballotIds.size).toBe(count);
  if(forcedRace){
    // A sole mandatory abstention is normally applied by the native auto-option path.
    expect(ballots+1-forcedBallots).toBe(count);
    // Invent the Future reduces both pools once per actual yes vote.
    expect(s.engine.state.shadowInfluence).toBe(10-(count-1));
    expect(s.engine.state.vorlonInfluence).toBe(10-(count-1));
  }else expect(ballots).toBe(count);
}
export function nativeLateCancelled(id:string,restart=false):ServiceSetup {
  const s=lateConflictSetup(id);
  let target:string|undefined;
  if(id==="owner:1191"){s.engine.state.tensions["Human->Narn"]=3;target="Narn";}
  if(id==="owner:1366")target=put(s,NARN,s.make("canceled-sleeper-target"),"innerCircle").id;
  declare(s,s.subjectId,restart,target);
  const pair=s.engine.state.conflicts.filter(c=>c.cardInstanceId===s.subjectId),canceledId=pair[0].id,remainingId=pair[1].id;
  const event=put(s,HUMAN,s.make("late-single-cancellation","event",{},[],"event.cancel-conflict"),"hand");
  action(s,`play:${event.id}`);settle(s,restart,canceledId);
  expect(s.engine.state.conflicts.find(c=>c.id===canceledId)!.status).toBe("canceled");
  expect(s.engine.state.conflicts.find(c=>c.id===remainingId)!.status).toBe("initiated");
  expect(s.subject.zone).toBe("support");
  const remaining=s.engine.state.conflicts.find(c=>c.id===remainingId)!;
  const body=put(s,HUMAN,s.make("late-uncanceled-support",remaining.type==="military"?"fleet":"character",{[remaining.type]:100}));
  action(s,`support:${body.id}:${remaining.id}`);settle(s,restart,HUMAN);
  const rating=s.seat.influenceRating,b5=s.engine.state.babylon5Influence,other=s.other.influenceRating;
  finish(s,restart);
  expect(s.engine.state.conflicts.find(c=>c.id===remainingId)!.won).toBe(true);
  expect(s.subject.zone).toBe("discard");
  if(id==="owner:1487"){
    expect(s.seat.influenceRating).toBe(rating);
    expect(s.engine.state.babylon5Influence).toBe(b5+3);
  }
  if(id==="owner:1366")expect(s.engine.state.instances[target!].zone).toBe("innerCircle");
  if(id==="owner:1191")expect(s.other.influenceRating).toBe(other);
  return s;
}
export function nativeLateEntryLifetime(restart=false):void {
  const s=nativeLateConflict(lateConflictSetup("owner:1572"),restart);
  const old=s.engine.state.instances[s.subject.linkedInstanceId!]!;
  expect(s.engine["lateConflictLockedPresident"](old)).toBe(true);
  s.subject.suppressed=true;
  expect(s.engine["lateConflictLockedPresident"](old)).toBe(false);
  s.engine["removeInstance"](old,"discard");
  s.engine["moveZone"](old,"support");
  old.attachedTo=s.other.ambassadorInstanceId!;old.controllerSeat=NARN;
  s.subject.suppressed=false;
  s.engine["reconcileConditionalEnhancements"]();
  expect(s.engine["lateConflictLockedPresident"](old)).toBe(false);
  expect(old.attachedTo).toBe(s.other.ambassadorInstanceId);
  expect(old.controllerSeat).toBe(NARN);
}
export function nativeLateSanctionReversal(restart=false):void {
  const s=nativeLateConflict(lateConflictSetup("owner:458"),restart);
  const entry=s.engine.state.operations.find(op=>op.kind==="lateConflictSanction")!;
  expect(entry).toBeTruthy();
  s.engine.state.turn=entry.effectTurn!;
  expect(s.engine["responseMilitaryAllowed"](NARN,"military","conflict.military")).toBe(false);
  expect(s.engine.state.lateConflictSanctions!.some(rule=>rule.id===entry.ruleEffectId)).toBe(true);
  s.engine["reverseBenefit"](entry);
  expect(s.engine.state.lateConflictSanctions!.some(rule=>rule.id===entry.ruleEffectId)).toBe(false);
  expect(s.engine["responseMilitaryAllowed"](NARN,"military","conflict.military")).toBe(true);
  const before=structuredClone(s.engine.state.lateConflictSanctions);
  s.engine["reverseBenefit"](entry);
  expect(s.engine.state.lateConflictSanctions).toEqual(before);
}
export function nativeLateAdmissionRejected(id:string,restart=false):void {
  const s=lateConflictSetup(id);
  if(id==="owner:1487"){
    s.seat.race="Minbari";
    put(s,HUMAN,s.catalog.get("owner:602")!);
  }
  if(restart)serviceRestart(s);
  s.engine.state.pending=null;s.engine.state.phase="conflict";s.engine.state.substep="declare";s.engine.state.cursor=0;
  delete s.engine.state.reactionPresidentConflictSeat;
  for(const faction of s.engine.state.factions)faction.conflictDeclared=false;
  s.engine["promptConflict"]();
  const p=s.engine.snapshot().pending!;
  expect(p.options.some(option=>option.id===`declare:${s.subjectId}`)).toBe(false);
  const before={instances:structuredClone(s.engine.state.instances),applied:s.seat.appliedInfluence,b5:s.engine.state.babylon5Influence};
  const result=s.engine.apply(HUMAN,{matchId:s.engine.state.matchId,commandId:`late-rejected-${id}-${restart}`,expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:[`declare:${s.subjectId}`]}});
  expect(result.ok).toBe(false);
  expect({instances:s.engine.state.instances,applied:s.seat.appliedInfluence,b5:s.engine.state.babylon5Influence}).toEqual(before);
  expect(s.engine.state.conflicts).toHaveLength(0);
}
export function nativeLateMachineTie(restart=false):void {
  const s=lateConflictSetup("owner:1487");
  declare(s,s.subjectId,restart);
  const pair=s.engine.state.conflicts.filter(c=>c.cardInstanceId===s.subjectId);
  for(const actor of [HUMAN,NARN]){
    const body=put(s,actor,s.make(`machine-tie-${actor}`,"character",{diplomacy:10}));
    action(s,`support:${body.id}:${pair[0].id}`,actor);settle(s,restart,actor);
  }
  const fleet=put(s,HUMAN,s.make("machine-unique-military","fleet",{military:10}));
  action(s,`support:${fleet.id}:${pair[1].id}`);settle(s,restart,HUMAN);
  const b5=s.engine.state.babylon5Influence,rating=s.seat.influenceRating;
  expect(finish(s,restart).size).toBe(2);
  const diplomacy=s.engine.state.conflicts.find(c=>c.id===pair[0].id)!;
  expect(diplomacy.sides[HUMAN]).toBe(10);
  expect(diplomacy.sides[NARN]).toBe(10);
  expect(s.engine.state.babylon5Influence).toBe(b5+3);
  expect(s.seat.influenceRating).toBe(rating);
  expect(s.subject.zone).toBe("discard");
}
export function nativeLateOrderedCancellation(restart=false):void {
  const s=lateConflictSetup("owner:1487");
  const third=put(s,NARN,s.make("machine-interleaved-conflict","conflict",{},[],"conflict.diplomacy"),"hand");
  s.engine.state.pending=null;s.engine.state.phase="conflict";s.engine.state.substep="declare";s.engine.state.cursor=0;
  delete s.engine.state.reactionPresidentConflictSeat;
  for(const faction of s.engine.state.factions)faction.conflictDeclared=false;
  s.engine["promptConflict"]();
  for(let n=0;n<60&&String(s.engine.state.phase)!=="action";n++){
    const p=s.engine.snapshot().pending!;
    const declaration=p.options.find(option=>option.id===`declare:${s.subjectId}`||option.id===`declare:${third.id}`);
    pick(s,declaration?.id??p.options.find(option=>option.id==="decline"||option.id==="pass")?.id??p.options[0].id,restart);
  }
  const pair=s.engine.state.conflicts.filter(c=>c.cardInstanceId===s.subjectId),middle=s.engine.state.conflicts.find(c=>c.cardInstanceId===third.id)!;
  expect(pair).toHaveLength(2);expect(middle).toBeTruthy();
  for(const [c,actor] of [[pair[0],HUMAN],[middle,NARN]] as const){
    const unit=put(s,actor,s.make(`late-ordered-${c.id}`,"character",{diplomacy:10}));
    action(s,`support:${unit.id}:${c.id}`,actor);settle(s,restart,actor);
  }
  s.host.marks.vorlon=1;
  const ordering=put(s,HUMAN,s.make("machine-ordering-event","event",{},[],"event.directing-events"),"hand");
  action(s,`play:${ordering.id}`);
  const desired=[pair[0].id,middle.id,pair[1].id];
  for(const id of desired)if(s.engine.snapshot().pending?.resume.flow==="event-conflict-order")pick(s,id,restart);
  settle(s,restart);
  expect(s.engine.state.conflictOrderEffects!.at(-1)!.conflictIds).toEqual(desired);
  const cancel=put(s,NARN,s.make("machine-late-cancel-aftermath","aftermath",{},[],"fixture.late-conflict.cancel-other"),"hand");
  const b5=s.engine.state.babylon5Influence;
  let played=false;
  s.engine.state.passMarks=[];s.engine.state.cursor=0;s.engine["promptAction"](false);
  for(let n=0;n<160;n++){
    const p=s.engine.snapshot().pending;
    if(!p||!["action","resolution"].includes(s.engine.state.phase))break;
    if(p.resume.flow==="action"){action(s,"pass",p.chooserSeat);continue;}
    if(p.kind==="aftermath"&&s.engine["currentResolving"]()?.id===middle.id&&p.chooserSeat===NARN&&!played){
      expect(s.subject.zone).toBe("support");
      pick(s,`aftermath:${cancel.id}`,restart);played=true;
      expect(s.engine.state.conflicts.find(c=>c.id===pair[1].id)!.status).toBe("canceled");
      expect(s.subject.zone).toBe("discard");
      continue;
    }
    pick(s,p.options.find(option=>option.id==="decline"||option.id==="pass")?.id??p.options[0].id,restart);
  }
  expect(played).toBe(true);
  expect(s.engine.state.babylon5Influence).toBe(b5+3);
  expect(s.subject.zone).toBe("discard");
}
export function nativeLateSourceReentry(restart=false,machine=false):void {
  const s=lateConflictSetup(machine?"owner:1487":"owner:1191");
  s.engine.state.tensions["Human->Narn"]=3;
  declare(s,s.subjectId,restart,"Narn");
  const old=s.engine.state.conflicts.filter(c=>c.cardInstanceId===s.subjectId),oldGeneration=s.subject.entryGeneration;
  const discarded=old[machine?1:0],survivor=old[machine?0:1];
  if(machine){
    const payer=put(s,HUMAN,s.make("machine-first-before-departure"),"innerCircle");
    action(s,`machine-sacrifice:${survivor.id}:${payer.id}:${payer.entryGeneration}`);settle(s,restart);
    expect(s.engine.state.instances[payer.id].zone).toBe("discard");
  }
  s.host.marks.vorlon=3;
  const discard=put(s,HUMAN,s.make("dual-source-discard","event",{},[],"event.you-are-not-ready"),"hand");
  action(s,`play:${discard.id}`);settle(s,restart,discarded.id);
  expect(s.subject.zone).toBe("discard");
  expect(s.engine.state.conflicts.find(c=>c.id===survivor.id)!.status).toBe("initiated");
  const returning=put(s,HUMAN,s.make("dual-source-return","event",{},[],"fixture.late-conflict.return-source"),"hand");
  action(s,`play:${returning.id}`);settle(s,restart);
  expect(s.subject.zone).toBe("hand");
  if(machine){
    const payer=put(s,HUMAN,s.make("machine-forbidden-second-first"),"innerCircle");
    const option=`machine-sacrifice:${survivor.id}:${payer.id}:${payer.entryGeneration}`;
    expect(s.engine["lateConflictMachineActions"](HUMAN).some(action=>action.id===option)).toBe(false);
    expect(chooseAction(s.engine,HUMAN,option).ok).toBe(false);
    expect(s.engine.state.instances[payer.id].zone).toBe("innerCircle");
    // Unique forbids a second Machine entry, but its surviving conflict continues.
    const unit=put(s,HUMAN,s.make("machine-surviving-diplomacy","character",{diplomacy:10}));
    action(s,`support:${unit.id}:${survivor.id}`);settle(s,restart,HUMAN);
    const b5=s.engine.state.babylon5Influence;
    expect(finish(s,restart).size).toBe(1);
    expect(s.engine.state.conflicts.find(c=>c.id===survivor.id)!.sides[HUMAN]).toBe(15);
    expect(s.engine.state.babylon5Influence).toBe(b5+3);
    expect(s.subject.zone).toBe("hand");
    return;
  }
  declare(s,s.subjectId,restart,"Narn");
  const fresh=s.engine.state.conflicts.filter(c=>c.cardInstanceId===s.subjectId&&!old.some(previous=>previous.id===c.id));
  expect(fresh).toHaveLength(2);
  const newGeneration=s.subject.entryGeneration;
  expect(newGeneration).toBeGreaterThan(oldGeneration);
  const desired=[survivor.id,...fresh.map(c=>c.id)];
  for(const id of desired){
    const c=s.engine.state.conflicts.find(c=>c.id===id)!;
    const unit=put(s,HUMAN,s.make(`source-generation-${id}`,c.type==="military"?"fleet":"character",{[c.type]:10}));
    action(s,`support:${unit.id}:${id}`);settle(s,restart,HUMAN);
  }
  const ordering=put(s,HUMAN,s.make("source-generation-order","event",{},[],"event.directing-events"),"hand");
  action(s,`play:${ordering.id}`);
  for(const id of desired)if(s.engine.snapshot().pending?.resume.flow==="event-conflict-order")pick(s,id,restart);
  settle(s,restart);
  expect(s.engine.state.conflictOrderEffects!.at(-1)!.conflictIds).toEqual(desired);
  let observed=false;
  s.engine.state.passMarks=[];s.engine.state.cursor=0;s.engine["promptAction"](false);
  for(let n=0;n<160;n++){
    const p=s.engine.snapshot().pending;
    if(!p||!["action","resolution"].includes(s.engine.state.phase))break;
    if(p.resume.flow==="action"){action(s,"pass",p.chooserSeat);continue;}
    if(p.kind==="aftermath"&&s.engine["currentResolving"]()?.id===fresh[0].id){
      observed=true;
      expect(s.engine.state.conflicts.find(c=>c.id===survivor.id)!.status).toBe("resolved");
      expect(s.subject.zone).toBe("support");
      expect(s.subject.entryGeneration).toBe(newGeneration);
    }
    pick(s,p.options.find(option=>option.id==="decline"||option.id==="pass")?.id??p.options[0].id,restart);
  }
  expect(observed).toBe(true);
  expect(s.subject.zone).toBe("discard");
  // Ordinary removeInstance cleanup closes the current entry exactly once.
  expect(s.subject.entryGeneration).toBe(newGeneration+1);
}
