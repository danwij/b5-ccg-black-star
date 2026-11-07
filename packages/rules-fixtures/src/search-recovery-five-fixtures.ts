import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard} from "./power-basis-card-fixtures";
import {command} from "./helpers";
export const recoveryRefs:Record<string,string>={"owner:1":"event.50-credits-a-week","owner:72":"aftermath.ancient-data-crystal","owner:425":"aftermath.eva-salvaging","owner:991":"aftermath.new-uniforms","owner:1085":"aftermath.personal-growth"};
export const recoveryIds=Object.keys(recoveryRefs);
export function recoverySetup(id="owner:1"){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(recoveryRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=15;s.other.influenceRating=14;
 for(const card of Object.values(s.engine.state.instances))if(card.ownerSeat===HUMAN && card.zone==="deck")s.engine["moveZone"](card,"removed");s.engine.state.deckOrder[HUMAN]=[];
 const payer=injectCard(s.engine,HUMAN,s.catalog.get("owner:929")!,"support"),receiver=injectCard(s.engine,HUMAN,s.catalog.get(id==="owner:1085"?"owner:1720":"owner:85")!,"support");
 const conflict=conflictFor(s.engine,receiver.id,id==="owner:425"?"military":"diplomacy");conflict.commitments=[];conflict.initiatorSeat=HUMAN;
 const handCandidates=[];
 if(id==="owner:1"){
  injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.diplomat")!,"deck");
  handCandidates.push(injectCard(s.engine,HUMAN,s.catalog.get("owner:1098")!,"deck"));injectCard(s.engine,HUMAN,s.catalog.get("owner:1318")!,"deck");handCandidates.push(injectCard(s.engine,HUMAN,s.catalog.get("owner:999")!,"deck"));
 }else if(id==="owner:72"){
  conflict.initiatingCardTraits=["Explorer"];must(chooseAction(s.engine,HUMAN,`support:${receiver.id}:${conflict.id}`));
  handCandidates.push(injectCard(s.engine,HUMAN,s.catalog.get("owner:433")!,"discard"),injectCard(s.engine,HUMAN,s.catalog.get("owner:1543")!,"discard"));
 }else if(id==="owner:425"){
  const victim=s.engine.state.instances[s.other.ambassadorInstanceId!],fleet=injectCard(s.engine,NARN,s.catalog.get("fixture.narn.cruiser")!,"support");
  for(const target of [victim,fleet]){conflict.commitments.push({instanceId:target.id,entryGeneration:target.entryGeneration,seatId:NARN,sideSeat:NARN,role:"oppose",sourceAbility:"military",asAbility:"military"});s.engine["applyOps"](HUMAN,s.host,[{op:"neutralizeTarget"}],[target.id]);}
  handCandidates.push(injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.diplomat")!,"discard"),injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.cruiser")!,"discard"));
 }else if(id==="owner:991")handCandidates.push(injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.diplomat")!,"deck"),injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.ambassador")!,"deck"));
 else{must(chooseAction(s.engine,HUMAN,`support:${receiver.id}:${conflict.id}`));handCandidates.push(injectCard(s.engine,HUMAN,s.catalog.get("owner:232")!,"deck"),injectCard(s.engine,HUMAN,s.catalog.get("owner:232")!,"deck"));}
 if(id!=="owner:1"){injectCard(s.engine,HUMAN,s.catalog.get("fixture.aftermath.destined")!,"hand");conflict.status="resolved";conflict.won=true;conflict.selectedFilter={type:conflict.type,won:true};conflict.rewardThresholdMet=false;conflict.support=10;s.engine.state.resolvingConflictId=conflict.id;s.engine.state.phase="resolution";s.engine.state.substep="aftermath";}
 return {...s,definition:s.catalog.get(id)!,payer,receiver,conflict,handCandidates};
}
export type RecoverySetup=ReturnType<typeof recoverySetup>;
export function beginRecovery(s:RecoverySetup){
 if(s.definition.id==="owner:1"){must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="event-rotation-cost")must(play(s.engine,HUMAN,s.payer.id));return;}
 s.engine.state.pending={decisionId:`recovery-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:s.definition.name}],min:1,max:1,resume:{flow:"aftermath"}};
 must(play(s.engine,HUMAN,`aftermath:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="aftermath-target")must(play(s.engine,HUMAN,s.receiver.id));
}
export function chooseRecovered(s:RecoverySetup,ids=s.handCandidates.map(c=>c.id).slice(0,["owner:991","owner:1085"].includes(s.definition.id)?1:2)){
 if(s.engine.state.pending?.resume.flow==="aftermath-recovery")must(command(s.engine,HUMAN,"submitChoice",{decisionId:s.engine.state.pending.decisionId,optionIds:ids}));
}
export function snapshotRecovery(s:RecoverySetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function probeRecovery(definition:CardDefinition,peer?:CardDefinition){const s=recoverySetup(definition.id);
 if(peer){const zone=definition.id==="owner:1" || ["owner:991","owner:1085"].includes(definition.id)?"deck":"discard";const card=injectCard(s.engine,HUMAN,peer,zone);
  if(definition.id==="owner:1"){s.engine.state.deckOrder[HUMAN]=[card.id,...s.engine.state.deckOrder[HUMAN].filter(id=>id!==card.id)];}
  if(definition.id==="owner:72")expect(s.engine["aftermathRecoverySpec"](HUMAN,s.subject,s.conflict,[]).cards.some(c=>c.id===card.id)).toBe(peer.primaryType==="enhancement");
  if(definition.id==="owner:425")expect(s.engine["aftermathRecoverySpec"](HUMAN,s.subject,s.conflict,[]).cards.some(c=>c.id===card.id)).toBe(["character","fleet"].includes(peer.primaryType));
  if(definition.id==="owner:991")expect(s.engine["aftermathRecoverySpec"](HUMAN,s.subject,s.conflict,[]).cards.some(c=>c.id===card.id)).toBe(peer.primaryType==="character" && peer.printedRace==="Human");
  if(definition.id==="owner:1085")expect(s.engine["aftermathRecoverySpec"](HUMAN,s.subject,s.conflict,[s.receiver.id]).cards.some(c=>c.id===card.id)).toBe(peer.primaryType==="character" && peer.name==="Chief Allan");
 }
 const orderedExpected=[];if(definition.id==="owner:1"){const types=new Set<string>();for(const id of s.engine.state.deckOrder[HUMAN]){const c=s.engine.state.instances[id],d=s.catalog.get(c.definitionId)!;if(d.primaryType!=="event" && !types.has(d.primaryType) && /\bNightwatch\b/i.test([d.name,...d.boldTraits].join(" "))){orderedExpected.push(c);types.add(d.primaryType);if(orderedExpected.length===2)break;}}}
 beginRecovery(s);chooseRecovered(s);
 const expected=definition.id==="owner:1"?orderedExpected:s.handCandidates.slice(0,["owner:991","owner:1085"].includes(definition.id)?1:2);for(const card of expected)expect(s.engine.state.instances[card.id].zone).toBe("hand");
 expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");if(definition.id==="owner:1"){expect(s.payer.rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(3);}snapshotRecovery(s);return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,command};
