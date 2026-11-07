import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard} from "./power-basis-card-fixtures";
import {conflictFor} from "./passive-wave-fixtures";
export const timingRefs:Record<string,string>={"owner:38":"conflict.affirmation-of-peace","owner:218":"contingency.centauri-festival","owner:368":"contingency.diplomatic-payoff","owner:433":"enhancement.elder-statesman","owner:1109":"aftermath.political-pull"};
export const timingIds=Object.keys(timingRefs);
export function timingSetup(id="owner:433",peer?:CardDefinition){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(timingRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});s.seat.influenceRating=15;s.other.influenceRating=14;
 const centauri=peer?.primaryType==="character" && peer.printedRace==="Centauri" && !getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.character?.cannotHostContingency?peer:[...s.catalog.values()].find(c=>c.primaryType==="character" && c.printedRace==="Centauri" && c.coverageByRuleset["published-original-v1"]==="enabled")!;
 const receiver=id==="owner:218"?injectCard(s.engine,HUMAN,centauri,"support"):peer?.primaryType==="character" && id==="owner:433"?injectCard(s.engine,NARN,peer,"support"):s.host;
 const base=s.catalog.get("fixture.human.diplomat")!,holder={...base,id:"fixture.timing.action-holder",identityKey:"fixture.timing.action-holder",personalityKey:"fixture.timing.action-holder",name:"Action holder",printedCost:0,behaviorRefsByRuleset:{}};s.catalog.set(holder.id,holder);injectCard(s.engine,HUMAN,holder,"hand");
 const aftermath=s.catalog.get("fixture.aftermath.destined");if(aftermath)injectCard(s.engine,HUMAN,aftermath,"hand");
 s.engine.state.tensions["Narn->Centauri"]=4;s.engine.state.tensions["Human->Centauri"]=3;s.engine.state.tensions["Centauri->Narn"]=4;
 return {...s,get subject(){return s.engine.state.instances[s.subject.id];},get host(){return s.engine.state.instances[s.host.id];},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;},get receiver(){return s.engine.state.instances[receiver.id];}};
}
export type TimingSetup=ReturnType<typeof timingSetup>;
export function enterTiming(s:TimingSetup){
 const id=s.definition.id;
 if(id==="owner:218" || id==="owner:368"){
  must(chooseAction(s.engine,HUMAN,`place:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="attach-contingency")must(play(s.engine,HUMAN,id==="owner:218"?s.receiver.id:s.host.id));expect(s.subject.faceDown).toBe(true);return;
 }
 if(id==="owner:433"){
  must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
  for(let n=0;n<12 && s.subject.attachedTo!==s.receiver.id;n++){
   const pending=s.engine.state.pending;if(!pending || ["action","response"].includes(String(pending.resume.flow)))break;
   const pick=pending.options.some(o=>o.id===s.receiver.id)?s.receiver.id:pending.options.some(o=>o.id===s.host.id)?s.host.id:pending.options[0].id;must(play(s.engine,pending.chooserSeat,pick));
  }
  expect(s.subject.zone).toBe("support");expect(s.subject.attachedTo).toBe(s.receiver.id);return;
 }
 if(id==="owner:1109"){
  const c=conflictFor(s.engine,s.host.id);c.type="diplomacy";c.status="resolved";c.won=true;s.engine.state.phase="resolution";s.engine.state.resolvingConflictId=c.id;s.engine.state.resolutionQueue=[c.id];s.engine.state.cursor=0;
  s.engine.state.pending={decisionId:"pull-entry",chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:"Play Political Pull"}],min:1,max:1,resume:{flow:"aftermath"}};
  must(play(s.engine,HUMAN,`aftermath:${s.subject.id}`));expect(s.subject.zone).toBe("support");expect(s.subject.enhancedFactionSeat).toBe(HUMAN);
  s.engine.state.phase="action";s.engine.state.substep="action";s.engine.state.pending=null;delete s.engine.state.resolvingConflictId;s.engine.state.passMarks=[];return;
 }
 s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.seat.conflictDeclared=false;s.engine["promptConflict"]();must(play(s.engine,HUMAN,`declare:${s.subject.id}`));
 for(let n=0;n<10 && s.engine.state.phase==="conflict";n++){const pending=s.engine.state.pending!;must(play(s.engine,pending.chooserSeat,"decline"));}
 expect(s.engine.state.phase).toBe("action");expect(s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subject.id)).toBeDefined();
}
export function startTimingVote(s:TimingSetup){const def=[...s.catalog.values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="event.call-vote")!,event=injectCard(s.engine,HUMAN,def,"hand");must(chooseAction(s.engine,HUMAN,`play:${event.id}`));while(s.engine.state.pending?.resume.flow==="card-play-negation")must(play(s.engine,s.engine.state.pending.chooserSeat,"decline"));return event;}
export function settleTimingVote(s:TimingSetup,ballots:Record<string,string>={[HUMAN]:"yes",[NARN]:"yes"},revealFestival=false){
 for(let n=0;n<60;n++){
  const pending=s.engine.state.pending;if(!pending)break;const flow=String(pending.resume.flow);
  if(flow==="council-vote-order")must(play(s.engine,pending.chooserSeat,pending.options[0].id));
  else if(flow==="response" && ["duringCouncilVote","councilVotePassed"].includes(String(pending.resume.trigger))){const option=revealFestival && pending.resume.trigger==="councilVotePassed"?pending.options.find(o=>o.id===`reveal:${s.subject.id}`)?.id:undefined;must(play(s.engine,pending.chooserSeat,option??"decline"));}
  else if(flow==="vote")must(play(s.engine,pending.chooserSeat,ballots[pending.chooserSeat]??"abstain"));
  else if(flow==="council-discard")must(play(s.engine,pending.chooserSeat,pending.options[0].id));
  else break;
 }
 expect(s.engine.state.voteRound).toBeUndefined();expect(s.engine.state.councilVoteEffect).toBeUndefined();
}
export function snapshotTiming(s:TimingSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function probeTiming(definition:CardDefinition,peer?:CardDefinition){
 const s=timingSetup(definition.id,peer);
 const candidate=peer?.primaryType==="character" && peer.id===s.receiver.definitionId?s.receiver:peer?injectCard(s.engine,HUMAN,peer,"support"):undefined;
 if(candidate && peer?.primaryType==="character" && ["owner:218","owner:368"].includes(definition.id)){
  const hosts=s.engine["contingencyHosts"](HUMAN,s.subject,s.engine["behavior"](s.subject)!.contingency!).map(card=>card.id);
  if(definition.id==="owner:368")expect(hosts.includes(candidate.id)).toBe(candidate.id===s.host.id);
  else expect(hosts.includes(candidate.id)).toBe(peer.printedRace==="Centauri" && !getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.character?.cannotHostContingency);
 }
 if(candidate && peer?.primaryType==="enhancement" && definition.id==="owner:433"){
  const effect=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.enhancement;
  if(effect && ["character","any-in-play"].includes(effect.attachTo??"") && s.engine["enhancementAttachmentLegal"](candidate,s.receiver))candidate.attachedTo=s.receiver.id;
  else if(effect?.targetFaction)candidate.enhancedFactionSeat=HUMAN;
 }
 if(peer?.primaryType==="conflict" && definition.id==="owner:1109"){
  const oldLength=s.engine.state.conflicts.length,conflict=conflictFor(s.engine,s.host.id),type=peer.subtypes.find(t=>["Diplomacy","Intrigue","Military","Psi","Leadership"].includes(t))?.toLowerCase()??getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict?.conflictType??"intrigue";
  conflict.type=type;conflict.won=true;conflict.status="resolved";expect(s.engine["aftermathLegal"](HUMAN,s.subject,conflict)).toBe(type==="diplomacy");s.engine.state.conflicts.splice(oldLength);
 }
 enterTiming(s);
 if(definition.id==="owner:38"){
  const c=s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subject.id)!;s.host.printedDelta.diplomacy=12;must(chooseAction(s.engine,HUMAN,`support:${s.host.id}:${c.id}`));
  const before=s.seat.influenceRating,b5=s.engine.state.babylon5Influence,tension=s.engine.state.tensions["Narn->Centauri"];s.engine.state.pending=null;s.engine["beginResolution"]();s.engine["pump"]();expect(s.engine.state.tensions["Narn->Centauri"]).toBe(tension-1);settleTimingVote(s);expect(s.seat.influenceRating).toBe(before+2);expect(s.engine.state.babylon5Influence).toBe(b5+2);
 }else if(definition.id==="owner:218"){
  const inward=s.engine.state.tensions["Narn->Centauri"],outward=s.engine.state.tensions["Centauri->Narn"];startTimingVote(s);settleTimingVote(s,undefined,true);expect(s.engine.state.tensions["Narn->Centauri"]).toBe(inward-1);expect(s.engine.state.tensions["Centauri->Narn"]).toBe(outward);expect(s.subject.zone).toBe("discard");
 }else if(definition.id==="owner:433"){
  const before=currentAbility(s.engine.state,s.receiver,s.catalog.get(s.receiver.definitionId)!,"diplomacy",s.catalog);startTimingVote(s);settleTimingVote(s);expect(s.subject.effectCounters?.councilYes).toBe(1);expect(currentAbility(s.engine.state,s.receiver,s.catalog.get(s.receiver.definitionId)!,"diplomacy",s.catalog)).toBe(before+(peer?.id==="owner:433" && candidate?.attachedTo===s.receiver.id?2:1));
 }else if(definition.id==="owner:368"){
  startTimingVote(s);expect(s.engine.state.pending?.options.map(o=>o.id)).toContain(`reveal:${s.subject.id}`);must(play(s.engine,HUMAN,`reveal:${s.subject.id}`));expect(s.engine.state.voteRound).toBeUndefined();expect(s.host.rotated).toBe(true);expect(s.seat.powerBonus).toBe(-1);expect(s.subject.zone).toBe("discard");
 }else{
  startTimingVote(s);for(let n=0;n<10 && s.engine.state.pending?.resume.flow==="council-vote-order";n++){const p=s.engine.state.pending!;must(play(s.engine,p.chooserSeat,HUMAN));}
  expect(s.engine.state.pending?.options.map(o=>o.id)).toContain(`cancel-vote:${s.subject.id}`);must(play(s.engine,HUMAN,`cancel-vote:${s.subject.id}`));expect(s.subject.zone).toBe("discard");expect(s.engine.state.voteRound).toBeUndefined();
 }
 snapshotTiming(s);return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,currentAbility,conflictFor};
