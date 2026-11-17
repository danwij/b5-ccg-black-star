import {expect} from "vitest";
import type {Engine,CardInstance} from "@b5/engine-kernel";
import {command,must} from "./helpers";
/** Known resolved Diplomacy history, then the actual printing's native aftermath command. */
export function nativeAcclaimCounterpart(engine:Engine,card:CardInstance,target:CardInstance){
 const actor=target.controllerSeat;engine["moveZone"](card,"hand");card.ownerSeat=actor;card.controllerSeat=actor;card.faceDown=true;
 const source=engine["makeInstance"](actor,"fixture.conflict.diplomacy","support"),c=engine["addConflict"]({origin:"card",cardInstanceId:source.id,behaviorId:"fixture.conflict.diplomacy",type:"diplomacy",initiatorSeat:actor,war:false,multiSide:false,automaticOpposition:0,resolveFirst:false,rewardMargin:null,faceDown:false});
 c.status="resolved";c.won=true;c.rewardThresholdMet=true;c.resolvedTurn=engine.state.turn;c.targetFactionSeat=null;c.commitments=[{instanceId:target.id,entryGeneration:target.entryGeneration,seatId:actor,sideSeat:actor,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"}];
 // Keep the native aftermath round open after this play; unrelated cards in the
 // caller's fixture must not be swept through the rest of Resolution/Discard.
 const base=engine["deps"].catalog.get("fixture.aftermath.destined")!,pause={...base,id:`fixture.acclaim-pause-${engine.state.nextSerial++}`,identityKey:`fixture.acclaim-pause-${engine.state.nextSerial++}`,identityClass:"multiple" as const,behaviorRefsByRuleset:{"published-original-v1":"fixture.services.pause-aftermath"}};engine["deps"].catalog.set(pause.id,pause);for(const seat of engine.state.factions)if(!seat.eliminated)engine["makeInstance"](seat.seatId,pause.id,"hand");
 engine.state.resolutionQueue=[c.id];engine.state.phase="resolution";engine.state.resolvingConflictId=c.id;engine.state.cursor=engine["turnOrder"]().indexOf(actor);engine.state.aftermathMarks=[];engine.state.pending=null;engine["promptAftermath"]();
 const choose=(id:string)=>{const p=engine.state.pending!;must(command(engine,p.chooserSeat,"submitChoice",{decisionId:p.decisionId,optionIds:[id]}));};
 expect(engine.state.pending!.options.some(o=>o.id===`aftermath:${card.id}`)).toBe(true);choose(`aftermath:${card.id}`);
 for(let n=0;n<30;n++){if(engine.state.instances[card.id].zone==="support"&&engine.state.instances[card.id].attachedTo===target.id)break;const p=engine.snapshot().pending;if(!p||p.kind==="aftermath"||p.kind==="action")break;choose(p.options.some(o=>o.id===target.id)?target.id:p.options.find(o=>o.id==="decline")?.id??p.options[0].id);}
 expect(engine.state.instances[card.id].zone).toBe("support");expect(engine.state.instances[card.id].attachedTo).toBe(target.id);
 // A later Action round keeps the real attachment and its printed +5 opposition.
 for(const pauseCard of Object.values(engine.state.instances))if(pauseCard.definitionId===pause.id)engine["removeInstance"](pauseCard,"removed");engine.state.resolutionQueue=[];engine.state.turn++;engine.state.phase="action";delete engine.state.resolvingConflictId;engine.state.pending=null;engine.state.passMarks=[];engine["promptAction"](false);return card;
}
