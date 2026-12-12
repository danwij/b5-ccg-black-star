import {gainInfluence} from "../../engine-kernel/src/stats";
import {command} from "./helpers";
import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {AbilityName,CardDefinition} from "@b5/rules-api";
import {drakhSearchSetup,searchPeer,HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard} from "./drakh-search-five-fixtures";
export {HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard};
export const drakhCompletionRefs:Record<string,string>={"owner:406":"group.drakh-entire","owner:864":"character.manishtushu","owner:1445":"conflict.taking-credit","owner:1508":"agenda.the-secret-masters","owner:1702":"conflict.work-of-the-wicked"};
export function setup(id="owner:406",zone:"hand"|"support"="support"){
 const s=drakhSearchSetup();for(const [key,ref]of Object.entries(drakhCompletionRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref},coverageByRuleset:{"published-original-v1":"enabled"}});
 const subject=injectCard(s.engine,HUMAN,s.catalog.get(id)!,zone);subject.marks={};subject.faceDown=zone==="hand";if(id==="owner:1508"&&zone!=="hand")subject.zone="agenda";const ambassador=s.engine.state.instances[s.seat.ambassadorInstanceId!];ambassador.rotated=false;s.engine.state.preferences[HUMAN]={autoDeclineOptional:false};return {...s,subject,ambassador};
}
export function peer(s:ReturnType<typeof setup>,actor=HUMAN,race="Drakh",abilities:Partial<Record<AbilityName,number>>={diplomacy:6,intrigue:6,psi:6,leadership:12},cost=4){const c=searchPeer(s,"character",race,actor),d={...s.catalog.get(c.definitionId)!,printedAbilities:abilities,printedCost:cost};s.catalog.set(d.id,d);return c;}
export function ability(s:ReturnType<typeof setup>,c:ReturnType<typeof peer>,a:AbilityName){return currentAbility(s.engine.state,c,s.catalog.get(c.definitionId)!,a,s.catalog);}
export function win(s:ReturnType<typeof setup>,c:ReturnType<typeof conflictFor>,margin=5){c.strengthAdjustments=[{id:"test-win",sourceInstanceId:s.ambassador.id,role:"support",sideSeat:HUMAN,amount:margin+s.engine["conflictStrength"](c).opposition-s.engine["conflictStrength"](c).support}];s.engine["scoreConflict"](c);}
export function snapshot(s:ReturnType<typeof setup>){const state=JSON.parse(JSON.stringify(s.engine.snapshot())),e=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},state);for(const actor of s.engine.state.factions.map(f=>f.seatId))expect(e.project(actor)).toEqual(s.engine.project(actor));return e;}
export function declaration(s:ReturnType<typeof setup>){s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.seat.conflictDeclared=false;s.engine["promptConflict"]();must(play(s.engine,HUMAN,`declare:${s.subject.id}`));}
export function getConflict(s:ReturnType<typeof setup>){return s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subject.id)!;}

export function choose(s:ReturnType<typeof setup>,actor:string,ids:string[]){return command(s.engine,actor,"submitChoice",{decisionId:s.engine.state.pending!.decisionId,optionIds:ids});}
export function firstCredit(s:ReturnType<typeof setup>,targetId:string){s.engine.state.actionChances={};s.engine.state.actionOrdinal[HUMAN]=0;must(chooseAction(s.engine,HUMAN,`drakh-first-conflict:${s.subject.id}:${s.subject.entryGeneration}`));if(s.engine.state.pending?.resume.flow==="drakh-declaration")must(play(s.engine,HUMAN,targetId));return getConflict(s);}

export function atomicSnapshot(s:ReturnType<typeof setup>){const {receipts,...game}=s.engine.snapshot();return game;}

