import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard} from "./power-basis-card-fixtures";
export const qualificationRefs:Record<string,string>={"owner:385":"enhancement.dissent","owner:983":"character.neroon-aftermath","owner:1179":"enhancement.quality-leadership","owner:1238":"enhancement.reservations","owner:1261":"enhancement.rogue"};
export const qualificationIds=Object.keys(qualificationRefs);
export function qualificationSetup(id="owner:1179",hand=false){
 const s=powerSetup(id,hand?"hand":"support");for(const [key,ref]of Object.entries(qualificationRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=15;s.other.influenceRating=14;s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;
 const agenda=injectCard(s.engine,HUMAN,s.catalog.get("owner:452")!,"agenda");agenda.faceDown=false;
 const receiver=id==="owner:983"?s.subject:injectCard(s.engine,HUMAN,s.catalog.get("owner:313")!,"support");receiver.marks={};
 if(!hand){if(id==="owner:1179")s.subject.enhancedFactionSeat=HUMAN;if(id==="owner:385")s.subject.attachedTo=agenda.id;if(id==="owner:1261")s.subject.attachedTo=receiver.id;}
 if(id==="owner:983")s.seat.race="Minbari";
 const aftermathDef=[...s.catalog.values()].find(d=>d.primaryType==="aftermath" && d.behaviorRefsByRuleset["published-original-v1"]==="aftermath.amb-int-dip-1")!;
 const aftermath=injectCard(s.engine,HUMAN,aftermathDef,"hand");
 const conflict=conflictFor(s.engine,s.host.id,"intrigue");conflict.status="resolved";conflict.won=true;conflict.commitments=[];
 injectCard(s.engine,HUMAN,[...s.catalog.values()].find(d=>d.primaryType==="conflict" && d.coverageByRuleset["published-original-v1"]==="enabled")!,"hand");
 return {...s,get definition(){return s.catalog.get(id)!;},get subject(){return s.engine.state.instances[s.subject.id];},get host(){return s.engine.state.instances[s.host.id];},get receiver(){return s.engine.state.instances[receiver.id];},get agenda(){return s.engine.state.instances[agenda.id];},get aftermath(){return s.engine.state.instances[aftermath.id];},get conflict(){return s.engine.state.conflicts.find(c=>c.id===conflict.id)!;},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;}};
}
export type QualificationSetup=ReturnType<typeof qualificationSetup>;
export function snapshotQualification(s:QualificationSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function beginRedirect(s:QualificationSetup){s.engine.state.phase="resolution";s.engine.state.resolvingConflictId=s.conflict.id;s.engine.state.substep="aftermath";s.engine.state.pending={decisionId:`redirect-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.aftermath.id}`,label:"Play aftermath"}],min:1,max:1,resume:{flow:"aftermath"}};must(play(s.engine,HUMAN,`aftermath:${s.aftermath.id}`));}
export function endReadyQualification(s:QualificationSetup){s.engine.state.phase="ready";s.engine.state.pending=null;s.engine["leaveReady"]();}
export function diplomacy(s:QualificationSetup,card=s.receiver){return currentAbility(s.engine.state,card,s.catalog.get(card.definitionId)!,"diplomacy",s.catalog);}
export function psi(s:QualificationSetup){return currentAbility(s.engine.state,s.receiver,s.catalog.get(s.receiver.definitionId)!,"psi",s.catalog);}
export function opposeCorps(s:QualificationSetup){s.other.psiCorps=true;s.conflict.initiatorSeat=NARN;s.conflict.status="initiated";s.conflict.type="psi";s.conflict.commitments=[{instanceId:s.receiver.id,entryGeneration:s.receiver.entryGeneration,seatId:HUMAN,sideSeat:NARN,role:"oppose",sourceAbility:"psi",asAbility:"psi"}];}
export function probeQualification(definition:CardDefinition,peer?:CardDefinition){const s=qualificationSetup(definition.id);if(peer){const target=injectCard(s.engine,HUMAN,peer,peer.primaryType==="agenda"?"agenda":"support");target.suppressed=true;
 if(peer.primaryType==="aftermath" && ["owner:983","owner:1179"].includes(definition.id)){const effect=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.aftermath;if(effect?.simpleAmbassadorTarget)expect(s.engine["aftermathTargets"](HUMAN,s.conflict,effect.target??"none",effect.requireBoldTrait,effect)).toContain(s.receiver.id);}
 if(definition.id==="owner:1261" && peer.primaryType!=="character")expect(s.engine["enhancementAttachmentLegal"](s.subject,target)).toBe(false);}
 if(["owner:1179","owner:983"].includes(definition.id)){const before=diplomacy(s),ambassador=diplomacy(s,s.host);beginRedirect(s);must(play(s.engine,HUMAN,s.receiver.id));expect(diplomacy(s)).toBe(before+1);expect(diplomacy(s,s.host)).toBe(ambassador);expect(s.aftermath.zone).toBe("support");expect(s.aftermath.attachedTo).toBe(s.receiver.id);}
 if(definition.id==="owner:385"){endReadyQualification(s);expect(s.engine["hostTextBlanked"](s.agenda)).toBe(false);must(play(s.engine,HUMAN,"blank"));expect(s.engine["hostTextBlanked"](s.agenda)).toBe(true);}
 if(definition.id==="owner:1238"){s.host.marks.vorlon=1;endReadyQualification(s);expect(s.engine["hostTextBlanked"](s.agenda)).toBe(true);}
 if(definition.id==="owner:1261"){const before=psi(s);opposeCorps(s);expect(psi(s)).toBe(before+2);}
 snapshotQualification(s);return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,currentAbility,getBehavior};
