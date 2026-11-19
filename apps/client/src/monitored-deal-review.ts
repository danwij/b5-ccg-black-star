// Development-only visual fixture: production composer and input bridge, no server/game authority.
import type {MonitoredContext,MonitoredDealProjection,MonitoredFacts,SeatObservation} from "@b5/rules-api";
import {MONITORED_POLICY_VERSION} from "@b5/rules-api";
import {initialMonitoredTerms} from "./monitored-deal-model";
import {MonitoredDealUI} from "./monitored-deal-ui";
const canvas=document.querySelector<HTMLCanvasElement>("#board")!,background=document.querySelector<HTMLElement>("#a11y")!,result=document.querySelector<HTMLOutputElement>("#result")!;
const facts:MonitoredFacts={clock:{turn:4,sequence:17,phase:"action"},activeSeats:["you","other"],entries:[{id:"review-character",generation:3,controllerSeat:"you",type:"character",inPlay:true,public:true},{id:"review-agenda",generation:1,controllerSeat:"other",type:"agenda",inPlay:true,public:true}],conflicts:[{id:"review-conflict",initiatorSeat:"other",type:"diplomacy",targetSeats:["you"],status:"initiated",initiatedTurn:4,initiatedSequence:10}],ballots:[{id:"review-ballot",open:true,optionIds:["yes","no"],entitlements:[{id:"review-votes",seat:"you",controllerSeat:"you",votes:4,remainingVotes:4}]}]};
const context:MonitoredContext={id:"review-context",proposerSeat:"you",source:{sourceId:"monitored-deal",sourceGeneration:1,sourcePlayId:"review-play",monitor:{id:"review-character",generation:3},rotationSequence:1},createdAt:facts.clock,expiresTurn:4,status:"available"};
const monitored:MonitoredDealProjection={contexts:[context],drafts:[],contracts:[],authoring:facts,acceptanceOpen:true};
const observation={matchId:"review",recipient:"you",version:1,turn:4,phase:"action",status:"playing",cards:[{viewRef:"review-character",name:"A very long character name for public entry selection",hidden:false},{viewRef:"review-agenda",name:"Named public agenda",hidden:false}],factions:[{seatId:"you",displayName:"Earth Alliance",eliminated:false},{seatId:"other",displayName:"Centauri Republic",eliminated:false}],legalActions:[],pending:null,monitoredDeals:monitored} as unknown as SeatObservation;
const scene=new URL(location.href).searchParams.get("scene")??"compose",terms=initialMonitoredTerms("you","other",4);
if(["review","blocked","reversed"].includes(scene)){
 context.status=scene==="reversed"?"reversed":"drafting";context.proposerSeat="other";
 monitored.acceptanceOpen=scene!=="blocked";
 monitored.drafts=[{id:"review-draft",contextId:context.id,revision:2,fingerprint:JSON.stringify({policyVersion:MONITORED_POLICY_VERSION,contextId:context.id,revision:2,terms}),authorSeat:"other",terms,acceptedBy:["other"],audience:["you","other"]}];
}
if(["accepted","warning","voice"].includes(scene)){
 monitored.contexts=[];
 if(scene!=="voice")monitored.contracts=[{id:"review-contract",contextId:context.id,policyVersion:MONITORED_POLICY_VERSION,source:context.source,revision:2,fingerprint:JSON.stringify({policyVersion:MONITORED_POLICY_VERSION,contextId:context.id,revision:2,terms}),terms,acceptedAt:facts.clock,audience:"public",status:"active",reversed:false,progress:terms.clauses.map((clause,n)=>({clauseId:clause.id,period:1,status:n===0?"fulfilled":n===1?"due":"waiting"})),fulfillments:[],penalties:[]}];
 if(scene==="warning")monitored.warning={kind:"requires-confirmation",key:"review-breach-key",actor:"you",matches:[{contractId:"review-contract",clauseIds:["clause-1"]}],warning:"Attacking this character breaches the accepted agreement. Confirming loses 2 influence and ends future promises for both parties. Cancel keeps the original legal game choice and spends nothing."};
}
const ui=new MonitoredDealUI(background,intent=>{result.textContent=JSON.stringify(intent);return true;});
ui.update(observation,{enabled:true,call:scene==="voice"?{type:"voiceCall",matchId:"review",callId:"review-call",fromSeatId:"other",toSeatId:"you",status:"invited"}:null,muted:true,humans:[{seatId:"you",displayName:"Earth Alliance"},{seatId:"other",displayName:"Centauri Republic"}],invite:seat=>{result.textContent=`Private audio invitation: ${seat}`;},answer:accept=>{result.textContent=accept?"Accepted private-call invitation (fixture only; muted)":"Declined private-call invitation (fixture only)";},leave:()=>{result.textContent="Left private call (fixture only)";},toggle:()=>{}},"review");
function draw(){canvas.width=window.innerWidth;canvas.height=window.innerHeight;const ctx=canvas.getContext("2d")!;ctx.fillStyle="#102018";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle="#b9cab4";ctx.font="18px Arial";ctx.fillText("Production Monitored Deal overlay / native input review",20,80);ctx.font="14px Arial";ctx.fillText("Keyboard: Tab / Shift+Tab, Page Up / Page Down, Escape. Touch: scroll the form.",20,108);}
window.addEventListener("resize",draw);draw();
