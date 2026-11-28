import { beforeEach, afterEach, expect, it, vi } from "vitest";
import "pixi.js/events";
import { CanvasTextMetrics, Container, EventBoundary, FederatedPointerEvent, Rectangle, Text } from "pixi.js";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { buildCardInspector } from "./card-inspector";
import { composeCard } from "./card-view";
import type { MatchCardFace } from "./public-card-face";
import { TableScreen } from "./table-screen";
import type { SeatObservation } from "@b5/rules-api";
import { selectionSetup, beginSelection } from "../../../packages/rules-fixtures/src/event-selection-fixtures";
import { HUMAN, must } from "../../../packages/rules-fixtures/src/helpers";

// Keep real Pixi containers/events; text measurement and artwork require a browser.
vi.mock("pixi.js", async (original) => {
  const pixi = await original<typeof import("pixi.js")>();
  return { ...pixi, CanvasTextMetrics: { measureText: vi.fn((text:string) => {const lines=text.split("\n"),lineWidths=lines.map(line=>line.length*7);return {height:32,lines,lineWidths,width:Math.max(0,...lineWidths),lineHeight:18,fontProperties:{ascent:12,descent:4,fontSize:16}};}) }, Text: class extends pixi.Container {
    text: string;
    style: { fontSize?: number };
    anchor = { set: vi.fn() };
    constructor(options: { text: string; style: { fontSize?: number } }) {
      super();
      this.text = options.text;
      this.style = options.style;
    }
    get height() { return 1200; }
  } };
});
vi.mock("./card-view", () => ({ composeCard: vi.fn(async () => new Container()) }));

afterEach(() => vi.unstubAllGlobals());
it.each([[1280,720,false],[390,844,false],[568,320,false],[390,844,true],[320,640,true]])("keeps Close beside the reader without repeating the name or Escape hint at %sx%s (rulings %s)",async(width,height,withRulings)=>{
  const card={name:"Brakiri Merchant",primaryType:"Character",rulesText:"Printed rules",boldText:"",flavorText:"",damageProtection:{resistance:2,conditional:false,sources:[{sourceName:"Safety in Numbers",kind:"resistance",amount:2,active:true}]}} as MatchCardFace;
  if(withRulings)card.rulings=[{id:"layout",kind:"clarification",text:"A ruling",ruleset:"published-original-v1",sourceTitle:"Rulebook",sourceUrl:"https://example.invalid/ruling",locator:"Boldface",rulingDate:null}];
  const handle=await buildCardInspector(card,width,height,vi.fn());
  try{
    const nodes=(root:Container):Container[]=>[root,...root.children.flatMap(nodes)];
    const text=nodes(handle.root).filter(node=>node instanceof Text) as Text[];
    expect(text.some(node=>node.text===card.name || node.text==="Esc closes")).toBe(false);
    const reader=nodes(handle.root).find(node=>node.children.some(child=>child instanceof Text && child.text==="Read rules / status"))!;
    const close=nodes(handle.root).find(node=>node.children.some(child=>child instanceof Text && child.text==="✕"))!;
    expect(close.y).toBe(reader.y);
    expect(reader.x+reader.children[0].getLocalBounds().width+8).toBeLessThanOrEqual(close.x);
    expect(close.children[0].getLocalBounds().height).toBe(44);
    expect(close.x+44).toBeLessThanOrEqual(width-12);
  }finally{handle.dispose();}
});
it.each([[1280,720],[390,844],[568,320]])("keeps preview text quiet and shows source details on demand at %sx%s",async(width,height)=>{
  const card={name:"Brakiri Merchant",primaryType:"Character",rulesText:"",boldText:"",flavorText:"",damageProtection:{resistance:2,conditional:false,sources:[{sourceName:"Safety in Numbers",kind:"resistance",amount:2,active:true,condition:"When attacked while participating in a conflict"}]}} as MatchCardFace;
  const handle=await buildCardInspector(card,width,height,vi.fn());
  try{
    expect(handle.plainText).toContain("Safety in Numbers: 2 resistance");
    expect(handle.plainText).toContain("When attacked while participating in a conflict");
    const descendants=(root:Container):Container[]=>[root,...root.children.flatMap(descendants)];
    expect(descendants(handle.root).some(child=>child instanceof Text && child.text.includes("Damage resistance: 2"))).toBe(false);
    const reader=descendants(handle.root).find(node=>node.children.some(child=>child instanceof Text && child.text==="Read rules / status"))!;
    reader.emit("pointertap",new FederatedPointerEvent(new EventBoundary()));
    expect(descendants(handle.root).some(child=>child instanceof Text && child.text.includes("Safety in Numbers: 2 resistance"))).toBe(true);
    const face=await vi.mocked(composeCard).mock.results.at(-1)!.value;
    const cardWidth=vi.mocked(composeCard).mock.lastCall![1];
    expect(face.y+cardWidth*510/356).toBeLessThanOrEqual(height-12);
  }finally{handle.dispose();}
});
beforeEach(() => vi.stubGlobal("window", {addEventListener: vi.fn(), removeEventListener: vi.fn()}));

