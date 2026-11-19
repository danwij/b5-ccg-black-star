import type {MatchCommand,SeatObservation} from "@b5/rules-api";
import {validateMonitoredTerms} from "./monitored-contracts";

/** Initial conservative negotiation policy: future liabilities are not priced from today's strength. */
export function monitoredNegotiationReply(view:SeatObservation):MatchCommand|undefined {
  const projection=view.monitoredDeals;if(!projection)return;
  for(const draft of projection.drafts){
    if(!draft.audience.includes(view.recipient)||!draft.terms.parties.includes(view.recipient)||draft.authorSeat===view.recipient||draft.acceptedBy.includes(view.recipient))continue;
    const context=projection.contexts.find(context=>context.id===draft.contextId);
    if(!context||!["drafting","reversed"].includes(context.status))continue;
    const liable=draft.terms.clauses.some(clause=>clause.obligatedSeat===view.recipient);
    const valid=projection.authoring&&context.expiresTurn===projection.authoring.clock.turn&&validateMonitoredTerms(draft.terms,projection.authoring,{contexts:[],drafts:[],contracts:projection.contracts,processedEventIds:[]}).length===0;
    if(!liable&&valid&&(!projection.acceptanceOpen||context.status==="reversed"))continue;
    const args=liable||!valid?{op:"reject",contextId:draft.contextId,expectedRevision:draft.revision}:{op:"accept",contextId:draft.contextId,revision:draft.revision,fingerprint:draft.fingerprint};
    return {matchId:view.manifest.manifestHash,commandId:`monitored-controller-${view.recipient}-${view.version}-${draft.contextId}-${draft.revision}`,expectedVersion:view.version,kind:"monitoredDeal",args};
  }
}

/** Explicit native choices keep authoring optional and prevent a cancel/retry controller loop. */
export function monitoredControllerChoice(view:SeatObservation):MatchCommand|undefined {
  const decision=view.pending?.decision;if(!decision||decision.chooserSeat!==view.recipient)return;
  const option=decision.monitoredOpening?"no":view.monitoredDeals?.warning?.actor===view.recipient?"confirm":undefined;
  if(!option||!decision.options.some(candidate=>candidate.id===option))return;
  return {matchId:view.manifest.manifestHash,commandId:`monitored-choice-${view.recipient}-${view.version}`,expectedVersion:view.version,kind:"submitChoice",args:{decisionId:decision.decisionId,optionIds:[option]}};
}
