import {describe,it,expect} from 'vitest';
import {GameGateway} from './gateway';
import {MemoryMatchStore} from './store';
import {practiceDeckSummaries} from './practice-decks';
import type {ClientMessage,ServerMessage} from '@b5/protocol';
import {phase2DuelDeck} from '@b5/card-catalog';
import {MatchSession} from '../../client/src/match-session';
function room(messages:ServerMessage[]){const m=messages.find(m=>m.type==='lobby');if(m?.type!=='lobby')throw Error('No lobby');return m.lobby;}
describe('configurable multiplayer lobbies',()=>{
 it('lets each human select their own curated deck and keeps opening recipes private',async()=>{
  const g=new GameGateway(new MemoryMatchStore()),host=g.openSession('Host'),guest=g.openSession('Guest');
  const l=room((await g.handle(host.token,{type:'createLobby',displayName:'Host',race:'Human',capacity:3})).direct);
  await g.handle(guest.token,{type:'joinLobby',lobbyId:l.lobbyId,displayName:'Guest',race:'Narn'});
  await g.handle(host.token,{type:'configureLobby',lobbyId:l.lobbyId,addComputerRace:'Centauri'});
  for(const player of [host,guest]){
   const view=room((await g.handle(player.token,{type:'authenticate',token:player.token})).direct),own=view.seats.find(s=>s.seatId===view.you)!;
   const deck=view.computerDecks!.find(d=>d.race===own.race)!;
   const result=await g.handle(player.token,{type:'configureLobby',lobbyId:l.lobbyId,humanDeckId:deck.id});
   expect(result.direct.some(m=>m.type==='error')).toBe(false);
  }
  await g.handle(host.token,{type:'startMatch',lobbyId:l.lobbyId});
  for(const [player,race] of [[host,'Human'],[guest,'Narn']] as const){await g.handle(player.token,{type:'acknowledge',lobbyId:l.lobbyId});await g.handle(player.token,{type:'submitDeck',lobbyId:l.lobbyId,deck:phase2DuelDeck(race)});}
  const engine=g.engineForSeat(host.token)!;
  for(const player of [host,guest]){
   const view=room((await g.handle(player.token,{type:'authenticate',token:player.token})).direct);
   expect(view.seats.find(s=>s.seatId===view.you)?.openingRecipe).toBeDefined();
   expect(view.seats.filter(s=>s.seatId!==view.you&&s.controller==='human').every(s=>!s.humanDeckId&&!s.openingRecipe)).toBe(true);
   const session=new MatchSession({});session.lobby=view;session.observation=engine.project(view.you!);
   const sent:ClientMessage[]=[];Reflect.set(session,'send',(message:ClientMessage)=>sent.push(message));
   expect(await session.selectOpeningFromHand(),JSON.stringify({recipe:view.seats.find(s=>s.seatId===view.you)?.openingRecipe,hand:session.observation.hand.map(c=>({id:c.definitionId,name:c.name}))})).toBe(true);
   const message=sent.find(m=>m.type==='selectOpening');if(!message)throw new Error('No opening command');
   const result=await g.handle(player.token,message);expect(result.direct.some(m=>m.type==='commandResult'&&!m.ok)).toBe(false);
  }
  expect(engine.state.status).toBe('playing');
 });
 it('completes five-seat setup including a curated computer deck and the Non-Aligned opening',async()=>{
  const g=new GameGateway(new MemoryMatchStore()),h=g.openSession('Host');
  const l=room((await g.handle(h.token,{type:'createLobby',displayName:'Host',race:'Human',capacity:5})).direct);
  for(const race of ['Narn','Centauri','Minbari','Non-Aligned'])await g.handle(h.token,{type:'configureLobby',lobbyId:l.lobbyId,addComputerRace:race});
  const configured=room((await g.handle(h.token,{type:'authenticate',token:h.token})).direct);
  const narn=configured.seats.find(s=>s.race==='Narn')!,deck=configured.computerDecks?.find(d=>d.race==='Narn');
  expect(deck).toBeDefined();
  await g.handle(h.token,{type:'configureLobby',lobbyId:l.lobbyId,updateComputerSeat:narn.seatId,computerDeckId:deck!.id});
  const started=await g.handle(h.token,{type:'startMatch',lobbyId:l.lobbyId});
  expect(started.direct.filter(m=>m.type==='error')).toEqual([]);
  const engine=g.engineForSeat(h.token)!;
  await g.handle(h.token,{type:'acknowledge',lobbyId:l.lobbyId});
  await g.handle(h.token,{type:'submitDeck',lobbyId:l.lobbyId,deck:phase2DuelDeck('Human')});
  const cards=engine.project('seat-1').hand,amb=cards.find(c=>c.name?.includes('Ambassador'))!;
  const others=['character','fleet','event'].map(type=>cards.find(c=>c.primaryType===type&&c.viewRef!==amb.viewRef)!.viewRef);
  await g.handle(h.token,{type:'selectOpening',lobbyId:l.lobbyId,ambassadorId:amb.viewRef,otherIds:others});
  expect(engine.state.factions).toHaveLength(5);
  expect(engine.state.status).toBe('playing');
  expect(engine.state.openingsSelected['seat-5']).toBe(true);
 });
 it('rebinds an existing member to the room explicitly selected by join code',async()=>{
  const g=new GameGateway(new MemoryMatchStore()),h=g.openSession('Host');
  const first=room((await g.handle(h.token,{type:'createLobby',displayName:'Host',race:'Human',capacity:2})).direct);
  await g.handle(h.token,{type:'configureLobby',lobbyId:first.lobbyId,addComputerRace:'Narn'});
  await g.handle(h.token,{type:'startMatch',lobbyId:first.lobbyId});
  const firstEngine=g.engineForSeat(h.token);
  const second=room((await g.handle(h.token,{type:'createLobby',displayName:'Host',race:'Human',capacity:2})).direct);
  expect(second.lobbyId).not.toBe(first.lobbyId);
  expect(g.engineForSeat(h.token)).toBeNull();
  await g.handle(h.token,{type:'joinLobby',privateCode:first.privateCode!,displayName:'Host',race:'Human'});
  expect(g.engineForSeat(h.token)).toBe(firstEngine);
 });
 it('locks a mixed roster before constructing an engine and preserves trusted usernames',async()=>{
  const store=new MemoryMatchStore(),g=new GameGateway(store),host=g.openSession('Host'),guest=g.openSession('Guest');
  const l=room((await g.handle(host.token,{type:'createLobby',displayName:'spoof',race:'Human',capacity:4})).direct);
  expect(l.seats[0].displayName).toBe('Host');
  await g.handle(host.token,{type:'configureLobby',lobbyId:l.lobbyId,addComputerRace:'Minbari'});
  await g.handle(host.token,{type:'configureLobby',lobbyId:l.lobbyId,addComputerRace:'Centauri'});
  await g.handle(guest.token,{type:'joinLobby',lobbyId:l.lobbyId,displayName:'spoof',race:'Narn'});
  expect(g.engineForSeat(host.token)).toBeNull();
  const denied=await g.handle(guest.token,{type:'configureLobby',lobbyId:l.lobbyId,capacity:5});
  expect(denied.direct.some(m=>m.type==='error')).toBe(true);
  await g.handle(host.token,{type:'startMatch',lobbyId:l.lobbyId});
  expect(g.engineForSeat(host.token)?.state.factions).toHaveLength(4);
  expect(g.engineForSeat(host.token)?.state.factions[3].displayName).toBe('Guest');
  const reload=new GameGateway(store);await reload.resume(g.engineForSeat(host.token)!.state.matchId);
  expect(reload.engineForSeat(host.token)?.state.factions).toHaveLength(4);
 });
 it('requires a full roster and rejects duplicate bot factions',async()=>{
  const g=new GameGateway(new MemoryMatchStore()),h=g.openSession('Host');
  const l=room((await g.handle(h.token,{type:'createLobby',displayName:'Host',race:'Human',capacity:3})).direct);
  expect((await g.handle(h.token,{type:'startMatch',lobbyId:l.lobbyId})).direct.some(m=>m.type==='error')).toBe(true);
  expect((await g.handle(h.token,{type:'configureLobby',lobbyId:l.lobbyId,addComputerRace:'Human'})).direct.some(m=>m.type==='error')).toBe(true);
  await g.handle(h.token,{type:'configureLobby',lobbyId:l.lobbyId,addComputerRace:'Narn'});
  await g.handle(h.token,{type:'configureLobby',lobbyId:l.lobbyId,addComputerRace:'Minbari'});
  await g.handle(h.token,{type:'startMatch',lobbyId:l.lobbyId});
  expect(g.engineForSeat(h.token)?.state.factions).toHaveLength(3);
 });
});

