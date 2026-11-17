import {expect} from "vitest";
import {nativeAcclaimCounterpart} from "./native-acclaim-counterpart";
import {bodyAttachmentCounterpart} from "./body-attachment-counterpart";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,injectCard,must,play,chooseAction,conflictFor} from "./power-basis-card-fixtures";
export const conversionRefs:Record<string,string>={"owner:192":"conflict.cannot-run-out-of-time","owner:665":"conflict.hunter-prey","owner:1136":"conflict.probes","owner:1368":"conflict.slow-poison","owner:1667":"conflict.watch-your-back"};
export const conversionIds=Object.keys(conversionRefs);
export function conversionSetup(id="owner:192"){
 const s=powerSetup(id,"hand");s.host.printedDelta.diplomacy=10;for(const [key,ref]of Object.entries(conversionRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 return {...s,get subject(){return s.engine.state.instances[s.subject.id];},get host(){return s.engine.state.instances[s.host.id];}};
}
export function winConversion(s:ReturnType<typeof conversionSetup>,target=s.host,margin=5){
 const type=s.engine["behavior"](s.subject)!.conflict!.conflictType;
 const c=conflictFor(s.engine,target.id,type as "intrigue");c.cardInstanceId=s.subject.id;c.behaviorId=conversionRefs[s.subject.definitionId];c.commitments=[];
 c.strengthAdjustments=[{id:"fixture-support",sourceInstanceId:s.host.id,amount:margin,role:"support",sideSeat:HUMAN}];
 c.targetCardId=s.subject.definitionId==="owner:1368"?target.id:null;c.targetCardGeneration=target.entryGeneration;
 s.subject.zone="support";s.engine.state.pending=null;s.engine["scoreConflict"](c);c.status="resolved";s.engine["cleanupConflict"](c);
 expect(c.won).toBe(true);expect(s.subject.zone).toBe("support");return c;
}
export function activateConversion(s:ReturnType<typeof conversionSetup>,target?:string){must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,target!));}
export function checkConversionSnapshot(s:ReturnType<typeof conversionSetup>){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const actor of [HUMAN,NARN,"spectator"])expect(restored.project(actor)).toEqual(s.engine.project(actor));return restored;}
export function probeConversion(definition:CardDefinition,peer?:CardDefinition){
 const s=conversionSetup(definition.id),target=peer?.primaryType==="character"?injectCard(s.engine,HUMAN,peer,"innerCircle"):s.host;
 target.printedDelta.diplomacy=20;
 const attachment=peer && ["enhancement","aftermath"].includes(peer.primaryType)?peer.id==="owner:27"?nativeAcclaimCounterpart(s.engine,injectCard(s.engine,HUMAN,peer,"hand"),target):bodyAttachmentCounterpart(s.engine,HUMAN,peer,target):undefined;
 if(peer?.primaryType==="agenda")injectCard(s.engine,HUMAN,peer,"agenda");
 winConversion(s,target,peer?.id==="owner:27"?10:5);expect(s.engine["def"](s.subject).primaryType).toBe(["owner:665","owner:1136"].includes(definition.id)?"enhancement":"aftermath");
 if(definition.id==="owner:192"){activateConversion(s);expect(s.engine["victoryCheckBlocked"](s.seat)).toBe(true);expect(s.engine["victoryCheckBlocked"](s.other)).toBe(true);}
 else if(definition.id==="owner:665"||definition.id==="owner:1136"){
  const c=conflictFor(s.engine,target.id,"intrigue");c.commitments=[];
  if(peer?.primaryType==="conflict"){const card=injectCard(s.engine,HUMAN,peer,"support");c.cardInstanceId=card.id;const type=s.engine["behavior"](card)?.conflict?.conflictType??peer.subtypes[0]?.toLowerCase();if(definition.id==="owner:665" && type!=="intrigue"){c.type=type??"diplomacy";expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,s.engine["behavior"](s.subject)!.enhancement!.activated!,undefined,c.id)).toBe(false);c.type="intrigue";}}
  activateConversion(s,c.id);must(play(s.engine,HUMAN,"oppose:"+(definition.id==="owner:665"?2:3)));
  expect(c.strengthAdjustments?.at(-1)?.amount).toBe(definition.id==="owner:665"?2:3);expect(c.strengthAdjustments?.at(-1)?.role).toBe("oppose");expect(c.commitments).toHaveLength(0);
 }else if(definition.id==="owner:1368"){
  const before=target.normalDamage;s.engine.state.conflicts=[];s.engine.state.resolutionQueue=[];s.engine.state.cursor=0;s.engine.state.pending=null;s.engine["resolveNextConflict"]();expect(target.normalDamage).toBe(before+1);
 }else{
  target.normalDamage=1;target.severeDamage=1;activateConversion(s,target.id);if(s.engine.state.pending?.resume.flow==="activated-restoration")must(play(s.engine,HUMAN,attachment?.zone==="support"?`both:${attachment.id}`:"heal"));expect(target.normalDamage+target.severeDamage).toBe(0);if(attachment)expect(s.engine.state.instances[attachment.id].zone).toBe(peer!.primaryType==="enhancement"&&peer!.subtypes.includes("Faction")?"hand":"discard");
 }
 checkConversionSnapshot(s);return s;
}
export {HUMAN,NARN,injectCard,must,play,chooseAction,conflictFor};
