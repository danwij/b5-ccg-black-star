import {expect} from "vitest";
import {bodyAttachmentCounterpart,expectBodyAttachment} from "./body-attachment-counterpart";
import { getBehavior } from "@b5/card-behaviors";
import { Engine } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import { powerSetup, injectCard } from "./power-basis-card-fixtures";
import { HUMAN, NARN, must, play, command } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
export const emperorIds=["owner:447","owner:448","owner:449"];
export function emperorSetup(id="owner:447"){
 const s=powerSetup(id,"hand");
 for(const key of emperorIds)s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":key==="owner:447"?"character.emperor-mollari":"character.emperor-mollari-ii"}});
 s.seat.race="Centauri";s.seat.influenceRating=50;s.other.influenceRating=20;
 s.host.zone="support";
 const prior=injectCard(s.engine,HUMAN,s.catalog.get("owner:1133")!,"innerCircle");prior.marks={};s.seat.ambassadorInstanceId=prior.id;
 return {...s,get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;},get subject(){return s.engine.state.instances[s.subject.id];},get prior(){return s.engine.state.instances[prior.id];}};
}
export function emperorReplace(s:ReturnType<typeof emperorSetup>,selection?:string[]){
 must(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`));
 if(s.engine.state.pending?.resume.flow==="replacement-transfer")must(command(s.engine,HUMAN,"submitChoice",{decisionId:s.engine.state.pending.decisionId,optionIds:selection??s.engine.state.pending.options.map(option=>option.id)}));
}
export function emperorSnapshot(s:ReturnType<typeof emperorSetup>){
 const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},JSON.parse(JSON.stringify(s.engine.snapshot())));
 for(const viewer of [HUMAN,NARN,"spectator"])expect(restored.project(viewer)).toEqual(s.engine.project(viewer));return restored;
}
export function probeEmperor(definition:CardDefinition,peer?:CardDefinition){
 const s=emperorSetup(definition.id);s.prior.marks.destiny=2;
 const attachment=peer && ["enhancement","aftermath","contingency"].includes(peer.primaryType)?bodyAttachmentCounterpart(s.engine,HUMAN,peer,s.prior):undefined;

 emperorReplace(s);expect(s.prior.zone).toBe("removed");expect(s.subject.zone).toBe("innerCircle");expect(s.seat.ambassadorInstanceId).toBe(s.subject.id);expect(s.seat.appliedInfluence).toBe(0);
 expect(s.engine["markTotal"](s.subject,"destiny")).toBeGreaterThanOrEqual(2);
 if(attachment)expectBodyAttachment(s.engine.state.instances[attachment.id],s.subject);
 if(definition.id==="owner:447"){
   const before=s.seat.powerBonus;must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));expect(s.seat.powerBonus).toBe(before+1);expect(s.engine["standardVictoryBlocked"](s.seat)).toBe(true);
 }else{
   const minister=injectCard(s.engine,HUMAN,peer?.primaryType==="character"?peer:s.catalog.get("owner:920")!,"hand");
   const offered=s.engine.project(HUMAN).legalActions.filter(action=>action.id.startsWith("anytime-free:sponsor:")&&action.id.includes(`:${minister.id}:`));
   if(offered.length){must(command(s.engine,HUMAN,"freeCharacterEntry",{actionId:offered[0].id}));while(s.engine.state.pending?.resume.flow==="response")must(play(s.engine,s.engine.state.pending.chooserSeat,"decline"));expect(minister.zone).toBe("support");expect(s.subject.rotated).toBe(false);}
   else expect(offered).toHaveLength(0);
 }
 if(peer?.primaryType==="agenda"){
   const agenda=injectCard(s.engine,HUMAN,peer,"agenda");agenda.faceDown=false;
   expect(s.engine["standardVictoryBlocked"](s.seat)).toBe(definition.id==="owner:447" || Boolean(getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.agenda?.major));
 }
 emperorSnapshot(s);
}
export {HUMAN,NARN,must,play,command,chooseAction,injectCard};
