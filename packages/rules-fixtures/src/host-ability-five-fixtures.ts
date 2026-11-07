import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor} from "./power-basis-card-fixtures";
export const hostAbilityRefs:Record<string,string>={"owner:978":"enhancement.nay-sayer","owner:1168":"enhancement.pulling-strings","owner:1175":"aftermath.pushing-limits","owner:1439":"character.sycophant","owner:1535":"character.thug"};
export const hostAbilityIds=Object.keys(hostAbilityRefs);
export function abilitySetup(id="owner:1168",peer?:CardDefinition){
 const s=powerSetup(id,"hand");for(const[key,ref]of Object.entries(hostAbilityRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 for(const seat of s.engine.state.factions)s.engine.state.preferences[seat.seatId]={autoDeclineOptional:false};
 const target=peer?.primaryType==="character"?injectCard(s.engine,HUMAN,peer,"support"):s.host;
 if(peer){target.suppressed=true;target.loyaltyRace="Human";}
 target.marks.destiny=1;target.printedDelta.diplomacy=6-(s.catalog.get(target.definitionId)!.printedAbilities.diplomacy??0);
 if(id==="owner:978" || id==="owner:1439" && peer){target.zone="innerCircle";s.seat.ambassadorInstanceId=target.id;}
 return{...s,get subject(){return s.engine.state.instances[s.subject.id]},get target(){return s.engine.state.instances[target.id]},get host(){return s.engine.state.instances[s.host.id]},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!}};
}
export type AbilitySetup=ReturnType<typeof abilitySetup>;
export function val(s:AbilitySetup,ability:AbilityName="diplomacy",id=s.target.id){const card=s.engine.state.instances[id];return currentAbility(s.engine.state,card,s.catalog.get(card.definitionId)!,ability,s.catalog);}
export function attachAbility(s:AbilitySetup){s.engine["moveZone"](s.subject,"support");s.subject.faceDown=false;s.subject.attachedTo=s.target.id;}
export function enterAbility(s:AbilitySetup){
 if(s.subject.definitionId==="owner:1175"){
  const conflict=conflictFor(s.engine,s.target.id,"diplomacy");conflict.won=true;conflict.commitments[0].role="support";conflict.status="resolved";s.engine.state.phase="resolution";s.engine.state.resolvingConflictId=conflict.id;
  s.engine.state.pending={decisionId:`boost-aftermath-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:"Pushing Limits"}],min:1,max:1,resume:{flow:"aftermath"}};
  must(play(s.engine,HUMAN,`aftermath:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="aftermath-target")must(play(s.engine,HUMAN,s.target.id));
 }else{
  must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
  if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));
  if(s.engine.state.pending?.resume.flow==="attach-enhancement")must(play(s.engine,HUMAN,s.target.id));
 }
 return s;
}
export function boostOption(s:AbilitySetup,ability="diplomacy",actor=s.target.controllerSeat){return s.engine["actionOptions"](actor).find(o=>o.id.startsWith(`host-boost:${s.subject.id}:`)&&o.id.endsWith(`:${ability}`));}
export function boost(s:AbilitySetup,ability="diplomacy"){s.engine.state.phase="action";s.engine.state.substep="action";const option=boostOption(s,ability);expect(option).toBeDefined();must(chooseAction(s.engine,s.target.controllerSeat,option!.id));}
export function activate(s:AbilitySetup,target?:string){must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(target&&s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,target));}
export function nightwatch(s:AbilitySetup,id=s.subject.id){s.engine["applyOps"](HUMAN,s.subject,[{op:"grantTrait",trait:"Nightwatch"}],[id]);}
export function snapAbility(s:AbilitySetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of[HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function probeHostAbility(definition:CardDefinition,peer?:CardDefinition){const s=abilitySetup(definition.id,peer);
 if(definition.id==="owner:978"){enterAbility(s);expect(s.subject.attachedTo).toBe(s.target.id);s.engine.state.voteRound={id:"matrix-council",kind:"council",phase:"ballot",yesAmbassadors:[],noRaces:["Human"]};const counts=s.engine["race"](s.target)==="Human";s.engine["noteVoteResult"](false);expect(val(s)).toBe(counts?5:6);s.engine["noteVoteResult"](false);expect(s.subject.effectCounters?.councilNo??0).toBe(counts?1:0);}
 if(definition.id==="owner:1168"){enterAbility(s);expect(s.subject.attachedTo).toBe(s.target.id);boost(s);expect(val(s)).toBe(8);expect(s.subject.rotated).toBe(true);expect(boostOption(s)).toBeUndefined();}
 if(definition.id==="owner:1175"){enterAbility(s);expect(s.subject.attachedTo).toBe(s.target.id);boost(s);expect(val(s)).toBe(8);expect(boostOption(s)).toBeUndefined();s.engine["expireEndOfTurn"]();expect(s.target.normalDamage).toBe(2);expect(val(s)).toBe(4);}
 if(definition.id==="owner:1439"){enterAbility(s);if(peer)s.seat.ambassadorInstanceId=s.target.id;const before=val(s);activate(s);expect(val(s)).toBe(before+1);expect(s.subject.sustainedAbility).toBeUndefined();s.other.influenceRating=35;s.engine.state.readyRounds++;s.engine["applyReadyEffects"]();expect(s.subject.controllerSeat).toBe(NARN);expect(s.subject.zone).toBe("support");}
 if(definition.id==="owner:1535"){enterAbility(s);expect(s.subject.loyaltyRace).toBe("Human");nightwatch(s);nightwatch(s,s.target.id);expect(val(s,"intrigue",s.subject.id)).toBe(2);const before=s.engine["markTotal"](s.target,"strife"),legal=s.engine["activatedTargetLegal"](HUMAN,s.subject,s.engine["behavior"](s.subject)!.character!.activated!,s.target);
 if(legal){activate(s,s.target.id);expect(s.engine["markTotal"](s.target,"strife")).toBe(before+1);}else{expect(s.engine["race"](s.target)).not.toBe("Human");const ownBefore=s.engine["markTotal"](s.subject,"strife");activate(s,s.subject.id);expect(s.engine["markTotal"](s.subject,"strife")).toBe(ownBefore+1);expect(s.engine["markTotal"](s.target,"strife")).toBe(before);}}
 snapAbility(s);return s;
}
export{HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor};
