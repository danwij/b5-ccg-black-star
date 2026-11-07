import { expect, it } from "vitest";
import { phase2DuelDeck } from "@b5/card-catalog";
import { GameGateway } from "./gateway";
import { MemoryMatchStore } from "./store";

it("notifies the waiting host when a guest joins, using each recipient's own lobby view",async()=>{
  const gateway=new GameGateway(new MemoryMatchStore());
  const host=gateway.openSession("Host"),guest=gateway.openSession("Guest");
  const created=await gateway.handle(host.token,{type:"createLobby",displayName:"Host",race:"Human",practice:false,privateRoom:true});
  const opened=created.direct.find(message=>message.type==="lobby"); if(opened?.type!=="lobby")throw new Error("Missing lobby");
  const joined=await gateway.handle(guest.token,{type:"joinLobby",privateCode:opened.lobby.privateCode!,displayName:"Guest",race:"Narn"});
  const hostUpdate=joined.projections.find(entry=>entry.token===host.token && entry.message.type==="lobby")?.message;
  const guestUpdate=joined.direct.find(message=>message.type==="lobby");
  expect(hostUpdate?.type).toBe("lobby"); expect(guestUpdate?.type).toBe("lobby");
  if(hostUpdate?.type!=="lobby"||guestUpdate?.type!=="lobby")throw new Error("Missing recipient lobby updates");
  expect(hostUpdate.lobby.seats).toHaveLength(2);expect(hostUpdate.lobby.you).toBe("seat-1");expect(guestUpdate.lobby.you).toBe("seat-2");
  expect(hostUpdate.lobby.matchId).toBeTruthy();
  expect(JSON.stringify(hostUpdate)).not.toContain(host.token);expect(JSON.stringify(hostUpdate)).not.toContain(guest.token);
  const acknowledged=await gateway.handle(guest.token,{type:"acknowledge",lobbyId:opened.lobby.lobbyId});
  const ack=acknowledged.projections.find(entry=>entry.token===host.token && entry.message.type==="lobby")?.message;
  expect(ack?.type==="lobby" && ack.lobby.seats.find(seat=>seat.seatId==="seat-2")?.acknowledged).toBe(true);
  await gateway.handle(host.token,{type:"acknowledge",lobbyId:opened.lobby.lobbyId});
  const submitted=await gateway.handle(host.token,{type:"submitDeck",lobbyId:opened.lobby.lobbyId,deck:phase2DuelDeck("Human")});
  const ready=submitted.projections.find(entry=>entry.token===guest.token && entry.message.type==="lobby")?.message;
  expect(ready?.type==="lobby" && ready.lobby.seats.find(seat=>seat.seatId==="seat-1")?.deckReady).toBe(true);
});
