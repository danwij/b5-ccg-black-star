import {describe,expect,it} from "vitest";
import {type Engine} from "@b5/engine-kernel";
import {powerOf,withProjectionStatCache,withoutProjectionStatCache} from "../../engine-kernel/src/stats";
import {HUMAN,NARN,newEngine,startAction} from "./helpers";
import {injectCard} from "./card-matrix/inject";
function printing(e:Engine,id:string){const d=[...e["deps"].catalog.values()].find(d=>d.behaviorRefsByRuleset[e.state.manifest.rulesetId]===id);expect(d,id).toBeDefined();return d!;}
function table(){const e=newEngine(),seat=e.state.factions.find(f=>f.seatId===HUMAN)!;seat.influenceRating=12;seat.powerBonus=3;seat.unrest=4;return {e,seat,catalog:e["deps"].catalog};}
describe("power source reuse and recipient boundaries",()=>{
 it("retains active, neutralized, suppressed and off-board penalty semantics",()=>{
  const {e,seat,catalog}=table(),source=injectCard(e,HUMAN,printing(e,"enhancement.guerillas"),"hand"),read=()=>powerOf(seat,e.state,catalog);
  expect(read()).toBe(15);source.zone="support";source.faceDown=false;expect(read()).toBe(12);
  source.neutralized=true;expect(read()).toBe(12);source.suppressed=true;expect(read()).toBe(15);source.suppressed=false;
  source.zone="removed";expect(read()).toBe(15);
 });
 it("refreshes agenda power after scope suspension, source entry and visibility changes",()=>{
  const {e,seat,catalog}=table(),source=injectCard(e,HUMAN,printing(e,"agenda.peace-in-our-time"),"agenda");e.state.babylon5Influence=10;
  expect(powerOf(seat,e.state,catalog)).toBe(18);
  withProjectionStatCache(e.state,catalog,()=>{expect(powerOf(seat,e.state,catalog)).toBe(18);withoutProjectionStatCache(e.state,()=>{source.faceDown=true;});expect(powerOf(seat,e.state,catalog)).toBe(15);});
  source.faceDown=false;source.neutralized=true;expect(powerOf(seat,e.state,catalog)).toBe(15);source.neutralized=false;source.entryGeneration++;expect(powerOf(seat,e.state,catalog)).toBe(18);
 });
 it("retains neutralized duplicate agendas and live attached suppression",()=>{
  const {e,seat,catalog}=table();e.state.babylon5Influence=9;const d=printing(e,"agenda.peace-in-our-time"),agenda=injectCard(e,HUMAN,d,"agenda"),duplicate=injectCard(e,NARN,d,"agenda");duplicate.neutralized=true;
  injectCard(e,HUMAN,printing(e,"enhancement.zero-sum-game"),"support");expect(powerOf(seat,e.state,catalog)).toBe(15);
  duplicate.zone="hand";expect(powerOf(seat,e.state,catalog)).toBe(18);
  const suppressor=injectCard(e,NARN,printing(e,"aftermath.foiled-scheme"),"support");suppressor.attachedTo=agenda.id;expect(powerOf(seat,e.state,catalog)).toBe(15);
  suppressor.suppressed=true;expect(powerOf(seat,e.state,catalog)).toBe(18);
 });
 it("shares only structural reads during recursive leader matching",()=>{
  const {e,seat,catalog}=table(),other=e.state.factions.find(f=>f.seatId===NARN)!;seat.powerBonus=0;other.influenceRating=14;
  injectCard(e,HUMAN,printing(e,"agenda.strength-in-adversity"),"agenda");const rows:Array<{label:string;amount:number}>=[];
  expect(powerOf(seat,e.state,catalog,false,rows)).toBe(14);expect(rows.reduce((sum,r)=>sum+r.amount,0)).toBe(14);
  other.influenceRating=20;expect(powerOf(seat,e.state,catalog)).toBe(12);
 });
 it("keeps hands and unrevealed agendas private after other-seat power and projection reads",()=>{
  const e=startAction(),catalog=e["deps"].catalog,agenda=injectCard(e,NARN,printing(e,"agenda.peace-in-our-time"),"agenda");agenda.faceDown=true;
  const hand=Object.values(e.state.instances).find(c=>c.zone==="hand"&&c.ownerSeat===NARN)!;
  const before={human:e.project(HUMAN),spectator:e.project("spectator")};
  hand.definitionId=hand.definitionId==="fixture.event.gain-one"?"fixture.event.power":"fixture.event.gain-one";agenda.definitionId=printing(e,"agenda.hope-of-peace").id;
  const state=e.snapshot();withProjectionStatCache(e.state,catalog,()=>{
   for(const seat of e.state.factions)powerOf(seat,e.state,catalog);const owner=e.project(NARN);expect(owner.hand.find(c=>c.viewRef===hand.id)?.definitionId).toBe(hand.definitionId);
   expect(e.project(HUMAN)).toEqual(before.human);expect(e.project("spectator")).toEqual(before.spectator);
   expect(e.project(HUMAN).cards.find(c=>c.viewRef===agenda.secretKey)?.definitionId).toBeUndefined();
  });expect(e.snapshot()).toEqual(state);
 });
});