describe('opening a fresh table after practice',()=>{
 it('does not restore practice during new-table authentication and derives race from the chosen faction',async()=>{
  const g=new GameGateway(new MemoryMatchStore()),host=g.openSession('Host');
  const practice=room((await g.handle(host.token,{type:'createPractice',displayName:'Host',playerDeckId:'human-diplomacy',computerDeckId:'narn-war'})).direct);
  const reconnect=await g.handle(host.token,{type:'authenticate',token:host.token});
  expect(room(reconnect.direct).lobbyId).toBe(practice.lobbyId);
  const fresh=await g.handle(host.token,{type:'authenticate',token:host.token,restoreMatch:false});
  expect(fresh.direct.map(m=>m.type)).toEqual(['session']); expect(fresh.projections).toEqual([]);
  const deck=practiceDeckSummaries().find(d=>d.race==='Centauri'&&!d.unavailableReason)!;
  const lobby=room((await g.handle(host.token,{type:'createLobby',displayName:'Host',race:'Human',humanDeckId:deck.id,capacity:2})).direct);
  expect(lobby.lobbyId).not.toBe(practice.lobbyId);expect(lobby.matchId).toBeNull();
  expect(lobby.seats[0]).toMatchObject({race:'Centauri',humanDeckId:deck.id});
  expect(g.engineForSeat(host.token)).toBeNull();
  await g.handle(host.token,{type:'configureLobby',lobbyId:lobby.lobbyId,addComputerRace:'Narn'});
  const started=room((await g.handle(host.token,{type:'startMatch',lobbyId:lobby.lobbyId})).direct);
  const client=new MatchSession();client.lobby=started;client.token=host.token;
  const sent:ClientMessage[]=[];Reflect.set(client,'send',(message:ClientMessage)=>sent.push(message));
  await client.prepareSeat();
  expect(sent.find(m=>m.type==='submitDeck')).toEqual({type:'submitDeck',lobbyId:lobby.lobbyId});
  for(const message of sent) expect((await g.handle(host.token,message)).direct.some(m=>m.type==='error'||m.type==='commandResult'&&!m.ok)).toBe(false);
  const view=room((await g.handle(host.token,{type:'authenticate',token:host.token})).direct);
  client.lobby=view;client.observation=g.engineForSeat(host.token)!.project(view.you!);sent.length=0;
  expect(await client.selectOpeningFromHand()).toBe(true);
  for(const message of sent)await g.handle(host.token,message);
  expect(g.engineForSeat(host.token)!.state.status).toBe('playing');
 });
});
