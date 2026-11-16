import {catalogMap} from "@b5/card-catalog";
import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {startAction,HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
import {finishDiscardChoices} from "./discard-integration-fixtures";
import {currentAbility} from "../../engine-kernel/src/stats";

export const recoveryBehaviors:Record<string,string>={"owner:91":"agenda.as-it-was-meant-to-be","owner:452":"agenda.empire-builder","owner:941":"fleet.mother-ship-alpha","owner:1344":"character.shai-alyt-neroon","owner:1716":"event.you-have-no-power-here"};
export const recoveryIds=Object.keys(recoveryBehaviors);
export function recoverySetup(id="owner:91") {
  const engine=startAction(),catalog=engine["deps"].catalog,definition={...catalog.get(id)!,behaviorRefsByRuleset:{"published-original-v1":recoveryBehaviors[id]}};
  catalog.set(id,definition);const seat=factionOf(engine,HUMAN),other=factionOf(engine,NARN);seat.influenceRating=50;seat.appliedInfluence=0;other.influenceRating=10;
  const host=engine.state.instances[seat.ambassadorInstanceId!];host.rotated=false;host.marks={destiny:1,conspiracy:4};
  for(const card of Object.values(engine.state.instances))if(card.controllerSeat===HUMAN && card.zone==="agenda")engine["removeInstance"](card,"discard");
  const subject=injectCard(engine,HUMAN,definition,definition.primaryType==="agenda"?"agenda":id==="owner:1716"?"discard":"support");
  if(id==="owner:1344")subject.marks={destiny:1};
  const target=id==="owner:1716"?subject:injectCard(engine,HUMAN,catalog.get(id==="owner:452"?"owner:1036":id==="owner:941"?"owner:138":id==="owner:1344"?"fixture.human.cruiser":"fixture.human.diplomat")!,"discard");
  return {engine,catalog,definition,seat,other,host,subject,target};
}
export function useRecovery(s:ReturnType<typeof recoverySetup>,id="recover") {return chooseAction(s.engine,HUMAN,`recovery:${s.subject.id}:${id}`);}
export function probeRecovery(id:string,counterpart?:CardDefinition) {
  const s=recoverySetup(id);
  if(counterpart){
    const peer=injectCard(s.engine,HUMAN,counterpart,"discard");
    if(id==="owner:452" && counterpart.primaryType==="character") {
      s.engine["moveZone"](peer,"innerCircle");const boosted=currentAbility(s.engine.state,peer,counterpart,"leadership",s.catalog);s.subject.suppressed=true;
      expect(currentAbility(s.engine.state,peer,counterpart,"leadership",s.catalog)).toBe(Math.max(0,boosted-1));s.subject.suppressed=false;
    } else {
      const eligible=id==="owner:91"?["character","enhancement","group","fleet"].includes(counterpart.primaryType):id==="owner:1344"?counterpart.primaryType==="fleet":id==="owner:941"?["Black Omega Auxiliary","Black Omega Fighters","Elite Black Omega"].includes(counterpart.name):id==="owner:452"?Boolean(counterpart.subtypes.includes("Military")&&s.engine["behavior"](peer)?.conflict?.unrestrictedParticipation):false;
      if(eligible)s.target=peer;
      else if(id!=="owner:1344") {
        expect(useRecovery(s).ok).toBe(false);expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(0);expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);return s;
      }
    }
  }
  expect(s.engine["actionOptions"](HUMAN).some(option=>option.id===`recovery:${s.subject.id}:recover`)).toBe(true);
  must(useRecovery(s));expect(s.engine.state.instances[s.target.id].zone).toBe("hand");
  expect(s.engine.state.discardOrder![HUMAN]).not.toContain(s.target.id);
  if(id==="owner:91")expect(s.host.marks.destiny).toBe(0);
  if(id==="owner:452"){expect(s.subject.rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(7);}
  if(id==="owner:941"){expect(s.subject.rotated).toBe(true);expect(s.subject.printedDelta.military).toBe(-1);}
  if(id==="owner:1344"){expect(s.subject.rotated).toBe(false);expect(s.subject.marks.destiny).toBe(0);}
  if(id==="owner:1716"){expect(s.seat.influenceRating).toBe(48);expect(s.seat.appliedInfluence).toBe(0);}
  return s;
}
export {HUMAN,NARN,must,play,factionOf,chooseAction,injectCard,finishDiscardChoices};
