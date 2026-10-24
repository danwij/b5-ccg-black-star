import {describe,it,expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {cardIrrevocable} from "../../engine-kernel/src/stats";
import {powerSetup,HUMAN,NARN,injectCard,must,play,chooseAction} from "./power-basis-card-fixtures";
function setup(){
 const s=powerSetup("owner:1432","support");
 const sourceDef:CardDefinition={...s.catalog.get("fixture.human.diplomat")!,id:"fixture-irrevocable-sponsor",name:"Fixture irrevocable sponsor",identityKey:"fixture-irrevocable-sponsor",identityClass:"multiple",behaviorRefsByRuleset:{"published-original-v1":"fixture.character.irrevocable-sponsor"}};
 s.catalog.set(sourceDef.id,sourceDef);const source=injectCard(s.engine,HUMAN,sourceDef,"innerCircle");
 for(const c of Object.values(s.engine.state.instances))if(c.controllerSeat===HUMAN && c.zone==="innerCircle" && c.id!==source.id)c.rotated=true;
 const def:CardDefinition={...s.definition,id:"fixture-sponsored-enhancement",name:"Fixture sponsored enhancement",primaryType:"enhancement",subtypes:["Character"],printedRace:"Neutral",raceRestricted:false,printedCost:2,printedMarks:{},printedAbilities:{},identityKey:"fixture-sponsored-enhancement",identityClass:"multiple",personalityKey:null,boldTraits:[],behaviorRefsByRuleset:{"published-original-v1":"enhancement.ethnocentric"}};
 s.catalog.set(def.id,def);const card=injectCard(s.engine,HUMAN,def,"hand");
 const sponsor=()=>{must(chooseAction(s.engine,HUMAN,`sponsor:${card.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,source.id));if(s.engine.state.pending?.options.some(o=>o.id===s.host.id))must(play(s.engine,HUMAN,s.host.id));};
 const irrevocable=()=>cardIrrevocable(s.engine.state,s.engine.state.instances[card.id],s.catalog);
 return {...s,source,card,def,sponsor,irrevocable};
}
describe("Sponsor source foundation / acquired Irrevocable / R1 and R2:p116:e7",()=>{
 it("native sponsorship grants the entry-local keyword and records its sponsor",()=>{
  const s=setup();s.sponsor();expect(s.card.attachedTo).toBe(s.host.id);expect(s.source.rotated).toBe(true);expect(s.irrevocable()).toBe(true);expect(s.card.sponsoredIrrevocable).toEqual({sourceId:s.source.id,sourceGeneration:s.source.entryGeneration});expect(s.seat.appliedInfluence).toBe(2);
 });
 it("a different actual sponsor does not borrow the granting source's ability",()=>{
  const s=setup();s.source.rotated=true;s.host.rotated=false;s.sponsor();expect(s.host.rotated).toBe(true);expect(s.irrevocable()).toBe(false);
 });
 it("a blanked sponsor does not grant the keyword",()=>{const s=setup();s.source.suppressed=true;s.sponsor();expect(s.irrevocable()).toBe(false);});
 it("the completed grant survives source blanking, departure and serialization",()=>{
  const s=setup();s.sponsor();s.source.suppressed=true;expect(s.irrevocable()).toBe(true);s.engine["removeInstance"](s.source,"discard");s.engine.restore(JSON.parse(JSON.stringify(s.engine.snapshot())));expect(s.irrevocable()).toBe(true);
 });
 it.each(["putIntoPlay","returnToPlay","replace"] as const)("%s does not grant sponsorship-only text",method=>{
  const s=setup();s.engine["enterPlay"](s.card,"support",HUMAN,method,HUMAN,s.source.id);expect(s.irrevocable()).toBe(false);
 });
 it("non-character enhancements do not acquire the keyword",()=>{
  const s=setup();s.catalog.set(s.def.id,{...s.def,subtypes:["Faction"]});s.engine["enterPlay"](s.card,"support",HUMAN,"sponsor",HUMAN,s.source.id);expect(s.irrevocable()).toBe(false);
 });
 it("re-entry clears the old grant even when the instance id is reused",()=>{
  const s=setup();s.sponsor();s.engine["removeInstance"](s.card,"discard");expect(s.irrevocable()).toBe(false);s.engine["enterPlay"](s.card,"support",HUMAN,"returnToPlay");expect(s.irrevocable()).toBe(false);expect(s.card.sponsoredIrrevocable).toBeUndefined();
 });
 it("the acquired keyword follows a control change without following the sponsor",()=>{const s=setup();s.sponsor();s.card.controllerSeat=NARN;expect(s.irrevocable()).toBe(true);});
 it("external discard targeting is illegal, while internal discard remains possible",()=>{
  const s=setup();s.sponsor();expect(s.engine["targetsFor"](NARN,"enhancement").some(c=>c.id===s.card.id)).toBe(false);
  const eventDef:CardDefinition={...s.def,id:"fixture-external-discard",primaryType:"event",subtypes:[],behaviorRefsByRuleset:{"published-original-v1":"event.eliminate-threats"}};s.catalog.set(eventDef.id,eventDef);const event=injectCard(s.engine,NARN,eventDef,"hand");expect(s.engine["eventAdditionalTargetLegal"](NARN,s.engine["behavior"](event)!.event!,s.card)).toBe(false);
  expect(chooseAction(s.engine,NARN,`play:${event.id}`).ok).toBe(false);expect(s.engine.state.instances[event.id].zone).toBe("hand");s.engine["removeInstance"](s.engine.state.instances[s.card.id],"discard");expect(s.engine.state.instances[s.card.id].zone).toBe("discard");
 });
});
