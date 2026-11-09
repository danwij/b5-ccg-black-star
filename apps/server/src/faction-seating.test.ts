import {describe,it,expect} from "vitest";
import {GameGateway} from "./gateway";
import {MemoryMatchStore} from "./store";
import {MatchSession} from "../../client/src/match-session";
import {deckFactionClaim} from "./faction-seating";
import {MAX_MULTIPLAYER_PLAYERS,availableFactionDecks,type ServerMessage,type ClientMessage} from "@b5/protocol";
const room=(messages:ServerMessage[])=>{const m=messages.find(m=>m.type==="lobby");if(m?.type!=="lobby")throw Error(JSON.stringify(messages));return m.lobby;};
const check=(messages:ServerMessage[])=>expect(messages.filter(m=>m.type==="error"||m.type==="commandResult"&&!m.ok)).toEqual([]);
const view=async(g:GameGateway,token:string)=>room((await g.handle(token,{type:"authenticate",token})).direct);
describe("published alternate-faction seats",()=>{
 it("identifies faction positions independently of deck strategy",()=>{
  expect(deckFactionClaim("centauri-shadows").factionKey).toBe(deckFactionClaim("drakh-pawns").factionKey);
  const human=["human-diplomacy","human-home-politics","psi-corps-control"].map(id=>deckFactionClaim(id));
  expect(new Set(human.map(c=>c.factionKey)).size).toBe(3);
  expect(human[1].designations).toEqual(["home-faction"]);expect(human[2].designations).toEqual(["psi-corps"]);
 });
 it("allows same-race human factions, rejects occupied slots atomically, and protects the host's roster",async()=>{
  const g=new GameGateway(new MemoryMatchStore()),host=g.openSession("Earth"),guest=g.openSession("Psi");
  const lobby=room((await g.handle(host.token,{type:"createLobby",displayName:"Earth",race:"Human",humanDeckId:"human-diplomacy",capacity:6})).direct);
  check((await g.handle(guest.token,{type:"joinLobby",lobbyId:lobby.lobbyId,displayName:"Psi",race:"Human",humanDeckId:"psi-corps-control"})).direct);
  check((await g.handle(host.token,{type:"configureLobby",lobbyId:lobby.lobbyId,addComputerDeckId:"human-home-politics"})).direct);
  const before=await view(g,host.token);expect(before.seats).toHaveLength(3);
  expect(before.seats.find(s=>s.controller==="computer")?.designations).toEqual(["home-faction"]);
  expect(availableFactionDecks(before).some(d=>d.race==="Human")).toBe(false);
  expect((await g.handle(host.token,{type:"configureLobby",lobbyId:lobby.lobbyId,humanDeckId:"psi-corps-control"})).direct.some(m=>m.type==="error")).toBe(true);
  expect((await view(g,host.token)).seats[0].humanDeckId).toBe("human-diplomacy");
  expect((await g.handle(guest.token,{type:"configureLobby",lobbyId:lobby.lobbyId,addComputerDeckId:"narn-war"})).direct.some(m=>m.type==="error")).toBe(true);
  expect((await view(g,host.token)).seats).toHaveLength(3);
  expect((await g.handle(host.token,{type:"configureLobby",lobbyId:lobby.lobbyId,capacity:MAX_MULTIPLAYER_PLAYERS+1})).direct.some(m=>m.type==="error")).toBe(true);
 });
 it("rejects a Drakh strategy as an extra Londo seat and never leaks another human's deck or opening",async()=>{
  const g=new GameGateway(new MemoryMatchStore()),host=g.openSession("Londo"),guest=g.openSession("Other");
  const lobby=room((await g.handle(host.token,{type:"createLobby",displayName:"Londo",race:"Centauri",humanDeckId:"centauri-shadows",capacity:6})).direct);
  expect((await g.handle(guest.token,{type:"joinLobby",lobbyId:lobby.lobbyId,displayName:"Other",race:"Centauri",humanDeckId:"drakh-pawns"})).direct.some(m=>m.type==="error")).toBe(true);
  check((await g.handle(guest.token,{type:"joinLobby",lobbyId:lobby.lobbyId,displayName:"Other",race:"Centauri",humanDeckId:"centauri-home-intrigue"})).direct);
  const projected=await view(g,guest.token);
  expect(projected.seats.find(s=>s.seatId!==projected.you)).toMatchObject({humanDeckId:undefined,openingRecipe:undefined});
  expect(projected.seats).toHaveLength(2);
 });
 it("starts ten real curated factions, applies their politics, and restores their exact seats after restart",async()=>{
  const store=new MemoryMatchStore(),g=new GameGateway(store);
  const decks=["human-diplomacy","psi-corps-control","human-home-politics","minbari-fleets","minbari-home-warriors","narn-war","narn-home-peace","centauri-shadows","centauri-home-intrigue","non-aligned-coalition"];
  const players=decks.map((_,i)=>g.openSession(`Player${i+1}`));
  const lobby=room((await g.handle(players[0].token,{type:"createLobby",displayName:"Host",race:"Human",humanDeckId:decks[0],capacity:10})).direct);
  for(let i=1;i<players.length;i++)check((await g.handle(players[i].token,{type:"joinLobby",lobbyId:lobby.lobbyId,displayName:"Player",race:"Human",humanDeckId:decks[i]})).direct);
  check((await g.handle(players[0].token,{type:"startMatch",lobbyId:lobby.lobbyId})).direct);
  const engine=g.engineForSeat(players[0].token)!;expect(engine.state.factions).toHaveLength(10);
  for(const player of players){
   const client=new MatchSession();client.token=player.token;client.lobby=await view(g,player.token);
   const sent:ClientMessage[]=[];Reflect.set(client,"send",(m:ClientMessage)=>sent.push(m));
   await client.prepareSeat();for(const message of sent)check((await g.handle(player.token,message)).direct);
   client.lobby=await view(g,player.token);client.observation=engine.project(client.lobby.you!);sent.length=0;
   expect(await client.selectOpeningFromHand()).toBe(true);
   for(const message of sent)check((await g.handle(player.token,message)).direct);
  }
  expect(engine.state.status).toBe("playing");expect(engine.state.initiative).toHaveLength(10);
  const [earth,psi,home]=engine.state.factions;
  expect(psi.psiCorps).toBe(true);expect(home.homeFaction).toBe(true);
  expect(engine.state.tensions[`${earth.factionId}->${psi.factionId}`]).toBe(2);
  expect(Reflect.get(engine,"councilVoter").call(engine,earth)).toBe(true);
  expect(Reflect.get(engine,"councilVoter").call(engine,psi)).toBe(false);
  expect(Reflect.get(engine,"councilVoter").call(engine,home)).toBe(false);
  // R1 p30: a forced same-race war includes the third faction, once only.
  const unrest=[earth,psi,home].map(f=>f.unrest);
  Reflect.get(engine,"declareWar").call(engine,earth.seatId,psi.seatId,"forced");
  expect(engine.state.civilWarRaces).toContain("Human");
  expect([earth,psi,home].map(f=>f.unrest)).toEqual(unrest.map(n=>n+1));
  expect(engine.state.relations.filter(r=>r.kind==="war")).toHaveLength(3);
  expect(Reflect.get(engine,"blockedMilitary").call(engine,earth.seatId,home.seatId)).toBe(false);
  Reflect.get(engine,"declareWar").call(engine,earth.seatId,psi.seatId,"forced");
  expect([earth,psi,home].map(f=>f.unrest)).toEqual(unrest.map(n=>n+1));
  const reloaded=new GameGateway(store);expect(await reloaded.resume(engine.state.matchId)).toBe(true);
  expect(reloaded.engineForSeat(players[0].token)!.state.factions.map(f=>[f.factionId,f.homeFaction,f.psiCorps])).toEqual(engine.state.factions.map(f=>[f.factionId,f.homeFaction,f.psiCorps]));
 });
});
