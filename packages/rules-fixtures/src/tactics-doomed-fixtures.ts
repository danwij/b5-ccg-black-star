import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {serviceSetup,put,action,settle,pick,HUMAN,NARN,chooseAction} from "./ongoing-twenty-fixtures";
import {serviceRestart} from "./finite-services-five-fixtures";

export function doomedSetup(){
  const s=serviceSetup("owner:397");
  s.catalog.set("owner:397",{...s.catalog.get("owner:397")!,behaviorRefsByRuleset:{"published-original-v1":"event.doomed-expedition"}});
  return s;
}
export function prepareDoomed(s:ReturnType<typeof doomedSetup>,restart=false,peer?:CardDefinition){
  const card=put(s,NARN,peer??s.make("doomed-retrieved","location",{military:3}),"deck");
  const oldDeck=s.engine.state.deckOrder[NARN].filter(id=>id!==card.id);
  s.engine["setDeckOrder"](NARN,[card.id,...oldDeck]);
  const search=put(s,NARN,s.make("doomed-search","event",{},[],"event.search"),"hand");
  const paid=s.seat.appliedInfluence;
  expect(chooseAction(s.engine,HUMAN,`play:${s.subjectId}`).ok).toBe(false);
  expect(s.seat.appliedInfluence).toBe(paid);
  action(s,`play:${search.id}`,NARN);
  settle(s,restart,card.id);
  expect(s.engine.state.instances[card.id].zone).toBe("hand");
  expect(s.engine.state.doomedSearches?.at(-1)?.cards.map(c=>c.id)).toEqual([card.id]);
  expect(JSON.stringify(s.engine.project(HUMAN))).not.toContain(card.id);
  return {card,search,paid};
}
export function runDoomed(s:ReturnType<typeof doomedSetup>,restart=false,peer?:CardDefinition){
  const {card,search,paid}=prepareDoomed(s,restart,peer);
  action(s,`play:${s.subjectId}`);
  settle(s,restart,NARN,s.other.ambassadorInstanceId!);
  expect(s.seat.appliedInfluence-paid).toBe(3);
  expect(s.engine.state.instances[card.id].zone).toBe("discard");
  expect(s.engine.state.operations.some(o=>o.kind==="handDiscard"&&o.targetInstanceId===card.id)).toBe(true);
  expect(s.engine.state.doomedReturns?.at(-1)?.sourceId).toBe(search.id);
  return s;
}
export function runDoomedSource(restart=false,ambassador=false){
  const s=doomedSetup();
  const source=put(s,NARN,s.make("doomed-sakai","character",{diplomacy:4},[],"character.catherine-sakai"),ambassador?"innerCircle":"support");
  if(ambassador)s.other.ambassadorInstanceId=source.id;
  const card=put(s,NARN,s.make("doomed-location","location",{military:3}),"deck");
  s.engine["setDeckOrder"](NARN,[card.id,...s.engine.state.deckOrder[NARN].filter(id=>id!==card.id)]);
  action(s,`activate:${source.id}`,NARN);
  settle(s,restart);
  action(s,`play:${s.subjectId}`);
  settle(s,restart,NARN,source.id,s.other.ambassadorInstanceId!);
  expect(s.engine.state.instances[card.id].zone).toBe("discard");
  s.engine.state.pending=null;
  s.engine["expireEndOfTurn"]();
  expect(s.engine.state.instances[source.id].zone).toBe(ambassador?"innerCircle":"hand");
  return s;
}
export function probeDoomed(d:CardDefinition,peer?:CardDefinition){return runDoomed(doomedSetup(),false,peer);}
export function propertyDoomed(d:CardDefinition){
  const s=doomedSetup(),before=s.engine.snapshot();
  runDoomed(s);
  const after={state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)};
  s.engine.restore(before);
  runDoomed(s);
  expect({state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)}).toEqual(after);
  serviceRestart(s);
  expect(s.engine.project(NARN)).toEqual(after.n);
}
