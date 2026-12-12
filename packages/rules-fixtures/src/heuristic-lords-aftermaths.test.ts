import {describe,it,expect} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {reconstructPublicState} from "../../engine-kernel/src/public-state-reconstruction";
import {Engine,HeuristicAgent,LegalPassAgent,currentAbility} from "@b5/engine-kernel";
import {HUMAN,NARN,startAction,factionOf,must,play} from "./helpers";
import {injectCard,restart} from "./peace-and-order-five-fixtures";
import {conflictFor,chooseAction} from "./passive-wave-fixtures";
const named=(name:string)=>[...catalogMap().values()].find(d=>d.name===name)!;
function setup(name:string,zone:"hand"|"support"="hand"){
 const e=startAction();factionOf(e,HUMAN).influenceRating=14;factionOf(e,HUMAN).appliedInfluence=0;factionOf(e,NARN).influenceRating=16;
 const source=injectCard(e,HUMAN,named(name),zone),host=e.state.instances[factionOf(e,HUMAN).ambassadorInstanceId!];return {e,source,host};
}
const bot=(e:Engine)=>new HeuristicAgent(e["deps"].catalog.values());
function input(e:Engine,ids?:string[]){const observation=e.project(e.state.pending!.chooserSeat),decision=observation.pending!.decision!;if(ids)decision.options=decision.options.filter(o=>ids.includes(o.id));return {observation,decision,rememberedEvents:[],budget:{maxSteps:1,deadlineMs:1000}};}
function action(e:Engine){e.state.phase="action";e.state.passMarks=[];e.state.cursor=e["turnOrder"]().indexOf(HUMAN);e["promptAction"](false);}
async function step(e:Engine){const i=input(e);must(e.apply(e.state.pending!.chooserSeat,(await(e.state.pending!.chooserSeat===HUMAN?bot(e):new LegalPassAgent()).decide(i)).command));}
async function settle(e:Engine){for(let n=0;n<16 && e.state.pending && !["action","aftermath"].includes(String(e.state.pending.resume.flow));n++)await step(e);}
function contest(e:Engine,host:string,type:"diplomacy"|"intrigue"="diplomacy"){
 const c=conflictFor(e,host,type);c.behaviorId=type==="diplomacy"?"conflict.dip-win-inf-1":"conflict.dip-win-inf-1";c.commitments=[];c.automaticOpposition=2;return c;
}
function lords(zone:"hand"|"support"="support"){
 const s=setup("Influential Lords",zone);factionOf(s.e,HUMAN).race="Centauri";const c=contest(s.e,s.host.id);return {...s,c};
}
function aftermath(name:string,grey=false){
 const s=setup(name),base=s.e["deps"].catalog.get("fixture.human.diplomat")!;
 const target=injectCard(s.e,HUMAN,grey?{...base,id:"fixture.grey-member",boldTraits:["Grey Council"]}:base,"support");target.rotated=true;
 if(name==="Approval of the Grey")factionOf(s.e,HUMAN).race="Minbari";
 const c=conflictFor(s.e,target.id,"intrigue");c.commitments[0].role="support";c.commitments[0].entryGeneration=target.entryGeneration;c.won=true;c.status="resolved";c.support=5;c.opposition=0;
 s.e.state.phase="resolution";s.e.state.resolvingConflictId=c.id;s.e.state.resolutionQueue=[c.id];s.e.state.aftermathMarks=[];s.e.state.cursor=s.e["turnOrder"]().indexOf(HUMAN);s.e["promptAftermath"]();return {...s,target,c};
}
describe("Influential Lords policy",()=>{
 it("selects a native ability and target that crosses the reward margin",async()=>{
  const s=lords(),other={...structuredClone(s.c),id:s.c.id+"-bad",automaticOpposition:20},intrigue={...structuredClone(s.c),id:s.c.id+"-int",type:"intrigue" as const,behaviorId:"conflict.dip-win-inf-1",automaticOpposition:20};s.e.state.conflicts.push(other,intrigue);action(s.e);
  const id=`activate:${s.source.id}`,i=input(s.e,[id,"pass"]),q=i.decision.options.find(o=>o.id===id)!.fixedSupport!.find(q=>q.conflictId===s.c.id)!;
  expect(q.afterMargin!-q.beforeMargin!).toBe(5);expect((await bot(s.e).decide(i)).command.args.optionIds).toEqual([id]);
  must(s.e.apply(HUMAN,(await bot(s.e).decide(i)).command));await settle(s.e);
  expect(s.source.rotated).toBe(true);expect(s.e["publicConflictStrength"](s.c)!.support-s.e["publicConflictStrength"](s.c)!.opposition).toBe(q.afterMargin);
 });
 it("uses the native three-point Intrigue choice",async()=>{const s=lords();s.c.type="intrigue";s.c.behaviorId="conflict.dip-win-inf-1";action(s.e);const id=`activate:${s.source.id}`,i=input(s.e,[id,"pass"]);expect(i.decision.options.find(o=>o.id===id)!.fixedSupport!.every(q=>q.choiceId==="intrigue"&&q.amount===3)).toBe(true);must(s.e.apply(HUMAN,(await bot(s.e).decide(i)).command));await settle(s.e);expect(s.e["publicConflictStrength"](s.c)!.support).toBe(3);});
 it.each(["already-winning","unreachable","foreign"])("preserves readiness for %s support",async kind=>{const s=lords();if(kind==="already-winning")s.c.initiationAutomaticSupport=10;if(kind==="unreachable")s.c.automaticOpposition=30;if(kind==="foreign"){factionOf(s.e,NARN).race="Centauri";s.c.initiatorSeat=NARN;}action(s.e);const id=`activate:${s.source.id}`;expect((await bot(s.e).decide(input(s.e,[id,"pass"]))).command.args.optionIds).toEqual(["pass"]);});
 it("requires a native Centauri influence reward",()=>{const s=lords();factionOf(s.e,HUMAN).race="Human";action(s.e);expect(input(s.e).decision.options.some(o=>o.id===`activate:${s.source.id}`)).toBe(false);});
 it("sponsors a priced recurring plan for a disclosed Centauri income deck",async()=>{
  const s=lords("hand");s.e.state.conflicts=[];const d={...s.e["deps"].catalog.get("fixture.conflict.diplomacy")!,id:"fixture.centauri-income",behaviorRefsByRuleset:{[s.e.state.manifest.rulesetId]:"conflict.dip-win-inf-1"}};injectCard(s.e,HUMAN,d,"hand");s.e.state.submittedDeckLists??={};s.e.state.submittedDeckLists[HUMAN]={factionRace:"Centauri",cards:[{definitionId:d.id,count:6}]};action(s.e);
  const id=`sponsor:${s.source.id}`,i=input(s.e,[id,"pass"]);expect(i.decision.options.find(o=>o.id===id)!.fixedSupport!.some(q=>!q.conflictId&&q.recurring)).toBe(true);expect((await bot(s.e).decide(i)).command.args.optionIds).toEqual([id]);must(s.e.apply(HUMAN,(await bot(s.e).decide(i)).command));await settle(s.e);expect(s.source.zone).toBe("support");
 });
 it("does not invent future income plans below rating ten",async()=>{const s=lords("hand");s.e.state.conflicts=[];factionOf(s.e,HUMAN).influenceRating=9;action(s.e);expect((await bot(s.e).decide(input(s.e,[`sponsor:${s.source.id}`,"pass"]))).command.args.optionIds).toEqual(["pass"]);});
 it("keeps quotes isolated and resumes activation choices after restart",async()=>{const s=lords();const second={...structuredClone(s.c),id:s.c.id+"-int",type:"intrigue" as const,behaviorId:"conflict.dip-win-inf-1"};s.e.state.conflicts.push(second);action(s.e);const before=JSON.stringify(s.e.snapshot());s.e["fixedSupportPreviews"](HUMAN,s.source);expect(JSON.stringify(s.e.snapshot())).toBe(before);must(chooseAction(s.e,HUMAN,`activate:${s.source.id}`));const copy=restart(s.e);expect(bot(copy).rank(input(copy))).toEqual(bot(s.e).rank(input(s.e)));await settle(copy);expect(copy.state.instances[s.source.id].rotated).toBe(true);});
 it("withholds outcomes on concealed boards",()=>{const s=lords();injectCard(s.e,NARN,named("Warrior Caste"),"support").faceDown=true;action(s.e);expect(input(s.e).decision.options.find(o=>o.id===`activate:${s.source.id}`)?.fixedSupport).toBeUndefined();});
});
describe("permanent development aftermaths",()=>{
 it.each(["Exploit Opportunities","Successful Manipulation"])("plays %s through the native retained ability effect",async name=>{
  const s=aftermath(name),id=`aftermath:${s.source.id}`,i=input(s.e,[id,"pass"]),q=i.decision.options.find(o=>o.id===id)!.aftermathDevelopment!;expect(q.length).toBeGreaterThan(0);const original=s.e["deps"].catalog.get(s.host.definitionId)!;const prior=currentAbility(s.e.state,s.host,original,"intrigue",s.e["deps"].catalog);expect((await bot(s.e).decide(i)).command.args.optionIds).toEqual([id]);must(s.e.apply(HUMAN,(await bot(s.e).decide(i)).command));await settle(s.e);expect(currentAbility(s.e.state,s.host,original,"intrigue",s.e["deps"].catalog)).toBeGreaterThan(prior);expect(s.source.zone).toBe("support");expect(s.source.attachedTo).toBe(s.host.id);
 });
 it("values a real Debt of Gratitude discount for a future promotion",async()=>{const s=aftermath("Debt of Gratitude"),id=`aftermath:${s.source.id}`,i=input(s.e,[id,"pass"]),q=i.decision.options.find(o=>o.id===id)!.aftermathDevelopment!.find(q=>q.targetRef===s.target.id)!;expect(q.promotionBefore!-q.promotionAfter!).toBeGreaterThan(0);expect((await bot(s.e).decide(i)).command.args.optionIds).toEqual([id]);must(s.e.apply(HUMAN,(await bot(s.e).decide(i)).command));await settle(s.e);expect(s.source.attachedTo).toBe(s.target.id);expect(s.e["promotionCost"](factionOf(s.e,HUMAN),s.target)).toBe(q.promotionAfter);});
 it("does not buy a discount for an already Inner Circle participant",async()=>{const s=aftermath("Debt of Gratitude");s.target.zone="innerCircle";s.e["promptAftermath"]();const id=`aftermath:${s.source.id}`;expect((await bot(s.e).decide(input(s.e,[id,"pass"]))).command.args.optionIds).toEqual(["pass"]);});
 it("does not count a promotion discount twice below the native zero floor",async()=>{const s=aftermath("Debt of Gratitude");s.target.printedDelta={};const d=s.e["def"](s.target);s.e["deps"].catalog.set(d.id,{...d,printedCost:0});factionOf(s.e,HUMAN).sponsorActionGrants=[{id:"free-promotion",kind:"next-discount",amount:20,turn:s.e.state.turn}];s.e["promptAftermath"]();const q=input(s.e).decision.options.find(o=>o.id===`aftermath:${s.source.id}`)?.aftermathDevelopment?.find(q=>q.targetRef===s.target.id);expect(q?.promotionBefore).toBe(0);expect(q?.promotionAfter).toBe(0);expect((await bot(s.e).decide(input(s.e,[`aftermath:${s.source.id}`,"pass"]))).command.args.optionIds).toEqual(["pass"]);});
 it("executes Approval's native free promotion without granting a ready action",async()=>{const s=aftermath("Approval of the Grey",true),id=`aftermath:${s.source.id}`,i=input(s.e,[id,"pass"]);expect(i.decision.options.find(o=>o.id===id)!.aftermathDevelopment!.find(q=>q.targetRef===s.target.id)?.promoted).toBe(true);expect((await bot(s.e).decide(i)).command.args.optionIds).toEqual([id]);const applied=factionOf(s.e,HUMAN).appliedInfluence;injectCard(s.e,HUMAN,named("Successful Manipulation"),"hand");must(s.e.apply(HUMAN,(await bot(s.e).decide(i)).command));await settle(s.e);expect(s.target.zone).toBe("innerCircle");expect(s.target.rotated).toBe(true);expect(factionOf(s.e,HUMAN).appliedInfluence).toBe(applied);});
 it("requires the native Grey Council trait",()=>{const s=aftermath("Approval of the Grey");expect(input(s.e).decision.options.some(o=>o.id===`aftermath:${s.source.id}`)).toBe(false);});
 it.each(["Exploit Opportunities","Successful Manipulation","Debt of Gratitude","Approval of the Grey"])("keeps %s planning isolated and restartable",name=>{const s=aftermath(name,name==="Approval of the Grey"),before=JSON.stringify(s.e.snapshot());s.e["aftermathDevelopmentPreviews"](HUMAN,s.source,s.c);expect(JSON.stringify(s.e.snapshot())).toBe(before);const copy=restart(s.e);expect(bot(copy).rank(input(copy))).toEqual(bot(s.e).rank(input(s.e)));});
 it("withholds development outcomes on concealed boards",()=>{const s=aftermath("Successful Manipulation");injectCard(s.e,NARN,named("Warrior Caste"),"support").faceDown=true;s.e["promptAftermath"]();expect(input(s.e).decision.options.find(o=>o.id===`aftermath:${s.source.id}`)!.aftermathDevelopment).toBeUndefined();});
 it("keeps unknown opponent hands and deck order out of development ranking",()=>{const s=aftermath("Successful Manipulation"),ranked=bot(s.e).rank(input(s.e));for(const c of Object.values(s.e.state.instances))if(c.ownerSeat===NARN&&["hand","deck"].includes(c.zone))c.definitionId=named("Shadow Strike").id;s.e.state.deckOrder[NARN].reverse();expect(bot(s.e).rank(input(s.e))).toEqual(ranked);});
});
it("classifies Level's empty public plan as a supported decline",async()=>{const s=setup("Level the Playing Field");contest(s.e,s.host.id);for(const c of Object.values(s.e.state.instances))if(c.controllerSeat===HUMAN&&s.e["inPlay"](c))c.rotated=true;action(s.e);const id=`play:${s.source.id}`,i=input(s.e,[id,"pass"]),score=bot(s.e).rank(i).find(o=>o.id===id)!;expect(score.score).toBeLessThan(0);expect(score.reason).not.toMatch(/unmodeled/i);expect((await bot(s.e).decide(i)).command.args.optionIds).toEqual(["pass"]);});


