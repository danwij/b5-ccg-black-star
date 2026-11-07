import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,injectCard,must,play,command,chooseAction,conflictFor} from "./power-basis-card-fixtures";
export const defenseRefs:Record<string,string>={"owner:195":"character.captain-lochley","owner:196":"character.captain-lochley","owner:232":"character.chief-allan","owner:281":"character.coplann","owner:392":"character.dodger"};
export const defenseIds=Object.keys(defenseRefs);
export function defenseSetup(id="owner:195"){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(defenseRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.subject.marks={};s.seat.influenceRating=50;s.other.influenceRating=30;s.engine.state.preferences[HUMAN]={autoDeclineOptional:false};s.engine.state.preferences[NARN]={autoDeclineOptional:false};
 let priorDef=s.catalog.get(id==="owner:232"?"owner:1720":id==="owner:281"?"owner:628":"owner:439")!;
 if(id==="owner:392"){priorDef={...s.catalog.get("fixture.human.diplomat")!,id:"fixture.private-durman",identityKey:"fixture.private-durman",personalityKey:"fixture.private-durman",name:"Private Durman"};s.catalog.set(priorDef.id,priorDef);}
 if(id==="owner:281")s.seat.race="Minbari";
 const prior=injectCard(s.engine,HUMAN,priorDef,"support");prior.marks={};
 return {...s,get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;},get prior(){return s.engine.state.instances[prior.id];},get host(){return s.engine.state.instances[s.host.id];},get subject(){return s.engine.state.instances[s.subject.id];}};
}
export function replaceDefense(s:ReturnType<typeof defenseSetup>){must(chooseAction(s.engine,HUMAN,`replace:${s.prior.id}:${s.subject.id}`));}
export function defenseConflict(s:ReturnType<typeof defenseSetup>){const c=conflictFor(s.engine,s.host.id);c.commitments=[];c.targetCardId=s.host.id;c.targetCardGeneration=s.host.entryGeneration;c.initiatorSeat=NARN;c.initiatingCardTraits=["Crusade"];return c;}
export function resolveDefense(s:ReturnType<typeof defenseSetup>,c:ReturnType<typeof defenseConflict>){s.engine.state.pending=null;s.engine.state.phase="resolution";s.engine.state.cursor=0;s.engine.state.resolutionQueue=[c.id];s.engine["resolveNextConflict"]();}
export function lostAftermath(s:ReturnType<typeof defenseSetup>,host=s.host,definition?:CardDefinition){const def=definition??[...s.catalog.values()].find(d=>d.primaryType==="aftermath" && d.subtypes.some(t=>t.toLowerCase().includes("lost")))!;const card=injectCard(s.engine,HUMAN,def,"support");card.attachedTo=host.id;return card;}
export function defenseRating(s:ReturnType<typeof defenseSetup>,ability:"diplomacy"|"intrigue"="intrigue"){return currentAbility(s.engine.state,s.subject,s.catalog.get(s.subject.definitionId)!,ability,s.catalog);}
export function probeDefense(definition:CardDefinition,peer?:CardDefinition){const s=defenseSetup(definition.id);s.prior.marks={destiny:2,conspiracy:2};
 if(peer?.primaryType==="character" && definition.id==="owner:232"){const ambassador=injectCard(s.engine,HUMAN,peer,"innerCircle");ambassador.marks={};s.seat.ambassadorInstanceId=ambassador.id;}
 const attachment=peer && ["enhancement","aftermath","contingency"].includes(peer.primaryType)?injectCard(s.engine,HUMAN,peer,"support"):undefined;if(attachment)attachment.attachedTo=s.prior.id;
 replaceDefense(s);expect(s.subject.lastEntryMethod).toBe("replace");expect(s.prior.zone).toBe("removed");
 if(attachment){expect(s.engine.state.instances[attachment.id].zone).toBe(definition.id==="owner:392"?"discard":"support");expect(s.engine.state.instances[attachment.id].attachedTo).toBe(definition.id==="owner:392"?null:s.subject.id);}
 if(["owner:195","owner:196"].includes(definition.id)){
  s.engine.state.babylon5Influence=6;expect(s.engine["effectiveBabylonInfluence"]()).toBe(7);const c=defenseConflict(s);if(peer?.primaryType==="character"){const target=injectCard(s.engine,HUMAN,peer,"support");target.marks={};c.targetCardId=target.id;c.targetCardGeneration=target.entryGeneration;}if(peer?.primaryType==="conflict"){const card=injectCard(s.engine,HUMAN,peer,"support");c.cardInstanceId=card.id;c.initiatingCardTraits=[...peer.boldTraits];const matches=peer.boldTraits.some(t=>t.toLowerCase().includes("crusade"));expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,s.engine["behavior"](s.subject)!.character!.activated!,undefined,c.id)).toBe(matches);c.initiatingCardTraits=["Crusade"];}
  must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,c.id));expect(c.strengthAdjustments?.at(-1)?.amount).toBe(7);expect(c.strengthAdjustments?.at(-1)?.role).toBe("support");resolveDefense(s,c);expect(s.engine.state.pending?.resume.flow).toBe("resolution-character-opposition");must(play(s.engine,HUMAN,"accept"));expect(c.strengthAdjustments?.at(-1)?.role).toBe("oppose");expect(c.opposition).toBe(7);expect(c.commitments).toHaveLength(0);
 }else if(definition.id==="owner:232"){
  expect(s.subject.zone).toBe("innerCircle");expect(s.engine["markTotal"](s.subject,"conspiracy")).toBe(0);s.engine.state.babylon5Influence=9;expect(defenseRating(s)).toBe(8);expect(defenseRating(s,"diplomacy")).toBe(5);expect(s.engine["dynamicAttackResistance"](s.subject,false)).toBe(1);
 }else if(definition.id==="owner:281"){
  expect(s.engine.state.bannedIdentityKeys).toContain(s.catalog.get(s.prior.definitionId)!.identityKey);s.subject.zone="innerCircle";expect(s.engine["dynamicAttackResistance"](s.subject,true)).toBe(1);expect(s.engine["dynamicAttackResistance"](s.subject,false)).toBe(0);if(peer?.primaryType==="character"){const character=injectCard(s.engine,HUMAN,peer,"innerCircle");const warrior=peer.boldTraits.some(t=>t.includes("Warrior Caste"));expect(s.engine["dynamicAttackResistance"](s.subject,true)).toBe(warrior?2:1);character.zone="support";expect(s.engine["dynamicAttackResistance"](s.subject,true)).toBe(1);}
 }else{
  const host=peer?.primaryType==="character"?injectCard(s.engine,HUMAN,peer,"support"):s.host;const target=lostAftermath(s,host,peer?.primaryType==="aftermath" && peer.subtypes.some(t=>t.toLowerCase().includes("lost"))?peer:undefined);must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,target.id));expect(s.subject.zone).toBe("discard");expect(s.engine.state.instances[target.id].zone).toBe("discard");
 }
 const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const actor of [HUMAN,NARN,"spectator"])expect(restored.project(actor)).toEqual(s.engine.project(actor));return s;
}
export {HUMAN,NARN,injectCard,must,play,command,chooseAction,conflictFor};
