import {expect,it} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {HeuristicAgent,runSeatAgents,type Engine} from "@b5/engine-kernel";
import {startAction,HUMAN,NARN,factionOf,must,play} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {fatherSetup,requestedSetup} from "./requested-five-fixtures";

const catalog=catalogMap();
const def=(name:string)=>[...catalog.values()].find(c=>c.name.toLowerCase()===name.toLowerCase())!;
function input(engine:Engine,seat=engine.state.pending!.chooserSeat){
 const observation=engine.project(seat);
 return {observation,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:1,deadlineMs:1000}};
}
function action(engine:Engine,only?:string[]){
 engine.state.phase="action";engine.state.passMarks=[];engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);engine["promptAction"](false);
 if(only)engine.state.pending!.options=engine.state.pending!.options.filter(o=>o.id==="pass"||only.includes(o.id));
 return input(engine);
}
async function step(engine:Engine,agent=new HeuristicAgent(catalog.values())){const seat=engine.state.pending!.chooserSeat;must(engine.apply(seat,(await agent.decide(input(engine))).command));}
function incoming(engine:Engine,type:"diplomacy"|"intrigue"="intrigue"){
 const card=injectCard(engine,NARN,catalog.get("fixture.conflict.diplomacy")!,"support");
 const c=engine["addConflict"]({origin:"card",initiatorSeat:NARN,type,cardInstanceId:card.id,behaviorId:`conflict.${type}`,faceDown:false,resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0});
 c.status="initiated";c.strengthAdjustments=[{id:"public-test-support",sourceInstanceId:card.id,role:"support",sideSeat:NARN,amount:5}];
 return c;
}

it("uses Father's free entry, keeps Mother below ten, then selects the transition agenda privately",async()=>{
 const s=fatherSetup(),agent=new HeuristicAgent(s.catalog.values());
 const thought=injectCard(s.engine,HUMAN,s.catalog.get("owner:1534")!,"deck");s.engine.state.deckOrder[HUMAN].push(thought.id);
 action(s.engine);const free=await agent.decide(input(s.engine));expect(free.command.kind).toBe("freeCharacterEntry");must(s.engine.apply(HUMAN,free.command));
 for(let n=0;n<12&&s.subject.attachedTo!==s.mother.id;n++)await step(s.engine,agent);
 expect(s.subject.attachedTo).toBe(s.mother.id);
 s.seat.influenceRating=8;s.seat.appliedInfluence=0;
 expect(agent.rank(action(s.engine,[`activate:${s.subject.id}`])).find(o=>o.id===`activate:${s.subject.id}`)!.score).toBeLessThan(0);
 s.seat.influenceRating=12;
 action(s.engine,[`activate:${s.subject.id}`]);await step(s.engine,agent);
 for(let n=0;n<12&&s.engine.state.pending?.resume.flow!=="corps-father-deck";n++)await step(s.engine,agent);
 const own=input(s.engine),other=s.engine.project(NARN);
 expect(own.decision.cardSearch?.destination).toBe("play");expect(other.pending?.decision?.cardSearch).toBeUndefined();
 expect(JSON.stringify(other)).not.toContain(thought.secretKey);
 const ranked=agent.rank(own);expect(s.engine.state.instances[ranked[0].id]?.definitionId,JSON.stringify(ranked)).toBe(thought.definitionId);
 await step(s.engine,agent);expect(Object.values(s.engine.state.instances).some(c=>c.definitionId===thought.definitionId&&c.zone==="agenda")).toBe(true);
 for(let n=0;n<12&&s.engine.state.pending?.resume.flow==="corps-father-deck";n++)await step(s.engine,agent);
 expect(s.subject.zone).toBe("discard");expect(s.mother.zone).toBe("discard");
});

it("accepts only offered free-entry commands through the bounded controller runner",async()=>{
 const s=fatherSetup(),agent=new HeuristicAgent(s.catalog.values());action(s.engine);
 const report=await runSeatAgents(s.engine,{[HUMAN]:agent},{maxSteps:1,deadlineMs:1000},1);
 expect(report.decisions).toBe(1);
 const bad=fatherSetup();action(bad.engine);
 await expect(runSeatAgents(bad.engine,{[HUMAN]:{...agent,agentType:agent.agentType,agentVersion:agent.agentVersion,decide:async(i)=>{
  const d=await agent.decide(i);d.command.args.actionId="anytime-free:sponsor:unoffered";return d;
 }}},{maxSteps:1,deadlineMs:1000},1)).rejects.toThrow("invalid selection");
});

