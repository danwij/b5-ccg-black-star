import { expect, it, vi } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { playerResources, playerResourceLayout, resourceDescription, resourceHudLayout } from "./player-resources";
import { matchPresentation } from "./table-preview/match-presentation";
import { TablePreviewScreen } from "./table-preview/table-preview-screen";
import { createDemoState } from "./table-preview/demo-state";
import { Rectangle, TextBlock } from "@babylonjs/gui";
import { TableScreen } from "./table-screen";

function observation(count=5): SeatObservation {
  return {recipient:"seat-1",cards:[],hand:[],deckCounts:{},opponentHandCounts:{},discardCounts:{},
    globals:{babylon5Influence:4,shadowInfluence:3,vorlonInfluence:2},factions:Array.from({length:count},(_,i)=>({
      seatId:`seat-${i+1}`,displayName:`Commander ${i+1} with a very long name`,race:"Human",influenceRating:7+i,
      availableInfluence:3+i,appliedInfluence:4,temporaryInfluence:0,power:12+i,unrest:i,powerBreakdown:[{label:"Authoritative power",amount:12+i}],
    }))} as unknown as SeatObservation;
}
it("keeps all public seats and authoritative power when the focused opponent changes",()=>{
  const input=observation(),first=matchPresentation(input,[],"seat-2"),last=matchPresentation(input,[],"seat-5");
  expect(first.crystalInfluence.map(value=>value.seatId)).toEqual(["seat-1","seat-2"]);
  expect(last.crystalInfluence.map(value=>value.seatId)).toEqual(["seat-1","seat-5"]);
  expect(first.resourcePlayers).toEqual(last.resourcePlayers);expect(last.resourcePlayers).toHaveLength(5);
  expect(last.resourcePlayers?.[4]).toMatchObject({available:7,rating:11,power:16});
  expect(last.resourcePlayers?.[4]?.unrest).toBe(4);
  expect(resourceDescription(last.resourcePlayers![4])).toContain("Unrest 4");
  expect(resourceDescription(last.resourcePlayers![4])).toContain("Influence 7/11 available/rating; applied 4, temporary 0; Power 16");
});
it.each([[320,568],[390,844],[568,320],[844,390],[768,1024],[1024,768],[1280,800]])("keeps every resource cell legible and disjoint at %sx%s",(width,height)=>{
  for(const count of [2,4,5]) {
    const values=playerResources(observation(count)),layout=playerResourceLayout(width,values);
    expect(layout.cells).toHaveLength(count);
    for(const cell of layout.cells){expect(cell.x).toBeGreaterThanOrEqual(0);expect(cell.x+cell.w).toBeLessThanOrEqual(width);expect(cell.y+cell.h).toBeLessThanOrEqual(layout.height);expect(cell.metrics).toContain("Power");expect(cell.name).toMatch(/Unrest \d+$/);}
    for(let i=0;i<layout.cells.length;i++)for(const b of layout.cells.slice(i+1)){const a=layout.cells[i];expect(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y).toBe(true);}
    if(width<900){const hud=resourceHudLayout(width,height,width<480?156:100,values);expect(hud.height+52+(width<480?156:100)).toBeLessThanOrEqual(height);}
  }
});
it("reserves enough width for spent, temporary and large numeric values",()=>{
  const values=playerResources(observation(2));Object.assign(values[0],{available:999,rating:1000,temporary:12,power:1234});
  const layout=playerResourceLayout(320,values);expect(layout.cells[0].metrics).toBe("Inf 999/1000 +12 temp · Power 1234");
  expect(layout.cells[0].w).toBe(296);expect(layout.cells[1].y).toBeGreaterThan(layout.cells[0].y);
});
it.each([[320,568],[568,320],[768,1024]])("renders every compact 3D seat above the board at %sx%s",(width,height)=>{
  const input=observation(5),presentation=matchPresentation(input,[]),panel=new Rectangle(),hud=new Rectangle(),text=new TextBlock();
  const view=new TablePreviewScreen({clientWidth:width,clientHeight:height} as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}});
  Object.assign(view,{state:createDemoState([]),controlPanel:panel,phoneHud:hud,phoneHudText:text,live:{presentation,status:"",actions:[],onAction(){}}});
  try {
    Reflect.get(view,"fitControlPanel").call(view);
    const labels=Reflect.get(view,"phoneResourceLabels") as Map<string,TextBlock>;expect(labels.size).toBe(5);
    for(const value of presentation.resourcePlayers!)expect(labels.get(value.seatId)?.text).toContain(`Power ${value.power}`);
    const chrome=Reflect.get(view,"chromeLayout").call(view);expect(Number.parseFloat(String(hud.height))).toBe(chrome.board.y);
    expect(view.getControlScreenRects()[1].h).toBe(chrome.board.y);
    const show=vi.fn();Reflect.set(view,"showPowerDetails",show);view.perform("power:seat-5");expect(show).toHaveBeenCalledWith(presentation.resourcePlayers![4],true);
    expect(view.getActions()).toContainEqual({id:"power:seat-5",label:"Commander 5 with a very long name: Power 16; show calculation",disabled:false});
  }finally{hud.dispose();panel.dispose();}
});
it("releases the compact board inset when the match header shows faction resources",()=>{
  const presentation=matchPresentation(observation(5),[]);
  const view=new TablePreviewScreen({clientWidth:390,clientHeight:726} as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}});
  const panel=new Rectangle(),hud=new Rectangle();
  Object.assign(view,{state:createDemoState([]),controlPanel:panel,phoneHud:hud,live:{matchHeaderVisible:true,presentation,status:"",actions:[],onAction(){}}});
  try {
    Reflect.get(view,"fitControlPanel").call(view);
    expect(hud.isVisible).toBe(false);
    expect(Reflect.get(view,"chromeLayout").call(view).board.y).toBe(0);
  } finally { hud.dispose();panel.dispose(); }
});
it("blocks 2D card activation through the resource strip",()=>{
  const view=Object.create(TableScreen.prototype) as TableScreen,onInspect=vi.fn();
  Object.assign(view,{resourcesTop:0,resourcesBottom:52,browsingDiscardSeat:null,hits:[{id:"card:a",x:0,y:0,w:100,h:100,kind:"card",viewRef:"a"}],handlers:{onInspect}});
  expect(view.touchTarget(20,20)).toBe("resources");view.handlePointer(20,20);expect(onInspect).not.toHaveBeenCalled();
});
it("keeps the lab toolbar above the resource strip interactive",()=>{
  const view=Object.create(TableScreen.prototype) as TableScreen,onLabSeat=vi.fn();
  Object.assign(view,{resourcesTop:72,resourcesBottom:124,browsingDiscardSeat:null,hits:[{id:"lab:seat:seat-2",x:0,y:0,w:100,h:44,kind:"menu"}],handlers:{onLabSeat}});
  view.handlePointer(20,20);expect(onLabSeat).toHaveBeenCalledExactlyOnceWith("seat-2");
});
