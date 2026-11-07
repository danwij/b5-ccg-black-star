import { expect } from "vitest";
import type { CardDefinition } from "@b5/rules-api";
import { setup as base, HUMAN, NARN, must, play, chooseAction, injectCard, snapshot, sponsor } from "./elder-sponsorship-five-fixtures";
export { HUMAN, NARN, must, play, chooseAction, injectCard, snapshot, sponsor };
export function setup(hand = false) {
  const s = base("owner:745", hand ? "hand" : "support");
  s.seat.race = "Minbari"; s.other.race = "Human";
  s.engine.state.tensions["Human->Minbari"] = 3; s.engine.state.tensions["Minbari->Human"] = 3;
  const definition = {...s.catalog.get("fixture.human.cruiser")!,id:"kalain-test-fleet",name:"Test Fleet",identityKey:"kalain-test-fleet",printedRace:"Minbari",printedAbilities:{military:10},behaviorRefsByRuleset:{}};
  s.catalog.set(definition.id,definition);
  const fleet = injectCard(s.engine,HUMAN,definition,"support");
  const enemyDefinition = {...definition,id:"kalain-enemy-fleet",identityKey:"kalain-enemy-fleet",printedRace:"Human",printedAbilities:{military:2}};
  s.catalog.set(enemyDefinition.id,enemyDefinition);
  const enemy = injectCard(s.engine,NARN,enemyDefinition,"support");
  return {...s,fleet,enemy};
}
export function lead(s:ReturnType<typeof setup>) { must(chooseAction(s.engine,HUMAN,`lead:${s.subject.id}:${s.fleet.id}`)); }
export function probeKalain(definition:CardDefinition, peer?:CardDefinition) {
  const s=setup(true); s.catalog.set(definition.id,definition); sponsor(s);
  if(peer) { s.fleet.zone="discard"; s.fleet=injectCard(s.engine,HUMAN,peer,"support"); }
  const allowed=s.engine["fleetLeaderAllowed"](s.subject,s.fleet) && s.engine["fleetLeaderAdmissionAllowed"](s.subject,s.fleet);
  const result=chooseAction(s.engine,HUMAN,`lead:${s.subject.id}:${s.fleet.id}`);
  if(!allowed){expect(result.ok).toBe(false);return s;}
  must(result);
  const option=`attack:${s.fleet.id}:${s.enemy.id}:outside`;
  const legal=s.engine["outsideAttackTargets"](s.fleet).some(card=>card.id===s.enemy.id);
  if(!legal){expect(chooseAction(s.engine,HUMAN,option).ok).toBe(false);return s;}
  must(chooseAction(s.engine,HUMAN,option));
  expect(s.engine.state.tensions["Human->Minbari"]).toBe(4);
  expect(s.engine.state.tensions["Minbari->Human"]).toBe(4);
  expect(s.engine.state.conflicts.some(conflict=>conflict.commitments.some(entry=>entry.instanceId===s.fleet.id))).toBe(false);
  snapshot(s);return s;
}
