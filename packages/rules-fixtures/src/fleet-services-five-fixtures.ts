import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor} from "./power-basis-card-fixtures";
export const fleetServicesRefs:Record<string,string>={"owner:90":"enhancement.arsenal-of-yesterdays","owner:116":"enhancement.babylon-5-war-council","owner:1021":"fleet.nova-dreadnoughts","owner:1307":"fleet.security-fleet","owner:1647":"fleet.vree-saucers"};
export const fleetServicesIds=Object.keys(fleetServicesRefs);
export function fleetServicesSetup(id="owner:116",zone:"hand"|"support"="support"){
 const s=powerSetup(id,zone);for(const[key,ref]of Object.entries(fleetServicesRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=50;s.other.influenceRating=50;for(const seat of s.engine.state.factions)s.engine.state.preferences[seat.seatId]={autoDeclineOptional:false};
 if(id==="owner:90")s.subject.enhancedFactionSeat=HUMAN;
 return {...s,get subject(){return s.engine.state.instances[s.subject.id]},get host(){return s.engine.state.instances[s.host.id]},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!}};
}
export type FleetServicesSetup=ReturnType<typeof fleetServicesSetup>;
export function vanillaFleet(s:FleetServicesSetup,seat=HUMAN,military=12,race="Human"){
 const base=s.catalog.get("owner:1021")!,definition={...base,id:`fixture.service-fleet-${s.engine.state.nextSerial++}`,name:"Service fleet",identityKey:`service-${s.engine.state.nextSerial++}`,printedRace:race,printedMarks:{},printedAbilities:{military},printedCost:6,boldTraits:[],behaviorRefsByRuleset:{"published-original-v1":"fleet.vanilla"}};s.catalog.set(definition.id,definition);return injectCard(s.engine,seat,definition,"support");
}
export function nextServiceAction(s:FleetServicesSetup){s.engine.state.turn++;for(const seat of s.engine.state.factions)seat.appliedInfluence=0;for(const card of Object.values(s.engine.state.instances))card.rotated=false;}
export function serviceSponsor(s:FleetServicesSetup,cardId=s.subject.id,payer=s.host.id){must(chooseAction(s.engine,HUMAN,`sponsor:${cardId}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,payer));if(s.engine.state.pending?.resume.flow==="enhancement-faction")must(play(s.engine,HUMAN,`seat:${HUMAN}`));}
export function recoveryReady(s:FleetServicesSetup){s.engine.state.relations.push({id:"fixture-war",kind:"war",parties:[HUMAN,NARN],duringCivilWar:false});s.engine["applyOps"](HUMAN,s.subject,[{op:"grantTrait",trait:"General"}],[s.host.id]);s.subject.neutralized=true;const card=injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.diplomat")!,"hand");return card;}
export function beginRecovery(s:FleetServicesSetup){const plan=s.engine["fleetRecoveryPlans"](HUMAN)[0];expect(plan).toBeDefined();must(chooseAction(s.engine,HUMAN,plan.id));}
export function doRecovery(s:FleetServicesSetup,discardId:string){beginRecovery(s);if(s.engine.state.pending?.resume.flow==="fleet-recovery-general")must(play(s.engine,HUMAN,s.host.id));must(play(s.engine,HUMAN,discardId));}
export function snapshotServices(s:FleetServicesSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of[HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function serviceAttack(s:FleetServicesSetup,attackerId:string,targetId:string){must(chooseAction(s.engine,NARN,`attack:${attackerId}:${targetId}:outside`));}
export function arsenalEnhancement(s:FleetServicesSetup,host=s.host){const base=s.catalog.get("owner:90")!,definition={...base,id:`fixture.arsenal-enhancement-${s.engine.state.nextSerial++}`,name:"Character enhancement",identityKey:`arsenal-${s.engine.state.nextSerial++}`,subtypes:["Character"],printedCost:6,boldTraits:[],behaviorRefsByRuleset:{"published-original-v1":"enhancement.weapon-strife"}};s.catalog.set(definition.id,definition);return injectCard(s.engine,HUMAN,definition,"hand");}
export function probeFleetServices(definition:CardDefinition,peer?:CardDefinition){
 const s=fleetServicesSetup(definition.id);
 if(definition.id==="owner:1307"){
  const target=vanillaFleet(s,NARN,12,"Non-Aligned");expect(s.engine["outsideAttackTargets"](s.subject).map(c=>c.id)).toContain(target.id);expect(s.engine["outsideAttackTargets"](target).map(c=>c.id)).toContain(s.subject.id);
  if(peer){const card=injectCard(s.engine,NARN,peer,"support");const expected=peer.primaryType==="fleet" && s.engine["race"](card)==="Non-Aligned" && !s.engine["cannotBeAttacked"](card,s.subject);if(expected)expect(s.engine["outsideAttackAbility"](s.subject,card)).toBe("military");else if(peer.primaryType==="fleet" && s.engine["race"](card)!=="Non-Aligned")expect(s.engine["outsideAttackAbility"](s.subject,card)).not.toBe("military");}
  must(chooseAction(s.engine,HUMAN,`attack:${s.subject.id}:${target.id}:outside`));expect(s.subject.rotated).toBe(true);expect(target.normalDamage).toBe(4);
 }else if(definition.id==="owner:1647"){
  s.subject.zone="hand";serviceSponsor(s);expect(s.seat.appliedInfluence).toBe(10);nextServiceAction(s);
  const target=vanillaFleet(s,HUMAN,0,"Non-Aligned"),attacker=vanillaFleet(s,NARN,12,"Non-Aligned");const security=injectCard(s.engine,HUMAN,s.catalog.get("owner:1307")!,"support");security.printedDelta.military=-4;
  if(peer){const candidate=injectCard(s.engine,HUMAN,peer,"support");expect(s.engine["fleetAttackRetaliationSources"](attacker,candidate).map(card=>card.id)).toEqual(peer.primaryType==="fleet"?[s.subject.id]:[]);candidate.controllerSeat=NARN;expect(s.engine["fleetAttackRetaliationSources"](attacker,candidate)).toEqual([]);}
  serviceAttack(s,attacker.id,security.id);expect(attacker.normalDamage).toBe(1);expect(security.neutralized).toBe(true);expect(target.rotated).toBe(false);
 }else if(definition.id==="owner:1021"){
  const discard=recoveryReady(s);if(peer?.primaryType==="character"){const candidate=injectCard(s.engine,HUMAN,peer,"support");const expected=s.engine["effectiveBoldTraits"](candidate).some(trait=>/\bGeneral\b/i.test(trait));expect(s.engine["fleetRecoveryGenerals"](HUMAN,s.subject).some(card=>card.id===candidate.id)).toBe(expected);}
  if(peer?.primaryType==="fleet"){const candidate=injectCard(s.engine,HUMAN,peer,"support");candidate.neutralized=true;expect(s.engine["fleetRecoveryPlans"](HUMAN).some(plan=>plan.target.id===candidate.id)).toBe(peer.identityKey===definition.identityKey);}
  doRecovery(s,discard.id);expect(s.subject.zone).toBe("hand");expect(s.subject.neutralized).toBe(false);expect(s.engine.state.instances[discard.id].zone).toBe("discard");expect(s.host.rotated).toBe(true);
 }else if(definition.id==="owner:116"){
  const fleet=vanillaFleet(s);fleet.normalDamage=5;expect(s.engine["repairInfluenceCost"](fleet,5)).toBe(3);if(peer?.primaryType==="fleet"){const candidate=injectCard(s.engine,HUMAN,peer,"support");expect(s.engine["repairInfluenceCost"](candidate,5)).toBe(3);}
  must(chooseAction(s.engine,HUMAN,`repair:${fleet.id}`));must(play(s.engine,HUMAN,"3"));expect(fleet.normalDamage).toBe(2);expect(s.seat.appliedInfluence).toBe(2);s.host.marks.shadow=1;expect(s.engine["repairInfluenceCost"](fleet,5)).toBe(5);
 }else{
  const card=arsenalEnhancement(s);if(peer?.primaryType==="enhancement"){const candidate=injectCard(s.engine,HUMAN,peer,"hand");const offered=s.engine["sponsorshipSponsors"](s.seat,candidate).some(source=>source.id===s.subject.id);expect(offered).toBe(s.engine["behavior"](candidate)?.enhancement?.attachTo==="character");}
  s.host.rotated=true;if(peer?.primaryType==="character"){const candidate=injectCard(s.engine,HUMAN,peer,"support");const special=["Corporate","Explorer"].some(trait=>s.engine["effectiveBoldTraits"](candidate).some(text=>text.toLowerCase().includes(trait.toLowerCase())));expect(s.engine["enhancementHostDiscount"](HUMAN,candidate)).toBe((!candidate.suppressed?s.engine["behavior"](candidate)?.character?.enhancementOnSelfDiscount??0:0)+(special?4:1));}
  must(chooseAction(s.engine,HUMAN,`sponsor:${card.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-enhancement-host")must(play(s.engine,HUMAN,s.host.id));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.subject.id));expect(card.attachedTo).toBe(s.host.id);expect(s.subject.rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(5);
 }
 snapshotServices(s);return s;
}
export{HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor};
