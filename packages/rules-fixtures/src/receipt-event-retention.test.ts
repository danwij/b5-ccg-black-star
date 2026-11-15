import {afterEach,describe,expect,it,vi} from "vitest";
import type {PublicEvent} from "@b5/rules-api";
import * as receipts from "../../engine-kernel/src/receipt-events";
import {cloneCommandCheckpoint} from "../../engine-kernel/src/command-checkpoint";
import {Engine} from "@b5/engine-kernel";
import {HUMAN,NARN,startAction} from "./helpers";

afterEach(()=>vi.restoreAllMocks());
const event=(sequence:number,data:Record<string,unknown>={visibility:"public"}):PublicEvent=>({sequence,type:"public",summary:"event",data});
describe("receipt event ownership",()=>{
 it("reuses complete equal records but preserves changed audience, values and own properties",()=>{
  const old=event(1,{visibility:"chooser",nested:{ids:["private"]}}),copy=structuredClone(old);
  expect(receipts.receiptEvents([copy],[old])[0]).toBe(old);
  for(const changed of [{...copy,seatId:NARN},{...copy,summary:"different"},{...copy,type:"chooser"},{...copy,data:{visibility:"public",nested:{ids:["private"]}}},{...copy,extra:undefined}])expect(receipts.receiptEvents([changed],[old])[0]).toBe(changed);
  const changed=structuredClone(copy);(changed.data!.nested as {ids:string[]}).ids.push("new");expect(receipts.receiptEvents([changed],[old])[0]).toBe(changed);
 });
 it("bounds the reuse window and leaves unusual/deep data separate",()=>{
  const log=Array.from({length:20},(_,i)=>event(i));expect(receipts.receiptEvents(log)).toEqual(log.slice(-8));
  const a=event(1,{x:new Date(1)}),b=event(1,{x:new Date(2)});expect(receipts.receiptEvents([b],[a])[0]).toBe(b);
  const cyclic:any={};cyclic.self=cyclic;const first=event(1,cyclic),second=structuredClone(first);expect(receipts.receiptEvents([second],[first])[0]).toBe(second);
  expect(receipts.receiptEvents([event(1,{x:undefined})],[event(1,{})])[0].data).toHaveProperty("x");
 });
 it("keeps mutable log, checkpoint and public snapshots isolated",()=>{
  const e=startAction(),before=e.snapshot(),copy=cloneCommandCheckpoint(e.state);copy.events[0].summary="mutated rollback copy";expect(e.snapshot()).toEqual(before);
  const previous=[event(1,{visibility:"chooser",nested:{value:"secret"}})],live=structuredClone(previous),published=receipts.receiptEvents(live,previous);
  live[0].summary="new log value";(live[0].data!.nested as {value:string}).value="changed";expect(published).toEqual(previous);
 });
 it("matches original receipt values, state and all views across failures, retries and restore",()=>{
  const setup=startAction(),initial=setup.snapshot();
  const run=(original:boolean)=>{
   const spy=original?vi.spyOn(receipts,"receiptEvents").mockImplementation(log=>log.slice(-8)):undefined;
   try{const e=new Engine(initial.matchId,initial.manifest,[],1,setup["deps"],initial),trace:unknown[]=[];e["executeCommandBody"]=(_actor,command)=>{
    if(command.args.append)e["log"]("chooser","private retained-event identity",HUMAN);
    return null;
   };
   let serial=0;const apply=(append:boolean,stale=false)=>{const command={matchId:e.state.matchId,commandId:`retention-${serial++}`,expectedVersion:e.state.version-(stale?1:0),kind:"submitChoice",args:{append}};
    const result=e.apply(HUMAN,command);expect(e.apply(HUMAN,command)).toBe(result);trace.push({result,state:e.snapshot(),views:[e.project(HUMAN),e.project(NARN),e.project("spectator")]});
    expect(JSON.stringify(e.project(NARN).log)).not.toContain("private retained-event identity");expect(JSON.stringify(e.project("spectator").log)).not.toContain("private retained-event identity");};
   for(let i=0;i<30;i++){apply(i%3===0);apply(false,true);apply(false);}
   const unique=new Set(Object.values(e.state.receipts).flatMap(r=>r.events)).size;
   const snapshot=e.snapshot();e.restore(JSON.parse(JSON.stringify(snapshot)));snapshot.events[0].summary="external edit";apply(false);apply(true);
   return {trace,unique};
   }finally{spy?.mockRestore();}
  };
  const original=run(true),candidate=run(false);expect(candidate.trace).toEqual(original.trace);expect(candidate.unique).toBeLessThan(original.unique);
 });
});
