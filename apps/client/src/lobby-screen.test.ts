import { expect, it, vi } from "vitest";
import { availableFactionDecks, type LobbyView } from "@b5/protocol";
import type { SeatObservation } from "@b5/rules-api";
import { LobbyScreen, lobbyMobileLayout, lobbySetupActions } from "./lobby-screen";

vi.mock("pixi.js", async original => {
  const pixi=await original<typeof import("pixi.js")>();
  return {...pixi,Text:class extends pixi.Container {
    private options: {text:string;style:{wordWrapWidth?:number}};
    constructor(options:{text:string;style:{wordWrapWidth?:number}}){super();this.options=options;}
    get height(){return this.options.text.split("\n").reduce((sum,line)=>sum+Math.max(1,Math.ceil(line.length/Math.max(1,(this.options.style.wordWrapWidth??10000)/7)))*18,0);}
  }};
});
function room(): LobbyView {
  return {lobbyId:"room",status:"open",matchId:null,manifestHash:null,rulesTitle:"Published original rules",practice:false,
    privateCode:"ABC123",you:"host",deckErrors:{},unavailablePresets:[],seats:["host","guest"].map(seatId=>({seatId,
      displayName:`${seatId} ${"Long commander name ".repeat(6)}`,race:"Human",designations:["Ambassador","Inner Circle"],
      controller:"human",deckReady:false,acknowledged:false}))};
}
it("exposes setup actions only when a lobby and both human seats are ready for setup",()=>{
  expect(lobbySetupActions(null,null)).toEqual([]);
  const lobby=room(); lobby.seats.pop(); expect(lobbySetupActions(lobby,null)).toEqual([]);
  lobby.seats=room().seats; expect(lobbySetupActions(lobby,null).map(action=>action.id)).toEqual(["ready"]);
  lobby.seats[0].deckReady=true; lobby.seats[0].acknowledged=true;
  expect(lobbySetupActions(lobby,null)).toEqual([]);
  expect(lobbySetupActions(lobby,{status:"setup",hand:[{}]} as SeatObservation).map(action=>action.id)).toEqual(["opening"]);
  expect(lobbySetupActions(lobby,{status:"playing",hand:[{}]} as SeatObservation)).toEqual([]);
});
it.each([[320,568],[390,844],[568,320],[844,390],[932,430],[768,1024]])("pins touch setup controls while long lobby details scroll at %sx%s",(width,height)=>{
  const lobby=room(),screen=new LobbyScreen();
  screen.show(width,height,lobby,{status:"setup",hand:[{}]} as SeatObservation,"A long status message. ".repeat(400));
  try {
    for(const hit of screen.hits){expect(hit.x).toBeGreaterThanOrEqual(0);expect(hit.x+hit.w).toBeLessThanOrEqual(width);expect(hit.y+hit.h).toBeLessThanOrEqual(height);expect(hit.h).toBeGreaterThanOrEqual(44);}
    const layout=lobbyMobileLayout(width,height,2), body=Reflect.get(screen,"body");
    const before=body.y; expect(screen.scrollAt(30,layout.body.y+10,10000)).toBe(true); expect(body.y).toBeLessThan(before);
    const ready=screen.hits.find(hit=>hit.id==="menu:ready")!;
    expect(screen.hit(ready.x+ready.w/2,ready.y+ready.h/2)).toBe("ready");
    expect(screen.scrollAt(30,ready.y+ready.h/2,50)).toBe(false);
  } finally {screen.dispose();}
});
it.each([[1024,768],[1280,800],[1920,1080]])("preserves desktop lobby control geometry at %sx%s",(width,height)=>{
  const screen=new LobbyScreen();screen.show(width,height,room(),null,"Lobby open");
  expect(screen.hits[0]).toMatchObject({x:width-150,y:16,w:130,h:36});
  expect(screen.hits.find(hit=>hit.id==="menu:ready")).toMatchObject({x:48,w:440,h:48});screen.dispose();
});