it("lists exact mark counts by name in the status reader on a phone", async () => {
  const card = { name: "Psi Cop", primaryType: "Character", rulesText: "", boldText: "", flavorText: "",
    marks: { conspiracy: 38, destiny: 1, doom: 0 } } as MatchCardFace;
  const handle = await buildCardInspector(card, 390, 844, vi.fn());
  try {
    expect(handle.plainText).toContain("Marks\nConspiracy ×38 · Destiny ×1");
    const reader = handle.root.children.find(node => node.children.some(child => child instanceof Text && child.text === "Read rules / status"));
    expect(reader).toBeDefined();
  } finally {
    handle.dispose();
  }
});

it("paints pending selection feedback before waiting for portrait artwork", async () => {
  const s = selectionSetup("owner:106"); must(beginSelection(s));
  const observation = s.engine.project(HUMAN);
  observation.pending!.publicPrompt = "Submitting: selected target…";
  observation.pending!.decision!.prompt = observation.pending!.publicPrompt;
  observation.pending!.decision!.options = []; observation.legalActions = [];
  const paint = vi.fn(), screen = new TableScreen({ onLeave() {}, onAction() {}, onInspect() {}, onRender: paint });
  let release!: () => void;
  const artwork = new Promise<void>(resolve => { release = resolve; });
  let first = true;
  Reflect.set(screen, "drawSeatPanel", () => { if (first) { first = false; return artwork; } return Promise.resolve(); });
  const shown = screen.show(1280, 720, observation, "Old status");
  expect(paint).toHaveBeenCalled();
  const nodes = (root: Container): Container[] => [root, ...root.children.flatMap(nodes)];
  expect(nodes(screen.root).some(node => node instanceof Text && node.text === "Submitting: selected target…")).toBe(true);
  // Invalidate this redraw before releasing the simulated slow artwork.
  Reflect.set(screen, "renderToken", Reflect.get(screen, "renderToken") + 1);
  release(); await shown; screen.dispose();
});

