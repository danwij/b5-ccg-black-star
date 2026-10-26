import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {AbilityName,CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor} from "./power-basis-card-fixtures";
export const combatAuraRefs:Record<string,string>={"owner:132":"enhancement.biased-reporting","owner:239":"enhancement.cocksure","owner:911":"enhancement.minbari-fighting-pike","owner:950":"fleet.munitions-convoy","owner:1599":"enhancement.university-complex"};
export const combatAuraIds=Object.keys(combatAuraRefs);
export function combatAuraSetup(id="owner:132",zone:"hand"|"support"="support"){
 const s=powerSetup(id,zone);for(const[key,ref]of Object.entries(combatAuraRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=50;s.other.influenceRating=50;s.subject.marks={};for(const seat of s.engine.state.factions)s.engine.state.preferences[seat.seatId]={autoDeclineOptional:false};
 if(["owner:132","owner:239"].includes(id))s.subject.enhancedFactionSeat=HUMAN;
 return {...s,get subject(){return s.engine.state.instances[s.subject.id]},get host(){return s.engine.state.instances[s.host.id]},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!}};
}
export type AuraSetup=ReturnType<typeof combatAuraSetup>;
export function auraValue(s:AuraSetup,id=s.host.id,ability:AbilityName="diplomacy"){const card=s.engine.state.instances[id];return currentAbility(s.engine.state,card,s.catalog.get(card.definitionId)!,ability,s.catalog);}
export function auraConflict(s:AuraSetup,id=s.host.id,type:AbilityName="diplomacy"){
 const c=conflictFor(s.engine,id,type);c.commitments=[{instanceId:id,entryGeneration:s.engine.state.instances[id].entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:type,asAbility:type}];return c;
}
export function auraFleet(s:AuraSetup,seat=HUMAN,military=8,race="Non-Aligned"){
 const base=s.catalog.get("owner:950")!,def={...base,id:`fixture.aura-fleet-${s.engine.state.nextSerial++}`,name:"Aura fleet",identityKey:`aura-fleet-${s.engine.state.nextSerial++}`,printedRace:race,printedCost:6,printedAbilities:{military},printedMarks:{},behaviorRefsByRuleset:{}};s.catalog.set(def.id,def);return injectCard(s.engine,seat,def,"support");
}
export function auraLocation(s:AuraSetup,seat=HUMAN,race="Human"){
 const base=[...s.catalog.values()].find(c=>c.primaryType==="location" && c.printedRace===race)!;const def={...base,id:`fixture.aura-location-${s.engine.state.nextSerial++}`,name:"Aura location",identityKey:`aura-location-${s.engine.state.nextSerial++}`,printedRace:race,printedAbilities:{military:4},boldTraits:[],behaviorRefsByRuleset:{}};s.catalog.set(def.id,def);return injectCard(s.engine,seat,def,"support");
}
export function auraRole(s:AuraSetup,seat=HUMAN,name="Human Aide",race="Human",ability:AbilityName="diplomacy"){
 const base=s.catalog.get("fixture.human.diplomat")!,def={...base,id:`fixture.aura-role-${s.engine.state.nextSerial++}`,name,identityKey:`aura-role-${s.engine.state.nextSerial++}`,printedRace:race,printedAbilities:{[ability]:2},boldTraits:[],behaviorRefsByRuleset:{}};s.catalog.set(def.id,def);return injectCard(s.engine,seat,def,"support");
}
export function sponsorAura(s:AuraSetup,targetId?:string){must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));if(s.engine.state.pending?.resume.flow==="enhance-faction")must(play(s.engine,HUMAN,HUMAN));if(targetId && s.engine.state.pending?.options.some(o=>o.id===targetId))must(play(s.engine,HUMAN,targetId));}
export function snapshotAura(s:AuraSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of[HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function activateReporting(s:AuraSetup,conflictId:string){must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.options.some(o=>o.id===conflictId))must(play(s.engine,HUMAN,conflictId));}
export function attackAura(s:AuraSetup,targetId=s.host.id,conflictId=s.engine.state.conflicts[0].id,attack=6){const attacker=injectCard(s.engine,NARN,s.catalog.get("fixture.narn.diplomat")!,"support");attacker.printedDelta.diplomacy=attack-(s.catalog.get(attacker.definitionId)!.printedAbilities.diplomacy??0);attacker.printedDelta.intrigue=12;must(chooseAction(s.engine,NARN,`attack:${attacker.id}:${targetId}:${conflictId}`));return attacker;}
export function probeCombatAura(definition:CardDefinition,peer?:CardDefinition){
 const s=combatAuraSetup(definition.id);
 if(definition.id==="owner:132"){
  const c=auraConflict(s);s.host.printedDelta.diplomacy=10;activateReporting(s,c.id);const attacker=attackAura(s);expect(s.host.normalDamage).toBe(5);expect(attacker.normalDamage).toBeGreaterThanOrEqual(1);if(peer){const candidate=injectCard(s.engine,HUMAN,peer,"support");expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,s.engine["behavior"](s.subject)!.enhancement!.activated!,candidate)).toBe(false);}
 }else if(definition.id==="owner:239"){
  s.engine["applyOps"](HUMAN,s.subject,[{op:"grantTrait",trait:"Nightwatch"}],[s.host.id]);s.host.marks.conspiracy=2;const c=auraConflict(s),base=auraValue(s);s.engine.state.phase="resolution";s.engine.state.resolvingConflictId=c.id;expect(auraValue(s)).toBe(base+3);expect(auraValue(s,s.host.id,"psi")).toBe(0);
  if(peer?.primaryType==="character"){const candidate=injectCard(s.engine,HUMAN,peer,"support"),before=auraValue(s,candidate.id);c.commitments.push({instanceId:candidate.id,entryGeneration:candidate.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});const eligible=s.engine["effectiveBoldTraits"](candidate).some(t=>/nightwatch/i.test(t));expect(auraValue(s,candidate.id)).toBe(before+(eligible && before>0 && !candidate.neutralized?1+s.engine["markTotal"](candidate,"conspiracy"):0));}
 }else if(definition.id==="owner:911"){
  s.subject.zone="hand";s.engine["applyOps"](HUMAN,s.subject,[{op:"grantTrait",trait:"Ranger"}],[s.host.id]);sponsorAura(s,s.host.id);expect(s.subject.attachedTo).toBe(s.host.id);expect(s.engine["markTotal"](s.host,"strife")).toBe(1);auraConflict(s,s.host.id,"intrigue");expect(s.engine["markTotal"](s.host,"strife")).toBe(2);
  if(peer?.primaryType==="character"){const candidate=injectCard(s.engine,HUMAN,peer,"support"),legal=s.engine["enhancementAttachmentLegal"](s.subject,candidate),expected=s.engine["race"](candidate)==="Minbari" || peer.name==="Marcus Cole" || s.engine["effectiveBoldTraits"](candidate).some(t=>/ranger/i.test(t));if(!expected)expect(legal).toBe(false);}
 }else if(definition.id==="owner:950"){
  const fleet=auraFleet(s),c=auraConflict(s,s.subject.id,"military");expect(auraValue(s,fleet.id,"military")).toBe(8);c.commitments.push({instanceId:fleet.id,entryGeneration:fleet.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"military",asAbility:"military"});expect(auraValue(s,fleet.id,"military")).toBe(9);expect(s.engine["cannotBeAttacked"](s.subject)).toBe(true);expect(auraValue(s,s.subject.id,"military")).toBe(1);
  if(peer?.primaryType==="fleet"){const candidate=injectCard(s.engine,NARN,peer,"support"),before=auraValue(s,candidate.id,"military");c.commitments.push({instanceId:candidate.id,entryGeneration:candidate.entryGeneration,seatId:NARN,sideSeat:HUMAN,role:"support",sourceAbility:"military",asAbility:"military"});const after=auraValue(s,candidate.id,"military");if(peer.printedRace!=="Non-Aligned")expect(after).toBe(before);else expect(after).toBeGreaterThanOrEqual(before+1);}
 }else{
  const location=auraLocation(s);s.subject.attachedTo=location.id;if(peer?.primaryType==="location"){const candidate=injectCard(s.engine,HUMAN,peer,"support");expect(s.engine["enhancementAttachmentLegal"](s.subject,candidate)).toBe(peer.printedRace===s.seat.race);}
  const target=auraRole(s,NARN);expect(auraValue(s,target.id)).toBe(3);const second=injectCard(s.engine,HUMAN,definition,"support");second.attachedTo=auraLocation(s).id;expect(auraValue(s,target.id)).toBe(3);
  if(peer?.primaryType==="character"){const candidate=injectCard(s.engine,HUMAN,peer,"support"),printed=Object.entries(peer.printedAbilities).filter(([,v])=>v>0);if(printed.length===1 && /\b(aide|agent|captain)\b/i.test(peer.name) && peer.printedRace==="Human"){const ability=printed[0][0] as AbilityName,withAura=auraValue(s,candidate.id,ability);s.subject.suppressed=second.suppressed=true;expect(withAura).toBe(auraValue(s,candidate.id,ability)+1);}}
 }
 snapshotAura(s);return s;
}
export{HUMAN,NARN,must,play,chooseAction,injectCard};