it.each([[390,844],[844,390],[1280,800]])("shows every player count with its current selection at %sx%s",(width,height)=>{
 const lobby=room();lobby.capacity=3;lobby.hostSeatId=lobby.you!;
 const screen=new LobbyScreen();screen.show(width,height,lobby,null,"Lobby open");
 const counts=screen.getActions().filter(action=>action.id.startsWith("capacity:"));
 expect(counts.map(action=>action.id)).toEqual(Array.from({length:9},(_,i)=>`capacity:${i+2}`));
 expect(counts.filter(action=>action.selected).map(action=>action.id)).toEqual(["capacity:3"]);
 expect(screen.getActions().some(action=>action.id==="lobby-next")).toBe(false);
 const selected=screen.hits.find(hit=>hit.id==="menu:capacity:3")!;
 expect(selected.y+selected.h).toBeLessThan(height);
 screen.dispose();
});
it("keeps all ten seats' controls accessible in one scrolling setup and protects occupied capacity",()=>{
 const lobby=room();lobby.capacity=10;lobby.hostSeatId=lobby.you!;
 lobby.seats=Array.from({length:10},(_,i)=>({...lobby.seats[0],seatId:i?`bot-${i}`:lobby.you!,controller:i?"computer" as const:"human" as const,displayName:`Seat ${i+1}`}));
 const screen=new LobbyScreen();screen.show(390,844,lobby,null,"Lobby open");
 const actions=screen.getActions();
 expect(actions.filter(action=>action.id.startsWith("deck:"))).toHaveLength(9);
 expect(actions.filter(action=>action.id.startsWith("capacity:")&&action.disabled)).toHaveLength(8);
 expect(actions.find(action=>action.id==="start")?.disabled).toBe(false);
 expect(screen.revealAction("deck:bot-9")).toBe(true);
 const hit=screen.hits.find(hit=>hit.id==="menu:deck:bot-9")!;
 expect(hit).toBeDefined();expect(screen.hit(hit.x+hit.w/2,hit.y+hit.h/2)).toBe("deck:bot-9");
 const count=screen.hits.find(hit=>hit.id==="menu:capacity:2")!;
 expect(screen.hit(count.x+count.w/2,count.y+count.h/2)).toBeNull();
 screen.dispose();
});

it("lets the host invite each online player in the menu to an open seat, and no one else",()=>{
 const lobby=room();lobby.capacity=3;lobby.hostSeatId=lobby.you!;
 const host=new LobbyScreen();host.show(1280,800,lobby,null,"Lobby open",["Alice","Bob"]);
 expect(host.getActions().filter(action=>action.id.startsWith("invite:")).map(action=>[action.id,action.label])).toEqual([["invite:Alice","Invite Alice"],["invite:Bob","Invite Bob"]]);
 const button=host.hits.find(hit=>hit.id==="menu:invite:Bob")!;
 expect(host.hit(button.x+1,button.y+1)).toBe("invite:Bob");host.dispose();
 const guest=new LobbyScreen();guest.show(1280,800,{...lobby,you:"guest"},null,"Lobby open",["Alice"]);
 expect(guest.getActions().some(action=>action.id.startsWith("invite:"))).toBe(false);guest.dispose();
 const full=new LobbyScreen();full.show(1280,800,{...lobby,capacity:2},null,"Lobby open",["Alice"]);
 expect(full.getActions().some(action=>action.id.startsWith("invite:"))).toBe(false);full.dispose();
});

function raceRoom(power=40,lead=20,problem:string|null=null): LobbyView {
 const lobby=room();lobby.capacity=6;lobby.hostSeatId=lobby.you!;lobby.raceTeams={power,lead,problem};
 lobby.seats=[["host","Human"],["bot-1","Narn"],["guest","Human"]].map(([seatId,race])=>({...lobby.seats[0],seatId,race,displayName:seatId,controller:seatId.startsWith("bot")?"computer" as const:"human" as const}));
 return lobby;
}
const shown=(lobby:LobbyView,width=1280,height=800,admin=true)=>{const screen=new LobbyScreen(admin);screen.show(width,height,lobby,null,"Lobby open");const actions=screen.getActions();screen.dispose();return actions;};

