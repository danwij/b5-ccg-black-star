import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor} from "./power-basis-card-fixtures";
export const courtRefs:Record<string,string>={"owner:446":"character.emperor-cartagia","owner:719":"character.isdrell","owner:730":"character.jecinda","owner:774":"character.lady-timov","owner:780":"character.lavindra"};
export const courtIds=Object.keys(courtRefs);
export function courtSetup(id="owner:719"){
 const s=powerSetup(id,"hand");for(const[key,ref]of Object.entries(courtRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.race="Centauri";s.host.loyaltyRace="Centauri";for(const seat of s.engine.state.factions)s.engine.state.preferences[seat.seatId]={autoDeclineOptional:false};
 return {...s,get subject(){return s.engine.state.instances[s.subject.id]},get host(){return s.engine.state.instances[s.host.id]},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!}};
}
export type CourtSetup=ReturnType<typeof courtSetup>;
export function value(s:CourtSetup,ability:AbilityName="psi",id=s.subject.id){const card=s.engine.state.instances[id];return currentAbility(s.engine.state,card,s.catalog.get(card.definitionId)!,ability,s.catalog);}
export function enterCourt(s:CourtSetup,sponsorId=s.host.id){must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,sponsorId));return s;}
export function activateCourt(s:CourtSetup){must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));}
export function grantTrait(s:CourtSetup,cardId:string,trait:string){s.engine["applyOps"](HUMAN,s.subject,[{op:"grantTrait",trait}],[cardId]);}
export function emperor(s:CourtSetup,seat=HUMAN,zone:"support"|"innerCircle"="innerCircle"){const card=injectCard(s.engine,seat,s.catalog.get("owner:451")!,zone);card.suppressed=true;return card;}
export function foreignTarget(s:CourtSetup,targetId:string,initiator=NARN){const conflict=conflictFor(s.engine,s.subject.id,"intrigue");conflict.targetCardId=targetId;conflict.initiatorSeat=initiator;return conflict;}
export function snapshotCourt(s:CourtSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of[HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function probeCourt(definition:CardDefinition,peer?:CardDefinition){const s=courtSetup(definition.id);enterCourt(s);
 const target=injectCard(s.engine,definition.id==="owner:719"||definition.id==="owner:730"?NARN:HUMAN,peer??s.catalog.get("fixture.human.diplomat")!,definition.id==="owner:446"?"innerCircle":"support");target.suppressed=true;target.loyaltyRace="Centauri";
 if(definition.id==="owner:446"){const before=value(s,"diplomacy");target.neutralized=true;s.engine["pump"]();expect(value(s,"diplomacy")).toBe(before+(s.engine["race"](target)==="Centauri"?2:0));expect(s.seat.unrest).toBe(2);}
 if(definition.id==="owner:719"||definition.id==="owner:730"){const before=value(s);grantTrait(s,target.id,definition.id==="owner:719"?"Imperial Telepath":"Seeress");expect(value(s)).toBe(before+(definition.id==="owner:719"||s.engine["race"](target)==="Centauri"?1:0));const royal=emperor(s);foreignTarget(s,royal.id);expect(value(s)).toBe(before+(definition.id==="owner:719"||s.engine["race"](target)==="Centauri"?1:0)+4);}
 if(definition.id==="owner:774"){const before=value(s,"diplomacy");grantTrait(s,target.id,"Wife of Londo");expect(value(s,"diplomacy")).toBe(before+1);const royal=emperor(s);s.seat.ambassadorInstanceId=royal.id;expect(value(s,"diplomacy")).toBe(before+9);}
 if(definition.id==="owner:780"){grantTrait(s,target.id,"Imperial Telepath");activateCourt(s);expect(s.engine["resist"](target,5)).toBe(3);expect(s.subject.rotated).toBe(true);s.engine["expireEndOfTurn"]();expect(s.engine["resist"](target,5)).toBe(5);}
 snapshotCourt(s);return s;
}
export{HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor};