it("prices a debt target choice rather than attaching to an existing Inner Circle member",async()=>{
 const s=aftermath("Debt of Gratitude");s.c.commitments.unshift({...s.c.commitments[0],instanceId:s.host.id,entryGeneration:s.host.entryGeneration});s.e["promptAftermath"]();
 expect(s.e["aftermathTargets"](HUMAN,s.c,"any-participant",undefined,s.e["behavior"](s.source)!.aftermath)).not.toContain(s.host.id);must(play(s.e,HUMAN,`aftermath:${s.source.id}`));await settle(s.e);expect(s.source.attachedTo).toBe(s.target.id);
});
it("does not value printed gains blocked by Nowhere But Down",async()=>{
 const s=aftermath("Successful Manipulation"),block=injectCard(s.e,NARN,named("Nowhere But Down"),"support");block.attachedTo=s.host.id;s.e["promptAftermath"]();
 const id=`aftermath:${s.source.id}`,i=input(s.e,[id,"pass"]);expect(i.decision.options.find(o=>o.id===id)!.aftermathDevelopment!.every(q=>q.abilityChanges.every(c=>c.amount===0))).toBe(true);expect((await bot(s.e).decide(i)).command.args.optionIds).toEqual(["pass"]);
});
it("does not recommend a neutralizing sponsor for recurring support",async()=>{
 const s=lords("hand"),cloud=injectCard(s.e,HUMAN,named("Cloud of Doom"),"discard");s.host.marks.doom=20;s.e["applyOps"](HUMAN,cloud,[{op:"turnRule",kind:"doom-rotation-damage"}],[]);action(s.e);
 const id=`sponsor:${s.source.id}`,i=input(s.e,[id,"pass"]),quotes=i.decision.options.find(o=>o.id===id)?.fixedSupport??[];expect(quotes.filter(q=>q.rotationRef===s.host.id).every(q=>q.rotationRisk)).toBe(true);expect((await bot(s.e).decide(i)).command.args.optionIds).toEqual(["pass"]);expect(s.host.rotated).toBe(false);expect(s.host.neutralized).toBe(false);
});
it("reclassifies concealed Level offers without reading their identities",()=>{
 const s=setup("Level the Playing Field");contest(s.e,s.host.id);const hidden=injectCard(s.e,NARN,named("Warrior Caste"),"support");hidden.faceDown=true;action(s.e);const id=`play:${s.source.id}`,i=input(s.e,[id,"pass"]);expect(bot(s.e).rank(i).find(o=>o.id===id)?.reason).not.toMatch(/unmodeled/i);
});