it.each([[390,844],[844,390],[1280,800]])("offers one to four opposing races and both values at %sx%s",(width,height)=>{
 const actions=shown(raceRoom(),width,height);
 expect(actions.filter(action=>action.id.startsWith("capacity:")).map(action=>[action.id,action.label,action.disabled])).toEqual([
  ["capacity:4","1 opposing race",false],["capacity:6","2 opposing races · selected",false],["capacity:8","3 opposing races",false],["capacity:10","4 opposing races",false]]);
 expect(actions.find(action=>action.id==="race:39:20")).toMatchObject({label:"Power to win 39",disabled:false});
 expect(actions.find(action=>action.id==="race:40:19")).toMatchObject({label:"Major Victory lead 19",disabled:false});
 expect(actions.filter(action=>["race:41:20","race:40:21"].includes(action.id)).map(action=>action.disabled)).toEqual([true,true]);
 expect(actions.some(action=>action.id==="fill")).toBe(true);
});
it("stops both values at their lower limits",()=>{
 const actions=shown(raceRoom(30,10));
 expect(actions.filter(action=>["race:29:10","race:30:9"].includes(action.id)).map(action=>action.disabled)).toEqual([true,true]);
 expect(actions.find(action=>action.id==="race:31:10")?.disabled).toBe(false);
});
it("keeps start closed while a race lacks its partner",()=>{
 const lobby=raceRoom(40,20,"Each race needs exactly two factions. Find a partner for Narn.");
 lobby.capacity=4;lobby.seats=[...lobby.seats,{...lobby.seats[1],seatId:"bot-2",race:"Minbari"}];
 expect(shown(lobby).find(action=>action.id==="start")?.disabled).toBe(true);
 lobby.seats[3].race="Narn";lobby.raceTeams!.problem=null;
 expect(shown(lobby).find(action=>action.id==="start")?.disabled).toBe(false);
});
it("lets only the host change the mode, and only race tables fill",()=>{
 const guest=raceRoom();guest.you="guest";
 expect(shown(guest).some(action=>/^(mode|race|fill)/.test(action.id))).toBe(false);
 const free=room();free.capacity=4;free.hostSeatId=free.you!;
 const actions=shown(free);
 expect(actions.find(action=>action.id==="mode:free")?.selected).toBe(true);
 expect(actions.some(action=>action.id==="race:35:15")).toBe(true);
 expect(actions.some(action=>action.id==="fill")).toBe(false);
});
it("offers the mode to admins only, and shows a race table to everyone at it",()=>{
  const free=room();free.capacity=4;free.hostSeatId=free.you!;
  expect(shown(free,1280,800,false).some(action=>/^(mode|race|fill)/.test(action.id))).toBe(false);
  expect(shown(free,390,844,false).some(action=>/^(mode|race|fill)/.test(action.id))).toBe(false);
  const guest=raceRoom();guest.you="guest";
  expect(shown(guest,1280,800,false).filter(action=>action.id.startsWith("capacity:")).map(action=>action.label)).toContain("2 opposing races · selected");
});
it("offers no third faction of one race at a race table",()=>{
 const lobby=raceRoom();
 lobby.computerDecks=[["home","Human","Human:home-faction"],["narn","Narn","Narn:home-faction"]].map(([id,race,factionKey])=>({id,title:id,race,factionKey}));
 expect(availableFactionDecks(lobby).map(deck=>deck.id)).toEqual(["narn"]);
 expect(availableFactionDecks(lobby,"guest").map(deck=>deck.id)).toEqual(["home","narn"]);
 delete lobby.raceTeams;expect(availableFactionDecks(lobby).map(deck=>deck.id)).toEqual(["home","narn"]);
});
