import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {factionStatSetup,statPeer} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
export const controlIds=["owner:881","owner:1004","owner:1166","owner:1520","owner:1650"];
export function controlSetup(id:string,counterpart?:CardDefinition){
 const s=factionStatSetup(id);s.seat.race="Human";
 let host=["owner:1004","owner:1166"].includes(id)?s.sponsor:statPeer(s,"Human","character",8,HUMAN);
 if(counterpart?.primaryType==="character"){host.zone="removed";host=injectCard(s.engine,HUMAN,counterpart,["owner:1004","owner:1166"].includes(id)?"innerCircle":"support");if(["owner:1004","owner:1166"].includes(id))s.seat.ambassadorInstanceId=host.id;}
 const fleet=statPeer(s,"Human","fleet",8,HUMAN),enemy=statPeer(s,"Narn","fleet",8,NARN),conflict=conflictFor(s.engine,enemy.id,id==="owner:881"||id==="owner:1520"?"intrigue":"military");
 conflict.commitments.push({instanceId:host.id,entryGeneration:host.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"intrigue"});
 conflict.commitments.push({instanceId:fleet.id,entryGeneration:fleet.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"military",asAbility:"military"});
 if(counterpart?.primaryType==="conflict")conflict.type=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.conflict?.conflictType??"diplomacy";
 conflict.attacks=[{attackerSeat:NARN,targetSeat:HUMAN,targetType:"fleet"}];conflict.status="resolved";conflict.won=!["owner:1166","owner:1650"].includes(id);conflict.support=5;conflict.opposition=16;
 s.engine.state.phase="resolution";s.engine.state.substep="aftermath";s.engine.state.resolutionQueue=[conflict.id];s.engine.state.cursor=0;s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;
 return {...s,host,fleet,enemy,conflict};
}
export type ControlSetup=ReturnType<typeof controlSetup>;
export function controlPlay(s:ControlSetup){
 s.engine.state.pending={decisionId:`control-play-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:s.definition.name}],min:1,max:1,resume:{flow:"aftermath"}};
 let result=play(s.engine,HUMAN,`aftermath:${s.subject.id}`);if(result.ok && s.engine.state.pending?.resume.flow==="aftermath-target")result=play(s.engine,HUMAN,s.host.id);return result;
}
export function controlAction(s:ControlSetup){s.engine.state.phase="action";s.engine.state.substep="action";s.engine.state.pending=null;s.engine.state.cursor=0;}
export function probeControl(definition:CardDefinition,counterpart?:CardDefinition){
 const s=controlSetup(definition.id,counterpart);
 if(!s.engine["aftermathLegal"](HUMAN,s.subject,s.conflict)){expect(controlPlay(s).ok).toBe(false);return s;}
 must(controlPlay(s));if(definition.id==="owner:1004" && s.engine.state.pending?.resume.flow==="aftermath-attack-mark")must(play(s.engine,HUMAN,`seat:${NARN}`));expect(s.subject.zone).toBe("support");expect(s.subject.attachedTo).toBe(s.host.id);
 if(definition.id==="owner:881"){
  controlAction(s);s.conflict.status="initiated";s.conflict.won=null;s.host.rotated=true;s.conflict.commitments.push({instanceId:s.host.id,entryGeneration:s.host.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"intrigue",asAbility:"intrigue"});
  must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,s.conflict.id));
  expect(s.host.rotated).toBe(false);expect(s.conflict.commitments.some(c=>c.instanceId===s.host.id)).toBe(false);expect(s.subject.rotated).toBe(true);
 }else if(definition.id==="owner:1004"){
  const markTarget=counterpart?.primaryType==="fleet"?injectCard(s.engine,NARN,counterpart,"support"):s.enemy;
  s.engine["reconcileFleetAttackMarks"]();s.engine.state.attackContext={attackerId:s.fleet.id,targetId:markTarget.id,attackerGeneration:s.fleet.entryGeneration,targetGeneration:markTarget.entryGeneration,conflictId:s.conflict.id,actor:HUMAN,attackOption:"attack",attackerRace:"Human",targetRace:"Narn",targetType:"fleet"};expect(s.engine["markTotal"](s.fleet,"strife")).toBe(1);s.engine.state.attackContext=null;expect(s.engine["markTotal"](s.fleet,"strife")).toBe(0);
 }else if(definition.id==="owner:1166"){
  controlAction(s);s.seat.unrest=2;s.engine["promptActionStartPayments"]();must(play(s.engine,HUMAN,"pay"));expect(s.seat.appliedInfluence).toBe(2);expect(s.seat.unrest).toBe(2);
 }else if(definition.id==="owner:1520"){
  expect(s.engine["attachedParticipationAbilities"](s.host,s.conflict)).toEqual(["diplomacy"]);s.subject.suppressed=true;expect(s.engine["attachedParticipationAbilities"](s.host,s.conflict)).toEqual([]);
 }else{
  const turn=s.engine.state.turn,doom=s.engine["markTotal"](s.host,"doom");s.engine.state.turn=turn+1;expect(s.engine["walkaboutRestriction"](s.host)).toBe(true);expect(s.engine["walkaboutRestriction"](s.host,true)).toBe(true);s.engine.state.turn=turn+2;expect(s.engine["walkaboutRestriction"](s.host)).toBe(true);expect(s.engine["walkaboutRestriction"](s.host,true)).toBe(false);s.engine.state.turn=turn+2+doom;expect(s.engine["walkaboutRestriction"](s.host)).toBe(true);s.engine.state.turn=turn+3+doom;expect(s.engine["walkaboutRestriction"](s.host)).toBe(false);
 }
 return s;
}
export {HUMAN,NARN,must,play,factionOf,statPeer,chooseAction,injectCard};
