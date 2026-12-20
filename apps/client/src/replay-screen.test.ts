import { expect, it, vi } from "vitest";
import { Container } from "pixi.js";
import type { ReplayFrame, ReplaySummary } from "@b5/protocol";
import { ReplayPlayback } from "./replay-playback";
import { ReplayScreen } from "./replay-screen";
import { replayArchiveLayout } from "./replay-archive-layout";
import { layoutReplayTransport } from "./replay-transport";
import { bindTouchTaps } from "./touch-tap";

vi.mock("pixi.js",async original=>{
  const pixi=await original<typeof import("pixi.js")>();
  return {...pixi,Text:class extends pixi.Container {
    constructor(private options:{text:string;style:{wordWrapWidth?:number}}){super();}
    get height(){return this.options.text.split("\n").reduce((sum,line)=>sum+Math.max(1,Math.ceil(line.length/Math.max(1,(this.options.style.wordWrapWidth??10000)/7)))*18,0);}
  }};
});
vi.mock("./table-screen",()=>({TableScreen:class {root=new Container();touchTarget=()=>"card:example";handlePointer=vi.fn();show=vi.fn();getConflictControls=()=>[];discardBrowserSeat=()=>null;}}));

function fixture(width=320,height=568) {
  const elements:unknown[]=[];
  vi.stubGlobal("document",{createElement:()=>({textContent:"",addEventListener:vi.fn(),setAttribute:vi.fn(),focus:vi.fn()})});
  const a11y={replaceChildren(){elements.length=0;},append(...items:unknown[]){elements.push(...items);}} as unknown as HTMLElement;
  const screen=new ReplayScreen([],{} as HTMLCanvasElement,a11y,()=>"2d",vi.fn(),vi.fn(),vi.fn(),vi.fn());
  const games=Array.from({length:8},(_,i)=>({id:`game-${i}`,startedAt:"2026-11-07T10:00:00Z",source:"match",
    status:i===1?"playing":"finished",hasHuman:true,lastSequence:237,
    players:[{seatId:"player",name:"A long commander name",deckName:"A very long deck title ".repeat(100),controller:"human"}]})) as ReplaySummary[];
  Object.assign(screen,{width,height,games,message:"",active:true});
  Reflect.get(screen,"showList").call(screen);
  return {screen,elements,hit:(id:string)=>Reflect.get(screen,"hits").find((hit:{id:string})=>hit.id===id),rows:()=>Reflect.get(screen,"rowHits")};
}

it("opens a generated conflict token's full rules and standing from replay without a physical card instance", () => {
  const { screen } = fixture();
  const pause = vi.fn(), inspect = vi.fn();
  const token = { viewRef: "conflict-token:pawn", name: "The Secret Masters", primaryType: "conflict", hidden: false, marks: {},
    text: "Initiated by The Secret Masters.\nPlace a Pawn token on the target.",
    conflictToken: { conflictId: "pawn", participationAbilities: ["intrigue", "psi"], oppositionAbilities: ["psi"] } };
  const observation = { cards: [], hand: [], factions: [{ seatId: "human", displayName: "Player" }],
    conflicts: [{ id: "pawn", initiatorSeat: "human", type: "untyped", status: "initiated", tokenCard: token,
      briefing: { targetLabel: "Enemy character", standing: { concealed: false, support: 7, opposition: 4, requiredMargin: 1 }, participants: [] } }] };
  Object.assign(screen, { playback: { pause, frame: { observation } }, inspect });
  screen.perform("conflict-info:conflict-token:pawn");
  expect(pause).toHaveBeenCalledOnce();
  expect(inspect).toHaveBeenCalledOnce();
  const card = inspect.mock.calls[0][0];
  expect(card.viewRef).toBe(token.viewRef);
  expect(card.text).toContain("Place a Pawn token on the target.");
  expect(card.text).toContain("Started by Player\nTarget: Enemy character");
  expect(card.text).toContain("Support 7 · Opposition 4");
  expect(card.text).toContain("Support 7 · Opposition 4 · needs 1");
  expect(card.text).not.toContain("Current margin");
});

