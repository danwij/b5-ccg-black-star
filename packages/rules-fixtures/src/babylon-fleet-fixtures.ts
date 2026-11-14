import {getBehavior} from "@b5/card-behaviors";
import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {isaPolicySetup,HUMAN,NARN,must,play,chooseAction,injectCard} from "./isa-policy-card-fixtures";
import {conflictFor} from "./passive-wave-fixtures";
export const babylonFleetBehaviors:Record<string,string>={"owner:61":"fleet.alliance-fleet","owner:708":"fleet.intervention-force","owner:1516":"fleet.the-white-star","owner:1624":"fleet.victory","owner:1685":"fleet.white-star-fleet"};
export const babylonFleetIds=Object.keys(babylonFleetBehaviors);
export function fleetSetup(id:string,zone:"hand"|"support"="support"){
 const s=isaPolicySetup("owner:1505");for(const [id,behavior]of Object.entries(babylonFleetBehaviors))s.catalog.set(id,{...s.catalog.get(id)!,behaviorRefsByRuleset:{"published-original-v1":behavior}});
 const definition=s.catalog.get(id)!,fleet=injectCard(s.engine,HUMAN,definition,zone);fleet.marks={};s.engine.state.shadowWarHasBegun=true;s.engine.state.everEnteredNames.push("The White Star");return {...s,definition,fleet};
}
export function rating(s:ReturnType<typeof fleetSetup>){return currentAbility(s.engine.state,s.engine.state.instances[s.fleet.id],s.definition,"military",s.catalog);}
export function attackFleet(s:ReturnType<typeof fleetSetup>,race="Shadow",damage=8){
 const definition={...s.catalog.get("fixture.narn.cruiser")!,id:"fixture.elder-opponent",printedRace:race,printedAbilities:{military:damage},behaviorRefsByRuleset:{"published-original-v1":"fixture.fleet.elder-resistance"}};s.catalog.set(definition.id,definition);const target=injectCard(s.engine,NARN,definition,"support");target.marks={strife:2};const conflict=conflictFor(s.engine,target.id,"military");must(chooseAction(s.engine,HUMAN,`attack:${s.fleet.id}:${target.id}:${conflict.id}`));return {target,conflict};
}
export function probeBabylonFleet(id:string,peer?:CardDefinition){
 if(peer)probeBabylonFleetPeer(id,peer);
 const s=fleetSetup(id,"hand");if(id==="owner:1516")s.host.marks.vorlon=2;
 must(chooseAction(s.engine,HUMAN,`sponsor:${s.fleet.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));expect(s.fleet.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(s.definition.printedCost);
 if(id==="owner:61"){
  const leader=peer?.primaryType==="character"?injectCard(s.engine,HUMAN,peer,"innerCircle"):s.host;leader.neutralized=false;leader.leaderOf=s.fleet.id;leader.marks={};const alreadyHasDestiny=(s.catalog.get(leader.definitionId)!.printedMarks.destiny??0)>0;const before=rating(s);leader.marks.destiny=1;expect(rating(s)).toBe(before+(alreadyHasDestiny?0:3));const withMark=rating(s);leader.marks.destiny=2;expect(rating(s)).toBe(withMark);
  s.engine.state.isa.members=[NARN];expect(s.engine["promptRangersTransfer"]()).toBe(true);must(play(s.engine,HUMAN,NARN));expect(s.fleet.controllerSeat).toBe(NARN);expect(s.fleet.ownerSeat).toBe(HUMAN);
 }else if(id==="owner:708"){
  const conflict=conflictFor(s.engine,s.host.id,"military");conflict.commitments=[];conflict.targetFactionSeat=NARN;conflict.behaviorId="conflict.affirmation-of-power";expect(s.engine["canParticipate"](s.fleet,conflict,"support")).toBe(false);expect(s.engine["cannotDeclareAttack"](s.fleet,conflict)).toBe(true);
 }else if(id==="owner:1516"){
  const target=injectCard(s.engine,HUMAN,peer?.primaryType==="fleet"?peer:s.catalog.get("fixture.human.cruiser")!,"support");target.marks={};const targetDef=s.catalog.get(target.definitionId)!,before=currentAbility(s.engine.state,target,targetDef,"military",s.catalog),amount=rating(s);
  must(chooseAction(s.engine,HUMAN,`activate:${s.fleet.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,target.id));expect(currentAbility(s.engine.state,target,targetDef,"military",s.catalog)).toBe(before+amount);s.engine["markNeutralized"](target);expect(s.fleet.neutralized).toBe(true);
 }else if(id==="owner:1624"){
  s.fleet.normalDamage=4;s.host.rotated=false;expect(s.engine["actionOptions"](HUMAN).some(o=>o.id===`isa-repair:${s.fleet.id}`)).toBe(true);must(chooseAction(s.engine,HUMAN,`isa-repair:${s.fleet.id}`));must(play(s.engine,HUMAN,"2"));expect(s.fleet.normalDamage).toBe(2);expect(s.host.rotated).toBe(true);
 }else{
  const {target}=attackFleet(s);expect(target.neutralized).toBe(true);expect(target.severeDamage).toBe(6);expect(s.fleet.normalDamage).toBe(6);expect(s.fleet.marks.strife??0).toBe(0);
 }
 const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());expect(restored.project(HUMAN)).toEqual(s.engine.project(HUMAN));return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor};