it.each([false,true])("animates only the minimized local action menu and cleans up its frame (reduced motion %s)", reduced => {
  let callback: FrameRequestCallback | undefined;
  const request = vi.fn((fn: FrameRequestCallback) => { callback=fn; return 7; });
  const cancel = vi.fn(), render = vi.fn(), action = vi.fn();
  vi.stubGlobal("window", {requestAnimationFrame:request,cancelAnimationFrame:cancel,matchMedia:()=>({matches:reduced})});
  const screen = new TableScreen({onLeave:vi.fn(),onAction:action,onInspect:vi.fn(),onRender:render});
  const input = {recipient:"you",version:1,cards:[],hand:[],legalActions:[{id:"pass",label:"Pass",explanation:""}],
    pending:{decisionId:"action",youAreChooser:true,chooserSeat:"you",publicPrompt:"Your action",decision:{kind:"action",prompt:"Your action",options:[],min:1,max:1,optional:false}}} as unknown as SeatObservation;
  const draw = () => Reflect.get(screen,"drawTurnPrompt").call(screen,390,844,input);
  draw();
  expect(screen.isTurnPromptVisible()).toBe(true);
  screen.hideTurnPrompt(); draw();
  expect(screen.isTurnPromptVisible()).toBe(false);
  expect(render).toHaveBeenCalled();
  if(reduced) expect(request).not.toHaveBeenCalled();
  else {expect(request).toHaveBeenCalledOnce(); callback!(performance.now()+900); expect(request).toHaveBeenCalledTimes(2);}
  expect(action).not.toHaveBeenCalled();
  input.pending!.youAreChooser=false;
  draw();
  if(!reduced)expect(cancel).toHaveBeenCalledWith(7);
  expect(Reflect.get(screen,"turnAttentionFrame")).toBeNull();
  screen.dispose();
});

it("keeps the 2D pending decision at the edge, refreshes prices and never submits on hide/show", () => {
  const onAction = vi.fn();
  const screen = new TableScreen({onLeave:vi.fn(),onInspect:vi.fn(),onAction,onViewChange:vi.fn()});
  const input = {recipient:"you",version:1,cards:[],hand:[],legalActions:[{id:"pay",label:"Pay 2 influence",explanation:""}],
    pending:{decisionId:"payment",youAreChooser:true,chooserSeat:"you",publicPrompt:"Choose payment",decision:null}} as unknown as SeatObservation;
  const draw = () => {
    Reflect.get(screen,"overlay").removeChildren(); Reflect.set(screen,"hits",[]);
    Reflect.get(screen,"drawTurnPrompt").call(screen,390,844,input);
  };
  try {
    draw(); screen.hideTurnPrompt(); draw();
    const show = Reflect.get(screen,"hits").find((hit:{id:string})=>hit.id==="turn-prompt:show");
    expect(show!.y).toBeGreaterThan(700);
    input.version++;input.legalActions[0].label="Pay 3 influence";draw();
    expect(screen.isTurnPromptVisible()).toBe(false);
    screen.showTurnPrompt();draw();
    expect(Reflect.get(screen,"hits").find((hit:{id:string})=>hit.id==="action:pay")!.label).toBe("Pay 3 influence");
    expect(onAction).not.toHaveBeenCalled();
    screen.hideTurnPrompt();input.pending!.decisionId="next-payment";draw();
    expect(screen.isTurnPromptVisible()).toBe(true);
  } finally {screen.dispose();}
});

it("does not submit an action when its list is dragged or the pointer is canceled", async () => {
  const invoke=vi.fn();
  const handle=await buildCardInspector({name:"Card",primaryType:"Character",rulesText:"",boldText:"",flavorText:""} as OwnerCardFace,
    568,320,vi.fn(),vi.fn(),{actions:Array.from({length:10},(_,i)=>({label:`Action ${i}`,invoke}))});
  try {
    const content=(handle.root.children.at(-1) as Container).children[1] as Container;
    const event=new FederatedPointerEvent(new EventBoundary());event.global.set(200,200);event.buttons=1;
    content.emit("pointerdown",event);event.global.y=100;content.emit("globalpointermove",event);
    expect(content.y).toBeLessThan(0);
    content.children[0].emit("pointertap",event);expect(invoke).not.toHaveBeenCalled();
    content.emit("pointerdown",event);content.emit("pointercancel",event);
    content.children[0].emit("pointertap",event);expect(invoke).not.toHaveBeenCalled();
    content.emit("pointerdown",event);content.children[0].emit("pointertap",event);expect(invoke).toHaveBeenCalledOnce();
  }finally{handle.dispose();}
});

