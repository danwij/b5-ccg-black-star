import {expect} from "vitest";
import {OWNER_POOL} from "@b5/card-catalog";
import {currentAbility} from "@b5/engine-kernel";
import {factionStatSetup,statPeer,enterFactionStat} from "./faction-stat-fixtures";
import {injectCard} from "./card-matrix/inject";
import {HUMAN,NARN,must,play} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
export const permissionBehaviors:Record<string,string>={"owner:85":"character.archaeologist-d-taylor","owner:197":"character.captain-pierce","owner:567":"character.gneb","owner:568":"character.gobel","owner:1150":"enhancement.psi-bodyguard"};
export const permissionIds=Object.keys(permissionBehaviors);
export function permissionSetup(id="owner:85"){
 const s=factionStatSetup(id);s.seat.race="Human";
 s.definition={...s.definition,behaviorRefsByRuleset:{"published-original-v1":permissionBehaviors[id]},coverageByRuleset:{"published-original-v1":"enabled"}};s.engine["deps"].catalog.set(id,s.definition);
 const host=statPeer(s,"Human","character",7,HUMAN),fleet=statPeer(s,"Human","fleet",10,HUMAN),enemy=statPeer(s,"Narn","fleet",20,NARN);
 const hostDef=s.engine["def"](host);s.engine["deps"].catalog.set(hostDef.id,{...hostDef,printedAbilities:{diplomacy:3,intrigue:1,psi:7,leadership:4}});
 if(id==="owner:1150"){
  must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
  for(let n=0;n<4;n++){const p=s.engine.state.pending;if(p?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));else if(p?.resume.flow==="attach-enhancement")must(play(s.engine,HUMAN,host.id));else break;}
  expect(s.subject.attachedTo).toBe(host.id);
 }else enterFactionStat(s);
 return {...s,host,fleet,enemy};
}
export function rating(s:ReturnType<typeof permissionSetup>,card=s.subject,ability:import("@b5/rules-api").AbilityName="diplomacy"){return currentAbility(s.engine.state,s.engine.state.instances[card.id],s.engine["def"](card),ability,s.engine["deps"].catalog);}
export function protectLeader(s:ReturnType<typeof permissionSetup>,target=s.host){const result=chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`);if(result.ok && s.engine.state.pending?.resume.flow==="activate-target")return play(s.engine,HUMAN,target.id);return result;}
export function bodyguardConflict(s:ReturnType<typeof permissionSetup>){const victim=statPeer(s,"Human","character",3,HUMAN),conflict=conflictFor(s.engine,victim.id,"intrigue");conflict.initiatorSeat=NARN;conflict.targetCardId=victim.id;conflict.targetCardGeneration=victim.entryGeneration;return {victim,conflict};}
export function explorerConflict(s:ReturnType<typeof permissionSetup>){const conflict=conflictFor(s.engine,s.host.id,"diplomacy"),definition=OWNER_POOL.find(c=>c.primaryType==="conflict" && c.boldTraits.some(t=>/explorer/i.test(t)))!;const card=injectCard(s.engine,HUMAN,definition,"support");conflict.cardInstanceId=card.id;return conflict;}


export function probeLeadershipPermission(id:string,counterpart?:import("@b5/rules-api").CardDefinition){
 const s=permissionSetup(id);
 if(id==="owner:85"){
  const conflict=explorerConflict(s);must(chooseAction(s.engine,HUMAN,`support:${s.subject.id}:${conflict.id}`));expect(rating(s)).toBe(4);expect(rating(s,s.subject,"psi")).toBe(0);
 }
 if(id==="owner:197"){
  must(chooseAction(s.engine,HUMAN,`lead:${s.host.id}:${s.fleet.id}`));must(protectLeader(s));s.engine["damage"](s.fleet,50,false);expect(s.host.neutralized).toBe(false);expect(s.fleet.neutralized).toBe(true);
 }
 if(id==="owner:567"){
  const conflict=conflictFor(s.engine,s.enemy.id,"military");must(chooseAction(s.engine,HUMAN,`lead:${s.subject.id}:${s.fleet.id}`));must(chooseAction(s.engine,HUMAN,`support:${s.fleet.id}:${conflict.id}`));
  const leader=statPeer(s,"Narn","character",3,HUMAN),other=statPeer(s,"Human","fleet",10,HUMAN);must(chooseAction(s.engine,HUMAN,`support:${other.id}:${conflict.id}`));expect(s.engine["participationTextAllows"](leader,conflict,true)).toBe(false);
 }
 if(id==="owner:568"){
  const conflict=conflictFor(s.engine,s.enemy.id,"diplomacy");expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,s.engine["behavior"](s.subject)!.character!.activated!,undefined,conflict.id)).toBe(false);conflict.targetFactionSeat=HUMAN;must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));expect(s.engine["oppositionAbilities"](conflict)).toContain("leadership");
 }
 if(id==="owner:1150"){
  const {conflict}=bodyguardConflict(s);must(chooseAction(s.engine,HUMAN,`oppose:${s.host.id}:${conflict.id}`));must(play(s.engine,HUMAN,"intrigue:psi:half"));expect(s.engine["contribution"](conflict.commitments.find(entry=>entry.instanceId===s.host.id)!,conflict)).toBe(4);expect(s.engine["enhancementAttachmentLegal"](s.subject,s.fleet)).toBe(false);
 }
 if(counterpart){
  const peer=injectCard(s.engine,HUMAN,counterpart,"support");
  if(id==="owner:1150")expect(s.engine["enhancementAttachmentLegal"](s.subject,peer)).toBe(counterpart.primaryType==="character" && rating(s,peer,"psi")>0);
  if(id==="owner:197" && counterpart.primaryType==="fleet"){s.host.additionalLeaderOf=[peer.id];s.engine["neutralizeFleetLeaders"](peer);expect(s.host.neutralized).toBe(false);}
  if(id==="owner:568" && counterpart.primaryType==="character"){
   const before=rating(s);peer.zone="innerCircle";
   const member=counterpart.boldTraits.some(trait=>trait.toLowerCase().replace(/[\u2019']/g,"").includes("member of the khari"));expect(rating(s)).toBe(before+(member?1:0));
  }
  if(id==="owner:567" && counterpart.primaryType==="fleet"){
   const conflict=s.engine.state.conflicts[0],leader=statPeer(s,"Narn","character",3,HUMAN);must(chooseAction(s.engine,HUMAN,`lead:${leader.id}:${peer.id}`));expect(s.engine["participationTextAllows"](peer,conflict)).toBe(false);
  }
 }
 expect(s.seat.appliedInfluence).toBeGreaterThanOrEqual(0);expect(s.subject.definitionId).toBe(id);return s;
}
