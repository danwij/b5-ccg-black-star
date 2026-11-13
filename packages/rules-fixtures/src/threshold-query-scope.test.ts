import {describe,it,expect,vi} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import * as stats from "../../engine-kernel/src/stats";
import {HUMAN,NARN,startAction} from "./helpers";
import {injectCard} from "./card-matrix/inject";

function referenceThreshold(engine:Engine){
 const state=engine.state,catalog=engine["deps"].catalog;
 const locations=Object.values(state.instances).reduce((sum,card)=>{
  if(!["support","innerCircle"].includes(card.zone)||card.faceDown||card.neutralized||stats.cardTextBlanked(state,card,catalog))return sum;
  return sum+(getBehavior(catalog.get(card.definitionId)?.behaviorRefsByRuleset[state.manifest.rulesetId])?.location?.shadowWarThresholdAdjustment??0);
 },0);
 return 20+locations+stats.tableEnhancements(state,catalog).reduce((sum,{effect})=>sum+(effect.shadowWarThresholdAdjustment??0)+(effect.shadowWarThresholdPerBabylon?Math.floor(stats.effectiveBabylonInfluence(state,catalog)/effect.shadowWarThresholdPerBabylon):0),0);
}
function referenceMilestone(engine:Engine){
 const s=engine.state;if(s.relations.some(r=>r.kind==="war"))s.warObservedTurn=s.turn;
 const threshold=referenceThreshold(engine);
 if(!s.shadowWar&&!s.shadowWarHasBegun&&!s.shadowVorlonInfluenceLocked&&engine["permanentElder"]("shadow")<threshold&&engine["permanentElder"]("vorlon")<threshold&&engine["effectiveBabylonInfluence"]()>=20)s.babylonReachedTwentyBeforeShadowWar=true;
}

describe("short-lived threshold and pressure query scopes",()=>{
 it("matches the original full scan after provider, attachment and lifetime changes",()=>{
  const e=startAction(),s=e.state,catalog=e["deps"].catalog;
  const providers=[...catalog.values()].filter(d=>{const b=getBehavior(d.behaviorRefsByRuleset[s.manifest.rulesetId]);return b?.location?.shadowWarThresholdAdjustment!==undefined||b?.enhancement?.shadowWarThresholdAdjustment!==undefined||b?.enhancement?.shadowWarThresholdPerBabylon;}).map(d=>injectCard(e,HUMAN,d,"support"));
  expect(providers.length).toBeGreaterThan(1);
  const check=()=>{const before=e.snapshot(),expected=referenceThreshold(e);expect(stats.shadowWarThreshold(s,catalog)).toBe(expected);expect(stats.withProjectionStatCache(s,catalog,()=>stats.shadowWarThreshold(s,catalog))).toBe(expected);expect(e.snapshot()).toEqual(before);};
  for(const influence of [0,19,20,25]){s.babylon5Influence=influence;check();}
  for(const source of providers){source.neutralized=true;check();source.neutralized=false;source.suppressed=true;check();source.suppressed=false;source.faceDown=true;check();source.faceDown=false;source.entryGeneration++;source.controllerSeat=NARN;check();source.zone="discard";check();source.zone="support";}
  const blanker=[...catalog.values()].find(d=>getBehavior(d.behaviorRefsByRuleset[s.manifest.rulesetId])?.enhancement?.blankHostWhileAttached)!;
  const source=injectCard(e,HUMAN,blanker,"support");source.attachedTo=providers[0].id;check();source.neutralized=true;check();delete s.instances[source.id];check();
  stats.withProjectionStatCache(s,catalog,()=>{stats.shadowWarThreshold(s,catalog);stats.withoutProjectionStatCache(s,()=>{providers[0].suppressed=true;});expect(stats.shadowWarThreshold(s,catalog)).toBe(referenceThreshold(e));});
 });

 it.each(["ordinary","war","begun","locked"])("preserves milestone state and war bookkeeping: %s",mode=>{
  const e=startAction(),catalog=e["deps"].catalog;
  for(const babylon of [0,19,20,23])for(const elder of [0,19,20,21]){
   const snapshot=e.snapshot();e.state.babylon5Influence=babylon;e.state.shadowInfluence=elder;e.state.shadowWar=mode==="war";e.state.shadowWarHasBegun=mode==="begun";e.state.shadowVorlonInfluenceLocked=mode==="locked";
   e.state.relations.push({id:"test-war",kind:"war",parties:[HUMAN,NARN]});
   const r=new Engine(e.state.matchId,e.state.manifest,[],1,{catalog},e.snapshot());referenceMilestone(r);e["recordBabylonMilestone"]();expect(e.snapshot()).toEqual(r.snapshot());
   if(!r.state.shadowWar){const threshold=referenceThreshold(r);if(r["permanentElder"]("shadow")>=threshold||r["permanentElder"]("vorlon")>=threshold){r.state.shadowWar=true;r.state.shadowWarHasBegun=true;r["log"]("public","The Shadow War begins.");}}
   e["checkShadowWarThreshold"]();expect(e.snapshot()).toEqual(r.snapshot());e.restore(snapshot);
  }
 });

 it("does not compute an unused milestone threshold",()=>{
  const e=startAction(),spy=vi.spyOn(stats,"shadowWarThreshold");try{for(const field of ["shadowWar","shadowWarHasBegun","shadowVorlonInfluenceLocked"] as const){const before=e.snapshot();e.state[field]=true;e["recordBabylonMilestone"]();expect(spy).not.toHaveBeenCalled();e.restore(before);}e.state.babylon5Influence=0;e["recordBabylonMilestone"]();expect(spy).not.toHaveBeenCalled();}finally{spy.mockRestore();}
 });

 it("keeps pressure source ordering and live eligibility identical",()=>{
  const e=startAction(),s=e.state,catalog=e["deps"].catalog,kinds=["informationOverload","insurrection","isolationism","tensionDiscard","capturedHomeworldIncome"] as const;
  for(const d of catalog.values()){const b=getBehavior(d.behaviorRefsByRuleset[s.manifest.rulesetId]);if(kinds.some(k=>b?.enhancement?.[k]))injectCard(e,HUMAN,d,"support");}
  const check=()=>{for(const kind of kinds){const expected=Object.values(s.instances).filter(source=>e["inPlay"](source)&&!e["hostTextBlanked"](source)&&e["behavior"](source)?.enhancement?.[kind]);expect(e["pressureSources"](kind)).toEqual(expected);}};
  check();for(const c of Object.values(s.instances)){c.suppressed=true;}check();for(const c of Object.values(s.instances)){c.suppressed=false;c.entryGeneration++;}check();
 });
});
