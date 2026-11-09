import {it,expect} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {startAction,HUMAN,factionOf,must,play} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {conflictFor} from "./passive-wave-fixtures";
function setup(intrigueCount:number){
 const engine=startAction(),source=injectCard(engine,HUMAN,catalogMap().get("owner:288")!,"support");
 const conflict=conflictFor(engine,factionOf(engine,HUMAN).ambassadorInstanceId!,"intrigue");conflict.commitments=[];
 engine.state.conflicts=Array.from({length:intrigueCount},(_,i)=>({...structuredClone(conflict),id:`intrigue-${i}`}));
 engine.state.conflicts.push({...structuredClone(conflict),id:"diplomacy",type:"diplomacy"});
 engine.state.phase="action";engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);engine["promptAction"](false);
 return {engine,source};
}
it("Counterintelligence automatically targets the only legal Intrigue conflict",()=>{
 const s=setup(1);must(play(s.engine,HUMAN,`activate:${s.source.id}`));
 expect(s.source.rotated).toBe(true);
 expect(s.engine["participantHalfDamageSeats"](s.engine.state.conflicts[0]!)).toContain(HUMAN);
 expect(s.engine["participantHalfDamageSeats"](s.engine.state.conflicts[1]!)).not.toContain(HUMAN);
 expect(s.engine.state.pending?.kind).not.toBe("target");
});
it("Counterintelligence asks when two Intrigue conflicts are legal",()=>{
 const s=setup(2);must(play(s.engine,HUMAN,`activate:${s.source.id}`));
 expect(s.engine.state.pending?.kind).toBe("target");
 expect(s.engine.state.pending!.options.map(o=>o.id).sort()).toEqual(["intrigue-0","intrigue-1"]);
 must(play(s.engine,HUMAN,"intrigue-1"));
 expect(s.engine["participantHalfDamageSeats"](s.engine.state.conflicts[0]!)).not.toContain(HUMAN);
 expect(s.engine["participantHalfDamageSeats"](s.engine.state.conflicts[1]!)).toContain(HUMAN);
});
it("Counterintelligence is unavailable without a legal Intrigue conflict",()=>{
 const s=setup(0);
 expect(s.engine.project(HUMAN).legalActions.some(o=>o.id===`activate:${s.source.id}`)).toBe(false);
});