it.each([[1280,720],[390,844],[568,320]])("opens the card first, then reads and scrolls full conflict rules/status on request at %sx%s", async (width,height) => {
  vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const rules = "Initiated by The Secret Masters.\nSupport: Intrigue or Psi.\nConflict status\nSupport 7 · Opposition 4";
  const handle = await buildCardInspector({ name: "The Secret Masters", primaryType: "Conflict", subtype: "Intrigue and Psi",
    rulesText: "Win: place a Pawn on the target.", readableText: rules, boldText: "Temporary conflict token.", flavorText: "" } as MatchCardFace, width, height, vi.fn());
  try {
    const descendants = (root: Container): Container[] => [root, ...root.children.flatMap(descendants)];
    expect(descendants(handle.root).some(node => node instanceof Text && node.text.includes("Conflict status"))).toBe(false);
    const read = descendants(handle.root).find(node => node.children.some(child => child instanceof Text && child.text === "Read rules / status"))!;
    const event = new FederatedPointerEvent(new EventBoundary());
    read.emit("pointertap", event);
    const text = descendants(handle.root).find(node => node instanceof Text && node.text.includes("Conflict status")) as Text;
    expect(text).toBeDefined();
    expect(text.style.fontSize).toBe(16);
    const overlay = text.parent!.parent!;
    expect(overlay.visible).toBe(true);
    const button = (label: string) => descendants(overlay).find(node => node.children.some(child => child instanceof Text && child.text === label))!;
    const down = button("↓");
    expect(down.children[0].getLocalBounds().height).toBeGreaterThanOrEqual(44);
    down.emit("pointertap", event);
    expect(text.y).toBeLessThan(0);
    button("Back to card").emit("pointertap", event);
    expect(overlay.visible).toBe(false);
    expect(handle.plainText).toContain("Support 7 · Opposition 4");
  } finally { handle.dispose(); }
});

it.each([[568,320],[667,375],[844,390],[932,430]])("separates landscape artwork from actions and keeps scroll controls reachable at %sx%s", async (width,height) => {
  const handle=await buildCardInspector({name:"Ambassador",primaryType:"Character",rulesText:"Rules",boldText:"",flavorText:""} as OwnerCardFace,
    width,height,vi.fn(),undefined,{actions:Array.from({length:5},(_,index)=>({label:`Action ${index}`,invoke:vi.fn()}))});
  try {
    const face=await vi.mocked(composeCard).mock.results.at(-1)!.value;
    const cardWidth=vi.mocked(composeCard).mock.lastCall![1];
    const layer=handle.root.children.at(-1) as Container;
    expect(face.y+cardWidth*510/356).toBeLessThanOrEqual(height-12);
    const content = layer.children[1] as Container;
    expect(content.mask).toBeDefined();
    for(const button of layer.children.slice(2).filter(child => child.children.length)){
      expect(button.x).toBeGreaterThanOrEqual(face.x+cardWidth+16);
      const bounds=button.children[0].getLocalBounds();
      expect(button.x+bounds.width).toBeLessThanOrEqual(width-12);
      expect(button.y+bounds.height).toBeLessThanOrEqual(height-12);
    }
  } finally {handle.dispose();}
});

it.each([[1280, 720], [390, 844], [360, 640]])("closes from the cross and button edges at %sx%s without clicking through", async (width, height) => {
  const close = vi.fn(), underneath = vi.fn();
  const handle = await buildCardInspector({ name: "Card", primaryType: "Event", rulesText: "", boldText: "", flavorText: "" } as OwnerCardFace,
    width, height, close);
  const stage = new Container();
  stage.position.set(12, 8);
  stage.scale.set(0.75);
  stage.eventMode = "static";
  stage.on("pointertap", underneath);
  stage.addChild(handle.root);
  const cross = handle.root.children.flatMap(child => [child, ...child.children])
    .find(child => child instanceof Text && child.text === "✕")!;
  // Supply glyph bounds because this suite mocks browser-dependent text measurement.
  cross.hitArea = new Rectangle(-8, -8, 16, 16);
  // Refresh the transforms normally supplied by the renderer before hit testing.
  const updateTransforms = (node: Container) => {
    node.worldTransform.copyFrom(node.getGlobalTransform());
    node.children.forEach(updateTransforms);
  };
  updateTransforms(stage);
  const center = cross.getGlobalPosition();
  const boundary = new EventBoundary(stage);
  try {
    for (const [dx, dy] of [[0, 0], [-15, -10], [15, 10], [-20, -20], [20, 20]]) {
      const event = new FederatedPointerEvent(boundary);
      event.global.set(center.x + dx * stage.scale.x, center.y + dy * stage.scale.y);
      event.target = boundary.hitTest(event.global.x, event.global.y);
      boundary.dispatchEvent(event, "pointertap");
    }
    expect(close).toHaveBeenCalledTimes(5);
    expect(underneath).not.toHaveBeenCalled();
  } finally {
    handle.dispose();
    stage.destroy();
  }
});

