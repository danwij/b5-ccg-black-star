import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HeuristicAgent, Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, startAction, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor, chooseAction } from "./passive-wave-fixtures";
const def=(name:string)=>[...catalogMap().values()].find(c=>c.name===name)!;
function setup(name:string, zone:"hand"|"support"="hand") {
 const engine=startAction(), seat=factionOf(engine,HUMAN);seat.influenceRating=30;seat.appliedInfluence=0;factionOf(engine,NARN).influenceRating=40;
 const subject=injectCard(engine,HUMAN,def(name),zone), host=engine.state.instances[seat.ambassadorInstanceId!];return {engine,seat,subject,host};
}
function input(engine:Engine){const observation=engine.project(HUMAN);return {observation,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:1,deadlineMs:1000}};}
function action(engine:Engine){engine.state.phase="action";engine.state.passMarks=[];engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);engine["promptAction"](false);return input(engine);}
const agent=(engine:Engine)=>new HeuristicAgent(engine["deps"].catalog.values());
async function step(engine:Engine){must(engine.apply(HUMAN,(await agent(engine).decide(input(engine))).command));}
function scored(engine:Engine,id:string){return agent(engine).rank(input(engine)).find(o=>o.id===id)!;}
function after(engine:Engine, hostId:string, margin=10, type:"diplomacy"|"intrigue"="diplomacy") {
 const c=conflictFor(engine,hostId,type);c.commitments=[];c.won=true;c.support=margin;c.opposition=0;c.status="resolved";
 engine.state.phase="resolution";engine.state.resolvingConflictId=c.id;engine.state.aftermathMarks=[];engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);engine["promptAftermath"]();return c;
}

