import {describe,it,expect} from "vitest";
import {HeuristicAgent,currentAbility} from "@b5/engine-kernel";
import {HUMAN,NARN,startAction,factionOf,must,play} from "./helpers";
import {injectCard,restart} from "./peace-and-order-five-fixtures";
import {conflictFor} from "./passive-wave-fixtures";
const ids=["owner:468","owner:709"];
function setup(id:string){const e=startAction(),ability=id==="owner:468"?"psi" as const:"diplomacy" as const;for(const f of e.state.factions){f.influenceRating=15;f.appliedInfluence=0;e.state.preferences[f.seatId]={autoDeclineOptional:false};}for(const c of e["hand"](HUMAN))e["moveZone"](c,"discard");const host=e.state.instances[factionOf(e,HUMAN).ambassadorInstanceId!],rival=e.state.instances[factionOf(e,NARN).ambassadorInstanceId!];e["deps"].catalog.set(host.definitionId,{...e["def"](host),printedAbilities:{diplomacy:3,intrigue:7,leadership:2,psi:3},boldTraits:["Ambassador's Assistant"],behaviorRefsByRuleset:{}});e["deps"].catalog.set(rival.definitionId,{...e["def"](rival),printedAbilities:{diplomacy:0,intrigue:0,leadership:0,psi:0},behaviorRefsByRuleset:{}});host.rotated=true;const source=injectCard(e,HUMAN,e["deps"].catalog.get(id)!,"hand"),c=conflictFor(e,host.id,ability);c.commitments[0].role="support";c.commitments[0].entryGeneration=host.entryGeneration;c.won=true;c.status="resolved";c.support=5;c.opposition=0;e.state.phase="resolution";e.state.substep="aftermath";e.state.resolvingConflictId=c.id;e.state.resolutionQueue=[c.id];e.state.cursor=e["turnOrder"]().indexOf(HUMAN);e.state.aftermathMarks=[];e.state.pending=null;return {e,host,rival,source,c,ability};}
const byBehavior=(s:ReturnType<typeof setup>,ref:string)=>[...s.e["deps"].catalog.values()].find(d=>d.behaviorRefsByRuleset[s.e.state.manifest.rulesetId]===ref)!;
const value=(s:ReturnType<typeof setup>)=>currentAbility(s.e.state,s.host,s.e["def"](s.host),s.ability,s.e["deps"].catalog);
const quote=(s:ReturnType<typeof setup>)=>s.e["abilityAftermathPreview"](HUMAN,s.source,s.c);
function input(s:ReturnType<typeof setup>){s.e.state.aftermathMarks=[];s.e.state.cursor=s.e["turnOrder"]().indexOf(HUMAN);s.e["promptAftermath"]();const observation=s.e.project(HUMAN);return {observation,decision:observation.pending!.decision!,rememberedEvents:[],budget:{maxSteps:1,deadlineMs:1000}};}
const bot=(s:ReturnType<typeof setup>)=>new HeuristicAgent(s.e["deps"].catalog.values());
const score=(s:ReturnType<typeof setup>)=>bot(s).rank(input(s)).find(o=>o.id===`aftermath:${s.source.id}`)!;
function income(s:ReturnType<typeof setup>){const base=[...s.e["deps"].catalog.values()].find(d=>d.primaryType==="conflict")!;return {...base,id:"two-point-income",identityKey:"two-point-income",personalityKey:null,identityClass:"multiple" as const,printedRace:null,raceRestricted:false,printedCost:0,behaviorRefsByRuleset:{[s.e.state.manifest.rulesetId]:"conflict.dip-win-inf-1"}};}
function later(s:ReturnType<typeof setup>,committed=true){
 const definition=income(s);
 const card=injectCard(s.e,HUMAN,definition,"support"),c:typeof s.c={...structuredClone(s.c),id:"later-two-point-income",status:"initiated",won:null,type:"diplomacy",cardInstanceId:card.id,behaviorId:"conflict.dip-win-inf-1",commitments:committed?[{...s.c.commitments[0],sourceAbility:"diplomacy",asAbility:"diplomacy"}]:[]};
 s.e.state.conflicts.push(c);
 if(s.ability==="psi")s.e.state.participationEffects=[{id:"revealed-native-use-psi",kind:"resolution-psi",turn:s.e.state.turn,sourceSeat:HUMAN,targetId:s.host.id,generation:s.host.entryGeneration,conflictId:c.id}];
 c.automaticOpposition=committed?s.e["publicConflictStrength"](c)!.support:0;return c;
}

