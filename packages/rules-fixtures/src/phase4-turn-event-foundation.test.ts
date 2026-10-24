import {describe,it,expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {currentAbility} from "../../engine-kernel/src/stats";
import {powerSetup,HUMAN,NARN,injectCard,must,play,chooseAction} from "./power-basis-card-fixtures";
import {reverseScoped} from "./scoped-event-fixtures";
function setup(){
 const s=powerSetup("owner:126","hand");
 s.catalog.set(s.definition.id,{...s.definition,behaviorRefsByRuleset:{"published-original-v1":"event.behind-the-curve"}});
 s.other.influenceRating=30;
 const def:CardDefinition={...s.catalog.get("fixture.human.ambassador")!,id:"fixture.turn-entry",identityKey:"fixture.turn-entry",identityClass:"multiple",startingAmbassador:false,behaviorRefsByRuleset:{},printedRace:"Neutral",printedCost:3,printedMarks:{},boldTraits:[],printedAbilities:{diplomacy:7,intrigue:4,leadership:3,psi:0}};
 s.catalog.set(def.id,def);
 const enter=(method:"sponsor"|"putIntoPlay"|"returnToPlay"|"replace"="sponsor",seat=HUMAN)=>{const c=injectCard(s.engine,seat,def,"hand");s.engine["enterPlay"](c,"support",seat,method);return c;};
 const value=(id:string)=>currentAbility(s.engine.state,s.engine.state.instances[id],def,"diplomacy",s.catalog);
 const cast=()=>must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));
 return {...s,def,enter,value,cast};
}
describe("Turn event foundation / owner:126 / R1 Double, etc.",()=>{
 it("plays through the command path, pays one, and affects only later sponsored entries",()=>{
  const s=setup(),before=s.enter();s.cast();const later=s.enter();
  expect(s.value(before.id)).toBe(7);expect(s.value(later.id)).toBe(4);expect(s.seat.appliedInfluence).toBe(1);
 });
 it("native sponsorship pays its full cost and then receives the reduction",()=>{
  const s=setup();s.cast();s.host.rotated=false;const c=injectCard(s.engine,HUMAN,s.def,"hand");
  must(chooseAction(s.engine,HUMAN,`sponsor:${c.id}`));
  if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));
  expect(c.zone).toBe("support");expect(s.value(c.id)).toBe(4);expect(s.seat.appliedInfluence).toBe(4);
 });
 it("rejects unaffordable play without establishing a rule",()=>{
  const s=setup();s.seat.influenceRating=0;expect(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`).ok).toBe(false);expect(s.engine.state.turnRules??[]).toEqual([]);expect(s.subject.zone).toBe("hand");
 });
 it.each(["putIntoPlay","returnToPlay","replace"] as const)("does not treat %s as sponsorship",method=>{const s=setup();s.cast();const c=s.enter(method);expect(s.value(c.id)).toBe(7);});
 it("binds to an entry across control change but never to a later incarnation",()=>{
  const s=setup();s.cast();const c=s.enter();c.controllerSeat=NARN;expect(s.value(c.id)).toBe(4);
  s.engine["removeInstance"](c,"discard");s.engine["enterPlay"](c,"support",HUMAN,"returnToPlay");expect(s.value(c.id)).toBe(7);
 });
 it("affects other factions and fleets, but does not modify locations",()=>{
  const s=setup();s.cast();const other=s.enter("sponsor",NARN);expect(s.value(other.id)).toBe(4);
  const fleetDef={...s.def,id:"fixture.turn-fleet",primaryType:"fleet" as const,printedAbilities:{military:9}};s.catalog.set(fleetDef.id,fleetDef);
  const fleet=injectCard(s.engine,NARN,fleetDef,"hand");s.engine["enterPlay"](fleet,"support",NARN,"sponsor");expect(currentAbility(s.engine.state,fleet,fleetDef,"military",s.catalog)).toBe(5);
  const locationDef={...fleetDef,id:"fixture.turn-location",primaryType:"location" as const};s.catalog.set(locationDef.id,locationDef);const location=injectCard(s.engine,HUMAN,locationDef,"hand");s.engine["enterPlay"](location,"support",HUMAN,"sponsor");expect(currentAbility(s.engine.state,location,locationDef,"military",s.catalog)).toBe(9);
 });
 it("snapshots sequential reductions and keeps later bonuses whole",()=>{
  const s=setup();s.cast();const c=s.enter();s.engine["applyOps"](HUMAN,s.host,[{op:"continuousAbility",ability:"diplomacy",amount:3,until:"endOfTurn"}],[c.id]);expect(s.value(c.id)).toBe(7);
  s.engine["applySponsoredAbilityRules"](c);expect(s.value(c.id)).toBe(7);
 });
 it("two separate events halve sequentially rather than adding two original halves",()=>{
  const s=setup();s.cast();const second=injectCard(s.engine,HUMAN,s.catalog.get("owner:126")!,"hand");must(chooseAction(s.engine,HUMAN,`play:${second.id}`));const c=s.enter();expect(s.value(c.id)).toBe(2);
 });
 it("reversal removes the event receipt but preserves sponsorship and later bonuses",()=>{
  const s=setup();s.cast();const c=s.enter();s.engine["applyOps"](HUMAN,s.host,[{op:"continuousAbility",ability:"diplomacy",amount:2,until:"endOfTurn"}],[c.id]);reverseScoped(s);expect(s.value(c.id)).toBe(9);expect(s.engine.state.instances[c.id].zone).toBe("support");expect(s.seat.appliedInfluence).toBe(1);
 });
 it("survives serialization; expiry restores abilities and does not penalize later entries",()=>{
  const s=setup();s.cast();const c=s.enter();s.engine.restore(JSON.parse(JSON.stringify(s.engine.snapshot())));expect(s.value(c.id)).toBe(4);s.engine.state.turn++;expect(s.value(c.id)).toBe(7);const later=s.enter();expect(s.value(later.id)).toBe(7);
 });
 it("discarding the source event does not erase the established turn effect",()=>{
  const s=setup();s.cast();expect(s.subject.zone).toBe("discard");s.engine["removeInstance"](s.subject,"removed");const c=s.enter();expect(s.value(c.id)).toBe(4);
 });
});
