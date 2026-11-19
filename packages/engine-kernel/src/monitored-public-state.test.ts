import {expect,it} from "vitest";
import type {MonitoredClause,MonitoredContext,MonitoredDealState,MonitoredFacts} from "../../rules-api/src/monitored-deal";
import {acceptMonitoredDraft,assessMonitoredAction,confirmMonitoredBreach,createMonitoredContext,emptyMonitoredState,observeMonitoredEvent,reviseMonitoredDraft} from "./monitored-contracts";
import {exportMonitoredPublicSnapshot,hydrateMonitoredPublicSnapshot,validateMonitoredPublicSnapshot} from "./monitored-public-state";
const facts:MonitoredFacts={clock:{turn:3,phase:"action",sequence:10},activeSeats:["a","b"],entries:[],ballots:[],conflicts:[{id:"c",initiatorSeat:"b",type:"intrigue",targetSeats:["a"],status:"initiated",initiatedTurn:3,initiatedSequence:1}]};
const context:MonitoredContext={id:"context",proposerSeat:"a",status:"available",createdAt:facts.clock,expiresTurn:3,source:{sourceId:"event",sourceGeneration:1,sourcePlayId:"play",monitor:{id:"monitor",generation:1},rotationSequence:1}};
const pact:MonitoredClause={id:"pact",obligatedSeat:"a",beneficiarySeat:"b",kind:"no-character-attack",until:{kind:"match"}};
function accepted(clauses:MonitoredClause[]=[pact]):MonitoredDealState {
 let state=createMonitoredContext(emptyMonitoredState(),context).state;
 state=reviseMonitoredDraft(state,"a",context.id,{parties:["a","b"],clauses},facts).state;
 const d=state.drafts[0];
 state=acceptMonitoredDraft(state,"a",context.id,d.revision,d.fingerprint,facts).state;
 return acceptMonitoredDraft(state,"b",context.id,d.revision,d.fingerprint,facts).state;
}
it("private contexts, drafts and processed IDs never enter or change the accepted public snapshot",()=>{
 const state=accepted(),before=exportMonitoredPublicSnapshot(state);
 state.contexts.push({...context,id:"private-authorization",source:{...context.source,sourcePlayId:"private-play"}});
 state.drafts.push({id:"private-draft",contextId:"private-authorization",revision:7,fingerprint:"private-fingerprint",authorSeat:"a",terms:{parties:["a","b"],clauses:[{...pact,id:"concealed-negotiation"}]},acceptedBy:["a"],audience:["a","b"]});
 state.processedEventIds.push("private-command-id");
 expect(exportMonitoredPublicSnapshot(state)).toEqual(before);
 expect(JSON.stringify(before)).not.toMatch(/private-|contexts|drafts|processedEventIds|acceptedBy/);
 expect(exportMonitoredPublicSnapshot({...state,contracts:[]})).toBeUndefined();
 const hydrated=hydrateMonitoredPublicSnapshot(before)!;
 expect(hydrated.contexts).toEqual([]);expect(hydrated.drafts).toEqual([]);expect(hydrated.processedEventIds).toEqual([]);
 expect(assessMonitoredAction(hydrated,{actor:"a",origin:"voluntary",intentId:"attack",kind:"attack",targetController:"b",targetType:"character"},facts).kind).toBe("requires-confirmation");
});
it("public snapshots are detached, JSON-stable, and preserve known optional undefined without accepting unknown fields",()=>{
 const state=accepted();state.contracts[0].progress[0].reason=undefined;
 const snapshot=exportMonitoredPublicSnapshot(state)!;
 expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
 expect(snapshot.contracts[0].progress[0]).not.toHaveProperty("reason");
 snapshot.contracts[0].progress[0].status="ended";
 expect(state.contracts[0].progress[0].status).toBe("due");
 const unknown=exportMonitoredPublicSnapshot(state)!;
 Object.assign(unknown.contracts[0],{unreviewedPrivateField:undefined});
 expect(()=>validateMonitoredPublicSnapshot(unknown)).toThrow("schema");
});
it.each(["top","contract","source","terms","clause","progress","prototype-name","policy","sparse","extra-array"])("rejects unreviewed or malformed public snapshot %s",kind=>{
 const value=exportMonitoredPublicSnapshot(accepted())!;
 if(kind==="top")Object.assign(value,{drafts:[]});
 if(kind==="contract")Object.assign(value.contracts[0],{checkpoint:{}});
 if(kind==="source")Object.assign(value.contracts[0].source,{paymentKey:"private"});
 if(kind==="terms")Object.assign(value.contracts[0].terms,{chat:"not executable"});
 if(kind==="clause")Object.assign(value.contracts[0].terms.clauses[0],{arbitraryHostility:true});
 if(kind==="progress")Object.assign(value.contracts[0].progress[0],{fulfillmentCommand:{id:"private"}});
 if(kind==="prototype-name")Object.assign(value,{toString:"unreviewed"});
 if(kind==="policy")(value as unknown as {policyVersion:string}).policyVersion="unreviewed-policy";
 if(kind==="sparse")delete value.contracts[0];
 if(kind==="extra-array")Object.assign(value.contracts,{privateChoice:"unknown"});
 expect(()=>validateMonitoredPublicSnapshot(value)).toThrow();
});
it("cannot turn an ongoing prohibition into a paid inability buyout through a forged public status",()=>{
 const snapshot=exportMonitoredPublicSnapshot(accepted())!;
 snapshot.contracts[0].progress[0].status="impossible";
 expect(()=>validateMonitoredPublicSnapshot(snapshot)).toThrow("dependencies");
});
it("preserves historical accepted refs without fabricating present ballot or card eligibility",()=>{
 const clause:MonitoredClause={...pact,id:"promise",kind:"support",conflict:{kind:"exact",conflictId:"c"},minimum:6,existingContributions:true};
 const state=accepted([clause,pact]);
 const snapshot=exportMonitoredPublicSnapshot(state)!;
 expect(hydrateMonitoredPublicSnapshot(snapshot)?.contracts[0].terms.clauses[0]).toEqual(clause);
 const malformed=structuredClone(snapshot);malformed.contracts[0].progress[0].status="fulfilled";
 expect(()=>validateMonitoredPublicSnapshot(malformed)).toThrow("dependencies");
});
it("keeps the shared penalty budget after public hydration so later breach ends both duties without another loss",()=>{
 const support:MonitoredClause={...pact,id:"support",kind:"support",conflict:{kind:"exact",conflictId:"c"},minimum:6,existingContributions:true};
 let state=accepted([support,pact]);
 state=observeMonitoredEvent(state,{id:"resolution",kind:"support-evaluated",at:{turn:3,phase:"resolution",sequence:20},conflictId:"c",contributions:[]},facts).state;
 state=hydrateMonitoredPublicSnapshot(exportMonitoredPublicSnapshot(state))!;
 const action={actor:"a",origin:"voluntary" as const,intentId:"attack",kind:"attack" as const,targetController:"b",targetType:"character" as const};
 const warning=assessMonitoredAction(state,action,facts);if(warning.kind!=="requires-confirmation")throw new Error("warning missing");
 const result=confirmMonitoredBreach(state,action,warning.key,facts);
 expect(result.effects.filter(e=>e.kind==="influence-loss")).toEqual([]);expect(result.state.contracts[0].status).toBe("ended");
});