it("recognizes both new military conflicts as income, with early conservation",()=>{
 for(const id of ["owner:613","owner:807"]){
  const s=requestedSetup(id),agent=new HeuristicAgent(s.catalog.values());
  injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.cruiser")!,"support");
  s.engine.state.phase="conflict";s.seat.conflictDeclared=false;s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptConflict"]();
  expect(agent.rank(input(s.engine)).find(o=>o.id===`declare:${s.subject.id}`)!.score).toBeGreaterThan(0);
  const early=input(s.engine);early.observation.factions.find(f=>f.seatId===HUMAN)!.influenceRating=6;
  expect(agent.rank(early).find(o=>o.id===`declare:${s.subject.id}`)!.score).toBeLessThan(0);
 }
});

it("uses native highest-ability previews without mutating the match or inspecting hidden cards",async()=>{
 const engine=startAction(),agent=new HeuristicAgent(catalog.values());factionOf(engine,HUMAN).influenceRating=20;factionOf(engine,NARN).influenceRating=19;
 const fleet=injectCard(engine,HUMAN,def("First Battle Fleet"),"support");
 const event=injectCard(engine,HUMAN,def("Level the Playing Field"),"hand");const c=incoming(engine);
 const offered=action(engine,[`play:${event.id}`]),before=JSON.stringify(engine.snapshot());
 const quotes=offered.decision.options.find(o=>o.id===`play:${event.id}`)!.developmentChoices;
 expect(quotes?.some(q=>q.targets.some(t=>t.targetRef===fleet.id&&t.conflicts.some(f=>f.conflictId===c.id&&f.role==="oppose")))).toBe(true);
 engine.project(HUMAN);expect(JSON.stringify(engine.snapshot())).toBe(before);
 fleet.faceDown=true;
 expect(action(engine,[`play:${event.id}`]).decision.options.find(o=>o.id===`play:${event.id}`)?.developmentChoices).toBeUndefined();
 expect(engine.project(NARN).cards.find(card=>card.viewRef===fleet.id)?.effectiveTraits).toBeUndefined();
 fleet.faceDown=false;
 action(engine,[`play:${event.id}`]);
 const original=agent.rank(offered);injectCard(engine,NARN,def("Meditation"),"hand");
 expect(agent.rank(input(engine))).toEqual(original);
 await step(engine,agent);
 for(let n=0;n<12&&event.zone==="hand";n++)await step(engine,agent);
 expect(event.zone).toBe("discard");
 const next=action(engine,[`oppose:${fleet.id}:${c.id}`]);expect(next.decision.options.find(o=>o.id===`oppose:${fleet.id}:${c.id}`)?.participationStrength).toBeGreaterThan(5);
 await step(engine,agent);expect(c.commitments.some(p=>p.instanceId===fleet.id)).toBe(true);
});

it("cancels a threatening rival conflict and never spends cancellation on our own",async()=>{
 const engine=startAction(),agent=new HeuristicAgent(catalog.values());factionOf(engine,HUMAN).influenceRating=15;factionOf(engine,NARN).influenceRating=19;
 engine.state.instances[factionOf(engine,HUMAN).ambassadorInstanceId!].marks.vorlon=3;
 const event=injectCard(engine,HUMAN,def("You Are Not Ready"),"hand"),c=incoming(engine,"diplomacy");
 const offered=action(engine,[`play:${event.id}`]);expect(agent.rank(offered).find(o=>o.id===`play:${event.id}`)!.score).toBeGreaterThan(0);
 const own=structuredClone(offered);own.observation.conflicts.find(x=>x.id===c.id)!.initiatorSeat=HUMAN;
 expect(agent.rank(own).find(o=>o.id===`play:${event.id}`)!.score).toBeLessThan(0);
 await step(engine,agent);expect(c.status).toBe("canceled");
});

it("draws with Meditation only while the hand has room for useful options",()=>{
 const engine=startAction(),agent=new HeuristicAgent(catalog.values()),event=injectCard(engine,HUMAN,def("Meditation"),"hand");
 const offered=action(engine,[`play:${event.id}`]);expect(agent.rank(offered).find(o=>o.id===`play:${event.id}`)!.score).toBeGreaterThan(0);
 while(offered.observation.hand.length<9)offered.observation.hand.push(structuredClone(offered.observation.hand[0]));
 expect(agent.rank(offered).find(o=>o.id===`play:${event.id}`)!.score).toBeLessThan(0);
});

