import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import {hasCharacterTrait,tableCharacterResistance} from "../../engine-kernel/src/stats";
import {invariantProblems} from "../../engine-kernel/src/invariants";
import type {CardDefinition} from "@b5/rules-api";
import {startAction,HUMAN,NARN,factionOf,must,command,play} from "./helpers";
import {injectCard as injectNative} from "./card-matrix/inject";
function injectCard(e:Engine,seat:string,definition:CardDefinition,zone:import("@b5/rules-api").ZoneName="support"){e["deps"].catalog.set(definition.id,definition);return injectNative(e,seat,definition,zone);}
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
export const homeCouncilRefs:Record<string,string>={"owner:291":"agenda.courtly-intrigue","owner:338":"agenda.defense-in-depth","owner:1479":"agenda.the-conspiracy-deepens","owner:1502":"agenda.the-path-to-peace","owner:1665":"agenda.warriors-council"};
export function setup(id:string){
 const e=startAction(),catalog=e["deps"].catalog,definition={...structuredClone(catalog.get(id)!),behaviorRefsByRuleset:{"published-original-v1":homeCouncilRefs[id]},coverageByRuleset:{"published-original-v1":"enabled" as const}};catalog.set(id,definition);
 const seat=factionOf(e,HUMAN);seat.homeFaction=true;seat.race=definition.printedRace??"Human";seat.influenceRating=40;seat.appliedInfluence=0;factionOf(e,NARN).race=seat.race==="Narn"?"Human":"Narn";if(id==="owner:338")injectCard(e,HUMAN,catalog.get("fixture.human.outpost")!,"support");
 const ambassador=e.state.instances[seat.ambassadorInstanceId!],ad={...structuredClone(catalog.get(ambassador.definitionId)!),id:"fixture.home-council-ambassador",printedRace:seat.race,behaviorRefsByRuleset:{},name:id==="owner:291"?"Prime Minister Refa":id==="owner:1502"?"Councilor Na'Far":id==="owner:1665"?"Alyt Neroon":"President Clark",boldTraits:id==="owner:1479"?["Earth Alliance President."]:id==="owner:1665"?["Warrior Caste."]:[]};catalog.set(ad.id,ad);ambassador.definitionId=ad.id;
 const source=injectCard(e,HUMAN,definition,"hand");return {e,catalog,source,seat,ambassador,definition};
}
export function sponsor(s:ReturnType<typeof setup>){must(chooseAction(s.e,HUMAN,`sponsor:${s.source.id}`));for(let n=0;n<10 && s.e.state.pending?.resume.flow!=="action";n++){const p=s.e.state.pending!;const option=p.options.some(o=>o.id===s.ambassador.id)?s.ambassador.id:p.options.some(o=>o.id==="decline")?"decline":p.options.length===1?p.options[0].id:undefined;if(!option)throw new Error(`Unexpected sponsorship ${p.resume.flow}`);must(play(s.e,p.chooserSeat,option));}expect(s.e.state.instances[s.source.id].zone).toBe("agenda");}
export function restart(e:Engine){const saved=JSON.parse(JSON.stringify(e.snapshot()));return new Engine(saved.matchId,saved.manifest,[],1,e["deps"],saved);}
export function probeHomeCouncil(def:CardDefinition,other?:CardDefinition){
 const s=setup(def.id);sponsor(s);const {e,catalog,source,seat,ambassador}=s;
 if(def.id==="owner:338"){
  const d=other?.primaryType==="location"?other:catalog.get("fixture.human.outpost")!,target=injectCard(e,HUMAN,d,"support"),before=currentAbility(e.state,target,d,"military",catalog);source.suppressed=true;expect(currentAbility(e.state,target,d,"military",catalog)).toBe(before-5);source.suppressed=false;
  const fleet=injectCard(e,HUMAN,other?.primaryType==="fleet"?other:catalog.get("fixture.human.cruiser")!,"support"),fd=catalog.get(fleet.definitionId)!,base=currentAbility(e.state,fleet,fd,"military",catalog);const c=conflictFor(e,fleet.id,"military");c.targetFactionSeat=HUMAN;expect(currentAbility(e.state,fleet,fd,"military",catalog)).toBe(base+2);
  e["reconcileDirectRating"]();const rating=seat.influenceRating;source.suppressed=true;e["reconcileDirectRating"]();expect(seat.influenceRating).toBeLessThan(rating);source.suppressed=false;e["reconcileDirectRating"]();
 }else{
  expect(e["sponsorshipRaceFactionCount"](HUMAN,seat.race)).toBeGreaterThanOrEqual(2);expect(e["councilVoter"](seat)).toBe(true);
  const rule=e["behavior"](source)!.agenda!.homeCouncil!,member=injectCard(e,HUMAN,other?.primaryType==="character"?other:{...catalog.get("fixture.human.diplomat")!,id:"fixture.home-council-member",printedRace:rule.member.race??seat.race,boldTraits:rule.member.traits??[]},rule.member.innerCircleOnly?"innerCircle":"support"),md=catalog.get(member.definitionId)!;
  const qualifies=(!rule.member.race || e["race"](member)===rule.member.race) && (!rule.member.traits || rule.member.traits.some(t=>hasCharacterTrait(member,md,t,e.state,catalog)));
  const active=currentAbility(e.state,member,md,rule.member.ability,catalog);source.suppressed=true;expect(active-currentAbility(e.state,member,md,rule.member.ability,catalog)).toBe(qualifies?rule.member.amount:0);source.suppressed=false;
  if(other?.primaryType==="fleet"){
    const active=e["sponsorCost"](seat,other);source.suppressed=true;const inactive=e["sponsorCost"](seat,other);source.suppressed=false;
    const need=e["deps"].catalog.get(other.id)?.behaviorRefsByRuleset[e.state.manifest.rulesetId];
    if(need?.startsWith("fleet.security-") && other.printedRace===seat.race){expect(typeof active).toBe("number");expect(inactive).toBe("illegal");}else expect(active).toEqual(inactive);
  }
  if(rule.ambassador.ability){const active=currentAbility(e.state,ambassador,catalog.get(ambassador.definitionId)!,rule.ambassador.ability,catalog);source.suppressed=true;expect(active-currentAbility(e.state,ambassador,catalog.get(ambassador.definitionId)!,rule.ambassador.ability,catalog)).toBe(rule.ambassador.amount!+(rule.member.ability===rule.ambassador.ability && (!rule.member.innerCircleOnly || ambassador.zone==="innerCircle") && (!rule.member.race || e["race"](ambassador)===rule.member.race) && (!rule.member.traits || rule.member.traits.some(t=>hasCharacterTrait(ambassador,catalog.get(ambassador.definitionId)!,t,e.state,catalog)))?rule.member.amount:0));source.suppressed=false;}
  for(const [mark,amount] of Object.entries(rule.ambassador.marks??{}))expect(e["markTotal"](ambassador,mark as "destiny")).toBe(amount);
  if(rule.ambassador.resistance)expect(tableCharacterResistance(e.state,ambassador,catalog)).toBe(3);
 }
 expect(invariantProblems(e.state)).toEqual([]);const clone=restart(e);for(const seat of [HUMAN,NARN,"spectator"])expect(clone.project(seat)).toEqual(e.project(seat));return s;
}
export {HUMAN,NARN,must,command,play,chooseAction,injectCard,conflictFor,factionOf};
