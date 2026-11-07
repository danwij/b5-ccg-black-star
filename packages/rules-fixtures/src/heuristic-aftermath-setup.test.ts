import { describe, expect, it } from "vitest";
import { HeuristicAgent, currentAbility, type Engine, type CardInstance } from "@b5/engine-kernel";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, startAction, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor } from "./passive-wave-fixtures";
const definition=(name:string)=>[...catalogMap().values()].find(c=>c.name===name)!;
function dip(engine:Engine,card:CardInstance,n:number){card.printedDelta.diplomacy=(card.printedDelta.diplomacy??0)+n-currentAbility(engine.state,card,engine["def"](card),"diplomacy",engine["deps"].catalog);}
function input(engine:Engine){const observation=engine.project(HUMAN);return {observation,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:1,deadlineMs:1000}};}
function action(engine:Engine){engine.state.phase="action";engine.state.passMarks=[];engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);engine["promptAction"](false);return input(engine);}
const agent=(engine:Engine)=>new HeuristicAgent(engine["deps"].catalog.values());
function setup(amounts=[9]){
 const engine=startAction(),seat=factionOf(engine,HUMAN);seat.influenceRating=30;seat.appliedInfluence=0;factionOf(engine,NARN).influenceRating=40;
 const host=engine.state.instances[seat.ambassadorInstanceId!];dip(engine,host,1);host.rotated=true;
 const source=injectCard(engine,HUMAN,definition("Diplomatic Advantage"),"hand");
 const helpers=amounts.map(n=>{const card=injectCard(engine,HUMAN,engine["deps"].catalog.get("fixture.human.diplomat")!,"support");dip(engine,card,n);return card;});
 const conflict=conflictFor(engine,host.id);conflict.commitments[0].role="support";conflict.rewardMargin=1;
 return {engine,source,host,helpers,conflict};
}
function supportOnly(engine:Engine){const i=action(engine);i.decision.options=i.decision.options.filter(o=>o.id==="pass"||o.id.startsWith("support:"));return i;}

