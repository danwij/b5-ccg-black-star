import {describe,it,expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {powerOf} from "../../engine-kernel/src/stats";
import {isaPolicySetup,HUMAN,NARN,injectCard} from "./isa-policy-card-fixtures";
function setup(){
 const s=isaPolicySetup("owner:1505");for(const card of Object.values(s.engine.state.instances))if(s.catalog.get(card.definitionId)?.primaryType==="character")card.rotated=true;
 const agendaDef={...s.catalog.get("owner:16")!,behaviorRefsByRuleset:{"published-original-v1":"fixture.agenda.ready-diplomacy"}};s.catalog.set(agendaDef.id,agendaDef);const agenda=injectCard(s.engine,HUMAN,agendaDef,"agenda");
 const definition={...s.catalog.get("fixture.human.diplomat")!,id:"fixture.ready-diplomacy-character",printedAbilities:{diplomacy:6},printedMarks:{},behaviorRefsByRuleset:{}};s.catalog.set(definition.id,definition);const first=injectCard(s.engine,HUMAN,definition,"support"),second=injectCard(s.engine,HUMAN,definition,"innerCircle");second.printedDelta.diplomacy=-2;
 return {...s,agenda,definition,first,second};
}
describe("next Babylon outcome batch: ready current-ability power foundation",()=>{
 it("aggregates six plus four Diplomacy before counting whole groups of ten",()=>{const s=setup();expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(51);s.second.printedDelta.diplomacy=-3;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(50);});
 it("tracks ready and neutralized status live",()=>{const s=setup();s.second.rotated=true;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(50);s.second.rotated=false;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(51);s.second.neutralized=true;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(50);});
 it("uses current damage-reduced Diplomacy rather than printed ability",()=>{const s=setup();s.first.normalDamage=1;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(50);s.first.normalDamage=0;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(51);});
 it("excludes other factions and out-of-play characters",()=>{const s=setup();const enemy=injectCard(s.engine,NARN,s.definition,"support"),hand=injectCard(s.engine,HUMAN,s.definition,"hand");enemy.printedDelta.diplomacy=20;hand.printedDelta.diplomacy=20;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(51);});
 it("suppresses the source bonus when blanked or removed",()=>{const s=setup();s.agenda.suppressed=true;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(50);s.agenda.suppressed=false;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(51);s.engine["removeInstance"](s.agenda,"discard");expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(50);});
 it("counts multiple whole groups without per-character rounding",()=>{const s=setup();s.first.printedDelta.diplomacy=11;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(52);});
 it("restores identical power after snapshot reload",()=>{const s=setup(),restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());expect(powerOf(restored.state.factions.find(f=>f.seatId===HUMAN)!,restored.state,s.catalog)).toBe(51);});
});