describe.each(ids)("%s contextual two-point participant improvement",id=>{
 it("matches the exact native gain through a full aftermath command",()=>{
  const s=setup(id),before=value(s),snapshot=s.e.snapshot(),q=quote(s);
  expect(q).toBeDefined();expect(s.e.snapshot()).toEqual(snapshot);
  input(s);must(play(s.e,HUMAN,`aftermath:${s.source.id}`));expect(value(s)).toBe(before+2);
  if(id==="owner:468"){
   expect(s.source).toMatchObject({zone:"support",attachedTo:s.host.id});
   expect(s.host.printedDelta.psi).toBeUndefined();
   const restored=restart(s.e);
   expect(currentAbility(restored.state,restored.state.instances[s.host.id],s.e["def"](s.host),"psi",s.e["deps"].catalog)).toBe(before+2);
   s.source.suppressed=true;expect(value(s)).toBe(before);
   s.source.suppressed=false;expect(value(s)).toBe(before+2);
   s.e["removeInstance"](s.source,"discard");expect(value(s)).toBe(before);
  }else{
   expect(s.source.zone).toBe("discard");
   s.e["moveZone"](s.source,"removed");expect(value(s)).toBe(before+2);
  }
 });
 it("declines inert gains without a static ability-point bonus",async()=>{const s=setup(id);expect(score(s).score).toBeLessThan(0);expect((await bot(s).decide(input(s))).command.args.optionIds).toEqual(["pass"]);});
 it("selects the card when the native gain crosses an already-committed reward margin",async()=>{const s=setup(id),c=later(s),q=quote(s)!;expect(q.before.find(p=>p.id===c.id)!.margin).toBe(0);expect(q.after.find(p=>p.id===c.id)!.margin).toBe(2);expect(q.future).toBeUndefined();const before=value(s),cmd=(await bot(s).decide(input(s))).command;expect(cmd.args.optionIds).toEqual([`aftermath:${s.source.id}`]);must(s.e.apply(HUMAN,cmd));expect(value(s)).toBe(before+2);});
 it("does not credit uncommitted participation or an already sufficient reward",()=>{const s=setup(id),c=later(s,false);expect(score(s).score).toBeLessThan(0);c.commitments=[{...s.c.commitments[0],sourceAbility:"diplomacy",asAbility:"diplomacy"}];c.automaticOpposition=0;expect(score(s).score).toBeLessThan(0);});
 it("honors native Nowhere but Down prevention and withholds future credit",()=>{const s=setup(id);later(s);const block=injectCard(s.e,HUMAN,byBehavior(s,"aftermath.nowhere-but-down"),"support");block.attachedTo=s.host.id;const before=value(s),q=quote(s)!;expect(q.future).toBeUndefined();expect(score(s).score).toBeLessThan(0);input(s);must(play(s.e,HUMAN,`aftermath:${s.source.id}`));expect(value(s)).toBe(before);});
 it("follows the printed conflict type, won or lost, and needs an own non-leader participant on the table (R1 p. 19)",()=>{const s=setup(id);s.c.won=false;expect(quote(s)).toBeDefined();const type=s.c.type;s.c.type="intrigue";expect(quote(s)).toBeUndefined();s.c.type=type;s.c.won=true;s.c.commitments[0].role="leader";expect(quote(s)).toBeUndefined();s.c.commitments[0].role="support";s.e["moveZone"](s.host,"discard");expect(quote(s)).toBeUndefined();});
 it("preserves snapshot state, restart equality and the hidden-information boundary",()=>{const s=setup(id);later(s);const before=s.e.snapshot(),q=quote(s);expect(q).toBeDefined();expect(s.e.snapshot()).toEqual(before);const e=restart(s.e);expect(e["abilityAftermathPreview"](HUMAN,e.state.instances[s.source.id],e.state.conflicts.find(c=>c.id===s.c.id)!)).toEqual(q);for(const c of Object.values(s.e.state.instances))if(c.ownerSeat===NARN&&["hand","deck"].includes(c.zone))c.definitionId="owner:1322";s.e.state.deckOrder[HUMAN].reverse();expect(quote(s)).toEqual(q);});
 it("keeps native quotes chooser-only and reports withheld quotes as unmodeled",()=>{const s=setup(id);input(s);expect(s.e.project(HUMAN).pending!.decision!.options.some(o=>o.abilityAftermath)).toBe(true);expect(s.e.project(NARN).pending!.decision!.options.every(o=>!o.abilityAftermath)).toBe(true);s.rival.faceDown=true;expect(quote(s)).toBeUndefined();expect(score(s).coverage).toBe("unmodeled");});
});

