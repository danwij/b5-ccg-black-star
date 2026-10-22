import {catalogMap} from "@b5/card-catalog";
import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {startAction,HUMAN,NARN,factionOf,must,play} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";

export const orderedCardBehaviors:Record<string,string>={"owner:154":"character.blue-narn","owner:573":"enhancement.galens-crystal-ball","owner:799":"character.lhim-dram","owner:1259":"character.rogue-soul-hunter","owner:1379":"character.soul-hunter"};
export const orderedCardIds=Object.keys(orderedCardBehaviors);
export function orderedCardSetup(id="owner:154") {
  const engine=startAction(),catalog=engine["deps"].catalog;
  const definition={...catalog.get(id)!,behaviorRefsByRuleset:{"published-original-v1":orderedCardBehaviors[id]}};
  catalog.set(id,definition);
  const subject=injectCard(engine,HUMAN,definition,"support"),seat=factionOf(engine,HUMAN);
  seat.influenceRating=50;seat.appliedInfluence=0;
  const host=engine.state.instances[seat.ambassadorInstanceId!];
  if(id==="owner:573")subject.attachedTo=host.id;
  const bottom=injectCard(engine,id==="owner:573"?HUMAN:NARN,catalogMap().get("fixture.human.diplomat")!,"discard");
  const top=injectCard(engine,bottom.ownerSeat,catalogMap().get("fixture.event.gain-one")!,"discard");
  return {engine,catalog,definition,subject,seat,host,bottom,top};
}
export function activateOrdered(s:ReturnType<typeof orderedCardSetup>) {return chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`);}
export function probeOrderedCard(id:string,counterpart?:CardDefinition) {
  const s=orderedCardSetup(id);
  let peer: ReturnType<typeof injectCard> | undefined;
  if(counterpart) {
    // An unrelated real printing below the applicable edge must not change which card is recovered.
    peer=injectCard(s.engine,s.bottom.ownerSeat,counterpart,"discard");
    s.engine.state.discardOrder![peer.ownerSeat]=[s.top.id,s.bottom.id,peer.id];
  }
  must(activateOrdered(s));
  if(id==="owner:799") {
    expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");
    expect(s.engine.state.eventPlays.at(-1)?.playerSeat).toBe(HUMAN);
  } else if(id==="owner:154" || id==="owner:573") {
    const target=id==="owner:154"?s.top:peer??s.bottom;
    expect(target.zone).toBe("deck");
    expect(s.engine.state.deckOrder[target.ownerSeat].at(-1)).toBe(target.id);
    expect(s.subject.rotated).toBe(true);
    if(id==="owner:573")expect(s.top.zone).toBe("discard");
  } else {
    expect(s.bottom.zone).toBe("support");expect(s.bottom.controllerSeat).toBe(HUMAN);
    expect(s.bottom.lastEntryMethod).toBe("returnToPlay");expect(s.top.zone).toBe("discard");
  }
  return s;
}
export {HUMAN,NARN,factionOf,must,play,chooseAction,injectCard};
