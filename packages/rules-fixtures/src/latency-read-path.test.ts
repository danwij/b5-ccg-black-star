import {describe,it,expect,vi} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import {Engine,LegalPassAgent,runSeatAgents} from "@b5/engine-kernel";
import {capturePublicState} from "../../engine-kernel/src/public-state-reconstruction";
import * as stats from "../../engine-kernel/src/stats";
import {HUMAN,NARN,startAction,must,play} from "./helpers";
import {injectCard} from "./card-matrix/inject";

describe("synchronous computer observation",()=>{
 it("returns identical authorized input with one native projection",()=>{
  const e=startAction(),before=e.snapshot(),legacy={observation:e.project(HUMAN),planningState:e.exportPublicReconstruction(HUMAN)};
  const spy=vi.spyOn(e as any,"projectView");
  try{const combined=e.observeWithPlanningState(HUMAN);expect(combined).toEqual(legacy);expect(spy).toHaveBeenCalledTimes(1);expect(e.snapshot()).toEqual(before);
   combined.planningState.cards[0].normalDamage=999;expect(combined.observation.cards.some(c=>c.normalDamage===999)).toBe(false);expect(e.snapshot()).toEqual(before);
  }finally{spy.mockRestore();}
 });
 it("does not reuse a view after native commands, mutations or another recipient",()=>{
  const e=startAction(),first=e.observeWithPlanningState(HUMAN);must(play(e,HUMAN,"pass"));
  const second=e.observeWithPlanningState(NARN);expect(second.observation).toEqual(e.project(NARN));expect(second.planningState).toEqual(e.exportPublicReconstruction(NARN));
  expect(()=>capturePublicState(e,HUMAN,e["deps"].catalog,first.observation)).toThrow("Stale");
  expect(()=>capturePublicState(e,HUMAN,e["deps"].catalog,second.observation)).toThrow("Stale");
  const own=e.state.factions.find(f=>f.seatId===NARN)!;own.influenceRating++;
  expect(e.observeWithPlanningState(NARN).observation.factions.find(f=>f.seatId===NARN)!.influenceRating).toBe(own.influenceRating);
 });
 it("keeps opposing hands, hidden decks and randomness outside computer input",()=>{
  const a=startAction(),b=startAction();
  const before=a.observeWithPlanningState(HUMAN);
  for(const c of Object.values(b.state.instances))if(c.zone==="deck"||c.ownerSeat===NARN&&c.zone==="hand"){c.definitionId="fixture.event.power";c.secretKey="different-secret";}
  b.state.deckOrder[NARN].reverse();b.state.randomState+=100;
  expect(b.observeWithPlanningState(HUMAN)).toEqual(before);
  expect(JSON.stringify(before.planningState)).not.toContain('"secretKey"');
 });
 it("uses the combined adapter path and retains legal commands",async()=>{
  const e=startAction(),spy=vi.spyOn(e,"observeWithPlanningState"),agent=new LegalPassAgent();agent.agentType="turn-planning";
  try{expect(await runSeatAgents(e,{[HUMAN]:agent},{maxSteps:192,deadlineMs:1000},1)).toMatchObject({decisions:1});expect(spy).toHaveBeenCalledTimes(1);}finally{spy.mockRestore();}
 });
});

describe("resistance query invariants",()=>{
 it("evaluates a non-Senator target's traits once, rather than once per protection source",()=>{
  const e=startAction(),catalog=e["deps"].catalog,base=catalog.get("fixture.human.diplomat")!;
  const target=injectCard(e,HUMAN,base,"support");
  for(let i=0;i<20;i++)injectCard(e,HUMAN,base,"support");
  const spy=vi.spyOn(stats,"hasCharacterTrait"),before=e.snapshot();
  try{expect(e["monkAttackDamageResist"](target,undefined,true)).toBe(0);expect(spy.mock.calls.filter(c=>c[0]===target&&c[2]==="Senator")).toHaveLength(1);expect(e.snapshot()).toEqual(before);}finally{spy.mockRestore();}
 });
 it("retains global Senator protection and recalculates after traits, source status and zone change",()=>{
  const e=startAction(),catalog=e["deps"].catalog,base=catalog.get("fixture.human.diplomat")!;
  const definition={...base,id:"latency-senator",name:"Trait Holder",boldTraits:["Senator"],normalizedTraits:[],identityKey:"latency-senator",personalityKey:"latency-senator"};
  catalog.set(definition.id,definition);const target=injectCard(e,HUMAN,definition,"support");
  const sourceDefinition=[...catalog.values()].find(d=>!!getBehavior(d.behaviorRefsByRuleset[e.state.manifest.rulesetId])?.group?.senatorAttackDamageResist)!;
  const source=injectCard(e,NARN,sourceDefinition,"support"),amount=getBehavior(sourceDefinition.behaviorRefsByRuleset[e.state.manifest.rulesetId])!.group!.senatorAttackDamageResist!;
  const trace:Array<{id?:string;amount:number;condition?:string}>=[],before=e.snapshot();
  expect(e["monkAttackDamageResist"](target,undefined,true,(s,a,c)=>trace.push({id:s?.id,amount:a,condition:c}))).toBe(amount);
  expect(trace).toContainEqual({id:source.id,amount,condition:"Protects Senators"});expect(trace.some(t=>t.amount===0)).toBe(true);expect(e.snapshot()).toEqual(before);
  target.suppressedBoldTraits=["Senator"];expect(e["monkAttackDamageResist"](target,undefined,true)).toBe(0);
  target.suppressedBoldTraits=[];source.neutralized=true;expect(e["monkAttackDamageResist"](target,undefined,true)).toBe(0);
  source.neutralized=false;source.zone="discard";expect(e["monkAttackDamageResist"](target,undefined,true)).toBe(0);
 });
});
