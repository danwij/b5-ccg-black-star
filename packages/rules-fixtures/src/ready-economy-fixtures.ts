import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {factionStatSetup,statPower} from "./faction-stat-fixtures";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
export const readyEconomyIds=["owner:14","owner:279","owner:712","owner:1554","owner:1555"];
export function readyEconomySetup(id:string,counterpart?:CardDefinition){
 const s=factionStatSetup(id),other=factionOf(s.engine,NARN);
 other.influenceRating=8;other.appliedInfluence=0;s.engine.state.babylon5Influence=4;
 s.engine.state.isa={...s.engine.state.isa,exists:true,members:[HUMAN,NARN],founderSeat:HUMAN};
 s.sponsor.marks.vorlon=1;
 if(counterpart){s.sponsor.marks={};const c=injectCard(s.engine,HUMAN,counterpart,"support");c.marks={vorlon:1};}
 s.engine.state.relations.push({id:"ready-trade",kind:"free-trade",duringCivilWar:false,parties:[HUMAN,NARN]});
 return {...s,other};
}
export type ReadyEconomySetup=ReturnType<typeof readyEconomySetup>;
export function playReadyEconomy(s:ReadyEconomySetup,pass=true,target=NARN){
 must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));
 if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.engine.state.pending.options.find(o=>o.id===`seat:${target}` || o.id===factionOf(s.engine,target).ambassadorInstanceId)!.id));
 for(let n=0;n<20;n++){
  const p=s.engine.state.pending;
  if(p?.resume.flow==="council-vote-order")must(play(s.engine,p.chooserSeat,p.options[0].id));
  else if(p?.resume.flow==="vote")must(play(s.engine,p.chooserSeat,pass?"yes":"no"));
  else break;
 }
 expect(s.subject.zone).toBe("discard");
}
export function nextEconomyReady(s:ReadyEconomySetup){s.engine.state.pending=null;s.engine.state.turn++;s.engine["beginReady"]();}
export function probeReadyEconomy(id:string,counterpart?:CardDefinition){
 const s=readyEconomySetup(id,counterpart),power=statPower(s);playReadyEconomy(s);
 expect(s.seat.temporaryInfluence).toBe(0);
 if(id==="owner:712"){expect(s.engine.state.shadowInfluence).toBe(2);expect(s.engine.state.vorlonInfluence).toBe(2);expect(s.engine.state.babylon5Influence).toBe(5);}
 else {
  nextEconomyReady(s);
  if(id==="owner:14"){expect(s.seat.temporaryInfluence).toBe(3);expect(s.other.temporaryInfluence).toBe(0);expect(statPower(s)).toBe(power);}
  if(id==="owner:279"){expect(s.seat.temporaryInfluence).toBe(4);expect(s.other.temporaryInfluence).toBe(4);expect(statPower(s)).toBe(power);}
  if(id==="owner:1554"){expect(s.other.appliedInfluence).toBe(4);expect(s.seat.appliedInfluence).toBe(0);}
  if(id==="owner:1555"){expect(s.seat.appliedInfluence).toBe(2);expect(s.other.appliedInfluence).toBe(2);}
 }
 return s;
}