it("keeps Fulcrum while the coalition is small, then recognizes Safety's promoted ambassadors",()=>{
 const s=requestedSetup("owner:1269"),agent=new HeuristicAgent(s.catalog.values());s.seat.race="Non-Aligned";s.seat.influenceRating=12;
 injectCard(s.engine,HUMAN,def("Fulcrum of Power"),"agenda");
 const names=["Kalika Qwal'mizra","Lethke Zum Bartrado","Milashi Voktal","Kullenbrak","Lemm Uh'Ekim","Vizak"];
 for(const name of names.slice(0,2))injectCard(s.engine,HUMAN,def(name),"innerCircle");
 const option=`sponsor:${s.subject.id}`;
 expect(agent.rank(action(s.engine,[option])).find(o=>o.id===option)!.score).toBeLessThan(0);
 for(const name of names.slice(2))injectCard(s.engine,HUMAN,def(name),"innerCircle");
 expect(agent.rank(action(s.engine,[option])).find(o=>o.id===option)!.score).toBeGreaterThan(0);
});

it("does not abandon Servants of Order for a duplicate or a costly mark-development bridge",()=>{
 const engine=startAction(),agent=new HeuristicAgent(catalog.values());factionOf(engine,HUMAN).influenceRating=15;
 injectCard(engine,HUMAN,def("Servants of Order"),"agenda");engine.state.instances[factionOf(engine,HUMAN).ambassadorInstanceId!].marks.vorlon=5;
 const copy=injectCard(engine,HUMAN,def("Servants of Order"),"hand"),bridge=injectCard(engine,HUMAN,def("Disciple of Light"),"hand");
 const ranked=agent.rank(action(engine,[`sponsor:${copy.id}`,`sponsor:${bridge.id}`]));
 expect(ranked.find(o=>o.id===`sponsor:${copy.id}`)!.score).toBeLessThan(0);expect(ranked.find(o=>o.id===`sponsor:${bridge.id}`)!.score).toBeLessThan(0);
});

it("budgets Knowledge is Power and uses the normal declaration and target commands",async()=>{
 const s=requestedSetup("owner:758"),agent=new HeuristicAgent(s.catalog.values());s.subject.zone="agenda";s.subject.faceDown=false;s.seat.influenceRating=15;s.other.influenceRating=10;
 const diplomat=injectCard(s.engine,HUMAN,def("Lord Refa"),"support");diplomat.printedDelta.intrigue=15;
 s.engine.state.phase="conflict";s.seat.conflictDeclared=false;s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptConflict"]();
 const option=`declare-table-agenda:${s.subject.id}:${s.subject.entryGeneration}`;
 s.engine.state.pending!.options=s.engine.state.pending!.options.filter(o=>o.id==="decline"||o.id===option);
 expect(agent.rank(input(s.engine)).find(o=>o.id===option)!.score).toBeGreaterThan(0);
 await step(s.engine,agent);await step(s.engine,agent);
 expect(s.seat.appliedInfluence).toBe(7);expect(s.engine.state.conflicts.some(c=>c.behaviorId==="conflict.knowledge-is-power"&&c.targetFactionSeat===NARN)).toBe(true);
});


it("keeps highest-ability overlays isolated between roles, conflicts and existing permissions",()=>{
 const engine=startAction();factionOf(engine,HUMAN).influenceRating=20;
 const fleet=injectCard(engine,HUMAN,def("First Battle Fleet"),"support"),event=injectCard(engine,HUMAN,def("Level the Playing Field"),"hand"),first=incoming(engine),second={...structuredClone(first),id:first.id+"-second"};engine.state.conflicts.push(second);
 const initial=engine["highestParticipationPreviews"](HUMAN,event,fleet.id)!;expect(initial.some(q=>q.targets.some(t=>t.conflicts.some(c=>c.conflictId===first.id)))).toBe(true);expect(initial.some(q=>q.targets.some(t=>t.conflicts.some(c=>c.conflictId===second.id)))).toBe(true);
 engine.state.participationPolicies=[{id:"existing-permission",kind:"highest",actorSeat:HUMAN,turn:engine.state.turn,sourceId:event.id,targetId:fleet.id,generation:fleet.entryGeneration,conflictId:first.id}];
 const policies=engine.state.participationPolicies,before=JSON.stringify(engine.snapshot());
 const quotes=engine["highestParticipationPreviews"](HUMAN,event,fleet.id)!;
 expect(quotes.some(q=>q.targets.some(t=>t.conflicts.some(c=>c.conflictId===first.id)))).toBe(false);expect(quotes.some(q=>q.targets.some(t=>t.conflicts.some(c=>c.conflictId===second.id)))).toBe(true);
 expect(engine.state.participationPolicies).toBe(policies);expect(JSON.stringify(engine.snapshot())).toBe(before);
 fleet.rotated=true;expect(engine["highestParticipationPreviews"](HUMAN,event,fleet.id)).toEqual([]);fleet.rotated=false;fleet.faceDown=true;expect(engine["highestParticipationPreviews"](HUMAN,event,fleet.id)).toBeUndefined();
});
