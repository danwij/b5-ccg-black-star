import { expect, it, vi } from "vitest";
import type { LobbyView } from "@b5/protocol";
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
 expect(counts.map(action=>action.id)).toEqual(["capacity:2","capacity:3","capacity:4","capacity:5"]);
 expect(counts.filter(action=>action.selected).map(action=>action.id)).toEqual(["capacity:3"]);
 expect(screen.getActions().some(action=>action.id==="lobby-next")).toBe(false);
 const selected=screen.hits.find(hit=>hit.id==="menu:capacity:3")!;
 expect(selected.y+selected.h).toBeLessThan(height);
 screen.dispose();
});
it("keeps all five seats' controls accessible in one scrolling setup and protects occupied capacity",()=>{
 const lobby=room();lobby.capacity=5;lobby.hostSeatId=lobby.you!;
 lobby.seats=Array.from({length:5},(_,i)=>({...lobby.seats[0],seatId:i?`bot-${i}`:lobby.you!,controller:i?"computer" as const:"human" as const,displayName:`Seat ${i+1}`}));
 const screen=new LobbyScreen();screen.show(390,844,lobby,null,"Lobby open");
 const actions=screen.getActions();
 expect(actions.filter(action=>action.id.startsWith("deck:"))).toHaveLength(4);
 expect(actions.filter(action=>action.id.startsWith("capacity:")&&action.disabled)).toHaveLength(3);
 expect(actions.find(action=>action.id==="start")?.disabled).toBe(false);
 expect(screen.revealAction("deck:bot-4")).toBe(true);
 const hit=screen.hits.find(hit=>hit.id==="menu:deck:bot-4")!;
 expect(hit).toBeDefined();expect(screen.hit(hit.x+hit.w/2,hit.y+hit.h/2)).toBe("deck:bot-4");
 const count=screen.hits.find(hit=>hit.id==="menu:capacity:2")!;
 expect(screen.hit(count.x+count.w/2,count.y+count.h/2)).toBeNull();
 screen.dispose();
});
