import {describe,it,expect} from "vitest";
import {GameGateway} from "./gateway";
import {MemoryMatchStore} from "./store";
import {phase2DuelDeck,starterDeck} from "@b5/card-catalog";
import type {ServerMessage,ClientMessage} from "@b5/protocol";
import {validClientMessage} from "./access-control";
function lobby(messages:ServerMessage[]){const found=messages.find(m=>m.type==="lobby");if(found?.type!=="lobby")throw Error("No lobby");return found.lobby;}
async function table(){
 const g=new GameGateway(new MemoryMatchStore()),players=[g.openSession("A"),g.openSession("B"),g.openSession("C")],races=["Human","Narn","Centauri"];
 const room=lobby((await g.handle(players[0].token,{type:"createLobby",displayName:"A",race:races[0],capacity:3})).direct);
 for(let i=1;i<3;i++)await g.handle(players[i].token,{type:"joinLobby",lobbyId:room.lobbyId,displayName:`Guest ${i}`,race:races[i]});
 await g.handle(players[0].token,{type:"startMatch",lobbyId:room.lobbyId});
 for(let i=0;i<3;i++){await g.handle(players[i].token,{type:"acknowledge",lobbyId:room.lobbyId});await g.handle(players[i].token,{type:"submitDeck",lobbyId:room.lobbyId,deck:races[i]==="Centauri"?starterDeck(races[i]):phase2DuelDeck(races[i])});}
 const engine=g.engineForSeat(players[0].token)!;
 for(let i=0;i<3;i++){
  const hand=engine.project(`seat-${i+1}`).hand,amb=hand.find(c=>c.name?.includes("Ambassador"))!;
  const others=["character","fleet","event"].map(type=>hand.find(c=>c.primaryType===type&&c.viewRef!==amb.viewRef)!.viewRef);
  await g.handle(players[i].token,{type:"selectOpening",lobbyId:room.lobbyId,ambassadorId:amb.viewRef,otherIds:others});
 }
 expect(engine.state.status).toBe("playing");return {g,players,engine,matchId:engine.state.matchId};
}
describe("private voice authority and game independence",()=>{
 it("routes only consented peers, keeps outsider/table scopes separate, and does not create or modify game contracts",async()=>{
  const {g,players,engine,matchId}=await table(),[a,b,c]=players,before=engine.snapshot();
  const invited=await g.handle(a.token,{type:"voiceCall",matchId,op:"invite",toSeatId:"seat-2"});
  const notices=invited.projections.filter(p=>p.message.type==="voiceCall");
  expect(notices.map(p=>p.token).sort()).toEqual([a.token,b.token].sort());
  const notice=notices[0].message;if(notice.type!=="voiceCall")throw Error("No call");const callId=notice.callId;
  const premature=await g.handle(a.token,{type:"voiceSignal",matchId,callId,toSeatId:"seat-2",signal:{kind:"offer",sdp:"v=0"}});
  expect(premature.direct).toContainEqual(expect.objectContaining({type:"error",code:"voice-call"}));expect(premature.projections).toEqual([]);
  const spoofed=await g.handle(c.token,{type:"voiceCall",matchId,op:"accept",callId});expect(spoofed.direct).toContainEqual(expect.objectContaining({type:"error",code:"voice-call-accept"}));
  const accepted=await g.handle(b.token,{type:"voiceCall",matchId,op:"accept",callId});
  expect(accepted.projections.filter(p=>p.message.type==="voicePeer"&&p.message.callId===callId).map(p=>p.token).sort()).toEqual([a.token,b.token].sort());
  expect(accepted.projections.filter(p=>p.token===c.token).every(p=>!("callId"in p.message))).toBe(true);
  const rejoined=await g.handle(a.token,{type:"voiceReady",matchId});
  expect(rejoined.direct).toEqual([{type:"voiceCall",matchId,callId,fromSeatId:"seat-1",toSeatId:"seat-2",status:"active"}]);
  expect(rejoined.projections).toEqual([]);
  const unrelated=await g.handle(c.token,{type:"voiceReady",matchId});
  expect(unrelated.direct.some(message=>message.type==="voiceCall")).toBe(false);
  const signal=await g.handle(a.token,{type:"voiceSignal",matchId,callId,toSeatId:"seat-2",signal:{kind:"offer",sdp:"private-sdp"}});
  expect(signal.projections).toEqual([{token:b.token,message:{type:"voiceSignal",matchId,callId,fromSeatId:"seat-1",signal:{kind:"offer",sdp:"private-sdp"}}}]);
  for(const forged of [
   {type:"voiceSignal",matchId,callId,toSeatId:"seat-3",signal:{kind:"offer",sdp:"no"}},
   {type:"voiceSignal",matchId,toSeatId:"seat-3",signal:{kind:"offer",sdp:"no"}},
  ]as ClientMessage[]){const rejected=await g.handle(a.token,forged);expect(rejected.projections).toEqual([]);expect(rejected.direct.some(m=>m.type==="error")).toBe(true);}
  const speaking=await g.handle(a.token,{type:"voiceSpeaking",matchId,callId,speaking:true});expect(speaking.projections.map(p=>p.token).sort()).toEqual([a.token,b.token].sort());
  await g.handle(a.token,{type:"sendChat",matchId,channel:{dm:"seat-2"},text:"We promise peace in chat.",clientMsgId:"chat-only"});
  expect(engine.snapshot()).toEqual(before);
  const ended=g.disconnectSocial(a.token);expect(ended.projections.filter(p=>p.message.type==="voiceCall").every(p=>p.message.type==="voiceCall"&&p.message.status==="ended")).toBe(true);
  expect((await g.handle(b.token,{type:"voiceSignal",matchId,callId,toSeatId:"seat-1",signal:{kind:"offer",sdp:"stale"}})).projections).toEqual([]);
  expect(engine.snapshot()).toEqual(before);
  const fresh=await g.handle(a.token,{type:"voiceCall",matchId,op:"invite",toSeatId:"seat-3"});
  expect(fresh.projections.some(entry=>entry.message.type==="voiceCall"&&entry.message.status==="invited")).toBe(true);
  const staleClose=await g.handle(b.token,{type:"voiceCall",matchId,op:"leave",callId});
  expect(staleClose).toEqual({direct:[],projections:[]});
 });
 it("validates invitation/response shapes and scope identifiers before gateway execution",()=>{
  expect(validClientMessage({type:"voiceCall",matchId:"m",op:"invite",toSeatId:"b"})).toBe(true);
  expect(validClientMessage({type:"voiceCall",matchId:"m",op:"accept",callId:"c"})).toBe(true);
  for(const message of [{type:"voiceCall",matchId:"m",op:"accept"},{type:"voiceCall",matchId:"m",op:"invite",callId:"c"},{type:"voiceCall",matchId:"m",op:"steal",callId:"c"},{type:"voiceSignal",matchId:"m",toSeatId:"b",callId:9,signal:{kind:"offer",sdp:"x"}}])expect(validClientMessage(message)).toBe(false);
 });
});
