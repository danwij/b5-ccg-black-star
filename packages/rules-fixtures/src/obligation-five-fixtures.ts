import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard} from "./power-basis-card-fixtures";
import {finishDiscardChoices} from "./discard-integration-fixtures";
export const obligationRefs:Record<string,string>={"owner:276":"event.continued-progress","owner:351":"aftermath.despair","owner:454":"aftermath.enrage","owner:539":"event.force-the-issue","owner:1390":"enhancement.stagnation"};
export const obligationIds=Object.keys(obligationRefs);
export function obligationSetup(id="owner:454",hand=false){
 const s=powerSetup(id,hand||["owner:276","owner:539"].includes(id)?"hand":"support");for(const [key,ref]of Object.entries(obligationRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=15;s.other.influenceRating=14;s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;s.subject.marks={};s.host.marks={};s.engine.state.instances[s.other.ambassadorInstanceId!].marks.doom=1;
 if(id==="owner:539")s.host.marks.shadow=1;
 if(!hand){if(id==="owner:454")s.subject.attachedTo=s.host.id;if(id==="owner:351")s.subject.enhancedFactionSeat=NARN;if(id==="owner:1390")s.subject.enhancedFactionSeat=HUMAN;}
 for(const actor of [HUMAN,NARN])for(let n=0;n<6;n++)injectCard(s.engine,actor,s.catalog.get("fixture.event.gain-one")!,"deck");
 const conflict=conflictFor(s.engine,s.host.id,"diplomacy");conflict.initiatorSeat=NARN;conflict.status="resolved";conflict.won=false;conflict.commitments=[];
 return {...s,get definition(){return s.catalog.get(id)!;},get subject(){return s.engine.state.instances[s.subject.id];},get host(){return s.engine.state.instances[s.host.id];},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;},get conflict(){return s.engine.state.conflicts.find(c=>c.id===conflict.id)!;}};
}
export type ObligationSetup=ReturnType<typeof obligationSetup>;
export function snapshotObligation(s:ObligationSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function enterObligation(s:ObligationSetup){
 if(s.subject.zone!=="hand")return;
 if(["owner:276","owner:539"].includes(s.definition.id)){must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.other.ambassadorInstanceId!));return;}
 if(s.definition.id==="owner:1390"){must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="enhance-faction")must(play(s.engine,HUMAN,HUMAN));return;}
 s.engine["recordConflictTurnObligations"](s.conflict);s.engine.state.phase="resolution";s.engine.state.resolvingConflictId=s.conflict.id;s.engine.state.pending={decisionId:`obligation-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:s.definition.name}],min:1,max:1,resume:{flow:"aftermath"}};must(play(s.engine,HUMAN,`aftermath:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="aftermath-target")must(play(s.engine,HUMAN,s.definition.id==="owner:351"?`seat:${NARN}`:s.host.id));
}
export function nextObligationTurn(s:ObligationSetup){s.engine["expireEndOfTurn"]();s.engine.state.turn++;for(const seat of s.engine.state.factions)seat.appliedInfluence=0;}
export function recordOutcome(s:ObligationSetup,seatId:string,won:boolean){const previous=[...s.engine.state.conflicts];const conflict=conflictFor(s.engine,s.host.id,"diplomacy");s.engine.state.conflicts=[...previous,conflict];conflict.initiatorSeat=seatId;conflict.status="resolved";conflict.won=won;conflict.initiatedTurn=s.engine.state.turn;s.engine["recordConflictTurnObligations"](conflict);return conflict;}
export function offerEnrage(s:ObligationSetup){s.engine.state.phase="action";s.engine.state.substep="actions";s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine["promptActionStartPayments"]();}
export function offerDuty(s:ObligationSetup){s.engine.state.phase="action";s.engine.state.substep="actions";s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine["promptAction"](false);}
export function drawFree(s:ObligationSetup){s.engine["beginDraw"]();must(play(s.engine,HUMAN,"none"));must(play(s.engine,NARN,"none"));finishDiscardChoices(s.engine);}
export function stat(s:ObligationSetup,ability:"diplomacy"|"intrigue"|"psi"="diplomacy",card=s.host){return currentAbility(s.engine.state,card,s.catalog.get(card.definitionId)!,ability,s.catalog);}
export function probeObligation(definition:CardDefinition,peer?:CardDefinition){const s=obligationSetup(definition.id);let counterpart:ReturnType<typeof injectCard>|undefined,peerDiplomacy:number|undefined;
 if(peer){counterpart=injectCard(s.engine,HUMAN,peer,peer.primaryType==="agenda"?"agenda":"support");counterpart.suppressed=true;
  // Isolate counterpart text while retaining its real type, printed stats and entry.
  if(peer.primaryType==="character" && definition.id==="owner:351"){counterpart.controllerSeat=NARN;peerDiplomacy=stat(s,"diplomacy",counterpart);}
  if(peer.primaryType==="enhancement" && definition.id==="owner:454"){counterpart.attachedTo=s.host.id;s.host.printedDelta.diplomacy=4;}
  if(peer.primaryType==="event" && definition.id==="owner:1390"){s.engine["moveZone"](counterpart,"deck");const deck=s.engine.state.deckOrder[HUMAN];deck.splice(deck.indexOf(counterpart.id),1);deck.unshift(counterpart.id);}
 }

 if(["owner:276","owner:539"].includes(definition.id)){enterObligation(s);expect(s.seat.appliedInfluence).toBe(definition.printedCost);nextObligationTurn(s);if(definition.id==="owner:276")recordOutcome(s,NARN,true);s.engine["beginDraw"]();expect(s.other.influenceRating).toBe(definition.id==="owner:276"?15:13);}
 if(definition.id==="owner:454"){offerEnrage(s);must(play(s.engine,HUMAN,"zero"));expect(stat(s)).toBe(0);if(counterpart && peer?.primaryType==="character")expect(counterpart.abilityZeroUntilTurn?.diplomacy).toBeUndefined();}
 if(definition.id==="owner:351"){s.engine["recordConflictTurnObligations"](s.conflict);const ambassador=s.engine.state.instances[s.other.ambassadorInstanceId!],before=stat(s,"diplomacy",ambassador);nextObligationTurn(s);expect(stat(s,"diplomacy",ambassador)).toBe(Math.max(0,before-1));if(counterpart && peerDiplomacy!==undefined)expect(stat(s,"diplomacy",counterpart)).toBe(Math.max(0,peerDiplomacy-1));}
 if(definition.id==="owner:1390"){offerDuty(s);drawFree(s);const draws=s.engine.state.drawHistory!.filter(d=>d.turn===s.engine.state.turn && d.kind==="free" && d.seatId===HUMAN);expect(draws).toHaveLength(1);expect(s.engine.state.instances[draws[0].instanceId].zone).toBe("discard");if(counterpart && peer?.primaryType==="event")expect(draws[0].instanceId).toBe(counterpart.id);}
 snapshotObligation(s);return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,currentAbility,finishDiscardChoices};
