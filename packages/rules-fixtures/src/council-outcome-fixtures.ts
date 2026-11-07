import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {factionStatSetup,statPeer} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf,newLeagueEngine} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
export const councilOutcomeIds=["owner:40","owner:604","owner:1073","owner:1385","owner:1425"];
export function councilOutcomeSetup(id:string,counterpart?:CardDefinition){
 const s=factionStatSetup(id);s.seat.race="Human";const enemy=statPeer(s),conflict=conflictFor(s.engine,enemy.id);
 const other=factionOf(s.engine,NARN);other.influenceRating=8;other.appliedInfluence=0;s.engine.state.babylon5Influence=4;s.engine.state.tensions["Human->Narn"]=4;s.engine.state.tensions["Narn->Human"]=2;
 if(counterpart?.primaryType==="conflict") {const c=injectCard(s.engine,HUMAN,counterpart,"support"),b=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.conflict;conflict.cardInstanceId=c.id;conflict.behaviorId=counterpart.behaviorRefsByRuleset["published-original-v1"];conflict.type=b?.conflictType??"diplomacy";conflict.multiSide=b?.multiSide??false;}
 if(counterpart?.primaryType==="character"&&id==="owner:1425"){const amb=injectCard(s.engine,HUMAN,counterpart,"innerCircle");amb.marks={};s.seat.ambassadorInstanceId=amb.id;s.sponsor=amb;}
 if(id==="owner:1385"&&counterpart){for(const seat of [HUMAN,NARN]){const draws=[injectCard(s.engine,seat,counterpart,"deck"),injectCard(s.engine,seat,counterpart,"deck")];s.engine.state.deckOrder[seat]=draws.map(c=>c.id);}}
 if(id==="owner:604"){conflict.initiatorSeat=NARN;conflict.status="resolved";conflict.won=true;s.engine.state.phase="resolution";s.engine.state.substep="aftermath";s.engine.state.resolutionQueue=[conflict.id];s.engine.state.cursor=0;s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;}
 return {...s,other,enemy,conflict};
}
export type CouncilSetup=ReturnType<typeof councilOutcomeSetup>;
export function beginCouncil(s:CouncilSetup){
 if(s.definition.id!=="owner:604"){
  const result=chooseAction(s.engine,HUMAN,`play:${s.subject.id}`);if(!result.ok)return result;
  if(s.engine.state.pending?.resume.flow==="target") {const result=play(s.engine,HUMAN,s.conflict.id);if(!result.ok)return result;}
  return s.engine.state.pending?.resume.flow==="event-rotation-cost"?play(s.engine,HUMAN,s.sponsor.id):result;
 }
 s.engine.state.pending={decisionId:`council-aftermath-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:s.definition.name}],min:1,max:1,resume:{flow:"aftermath"}};
 return play(s.engine,HUMAN,`aftermath:${s.subject.id}`);
}
export function councilChoice(s:CouncilSetup,ids:string[],key?:string){const p=s.engine.state.pending!;return s.engine.apply(p.chooserSeat,{matchId:s.engine.state.matchId,commandId:key??`council-${p.decisionId}-${ids.join("|")}`,expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:ids}});}
export function finishCouncil(s:CouncilSetup,ballots:Record<string,string>={[HUMAN]:"yes",[NARN]:"yes"}){
 for(let i=0;i<30;i++){const p=s.engine.state.pending;if(p?.resume.flow==="council-vote-order")must(councilChoice(s,[p.options[0].id]));else if(p?.resume.flow==="vote")must(councilChoice(s,[ballots[p.chooserSeat]??"abstain"]));else if(p?.resume.flow==="discard-command-order")must(councilChoice(s,[p.options[p.options.length-1].id]));else if(p?.resume.flow==="council-discard")must(councilChoice(s,p.options.slice(0,p.min).map(o=>o.id)));else break;}
 expect(s.engine.state.councilVoteEffect).toBeUndefined();
}
export function probeCouncilOutcome(id:string,counterpart?:CardDefinition){
 const s=councilOutcomeSetup(id,counterpart),draws=Object.fromEntries([HUMAN,NARN].map(seat=>[seat,s.engine.state.deckOrder[seat].slice(0,2)]));
 if(id==="owner:40"&&s.conflict.multiSide){expect(beginCouncil(s).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");return s;}
 const marks=s.sponsor.marks.destiny??0;must(beginCouncil(s));expect(s.engine.state.pending).not.toBeNull();finishCouncil(s);expect(s.subject.zone).toBe("discard");
 if(id==="owner:40"){expect(s.conflict.strengthAdjustments).toEqual(expect.arrayContaining([expect.objectContaining({amount:4,role:"support",sideSeat:HUMAN})]));expect(s.seat.appliedInfluence).toBe(1);}
 if(id==="owner:604"){expect(s.other.influenceRating).toBe(7);expect(s.seat.influenceRating).toBe(51);expect(s.engine.state.babylon5Influence).toBe(5);}
 if(id==="owner:1073"){expect(s.engine.state.tensions["Human->Narn"]).toBe(3);expect(s.engine.state.tensions["Narn->Human"]).toBe(1);}
 if(id==="owner:1385"){expect(s.sponsor.marks.destiny).toBe(marks+1);for(const seat of [HUMAN,NARN])expect(draws[seat].map(id=>s.engine.state.instances[id].zone)).toEqual(["hand","hand"]);}
 if(id==="owner:1425"){expect(s.sponsor.rotated).toBe(true);expect(s.engine.state.babylon5Influence).toBe(7);}
 return s;
}
export {HUMAN,NARN,must,play,statPeer,factionOf,injectCard,chooseAction,conflictFor,newLeagueEngine};
