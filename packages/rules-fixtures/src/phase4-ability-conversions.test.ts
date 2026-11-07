import {describe,it,expect} from "vitest";
import {currentAbility} from "@b5/engine-kernel";
import {HUMAN,NARN,must,play} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {factionStatSetup,enterFactionStat,statPeer} from "./faction-stat-fixtures";

function setup() {
 const s=factionStatSetup("owner:141");s.seat.race="Human";
 const def={...s.definition,behaviorRefsByRuleset:{"published-original-v1":"character.black-ops-consultant"}};
 s.engine["deps"].catalog.set(def.id,def);
 enterFactionStat(s);
 const target=statPeer(s,"Human","character",2,HUMAN);
 s.engine["deps"].catalog.get(target.definitionId)!.printedAbilities={diplomacy:20,intrigue:2,leadership:7,psi:0};
 return {...s,target};
}
function grant(s:ReturnType<typeof setup>) {
 must(chooseAction(s.engine,HUMAN,"activate:"+s.subject.id));
 if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,s.target.id));
 expect(s.target.abilityConversions).toMatchObject([{source:"leadership",as:"intrigue",untilTurn:s.engine.state.turn}]);
}
function use(s:ReturnType<typeof setup>,source="leadership") {
 const enemy=statPeer(s,"Narn","character",10,NARN),c=conflictFor(s.engine,enemy.id,"intrigue");
 must(chooseAction(s.engine,HUMAN,`support:${s.target.id}:${c.id}`));
 expect(s.engine.state.pending?.resume.flow).toBe("character-ability-use");
 must(play(s.engine,HUMAN,source));return c;
}
describe("Ability conversion foundation / R1 Used As, C16/C17, R2:p131:e6",()=>{
 it("Black Ops grants a temporary permission through its actual activated action",()=>{const s=setup();grant(s);expect(s.subject.rotated).toBe(true);expect(currentAbility(s.engine.state,s.target,s.engine["deps"].catalog.get(s.target.definitionId)!,"intrigue",s.engine["deps"].catalog)).toBe(2);});
 it("Black Ops can target another faction's character",()=>{const s=setup();s.target.controllerSeat=NARN;grant(s);});
 it.each(["intrigue","leadership"])("native versus converted %s remains a meaningful choice",source=>{const s=setup();grant(s);const c=use(s,source),entry=c.commitments.find(e=>e.instanceId===s.target.id)!;expect(entry.sourceAbility).toBe(source);expect(entry.asAbility).toBe("intrigue");expect(s.engine["contribution"](entry,c)).toBe(source==="intrigue"?2:7);});
 it("destination bonuses do not add to the chosen source rating",()=>{const s=setup();grant(s);s.target.continuous.push({sourceId:s.target.id,ability:"intrigue",amount:8,until:"endOfTurn",createsPsi:false});const c=use(s),entry=c.commitments.find(e=>e.instanceId===s.target.id)!;expect(s.engine["contribution"](entry,c)).toBe(7);});
 it("a granted permission survives the grantor leaving play",()=>{const s=setup();grant(s);s.engine["removeInstance"](s.subject,"discard");use(s);});
 it("grantor blanking after activation does not revoke a completed grant",()=>{const s=setup();grant(s);s.subject.suppressed=true;use(s);});
 it("the conversion expires at end of turn",()=>{const s=setup();grant(s);s.engine["expireEndOfTurn"]();s.engine.state.turn++;expect(s.engine["conversionSources"](s.target,"intrigue")).toEqual([]);});
 it("leaving and re-entering clears the target's grant",()=>{const s=setup();grant(s);s.engine["removeInstance"](s.target,"discard");s.engine["enterPlay"](s.target,"support",HUMAN,"putIntoPlay");expect(s.target.abilityConversions).toBeUndefined();});
 it.each(["rotated","blanked","neutralized"])("Black Ops cannot activate while %s",mode=>{const s=setup();if(mode==="rotated")s.subject.rotated=true;if(mode==="blanked")s.subject.suppressed=true;if(mode==="neutralized")s.subject.neutralized=true;expect(chooseAction(s.engine,HUMAN,"activate:"+s.subject.id).ok).toBe(false);});
 it("Black Ops cannot target a fleet",()=>{const s=setup(),fleet=statPeer(s,"Human","fleet",10,HUMAN);must(chooseAction(s.engine,HUMAN,"activate:"+s.subject.id));expect(play(s.engine,HUMAN,fleet.id).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);});
 it("conversion choice rejects a target's new entry without rotating it",()=>{const s=setup();grant(s);const enemy=statPeer(s),c=conflictFor(s.engine,enemy.id,"intrigue");must(chooseAction(s.engine,HUMAN,`support:${s.target.id}:${c.id}`));s.target.entryGeneration++;expect(play(s.engine,HUMAN,"leadership").ok).toBe(false);expect(s.engine.state.instances[s.target.id].rotated).toBe(false);});
 it("conversion choice rechecks a source rating reduced to zero",()=>{const s=setup();grant(s);const enemy=statPeer(s),c=conflictFor(s.engine,enemy.id,"intrigue");must(chooseAction(s.engine,HUMAN,`support:${s.target.id}:${c.id}`));s.engine["deps"].catalog.get(s.target.definitionId)!.printedAbilities={diplomacy:20,intrigue:2,leadership:0,psi:0};expect(play(s.engine,HUMAN,"leadership").ok).toBe(false);});
 it("pending native/conversion choice survives JSON restart",()=>{const s=setup();grant(s);const enemy=statPeer(s),c=conflictFor(s.engine,enemy.id,"intrigue");must(chooseAction(s.engine,HUMAN,`support:${s.target.id}:${c.id}`));const saved=JSON.parse(JSON.stringify(s.engine.snapshot()));const run=()=>{must(play(s.engine,HUMAN,"leadership"));const {receipts,...state}=s.engine.snapshot();return {state,view:s.engine.project(NARN)};};const expected=run();s.engine.restore(saved);expect(run()).toEqual(expected);});
 it("converted participation returns source damage and is attacked with the effective ability",()=>{const s=setup();grant(s);const c=use(s);const enemy=statPeer(s,"Narn","character",1,NARN);s.engine["deps"].catalog.get(enemy.definitionId)!.printedAbilities={diplomacy:20,intrigue:1,leadership:0};must(chooseAction(s.engine,NARN,`attack:${enemy.id}:${s.target.id}:${c.id}`));expect(enemy.normalDamage).toBe(7);expect(s.target.normalDamage).toBe(1);});
 it("Leadership alone cannot attack someone using converted Intrigue",()=>{const s=setup();grant(s);const c=use(s),enemy=statPeer(s);s.engine["deps"].catalog.get(enemy.definitionId)!.printedAbilities={leadership:10};expect(chooseAction(s.engine,NARN,`attack:${enemy.id}:${s.target.id}:${c.id}`).ok).toBe(false);});
 it("conversion also permits attacking and preserves the chosen source",()=>{const s=setup();grant(s);const enemy=statPeer(s,"Narn","character",1,NARN),c=conflictFor(s.engine,enemy.id,"intrigue");s.engine["deps"].catalog.get(enemy.definitionId)!.printedAbilities={diplomacy:20,intrigue:1,leadership:1,psi:1};must(chooseAction(s.engine,HUMAN,`attack:${s.target.id}:${enemy.id}:${c.id}`));expect(s.engine.state.pending?.resume.flow).toBe("character-ability-use");must(play(s.engine,HUMAN,"leadership"));expect(enemy.normalDamage).toBe(7);expect(c.commitments.find(e=>e.instanceId===s.target.id&&e.role==="attack")?.sourceAbility).toBe("leadership");});
 it("half-source conversion returns the rounded half, with Strife added afterwards",()=>{const s=setup(),enemy=statPeer(s,"Narn","character",1,NARN),c=conflictFor(s.engine,s.target.id,"intrigue");s.engine["deps"].catalog.get(enemy.definitionId)!.printedAbilities={diplomacy:20,intrigue:1,leadership:1,psi:1};c.commitments[0].sourceAbility="leadership";c.commitments[0].halfContribution=true;s.target.marks.strife=1;must(chooseAction(s.engine,NARN,`attack:${enemy.id}:${s.target.id}:${c.id}`));expect(enemy.normalDamage).toBe(6);});
 it("converted-only participation needs no redundant choice",()=>{const s=setup();grant(s);s.engine["deps"].catalog.get(s.target.definitionId)!.printedAbilities={diplomacy:20,intrigue:0,leadership:7,psi:0};const enemy=statPeer(s),c=conflictFor(s.engine,enemy.id,"intrigue");must(chooseAction(s.engine,HUMAN,`support:${s.target.id}:${c.id}`));expect(c.commitments.find(e=>e.instanceId===s.target.id)?.sourceAbility).toBe("leadership");});
 it("duplicate conversion grants do not multiply the rating or choice",()=>{const s=setup();grant(s);s.target.abilityConversions!.push({...s.target.abilityConversions![0]});const c=use(s);expect(s.engine["contribution"](c.commitments.find(e=>e.instanceId===s.target.id)!,c)).toBe(7);});
 it("an attack choice rejects the opposing participant's new entry",()=>{const s=setup();grant(s);const enemy=statPeer(s),c=conflictFor(s.engine,enemy.id,"intrigue");must(chooseAction(s.engine,HUMAN,`attack:${s.target.id}:${enemy.id}:${c.id}`));enemy.entryGeneration++;expect(play(s.engine,HUMAN,"leadership").ok).toBe(false);expect(s.engine.state.instances[s.target.id].rotated).toBe(false);});

});
