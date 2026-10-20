import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {HUMAN,must,play} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {enterFactionStat} from "./faction-stat-fixtures";
import {cycleSetup} from "./deck-cycle-fixtures";
export function bottomSetup(counterpart?:CardDefinition) {
  const s=cycleSetup("owner:680",counterpart);
  expect(s.definition.behaviorRefsByRuleset["published-original-v1"]).toBe("group.imperial-telepaths");
  enterFactionStat(s);
  return s;
}
export function beginBottom(s:ReturnType<typeof bottomSetup>) {
  must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));
}
export function finishBottom(s:ReturnType<typeof bottomSetup>,order:string[]) {
  for(const id of order) {
    if(s.engine.state.pending?.resume.flow!=="bottom-hand-card")break;
    must(play(s.engine,HUMAN,id));
  }
}
export function probeBottomHand(counterpart?:CardDefinition) {
  const s=bottomSetup(counterpart),before=s.engine.state.deckOrder[HUMAN].slice(),random=s.engine.state.randomState;
  beginBottom(s);
  expect(s.subject.rotated).toBe(true);
  expect(s.engine["hand"](HUMAN).map(card=>card.id)).toEqual(expect.arrayContaining(before.slice(0,2)));
  expect(s.engine.state.deckOrder[HUMAN]).toEqual(before.slice(2));
  const order=[s.other.id,s.deck[0].id,s.peer.id];
  finishBottom(s,order);
  expect(s.engine.state.deckOrder[HUMAN]).toEqual([...before.slice(2),...order]);
  expect(s.engine["hand"](HUMAN).map(card=>card.id)).toEqual([s.deck[1].id]);
  expect(s.engine.state.randomState).toBe(random);
  expect(s.engine.state.eventPlays.some(event=>event.sourceInstanceId===s.subject.id)).toBe(false);
  return s;
}