it("passes the paused frame's visible attachment context to the inspector", () => {
  const { screen } = fixture();
  const pause = vi.fn(), inspect = vi.fn();
  const parent = {viewRef:"parent",name:"Parent",zone:"support",primaryType:"character",hidden:false};
  const child = {viewRef:"child",name:"Attachment",zone:"support",primaryType:"enhancement",attachedTo:"parent",hidden:false};
  const observation = {cards:[parent,child],hand:[],conflicts:[]};
  Object.assign(screen,{playback:{pause,frame:{observation}},inspect});
  screen.perform("inspect:parent");
  expect(pause).toHaveBeenCalledOnce();
  expect(inspect).toHaveBeenCalledWith(parent, observation.cards);
});

it("offers export in replay controls and downloads the selected game without sending a game command", () => {
  const { screen } = fixture();
  const link = { href: "", download: "", hidden: false, click: vi.fn(), remove: vi.fn() };
  const append = vi.fn(), pause = vi.fn();
  vi.stubGlobal("document", { createElement: vi.fn(() => link), body: { append } });
  try {
    Object.assign(screen, { summary: { id: "selected-game" },
      playback: { pause, frame: { observation: { factions: [] } } } });
    vi.spyOn(screen, "show").mockResolvedValue();
    expect(Reflect.get(screen, "controls").call(screen)).toContainEqual({ id: "export", label: "Export game (JSON)", disabled: false });
    screen.perform("export");
    expect(pause).toHaveBeenCalledOnce();
    expect(link.href).toBe("/replays/selected-game/export");
    expect(link.download).toBe("b5-game-selected-game.json");
    expect(link.hidden).toBe(true);
    expect(append).toHaveBeenCalledWith(link);
    expect(link.click).toHaveBeenCalledOnce();
    expect(link.remove).toHaveBeenCalledOnce();
  } finally { vi.unstubAllGlobals(); }
});

it.each([[320, 568], [1280, 800]])("downloads from the archive at %sx%s without opening playback", (width, height) => {
  const { screen, hit, rows, elements } = fixture(width, height);
  const archiveHits = [...rows(), ...Reflect.get(screen, "hits")];
  const button = archiveHits.find(entry => entry.id === "export:game-0");
  expect(button).toMatchObject({ label: "Export JSON", w: 104, h: 48 });
  expect(archiveHits.some(entry => entry.id === "export:game-1")).toBe(false);
  expect(elements).toContainEqual(expect.objectContaining({ textContent: "Export game game-0 as JSON" }));
  const link = { href: "", click: vi.fn(), remove: vi.fn() };
  vi.stubGlobal("document", { createElement: () => link, body: { append: vi.fn() } });
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  try {
    expect(screen.touchTarget(button.x + 10, button.y + 10)).toBe("export:game-0");
    screen.pointer(button.x + 10, button.y + 10);
    expect(link.href).toBe("/replays/game-0/export");
    screen.perform("export:game-1");
    expect(link.click).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
    if (width >= 900) expect(hit("game:game-0").x + hit("game:game-0").w).toBeLessThan(button.x);
  } finally { vi.unstubAllGlobals(); }
});

it("cleans a finished recording, reports savings and leaves active recordings disabled", async () => {
  const { screen } = fixture();
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ beforeBytes: 2097152, afterBytes: 1048576 }) });
  vi.stubGlobal("fetch", fetch);
  try {
    Object.assign(screen, { summary: { id: "selected-game", status: "playing" },
      playback: { pause: vi.fn(), frame: { observation: { factions: [] } } } });
    expect(Reflect.get(screen, "controls").call(screen)).toContainEqual({ id: "compact", label: "Clean up recording", disabled: true });
    screen.perform("compact"); expect(fetch).not.toHaveBeenCalled();
    Object.assign(screen, { summary: { id: "selected-game", status: "finished" } });
    vi.spyOn(screen, "show").mockResolvedValue();
    screen.perform("compact");
    await vi.waitFor(() => expect(Reflect.get(screen, "message")).toContain("Saved 1.00 MB"));
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/replays/selected-game/compact", { method: "POST" });
  } finally { vi.unstubAllGlobals(); }
});