it.each([[1280, 720], [390, 844], [360, 640]])("keeps deck previews the same size as in-game previews at %sx%s", async (width, height) => {
  const card = { name: "Card", primaryType: "Event", rulesText: "", boldText: "", flavorText: "" } as OwnerCardFace;
  const game = await buildCardInspector(card, width, height, vi.fn(), vi.fn());
  const gameWidth = vi.mocked(composeCard).mock.lastCall![1];
  const deck = await buildCardInspector(card, width, height, vi.fn(), vi.fn(),
    { navigation: { label: "2 / 41", previous: vi.fn(), next: vi.fn() } });
  expect(vi.mocked(composeCard).mock.lastCall![1]).toBe(gameWidth);
  game.dispose(); deck.dispose();
});

it("offers previous/next controls and accepts horizontal swipes while ignoring taps, vertical drags and canceled gestures", async () => {
  const previous = vi.fn(), next = vi.fn();
  const handle = await buildCardInspector({ name: "Card", primaryType: "Event", rulesText: "", boldText: "", flavorText: "" } as OwnerCardFace,
    390, 844, vi.fn(), undefined, { navigation: { label: "2 / 41", previous, next } });
  const button = (label: string) => handle.root.children.find(child => child instanceof Container && child.children.some(text => text instanceof Text && text.text === label))!;
  const event = (x: number, y: number) => {
    const result = new FederatedPointerEvent(new EventBoundary());
    result.global.set(x, y); result.pointerId = 1; result.button = 0; return result;
  };
  button("← Previous").emit("pointertap", event(0, 0));
  button("Next →").emit("pointertap", event(0, 0));
  expect(previous).toHaveBeenCalledOnce(); expect(next).toHaveBeenCalledOnce();
  const face = handle.root.children.find(child => child.listenerCount("pointerdown"))!;
  face.emit("pointerdown", event(200, 100)); face.emit("pointerup", event(100, 105));
  expect(next).toHaveBeenCalledTimes(2);
  face.emit("pointerdown", event(100, 100)); face.emit("pointerupoutside", event(200, 105));
  expect(previous).toHaveBeenCalledTimes(2);
  face.emit("pointerdown", event(100, 100)); face.emit("pointerup", event(110, 100));
  face.emit("pointerdown", event(100, 100)); face.emit("pointerup", event(160, 200));
  face.emit("pointerdown", event(100, 100)); face.emit("pointercancel", event(100, 100)); face.emit("pointerup", event(200, 100));
  expect(next).toHaveBeenCalledTimes(2); expect(previous).toHaveBeenCalledTimes(2);
  handle.dispose();
});

