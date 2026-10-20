import {expect} from "vitest";
import {OWNER_POOL} from "@b5/card-catalog";
import {getBehavior} from "@b5/card-behaviors";
import type {AbilityName,CardDefinition} from "@b5/rules-api";
import {currentAbility} from "../../engine-kernel/src/stats";
import {HUMAN,NARN,must,play} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {factionStatSetup,enterFactionStat,statPeer} from "./faction-stat-fixtures";
import {injectCard} from "./card-matrix/inject";
export const abilityControlIds=["owner:667","owner:943","owner:1350","owner:1160","owner:1225"];
export const controlCard=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
export function controlSetup(id:string) {
 const s=factionStatSetup(id);
 const target=statPeer(s,id==="owner:943"?"Shadow":"Non-Aligned","character",4,NARN);
 const targetDefinition=s.engine["deps"].catalog.get(target.definitionId)!;
 targetDefinition.species=["Gaim"];targetDefinition.boldTraits=["Gaim."];
 if(s.definition.primaryType==="character") {enterFactionStat(s);s.engine.state.pending=null;s.engine.state.phase="action";s.engine.state.activeSeat=HUMAN;s.engine.state.passMarks=[];}
 return {...s,target};
}
export type ControlSetup=ReturnType<typeof controlSetup>;
export function controlRating(s:ControlSetup,ability:AbilityName="psi",id=s.target.id) {const card=s.engine.state.instances[id];return currentAbility(s.engine.state,card,s.engine["deps"].catalog.get(card.definitionId)!,ability,s.engine["deps"].catalog);}
export function useControl(s:ControlSetup,targetId=s.target.id) {
 must(chooseAction(s.engine,HUMAN,(s.definition.primaryType==="event"?"play:":"activate:")+s.subject.id));
 if(s.engine.state.pending?.resume.flow==="activate-target"||s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.definition.id==="owner:1225"?"species:Gaim":targetId));
}
export function probeAbilityControl(definition:CardDefinition,counterpart?:CardDefinition) {
 const s=controlSetup(definition.id);useControl(s);
 if(definition.id==="owner:667"||definition.id==="owner:943"||definition.id==="owner:1225")expect(s.engine.state.instances[s.target.id].rotated).toBe(true);
 if(definition.id==="owner:1350") {expect(controlRating(s,"diplomacy")).toBe(2);expect(controlRating(s,"intrigue")).toBe(1);}
 if(definition.id==="owner:1160")expect(controlRating(s)).toBe(1);
 if(counterpart) {
  const peer=injectCard(s.engine,NARN,counterpart,"support");peer.marks={};
  if(definition.id==="owner:1225") {
   const eligible=counterpart.printedRace==="Non-Aligned" && (counterpart.species.includes("Gaim") || /(^|[^a-z])Gaim([^a-z]|$)/i.test(counterpart.name+" "+counterpart.boldTraits.join(" ")));
   expect(s.engine["isSpeciesMember"](peer,"Gaim")).toBe(eligible);
   s.engine["applyOps"](HUMAN,s.subject,[{op:"rotateSpecies"}],["species:Gaim"]);expect(peer.rotated).toBe(eligible);
  } else if(definition.primaryType==="character") {
   const a=getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.character!.activated!;
   const actual=s.engine["activatedTargetLegal"](HUMAN,s.subject,a,peer);
   if(counterpart.primaryType!=="character" && !(definition.id==="owner:943"&&counterpart.primaryType==="fleet"))expect(actual).toBe(false);
   if(actual) {s.engine["applyOps"](HUMAN,s.subject,a.ops,[peer.id]);if(definition.id!=="owner:1350")expect(peer.rotated).toBe(true);}
  } else if(counterpart.primaryType==="character") {
   const a=getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.event!;
   if(s.engine["eventAdditionalTargetLegal"](HUMAN,a,peer)) {s.engine["applyOps"](HUMAN,s.subject,a.ops,[peer.id]);expect(controlRating(s,"psi",peer.id)).toBe(1);}
   peer.rotated=true;expect(s.engine["eventAdditionalTargetLegal"](HUMAN,a,peer)).toBe(false);
  }
 }
 return s;
}
