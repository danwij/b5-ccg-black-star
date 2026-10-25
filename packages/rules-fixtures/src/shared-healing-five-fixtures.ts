import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,injectCard,must,play,chooseAction,conflictFor} from "./power-basis-card-fixtures";
export const healingRefs:Record<string,string>={"owner:400":"character.dr-sarah-chambers","owner:401":"character.dr-sarah-chambers","owner:887":"enhancement.med-lab","owner:1401":"character.stephen-franklin","owner:1551":"aftermath.touched-by-vorlons"};
export const healingIds=Object.keys(healingRefs);
export function healingSetup(id="owner:400",peer?:CardDefinition){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(healingRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=50;s.other.influenceRating=30;if(id==="owner:1551"){s.engine.state.preferences[HUMAN]={autoDeclineOptional:false};s.engine.state.preferences[NARN]={autoDeclineOptional:false};}s.subject.marks={};s.host.printedDelta.intrigue=20;
 let target=peer?.primaryType==="character"?injectCard(s.engine,NARN,peer,"innerCircle"):s.engine.state.instances[s.other.ambassadorInstanceId!];target.printedDelta.intrigue=20;target.marks={};
 return {...s,useTarget(next:typeof target){target=next;},get subject(){return s.engine.state.instances[s.subject.id];},get host(){return s.engine.state.instances[s.host.id];},get target(){return s.engine.state.instances[target.id];},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;}};
}
export function enterHealer(s:ReturnType<typeof healingSetup>){must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));expect(s.subject.zone).toBe("support");}
export function activateHealer(s:ReturnType<typeof healingSetup>,choice:string,target?:string,actor=HUMAN){must(chooseAction(s.engine,actor,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-choice")must(play(s.engine,actor,choice));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,actor,target!));}
export function playTouched(s:ReturnType<typeof healingSetup>){
 s.target.printedDelta.psi=13;const c=conflictFor(s.engine,s.target.id,"psi");c.status="resolved";c.won=true;c.support=10;c.opposition=0;s.engine.state.resolvingConflictId=c.id;s.engine.state.phase="resolution";
 s.engine.state.pending={decisionId:"touched-play",chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:"Play Touched By Vorlons"}],min:1,max:1,resume:{flow:"aftermath"}};
 must(play(s.engine,HUMAN,`aftermath:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="aftermath-target")must(play(s.engine,HUMAN,s.target.id));expect(s.subject.attachedTo).toBe(s.target.id);return c;
}
export function beginHealingReady(s:ReturnType<typeof healingSetup>){s.engine.state.readyRounds++;s.engine.state.phase="ready";s.engine.state.substep="sustain";s.engine.state.pending=null;s.engine["finishReady"](new Set());}
export function snapshotHealing(s:ReturnType<typeof healingSetup>){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const actor of [HUMAN,NARN,"spectator"])expect(restored.project(actor)).toEqual(s.engine.project(actor));return restored;}
export function probeHealing(definition:CardDefinition,peer?:CardDefinition){
 const s=healingSetup(definition.id,peer);const attached=peer && ["enhancement","aftermath"].includes(peer.primaryType)?injectCard(s.engine,NARN,peer,"support"):undefined;if(attached)attached.attachedTo=s.target.id;
 if(definition.id==="owner:1551"){
  s.target.printedDelta.psi=13;const attempt=conflictFor(s.engine,s.target.id,"psi");attempt.status="resolved";attempt.won=true;if(!s.engine["aftermathLegal"](HUMAN,s.subject,attempt)){expect(s.engine["aftermathTargets"](HUMAN,attempt,"any-participant",undefined,s.engine["behavior"](s.subject)!.aftermath!)).not.toContain(s.target.id);if(attached?.definitionId===s.subject.definitionId)s.engine["removeInstance"](attached,"discard");s.useTarget(s.host);}
  const before=s.engine["markTotal"](s.target,"vorlon"),gain=s.engine["markGainAllowed"](s.target,"vorlon")&&s.engine["markCompatible"](s.engine.state.factions.find(f=>f.seatId===s.target.controllerSeat)!,"vorlon")?1:0;playTouched(s);expect(s.engine["markTotal"](s.target,"vorlon")).toBe(before+gain);s.target.normalDamage=6;beginHealingReady(s);must(play(s.engine,HUMAN,"normal:5"));expect(s.engine.state.instances[s.target.id].normalDamage).toBe(1);
 }else{
  if(attached?.definitionId===s.subject.definitionId){expect(s.engine["canSponsor"](s.seat,s.subject)).toBe(false);s.engine["removeInstance"](attached,"discard");}
  enterHealer(s);s.target.normalDamage=4;
  if(definition.id==="owner:887"){
   if(s.engine["markTotal"](s.target,"shadow") || s.engine["markTotal"](s.target,"vorlon")){const choice=s.engine["activationChoices"](s.subject).find(c=>c.choiceId==="normal")!;expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,choice,s.target)).toBe(false);s.useTarget(s.host);s.target.normalDamage=4;}
   s.target.rotated=false;const before=s.other.appliedInfluence;activateHealer(s,"normal",s.target.id,NARN);expect(s.other.appliedInfluence-before).toBe(6);
  }else if(definition.id==="owner:1401")activateHealer(s,"heal",s.target.id);
  else activateHealer(s,"normal",s.target.id);
  expect(s.engine.state.instances[s.target.id].normalDamage).toBe(0);
  if(["owner:400","owner:401"].includes(definition.id) && peer?.primaryType==="fleet"){
   const protection=healingSetup(definition.id);enterHealer(protection);const fleet=injectCard(protection.engine,HUMAN,peer,"support"),enemy=injectCard(protection.engine,NARN,protection.catalog.get("fixture.narn.cruiser")!,"support"),c=conflictFor(protection.engine,fleet.id,"military");protection.engine.state.attackContext={attackerId:enemy.id,targetId:fleet.id,conflictId:c.id};const before=protection.engine["resist"](fleet,7,"military",false,enemy,true);activateHealer(protection,"protect",c.id);expect(protection.engine["resist"](fleet,7,"military",false,enemy,true)).toBe(Math.max(0,before-1));
  }
  if(["owner:400","owner:401"].includes(definition.id) && peer?.primaryType==="conflict"){
   const protection=healingSetup(definition.id);enterHealer(protection);const c=conflictFor(protection.engine,protection.host.id,"intrigue"),card=injectCard(protection.engine,HUMAN,peer,"support");c.cardInstanceId=card.id;c.behaviorId=peer.behaviorRefsByRuleset["published-original-v1"]??c.behaviorId;activateHealer(protection,"protect",c.id);expect(c.attackedReductions?.[0]?.seatId).toBe(HUMAN);
  }
 }
 snapshotHealing(s);return s;
}
export {HUMAN,NARN,injectCard,must,play,chooseAction,conflictFor,currentAbility};
