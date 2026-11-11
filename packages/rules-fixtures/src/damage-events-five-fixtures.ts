import {expect} from "vitest";
import {currentAbility} from "@b5/engine-kernel";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,injectCard,conflictFor} from "./power-basis-card-fixtures";
export const damageEventRefs:Record<string,string>={"owner:510":"event.fireball","owner:742":"event.junk-food","owner:753":"event.kill-them-all","owner:1443":"event.tactical-nuke","owner:1477":"event.chosen-ones"};
export const damageEventIds=Object.keys(damageEventRefs);
export function damageSetup(id:string,peer?:CardDefinition){
 const s=powerSetup(id,"hand");
 for(const [id,ref]of Object.entries(damageEventRefs))s.catalog.set(id,{...s.catalog.get(id)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 const def=(name:string,type:"character"|"fleet",race:string,abilities:Partial<Record<AbilityName,number>>,traits:string[]=[])=>{const d:CardDefinition={...s.catalog.get(type==="fleet"?"fixture.human.cruiser":"fixture.human.diplomat")!,id:name,identityKey:name,personalityKey:null,printedRace:race,printedAbilities:abilities,printedMarks:{},boldTraits:traits,behaviorRefsByRuleset:{}};s.catalog.set(d.id,d);return d;};
 const target=injectCard(s.engine,NARN,(peer?.primaryType==="fleet" && id!=="owner:510" || peer?.primaryType==="character" && id!=="owner:753" && id!=="owner:1443" ? peer : undefined)??def("damage-target",id==="owner:753"||id==="owner:1443"?"fleet":"character","Human",{diplomacy:20,intrigue:20,psi:4,military:20}),"support");
 const payer=injectCard(s.engine,HUMAN,def("damage-payer",id==="owner:753"?"fleet":"character","Human",{psi:8,military:4},["Techno-mage"]),"support");
 const countedFleet=peer?.primaryType==="fleet"&&id==="owner:510"?injectCard(s.engine,HUMAN,peer,"support"):undefined;
 const ownFleet=injectCard(s.engine,HUMAN,def("damage-own-fleet","fleet","Human",{military:5}),"support");
 const conflict=conflictFor(s.engine,target.id,"military");conflict.war=true;conflict.targetFactionSeat=NARN;
 conflict.commitments.push({instanceId:ownFleet.id,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"military",asAbility:"military"});
 s.host.leaderOf=ownFleet.id;s.host.rotated=true;s.host.printedDelta.leadership=5;
 let sampledLeader=peer?.primaryType==="character" && (id==="owner:753"||id==="owner:1443")?injectCard(s.engine,HUMAN,peer,"support"):undefined;
 if(sampledLeader){sampledLeader.leaderOf=id==="owner:753"?payer.id:ownFleet.id;if(id==="owner:1443"){s.host.leaderOf=null;sampledLeader.zone="innerCircle";s.seat.ambassadorInstanceId=sampledLeader.id;s.host=sampledLeader;}}
 return {...s,target,payer,ownFleet,conflict,sampledLeader,countedFleet};
}
export type DamageSetup=ReturnType<typeof damageSetup>;
export function damageSubmit(s:DamageSetup,option:string){const p=s.engine.state.pending!;const result=s.engine.apply(p.chooserSeat,{matchId:s.engine.state.matchId,commandId:`damage-${s.engine.state.nextSerial}-${p.decisionId}`,expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:[option]}});for(const key of ["subject","host","target","payer","ownFleet","sampledLeader","countedFleet"] as const){const card=s[key];if(card)(s as any)[key]=s.engine.state.instances[card.id];}s.seat=s.engine.state.factions.find(f=>f.seatId===HUMAN)!;s.other=s.engine.state.factions.find(f=>f.seatId===NARN)!;return result;}
export function damageStart(s:DamageSetup){s.engine.state.pending={decisionId:`damage-action-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"action",optional:false,visibility:"public",prompt:"Action",publicPrompt:"Action",options:[{id:`play:${s.subject.id}`,label:"Play"}],min:1,max:1,resume:{flow:"action"}};return damageSubmit(s,`play:${s.subject.id}`);}
export function damagePlay(s:DamageSetup,amount=1){must(damageStart(s));for(let i=0;i<10;i++){const p=s.engine.state.pending;if(!p||p.resume.flow==="action")break;if(p.resume.flow==="target")must(damageSubmit(s,s.target.id));else if(p.resume.flow==="event-rotation-cost")must(damageSubmit(s,s.payer.id));else if(p.resume.flow==="event-chosen-influence")must(damageSubmit(s,String(amount)));else if(p.resume.flow==="discard-command-order")must(damageSubmit(s,p.options[0].id));else if(p.kind==="response")must(damageSubmit(s,"decline"));else break;}}
export function probeDamageEvent(definition:CardDefinition,peer?:CardDefinition){
 const s=damageSetup(definition.id,peer),kind=damageEventRefs[definition.id];
 // Type samples use the actual printing. Chosen Ones requires a non-ambassador teep
 // with printed Psi < 8 and race different from our Human faction.
 const chosenLegal=!peer || (peer.primaryType==="character" && (peer.printedAbilities.psi??0)>0 && (peer.printedAbilities.psi??0)<8 && peer.printedRace!=="Human");
 if(kind==="event.chosen-ones"&&!peer){const d=s.catalog.get(s.target.definitionId)!;s.catalog.set(d.id,{...d,printedRace:"Narn"});}
 if(kind==="event.chosen-ones"&&!chosenLegal){expect(s.engine["ordinaryEventTargets"](HUMAN,s.subject).map(c=>c.id)).not.toContain(s.target.id);return s;}
 // A protected printing remains a genuine illegal neighbor, never a rejected legal path.
 const protectedTarget=s.engine["eventHostProtected"](HUMAN,s.target.id,s.engine["behavior"](s.subject)!.event!.target);
 if(protectedTarget){expect(s.engine["ordinaryEventTargets"](HUMAN,s.subject).map(c=>c.id)).not.toContain(s.target.id);return s;}
 const fireballPayment=1+(s.countedFleet && s.engine["effectiveBoldTraits"](s.countedFleet).some(t=>/\bTechno-mage\b/i.test(t))?1:0);
 const before=s.target.normalDamage,highest=Math.max(...(["diplomacy","intrigue","psi","leadership","military"] as const).map(a=>currentAbility(s.engine.state,s.target,s.catalog.get(s.target.definitionId)!,a,s.catalog))),leadership=currentAbility(s.engine.state,s.host,s.catalog.get(s.host.definitionId)!,"leadership",s.catalog),damage=kind==="event.fireball"?fireballPayment:kind==="event.kill-them-all"?2*currentAbility(s.engine.state,s.payer,s.catalog.get(s.payer.definitionId)!,"military",s.catalog):kind==="event.tactical-nuke"?leadership+3:s.engine["isSpeciesMember"](s.target,"Pak'ma'ra")?2:1;
 damagePlay(s,fireballPayment);
 if(s.countedFleet){expect(s.engine["technoMageCount"](HUMAN)).toBe(1+(s.engine["effectiveBoldTraits"](s.countedFleet).some(t=>/Techno-mage/i.test(t))?1:0));}
 expect(s.subject.zone).toBe(kind==="event.junk-food"&&s.engine["race"](s.target)==="Human"?"support":"discard");expect(s.seat.appliedInfluence).toBe(kind==="event.junk-food"||kind==="event.fireball"?fireballPayment:kind==="event.kill-them-all"?0:5);
 if(kind==="event.chosen-ones"){expect(s.target.zone).toBe(s.engine["race"](s.target)==="Neutral"?"removed":"discard");expect(s.payer.neutralized).toBe(true);}
 else if(kind==="event.junk-food"&&s.engine["race"](s.target)==="Human"){expect(Math.max(...(["diplomacy","intrigue","psi","leadership","military"] as const).map(a=>currentAbility(s.engine.state,s.target,s.catalog.get(s.target.definitionId)!,a,s.catalog)))).toBe(highest+3);expect(s.target.normalDamage).toBe(before);}
 else {if(damage>=highest && damage>0){expect(s.target.neutralized).toBe(true);expect(s.target.severeDamage).toBe(damage-highest);}else {expect(s.target.neutralized).toBe(false);expect(s.target.normalDamage).toBe(before+damage);}}
 if(kind==="event.kill-them-all"){expect(s.payer.zone).toBe("discard");if(s.sampledLeader)expect(s.sampledLeader.zone).toBe("discard");}
 return s;
}
export function probeDamageProperty(definition:CardDefinition){const s=damageSetup(definition.id);if(definition.id==="owner:1477"){const d=s.catalog.get(s.target.definitionId)!;s.catalog.set(d.id,{...d,printedRace:"Narn"});}const saved=JSON.parse(JSON.stringify(s.engine.snapshot()));const run=()=>{damagePlay(s);for(const seat of s.engine.state.factions){expect(seat.influenceRating).toBeGreaterThanOrEqual(3);expect(seat.appliedInfluence).toBeGreaterThanOrEqual(0);}for(const [id,card]of Object.entries(s.engine.state.instances)){expect(card.id).toBe(id);expect(s.engine.state.factions.some(f=>f.seatId===card.ownerSeat)).toBe(true);expect(card.normalDamage).toBeGreaterThanOrEqual(0);expect(card.severeDamage).toBeGreaterThanOrEqual(0);}return JSON.parse(JSON.stringify({state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)}));};const expected=run();s.engine.restore(saved);expect(run()).toEqual(expected);}
export {HUMAN,NARN,must,injectCard,currentAbility};