describe("inspection and protection policy",()=>{
 it.each(["owner:1151","owner:1152"])("sponsors printing %s at its native quoted price and activates it",async id=>{
  const {engine,seat,subject,host}=setup("Psi Corps Intelligence");subject.definitionId=id;
  host.definitionId=def("Bester").id;const i=action(engine), option=i.decision.options.find(o=>o.id===`sponsor:${subject.id}`)!;
  expect(scored(engine,option.id).score).toBeGreaterThan(0);
  const price=Math.min(...option.sponsorshipQuotes!.map(q=>q.cost));const applied=seat.appliedInfluence;
  must(chooseAction(engine,HUMAN,option.id));for(let n=0;n<12 && subject.zone==="hand";n++)await step(engine);
  expect(subject.zone).toBe("support");expect(seat.appliedInfluence-applied).toBe(price);
  subject.rotated=false;action(engine);expect(scored(engine,`activate:${subject.id}`).score).toBeGreaterThan(0);
  must(chooseAction(engine,HUMAN,`activate:${subject.id}`));expect(engine.state.pending!.kind).toBe("hand-inspection");await step(engine);
  expect(input(engine).decision.inspectedBottom!.candidates).toHaveLength(2);
 });
 it("values PCI with a clogged large hand instead of suppressing its filtering benefit",()=>{
  const {engine,subject}=setup("Psi Corps Intelligence");
  for(let n=0;n<10;n++)injectCard(engine,HUMAN,def("Administrator Drake"),"hand");
  action(engine);const sponsor=scored(engine,`sponsor:${subject.id}`);expect(sponsor.score).toBeGreaterThan(0);expect(sponsor.factors!.repeatableFiltering).toBeGreaterThan(0);
  subject.zone="support";action(engine);expect(scored(engine,`activate:${subject.id}`).score).toBeGreaterThan(0);
 });
 it("preserves the budget when several recruits are usable and no credible Psi inspection is available",()=>{
  const {engine,subject}=setup("Psi Corps Intelligence");
  for(const name of ["Michael Garibaldi","Stephen Franklin","Susan Ivanova","Marcus Cole"])injectCard(engine,HUMAN,def(name),"hand");
  action(engine);const value=scored(engine,`sponsor:${subject.id}`);expect(value.factors!.inspectionPlan).toBe(0);expect(value.score).toBeLessThan(0);
 });
 it("bottoms an authorized duplicate, retains useful cards, and hides inspection identities from other seats",async()=>{
  const {engine,subject,host}=setup("Psi Corps Intelligence","support");host.definitionId=def("Michael Garibaldi").id;
  const duplicate=injectCard(engine,HUMAN,def("Michael Garibaldi"),"deck"), useful=injectCard(engine,HUMAN,def("John Sheridan"),"deck");
  engine.state.deckOrder[HUMAN]=[duplicate.id,useful.id,...engine.state.deckOrder[HUMAN].filter(id=>id!==duplicate.id&&id!==useful.id)];
  must(chooseAction(engine,HUMAN,`activate:${subject.id}`));await step(engine);
  expect(engine.project(NARN).pending!.decision?.inspectedBottom).toBeUndefined();
  const i=input(engine);expect((await agent(engine).decide(i)).command.args.optionIds).toEqual([duplicate.id]);await step(engine);expect(engine.state.deckOrder[HUMAN].at(-1)).toBe(duplicate.id);
  subject.rotated=false;must(chooseAction(engine,HUMAN,`activate:${subject.id}`));await step(engine);
  const stale=input(engine).decision.inspectedBottom!.candidates[0];engine.state.instances[stale.optionId].secretKey+="-changed";
  expect(input(engine).decision.inspectedBottom!.candidates.some(c=>c.optionId===stale.optionId)).toBe(false);
  const good=input(engine);good.decision.inspectedBottom!.candidates.forEach(c=>c.definitionId=def("John Sheridan").id);
  expect((await agent(engine).decide(good)).command.args.optionIds).toEqual(["decline"]);
 });
 it("declines empty-deck filtering and an unwinnable inspection declaration; supports a viable one",async()=>{
  const {engine,seat,subject,host}=setup("Psi Corps Intelligence","support");
  host.definitionId=def("Bester").id;const enemy=engine.state.instances[factionOf(engine,NARN).ambassadorInstanceId!];enemy.rotated=true;
  engine.state.phase="conflict";engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);seat.conflictDeclared=false;engine["promptConflict"]();
  const id=`declare-inspection:${subject.id}:${subject.entryGeneration}`;expect(scored(engine,id).score).toBeGreaterThan(0);
  must(play(engine,HUMAN,id));if(engine.state.pending?.resume.flow==="declare-psi-inspection"){expect(input(engine).decision.inspectionConflict).toBeDefined();await step(engine);}
  const c=engine.state.conflicts.at(-1)!;expect(c.deckInspectionReward?.deckSeat).toBe(NARN);
  action(engine);const support=input(engine).decision.options.find(o=>o.id===`support:${host.id}:${c.id}`)!;
  expect(support).toBeDefined();expect(scored(engine,support.id).score).toBeGreaterThan(0);
  engine.state.deckOrder[HUMAN]=[];for(const card of Object.values(engine.state.instances))if(card.ownerSeat===HUMAN&&card.zone==="deck")card.zone="discard";
  subject.rotated=false;action(engine);expect(scored(engine,`activate:${subject.id}`).score).toBeLessThan(0);
  host.printedDelta.psi=-20;engine.state.phase="conflict";seat.conflictDeclared=false;engine["promptConflict"]();expect(scored(engine,id).score).toBeLessThan(0);
 });
 it("follows a threatened character's legal protection plan and preserves the guardian's readiness",async()=>{
  const {engine,subject,host}=setup("Personal Protection");
  const guardian=injectCard(engine,HUMAN,def("Neroon"),"innerCircle");injectCard(engine,HUMAN,def("Michael Garibaldi"),"innerCircle");
  const c=conflictFor(engine,host.id);c.commitments[0].role="support";host.rotated=true;
  const i=action(engine), option=i.decision.options.find(o=>o.id===`sponsor:${subject.id}`)!;
  expect(option.protectionChoices!.some(q=>q.hostRef===guardian.id&&q.protectedRef===host.id&&q.threats>0)).toBe(true);
  expect(scored(engine,option.id).score).toBeGreaterThan(0);
  must(chooseAction(engine,HUMAN,option.id));for(let n=0;n<15 && !subject.attachedTo;n++)await step(engine);
  expect(subject.zone).toBe("support");expect(subject.protectedCharacter?.id).toBe(host.id);
  expect(engine.state.instances[subject.attachedTo!].rotated).toBe(false);expect(subject.attachedTo).not.toBe(host.id);
 });
 it("declines protection without threats and withholds it on concealed boards",()=>{
  const {engine,subject}=setup("Personal Protection");injectCard(engine,HUMAN,def("Neroon"),"support");
  action(engine);expect(scored(engine,`sponsor:${subject.id}`).score).toBeLessThan(0);
  injectCard(engine,NARN,def("Warrior Caste"),"support").faceDown=true;
  expect(action(engine).decision.options.find(o=>o.id===`sponsor:${subject.id}`)!.protectionChoices).toBeUndefined();
 });
 it("shares protection reads without retaining them across readiness, control or generation changes",()=>{
  const {engine,subject,host}=setup("Personal Protection");
  const guardian=injectCard(engine,HUMAN,def("Neroon"),"innerCircle");
  injectCard(engine,HUMAN,def("Michael Garibaldi"),"innerCircle");
  const c=conflictFor(engine,host.id);c.commitments[0].role="support";c.commitments[0].entryGeneration=host.entryGeneration;host.rotated=true;
  const compare=()=>{
   const before=JSON.stringify(engine.snapshot());
   const expected=engine["calculatePersonalProtectionPreviews"](HUMAN,subject);
   expect(engine["personalProtectionPreviews"](HUMAN,subject)).toEqual(expected);
   expect(engine["personalProtectionPreviews"](HUMAN,subject,guardian.id,true)).toEqual(engine["calculatePersonalProtectionPreviews"](HUMAN,subject,guardian.id,true));
   expect(JSON.stringify(engine.snapshot())).toBe(before);
   return expected!;
  };
  expect(compare().some(q=>q.hostRef===guardian.id)).toBe(true);
  guardian.rotated=true;expect(compare().some(q=>q.hostRef===guardian.id)).toBe(false);
  guardian.rotated=false;guardian.controllerSeat=NARN;expect(compare().some(q=>q.hostRef===guardian.id)).toBe(false);
  guardian.controllerSeat=HUMAN;host.entryGeneration++;expect(compare()).toEqual([]);
 });
 it("keeps restricted attack queries identical to filtering the complete native targets",()=>{
  const {engine,host}=setup("Personal Protection");
  const c=conflictFor(engine,host.id);c.commitments[0].role="support";c.commitments[0].entryGeneration=host.entryGeneration;
  const rival=engine.state.instances[factionOf(engine,NARN).ambassadorInstanceId!];
  c.commitments.push({...c.commitments[0],instanceId:rival.id,seatId:NARN,sideSeat:NARN,entryGeneration:rival.entryGeneration});
  const ids=new Set([host.id]);
  const compare=()=>{
   const before=JSON.stringify(engine.snapshot());
   for(const attacker of Object.values(engine.state.instances))for(const paid of [false,true])
    expect(engine["attackTargets"](attacker,c,attacker.controllerSeat,paid,ids)).toEqual(engine["attackTargets"](attacker,c,attacker.controllerSeat,paid).filter(t=>ids.has(t.id)));
   expect(JSON.stringify(engine.snapshot())).toBe(before);
  };
  expect(engine["attackTargets"](rival,c).some(t=>t.id===host.id)).toBe(true);compare();
  rival.rotated=true;compare();rival.rotated=false;rival.neutralized=true;compare();rival.neutralized=false;
  host.entryGeneration++;compare();host.entryGeneration--;host.controllerSeat=NARN;compare();
  c.status="resolved";compare();
 });
});

