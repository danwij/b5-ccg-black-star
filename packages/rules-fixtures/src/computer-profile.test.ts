import {it,expect} from "vitest";
import {computerStyle,resolveComputerProfile,weightOption,HeuristicAgent} from "@b5/engine-kernel";
import {startAction,HUMAN,cards} from "./helpers";
it("preserves baseline ranking and isolates caller-owned profiles",()=>{
 const engine=startAction(),catalog=engine["deps"].catalog;
 cards(engine.state,HUMAN,"fixture.human.ambassador")[0].normalDamage=1;engine["promptAction"](false);
 const observation=engine.project(HUMAN),input={observation,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:8,deadlineMs:5000}};
 const profile=computerStyle("balanced"),agent=new HeuristicAgent(catalog.values(),profile);
 expect(agent.rank(input)).toEqual(new HeuristicAgent(catalog.values()).rank(input));
 profile.actions.heal=4;expect(agent.rank(input)).toEqual(new HeuristicAgent(catalog.values()).rank(input));
 const defensive=new HeuristicAgent(catalog.values(),computerStyle("defensive")).rank(input);
 const original=agent.rank(input).find(o=>o.id.startsWith("heal:"))!;
 expect(defensive.find(o=>o.id===original.id)!.score).toBeCloseTo(original.score*1.2);
});
it("weights signed factors without making unmodeled actions desirable",()=>{
 const profile=computerStyle("offensive");profile.factors.cost=2;
 expect(weightOption({id:"attack:x",score:10,factors:{benefit:15,cost:-5}},profile).score).toBe(6);
 expect(weightOption({id:"attack:x",score:-20},profile).score).toBe(-20);
 for(const value of [0,-1,Infinity,NaN,5])expect(()=>resolveComputerProfile({...profile,actions:{attack:value}})).toThrow();
});
