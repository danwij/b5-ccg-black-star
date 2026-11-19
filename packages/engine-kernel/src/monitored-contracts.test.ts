import {describe,expect,it} from "vitest";
import type {MonitoredAction,MonitoredClause,MonitoredContext,MonitoredDealState,MonitoredEvent,MonitoredFacts,MonitoredTerms} from "../../rules-api/src/monitored-deal";
import {acceptMonitoredDraft,activeMonitoredClauses,assessMonitoredAction,closeMonitoredContext,confirmMonitoredBreach,createMonitoredContext,emptyMonitoredState,monitoredFingerprint,observeMonitoredEvent,reviseMonitoredDraft,setMonitoredSourceReversed,validateMonitoredTerms} from "./monitored-contracts";
const A="human",B="narn",C="minbari";
function facts(turn=3,sequence=10):MonitoredFacts {
  return {clock:{turn,sequence,phase:"action"},activeSeats:[A,B,C],entries:[
    {id:"speaker",generation:1,controllerSeat:A,type:"character",public:true,inPlay:true},
    {id:"agenda",generation:2,controllerSeat:B,type:"agenda",public:true,inPlay:true}],
    conflicts:[{id:"c1",initiatorSeat:B,type:"diplomacy",targetSeats:[A],status:"initiated",initiatedTurn:turn,initiatedSequence:1},
      {id:"c2",initiatorSeat:B,type:"untyped",targetSeats:[A],status:"initiated",initiatedTurn:turn,initiatedSequence:2}],
    ballots:[{id:"ballot",open:true,optionIds:["yes","no"],entitlements:[{id:"foreign-ballot",seat:B,controllerSeat:A,votes:3,remainingVotes:3},{id:"own-ballot",seat:A,controllerSeat:A,votes:1,remainingVotes:1}]}]};
}
function context():MonitoredContext {
  return {id:"ctx",proposerSeat:A,status:"available",createdAt:facts().clock,expiresTurn:3,
    source:{sourceId:"event",sourceGeneration:1,sourcePlayId:"play1",monitor:{id:"monitor",generation:1},rotationSequence:1}};
}
function base(id="clause") {return {id,obligatedSeat:A,beneficiarySeat:B,until:{kind:"turn" as const,turn:5}};}
function terms(clauses:MonitoredClause[]):MonitoredTerms {return {parties:[A,B],clauses};}
function accepted(clauses:MonitoredClause[]):MonitoredDealState {
  let state=createMonitoredContext(emptyMonitoredState(),context()).state;
  state=reviseMonitoredDraft(state,A,"ctx",terms(clauses),facts()).state;
  const draft=state.drafts[0];
  state=acceptMonitoredDraft(state,A,"ctx",draft.revision,draft.fingerprint,facts()).state;
  return acceptMonitoredDraft(state,B,"ctx",draft.revision,draft.fingerprint,facts()).state;
}
function support(id="support",minimum=6):Extract<MonitoredClause,{kind:"support"}> {
  return {...base(id),kind:"support",conflict:{kind:"exact",conflictId:"c1"},minimum,existingContributions:true};
}
function event(kind:MonitoredEvent["kind"],rest:Record<string,unknown>={},sequence=20,turn=3):MonitoredEvent {
  return {id:`${kind}-${sequence}`,kind,at:{turn,sequence,phase:kind==="support-evaluated"?"resolution":"action"},...rest} as MonitoredEvent;
}
const attack:MonitoredAction={actor:A,actionFaction:C,physicalController:B,origin:"voluntary",intentId:"attack:one",kind:"attack",targetType:"character",targetController:B,target:{id:"victim",generation:1}};