it("Into Their Own rejects a participant without the assistant trait",()=>{const s=setup("owner:709");s.e["deps"].catalog.set(s.host.definitionId,{...s.e["def"](s.host),boldTraits:[]});expect(quote(s)).toBeUndefined();expect(input(s).decision.options.some(o=>o.id===`aftermath:${s.source.id}`)).toBe(false);});
it("Into Their Own uses the first native eligible assistant, skipping an earlier non-assistant",()=>{const s=setup("owner:709"),other=injectCard(s.e,HUMAN,{...s.e["def"](s.host),id:"non-assistant",identityKey:"non-assistant",personalityKey:"non-assistant",boldTraits:[]},"support");s.c.commitments.unshift({...s.c.commitments[0],instanceId:other.id,entryGeneration:other.entryGeneration});expect(quote(s)!.targetRef).toBe(s.host.id);});
it("Into Their Own recognizes a conditional held Diplomacy plan only if the gain matters",()=>{const s=setup("owner:709"),base=income(s);injectCard(s.e,HUMAN,{...base,id:"held-diplomacy",identityKey:"held-diplomacy",printedRace:null,raceRestricted:false,printedCost:0},"hand");s.e["deps"].catalog.set(s.rival.definitionId,{...s.e["def"](s.rival),printedAbilities:{diplomacy:6}});expect(quote(s)!.future).toBeDefined();expect(score(s).score).toBeGreaterThan(0);s.host.readySkips=[{id:"skip-assistant-ready",generation:s.host.entryGeneration,turn:s.e.state.turn+1}];expect(score(s).score).toBeLessThan(0);});
it("Exercises of the Mind does not pretend to improve Diplomacy without a native Psi substitution",()=>{const s=setup("owner:468"),c=later(s);s.e.state.participationEffects=[];const q=quote(s)!;expect(q.before.find(p=>p.id===c.id)!.margin).toBe(q.after.find(p=>p.id===c.id)!.margin);expect(score(s).score).toBeLessThan(0);});
it("Exercises of the Mind does not assume hidden inspection rewards are currency",()=>{const s=setup("owner:468"),card=injectCard(s.e,HUMAN,byBehavior(s,"conflict.telepathic-scan"),"hand");expect(card).toBeDefined();expect(quote(s)!.future).toBeDefined();expect(score(s).score).toBeLessThan(0);});

it("Exercises of the Mind adds to Vorlon Enhancement and discards with its host [R1 p13, R2 p134]",()=>{
 const s=setup("owner:468"),vorlon=injectCard(s.e,HUMAN,byBehavior(s,"enhancement.vorlon-enhancement"),"support");
 vorlon.attachedTo=s.host.id;
 expect(value(s)).toBe(15);
 input(s);must(play(s.e,HUMAN,`aftermath:${s.source.id}`));
 expect(value(s)).toBe(17);
 const duplicate=injectCard(s.e,HUMAN,s.e["def"](s.source),"hand");
 expect(s.e["aftermathTargets"](HUMAN,s.c,"any-participant",undefined,s.e["behavior"](duplicate)!.aftermath)).not.toContain(s.host.id);
 s.e["removeInstance"](s.host,"discard");
 expect(s.source.zone).toBe("discard");
});

it("Exercises of the Mind needs an eligible telepath and cannot sustain temporary Psi by itself [R2 p35]",()=>{
 const s=setup("owner:468");
 s.e["deps"].catalog.set(s.host.definitionId,{...s.e["def"](s.host),printedAbilities:{diplomacy:3}});
 expect(input(s).decision.options.some(o=>o.id===`aftermath:${s.source.id}`)).toBe(false);
 s.host.continuous.push({sourceId:s.host.id,ability:"psi",amount:6,until:"endOfTurn",createsPsi:true});
 input(s);must(play(s.e,HUMAN,`aftermath:${s.source.id}`));
 expect(value(s)).toBe(8);
 s.host.continuous=[];
 expect(value(s)).toBe(0);
 s.host.zeroed=true;
 expect(value(s)).toBe(0);
});