it.each(["Exploit Opportunities","Successful Manipulation"])("R1 retained %s requires Intrigue and loses its bonus while blanked/removed",async name=>{
 const s=aftermath(name),id=`aftermath:${s.source.id}`;s.c.type="diplomacy";s.e["promptAftermath"]();expect(input(s.e).decision.options.some(o=>o.id===id)).toBe(false);s.c.type="intrigue";s.e["promptAftermath"]();
 const before=currentAbility(s.e.state,s.host,s.e["def"](s.host),"intrigue",s.e["deps"].catalog);must(play(s.e,HUMAN,id));await settle(s.e);const gained=currentAbility(s.e.state,s.host,s.e["def"](s.host),"intrigue",s.e["deps"].catalog);expect(gained).toBeGreaterThan(before);
 s.source.suppressed=true;expect(currentAbility(s.e.state,s.host,s.e["def"](s.host),"intrigue",s.e["deps"].catalog)).toBe(before);s.source.suppressed=false;expect(currentAbility(s.e.state,s.host,s.e["def"](s.host),"intrigue",s.e["deps"].catalog)).toBe(gained);
 const duplicate=injectCard(s.e,HUMAN,named(name),"hand");expect(s.e["aftermathLegal"](HUMAN,duplicate,s.c)).toBe(false);s.e["removeInstance"](s.source,"discard");expect(currentAbility(s.e.state,s.host,s.e["def"](s.host),"intrigue",s.e["deps"].catalog)).toBe(before);
});
it("R1 Debt targets the initiator's own supporting participant, not one that opposed (R2:p122:e11; owner's printed card)",()=>{const s=aftermath("Debt of Gratitude");s.c.commitments[0].role="oppose";s.e["promptAftermath"]();expect(input(s.e).decision.options.some(o=>o.id===`aftermath:${s.source.id}`)).toBe(false);s.c.commitments[0].role="support";s.e["promptAftermath"]();expect(input(s.e).decision.options.some(o=>o.id===`aftermath:${s.source.id}`)).toBe(true);s.c.initiatorSeat=NARN;expect(s.e["aftermathLegal"](HUMAN,s.source,s.c)).toBe(false);s.c.initiatorSeat=HUMAN;s.target.zone="innerCircle";s.e["promptAftermath"]();expect(input(s.e).decision.options.some(o=>o.id===`aftermath:${s.source.id}`)).toBe(false);});
it("R2:p9:e10 Approval targets a nonparticipant but requires a Minbari faction",()=>{const s=aftermath("Approval of the Grey",true);s.c.commitments=[];s.e["promptAftermath"]();expect(input(s.e).decision.options.some(o=>o.id===`aftermath:${s.source.id}`)).toBe(true);factionOf(s.e,HUMAN).race="Human";s.e["promptAftermath"]();expect(input(s.e).decision.options.some(o=>o.id===`aftermath:${s.source.id}`)).toBe(false);});
it("R2:p10:e1 Approval promotes a neutralized Grey Council character",async()=>{const s=aftermath("Approval of the Grey",true);s.target.neutralized=true;s.c.commitments=[];s.e["promptAftermath"]();const q=input(s.e).decision.options.find(o=>o.id===`aftermath:${s.source.id}`)!.aftermathDevelopment!.find(q=>q.targetRef===s.target.id)!;expect(q.promoted).toBe(true);injectCard(s.e,HUMAN,named("Successful Manipulation"),"hand");must(play(s.e,HUMAN,`aftermath:${s.source.id}`));await settle(s.e);expect(s.target.zone).toBe("innerCircle");expect(s.target.neutralized).toBe(true);});
it("R2:p9:e12-13 Approval demotes on blanking/removal, restores on unblanking, and does not undo external demotion",async()=>{
 const s=aftermath("Approval of the Grey",true);must(play(s.e,HUMAN,`aftermath:${s.source.id}`));await settle(s.e);expect(s.source.attachedTo).toBe(s.target.id);expect(s.source.zone).toBe("support");
 s.source.suppressed=true;s.e["reconcileOngoingPromotions"]();expect(s.target.zone).toBe("support");const copy=restart(s.e);copy.state.instances[s.source.id].suppressed=false;copy["reconcileOngoingPromotions"]();expect(copy.state.instances[s.target.id].zone).toBe("innerCircle");
 s.source.suppressed=false;s.e["reconcileOngoingPromotions"]();expect(s.target.zone).toBe("innerCircle");s.e["moveZone"](s.target,"support");s.e["reconcileOngoingPromotions"]();expect(s.target.zone).toBe("support");const duplicate=injectCard(s.e,HUMAN,named("Approval of the Grey"),"hand");expect(s.e["aftermathLegal"](HUMAN,duplicate,s.c)).toBe(false);s.e["moveZone"](s.target,"innerCircle");s.e["removeInstance"](s.source,"discard");expect(s.target.zone).toBe("support");
});
it("Approval never promotes a stolen character into the new controller's Inner Circle",async()=>{const s=aftermath("Approval of the Grey",true);must(play(s.e,HUMAN,`aftermath:${s.source.id}`));await settle(s.e);s.target.controllerSeat=NARN;s.e["reconcileOngoingPromotions"]();expect(s.target.zone).toBe("support");s.source.suppressed=true;s.e["reconcileOngoingPromotions"]();s.source.suppressed=false;s.e["reconcileOngoingPromotions"]();expect(s.target.zone).toBe("support");});
it("Approval's old entry cannot demote a returning character",async()=>{const s=aftermath("Approval of the Grey",true);must(play(s.e,HUMAN,`aftermath:${s.source.id}`));await settle(s.e);s.target.entryGeneration++;s.source.suppressed=true;s.e["reconcileOngoingPromotions"]();expect(s.target.zone).toBe("innerCircle");});

it("rebuilds Approval reconciliation after restoring into an existing engine",async()=>{const s=aftermath("Approval of the Grey",true);must(play(s.e,HUMAN,`aftermath:${s.source.id}`));await settle(s.e);const packet=s.e.exportPublicReconstruction(HUMAN);expect(reconstructPublicState(packet,packet.binding,s.e["deps"].catalog.values()).engine.state.instances[s.source.id].ongoingPromotion).toEqual(s.source.ongoingPromotion);const snapshot=s.e.snapshot(),other=new Engine(s.e.state.matchId,s.e.state.manifest,[],1,{catalog:s.e["deps"].catalog},startAction().snapshot());other["reconcileOngoingPromotions"]();other.restore(snapshot);other.state.instances[s.source.id].suppressed=true;other["reconcileOngoingPromotions"]();expect(other.state.instances[s.target.id].zone).toBe("support");});
