import {describe,it,expect} from "vitest";
import {cardTextBlanked} from "../../engine-kernel/src/stats";
import {isaPolicySetup,declareIsaTrade,HUMAN,NARN,injectCard} from "./isa-policy-card-fixtures";
describe("Declaration normal play/control scope — owner321 / R1 You or Your; R2:p28:e7",()=>{
 for(const member of [true,false])it(`determines the named conflict played by a ${member?"member":"nonmember"} through normal declaration`,()=>{
  const s=isaPolicySetup("owner:550");s.catalog.set("owner:550",{...s.catalog.get("owner:550")!,name:"Show the Colors",behaviorRefsByRuleset:{"published-original-v1":"conflict.affirmation-of-power"}});injectCard(s.engine,HUMAN,s.catalog.get("owner:321")!,"support");s.engine.state.isa.members=member?[HUMAN,NARN]:[NARN];const c=declareIsaTrade(s);expect(c.declarationBlankedAtReveal).toBe(member);expect(cardTextBlanked(s.engine.state,s.subject,s.catalog)).toBe(member);
  s.subject.controllerSeat=member?HUMAN:NARN;s.engine.state.isa.members=[NARN];expect(cardTextBlanked(s.engine.state,s.subject,s.catalog)).toBe(!member);expect(c.declarationBlankedAtReveal).toBe(member);
 });
 it("does not permanently attach membership to a printing or its original owner",()=>{
  const s=isaPolicySetup("owner:321","support"),def={...s.catalog.get("owner:91")!,id:"fixture.declaration-control",printedRace:"Human"};s.catalog.set(def.id,def);const agenda=injectCard(s.engine,HUMAN,def,"agenda");expect(cardTextBlanked(s.engine.state,agenda,s.catalog)).toBe(true);s.engine.state.isa.members=[NARN];expect(cardTextBlanked(s.engine.state,agenda,s.catalog)).toBe(false);agenda.controllerSeat=NARN;expect(cardTextBlanked(s.engine.state,agenda,s.catalog)).toBe(true);s.engine["removeInstance"](s.subject,"discard");expect(cardTextBlanked(s.engine.state,agenda,s.catalog)).toBe(false);
 });
});
