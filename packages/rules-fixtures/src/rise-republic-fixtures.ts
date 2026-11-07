import { expect } from "vitest";
import type { CardDefinition } from "@b5/rules-api";
import { currentAbility, powerOf } from "../../engine-kernel/src/stats";
import { setup as base, HUMAN, NARN, must, play, chooseAction, injectCard, snapshot, sponsor } from "./elder-sponsorship-five-fixtures";
export { HUMAN, NARN, must, play, chooseAction, injectCard, snapshot, sponsor, currentAbility, powerOf };
export function setup(hand=false) {
  const s=base("owner:1253",hand?"hand":"support");
  s.catalog.set("owner:1253",{...s.catalog.get("owner:1253")!,behaviorRefsByRuleset:{"published-original-v1":"agenda.rise-of-the-republic"},coverageByRuleset:{"published-original-v1":"enabled"}});
  s.seat.race="Centauri";s.engine.state.tensions["Centauri->Narn"]=2;s.engine.state.tensions["Centauri->Non-Aligned"]=3;
  if(!hand){s.subject.zone="agenda";s.subject.faceDown=false;}
  for(const c of Object.values(s.engine.state.instances))if(c.controllerSeat===HUMAN && ["support","innerCircle"].includes(c.zone))c.rotated=true;
  return s;
}
export function payer(s:ReturnType<typeof setup>,amount:number,definition?:CardDefinition,actor=HUMAN){
  const c=injectCard(s.engine,actor,definition??s.catalog.get("fixture.human.diplomat")!,"support");
  const before=currentAbility(s.engine.state,c,s.catalog.get(c.definitionId)!,"diplomacy",s.catalog);
  c.printedDelta.diplomacy=(c.printedDelta.diplomacy??0)+amount-before;c.rotated=false;return c;
}
export function begin(s:ReturnType<typeof setup>){must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));must(play(s.engine,HUMAN,"race:Narn"));}
export function probeRise(definition:CardDefinition,peer?:CardDefinition){
  const s=setup();
  if(peer?.primaryType==="fleet"){
    const fleet=injectCard(s.engine,HUMAN,peer,"support"),withBonus=currentAbility(s.engine.state,fleet,peer,"military",s.catalog);
    s.subject.suppressed=true;expect(withBonus-currentAbility(s.engine.state,fleet,peer,"military",s.catalog)).toBe(1);s.subject.suppressed=false;
  }
  const first=payer(s,8,peer?.primaryType==="character"?peer:undefined),second=payer(s,7);
  payer(s,7);
  const power=powerOf(s.seat,s.engine.state,s.catalog);expect(power).toBe(s.seat.influenceRating+3);
  begin(s);must(play(s.engine,HUMAN,first.id));expect(s.engine.state.instances[first.id].rotated).toBe(false);must(play(s.engine,HUMAN,second.id));
  expect(s.engine.state.instances[first.id].rotated).toBe(true);expect(s.engine.state.instances[second.id].rotated).toBe(true);expect(s.engine.state.tensions["Centauri->Narn"]).toBe(3);expect(s.subject.rotated).toBe(false);snapshot(s);return s;
}
