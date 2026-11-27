import {afterEach,describe,it,expect,vi} from "vitest";
import {MatchSession} from "./match-session";
import {createPracticeEngine} from "../../server/src/practice-decks";
import {initialMonitoredTerms} from "./monitored-deal-model";
import type {ClientMessage,LobbyView} from "@b5/protocol";
function setup(){
 vi.stubGlobal("document",{querySelectorAll:()=>[]});
 const {engine}=createPracticeEngine("human-diplomacy","narn-war"),session=new MatchSession(),sent:ClientMessage[]=[];
 session.observation={...engine.project("seat-1"),status:"playing"};
 session.lobby={matchId:engine.state.matchId,you:"seat-1",seats:[{seatId:"seat-1",controller:"human"},{seatId:"seat-2",controller:"human"}],status:"playing"} as LobbyView;
 Reflect.set(session,"socket",{readyState:1,send:(value:string)=>sent.push(JSON.parse(value)),close:()=>{}});
 // These cases describe a player who is in the table call when private audio starts or ends.
 Reflect.set(session,"callWanted",true);
 return {session,sent,receive:(message:unknown)=>Reflect.get(session,"onMessage").call(session,message)};
}
afterEach(()=>vi.unstubAllGlobals());
describe("monitored client authority adapter",()=>{
 it("submits structured intent with current version and no spoofed seat, leaving chat out of contracts",()=>{
  const {session,sent,receive}=setup(),terms=initialMonitoredTerms("seat-1","seat-2",session.observation!.turn);
  expect(session.submitMonitoredDeal({op:"propose",contextId:"context",terms})).toBe(true);
  expect(sent[0]).toMatchObject({type:"submitCommand",command:{matchId:session.lobby!.matchId,expectedVersion:session.observation!.version,kind:"monitoredDeal",args:{op:"propose",contextId:"context",terms}}});
  expect(sent[0].type==="submitCommand"&&sent[0].command.args).not.toHaveProperty("actorId");
  expect(session.submitMonitoredDeal({op:"accept",contextId:"context",revision:3,fingerprint:"exact"})).toBe(false);
  if(sent[0].type!=="submitCommand")throw new Error("Missing command");
  receive({type:"commandResult",commandId:sent[0].command.commandId,ok:true,version:session.observation!.version+1});
  session.sendChat("all","We agree verbally.");expect(sent.at(-1)).toMatchObject({type:"sendChat",text:"We agree verbally."});
  expect(session.observation!.monitoredDeals).toBeUndefined();
  Reflect.set(session,"socket",null);expect(session.submitMonitoredDeal({op:"reject",contextId:"context"})).toBe(false);session.dispose();
 });
 it("requires exact acceptance revision/fingerprint and can retry a rejected current command",()=>{
  const {session,sent,receive}=setup();expect(session.submitMonitoredDeal({op:"accept",contextId:"context",revision:8,fingerprint:"reviewed-revision"})).toBe(true);
  const first=sent[0];if(first.type!=="submitCommand")throw new Error("Missing acceptance");expect(first.command.args).toEqual({op:"accept",contextId:"context",revision:8,fingerprint:"reviewed-revision"});
  receive({type:"commandResult",commandId:first.command.commandId,ok:false,error:"stale",version:12});expect(session.submitMonitoredDeal({op:"accept",contextId:"context",revision:9,fingerprint:"new-revision"})).toBe(true);session.dispose();
 });
 it("stops table audio before inviting and cannot bootstrap table voice while awaiting consent",async()=>{
  const {session,sent}=setup(),dispose=vi.fn();Reflect.set(session,"voice",{dispose});Reflect.set(session,"voiceStarted",true);
  session.invitePrivateVoice("seat-2");expect(dispose).toHaveBeenCalledOnce();expect(sent).toEqual([{type:"voiceCall",matchId:session.lobby!.matchId,op:"invite",toSeatId:"seat-2"}]);await session.ensureVoice();expect(sent).toHaveLength(1);expect(session.isMicMuted()).toBe(true);session.dispose();
 });
 it("keeps pending private consent on stale table errors and recovers a rejected second invitation",()=>{
  const {session,sent,receive}=setup();session.invitePrivateVoice("seat-2");receive({type:"error",code:"voice-call",message:"Stale table signal"});expect(session.voiceAudience()).toBe("awaiting-private");expect(sent.filter(m=>m.type==="voiceReady")).toHaveLength(0);
  const ended={type:"voiceCall",matchId:session.lobby!.matchId,callId:"old",fromSeatId:"seat-1",toSeatId:"seat-2",status:"ended"};receive(ended);session.invitePrivateVoice("seat-2");expect(session.voiceAudience()).toBe("awaiting-private");
  receive({type:"error",code:"voice-call-invite",message:"Peer unavailable"});expect(session.voiceAudience()).toBe("table");expect(session.isMicMuted()).toBe(true);expect(sent.at(-1)).toEqual({type:"voiceReady",matchId:session.lobby!.matchId});session.dispose();
 });
 it("stops table audio in every inviter tab and ignores an old ended notice during a different active call",()=>{
  const {session,sent,receive}=setup(),dispose=vi.fn();Reflect.set(session,"voice",{dispose});
  receive({type:"voiceCall",matchId:session.lobby!.matchId,callId:"new",fromSeatId:"seat-1",toSeatId:"seat-2",status:"invited"});expect(dispose).toHaveBeenCalledOnce();expect(session.voiceAudience()).toBe("awaiting-private");expect(sent).toHaveLength(0);
  receive({type:"voiceCall",matchId:session.lobby!.matchId,callId:"new",fromSeatId:"seat-1",toSeatId:"seat-2",status:"active"});
  const privateDispose=vi.fn();Reflect.set(session,"voice",{dispose:privateDispose});receive({type:"voiceCall",matchId:session.lobby!.matchId,callId:"old",fromSeatId:"seat-1",toSeatId:"seat-2",status:"ended"});
  expect(privateDispose).not.toHaveBeenCalled();expect(session.voiceCall?.callId).toBe("new");expect(session.voiceAudience()).toBe("private");session.dispose();
 });
 it("requires incoming-call acceptance before private signaling and ignores other voice scopes",()=>{
  const {session,sent,receive}=setup(),call={type:"voiceCall",matchId:session.lobby!.matchId,callId:"private",fromSeatId:"seat-2",toSeatId:"seat-1",status:"invited"};
  receive(call);expect(sent).toHaveLength(0);session.answerPrivateVoice(true);expect(sent.at(-1)).toMatchObject({type:"voiceCall",op:"accept",callId:"private"});
  receive({...call,status:"active"});expect(sent.at(-1)).toMatchObject({type:"voiceReady",callId:"private"});
  const signal=vi.fn();Reflect.set(session,"voice",{handleSignal:signal,dispose:()=>{}});
  receive({type:"voiceSignal",matchId:session.lobby!.matchId,fromSeatId:"seat-2",signal:{kind:"offer",sdp:"wrong"}});expect(signal).not.toHaveBeenCalled();
  receive({type:"voiceSignal",matchId:session.lobby!.matchId,callId:"private",fromSeatId:"seat-2",signal:{kind:"offer",sdp:"right"}});expect(signal).toHaveBeenCalledWith("seat-2",{kind:"offer",sdp:"right"});
  receive({...call,status:"ended"});expect(session.isMicMuted()).toBe(true);expect(sent.at(-1)).toEqual({type:"voiceReady",matchId:session.lobby!.matchId});session.dispose();
 });
});
