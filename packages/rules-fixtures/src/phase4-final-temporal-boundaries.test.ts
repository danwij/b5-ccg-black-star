import {it,expect} from "vitest";
import {temporalSetup,endActionRound,nextActionRound} from "./final-temporal-fixtures";
import {action,put,declare,settle,owned} from "./ongoing-twenty-fixtures";
import {HUMAN,NARN,serviceChoice,chooseAction,serviceRestart} from "./finite-services-five-fixtures";

for(const restart of [false,true]){
 for(const count of [0,1,3])it(`Third Age handles a ${count}-card deck without inventing draws restart=${restart}`,()=>{
  const s=temporalSetup("owner:1511");
  for(const card of s.engine["deck"](HUMAN))s.engine["moveZone"](card,"removed");
  const cards=Array.from({length:count},(_,n)=>put(s,HUMAN,{...s.make(`short-deck-${n}`),printingCopyrightYear:2000},"deck"));
  s.engine["setDeckOrder"](HUMAN,cards.map(c=>c.id));const before=s.engine["hand"](HUMAN).length;
  action(s,`play:${s.subjectId}`);settle(s,restart);
  expect(s.subject.zone).toBe("discard");
  expect(s.engine["hand"](HUMAN).length).toBe(before-1+(count===3?3:0));
  expect(s.engine["deck"](HUMAN).map(c=>c.id)).toEqual(count===1?[cards[0].id]:[]);
  if(restart){const view=s.engine.project(HUMAN);serviceRestart(s);expect(s.engine.project(HUMAN)).toEqual(view);}
 });
 it(`Third Age refuses an unclassified printing atomically restart=${restart}`,()=>{
  const s=temporalSetup("owner:1511");for(const card of s.engine["deck"](HUMAN))s.engine["moveZone"](card,"removed");
  const unknown=put(s,HUMAN,s.make("unclassified-printing"),"deck");s.engine["setDeckOrder"](HUMAN,[unknown.id]);
  if(restart)serviceRestart(s);const prior=s.engine["hand"](HUMAN).map(c=>c.id);
  const result=chooseAction(s.engine,HUMAN,`play:${s.subjectId}`);expect(result.ok).toBe(false);
  expect(s.subject.zone).toBe("hand");expect(owned(s,unknown.id).zone).toBe("deck");expect(s.engine["hand"](HUMAN).map(c=>c.id)).toEqual(prior);
 });
 it(`News of Galactic Import delays Prolonged reinitiation without carrying over its extra declaration grant restart=${restart}`,()=>{
  const s=temporalSetup("owner:1138");s.seat.influenceRating=10;s.other.influenceRating=10;
  const source=put(s,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"hand"),c=declare(s,source.id,restart,NARN),turn=s.engine.state.turn;
  action(s,`play:${s.subjectId}`);settle(s,restart,c.id);
  const news=put(s,HUMAN,s.catalog.get("owner:993")!,"hand");action(s,`play:${news.id}`);settle(s,restart);
  endActionRound(s,restart);expect(s.engine.state.conflicts.find(x=>x.id===c.id)?.status).toBe("postponed");
  nextActionRound(s,turn,restart);const record=s.engine.state.prolongedTalks!.find(r=>r.conflictId===c.id)!;
  expect(record.stage).toBe("postponed");expect(record.grantTurn).toBe(turn+1);expect(record.dueTurn).toBe(turn+2);expect(record.reinitiatedConflictId).toBeUndefined();
  endActionRound(s,restart);nextActionRound(s,turn+1,restart);
  const resumed=s.engine.state.prolongedTalks!.find(r=>r.id===record.id)!;expect(resumed.stage).toBe("reinitiated");expect(s.engine["extraCardConflictAvailable"](HUMAN)).toBe(false);
 });
 it(`Not Meant to Be reverses Prolonged before postponement restart=${restart}`,()=>{
  const s=temporalSetup("owner:1138"),source=put(s,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"hand"),c=declare(s,source.id,restart,NARN);
  action(s,`play:${s.subjectId}`);settle(s,restart,c.id);
  const reversal=Array.from(s.catalog.values()).find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!,card=put(s,NARN,reversal,"hand");
  const play=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subjectId)!;
  action(s,`play:${card.id}`,NARN);settle(s,restart,play.id);
  expect(s.engine.state.prolongedTalks!.find(r=>r.conflictId===c.id)?.revoked).toBe(true);
  endActionRound(s,restart);expect(s.engine.state.conflicts.find(x=>x.id===c.id)?.status).toBe("resolved");
 });
 it(`Taking Credit's mandatory first resolution defeats Prolonged Talks restart=${restart}`,()=>{
  const s=temporalSetup("owner:1138"),source=put(s,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"hand"),original=declare(s,source.id,restart,NARN);
  const taking=put(s,NARN,s.catalog.get("owner:1445")!,"hand");
  action(s,`drakh-first-conflict:${taking.id}:${taking.entryGeneration}`,NARN);settle(s,restart,original.id);
  const target=s.engine.state.conflicts.find(c=>c.cardInstanceId===taking.id)!;expect(target.status).toBe("initiated");
  const paid=s.seat.appliedInfluence;action(s,`play:${s.subjectId}`);settle(s,restart,target.id);
  expect(s.seat.appliedInfluence-paid).toBe(3);expect(s.engine.state.prolongedTalks??[]).toEqual([]);
  endActionRound(s,restart);expect(s.engine.state.conflicts.find(c=>c.id===target.id)?.status).toBe("resolved");
 });
 it(`Prolonged cannot reinitiate a departed source entry restart=${restart}`,()=>{
  const s=temporalSetup("owner:1138");s.seat.influenceRating=10;s.other.influenceRating=10;
  const source=put(s,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"hand"),c=declare(s,source.id,restart,NARN),turn=s.engine.state.turn;
  action(s,`play:${s.subjectId}`);settle(s,restart,c.id);endActionRound(s,restart);
  expect(s.engine.state.conflicts.find(row=>row.id===c.id)?.status).toBe("postponed");
  // Source-lifetime boundary, supplementing the native postponement/reinitiation
  // cases: an unrelated removal must not resurrect this physical card later.
  s.engine["removeInstance"](owned(s,source.id),"discard");nextActionRound(s,turn,restart);
  const record=s.engine.state.prolongedTalks!.find(row=>row.conflictId===c.id)!;
  expect(record.stage).toBe("expired");expect(record.reinitiatedConflictId).toBeUndefined();
  expect(s.engine.state.conflicts.find(row=>row.id===c.id)?.status).toBe("canceled");expect(owned(s,source.id).zone).toBe("discard");
 });
}
