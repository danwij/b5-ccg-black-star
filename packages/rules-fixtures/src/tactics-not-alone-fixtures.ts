import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {serviceSetup,put,declare,action,settle,pick,HUMAN,NARN,chooseAction} from "./ongoing-twenty-fixtures";
import {serviceRestart} from "./finite-services-five-fixtures";

export function notAloneSetup(){
  const s=serviceSetup("owner:1014");
  s.catalog.set("owner:1014",{...s.catalog.get("owner:1014")!,behaviorRefsByRuleset:{"published-original-v1":"event.not-alone"}});
  return s;
}
export function runNotAlone(s:ReturnType<typeof notAloneSetup>,restart=false,peer?:CardDefinition,sameConflict=false,firstStrike=false){
  const attacker=put(s,HUMAN,s.make("not-alone-attacker","character",{diplomacy:30},[],firstStrike?"character.draal-first-strike":undefined));
  let first=put(s,NARN,peer??s.make("not-alone-first","character",{diplomacy:12},[],firstStrike?"character.draal-first-strike":undefined));
  const second=put(s,NARN,s.make("not-alone-second","character",{diplomacy:14}));
  const a=put(s,HUMAN,s.make("not-alone-conflict-a","conflict",{},[],"conflict.diplomacy"),"hand");
  const c1=declare(s,a.id,restart);
  const b=put(s,HUMAN,s.make("not-alone-conflict-b","conflict",{},[],"conflict.diplomacy"),"hand");
  const c2=sameConflict?c1:declare(s,b.id,restart);
  // The retained character sample has ordinary printed Diplomacy except Ranger Initiate.
  const expectedFirstReturn=peer&&(peer.printedAbilities.diplomacy??0)>0?peer.printedAbilities.diplomacy!+2*(peer.printedMarks.strife??0):12;
  if(peer&&(peer.printedAbilities.diplomacy??0)===0){
    const paid=s.other.appliedInfluence;
    expect(chooseAction(s.engine,NARN,`oppose:${first.id}:${c1.id}`).ok).toBe(false);
    expect(s.other.appliedInfluence).toBe(paid);
    expect(first.rotated).toBe(false);
    s.engine["removeInstance"](first,"removed");
    first=put(s,NARN,s.make("not-alone-witness","character",{diplomacy:12}));
  }
  action(s,`oppose:${first.id}:${c1.id}`,NARN);settle(s,restart);
  action(s,`oppose:${second.id}:${c2.id}`,NARN);settle(s,restart);
  const paid=s.seat.appliedInfluence;
  action(s,`play:${s.subjectId}`);
  settle(s,restart,attacker.id,`${c1.id}|${first.id}`,`${c2.id}|${second.id}`);
  const history=s.engine.state.attackHistory?.filter(h=>h.attackerId===attacker.id)??[];
  expect(history.map(h=>h.targetId)).toEqual([first.id,second.id]);
  expect(history.every(h=>h.completed)).toBe(true);
  expect(s.seat.appliedInfluence-paid).toBe(4);
  expect(s.engine.state.instances[attacker.id].zone).toBe("discard");
  expect(history.find(h=>h.targetId===first.id)!.damage).toBeGreaterThan(0);
  expect(s.engine.state.instances[first.id].normalDamage+s.engine.state.instances[first.id].severeDamage).toBeGreaterThan(0);
  expect(history.find(h=>h.targetId===second.id)!.damage).toBeGreaterThan(0);
  expect(s.engine.state.instances[second.id].normalDamage+s.engine.state.instances[second.id].severeDamage).toBeGreaterThan(0);
  const returned=s.engine.state.operations.filter(o=>o.kind==="damage"&&o.targetInstanceId===attacker.id).reduce((sum,o)=>sum+o.amount,0);
  expect(returned).toBe(firstStrike?12:expectedFirstReturn+14);
  return s;
}
export function probeNotAlone(d:CardDefinition,peer?:CardDefinition){return runNotAlone(notAloneSetup(),false,peer);}
export function propertyNotAlone(d:CardDefinition){
  const s=notAloneSetup(),before=s.engine.snapshot();runNotAlone(s);
  const after={state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)};
  s.engine.restore(before);runNotAlone(s);
  expect({state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)}).toEqual(after);
  serviceRestart(s);expect(s.engine.project(NARN)).toEqual(after.n);
}