it.each([[320,568],[390,844],[568,320],[844,390],[768,1024]])("keeps archive navigation fixed and long recording details scrollable at %sx%s",(width,height)=>{
  const f=fixture(width,height),layout=replayArchiveLayout(width,height,false);
  for(const hit of Reflect.get(f.screen,"hits")){expect(hit.w).toBeGreaterThanOrEqual(44);expect(hit.h).toBeGreaterThanOrEqual(44);expect(hit.x+hit.w).toBeLessThanOrEqual(width);expect(hit.y+hit.h).toBeLessThanOrEqual(layout.body.y);}
  expect(f.rows()[0].h).toBeGreaterThan(102);
  const body=Reflect.get(f.screen,"listBody"),before=body.y;
  expect(f.screen.scrollAt(30,layout.body.y+20,10000)).toBe(true);expect(body.y).toBeLessThan(before);
  const home=f.hit("home");expect(f.screen.touchTarget(home.x+10,home.y+10)).toBe("home");
  expect(f.screen.scrollAt(30,home.y+10,100)).toBe(false);
  expect(f.screen.touchTarget(30,height-5)).toBeNull();
});
it("preserves desktop archive geometry",()=>{
  const f=fixture(1280,800);expect(f.hit("home")).toMatchObject({x:24,y:55,w:180,h:48});
  expect(f.hit("reload")).toMatchObject({x:588,y:55,w:180,h:48});
  expect(f.hit("game:game-0")).toMatchObject({x:24,y:116,w:1120,h:102});
  expect(Reflect.get(f.screen,"listBody")).toBeNull();
});
class Canvas extends EventTarget {
  capture=new Set<number>();setPointerCapture(id:number){this.capture.add(id);}hasPointerCapture(id:number){return this.capture.has(id);}releasePointerCapture(id:number){this.capture.delete(id);}
}
it("opens a recording only on release and scrolls swipes without opening it",()=>{
  const f=fixture(),canvas=new Canvas(),perform=vi.spyOn(f.screen,"perform").mockImplementation(()=>{});
  const touch=bindTouchTaps(canvas as unknown as HTMLCanvasElement,{enabled:e=>f.screen.touchEnabled(e.clientX,e.clientY),target:e=>f.screen.touchTarget(e.clientX,e.clientY),
    activate:e=>f.screen.pointer(e.clientX,e.clientY),scroll:(delta,e)=>f.screen.scrollAt(e.clientX,e.clientY,delta)});
  const send=(type:string,x=40,y=220,id=1)=>canvas.dispatchEvent(Object.assign(new Event(type),{clientX:x,clientY:y,pointerId:id,pointerType:"touch"}));
  send("pointerdown");expect(perform).not.toHaveBeenCalled();send("pointerup");expect(perform).toHaveBeenCalledExactlyOnceWith("game:game-0");perform.mockClear();
  send("pointerdown");send("pointermove",40,180);send("pointerup",40,180);expect(perform).not.toHaveBeenCalled();expect(Reflect.get(f.screen,"listScroll")).toBe(40);
  send("pointerdown");send("pointercancel");send("pointerup");expect(perform).not.toHaveBeenCalled();
  send("pointerdown");send("pointerdown",50,220,2);send("pointerup");send("pointerup",50,220,2);expect(perform).not.toHaveBeenCalled();touch.dispose();
});
it("keeps the card list touchable when its 3D replay remains suspended behind it",()=>{
  const f=fixture();Object.assign(f.screen,{live:{},playback:{frame:{sequence:6}},browsingCards:true});
  expect(f.screen.touchEnabled(40,220)).toBe(true);expect(f.screen.touchTarget(40,220)).toBe("game:game-0");
});
it("keeps 2D slider drags continuous and stops seeking on cancellation",()=>{
  const f=fixture(),layout=layoutReplayTransport(320,568),perform=vi.spyOn(f.screen,"perform").mockImplementation(()=>{});
  Object.assign(f.screen,{playback:{lastSequence:100,frame:{sequence:5}},transportLayout:layout});
  const x=layout.slider.x,y=layout.slider.y+20;
  expect(f.screen.touchEnabled(x,y)).toBe(false);
  f.screen.pointer(x,y);expect(f.screen.sliderDragging()).toBe(true);expect(perform).toHaveBeenLastCalledWith("seek:0");
  expect(f.screen.touchEnabled(layout.play.x,layout.play.y)).toBe(false);
  f.screen.pointerMove(x+layout.slider.w,y);expect(perform).toHaveBeenLastCalledWith("seek:100");
  f.screen.pointerUp();perform.mockClear();f.screen.pointerMove(x,y);expect(perform).not.toHaveBeenCalled();
  expect(f.screen.touchEnabled(layout.play.x,layout.play.y)).toBe(true);
  f.screen.pointer(4,layout.bar.y+4);expect(perform).not.toHaveBeenCalled();
  expect(f.screen.touchTarget(20,20)).toBe("archive");
  f.screen.pointer(20,20);expect(perform).toHaveBeenLastCalledWith("archive");
  const table=Reflect.get(f.screen,"table");
  f.screen.pointer(layout.perspective.x + 10,20);expect(perform).toHaveBeenLastCalledWith("perspective");expect(table.handlePointer).not.toHaveBeenCalled();
  expect(f.screen.touchTarget(layout.export.x + 10,20)).toBe("export");
  f.screen.pointer(layout.export.x + 10,20);expect(perform).toHaveBeenLastCalledWith("export");expect(table.handlePointer).not.toHaveBeenCalled();
  f.screen.pointer(200,100);expect(table.handlePointer).toHaveBeenLastCalledWith(200,28);
});
it("paginates by every rendered recording, including rows reached by scrolling",()=>{
  const f=fixture(),list=vi.fn();Reflect.set(f.screen,"list",list);f.screen.perform("next");
  expect(Reflect.get(f.screen,"offset")).toBe(3);expect(Reflect.get(f.screen,"listScroll")).toBe(0);expect(list).toHaveBeenCalledOnce();
});

