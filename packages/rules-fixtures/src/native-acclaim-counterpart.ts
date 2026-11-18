import {expect} from "vitest";
import {currentAbility} from "@b5/engine-kernel";
import type {Engine,CardInstance} from "@b5/engine-kernel";
import {command,must} from "./helpers";
/** Valid resolved participation history, then the actual printing's native aftermath command. */
export function nativeAcclaimCounterpart(engine:Engine,card:CardInstance,target:CardInstance){return nativeCharacterAftermathCounterpart(engine,card,target,false);}
export function nativeCombatExperienceCounterpart(engine:Engine,card:CardInstance,target:CardInstance){return nativeCharacterAftermathCounterpart(engine,card,target,true);}
function nativeCharacterAftermathCounterpart(engine:Engine,card:CardInstance,target:CardInstance,combat:boolean){
 const ability=combat?(["intrigue","diplomacy","psi"] as const).find(a=>currentAbility(engine.state,target,engine["deps"].catalog.get(target.definitionId)!,a,engine["deps"].catalog)>0)??"intrigue":"diplomacy";
 const sourceId=ability==="intrigue"?"fixture.conflict.first":ability==="psi"?"fixture.conflict.psi":"fixture.conflict.diplomacy",ref=ability==="intrigue"?"conflict.resolve-first":ability==="psi"?"conflict.psi":"conflict.diplomacy";
 const priorLeadership=currentAbility(engine.state,target,engine["deps"].catalog.get(target.definitionId)!,"leadership",engine["deps"].catalog);
 const actor=target.controllerSeat;engine["moveZone"](card,"hand");card.ownerSeat=actor;card.controllerSeat=actor;card.faceDown=true;
 const source=engine["makeInstance"](actor,sourceId,"support"),c=engine["addConflict"]({origin:"card",cardInstanceId:source.id,behaviorId:ref,type:combat?"military":ability,initiatorSeat:actor,war:false,multiSide:false,automaticOpposition:0,resolveFirst:combat,rewardMargin:null,faceDown:false});
 // Combat Experience is Military Participant. This prepared Military result
 // retains an earlier legal participation ability after Strange Happenings
 // (owner:1409); it grants no fresh Intrigue/Diplomacy participation in Military.
 c.status="resolved";c.won=true;c.rewardThresholdMet=true;c.resolvedTurn=engine.state.turn;c.targetFactionSeat=null;c.commitments=[{instanceId:target.id,entryGeneration:target.entryGeneration,seatId:actor,sideSeat:actor,role:"support",sourceAbility:ability,asAbility:ability}];
 // Keep the native aftermath round open after this play; unrelated cards in the
 // caller's fixture must not be swept through the rest of Resolution/Discard.
 const base=engine["deps"].catalog.get("fixture.aftermath.destined")!,pause={...base,id:`fixture.acclaim-pause-${engine.state.nextSerial++}`,identityKey:`fixture.acclaim-pause-${engine.state.nextSerial++}`,identityClass:"multiple" as const,behaviorRefsByRuleset:{"published-original-v1":"fixture.services.pause-aftermath"}};engine["deps"].catalog.set(pause.id,pause);for(const seat of engine.state.factions)if(!seat.eliminated)engine["makeInstance"](seat.seatId,pause.id,"hand");
 engine.state.resolutionQueue=[c.id];engine.state.phase="resolution";engine.state.resolvingConflictId=c.id;engine.state.cursor=engine["turnOrder"]().indexOf(actor);engine.state.aftermathMarks=[];engine.state.pending=null;engine["promptAftermath"]();
 const choose=(id:string)=>{const p=engine.state.pending!;must(command(engine,p.chooserSeat,"submitChoice",{decisionId:p.decisionId,optionIds:[id]}));};
 expect(engine.state.pending!.options.some(o=>o.id===`aftermath:${card.id}`)).toBe(true);choose(`aftermath:${card.id}`);
 for(let n=0;n<30;n++){if(combat?engine.state.instances[card.id].zone==="discard":engine.state.instances[card.id].zone==="support"&&engine.state.instances[card.id].attachedTo===target.id)break;const p=engine.snapshot().pending;if(!p||p.kind==="aftermath"||p.kind==="action")break;choose(p.options.some(o=>o.id===target.id)?target.id:p.options.find(o=>o.id==="decline")?.id??p.options[0].id);}
 expect(engine.state.instances[card.id].zone).toBe(combat?"discard":"support");expect(engine.state.instances[card.id].attachedTo).toBe(combat?null:target.id);
 if(combat)expect(currentAbility(engine.state,engine.state.instances[target.id],engine["deps"].catalog.get(target.definitionId)!,"leadership",engine["deps"].catalog)).toBe(priorLeadership+1);
 // A later Action round keeps Acclaim attached; Combat Experience is spent
 // and its permanent printed-value change remains on the old character entry.
 for(const pauseCard of Object.values(engine.state.instances))if(pauseCard.definitionId===pause.id)engine["removeInstance"](pauseCard,"removed");engine.state.resolutionQueue=[];engine.state.turn++;engine.state.phase="action";delete engine.state.resolvingConflictId;engine.state.pending=null;engine.state.passMarks=[];engine["promptAction"](false);return card;
}
