import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard} from "./power-basis-card-fixtures";
import {applyInfluence} from "../../engine-kernel/src/stats";
export const policyEnhancementRefs:Record<string,string>={"owner:307":"enhancement.damaged-from-within","owner:690":"enhancement.independent-support","owner:1218":"enhancement.reeling-from-the-blows","owner:1627":"enhancement.vital-interests","owner:1634":"enhancement.vorlon-enhancement"};
export const policyEnhancementIds=Object.keys(policyEnhancementRefs);
export function policyEnhancementSetup(id="owner:1634",hand=false){
 const s=powerSetup(id,hand?"hand":"support");for(const [key,ref]of Object.entries(policyEnhancementRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;s.seat.influenceRating=15;s.other.influenceRating=14;s.subject.marks={};s.host.marks={};
 if(id==="owner:690"){const agenda=injectCard(s.engine,HUMAN,s.catalog.get("owner:91")!,"agenda");agenda.faceDown=true;if(!hand)s.subject.attachedTo=agenda.id;}
 if(id==="owner:1627" && !hand)s.subject.enhancedFactionSeat=HUMAN;
 if(id==="owner:1634"){s.host.printedDelta.psi=1;s.host.marks.vorlon=4;if(!hand)s.subject.attachedTo=s.host.id;}
 const conflict=conflictFor(s.engine,s.host.id);conflict.won=true;conflict.status="resolved";conflict.targetFactionSeat=NARN;conflict.war=true;conflict.warDefenderSeat=NARN;
 return {...s,get subject(){return s.engine.state.instances[s.subject.id];},get host(){return s.engine.state.instances[s.host.id];},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;},get conflict(){return s.engine.state.conflicts.find(c=>c.id===conflict.id)!;}};
}
export type PolicyEnhancementSetup=ReturnType<typeof policyEnhancementSetup>;
export function snapshotPolicy(s:PolicyEnhancementSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function probePolicyEnhancement(definition:CardDefinition,peer?:CardDefinition){
 const s=policyEnhancementSetup(definition.id);
 if(peer){
   const candidate=injectCard(s.engine,HUMAN,peer,peer.primaryType==="agenda"?"agenda":"support");candidate.marks={};
   if(definition.id==="owner:690")expect(s.engine["enhancementAttachmentLegal"](s.subject,candidate)).toBe(peer.primaryType==="agenda");
   if(definition.id==="owner:1634" && peer.primaryType!=="character")expect(s.engine["enhancementAttachmentLegal"](s.subject,candidate)).toBe(false);
   if(peer.primaryType==="enhancement")candidate.suppressed=true;
 }
 if(definition.id==="owner:1634")expect(currentAbility(s.engine.state,s.host,s.catalog.get(s.host.definitionId)!,"psi",s.catalog)).toBe(15);
 if(definition.id==="owner:690"){s.engine["reconcileSourceAllowances"]();expect(s.seat.temporaryInfluence).toBe(3);expect(applyInfluence(s.seat,2,{ordinary:0,temporary:2})).toBeNull();s.engine["reconcileSourceAllowances"]();expect(s.seat.temporaryInfluence).toBe(1);}
 if(definition.id==="owner:1218"){s.engine["loseRating"](s.other,1,3,s.conflict.id);expect(s.other.buildInfluenceBans?.[0].turn).toBe(s.engine.state.turn+1);}
 if(definition.id==="owner:1627"){s.engine["applyConflictCardRewards"](s.conflict);expect(s.other.influenceRating).toBe(13);}
 if(definition.id==="owner:307"){const card=injectCard(s.engine,HUMAN,s.catalog.get("owner:556")!,"hand");s.conflict.initiatorSeat=NARN;injectCard(s.engine,HUMAN,s.catalog.get("owner:890")!,"support");s.other.unrest=5;s.engine.state.instances[s.other.ambassadorInstanceId!].marks.conspiracy=1;expect(s.engine["aftermathLegal"](HUMAN,card,s.conflict)).toBe(true);s.other.unrest=4;expect(s.engine["aftermathLegal"](HUMAN,card,s.conflict)).toBe(false);}
 snapshotPolicy(s);return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,currentAbility,applyInfluence};