describe("held aftermath setup planning",()=>{
 it("commits multiple legal participants toward ten, then plays the actual native aftermath",async()=>{
  const {engine,source,helpers,conflict,host}=setup([5,4]);
  for(const helper of helpers){const i=supportOnly(engine);expect(i.decision.aftermathSetup).toContainEqual({sourceRef:source.id,conflictId:conflict.id,requiredMargin:10,extraFreeDraw:1});const choice=await agent(engine).decide(i);expect(choice.command.args.optionIds).toEqual([`support:${helper.id}:${conflict.id}`]);must(engine.apply(HUMAN,choice.command));}
  const spare=injectCard(engine,HUMAN,engine["deps"].catalog.get("fixture.human.diplomat")!,"support");dip(engine,spare,1);
  expect((await agent(engine).decide(supportOnly(engine))).command.args.optionIds).toEqual(["pass"]);
  engine["scoreConflict"](conflict);expect(conflict.support-conflict.opposition).toBe(10);expect(conflict.won).toBe(true);
  conflict.status="resolved";engine.state.phase="resolution";engine.state.resolvingConflictId=conflict.id;engine.state.aftermathMarks=[];engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);engine["promptAftermath"]();
  const choice=await agent(engine).decide(input(engine));expect(choice.command.args.optionIds).toEqual([`aftermath:${source.id}`]);must(engine.apply(HUMAN,choice.command));expect(source.attachedTo).toBe(host.id);
 });
 it("does not chase an unreachable threshold or invent future participants",async()=>{
  const {engine}=setup([8]);expect(inputAfter(engine).decision.aftermathSetup).toBeDefined();expect((await agent(engine).decide(supportOnly(engine))).command.args.optionIds).toEqual(["pass"]);
 });
 it.each(["removed","Bester","duplicate","wrong-type","foreign","concealed"])("does not pursue an invalid or redundant plan: %s",async kind=>{
  const {engine,source,host,conflict}=setup();
  if(kind==="removed")source.zone="discard";
  if(kind==="Bester")injectCard(engine,HUMAN,[...catalogMap().values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="character.bester-free-draw")!,"support");
  if(kind==="duplicate")injectCard(engine,HUMAN,definition("Diplomatic Advantage"),"support").attachedTo=host.id;
  if(kind==="wrong-type")conflict.type="intrigue";
  if(kind==="foreign")conflict.initiatorSeat=NARN;
  if(kind==="concealed")injectCard(engine,NARN,definition("Warrior Caste"),"support").faceDown=true;
  const i=supportOnly(engine);expect(i.decision.aftermathSetup).toBeUndefined();expect((await agent(engine).decide(i)).command.args.optionIds).toEqual(["pass"]);
 });
 it("does not invest in the draw aftermath with an exhausted deck",async()=>{
  const {engine}=setup();for(const card of Object.values(engine.state.instances))if(card.ownerSeat===HUMAN&&card.zone==="deck")card.zone="discard";engine.state.deckOrder[HUMAN]=[];
  const i=supportOnly(engine);expect(i.decision.aftermathSetup).toBeUndefined();expect((await agent(engine).decide(i)).command.args.optionIds).toEqual(["pass"]);
 });
 it.each(["owner:2","owner:58","owner:1169"])("applies dedicated play requirements without a generic income placeholder: %s",id=>{
  const {engine,conflict}=setup();const card=injectCard(engine,HUMAN,engine["deps"].catalog.get(id)!,"hand");
  conflict.status="resolved";conflict.won=true;conflict.support=10;conflict.opposition=0;engine.state.phase="resolution";engine.state.resolvingConflictId=conflict.id;engine.state.aftermathMarks=[];engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);
  expect(engine["aftermathLegal"](HUMAN,card,conflict)).toBe(id==="owner:58");engine["promptAftermath"]();expect(input(engine).decision.options.some(o=>o.id===`aftermath:${card.id}`)).toBe(id==="owner:58");
 });
 it("quotes only the chooser's hand and leaves authoritative state unchanged",()=>{
  const {engine}=setup();action(engine);const before=JSON.stringify(engine.snapshot());const own=input(engine);expect(own.decision.aftermathSetup).toHaveLength(1);expect(engine.project(NARN).pending?.decision?.aftermathSetup).toBeUndefined();engine.project(HUMAN);expect(JSON.stringify(engine.snapshot())).toBe(before);
 });
 it("drops the goal when current opposition makes it unreachable",async()=>{
  const {engine,conflict,host}=setup([8]);dip(engine,host,2);const first=supportOnly(engine);expect(agent(engine).rank(first).find(o=>o.id.startsWith("support:"))!.score).toBeGreaterThan(0);
  conflict.automaticOpposition=1;const i=supportOnly(engine);expect((await agent(engine).decide(i)).command.args.optionIds).toEqual(["pass"]);
 });
 it("uses a native temporary boost to reach ten but declines an expensive one",async()=>{
  const {engine,host,conflict}=setup([]);dip(engine,host,9);
  const event=injectCard(engine,HUMAN,definition("Silver Tongue"),"hand"),id=`play:${event.id}`;
  const i=action(engine);i.decision.options=i.decision.options.filter(o=>o.id===id||o.id==="pass");expect(i.decision.options.find(o=>o.id===id)!.boardDevelopment!.conflicts[0]).toMatchObject({beforeMargin:9,afterMargin:10});
  expect((await agent(engine).decide(i)).command.args.optionIds).toEqual([id]);
  const costly=structuredClone(i);costly.decision.options.find(o=>o.id===id)!.boardDevelopment!.influenceCost=20;expect((await agent(engine).decide(costly)).command.args.optionIds).toEqual(["pass"]);
  must(engine.apply(HUMAN,(await agent(engine).decide(i)).command));expect(engine["publicConflictStrength"](conflict)!.support).toBe(10);
 });
});
function inputAfter(engine:Engine){return action(engine);}
