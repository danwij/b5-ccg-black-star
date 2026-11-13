import {afterEach,describe,expect,it,vi} from "vitest";
import {Engine,type MatchState} from "@b5/engine-kernel";
import * as checkpoints from "../../engine-kernel/src/command-checkpoint";
import {cloneMatchData} from "../../engine-kernel/src/clone-match-data";
import {withPlanningDeadline,PlanningDeadlineExceeded} from "../../engine-kernel/src/planning-deadline";
import {HUMAN,NARN,startAction} from "./helpers";
import {protectionSetup} from "./damage-protection-fixtures";
import {injectCard} from "./card-matrix/inject";

const oracle=(state:MatchState)=>{const copy=cloneMatchData({...state,receipts:{}});copy.receipts={...state.receipts};return copy;};
const wire=<T>(value:T):T=>JSON.parse(JSON.stringify(value));
afterEach(()=>vi.restoreAllMocks());

describe("authoritative command checkpoints",()=>{
 it("matches the old checkpoint while retaining receipt ownership and deep gameplay isolation",()=>{
  const e=startAction(),before=e.snapshot(),copy=checkpoints.cloneCommandCheckpoint(e.state);
  expect(copy).toEqual(oracle(e.state));expect(copy.receipts).not.toBe(e.state.receipts);
  for(const id of Object.keys(e.state.receipts))expect(copy.receipts[id]).toBe(e.state.receipts[id]);
  copy.events[0].summary="changed";copy.events[0].data!.nested={value:1};copy.factions[0].influenceRating++;
  Object.values(copy.instances)[0].marks.destiny=37;copy.deckOrder[HUMAN].reverse();
  expect(e.snapshot()).toEqual(before);
 });

 it("deep-copies mutable operation history and nested continuation checkpoints",()=>{
  const state=startAction().state,child=cloneMatchData(state),operation={id:"old",reversed:false,receipt:{amount:3}};
  Object.assign(state,{operations:[operation],extraFrame:{checkpoint:child,answers:[{optionId:"keep"}]}});
  const copy=checkpoints.cloneCommandCheckpoint(state) as MatchState&{extraFrame:{checkpoint:MatchState;answers:Array<{optionId:string}>}};
  expect(copy).toEqual(oracle(state));(copy.operations[0] as any).receipt.amount=99;copy.operations[0].reversed=true;
  copy.extraFrame.checkpoint.events[0].summary="branch";copy.extraFrame.answers[0].optionId="other";
  expect(operation).toEqual({id:"old",reversed:false,receipt:{amount:3}});expect(child.events[0].summary).not.toBe("branch");
 });

 it("preserves aliases, cycles, sparse arrays, null-prototype records and unusual scalars",()=>{
  const state=startAction().state,shared={value:undefined,nan:NaN,negativeZero:-0,infinity:Infinity},sparse:any[]=new Array(5);
  sparse[3]=shared;(sparse as any).note=shared;
  const extra:any={one:shared,two:shared,sparse,record:Object.assign(Object.create(null),{x:1})};extra.self=extra;
  (state as any).extra=extra;
  const copy=checkpoints.cloneCommandCheckpoint(state) as any;
  expect(copy).toEqual(oracle(state));expect(copy.extra.one).toBe(copy.extra.two);expect(copy.extra.one).toBe(copy.extra.sparse[3]);
  expect(copy.extra.self).toBe(copy.extra);expect(0 in copy.extra.sparse).toBe(false);expect(copy.extra.one).not.toBe(shared);
 });

 it("handles own special keys and whole-graph native fallback without losing aliases",()=>{
  const state=startAction().state,shared={value:1};
  Object.assign(state,{extra:JSON.parse('{"__proto__":{"polluted":true},"constructor":"literal"}')});
  const plain=checkpoints.cloneCommandCheckpoint(state) as any;
  expect(plain).toEqual(oracle(state));expect(Object.hasOwn(plain.extra,"__proto__")).toBe(true);expect(Object.getPrototypeOf(plain.extra)).toBe(Object.prototype);
  Object.assign(state,{shared,map:new Map([["same",shared]]),date:new Date(42)});
  const copy=checkpoints.cloneCommandCheckpoint(state) as any;
  expect(copy).toEqual(oracle(state));expect(copy.map.get("same")).toBe(copy.shared);expect(copy.shared).not.toBe(shared);
  expect(Object.hasOwn(copy.extra,"__proto__")).toBe(true);expect(({} as any).polluted).toBeUndefined();
  (state as any).callback=()=>1;expect(()=>checkpoints.cloneCommandCheckpoint(state)).toThrow();
 });

 it("checks speculative deadlines during a large copy before any authoritative mutation",()=>{
  const state=startAction().state,before=cloneMatchData(state);let time=0;
  vi.spyOn(performance,"now").mockImplementation(()=>++time<3?0:100);
  expect(()=>withPlanningDeadline(50,()=>checkpoints.cloneCommandCheckpoint(state))).toThrow(PlanningDeadlineExceeded);
  expect(state).toEqual(before);
 });

 for(const failure of ["throw","return"] as const)it(`rolls back partial nested gameplay and history mutations on ${failure}`,()=>{
  const e=startAction(),before=e.snapshot();
  vi.spyOn(e as any,"executeCommandBody").mockImplementation(()=>{
   e.state.factions[0].influenceRating++;Object.values(e.state.instances)[0].marks.destiny=31;
   e.state.events[0].summary="edited old history";e.state.events[0].data!.nested={bad:true};e.state.events.push({...e.state.events[0],sequence:999});
   e.state.randomState++;e.state.randomLog.push("failed draw");e.state.pending=null;
   if(failure==="throw")throw new Error("forced failure");return {code:"illegal",message:"forced failure"};
  });
  const cmd={matchId:e.state.matchId,commandId:"forced-failure",expectedVersion:e.state.version,kind:"submitChoice",args:{}};
  const result=e.apply(HUMAN,cmd);expect(result.ok).toBe(false);expect({...e.snapshot(),receipts:before.receipts}).toEqual(before);
  expect(e.apply(HUMAN,cmd)).toBe(result);expect(e.state.version).toBe(before.version);
 });

 it("restarts damage protection and matches old checkpoints through stale and valid answers",()=>{
  const s=protectionSetup("owner:959"),e=s.engine,definition={...e["deps"].catalog.get("fixture.event.direct-damage-five")!,id:"fixture.checkpoint-sequence",identityKey:"fixture.checkpoint-sequence",identityClass:"unique" as const,behaviorRefsByRuleset:{"published-original-v1":"fixture.damage-sequence"}};
  e["deps"].catalog.set(definition.id,definition);const event=injectCard(e,NARN,definition,"hand"),option=`play:${event.id}`;
  e.state.pending={decisionId:"checkpoint-attack",chooserSeat:NARN,kind:"action",optional:false,visibility:"public",prompt:"Action",publicPrompt:"Action",options:[{id:option,label:option}],min:1,max:1,resume:{flow:"action"}};
  const initial=e.snapshot();
  const run=(old:boolean)=>{
   const spy=old?vi.spyOn(checkpoints,"cloneCommandCheckpoint").mockImplementation(oracle):undefined;
   try{
    let engine=new Engine(initial.matchId,initial.manifest,[],1,e["deps"],cloneMatchData(initial));const trace:unknown[]=[];
    const apply=(id:string,actor:string,args:Record<string,unknown>)=>{const result=engine.apply(actor,{matchId:engine.state.matchId,commandId:id,expectedVersion:engine.state.version,kind:"submitChoice",args});trace.push({result,state:engine.snapshot(),views:[engine.project(HUMAN),engine.project(NARN),engine.project("spectator")]});return result;};
    expect(apply("attack",NARN,{decisionId:"checkpoint-attack",optionIds:[option]}).ok).toBe(true);
    if(engine.state.pending?.resume.flow==="target")expect(apply("target",NARN,{decisionId:engine.state.pending.decisionId,optionIds:[s.target.id]}).ok).toBe(true);
    expect(engine.state.pending?.resume.flow).toBe("damage-command-protection");expect(engine.state.damageCommandContinuation?.checkpoint).toBeDefined();
    const saved=wire(engine.snapshot());engine=new Engine(saved.matchId,saved.manifest,[],1,e["deps"],saved);
    const before=engine.snapshot();expect(apply("stale",HUMAN,{decisionId:"wrong",optionIds:["decline"]}).ok).toBe(false);
    expect({...engine.snapshot(),receipts:before.receipts}).toEqual(before);
    const pending=engine.state.pending!,answer=pending.options.find(o=>o.id!=="decline")!.id;
    expect(apply("protect",pending.chooserSeat,{decisionId:pending.decisionId,optionIds:[answer]}).ok).toBe(true);
    expect(engine.state.damageCommandContinuation).toBeUndefined();if(spy)expect(spy).toHaveBeenCalled();return trace;
   }finally{spy?.mockRestore();}
  };
  expect(run(false)).toEqual(run(true));
 });
});
