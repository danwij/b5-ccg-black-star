import {expect} from "vitest";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {setup as base,snapshot,HUMAN,NARN,LEAGUE,must,play,chooseAction,injectCard,conflictFor} from "./elder-sponsorship-five-fixtures";
import {currentAbility,powerOf,agendaPowerAllowed} from "../../engine-kernel/src/stats";
export {snapshot,HUMAN,NARN,LEAGUE,must,play,chooseAction,injectCard,conflictFor,currentAbility,powerOf};
export const nearRefs:Record<string,string>={"owner:287":"character.councilor-nafar","owner:1613":"character.vakal","owner:557":"agenda.fulcrum-of-power","owner:1077":"agenda.peaceful-unification","owner:1550":"agenda.total-war"};
export function setup(id="owner:1613",zone:"hand"|"support"|"innerCircle"="support"){
 const s=base(id,zone);for(const [key,ref]of Object.entries(nearRefs))s.catalog.set(key,{...s.catalog.get(key)!,coverageByRuleset:{"published-original-v1":"enabled"},behaviorRefsByRuleset:{"published-original-v1":ref}});
 if(s.catalog.get(id)!.primaryType==="agenda"&&zone!=="hand"){s.subject.zone="agenda";s.subject.faceDown=false;}
 s.host.printedDelta.diplomacy=5;return s;
}
export function ability(s:ReturnType<typeof setup>,key:AbilityName,card=s.subject){return currentAbility(s.engine.state,card,s.catalog.get(card.definitionId)!,key,s.catalog);}
export function named(s:ReturnType<typeof setup>,name:string,actor=HUMAN,zone:"support"|"innerCircle"|"hand"="support"){
 const d=[...s.catalog.values()].find(d=>d.name===name)!;if(!d)throw new Error(name);const card=injectCard(s.engine,actor,d,zone);card.marks={};return card;
}
export function replacement(s:ReturnType<typeof setup>){const old=named(s,"Na'Far",HUMAN,"innerCircle");s.seat.ambassadorInstanceId=old.id;return old;}
export function probeNear(d:CardDefinition,peer?:CardDefinition){const s=setup(d.id,d.id==="owner:287"?"hand":"support");
 if(d.id==="owner:287"){const old=replacement(s);must(chooseAction(s.engine,HUMAN,`replace:${old.id}:${s.subject.id}`));expect(s.seat.ambassadorInstanceId).toBe(s.subject.id);expect(s.engine["race"](s.host)).toBe("Narn");if(peer?.primaryType==="agenda"){const agenda=injectCard(s.engine,HUMAN,peer,"agenda");agenda.faceDown=false;expect(agendaPowerAllowed(s.engine.state,HUMAN,peer,s.catalog)).toBe(!peer.printedRace||["Neutral","None"].includes(peer.printedRace));}if(peer?.primaryType==="character"){const other=injectCard(s.engine,HUMAN,peer,"support");expect(s.engine["race"](other)).toBe(peer.printedRace==="Drakh"||peer.name==="Ambassador Kosh"?peer.printedRace:"Narn");}}
 else if(d.id==="owner:1613"){const src=peer?.primaryType==="aftermath"?injectCard(s.engine,HUMAN,peer,"support"):named(s,"Journalistic Integrity");const before=ability(s,"intrigue");s.engine["applyOps"](HUMAN,src,[{op:"printedAbility",ability:"diplomacy",amount:2}],[s.subject.id]);expect(ability(s,"intrigue")).toBe(before+2);}
 else if(d.id==="owner:557"){const src=peer?.primaryType==="character"?injectCard(s.engine,HUMAN,peer,"innerCircle"):named(s,"Vizak",HUMAN,"innerCircle");const n=s.engine["speciesAllowance"](s.subject);s.engine["reconcileSourceAllowances"]();expect(s.seat.temporaryInfluence).toBe(n);if(s.engine["race"](src)==="Non-Aligned"&&s.catalog.get(src.definitionId)!.species.length)expect(n).toBeGreaterThan(0);}
 else if(d.id==="owner:1077"){const c=conflictFor(s.engine,s.host.id);c.initiatorSeat=NARN;c.targetFactionSeat=HUMAN;const before=ability(s,"diplomacy",s.host);s.subject.suppressed=true;expect(before-ability(s,"diplomacy",s.host)).toBe(3);s.subject.suppressed=false;if(peer?.primaryType==="character"){const body=injectCard(s.engine,HUMAN,peer,"support");const values=(["diplomacy","intrigue","leadership","psi"]as AbilityName[]).map(k=>ability(s,k,body));s.subject.suppressed=true;const off=(["diplomacy","intrigue","leadership","psi"]as AbilityName[]).map(k=>ability(s,k,body));s.subject.suppressed=false;const highest=Math.max(...off),unique=off.filter(n=>n===highest).length===1;expect(values).toEqual(off.map(n=>n+(unique&&n===highest&&s.engine["race"](body)==="Neutral"?1:0)));}}
 else{const before=ability(s,"diplomacy",s.host);s.subject.suppressed=true;expect(ability(s,"diplomacy",s.host)-before).toBe(2);s.subject.suppressed=false;s.engine["declareWar"](HUMAN,NARN,"forced");const n=ability(s,"leadership",s.host);s.subject.suppressed=true;expect(n-ability(s,"leadership",s.host)).toBe(2);s.subject.suppressed=false;if(peer?.primaryType==="fleet"){const body=injectCard(s.engine,NARN,peer,"support"),base=ability(s,"military",body);conflictFor(s.engine,body.id,"military");expect(ability(s,"military",body)).toBe(base+1);}}
 snapshot(s);return s;
}
