import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import {powerOf} from "../../engine-kernel/src/stats";
import type {CardDefinition} from "@b5/rules-api";
import {Engine,currentAbility} from "@b5/engine-kernel";
import {isaPolicySetup,HUMAN,NARN,must,play,chooseAction,injectCard} from "./isa-policy-card-fixtures";
import {conflictFor} from "./passive-wave-fixtures";
export const outcomeBehaviors:Record<string,string>={"owner:16":"agenda.a-rising-power","owner:42":"agenda.against-the-first-ones","owner:62":"fleet.alliance-superfleet","owner:63":"agenda.alliance-of-races","owner:114":"fleet.babylon-five-fighters"};
export const outcomeIds=Object.keys(outcomeBehaviors);
export function outcomeSetup(id:string,hand=false){const s=isaPolicySetup("owner:1505");for(const [id,behavior]of Object.entries(outcomeBehaviors))s.catalog.set(id,{...s.catalog.get(id)!,behaviorRefsByRuleset:{"published-original-v1":behavior}});s.engine.state.babylon5Influence=8;const definition=s.catalog.get(id)!,subject=injectCard(s.engine,HUMAN,definition,hand?"hand":definition.primaryType==="agenda"?"agenda":"support");subject.marks={};return {...s,definition,subject};}
export function otherBabylonFleets(s:ReturnType<typeof outcomeSetup>,amount=3){const definition={...s.catalog.get("fixture.human.cruiser")!,id:"fixture.other-babylon-fleet",subtypes:["Babylon 5"],behaviorRefsByRuleset:{}};s.catalog.set(definition.id,definition);return Array.from({length:amount},()=>injectCard(s.engine,NARN,definition,"support"));}
export function declareFirstOne(s:ReturnType<typeof outcomeSetup>,target="shadow"){
 s.engine.state.phase="conflict";s.engine.state.cursor=0;s.seat.conflictDeclared=false;s.other.conflictDeclared=false;s.engine["promptConflict"]();must(play(s.engine,HUMAN,`declare-first-one:${s.subject.id}:${s.subject.entryGeneration}:${target}`));return s.engine.state.conflicts.find(c=>c.elderTarget===target)!;
}
export function probeOutcomeCard(id:string,peer?:CardDefinition){
 if(peer)probeOutcomePeer(id,peer);
 const s=outcomeSetup(id,true);if(id==="owner:62")otherBabylonFleets(s);
 must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));expect(s.subject.zone).toBe(s.definition.primaryType==="agenda"?"agenda":"support");expect(s.seat.appliedInfluence).toBe(s.definition.printedCost ?? 0);
 if(id==="owner:16"){
  const c=conflictFor(s.engine,s.host.id,"diplomacy");c.commitments=[];c.behaviorId="conflict.affirmation-of-power";must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,c.id));s.engine["scoreConflict"](c);expect(c.support).toBe(5);expect(c.commitments).toHaveLength(0);
 }else if(id==="owner:42"){
  s.engine.state.shadowWarHasBegun=true;s.engine.state.shadowInfluence=8;const c=declareFirstOne(s);c.strengthAdjustments=[{id:"firstone-win",sourceInstanceId:s.host.id,amount:1,role:"support",sideSeat:HUMAN}];s.engine["scoreConflict"](c);expect(s.seat.influenceRating).toBe(51);expect(s.engine.state.shadowInfluence).toBe(7);expect(c.cardInstanceId).toBeNull();
 }else if(id==="owner:62"){
  expect(currentAbility(s.engine.state,s.subject,s.definition,"military",s.catalog)).toBe(13);const c=conflictFor(s.engine,s.host.id,"military");c.targetFactionSeat=NARN;const before=s.engine.state.babylon5Influence;s.engine["finalizeIsaDeclaration"](c);expect(s.engine.state.babylon5Influence).toBe(before-1);s.engine["finalizeIsaDeclaration"](c);expect(s.engine.state.babylon5Influence).toBe(before-1);
 }else if(id==="owner:63"){
  const before=s.engine.state.babylon5Influence;must(chooseAction(s.engine,HUMAN,`babylon-transfer:${s.subject.id}`));expect(s.seat.influenceRating).toBe(49);expect(s.engine.state.babylon5Influence).toBe(before+1);
 }else{
  const c=conflictFor(s.engine,s.host.id,"diplomacy");c.commitments=[];c.behaviorId="conflict.strange-bedfellows";must(chooseAction(s.engine,NARN,`tension-support:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="tension-fleet-support")must(play(s.engine,NARN,`${c.id}|${HUMAN}`));s.engine["scoreConflict"](c);expect(c.support).toBe(3);expect(s.subject.controllerSeat).toBe(HUMAN);
 }
 const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());expect(restored.project(HUMAN)).toEqual(s.engine.project(HUMAN));return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor};

function probeOutcomePeer(id:string,peer:CardDefinition){
 const s=outcomeSetup(id,id==="owner:62"&&peer.primaryType==="fleet");
 if(id==="owner:16"&&peer.primaryType==="character"){
  for(const card of Object.values(s.engine.state.instances))if(s.catalog.get(card.definitionId)?.primaryType==="character")card.rotated=true;
  const card=injectCard(s.engine,HUMAN,peer,"innerCircle");card.marks={};const ability=currentAbility(s.engine.state,card,peer,"diplomacy",s.catalog);s.subject.suppressed=true;const before=powerOf(s.seat,s.engine.state,s.catalog);s.subject.suppressed=false;expect(powerOf(s.seat,s.engine.state,s.catalog)-before).toBe(Math.floor(ability/10));
 }else if(id==="owner:42"&&peer.primaryType==="fleet"){
  const attacker=injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.cruiser")!,"support"),target=injectCard(s.engine,NARN,peer,"support");expect(s.engine["agendaFleetAttackBonus"](attacker,target)).toBe(["Shadow","Vorlon"].includes(peer.printedRace??"")?3:0);s.subject.suppressed=true;expect(s.engine["agendaFleetAttackBonus"](attacker,target)).toBe(0);
 }else if(id==="owner:62"&&peer.primaryType==="fleet"){
  otherBabylonFleets(s,2);injectCard(s.engine,NARN,peer,"support");expect(s.engine["canSponsor"](s.seat,s.subject)).toBe(peer.printedRace==="Babylon 5"||peer.subtypes.includes("Babylon 5"));
 }else if(peer.primaryType==="conflict"){
  const c=conflictFor(s.engine,s.host.id,"diplomacy"),effect=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict;c.behaviorId=peer.behaviorRefsByRuleset["published-original-v1"];c.commitments=[];c.type=effect?.conflictType??"diplomacy";c.targetFactionSeat=NARN;
  const ops=[...(effect?.onWin??[]),...(effect?.onLose??[]),...(effect?.winMarginOps?.ops??[])];
  if(id==="owner:114"){
   c.commitments=[{instanceId:s.subject.id,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"military",asAbility:"military"}];const base=s.definition.printedAbilities.military??0,hasGain=ops.some(op=>op.op==="gainBabylonInfluence"&&op.amount>0||op.op==="councilVote"&&[...op.spec.pass,...op.spec.fail,...(op.spec.always??[])].some(outcome=>outcome.kind==="babylon"&&outcome.amount>0));expect(currentAbility(s.engine.state,s.subject,s.definition,"military",s.catalog)).toBe(base+(hasGain?3:0));
  }else if(id==="owner:16"){
   const activated=getBehavior(s.definition.behaviorRefsByRuleset["published-original-v1"])!.agenda!.activated!;
   if(c.type!=="diplomacy")expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,activated,undefined,c.id)).toBe(false);
   else if(ops.some(op=>(op.op==="gainInfluence"||op.op==="transferInfluenceFromTarget")&&op.amount>0))expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,activated,undefined,c.id)).toBe(true);
  }else if(id==="owner:62"){
   const before=s.engine.state.babylon5Influence;s.engine["finalizeIsaDeclaration"](c);const penalty=c.type==="military"?1:0;expect(s.engine.state.babylon5Influence).toBe(before-penalty);expect(s.subject.ownerSeat).toBe(HUMAN);
  }
 }
}
