import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard} from "./power-basis-card-fixtures";
import {command} from "./helpers";
export const revivalRefs:Record<string,string>={"owner:180":"event.burnt-from-both-ends","owner:1214":"event.recover-and-regroup","owner:1279":"event.scapegoats","owner:1336":"event.shadow-strike","owner:1640":"event.vorlon-rescue"};
export const revivalIds=Object.keys(revivalRefs);
export function revivalSetup(id="owner:180"){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(revivalRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=15;s.other.influenceRating=14;s.host.marks.destiny=1;
 const receiver=injectCard(s.engine,id==="owner:1214"||id==="owner:1336"||id==="owner:1640"?NARN:HUMAN,s.catalog.get(id==="owner:1336"?"fixture.narn.cruiser":id==="owner:1214"||id==="owner:1640"?"fixture.narn.diplomat":"fixture.human.diplomat")!,id==="owner:1279"||id==="owner:1640"?"innerCircle":"support");
 const conflict=conflictFor(s.engine,receiver.id);conflict.commitments=[{instanceId:receiver.id,entryGeneration:receiver.entryGeneration,seatId:receiver.controllerSeat,sideSeat:receiver.controllerSeat,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"}];
 if(["owner:1214","owner:1279","owner:1640"].includes(id)){s.engine["applyOps"](HUMAN,s.host,[{op:"neutralizeTarget"}],[receiver.id]);receiver.normalDamage=1;receiver.severeDamage=1;}
 if(id==="owner:180")s.seat.appliedInfluence=7;
 if(id==="owner:1336"){s.host.marks.shadow=2;s.engine.state.shadowInfluence=8;}
 if(id==="owner:1640")receiver.marks.vorlon=2;
 return {...s,definition:s.catalog.get(id)!,receiver,conflict};
}
export type RevivalSetup=ReturnType<typeof revivalSetup>;
export function beginRevival(s:RevivalSetup){must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));if(s.engine.state.pending?.options.some(o=>o.id===s.receiver.id) && s.engine.state.pending.resume.flow!=="event-state-targets")must(play(s.engine,HUMAN,s.receiver.id));}
export function finishRevival(s:RevivalSetup,ids=[s.receiver.id],amount="1"){
 if(s.engine.state.pending?.resume.flow==="event-state-targets")must(command(s.engine,HUMAN,"submitChoice",{decisionId:s.engine.state.pending.decisionId,optionIds:ids}));
 if(s.engine.state.pending?.resume.flow==="neutralization-restore")must(play(s.engine,HUMAN,amount));
}
export function snapshotRevival(s:RevivalSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function reverseRevival(s:RevivalSetup){const def=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!,card=injectCard(s.engine,NARN,def,"hand"),record=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subject.id)!;must(chooseAction(s.engine,NARN,`play:${card.id}`));if(s.engine.state.pending?.options.some(o=>o.id===record.id))must(play(s.engine,NARN,record.id));expect(record.reversed).toBe(true);return record;}
export function probeRevival(definition:CardDefinition,peer?:CardDefinition){const s=revivalSetup(definition.id);
 if(peer){const card=injectCard(s.engine,HUMAN,peer,"support");if(peer.primaryType==="character"){s.engine["moveZone"](card,"innerCircle");card.neutralized=true;card.marks.vorlon=2;s.conflict.commitments.push({instanceId:card.id,entryGeneration:card.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});}const kind=definition.id==="owner:1336"?"shadow-strike":definition.id==="owner:180"?"burnt":definition.id==="owner:1214"?"regroup":definition.id==="owner:1279"?"scapegoats":"vorlon-rescue";expect(s.engine["stateTreatmentTargetLegal"](HUMAN,kind,card)).toBe(peer.primaryType===(kind==="shadow-strike"?"fleet":"character"));}
 beginRevival(s);if(s.engine.state.pending?.resume.flow==="event-mark-cost")must(play(s.engine,HUMAN,s.host.id));finishRevival(s);expect(s.subject.zone).toBe("discard");
 if(definition.id==="owner:180"){expect(s.receiver.neutralized).toBe(true);expect(s.seat.appliedInfluence).toBe(6);}
 else if(definition.id==="owner:1336"){expect(s.receiver.neutralized).toBe(true);expect(s.seat.appliedInfluence).toBe(4);}
 else{expect(s.receiver.neutralized).toBe(false);expect(s.receiver.rotated).toBe(true);expect(s.receiver.normalDamage).toBe(0);expect(s.receiver.severeDamage).toBe(definition.id==="owner:1279"?1:0);if(definition.id==="owner:1279")expect(s.receiver.zone).toBe("support");if(definition.id==="owner:1214"){expect(s.host.marks.destiny).toBe(0);expect(s.conflict.commitments.some(c=>c.instanceId===s.receiver.id)).toBe(false);}}
 snapshotRevival(s);return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,command};