describe("owner Monitored structured-policy reducer",()=>{
 it("requires both parties to accept the same exact revision and retains private draft audience",()=>{
  let state=createMonitoredContext(emptyMonitoredState(),context()).state;
  state=reviseMonitoredDraft(state,A,"ctx",terms([{...base(),kind:"no-character-attack"}]),facts()).state;
  const first=state.drafts[0];
  state=acceptMonitoredDraft(state,A,"ctx",first.revision,first.fingerprint,facts()).state;
  expect(state.contracts).toEqual([]);expect(state.drafts[0].audience).toEqual([A,B]);
  const revised=reviseMonitoredDraft(state,B,"ctx",terms([{...base(),kind:"no-fleet-attack"}]),facts(),1).state;
  expect(revised.drafts[0].acceptedBy).toEqual([]);
  expect(()=>acceptMonitoredDraft(revised,A,"ctx",1,first.fingerprint,facts())).toThrow("stale");
  const draft=revised.drafts[0];
  state=acceptMonitoredDraft(revised,A,"ctx",draft.revision,draft.fingerprint,facts()).state;
  state=acceptMonitoredDraft(state,B,"ctx",draft.revision,draft.fingerprint,facts()).state;
  expect(state.contracts[0].audience).toBe("public");expect(state.drafts).toEqual([]);
 });
 it("suspends and restores the exact private revision and partial acceptance in the same Action Round",()=>{
  let state=createMonitoredContext(emptyMonitoredState(),context()).state;
  state=reviseMonitoredDraft(state,A,"ctx",terms([{...base(),kind:"no-war"}]),facts()).state;
  const draft=state.drafts[0];
  state=acceptMonitoredDraft(state,A,"ctx",draft.revision,draft.fingerprint,facts()).state;
  const expected=structuredClone(state.drafts[0]);
  state=setMonitoredSourceReversed(state,"play1",true,facts()).state;
  expect(state.contexts[0]).toMatchObject({status:"reversed",reversedFrom:"drafting"});
  expect(state.drafts[0]).toEqual(expected);
  expect(()=>acceptMonitoredDraft(state,B,"ctx",draft.revision,draft.fingerprint,facts())).toThrow();
  state=setMonitoredSourceReversed(state,"play1",false,facts(3,11)).state;
  expect(state.drafts[0]).toEqual(expected);
  expect(state.contexts[0].status).toBe("drafting");
  state=acceptMonitoredDraft(state,B,"ctx",draft.revision,draft.fingerprint,facts()).state;
  expect(state.contracts).toHaveLength(1);
 });
 it.each(["rejected","abandoned"])("permits %s during suspension and never resurrects that consent",reason=>{
  let state=createMonitoredContext(emptyMonitoredState(),context()).state;
  state=reviseMonitoredDraft(state,A,"ctx",terms([{...base(),kind:"no-war"}]),facts()).state;
  state=setMonitoredSourceReversed(state,"play1",true,facts()).state;
  state=closeMonitoredContext(state,B,"ctx",reason).state;
  state=setMonitoredSourceReversed(state,"play1",false,facts()).state;
  expect(state.contexts[0].status).toBe("closed");expect(state.drafts).toEqual([]);
 });
 it("does not revive unused source authority after Action Round expiry or No",()=>{
  const original=createMonitoredContext(emptyMonitoredState(),context()).state;
  let state=setMonitoredSourceReversed(original,"play1",true,facts()).state;
  state=observeMonitoredEvent(state,event("action-round-closed"),facts()).state;
  state=setMonitoredSourceReversed(state,"play1",false,facts()).state;
  expect(state.contexts[0].status).toBe("closed");
  state=closeMonitoredContext(original,A,"ctx","declined").state;
  state=setMonitoredSourceReversed(state,"play1",true,facts()).state;
  state=setMonitoredSourceReversed(state,"play1",false,facts()).state;
  expect(state.contexts[0].status).toBe("closed");
 });
 it("does not mutate drafts/state on unauthorized, forged or stale commands",()=>{
  const state=createMonitoredContext(emptyMonitoredState(),context()).state,before=structuredClone(state);
  expect(()=>reviseMonitoredDraft(state,C,"ctx",terms([{...base(),kind:"no-war"}]),facts())).toThrow();
  expect(()=>createMonitoredContext(state,context())).toThrow();
  expect(()=>reviseMonitoredDraft(state,A,"ctx",terms([{...base(),kind:"no-war"}]),facts(4))).toThrow("expired");
  expect(state).toEqual(before);
 });
 it("closes No/reject/unused authorization without an influence refund or contract",()=>{
  const state=createMonitoredContext(emptyMonitoredState(),context()).state;
  const declined=closeMonitoredContext(state,A,"ctx","declined");
  expect(declined.state.contexts[0].status).toBe("closed");expect(declined.effects.every(e=>e.kind==="context-closed")).toBe(true);
  const ended=observeMonitoredEvent(state,event("action-round-closed"),facts());
  expect(ended.state.contexts[0].status).toBe("closed");expect(ended.state.contracts).toEqual([]);
 });
 it("supports all five independent prohibition families and directs by actor",()=>{
  const pairs:Array<[MonitoredClause,MonitoredAction]>=[
   [{...base(),kind:"no-character-attack"},attack],
   [{...base(),kind:"no-fleet-attack"},{...attack,targetType:"fleet"}],
   [{...base(),kind:"no-opposition"},{actor:A,origin:"voluntary",intentId:"opp",kind:"oppose",conflictId:"c1",initiatorSeat:B}],
   [{...base(),kind:"no-war"},{actor:A,origin:"voluntary",intentId:"war",kind:"war",affectedSeats:[B,C]}],
   [{...base(),kind:"no-targeted-conflict",types:["untyped"]},{actor:A,origin:"voluntary",intentId:"cf",kind:"initiate-conflict",type:"untyped",targetSeats:[C,B]}]
  ];
  for(const [clause,action] of pairs){
   const state=accepted([clause]),before=structuredClone(state);
   expect(assessMonitoredAction(state,action,facts()).kind).toBe("requires-confirmation");
   expect(assessMonitoredAction(state,{...action,actor:C},facts())).toEqual({kind:"allow"});
   expect(assessMonitoredAction(state,{...action,origin:"mandatory"},facts())).toEqual({kind:"allow"});
   expect(assessMonitoredAction(state,{...action,origin:"reversal"},facts())).toEqual({kind:"allow"});
   expect(state).toEqual(before);
  }
 });
 it("warning/cancel does not spend; confirmed breach loses once and ends both future duties",()=>{
  const state=accepted([{...base(),kind:"no-character-attack"},{...base("other"),obligatedSeat:B,beneficiarySeat:A,kind:"no-war"}]);
  const before=structuredClone(state),warning=assessMonitoredAction(state,attack,facts());
  expect(state).toEqual(before);if(warning.kind!=="requires-confirmation")throw new Error("warning missing");
  const confirmed=confirmMonitoredBreach(state,attack,warning.key,facts(3,11));
  expect(confirmed.effects.filter(e=>e.kind==="influence-loss")).toHaveLength(1);
  expect(confirmed.state.contracts[0].progress.every(p=>p.status==="ended")).toBe(true);
  expect(assessMonitoredAction(confirmed.state,attack,facts())).toEqual({kind:"allow"});
  expect(()=>confirmMonitoredBreach(confirmed.state,attack,warning.key,facts())).toThrow("stale");
 });
 it("does not conflate reused clause IDs belonging to independent monitored deals",()=>{
  const clause:MonitoredClause={...base("clause-1"),kind:"commit",entry:{id:"speaker",generation:1},conflict:{kind:"exact",conflictId:"c1"}};
  let state=accepted([clause]);
  const second={...context(),id:"ctx2",source:{...context().source,sourcePlayId:"play2"}};
  state=createMonitoredContext(state,second).state;
  state=reviseMonitoredDraft(state,A,"ctx2",terms([{...clause,conflict:{kind:"exact",conflictId:"c2"}}]),facts()).state;
  const draft=state.drafts[0];state=acceptMonitoredDraft(state,A,"ctx2",draft.revision,draft.fingerprint,facts()).state;
  state=acceptMonitoredDraft(state,B,"ctx2",draft.revision,draft.fingerprint,facts()).state;
  const assessment=assessMonitoredAction(state,{actor:A,origin:"voluntary",intentId:"close",kind:"close-action-round",unfulfilledDuties:[{contractId:state.contracts[0].id,clauseId:"clause-1"}]},facts());
  expect(assessment.kind).toBe("requires-confirmation");
  if(assessment.kind==="requires-confirmation")expect(assessment.matches).toEqual([{contractId:state.contracts[0].id,clauseIds:["clause-1"]}]);
 });
 it("confirms across transport sequence changes but rejects changed turn or native intent",()=>{
  const state=accepted([{...base(),kind:"no-character-attack"}]),warning=assessMonitoredAction(state,attack,facts());
  if(warning.kind!=="requires-confirmation")throw new Error("warning missing");
  expect(()=>confirmMonitoredBreach(state,attack,warning.key,facts(3,999))).not.toThrow();
  expect(()=>confirmMonitoredBreach(state,attack,warning.key,facts(4))).toThrow("stale");
  expect(()=>confirmMonitoredBreach(state,{...attack,intentId:"different"},warning.key,facts())).toThrow("stale");
 });
 it("measures only actual own live resolution contributions, not another seat or acceptance strength",()=>{
  const state=accepted([support(),{...base("keep"),kind:"no-war"}]);
  const result=observeMonitoredEvent(state,event("support-evaluated",{conflictId:"c1",contributions:[{seat:A,amount:4,committedAtSequence:1},{seat:B,amount:20,committedAtSequence:1}]}),facts());
  expect(result.state.contracts[0].progress[0].status).toBe("impossible");
  expect(result.effects.filter(e=>e.kind==="influence-loss")).toHaveLength(1);
  expect(result.state.contracts[0].status).toBe("active");
  const restored=observeMonitoredEvent(state,event("support-evaluated",{conflictId:"c1",contributions:[{seat:A,amount:6,committedAtSequence:1}]}),facts());
  expect(restored.state.contracts[0].progress[0].status).toBe("fulfilled");
 });
 it("shares one penalty budget across inability and a later voluntary breach",()=>{
  let state=accepted([support(),{...base("pact"),kind:"no-character-attack"}]);
  const first=observeMonitoredEvent(state,event("support-evaluated",{conflictId:"c1",contributions:[]}),facts());
  state=first.state;const warning=assessMonitoredAction(state,attack,facts());
  if(warning.kind!=="requires-confirmation")throw new Error("warning missing");
  const breach=confirmMonitoredBreach(state,attack,warning.key,facts());
  expect(breach.effects.filter(e=>e.kind==="influence-loss")).toEqual([]);
  expect(breach.state.contracts[0].penalties).toHaveLength(1);expect(breach.state.contracts[0].status).toBe("ended");
 });
 it("does not multiply loss by clauses, repeated checkpoints or snapshot replay",()=>{
  const state=accepted([support("one"),support("two")]),e=event("support-evaluated",{conflictId:"c1",contributions:[]});
  const first=observeMonitoredEvent(state,e,facts());
  expect(first.effects.filter(e=>e.kind==="influence-loss")).toHaveLength(1);
  expect(observeMonitoredEvent(first.state,e,facts()).effects).toEqual([]);
  expect(observeMonitoredEvent(structuredClone(state),e,facts())).toEqual(first);
 });
 it("allows nonexclusive shared support credit and respects explicit existing/new policy",()=>{
  const clauses=[support("one"),support("two"),{...support("new"),existingContributions:false}];
  const result=observeMonitoredEvent(accepted(clauses),event("support-evaluated",{conflictId:"c1",contributions:[{seat:A,amount:6,committedAtSequence:2}]}),facts());
  expect(result.state.contracts[0].progress.map(p=>p.status)).toEqual(["fulfilled","fulfilled","impossible"]);
 });
 it("freezes the first matching next conflict and cancellation does not bind the next one",()=>{
  const clause:MonitoredClause={...support(),conflict:{kind:"next",initiatorSeat:B,types:["diplomacy"]}};
  let state=accepted([clause,{...base("pact"),kind:"no-war"}]);
  const first={...facts().conflicts[0],id:"first",initiatedSequence:20};
  state=observeMonitoredEvent(state,event("conflict-initiated",{conflict:first}),facts()).state;
  const canceled=observeMonitoredEvent(state,event("conflict-canceled",{conflictId:"first"},21),facts());
  expect(canceled.effects.filter(e=>e.kind==="influence-loss")).toEqual([]);
  state=observeMonitoredEvent(canceled.state,event("conflict-initiated",{conflict:{...first,id:"second"}},22),facts()).state;
  expect(state.contracts[0].progress[0]).toMatchObject({selectedConflictId:"first",status:"ended"});
 });
 it("materializes only one recurring period even for a huge negotiated duration",()=>{
  const clause:MonitoredClause={...support(),until:{kind:"match"},conflict:{kind:"next",initiatorSeat:B},recurrence:{firstTurn:3,periods:1_000_000}};
  let state=accepted([clause]);
  const empty=observeMonitoredEvent(state,event("turn-ended",{},20),facts());
  expect(empty.effects.filter(e=>e.kind==="influence-loss")).toEqual([]);
  state=observeMonitoredEvent(empty.state,event("turn-started",{},21,4),facts(4)).state;
  expect(state.contracts[0].progress).toHaveLength(1);expect(state.contracts[0].progress[0]).toMatchObject({period:1,status:"due"});
  expect(JSON.parse(JSON.stringify(state))).toEqual(state);
 });
 it("rejects unsupported recurring fixed objects while retaining freely chosen next-selector counts",()=>{
  expect(validateMonitoredTerms(terms([{...support(),recurrence:{firstTurn:3,periods:2}}]),facts()).length).toBeGreaterThan(0);
  const ballot:MonitoredClause={...base(),kind:"vote",ballotId:"ballot",entitlementIds:["foreign-ballot"],optionId:"yes",votes:1,recurrence:{firstTurn:3,periods:2}};
  expect(validateMonitoredTerms(terms([ballot]),facts()).length).toBeGreaterThan(0);
  expect(validateMonitoredTerms(terms([{...ballot,recurrence:{firstTurn:3,periods:1}}]),facts())).toEqual([]);
  expect(validateMonitoredTerms(terms([{...support(),until:{kind:"match"},conflict:{kind:"next",initiatorSeat:B},recurrence:{firstTurn:3,periods:5000000}}]),facts())).toEqual([]);
 });
 it("entry-bounded expiry ends a lazy recurring contract without waiting for future periods",()=>{
  const clause:MonitoredClause={...support(),until:{kind:"entry-leaves",entry:{id:"agenda",generation:2}},conflict:{kind:"next",initiatorSeat:B},recurrence:{firstTurn:3,periods:1000000}};
  const result=observeMonitoredEvent(accepted([clause]),event("entry-left",{entry:{id:"agenda",generation:2}}),facts());
  expect(result.state.contracts[0].status).toBe("ended");
  expect(result.effects.filter(effect=>effect.kind==="influence-loss")).toEqual([]);
 });
 it("fulfills exact card commitment as an action, regardless of later source departure",()=>{
  let state=accepted([{...base(),kind:"commit",entry:{id:"speaker",generation:1},conflict:{kind:"exact",conflictId:"c1"}}]);
  state=observeMonitoredEvent(state,event("committed",{actor:A,entry:{id:"speaker",generation:1},conflictId:"c1",role:"support",actionId:"source-action"}),facts()).state;
  const gone=observeMonitoredEvent(state,event("entry-left",{entry:{id:"speaker",generation:1}},21),facts());
  expect(gone.state.contracts[0].fulfillments).toHaveLength(1);expect(gone.effects.filter(e=>e.kind==="influence-loss")).toEqual([]);
 });
 it("permits sequential exact action promises for the same entry without inventing a ready or Multiple grant",()=>{
  const clauses:MonitoredClause[]=[
    {...base("one"),kind:"commit",entry:{id:"speaker",generation:1},conflict:{kind:"exact",conflictId:"c1"}},
    {...base("two"),kind:"commit",entry:{id:"speaker",generation:1},conflict:{kind:"exact",conflictId:"c2"}}
  ];
  expect(validateMonitoredTerms(terms(clauses),facts())).toEqual([]);
  let state=accepted(clauses);
  state=observeMonitoredEvent(state,event("committed",{actor:A,entry:{id:"speaker",generation:1},conflictId:"c1",role:"support",actionId:"first"}),facts()).state;
  expect(state.contracts[0].progress.map(p=>p.status)).toEqual(["fulfilled","due"]);
  // The adapter may emit this only after a separate native legal ready/grant.
  state=observeMonitoredEvent(state,event("committed",{actor:A,entry:{id:"speaker",generation:1},conflictId:"c2",role:"support",actionId:"second"},21),facts()).state;
  expect(state.contracts[0].progress.map(p=>p.status)).toEqual(["fulfilled","fulfilled"]);
 });
 it("does not substitute a returned entry or fake an action before acceptance",()=>{
  const state=accepted([{...base(),kind:"commit",entry:{id:"speaker",generation:1},conflict:{kind:"exact",conflictId:"c1"}}]);
  const wrong=observeMonitoredEvent(state,event("committed",{actor:A,entry:{id:"speaker",generation:2},conflictId:"c1",role:"support",actionId:"wrong"}),facts());
  expect(wrong.state.contracts[0].fulfillments).toEqual([]);
  const close=observeMonitoredEvent(wrong.state,event("action-round-closed",{},21),facts());
  expect(close.effects.some(e=>e.kind==="influence-loss")).toBe(true);
 });
 it("binds legal proxy-controlled ballot units and exact weight, without granting votes",()=>{
  const clause:MonitoredClause={...base(),kind:"vote",ballotId:"ballot",entitlementIds:["foreign-ballot"],optionId:"yes",votes:3};
  expect(validateMonitoredTerms(terms([clause]),facts())).toEqual([]);
  const result=observeMonitoredEvent(accepted([clause]),event("vote-cast",{actor:A,ballotId:"ballot",entitlementId:"foreign-ballot",optionId:"yes",votes:3}),facts());
  expect(result.state.contracts[0].progress[0].status).toBe("fulfilled");
  const foreign=facts();foreign.ballots[0].entitlements[0].controllerSeat=B;
  expect(validateMonitoredTerms(terms([clause]),foreign).length).toBeGreaterThan(0);
  expect(validateMonitoredTerms(terms([{...clause,votes:4}]),facts()).length).toBeGreaterThan(0);
  const abstention=facts();abstention.ballots[0].entitlements[0].optionIds=["abstain"];
  expect(validateMonitoredTerms(terms([clause]),abstention).length).toBeGreaterThan(0);
 });
 it("measures the remaining whole ballot units separately for overlapping numeric promises",()=>{
  const f=facts();f.ballots[0].entitlements.push({id:"third",seat:C,controllerSeat:A,votes:4,remainingVotes:4});
  const small:MonitoredClause={...base("small"),kind:"vote",ballotId:"ballot",entitlementIds:["foreign-ballot","own-ballot"],optionId:"yes",votes:3};
  const large:MonitoredClause={...small,id:"large",entitlementIds:["foreign-ballot","third"]};
  let state=createMonitoredContext(emptyMonitoredState(),context()).state;
  state=reviseMonitoredDraft(state,A,"ctx",terms([small,large]),f).state;
  const draft=state.drafts[0];
  state=acceptMonitoredDraft(state,A,"ctx",draft.revision,draft.fingerprint,f).state;
  state=acceptMonitoredDraft(state,B,"ctx",draft.revision,draft.fingerprint,f).state;
  const assessment=assessMonitoredAction(state,{actor:A,origin:"voluntary",intentId:"cast",kind:"cast-vote",ballotId:"ballot",entitlementId:"foreign-ballot",optionId:"no",votes:3,remainingVotes:3},f);
  expect(assessment.kind).toBe("requires-confirmation");
  if(assessment.kind==="requires-confirmation")expect(assessment.matches[0].clauseIds).toEqual(["small"]);
 });
 it("all-votes follows exact native whole-unit casts when weights change; numeric promises keep their count",()=>{
  const clause:MonitoredClause={...base(),kind:"vote",ballotId:"ballot",entitlementIds:["foreign-ballot"],optionId:"yes",votes:"all"};
  const cast=event("vote-cast",{actor:A,ballotId:"ballot",entitlementId:"foreign-ballot",optionId:"yes",votes:2});
  const all=observeMonitoredEvent(accepted([clause]),cast,facts());
  expect(all.state.contracts[0].progress[0].status).toBe("fulfilled");
  const numeric=observeMonitoredEvent(accepted([{...clause,votes:3}]),cast,facts());
  expect(numeric.state.contracts[0].progress[0].status).toBe("due");
 });
 it("preserves conditional activation independent of authored clause order",()=>{
  const dependent:MonitoredClause={...base("dependent"),kind:"no-character-attack",condition:{kind:"clause-fulfilled",clauseId:"support"}};
  for(const clauses of [[dependent,support()],[support(),dependent]]){
   const state=accepted(clauses);expect(assessMonitoredAction(state,attack,facts())).toEqual({kind:"allow"});
   const done=observeMonitoredEvent(state,event("support-evaluated",{conflictId:"c1",contributions:[{seat:A,amount:6,committedAtSequence:1}]}),facts()).state;
   expect(assessMonitoredAction(done,attack,facts()).kind).toBe("requires-confirmation");
  }
 });
 it("supports public-event activation, inclusive turn expiry and entry-bounded expiry",()=>{
  const clause:MonitoredClause={...base(),kind:"no-character-attack",until:{kind:"entry-leaves",entry:{id:"agenda",generation:2}},condition:{kind:"public-event",event:{kind:"war-started",parties:[A,C]}}};
  let state=accepted([clause]);
  state=observeMonitoredEvent(state,event("war-started",{parties:[C,A]}),facts()).state;
  expect(assessMonitoredAction(state,attack,facts()).kind).toBe("requires-confirmation");
  state=observeMonitoredEvent(state,event("entry-left",{entry:{id:"agenda",generation:2}},21),facts()).state;
  expect(assessMonitoredAction(state,attack,facts())).toEqual({kind:"allow"});
  const turnState=accepted([{...base(),kind:"no-character-attack"}]);
  expect(assessMonitoredAction(turnState,attack,facts(5)).kind).toBe("requires-confirmation");
  expect(assessMonitoredAction(turnState,attack,facts(6))).toEqual({kind:"allow"});
 });
 it("allows mandatory consequences but separately observes objective inability",()=>{
  const state=accepted([{...base(),kind:"no-character-attack"},{...base("other"),kind:"no-war"}]);
  expect(assessMonitoredAction(state,{...attack,origin:"mandatory"},facts())).toEqual({kind:"allow"});
  const result=observeMonitoredEvent(state,event("objective-inability",{contractId:state.contracts[0].id,seat:A,clauseIds:["clause"],reason:"mandatory-effect"}),facts());
  expect(result.effects.some(e=>e.kind==="influence-loss")).toBe(true);
  expect(result.state.contracts[0].progress[0].status).toBe("due");
  expect(result.state.contracts[0].progress[1].status).toBe("due");
  expect(assessMonitoredAction(result.state,attack,facts()).kind).toBe("requires-confirmation");
 });
 it("source reversal removes enforcement and references actual loss receipts without erasing fulfilled actions",()=>{
  let state=accepted([support(),{...base("pact"),kind:"no-character-attack"}]);
  state=observeMonitoredEvent(state,event("support-evaluated",{conflictId:"c1",contributions:[]}),facts()).state;
  const reversed=setMonitoredSourceReversed(state,"play1",true,facts());
  expect(reversed.effects.map(e=>e.kind)).toEqual(["reverse-penalty"]);
  expect(assessMonitoredAction(reversed.state,attack,facts())).toEqual({kind:"allow"});
  expect(setMonitoredSourceReversed(reversed.state,"play1",true,facts()).effects).toEqual([]);
  const restored=setMonitoredSourceReversed(reversed.state,"play1",false,facts());
  expect(restored.effects.map(e=>e.kind)).toEqual(["restore-penalty"]);
  expect(restored.state.contracts[0].penalties).toHaveLength(1);
 });
 it("reversal preserves a completed independent commitment receipt and does not replay fulfillment",()=>{
  let state=accepted([support(),{...base("pact"),kind:"no-character-attack"}]);
  state=observeMonitoredEvent(state,event("support-evaluated",{conflictId:"c1",contributions:[{seat:A,amount:6,committedAtSequence:1}]}),facts()).state;
  const receipts=structuredClone(state.contracts[0].fulfillments);
  const reversed=setMonitoredSourceReversed(state,"play1",true,facts()).state;
  expect(reversed.contracts[0].fulfillments).toEqual(receipts);
  const restored=setMonitoredSourceReversed(reversed,"play1",false,facts()).state;
  expect(restored.contracts[0].fulfillments).toEqual(receipts);
  expect(restored.contracts[0].progress[0].status).toBe("fulfilled");
 });
 it.each(["entry-left","turn-started","conflict-initiated"] as const)("activates the exact public condition %s without inspecting private state",kind=>{
  const condition:MonitoredClause["condition"]=kind==="entry-left"
   ? {kind:"public-event",event:{kind,entry:{id:"agenda",generation:2}}}
   : kind==="turn-started" ? {kind:"public-event",event:{kind,turn:4}}
   : {kind:"public-event",event:{kind,selector:{kind:"next",initiatorSeat:B,types:["untyped"]}}};
  const state=accepted([{...base(),kind:"no-character-attack",condition}]);
  const observed=kind==="entry-left" ? event(kind,{entry:{id:"agenda",generation:2}})
   : kind==="turn-started" ? event(kind,{},20,4)
   : event(kind,{conflict:{...facts().conflicts[1],id:"new-untyped",initiatedSequence:20}});
  const next=observeMonitoredEvent(state,observed,facts(kind==="turn-started"?4:3)).state;
  expect(assessMonitoredAction(next,attack,facts(kind==="turn-started"?4:3)).kind).toBe("requires-confirmation");
 });
 it("restores only the current lazy recurring period without retroactively selecting an inactive conflict",()=>{
  const recurring:MonitoredClause={...support(),until:{kind:"match"},conflict:{kind:"next",initiatorSeat:B},recurrence:{firstTurn:3,periods:3}};
  let state=accepted([recurring]);
  const old={...facts().conflicts[0],id:"old",initiatedSequence:20};
  state=observeMonitoredEvent(state,event("conflict-initiated",{conflict:old}),facts()).state;
  state=setMonitoredSourceReversed(state,"play1",true,facts()).state;
  state=observeMonitoredEvent(state,event("turn-ended",{},21),facts()).state;
  state=observeMonitoredEvent(state,event("turn-started",{},22,4),facts(4)).state;
  const inactive={...old,id:"inactive",initiatedTurn:4,initiatedSequence:23};
  state=observeMonitoredEvent(state,event("conflict-initiated",{conflict:inactive},23,4),facts(4)).state;
  const current=facts(4,24);current.conflicts=[{...old,status:"resolved"},inactive];
  const restored=setMonitoredSourceReversed(state,"play1",false,current);
  expect(restored.state.contracts[0].progress[0]).toMatchObject({period:1,status:"due"});
  expect(restored.state.contracts[0].progress[0].selectedConflictId).toBeUndefined();
  expect(restored.effects.filter(effect=>effect.kind==="influence-loss")).toEqual([]);
  state=observeMonitoredEvent(restored.state,event("conflict-initiated",{conflict:{...inactive,id:"later"}},25,4),current).state;
  expect(state.contracts[0].progress[0].selectedConflictId).toBe("later");
 });
 it("ends the canceled selected instance during suspension without charging or selecting another match in that period",()=>{
  const recurring:MonitoredClause={...support(),until:{kind:"match"},conflict:{kind:"next",initiatorSeat:B},recurrence:{firstTurn:3,periods:3}};
  let state=accepted([recurring]);const selected={...facts().conflicts[0],id:"selected",initiatedSequence:20};
  state=observeMonitoredEvent(state,event("conflict-initiated",{conflict:selected}),facts()).state;
  state=setMonitoredSourceReversed(state,"play1",true,facts()).state;
  state=observeMonitoredEvent(state,event("conflict-canceled",{conflictId:selected.id},21),facts()).state;
  const current=facts();current.conflicts=[{...selected,status:"canceled"}];
  const restored=setMonitoredSourceReversed(state,"play1",false,current);
  expect(restored.state.contracts[0].progress[0]).toMatchObject({selectedConflictId:"selected",status:"ended"});
  expect(restored.effects.filter(effect=>effect.kind==="influence-loss")).toEqual([]);
  state=observeMonitoredEvent(restored.state,event("conflict-initiated",{conflict:{...selected,id:"second"}},22),current).state;
  expect(state.contracts[0].progress[0].selectedConflictId).toBe("selected");
 });
 it("does not manufacture an activation event or resurrect a closed ballot during suspension",()=>{
  const waiting:MonitoredClause={...support(),until:{kind:"match"},conflict:{kind:"next",initiatorSeat:B},recurrence:{firstTurn:3,periods:3},condition:{kind:"public-event",event:{kind:"war-started",parties:[A,C]}}};
  let state=accepted([waiting]);state=setMonitoredSourceReversed(state,"play1",true,facts()).state;
  state=observeMonitoredEvent(state,event("war-started",{parties:[A,C]},21,4),facts(4)).state;
  state=setMonitoredSourceReversed(state,"play1",false,facts(4)).state;
  expect(state.contracts[0].progress[0]).toMatchObject({period:1,status:"waiting"});
  expect(state.contracts[0].progress[0].activatedAt).toBeUndefined();
  const vote:MonitoredClause={...base(),kind:"vote",ballotId:"ballot",entitlementIds:["foreign-ballot"],optionId:"yes",votes:3};
  state=accepted([vote]);state=setMonitoredSourceReversed(state,"play1",true,facts()).state;
  const current=facts();current.ballots=[];
  const restored=setMonitoredSourceReversed(state,"play1",false,current);
  expect(restored.state.contracts[0].progress[0].status).toBe("ended");
  expect(restored.effects.filter(effect=>effect.kind==="influence-loss")).toEqual([]);
 });
 it("monitor departure is independent; elimination ends future duties without additional penalty",()=>{
  let state=accepted([{...base(),kind:"no-character-attack"}]);
  state=observeMonitoredEvent(state,event("entry-left",{entry:{id:"monitor",generation:1}}),facts()).state;
  expect(activeMonitoredClauses(state,A,facts())).toHaveLength(1);
  const eliminated=observeMonitoredEvent(state,event("eliminated",{seat:B},21),facts());
  expect(eliminated.state.contracts[0].status).toBe("ended");expect(eliminated.effects.filter(e=>e.kind==="influence-loss")).toEqual([]);
 });
 it("rejects unreviewed fields, unsafe amounts, cycles, illegal identities and exclusive overlap",()=>{
  const candidates:unknown[]=[{...terms([support()]),chat:"do anything"},terms([{...support(),minimum:Number.MAX_SAFE_INTEGER+1}]),terms([{...support(),minimum:-1}]),terms([{...support(),recurrence:{firstTurn:3,periods:Number.MAX_SAFE_INTEGER}}]),terms([{...support(),condition:{kind:"clause-fulfilled",clauseId:"support"}}]),
   terms([{...base(),kind:"commit",entry:{id:"speaker",generation:2},conflict:{kind:"exact",conflictId:"c1"}}]),
   terms([{...base("one"),kind:"vote",ballotId:"ballot",entitlementIds:["foreign-ballot"],optionId:"yes",votes:1},{...base("two"),kind:"vote",ballotId:"ballot",entitlementIds:["foreign-ballot"],optionId:"no",votes:1}])];
  for(const candidate of candidates)expect(validateMonitoredTerms(candidate as MonitoredTerms,facts()).length).toBeGreaterThan(0);
  expect(monitoredFingerprint({b:2,a:1})).toBe(monitoredFingerprint({a:1,b:2}));
 });
});

it("honors exact-entry departure expiry without treating it as voluntary forfeiture",()=>{
  const entry={id:"speaker",generation:1};
  const clause:MonitoredClause={...base(),kind:"commit",entry,conflict:{kind:"exact",conflictId:"c1"},until:{kind:"entry-leaves",entry}};
  const state=accepted([clause]);
  const departure:MonitoredAction={actor:A,origin:"voluntary",intentId:"discard-speaker",kind:"abandon-entry-duty",entry};
  expect(assessMonitoredAction(state,departure,facts())).toEqual({kind:"allow"});
  const ended=observeMonitoredEvent(state,event("entry-left",{entry}),{...facts(),entries:facts().entries.filter(e=>e.id!==entry.id)});
  expect(ended.state.contracts[0].progress[0]).toMatchObject({status:"ended",reason:"public-entry-expiry"});
  expect(ended.effects.map(effect=>effect.kind)).toEqual(["contract-ended"]);
  expect(ended.state.contracts[0].penalties).toEqual([]);
  const independentExpiry=accepted([{...clause,until:{kind:"entry-leaves",entry:{id:"agenda",generation:2}}}]);
  expect(assessMonitoredAction(independentExpiry,departure,facts()).kind).toBe("requires-confirmation");
});
