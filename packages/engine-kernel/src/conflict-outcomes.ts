import {getBehavior,type EffectOp} from "@b5/card-behaviors";
import type {ConflictState,MatchState} from "./model";
type ResultConflict=Pick<ConflictState,"behaviorId"|"declarationBlankedAtReveal">;
/** Printed result capability, independent of the currently winning side or current support. */
export function conflictResultOps(conflict:ResultConflict):EffectOp[]{
 if(conflict.declarationBlankedAtReveal)return [];
 const behavior=getBehavior(conflict.behaviorId)?.conflict;
 return [...(behavior?.onWin??[]),...(behavior?.onLose??[]),...(behavior?.winMarginOps?.ops??[])];
}
export function conflictCanRewardFaction(state:MatchState,conflict:ConflictState,seatId:string):boolean{
 if(conflict.declarationBlankedAtReveal)return false;
 const behavior=getBehavior(conflict.behaviorId)?.conflict;
 if(behavior?.lateConflictKind==="machine")return true;
 if((behavior?.racialFleetSkirmish || behavior?.limitedStrike || behavior?.knowledgePowerChoice) && seatId===conflict.initiatorSeat)return true;
 if(behavior?.gunboatDiplomacy && (seatId===conflict.initiatorSeat || state.factions.find(f=>f.seatId===seatId)?.race===(conflict.targetRace??state.factions.find(f=>f.seatId===conflict.targetFactionSeat)?.race) && (!state.civilWarRaces.includes(state.factions.find(f=>f.seatId===seatId)!.race)||seatId===conflict.targetFactionSeat)))return true;
 if(behavior?.targetedResolution==="serendipity" && seatId===conflict.initiatorSeat)return true;
 if(behavior?.elderTargetReward && behavior.elderTargetReward.gain>0 && seatId===conflict.initiatorSeat)return true;
 if(behavior?.rewardUniqueLeadingSideInfluence && behavior.rewardUniqueLeadingSideInfluence>0 || behavior?.rewardSupportExtremes && behavior.rewardSupportExtremes.gain>0)return true;
 const targetCard=state.instances[conflict.targetCardId??conflict.targetLocationId??""],target=conflict.targetFactionSeat??(!targetCard?.uncontrolledGlobal?targetCard?.controllerSeat:undefined),actor=conflict.initiatorSeat;
 if((behavior?.exchangeOutcomeInfluence || behavior?.racialTreaty==="alliance") && (seatId===actor || seatId===target))return true;
 if(conflict.war && !conflict.targetLocationId && target && seatId===actor)return true;
 if(behavior?.verdict && seatId===actor)return true;
 if(behavior?.verdict==="saber-rattling" && seatId===target)return true;
 return conflictResultOps(conflict).some(op=>{
  if((op.op==="gainInfluence" || op.op==="gainInfluenceIfRatingBelow" || op.op==="transferInfluenceFromTarget") && op.amount>0)return seatId===actor;
  if(op.op==="transferInfluence" && op.amount>0)return seatId===(target??state.factions.find(f=>f.seatId!==actor&&!f.eliminated)?.seatId);
  if(op.op==="gainInfluenceOtherFactionsOfTargetRace" && op.amount>0)return seatId!==target && state.factions.find(f=>f.seatId===seatId)?.race===state.factions.find(f=>f.seatId===target)?.race;
  if(op.op==="councilVote")return [...op.spec.pass,...op.spec.fail,...(op.spec.always??[])].some(outcome=>(outcome.kind==="actorInfluence"&&seatId===actor || outcome.kind==="targetInfluence"&&seatId===target) && typeof outcome.amount==="number" && outcome.amount>0);
  return false;
 });
}
export function conflictCanChangeBabylon(conflict:ResultConflict,direction:"gain"|"lose"):boolean{
 const policy=getBehavior(conflict.behaviorId)?.conflict;
 if(!conflict.declarationBlankedAtReveal&&(direction==="lose"&&policy?.lateConflictKind==="raid"||direction==="gain"&&policy?.lateConflictKind==="machine"))return true;
 if(!conflict.declarationBlankedAtReveal&&direction==="lose"&&["attack-babylon","fusion"].includes(policy?.cosmicOutcome??""))return true;if(!conflict.declarationBlankedAtReveal && direction==="lose" && policy?.targetedResolution==="dogfight")return true;if(!conflict.declarationBlankedAtReveal && direction==="lose" && (policy?.limitedStrike || policy?.gunboatDiplomacy))return true;
 if(!conflict.declarationBlankedAtReveal && direction==="lose" && (getBehavior(conflict.behaviorId)?.conflict?.loseBabylonInfluencePerWinMargin??0)>0)return true;
 return conflictResultOps(conflict).some(op=>{
  if(op.op==="gainBabylonInfluence")return direction==="gain"&&op.amount>0;
  if(op.op==="loseBabylonInfluence")return direction==="lose"&&op.amount>0;
  if(op.op==="councilVote")return [...op.spec.pass,...op.spec.fail,...(op.spec.always??[])].some(outcome=>outcome.kind==="babylon"&&(direction==="gain"?outcome.amount>0:outcome.amount<0));
  return false;
 });
}
export function conflictCanLowerTensions(conflict:ResultConflict):boolean{
 return conflictResultOps(conflict).some(op=>{
  if(op.op==="halveMutualTensionWithTarget")return true;
  if(op.op==="adjustTension"||op.op==="adjustTensionFromTargetRace"||op.op==="adjustTensionBetweenFactions"||op.op==="adjustMutualTensionWithRace")return op.amount<0;
  if(op.op==="councilVote")return [...op.spec.pass,...op.spec.fail,...(op.spec.always??[])].some(outcome=>outcome.kind==="tensions"&&outcome.amount<0);
  return false;
 });
}

export function conflictCanRaiseTensions(conflict:ResultConflict&{war?:boolean}):boolean{
 if(conflict.declarationBlankedAtReveal)return false;
 if(conflict.war)return true;
 const behavior=getBehavior(conflict.behaviorId)?.conflict;
  if(behavior?.lateConflictKind==="mercy"||behavior?.lateConflictKind==="raid")return true;
 if(behavior?.racialFleetSkirmish || behavior?.verdict==="saber-rattling" || behavior?.offerTargetTension || behavior?.onInitiateMutualTensionWar)return true;
  return conflictResultOps(conflict).some(op=>{
  if(op.op==="raiseIncomingTensions")return true;
  if(op.op==="adjustTension"||op.op==="adjustTensionFromTargetRace"||op.op==="adjustTensionBetweenFactions"||op.op==="adjustMutualTensionWithRace"||op.op==="adjustAllTensions")return op.amount>0;
  if(op.op==="councilVote")return [...op.spec.pass,...op.spec.fail,...(op.spec.always??[])].some(outcome=>outcome.kind==="tensions"&&outcome.amount>0);
  return false;
 });
}