describe("Diplomatic Advantage native rules and policy",()=>{
 it("requires an initiated, won Diplomacy conflict with margin at least ten and attaches without income",async()=>{
  const {engine,subject,host,seat}=setup("Diplomatic Advantage");
  let c=after(engine,host.id,9);expect(engine["aftermathLegal"](HUMAN,subject,c)).toBe(false);
  c=after(engine,host.id,10,"intrigue");expect(engine["aftermathLegal"](HUMAN,subject,c)).toBe(false);
  c=after(engine,host.id,10);c.initiatorSeat=NARN;expect(engine["aftermathLegal"](HUMAN,subject,c)).toBe(false);
  c.initiatorSeat=HUMAN;engine["promptAftermath"]();const id=`aftermath:${subject.id}`;expect(scored(engine,id).score).toBeGreaterThan(0);
  const rating=seat.influenceRating;must(play(engine,HUMAN,id));expect(subject.zone).toBe("support");expect(subject.attachedTo).toBe(host.id);expect(seat.influenceRating).toBe(rating);
  const next=injectCard(engine,HUMAN,def("Diplomatic Advantage"),"hand");engine["promptAftermath"]();
  expect(engine["freeDrawCounts"](HUMAN)).toEqual({minimum:1,maximum:2});
  const offer=input(engine).decision.options.find(o=>o.id===`aftermath:${next.id}`);
  if(offer)expect(scored(engine,offer.id).score).toBeLessThan(0);
 });
 it("withholds the draw-gain preview when concealed sources are in play",()=>{
  const {engine,subject,host}=setup("Diplomatic Advantage");injectCard(engine,NARN,def("Warrior Caste"),"support").faceDown=true;
  after(engine,host.id);expect(input(engine).decision.options.find(o=>o.id===`aftermath:${subject.id}`)!.extraFreeDraw).toBeUndefined();
 });
 it("offers one or two free draws, replays the choice, and uses the selected count",async()=>{
  const {engine,subject,host}=setup("Diplomatic Advantage");after(engine,host.id);must(play(engine,HUMAN,`aftermath:${subject.id}`));
  engine.state.phase="draw";engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);engine["requiredDraw"](HUMAN);
  expect(input(engine).decision.freeDrawCount).toEqual({minimum:1,maximum:2});const snap=engine.snapshot(), count=engine.project(HUMAN).hand.length;
  const cmd=(await agent(engine).decide(input(engine))).command;expect(cmd.args.optionIds).toEqual(["free-draw:2"]);must(engine.apply(HUMAN,cmd));expect(engine.project(HUMAN).hand).toHaveLength(count+2);
  const expected=engine.snapshot();engine.restore(snap);must(engine.apply(HUMAN,cmd));expect(engine.snapshot()).toEqual(expected);
 });
 it("does not stack copies or Bester, and losing/blanking the attachment removes its draw benefit",()=>{
  const {engine,subject,host}=setup("Diplomatic Advantage","support");subject.attachedTo=host.id;
  injectCard(engine,HUMAN,def("Diplomatic Advantage"),"support").attachedTo=host.id;
  expect(engine["freeDrawCounts"](HUMAN)).toEqual({minimum:1,maximum:2});
  host.definitionId=[...catalogMap().values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="character.bester-free-draw")!.id;
  expect(engine["freeDrawCounts"](HUMAN)).toEqual({minimum:2,maximum:2});
  host.definitionId=def("Jeffrey Sinclair").id;
  const blank=injectCard(engine,NARN,def("Forced Impairment"),"support");blank.attachedTo=subject.id;
  for(const c of Object.values(engine.state.instances))if(c.id!==subject.id&&c.attachedTo===host.id&&c.definitionId===subject.definitionId)c.zone="discard";
  expect(engine["freeDrawCounts"](HUMAN)).toEqual({minimum:1,maximum:1});
  blank.zone="discard";expect(engine["freeDrawCounts"](HUMAN)).toEqual({minimum:1,maximum:2});
  for(const c of Object.values(engine.state.instances))if(c.attachedTo===host.id&&c.definitionId===subject.definitionId)c.zone="discard";
  expect(engine["freeDrawCounts"](HUMAN)).toEqual({minimum:1,maximum:1});
 });
 it("honors the one-card choice and retains exhaustion handling for the chosen two-card draw",()=>{
  const {engine,subject,host}=setup("Diplomatic Advantage","support");subject.attachedTo=host.id;factionOf(engine,HUMAN).influenceRating=8;factionOf(engine,NARN).influenceRating=8;
  engine.state.phase="draw";engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);engine["requiredDraw"](HUMAN);
  const count=engine.project(HUMAN).hand.length;must(play(engine,HUMAN,"free-draw:1"));expect(engine.project(HUMAN).hand).toHaveLength(count+1);
  const spare=injectCard(engine,HUMAN,def("Michael Garibaldi"),"innerCircle");injectCard(engine,HUMAN,def("Stephen Franklin"),"innerCircle");
  const top=engine.state.deckOrder[HUMAN][0];for(const c of Object.values(engine.state.instances))if(c.ownerSeat===HUMAN&&c.zone==="deck"&&c.id!==top)c.zone="discard";engine.state.deckOrder[HUMAN]=[top];
  engine.state.phase="draw";engine.state.cursor=engine["turnOrder"]().indexOf(HUMAN);engine["requiredDraw"](HUMAN);must(play(engine,HUMAN,"free-draw:2"));expect(engine.state.pending!.resume.flow).toBe("forfeit-pick");
  expect(engine.state.pending!.options.some(o=>o.id===spare.id)).toBe(true);
 });
 it("lets the computer decline extra draws with a full hand or insufficient deck reserves",async()=>{
  const {engine,subject,host}=setup("Diplomatic Advantage","support");subject.attachedTo=host.id;
  for(let n=0;n<10;n++)injectCard(engine,HUMAN,def("Silver Tongue"),"hand");
  engine.state.phase="draw";engine["requiredDraw"](HUMAN);expect((await agent(engine).decide(input(engine))).command.args.optionIds).toEqual(["free-draw:1"]);
 });
});
