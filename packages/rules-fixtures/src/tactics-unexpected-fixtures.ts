import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {serviceSetup,put,action,settle,pick,HUMAN,NARN,chooseAction} from "./ongoing-twenty-fixtures";
import {serviceRestart,serviceChoice} from "./finite-services-five-fixtures";

export function unexpectedSetup(){
  const s=serviceSetup("owner:1589");
  s.catalog.set("owner:1589",{...s.catalog.get("owner:1589")!,behaviorRefsByRuleset:{"published-original-v1":"event.unexpected-activity"}});
  s.seat.influenceRating=12;s.other.influenceRating=10;
  return s;
}
export function runUnexpected(s:ReturnType<typeof unexpectedSetup>,restart=false,peer?:CardDefinition){
  const witness=put(s,HUMAN,s.make("unexpected-conflict","conflict",{},[],"conflict.diplomacy"),"hand");
  const card=peer?put(s,HUMAN,peer,"hand"):witness;
  const paid=s.seat.appliedInfluence;
  action(s,`play:${s.subjectId}`);settle(s,restart,NARN,s.other.ambassadorInstanceId!);
  expect(s.seat.appliedInfluence-paid).toBe(5);
  expect(s.engine.state.unexpectedActivities?.at(-1)).toMatchObject({actor:HUMAN,target:NARN,turn:s.engine.state.turn+1});
  // Proceed through the real turn boundary and hold the native Conflict menu.
  s.engine.state.phase="draw";s.engine.state.pending=null;s.engine.state.cursor=s.engine["turnOrder"]().indexOf(NARN);
  s.engine["offerBuy"](NARN);pick(s,"decline",restart);
  for(let n=0;n<60&&String(s.engine.state.phase)!=="conflict";n++){
    const p=s.engine.snapshot().pending;if(!p)break;
    pick(s,p.options.find(o=>o.id==="decline")?.id??p.options[0].id,restart);
  }
  expect(s.engine.state.phase).toBe("conflict");
  while(s.engine.snapshot().pending?.chooserSeat!==HUMAN||s.engine.snapshot().pending?.resume.flow!=="continuity-rule-choice"){
    const p=s.engine.snapshot().pending!;
    pick(s,"decline",restart);
    if(s.engine.state.unexpectedActivities?.at(-1)?.used)break;
    expect(p).toBeDefined();
  }
  expect(s.engine.snapshot().pending?.chooserSeat).toBe(HUMAN);
  expect(s.engine.snapshot().pending?.visibility).toBe("chooser");
  expect(JSON.stringify(s.engine.project(NARN))).not.toContain(card.id);
  const quota=s.other.conflictDeclared,before=s.other.appliedInfluence;
  const result=serviceChoice(s,card.id,restart);
  let selected=card;
  if(!result.ok){
    expect(s.engine.state.instances[card.id].zone).toBe("hand");
    expect(s.engine.state.instances[card.id].ownerSeat).toBe(HUMAN);
    expect(s.other.conflictDeclared).toBe(quota);
    expect(s.other.appliedInfluence).toBe(before);
    selected=witness;pick(s,witness.id,restart);
  }
  settle(s,restart);
  const created=s.engine.state.conflicts.find(c=>c.cardInstanceId===selected.id)!;
  expect(created.initiatorSeat).toBe(NARN);
  expect(s.engine.state.instances[selected.id].ownerSeat).toBe(HUMAN);
  expect(s.engine.state.instances[selected.id].controllerSeat).toBe(NARN);
  expect(s.engine.state.unexpectedDeclaration).toBeUndefined();
  expect(s.engine.state.unexpectedActivities?.at(-1)?.used).toBe(true);
  return s;
}
export function probeUnexpected(d:CardDefinition,peer?:CardDefinition){return runUnexpected(unexpectedSetup(),false,peer);}
export function propertyUnexpected(d:CardDefinition){
  const s=unexpectedSetup(),before=s.engine.snapshot();runUnexpected(s);
  const after={state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)};
  s.engine.restore(before);runUnexpected(s);
  expect({state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)}).toEqual(after);
  serviceRestart(s);expect(s.engine.project(NARN)).toEqual(after.n);
}
