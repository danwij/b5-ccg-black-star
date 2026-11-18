import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import type {Engine,CardInstance} from "@b5/engine-kernel";
import type {ConflictState} from "../../engine-kernel/src/model";
import {injectCard} from "./power-basis-card-fixtures";
type Table={engine:Engine;catalog:Map<string,CardDefinition>};
export interface CurrentConflictPeerContext {targetId?:string;alternateTargetId?:string;targets:CardInstance[];}
/** Literal prerequisites/targets for newly sampled published conflicts. This
 * installs legal public board/discard preconditions; it never changes a peer's
 * printing, native requirements, actor, costs, abilities or target validator. */
export function prepareCurrentConflictPeer(s:Table,peer:CardDefinition,actor:string,targetSeat?:string):CurrentConflictPeerContext {
  const enemy=targetSeat??s.engine.state.factions.find(faction=>!faction.eliminated&&faction.seatId!==actor)!.seatId;
  if(peer.id==="owner:1537"){
    const definition=s.catalog.get("fixture.conflict.diplomacy")!;
    const first=injectCard(s.engine,actor,definition,"discard"),second=injectCard(s.engine,actor,definition,"discard");
    return {targetId:first.id,alternateTargetId:second.id,targets:[first,second]};
  }
  if(peer.id==="owner:317"){
    const faction=s.engine.state.factions.find(faction=>faction.seatId===actor)!,ambassador=s.engine.state.instances[faction.ambassadorInstanceId!];
    const total=s.engine["markTotal"](ambassador,"destiny");
    ambassador.marks.destiny=(ambassador.marks.destiny??0)+Math.max(0,5-total);
    const inPlay=(card:CardInstance)=>["support","innerCircle","agenda"].includes(card.zone);
    const vorlon=(definition:CardDefinition)=>definition.primaryType==="character"&&
      (["Kosh Naranek","Ambassador Kosh"].includes(definition.name)||definition.printedRace==="Vorlon");
    const existing=Object.values(s.engine.state.instances).filter(card=>inPlay(card)&&card.controllerSeat===enemy&&vorlon(s.engine["def"](card))&&
      !s.engine.state.factions.some(faction=>faction.ambassadorInstanceId===card.id));
    const targets=[...existing];
    const definitions=[...s.catalog.values()].filter(definition=>definition.id.startsWith("owner:")&&vorlon(definition)).sort((a,b)=>Number(b.name==="Kosh Naranek")-Number(a.name==="Kosh Naranek"));
    for(const definition of definitions){
      if(targets.length>=2)break;
      if(Object.values(s.engine.state.instances).some(card=>inPlay(card)&&
        (s.engine["def"](card).identityKey===definition.identityKey||definition.personalityKey&&s.engine["def"](card).personalityKey===definition.personalityKey)))continue;
      targets.push(injectCard(s.engine,enemy,definition,"support"));
    }
    if(!targets.length)throw new Error("Death of Kosh peer requires a real legal Vorlon character.");
    return {targetId:targets[0].id,alternateTargetId:targets[1]?.id,targets};
  }
  if(peer.id==="owner:1265")return {targetId:enemy,alternateTargetId:actor,targets:[]};
  return {targets:[]};
}
/** Complete the literal target context of an already initiated fixture conflict.
 * Normal declared-card scenarios call prepareCurrentConflictPeer before their
 * actual declaration instead and obtain targets from the native continuation. */
export function configureCurrentConflictPeer(s:Table,conflict:ConflictState,peer:CardDefinition,targetSeat?:string):CurrentConflictPeerContext {
  const context=prepareCurrentConflictPeer(s,peer,conflict.initiatorSeat,targetSeat),rule=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict;
  if(["owner:1537","owner:317"].includes(peer.id)){
    const target=s.engine.state.instances[context.targetId!];
    conflict.targetCardId=target.id;conflict.targetCardGeneration=target.entryGeneration;
    conflict.targetFactionSeat=null;conflict.targetLocationId=null;
    if(peer.id==="owner:317")conflict.automaticOpposition=s.engine.state.vorlonInfluence;
  }else if(peer.id==="owner:1265")conflict.targetFactionSeat=context.targetId!;
  if(rule?.allowAlternateParticipation)conflict.alternateParticipationAbilities=[...rule.allowAlternateParticipation];
  if(rule?.allowAlternateOpposition)conflict.alternateOppositionAbilities=[...rule.allowAlternateOpposition];
  return context;
}
