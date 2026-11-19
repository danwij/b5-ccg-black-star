import {describe,it,expect,vi} from "vitest";
import {LegalPassAgent,LegalRandomAgent,ScriptedController,runSeatAgents} from "./agents";
import {HeuristicAgent} from "./heuristic-agent";
import type {DecisionAgent,MatchCommand} from "@b5/rules-api";
import type {SeatObservation,MonitoredDealProjection,MonitoredFacts,MonitoredDraft} from "@b5/rules-api";
import {monitoredNegotiationReply,monitoredControllerChoice} from "./monitored-controller";
const facts:MonitoredFacts={clock:{turn:3,sequence:20,phase:"action"},activeSeats:["bot","other"],entries:[],conflicts:[],ballots:[]};
function setup(){
 const draft:MonitoredDraft={id:"d",contextId:"ctx",revision:4,fingerprint:"exact-reviewed",authorSeat:"other",acceptedBy:[],audience:["other","bot"],terms:{parties:["other","bot"],clauses:[{id:"peace",kind:"no-war",obligatedSeat:"other",beneficiarySeat:"bot",until:{kind:"turn",turn:137}}]}};
 const monitoredDeals:MonitoredDealProjection={contexts:[{id:"ctx",proposerSeat:"other",status:"drafting",createdAt:facts.clock,expiresTurn:3,source:{sourceId:"event",sourceGeneration:1,sourcePlayId:"play",monitor:{id:"monitor",generation:1},rotationSequence:1}}],drafts:[draft],contracts:[],acceptanceOpen:true,authoring:structuredClone(facts)};
 const view={recipient:"bot",version:8,manifest:{manifestHash:"manifest"},monitoredDeals}as unknown as SeatObservation;
 return {view,draft};
}
describe("conservative monitored controller decisions",()=>{
 it("accepts a lawful no-liability benefit using the exact revision without inspecting hands",()=>{
  const {view}=setup();Object.defineProperty(view,"hand",{get(){throw Error("Negotiation must not inspect hands");}});
  expect(monitoredNegotiationReply(view)).toMatchObject({kind:"monitoredDeal",expectedVersion:8,args:{op:"accept",revision:4,fingerprint:"exact-reviewed"}});
 });
 it("declines a future liability rather than clamping a freely proposed amount to current strength",()=>{
  const {view,draft}=setup();draft.terms.clauses=[{id:"future",kind:"support",obligatedSeat:"bot",beneficiarySeat:"other",until:{kind:"turn",turn:137},conflict:{kind:"next",initiatorSeat:"other"},minimum:137,existingContributions:false}];
  expect(monitoredNegotiationReply(view)?.args).toEqual({op:"reject",contextId:"ctx",expectedRevision:4});expect(draft.terms.clauses[0]).toHaveProperty("minimum",137);
 });
 it("waits for a stable acceptance boundary and ignores nonrecipient or previously accepted drafts",()=>{
  const {view,draft}=setup();view.monitoredDeals!.acceptanceOpen=false;expect(monitoredNegotiationReply(view)).toBeUndefined();
  view.monitoredDeals!.acceptanceOpen=true;draft.acceptedBy=["bot"];expect(monitoredNegotiationReply(view)).toBeUndefined();
  draft.acceptedBy=[];draft.audience=["other","third"];expect(monitoredNegotiationReply(view)).toBeUndefined();
 });
 it("declines composer authoring and resolves an already-selected warned action through explicit native confirmation",()=>{
  const {view}=setup();view.pending={decisionId:"p",decision:{decisionId:"p",chooserSeat:"bot",kind:"list",min:1,max:1,optional:false,prompt:"Propose now?",monitoredOpening:true,options:[{id:"no",label:"No"},{id:"yes",label:"Yes"}]}}as SeatObservation["pending"];
  expect(monitoredControllerChoice(view)?.args).toEqual({decisionId:"p",optionIds:["no"]});
  delete view.pending!.decision!.monitoredOpening;view.pending!.decision!.options=[{id:"cancel",label:"Change action"},{id:"confirm",label:"Confirm breach"}];
  view.monitoredDeals!.warning={kind:"requires-confirmation",actor:"bot",key:"semantic-key",warning:"Lose 2 and end the pact",matches:[{contractId:"c",clauseIds:["peace"]}]};
  expect(monitoredControllerChoice(view)?.args.optionIds).toEqual(["confirm"]);
 });
});


