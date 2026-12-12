import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard} from "./power-basis-card-fixtures";
import {finishDiscardChoices} from "./discard-integration-fixtures";
export const drawServicesRefs:Record<string,string>={"owner:334":"aftermath.defeated","owner:411":"fleet.drazi-sunhawk","owner:429":"enhancement.efficiency","owner:440":"character.elizabeth-trent","owner:670":"character.ipx-official"};
export const drawServicesIds=Object.keys(drawServicesRefs);
export function drawSetup(id="owner:429",hand=false){const s=powerSetup(id,hand?"hand":"support");for(const[key,ref]of Object.entries(drawServicesRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=30;s.other.influenceRating=20;s.seat.appliedInfluence=0;s.other.appliedInfluence=0;s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;
 if(!hand && id==="owner:334")s.subject.attachedTo=s.host.id;if(!hand && id==="owner:429")s.subject.enhancedFactionSeat=HUMAN;
 for(const actor of[HUMAN,NARN])for(let n=0;n<6;n++)injectCard(s.engine,actor,s.catalog.get("fixture.event.gain-one")!,"deck");
 const card=injectCard(s.engine,HUMAN,s.catalog.get("fixture.event.gain-one")!,"hand"),top=injectCard(s.engine,HUMAN,s.catalog.get("fixture.event.gain-one")!,"crusade");s.engine.state.crusadeOrder[HUMAN]=[top.id];
 const conflict=conflictFor(s.engine,s.host.id);conflict.status="initiated";conflict.initiatorSeat=NARN;conflict.commitments=[];
 return{...s,get subject(){return s.engine.state.instances[s.subject.id];},get host(){return s.engine.state.instances[s.host.id];},get definition(){return s.catalog.get(id)!;},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;},get card(){return s.engine.state.instances[card.id];},get top(){return s.engine.state.instances[top.id];},get conflict(){return s.engine.state.conflicts.find(c=>c.id===conflict.id)!;}};
}
export type DrawSetup=ReturnType<typeof drawSetup>;
export function snapshotDraw(s:DrawSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of[HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function beginDraw(s:DrawSetup){s.engine["beginDraw"]();}
export function rotateForCycle(s:DrawSetup){must(play(s.engine,HUMAN,`draw-cycle:${s.host.id}:${s.host.entryGeneration}`));}
export function drawIpx(s:DrawSetup){must(play(s.engine,HUMAN,`draw-crusade:${s.subject.id}:${s.subject.entryGeneration}`));}
export function markConflictLoss(s:DrawSetup,seat=HUMAN,amount=1){s.engine["conflictRewardContextId"]=s.conflict.id;try{s.engine["applyOps"](seat,s.subject,[{op:"loseInfluence",amount}],[]);}finally{s.engine["conflictRewardContextId"]=null;}}
export function enterDraw(s:DrawSetup){if(s.subject.zone!=="hand")return;if(s.definition.id!=="owner:334"){must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="enhance-faction")must(play(s.engine,HUMAN,HUMAN));return;}
 s.conflict.initiatorSeat=HUMAN;s.conflict.status="resolved";s.conflict.won=false;s.engine.state.phase="resolution";s.engine.state.resolvingConflictId=s.conflict.id;s.engine.state.pending={decisionId:`draw-after-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:s.definition.name}],min:1,max:1,resume:{flow:"aftermath"}};must(play(s.engine,HUMAN,`aftermath:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="aftermath-target")must(play(s.engine,HUMAN,s.host.id));}
export function damageSunhawk(s:DrawSetup){const def=[...s.catalog.values()].find(c=>getBehavior(c.behaviorRefsByRuleset["published-original-v1"])?.id==="event.damage-1")!,event=injectCard(s.engine,NARN,def,"hand");must(chooseAction(s.engine,NARN,`play:${event.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,NARN,s.subject.id));return event;}
export function supportTrent(s:DrawSetup,amount=3){must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activated-target")must(play(s.engine,HUMAN,s.conflict.id));must(play(s.engine,HUMAN,`support:${NARN}:${amount}`));}
export function probeDrawServices(definition:CardDefinition,peer?:CardDefinition){const s=drawSetup(definition.id);let counterpart:ReturnType<typeof injectCard>|undefined;if(peer){counterpart=injectCard(s.engine,HUMAN,peer,peer.primaryType==="event"&&definition.id==="owner:429"?"hand":"support");counterpart.suppressed=true;
 if(definition.id==="owner:670"){s.engine["moveZone"](counterpart,"crusade");s.engine.state.crusadeOrder[HUMAN]=[counterpart.id];}
 if(definition.id==="owner:334" && peer.primaryType==="event"){s.engine["moveZone"](counterpart,"deck");const order=s.engine.state.deckOrder[HUMAN];order.unshift(counterpart.id);}
 if(definition.id==="owner:334" && peer.primaryType==="character"){markConflictLoss(s);const spec=s.engine["behavior"](s.subject)!.aftermath!;expect(s.engine["aftermathTargets"](HUMAN,s.conflict,spec.target!,undefined,spec)).not.toContain(counterpart.id);}
 if(definition.id==="owner:429" && peer.primaryType==="character")counterpart.zone="innerCircle";
 if(definition.id==="owner:440" && peer.primaryType==="conflict"){s.conflict.cardInstanceId=counterpart.id;s.conflict.behaviorId=peer.behaviorRefsByRuleset["published-original-v1"];s.conflict.type=getBehavior(s.conflict.behaviorId)?.conflict?.conflictType??s.conflict.type;}
 }
 if(definition.id==="owner:334"){beginDraw(s);must(play(s.engine,HUMAN,"none"));must(play(s.engine,NARN,"none"));finishDiscardChoices(s.engine);const drawn=s.engine.state.drawHistory!.filter(d=>d.seatId===HUMAN&&d.kind==="free").at(-1)!;expect(s.engine.state.instances[drawn.instanceId].zone).toBe("discard");if(counterpart && peer?.primaryType==="event")expect(drawn.instanceId).toBe(counterpart.id);}
 if(definition.id==="owner:411"){damageSunhawk(s);expect(s.subject.normalDamage).toBe(1);beginDraw(s);expect(s.subject.zone).toBe("discard");if(counterpart && peer?.primaryType==="fleet")expect(counterpart.zone).toBe("support");}
 if(definition.id==="owner:429"){beginDraw(s);const rotating=counterpart && peer?.primaryType==="character"?counterpart:s.host,discarding=counterpart && peer?.primaryType==="event"?counterpart:s.card;must(play(s.engine,HUMAN,`draw-cycle:${rotating.id}:${rotating.entryGeneration}`));expect(s.engine.state.pending?.resume.flow).toBe("draw-rotation-cycle");must(play(s.engine,HUMAN,discarding.id));expect(discarding.zone).toBe("discard");expect(rotating.rotated).toBe(true);expect(s.engine.state.drawHistory!.some(d=>d.kind==="card-effect"&&d.sourceId===s.subject.id)).toBe(true);}
 if(definition.id==="owner:440"){supportTrent(s);expect(s.seat.appliedInfluence).toBe(3);expect(s.subject.rotated).toBe(true);expect(s.conflict.strengthAdjustments?.some(e=>e.amount===3)).toBe(true);s.engine["beginDraw"]();expect(s.subject.drawPenaltyTurn).toBe(s.engine.state.turn);}
 if(definition.id==="owner:670"){beginDraw(s);drawIpx(s);expect(s.seat.appliedInfluence).toBe(2);expect(counterpart?.zone??s.top.zone).toBe("hand");expect(s.subject.rotated).toBe(false);expect(s.engine["drawServiceOptions"](HUMAN).some(o=>o.id.startsWith("draw-crusade:"))).toBe(false);}
 snapshotDraw(s);return s;
}
export{HUMAN,NARN,must,play,chooseAction,injectCard,finishDiscardChoices};