it("keeps wrapped conflict actions inside their buttons without overlapping navigation", async () => {
  vi.mocked(CanvasTextMetrics.measureText).mockReturnValueOnce({ height: 96 } as ReturnType<typeof CanvasTextMetrics.measureText>);
  const handle = await buildCardInspector({ name: "Ambassador", primaryType: "Character", boldText: "", rulesText: "", flavorText: "" } as OwnerCardFace,
    390, 844, vi.fn(), vi.fn(), { actions: [
      "Support Trade Pact (diplomacy), started by Narn against Human with Ambassador — support is 0.",
      "Oppose Trade Pact (diplomacy), started by Human against Narn with Ambassador — opposition is 0.",
      "Build influence",
    ].map(label => ({ label, invoke: vi.fn() })) });
  try {
    const layer = handle.root.children.at(-1) as Container;
    const content = layer.children[1] as Container;
    const [first, second] = content.children as Container[];
    const firstHeight = first.children[0].getLocalBounds().height;
    const secondHeight = second.children[0].getLocalBounds().height;
    expect(firstHeight).toBeGreaterThanOrEqual(96 + 16);
    expect(first.y + firstHeight).toBeLessThan(second.y);
    expect(secondHeight).toBeGreaterThanOrEqual(44);
    expect(content.mask).toBeDefined();
    handle.focusAction!(2);
    expect(content.y).toBeLessThanOrEqual(0);
  } finally {
    handle.dispose();
  }
});

it("keeps all actions in one list and scrolls keyboard focus to the chosen action", async () => {
  const invoke = vi.fn(), close = vi.fn();
  const handle = await buildCardInspector({ name: "Ambassador", primaryType: "Character", rulesText: "Rules", boldText: "Ambassador", flavorText: "" } as OwnerCardFace,
    568, 320, close, vi.fn(), { actions: ["Build influence", "Heal", "Support", "Oppose", "Activate"].map(label => ({ label, invoke: () => invoke(label) })) });
  const layer = handle.root.children.at(-1) as Container;
  const tap = (label: string) => {
    const control = (layer.children[1] as Container).children.find(child => child instanceof Container && child.children.some(text => text instanceof Text && text.text === label))!;
    control.emit("pointertap", new FederatedPointerEvent(new EventBoundary()));
  };
  tap("Build influence");
  expect(invoke).toHaveBeenLastCalledWith("Build influence");
  handle.focusAction!(4);
  expect(layer.children[1].y).toBeLessThan(0);
  expect(invoke).toHaveBeenCalledTimes(1);
  tap("Activate");
  expect(invoke).toHaveBeenLastCalledWith("Activate");
  expect(close).not.toHaveBeenCalled();
  handle.dispose();
});

it("redraws ruling navigation and scrolling with the app ticker stopped", async () => {
  const listeners = new Map<string, (event: unknown) => void>();
  const open = vi.fn();
  vi.stubGlobal("window", {
    addEventListener: (name: string, listener: (event: unknown) => void) => listeners.set(name, listener),
    removeEventListener: (name: string) => listeners.delete(name),
    location: { origin: "http://localhost:3000" }, open,
  });
  const render = vi.fn();
  const close = vi.fn();
  const handle = await buildCardInspector({
    name: "Test card", primaryType: "Event", rulesText: "Printed text", boldText: "", flavorText: "",
    rulings: ["First ruling", "Second ruling"].map((text, index) => ({
      id: String(index), kind: "clarification", text, ruleset: "published-original-v1",
      sourceTitle: "Rulings", sourceUrl: "https://example.com/rulings.pdf#page=2",
      locator: "Page 2", rulingDate: "2000-01-01",
    })),
  } as OwnerCardFace, 1024, 768, close, render);
  const overlay = handle.root.children.find((child) => child.zIndex === 10) as Container;
  const tap = (parent: Container, label: string) => {
    const control = parent.children.find((child) => child instanceof Container &&
      child.children.some((caption) => caption instanceof Text && caption.text === label))!;
    render.mockClear();
    control.emit("pointertap", new FederatedPointerEvent(new EventBoundary()));
    expect(render).toHaveBeenCalledOnce();
  };
  const content = () => (overlay.children.find((child) => child instanceof Container &&
    child.children.some((text) => text instanceof Text)) as Container).children[0] as Text;
  try {
    expect(overlay.visible).toBe(false);
    tap(handle.root, "Rulings (2) · open");
    expect(overlay.visible).toBe(true);
    expect(content().text).toContain("First ruling");
    tap(overlay, "Next");
    expect(content().text).toContain("Second ruling");
    tap(overlay, "Previous");
    expect(content().text).toContain("First ruling");
    tap(overlay, "↓");
    expect(content().y).toBe(-120);
    tap(overlay, "↑");
    expect(content().y).toBe(0);
    tap(overlay, "Open citation");
    expect(open).toHaveBeenCalledWith("https://example.com/rulings.pdf#page=2", "_blank", "noopener,noreferrer");
    tap(overlay, "Back to card");
    expect(overlay.visible).toBe(false);
    for (const key of ["Tab", "Enter", "Escape"]) {
      render.mockClear();
      listeners.get("keydown")!({ key, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() });
      expect(render).toHaveBeenCalledOnce();
      if (key === "Enter") expect(overlay.visible).toBe(true);
    }
    expect(overlay.visible).toBe(false);
    expect(close).not.toHaveBeenCalled();
  } finally {
    handle.dispose();
  }
  expect(listeners.has("keydown")).toBe(false);
});