export function probeDrakhCompletion(d:CardDefinition,counterpart?:CardDefinition){
 const s=setup(d.id,d.primaryType==="conflict"?"hand":"support");
 if(d.id==="owner:406"){
  const target=counterpart?injectCard(s.engine,HUMAN,counterpart,"support"):peer(s);target.marks={};const legal=counterpart?.printedRace==="Drakh"||!counterpart;
  expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,s.engine["behavior"](s.subject)!.group!.activated!,target)).toBe(legal);
  if(legal){const before=ability(s,target,"leadership");must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,target.id));expect(ability(s,target,"leadership")).toBe(before+2);}else expect(s.subject.rotated).toBe(false);
 }else if(d.id==="owner:864"){
  const victim=counterpart?injectCard(s.engine,HUMAN,counterpart,"support"):peer(s,HUMAN,"Drakh",{intrigue:8,leadership:20}),attacker=peer(s,NARN,"Narn",{intrigue:3,leadership:20});victim.marks={};const c=conflictFor(s.engine,victim.id,"intrigue");
  if(s.engine["attackTargets"](attacker,c).some(t=>t.id===victim.id)){must(chooseAction(s.engine,NARN,`attack:${attacker.id}:${victim.id}:${c.id}`));if(s.engine.state.pending?.resume.flow==="attack-interruption"){snapshot(s);must(play(s.engine,HUMAN,s.subject.id));expect(s.subject.rotated).toBe(true);}}else{expect(chooseAction(s.engine,NARN,`attack:${attacker.id}:${victim.id}:${c.id}`).ok).toBe(false);expect(s.subject.rotated).toBe(false);}
 }else if(d.id==="owner:1445"){
  const target=conflictFor(s.engine,s.host.id);target.initiatorSeat=NARN;target.origin="agenda";if(counterpart){const card=injectCard(s.engine,NARN,counterpart,"support");target.cardInstanceId=card.id;target.behaviorId=counterpart.behaviorRefsByRuleset["published-original-v1"];}
  if(counterpart?.name==="The Great Machine"){expect(s.engine["takingCreditTargets"]()).toHaveLength(0);}else{const c=firstCredit(s,target.id);win(s,c);const before=s.seat.influenceRating;gainInfluence(s.engine.state,s.other,1,{conflictId:target.id});expect(s.seat.influenceRating).toBe(before+1);}
 }else if(d.id==="owner:1508"){
  const target=counterpart?injectCard(s.engine,NARN,counterpart,"support"):peer(s,NARN,"Narn");target.marks={};
  if(s.engine["pawnConflictTargets"](HUMAN).some(c=>c.id===target.id)){must(chooseAction(s.engine,HUMAN,`drakh-pawn-conflict:${s.subject.id}:${s.subject.entryGeneration}`));if(s.engine.state.pending?.resume.flow==="drakh-pawn-target")must(play(s.engine,HUMAN,target.id));const c=s.engine.state.conflicts.find(c=>c.behaviorId==="conflict.secret-masters-pawn")!;win(s,c);expect(target.effectCounters?.pawn).toBe(1);expect(s.engine["pawnLive"](HUMAN,target)).toBe(true);}else expect(s.engine["drakhBatchActions"](HUMAN).some(o=>o.id.includes(target.id))).toBe(false);
 }else{
  declaration(s);must(choose(s,HUMAN,["diplomacy","intrigue","psi","leadership","military"]));const c=getConflict(s);s.engine["revealConflicts"]();const member=counterpart?injectCard(s.engine,HUMAN,counterpart,"support"):peer(s);member.marks={};
  if(s.engine["canParticipate"](member,c,"support")){const before=member.chaos;must(chooseAction(s.engine,HUMAN,`support:${member.id}:${c.id}`));for(let n=0;n<12&&s.engine.state.pending&&s.engine.state.pending.resume.flow!=="action";n++){const p=s.engine.state.pending;must(choose(s,p.chooserSeat,p.kind==="chaos"?["decline"]:p.options.slice(0,p.min).map(o=>o.id)));}expect(member.chaos-before).toBe(counterpart?.printedRace==="Drakh"||!counterpart?1:0);}else expect(chooseAction(s.engine,HUMAN,`support:${member.id}:${c.id}`).ok).toBe(false);
  win(s,c);expect(s.subject.zone).toBe("hand");
 }
 snapshot(s);return s;
}