function probeBabylonFleetPeer(id:string,peer:CardDefinition){
 const s=fleetSetup(id),card=injectCard(s.engine,NARN,peer,peer.primaryType==="agenda"?"agenda":"support");card.marks={};
 if(peer.primaryType==="fleet"){
  if(id==="owner:1685"){
   s.engine.state.attackContext={attackerId:s.fleet.id,targetId:card.id,conflictId:"matrix"};const elder=["Shadow","Vorlon"].includes(peer.printedRace??"");expect(s.engine["markTotal"](s.fleet,"strife")).toBe(elder?1:0);s.engine.state.attackContext=null;expect(s.engine["markTotal"](s.fleet,"strife")).toBe(0);
  }else if(id==="owner:1624")expect(s.engine["dynamicAttackResistance"](s.fleet,true,card)).toBe(["Drakh","Shadow","Vorlon"].includes(peer.printedRace??"")?3:0);
 }else if(peer.primaryType==="enhancement" && id==="owner:1516"){
  card.controllerSeat=HUMAN;expect(s.engine["enhancementAttachmentLegal"](card,s.fleet)).toBe(false);
 }else if(peer.primaryType==="character" && id==="owner:1624"){
  s.fleet.normalDamage=3;s.host.zone="discard";card.controllerSeat=HUMAN;expect(s.engine["canIsaAmbassadorRepair"](HUMAN,s.fleet)).toBe(false);
 }else if(peer.primaryType==="location" && id==="owner:708"){
  const c=conflictFor(s.engine,s.host.id,"military");c.commitments=[];c.targetLocationId=card.id;expect(s.engine["mandatoryOppositionConflicts"](s.fleet).map(c=>c.id)).toContain(c.id);
 }else if(peer.primaryType==="conflict"){
  const c=conflictFor(s.engine,s.host.id,"military"),behavior=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict;c.commitments=[];c.cardInstanceId=card.id;c.behaviorId=peer.behaviorRefsByRuleset["published-original-v1"];c.targetFactionSeat=NARN;c.war=behavior?.war??false;
  if(id==="owner:1624")expect(s.engine["elderRestrictedConflict"](c)).toBe(Boolean(behavior?.requireDrakhFaction || behavior?.requireFactionMarks && ["shadow","vorlon"].includes(behavior.requireFactionMarks.mark) && behavior.requireFactionMarks.amount>0 || (peer.printedVorlonRequirement??0)>0 || peer.raceRestricted&&peer.printedRace==="Drakh"));
  else if(id==="owner:708"){
   const losses=[...(behavior?.onWin??[]),...(behavior?.onLose??[]),...(behavior?.winMarginOps?.ops??[])].some(op=>["loseInfluence","transferInfluence","transferInfluenceFromTarget","loseInfluenceExceptActor","initiatorLoseInfluence","initiatorLoseInfluenceIfSupportZero","loseInfluencePerFactionMarks","loseInfluencePerFactionDoomMarks"].includes(op.op));
   const wrongRace=behavior?.participationRequireInitiatorRace && s.engine["race"](s.fleet)!==s.engine.state.factions.find(f=>f.seatId===c.initiatorSeat)!.race;
   expect(s.engine["cannotDeclareAttack"](s.fleet,c)).toBe(Boolean(wrongRace||losses||c.war||behavior?.rewardNonLeadingSidesLoseInfluence||behavior?.exchangeOutcomeInfluence));
  }
 }
}
