import type {CardDefinition} from "@b5/rules-api";
import {getBehavior} from "@b5/card-behaviors";
import {ledFleetIds} from "../../engine-kernel/src/action-lifetime";
import { expect } from "vitest";
import { OWNER_POOL } from "@b5/card-catalog";
import { HUMAN, NARN, must, play } from "./helpers";
import { factionStatSetup, statPeer } from "./faction-stat-fixtures";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
export const readyIds = ["owner:593","owner:656","owner:1346","owner:1299","owner:701"];
const refs = ["event.good-to-go","event.hour-of-the-wolf","character.shal-mayan","location.sector-90","event.interference"];
export function readySetup(id:string) {
  const s=factionStatSetup(id); s.seat.race="Human";
  expect(s.definition.behaviorRefsByRuleset["published-original-v1"]).toBe(refs[readyIds.indexOf(id)]);
  if(s.definition.primaryType!=="event")s.engine["enterPlay"](s.subject,"support",HUMAN,"putIntoPlay");
  const target=id==="owner:1299" ? injectCard(s.engine,HUMAN,OWNER_POOL.find(card=>card.id==="owner:985")!,"support") : statPeer(s,"Human",id==="owner:593"?"fleet":"character",5,id==="owner:701"?NARN:HUMAN);
  if(id==="owner:656" || id==="owner:1346")target.zone="innerCircle";
  target.rotated=true;target.rotationSequence=s.engine.state.nextSerial++;
  const location=id==="owner:593" ? injectCard(s.engine,HUMAN,OWNER_POOL.find(card=>card.id==="owner:1299")!,"support") : undefined;
  return {...s,target,location};
}
export function useReady(s:ReturnType<typeof readySetup>) {
  must(chooseAction(s.engine,HUMAN,`${s.definition.primaryType==="event"?"play":"activate"}:${s.subject.id}`));
  if(s.engine.state.pending?.resume.flow==="target" || s.engine.state.pending?.resume.flow==="activate-target") must(play(s.engine,HUMAN,s.target.id));
  if(s.engine.state.pending?.resume.flow==="event-rotation-cost") must(play(s.engine,HUMAN,s.location!.id));
}
export function probeReady(id:string,counterpart?:CardDefinition) {
  const s=readySetup(id);
  if(counterpart) {
    const targetType=id==="owner:593"?"fleet":id==="owner:1299"?"group":"character";
    if(counterpart.primaryType===targetType) {
      s.target.zone="discard";
      s.target=injectCard(s.engine,id==="owner:701"?NARN:HUMAN,counterpart,id==="owner:656"||id==="owner:1346"?"innerCircle":"support");
      s.target.rotated=true;s.target.rotationSequence=s.engine.state.nextSerial++;
    } else if(counterpart.primaryType==="location" && id==="owner:593") {
      s.location!.zone="discard";s.location=injectCard(s.engine,HUMAN,counterpart,"support");
    } else if(counterpart.primaryType==="fleet" && targetType==="character") {
      s.target.rotated=false;const fleet=injectCard(s.engine,s.target.controllerSeat,counterpart,"support");
      must(chooseAction(s.engine,s.target.controllerSeat,`lead:${s.target.id}:${fleet.id}`));
      useReady(s);expect(ledFleetIds(s.engine.state,s.engine.state.instances[s.target.id])).toEqual(id==="owner:701"?[]:[fleet.id]);return s;
    } else if(counterpart.primaryType==="aftermath" && targetType==="character") {
      const attachment=injectCard(s.engine,s.target.controllerSeat,counterpart,"support");attachment.attachedTo=s.target.id;
      if(getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.aftermath?.hostReadyDoublePrintedCostAndDiscard){expect(s.engine["readyTargetLegal"](HUMAN,{preserve:true},s.target)).toBe(false);return s;}
    }
  }
  if(id==="owner:1299" && counterpart?.primaryType==="group" && counterpart.printedCost===null){expect(s.engine["readyActionCost"]({preserve:false,cost:"halfPrintedCost"},s.target)).toBe(Infinity);return s;}
  useReady(s);
  if(s.engine.state.pending?.resume.flow==="ready-action-cost")must(play(s.engine,s.target.controllerSeat,"pay"));
  expect(s.engine.state.instances[s.target.id].rotated).toBe(false);return s;
}