it("strikes blanked rules in the status reader without striking external protection",async()=>{
  const card={name:"Blanked card",primaryType:"Character",boldText:"Trait.",rulesText:"Printed rule.\nPawn tokens: 1",blankedRulesText:"Printed rule.",flavorText:"Flavour remains readable.",textBlanked:true,damageProtection:{resistance:2,conditional:false,sources:[{sourceName:"Safety in Numbers",kind:"resistance",amount:2,active:true}]}} as MatchCardFace;
  const handle=await buildCardInspector(card,390,720,vi.fn());
  try{
    const descendants=(root:Container):Container[]=>[root,...root.children.flatMap(descendants)];
    expect(handle.plainText).toContain("Text blanked");expect(handle.plainText).toContain("Safety in Numbers: 2 resistance");
    const reader=descendants(handle.root).find(node=>node.children.some(child=>child instanceof Text && child.text==="Read rules / status"))!;
    reader.emit("pointertap",new FederatedPointerEvent(new EventBoundary()));
    const lines=descendants(handle.root).find(node=>node.label==="blanked-text-strikethrough")!;
    expect(lines).toBeDefined();expect(lines.eventMode).toBe("none");
    const down=descendants(handle.root).find(node=>node.children.some(child=>child instanceof Text && child.text==="↓"))!;
    down.emit("pointertap",new FederatedPointerEvent(new EventBoundary()));
    expect(lines.y).toBeLessThan(0);
  }finally{handle.dispose();}
});


it("shows a local 2D receipt over the existing board while artwork is still pending", async () => {
  const s=selectionSetup("owner:106");must(beginSelection(s));const observation=s.engine.project(HUMAN);
  const screen=new TableScreen({onLeave(){},onAction(){},onInspect(){},onRender(){}});
  let release!:()=>void;const delayed=new Promise<void>(resolve=>{release=resolve;});let first=true;
  Reflect.set(screen,"drawSeatPanel",()=>{if(first){first=false;return delayed;}return Promise.resolve();});
  const rendering=screen.show(390,844,observation,"");const layout=Reflect.get(screen,"layout"),before=vi.mocked(composeCard).mock.calls.length;
  screen.showChoiceSubmission("Submitting: selected target...",new Set([s.first.id]));
  const panel=Reflect.get(screen,"overlay").children.at(-2).getLocalBounds();
  expect(panel.x).toBeGreaterThanOrEqual(0);expect(panel.x+panel.width).toBeLessThanOrEqual(390);
  expect(Reflect.get(screen,"layout")).toBe(layout);expect(vi.mocked(composeCard).mock.calls.length).toBe(before);
  expect(screen.hits.every(hit=>hit.kind!=="action"&&!hit.id.startsWith("card:"))).toBe(true);
  expect(Reflect.get(screen,"overlay").children.some((node:Text)=>node.text==="Submitting: selected target...")).toBe(true);
  Reflect.set(screen,"renderToken",Reflect.get(screen,"renderToken")+1);release();await rendering;screen.dispose();
});