function openingView():SeatObservation {
 const {view}=setup();
 view.pending={decisionId:"opening",decision:{decisionId:"opening",chooserSeat:"bot",kind:"list",min:1,max:1,optional:false,prompt:"Propose now?",monitoredOpening:true,options:[{id:"yes",label:"Yes"},{id:"no",label:"No"}]}}as SeatObservation["pending"];
 view.monitoredDeals!.drafts=[];
 return view;
}
function agentInput(view:SeatObservation):Parameters<DecisionAgent["decide"]>[0] {
 return {observation:view,decision:view.pending?.decision??null,rememberedEvents:[],budget:{maxSteps:1,deadlineMs:1000}};
}
describe("monitored controller integration",()=>{
 it("waits on suspended benefit-only offers while still allowing rejection of liability",()=>{
  const {view,draft}=setup();view.monitoredDeals!.contexts[0].status="reversed";
  expect(monitoredNegotiationReply(view)).toBeUndefined();
  draft.terms.clauses[0].obligatedSeat="bot";draft.terms.clauses[0].beneficiarySeat="other";
  expect(monitoredNegotiationReply(view)?.args.op).toBe("reject");
 });
 it("ordinary controllers choose No and explicit confirmation without ranking unavailable private information",async()=>{
  const view=openingView();
  Object.defineProperty(view,"hand",{get(){throw Error("Opening policy must not inspect a hand");}});
  const heuristic=new HeuristicAgent([]);vi.spyOn(heuristic,"rank").mockImplementation(()=>{throw Error("Opening must not rank unrelated actions");});
  for(const agent of [new LegalPassAgent(),new LegalRandomAgent(17),heuristic])expect((await agent.decide(agentInput(view))).command.args.optionIds).toEqual(["no"]);
  delete view.pending!.decision!.monitoredOpening;
  view.pending!.decision!.options=[{id:"cancel",label:"Cancel"},{id:"confirm",label:"Confirm breach"}];
  view.monitoredDeals!.warning={kind:"requires-confirmation",actor:"bot",key:"key",matches:[{contractId:"contract",clauseIds:["pact"]}],warning:"Confirmed breach"};
  for(const agent of [new LegalPassAgent(),new LegalRandomAgent(17),heuristic])expect((await agent.decide(agentInput(view))).command.args.optionIds).toEqual(["confirm"]);
 });
 it("sends an exact private bot reply while human gameplay remains pending and never calls the ordinary policy",async()=>{
  const {view,draft}=setup(),commands:MatchCommand[]=[];
  const state={matchId:"match",status:"playing",pending:{chooserSeat:"human"},monitoredDeals:{drafts:[draft]}};
  const pending=state.pending;
  const engine={state,project:(seat:string)=>{expect(seat).toBe("bot");return structuredClone(view);},projectEvents:()=>[],apply:(seat:string,command:MatchCommand)=>{
   expect(seat).toBe("bot");commands.push(command);draft.acceptedBy.push("bot");view.version++;return {ok:true};
  }};
  const policy:DecisionAgent={agentType:"legal-pass",agentVersion:"test",decide:async()=>{throw Error("No native bot opportunity");}};
  const report=await runSeatAgents(engine,{bot:policy},{maxSteps:1,deadlineMs:1000},4);
  expect(commands).toHaveLength(1);expect(commands[0]).toMatchObject({matchId:"match",kind:"monitoredDeal",args:{op:"accept",revision:4,fingerprint:"exact-reviewed"}});
  expect(state.pending).toBe(pending);expect(report).toMatchObject({reason:"human-decision",decisions:1,decisionKinds:{"monitored-negotiation":1}});
 });
 it("the driver preserves a scripted native Yes instead of replacing it with conservative No",async()=>{
  const view=openingView(),commands:MatchCommand[]=[];
  const state:{matchId:string;status:string;pending:{chooserSeat:string}|null}={matchId:"match",status:"playing",pending:{chooserSeat:"bot"}};
  const engine={state,project:()=>structuredClone(view),projectEvents:()=>[],apply:(_seat:string,command:MatchCommand)=>{commands.push(command);state.pending=null;return {ok:true};}};
  const report=await runSeatAgents(engine,{bot:new ScriptedController(["yes"])},{maxSteps:1,deadlineMs:1000},1);
  expect(commands[0].args.optionIds).toEqual(["yes"]);expect(report.decisions).toBe(1);
 });
});
