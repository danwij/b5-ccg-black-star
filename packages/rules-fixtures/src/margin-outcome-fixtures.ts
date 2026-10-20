import {expect} from "vitest";
import {OWNER_POOL} from "@b5/card-catalog";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {HUMAN,NARN,must,play,factionOf} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {factionStatSetup,statPeer} from "./faction-stat-fixtures";
import {injectCard} from "./card-matrix/inject";
export const marginOutcomeIds=["owner:39","owner:484","owner:500","owner:1266","owner:1600"];
export const marginCard=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
export function marginSetup(id:string) {
 const s=factionStatSetup(id);s.engine.state.conflicts=[];s.engine.state.pending=null;s.engine.state.phase="conflict";s.engine.state.substep="declare";s.engine.state.cursor=0;s.seat.conflictDeclared=false;factionOf(s.engine,NARN).conflictDeclared=false;factionOf(s.engine,NARN).influenceRating=30;
 const target=statPeer(s,"Narn",id==="owner:1266"?"fleet":"character",4,id==="owner:500"?HUMAN:NARN);
 if(id==="owner:484"){s.sponsor.marks.shadow=3;target.marks.doom=2;}
 if(id==="owner:1600"){const def=[...s.engine["deps"].catalog.values()].find(d=>getBehavior(d.behaviorRefsByRuleset["published-original-v1"])?.agenda?.major)!;const agenda=injectCard(s.engine,NARN,def,"agenda");agenda.faceDown=false;}
 const supporter=statPeer(s,"Human","character",20,HUMAN);
 return {...s,target,supporter};
}
export type MarginSetup=ReturnType<typeof marginSetup>;
export function declareMargin(s:MarginSetup) {
 s.engine["promptConflict"]();must(play(s.engine,HUMAN,"declare:"+s.subject.id));
 const p=s.engine.state.pending;if(p?.resume.flow==="character-conflict-target")must(play(s.engine,HUMAN,"char-target:"+s.target.id));else if(p?.resume.flow==="fleet-conflict-target")must(play(s.engine,HUMAN,"fleet-target:"+s.target.id));else if(p?.resume.flow==="faction-conflict-target")must(play(s.engine,HUMAN,"faction-target:"+NARN));
 if(s.engine.state.pending?.resume.flow==="declare")must(play(s.engine,s.engine.state.pending.chooserSeat,"decline"));
 const conflict=s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subject.id)!;expect(conflict).toBeDefined();
 s.engine.state.pending=null;s.engine.state.phase="action";s.engine.state.activeSeat=HUMAN;s.engine.state.passMarks=[];
 return conflict;
}
export function scoreMargin(s:MarginSetup,support=20,opposition=0) {
 const conflict=s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subject.id) ?? declareMargin(s);
 const def=s.engine["deps"].catalog.get(s.supporter.definitionId)!;def.printedAbilities={diplomacy:support,intrigue:support,psi:support,leadership:support};
 s.engine.state.pending=null;s.engine.state.phase="action";s.engine.state.activeSeat=HUMAN;s.supporter.rotated=false;
 must(chooseAction(s.engine,HUMAN,`support:${s.supporter.id}:${conflict.id}`));
 conflict.automaticOpposition=opposition;
 s.engine["scoreConflict"](conflict);conflict.status="resolved";
 return conflict;
}
export function probeMarginOutcome(definition:CardDefinition,counterpart?:CardDefinition) {
 const s=marginSetup(definition.id);const before=s.seat.influenceRating,b5=s.engine.state.babylon5Influence;const conflict=scoreMargin(s);
 if(definition.id==="owner:39"){expect(s.seat.influenceRating).toBe(before+2);expect(s.engine.state.babylon5Influence).toBe(b5+2);}
 if(definition.id==="owner:484"){expect(conflict.support).toBe(25);expect(s.target.neutralized).toBe(true);expect(s.target.severeDamage).toBe(5);}
 if(definition.id==="owner:500")expect(s.engine["markTotal"](s.target,"destiny")).toBe(3);
 if(definition.id==="owner:1266"){expect(conflict.opposition).toBe(4);expect(s.target.normalDamage).toBe(0);expect(s.target.neutralized).toBe(true);expect(s.target.severeDamage).toBe(12);}
 if(definition.id==="owner:1600"){expect(factionOf(s.engine,NARN).influenceRating).toBe(29);expect(s.seat.influenceRating).toBe(before+1);}
 if(counterpart){const peer=injectCard(s.engine,NARN,counterpart,"support");const behavior=getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.conflict!;
  if(behavior.targetCharacter){peer.controllerSeat=definition.id==="owner:500"?HUMAN:NARN;expect(s.engine["reviewedConflictTargetLegal"](HUMAN,behavior,peer.id)).toBe(counterpart.primaryType==="character");}
  if(behavior.targetFleet)expect(s.engine["reviewedConflictTargetLegal"](HUMAN,behavior,peer.id)).toBe(counterpart.primaryType==="fleet");
  if(definition.id==="owner:1600"&&counterpart.primaryType==="agenda"){for(const card of Object.values(s.engine.state.instances))if(card.controllerSeat===NARN&&card.zone==="agenda")card.zone="discard";peer.zone="agenda";peer.faceDown=false;expect(s.engine["reviewedConflictTargetLegal"](HUMAN,behavior,NARN)).toBe(Boolean(getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.agenda?.major));}
 }
 return {...s,conflict};
}
