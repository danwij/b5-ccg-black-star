import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {serviceSetup,put,declare,action,settle,pick,HUMAN,NARN} from "./ongoing-twenty-fixtures";
import {serviceChoice,serviceRestart} from "./finite-services-five-fixtures";
export function threeSetup(){const s=serviceSetup("owner:1719");s.catalog.set("owner:1719",{...s.catalog.get("owner:1719")!,behaviorRefsByRuleset:{"published-original-v1":"event.you-three-are-one"}});return s;}
export function runThree(s:ReturnType<typeof threeSetup>,restart=false,attack=true,peer?:CardDefinition){
 const first=put(s,HUMAN,s.make("three-first","character",{diplomacy:4})),actual=put(s,HUMAN,peer??s.make("three-second","character",{diplomacy:4})),third=put(s,HUMAN,s.make("three-third","character",{diplomacy:4}));
 const legal=s.engine["eventSelectionCards"](HUMAN,s.subject).some(c=>c.id===actual.id);
 const second=legal?actual:put(s,HUMAN,s.make("three-positive-witness","character",{diplomacy:4}));
 const conflict=put(s,HUMAN,s.make("three-conflict","conflict",{},[],"conflict.diplomacy"),"hand"),c=declare(s,conflict.id,restart);
 action(s,`play:${s.subjectId}`);
 if(!legal){const paid=s.seat.appliedInfluence;expect(serviceChoice(s,[first.id,actual.id,third.id],restart).ok).toBe(false);expect(s.seat.appliedInfluence).toBe(paid);}
 pick(s,[first.id,second.id,third.id],restart);settle(s,restart);
 expect(s.engine.state.tacticsThree?.at(-1)?.members.map(c=>c.id)).toEqual([first.id,second.id,third.id]);
 if(attack){action(s,`support:${first.id}:${c.id}`);settle(s,restart);const attacker=put(s,NARN,s.make("three-attacker","character",{diplomacy:7}));action(s,`attack:${attacker.id}:${first.id}:${c.id}`,NARN);}else{const damage=put(s,NARN,s.make("three-damage","event",{},[],"event.damage-2"),"hand");action(s,`play:${damage.id}`,NARN);}
 // Authoritative damage distribution retains the original attack's target.
 for(let n=0;n<20;n++){const p=s.engine.state.pending;if(!p||["action","aftermath","declare"].includes(p.kind))break;const option=p.resume.flow!=="continuity-rule-choice" && p.options.some(o=>o.id===first.id)?first.id:p.options.some(o=>o.id===second.id)?second.id:p.options.some(o=>o.id===String(attack?7:2))?String(attack?7:2):p.options.find(o=>o.id==="decline")?.id??p.options[0].id;pick(s,option,restart);}
 expect(s.engine.state.instances[first.id].normalDamage).toBe(0);
 expect(s.engine.state.instances[second.id].neutralized||s.engine.state.instances[second.id].normalDamage+s.engine.state.instances[second.id].severeDamage>0).toBe(true);
 if(attack)expect(s.engine.state.attackHistory?.at(-1)?.targetId).toBe(first.id);
 return s;
}
export function probeThree(d:CardDefinition,peer?:CardDefinition){return runThree(threeSetup(),false,true,peer);}
export function propertyThree(d:CardDefinition){const s=threeSetup(),before=s.engine.snapshot();runThree(s);const after={state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)};s.engine.restore(before);runThree(s);expect({state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)}).toEqual(after);serviceRestart(s);expect(s.engine.project(NARN)).toEqual(after.narn);}