it("keeps the current action when switching perspective, ignores a pending advance and retains the seat after seeking", async () => {
  const {screen}=fixture();
  const observation={recipient:"a",hand:[],cards:[],conflicts:[],factions:[{seatId:"a",displayName:"Alice",race:"Human"},{seatId:"b",displayName:"Bob",race:"Narn"},{seatId:"c",displayName:"Carol",race:"Minbari"}]};
  const frame={sequence:12,observation} as unknown as ReplayFrame;
  let finishLoad!:(frame:ReplayFrame)=>void;
  const load=vi.fn(()=>new Promise<ReplayFrame>(resolve=>{finishLoad=resolve;}));
  const playback=new ReplayPlayback(frame,30,load,async()=>{await screen.show(320,568);});
  Object.assign(screen,{playback,opponent:"b",summary:{id:"test",startedAt:"2026-11-07T10:00:00Z",status:"finished",players:[]}});
  playback.play();const advance=playback.advance(true);
  screen.perform("perspective");
  await vi.waitFor(()=>expect(Reflect.get(screen,"browsingPerspective")).toBe(true));
  expect(screen.touchEnabled(40,220)).toBe(true);
  const bob=Reflect.get(screen,"rowHits").find((hit:{id:string})=>hit.id==="perspective:b");
  expect(screen.touchTarget(bob.x+10,bob.y+10)).toBe("perspective:b");
  screen.perform("perspective:b");
  await vi.waitFor(()=>expect(Reflect.get(screen,"drawing")).toBe(false));
  expect(playback.paused).toBe(true);expect(playback.frame).toBe(frame);
  expect(Reflect.get(screen,"opponent")).toBe("a");
  const table=Reflect.get(screen,"table");
  expect(table.show.mock.calls.at(-1)[2].recipient).toBe("b");
  expect(Reflect.get(screen,"transportState").call(screen)).toMatchObject({sequence:12,perspectiveLabel:"Perspective: Bob ▾"});
  finishLoad({...frame,sequence:13});await advance;expect(playback.frame.sequence).toBe(12);
  const seek=playback.seek(8);finishLoad({...frame,sequence:8});await seek;
  expect(table.show.mock.calls.at(-1)[2].recipient).toBe("b");expect(playback.frame.sequence).toBe(8);
  screen.perform("opponent:c");await screen.show(320,568);
  expect(Reflect.get(screen,"observation").call(screen).recipient).toBe("b");
  screen.perform("perspective:unknown");expect(Reflect.get(screen,"perspective")).toBe("b");
});
