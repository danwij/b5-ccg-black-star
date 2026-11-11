import { describe, expect, it, vi } from "vitest";
import { Control, Rectangle, ScrollViewer, StackPanel, Button, TextBlock } from "@babylonjs/gui";
import { TablePreviewScreen } from "./table-preview-screen";
import { createDemoState } from "./demo-state";
import { pickCardMesh } from "./card-picking";
import { tableChromeLayout, insideChrome } from "./table-chrome-layout";
vi.mock("./card-picking", () => ({ pickCardMesh: vi.fn() }));

class Canvas extends EventTarget {
  style = {}; clientWidth = 390; clientHeight = 844; capture = new Set<number>();
  getBoundingClientRect() { return { left: 20, top: 10, width: this.clientWidth, height: this.clientHeight }; }
  setPointerCapture(id: number) { this.capture.add(id); }
  hasPointerCapture(id: number) { return this.capture.has(id); }
  releasePointerCapture(id: number) { this.capture.delete(id); }
}
function setup(width = 390, height = 844) {
  const canvas = new Canvas(); canvas.clientWidth = width; canvas.clientHeight = height;
  const view = new TablePreviewScreen(canvas as unknown as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
  const state = createDemoState([]);
  state.cards = [{ instanceId: "hand", definitionId: "face", name: "Character", primaryType: "Character", ambassador: false, seat: "player", zone: "hand", order: 0 }];
  const onAction = vi.fn(), onCard = vi.fn();
  Object.assign(view, { state, scene: {}, pickDestination: () => null, live: { showCommandMenu: true, presentation: { publicCards: new Map(), crystalInfluence: [] }, actions: [], onAction, onCard,
    placements: new Map([["hand", [{ actionId: "sponsor:hand", target: { id: "support", kind: "zone", label: "Support" } }]]]) } });
  vi.mocked(pickCardMesh).mockReturnValue({ metadata: { cardId: "hand" } } as never);
  Reflect.get(view, "installTouchInput").call(view);
  const send = (type: string, x = 120, y = 200, id = 1, pointerType = "touch") => canvas.dispatchEvent(Object.assign(new Event(type), { pointerId: id, button: 0, clientX: x + 20, clientY: y + 10, pointerType }));
  return { view, canvas, onAction, onCard, send, state: () => Reflect.get(view, "state") };
}

describe("3D touch and responsive chrome", () => {
  it.each([[1280,720], [1920,1080], [900,600]])("preserves desktop sidebar geometry at %sx%s", (w,h) => {
    const layout = tableChromeLayout(w,h,true);
    expect(layout.compact).toBe(false); expect(layout.panel).toEqual({ x: 0, y: 0, w: 280, h }); expect(layout.board.x).toBe(292);
  });
  it.each([[320,568], [390,844], [844,390], [768,1024]])("keeps phone panels and board disjoint at %sx%s", (w,h) => {
    for (const expanded of [false,true]) for (const transport of [0,96]) {
      const layout = tableChromeLayout(w,h,expanded,transport);
      expect(layout.panel.w).toBe(w); expect(layout.panel.y + layout.panel.h).toBe(h-transport);
      expect(layout.board.h).toBeGreaterThan(100); expect(layout.board.h).toBe(layout.panel.y);
      expect(insideChrome(layout.panel, 10, layout.panel.y+1)).toBe(true);
      expect(insideChrome(layout.panel, 10, layout.panel.y-1)).toBe(false);
    }
  });
  it.each([[320,568], [390,844], [844,390], [768,1024], [1280,800]])("reads conflict details by touch without covering board cards at %sx%s", (width,height) => {
    const f = setup(width,height);
    const compact = width < 900;
    const panel = new Rectangle(), reader = new ScrollViewer(), stack = new StackPanel();
    const actions = new StackPanel(), status = new TextBlock(), more = Button.CreateSimpleButton("more", "More");
    stack.addControl(actions);
    const briefing = "Gunboat Diplomacy · military\nStarted by Player against Computer\nSupport 4 · Opposition 0 · needs 1\nNa'Toth supports Player (4)";
    Object.assign(Reflect.get(f.view,"live"), {status: `Turn 2\n\nChoose an action\n\n${briefing}`,summary:"Turn 2"});
    Object.assign(f.view, {controlPanel:panel,controlScroll:reader,controlStack:stack,liveActions:actions,liveStatus:status,moreButton:more});
    // Geometry is supplied as a GUI hit, while the real touch release handler opens the sheet.
    let hitMore = true;
    Reflect.set(f.view,"guiContains",(control:unknown)=>hitMore && control === more);
    try {
      f.state().cards[0].zone = "table";
      Reflect.get(f.view,"live").placements.clear();
      if (compact) {
        f.send("pointerdown",100,height-25);
        expect(Reflect.get(f.view,"drawerExpanded")).toBe(false);
        f.send("pointerup",100,height-25);
        expect(Reflect.get(f.view,"phoneSheet")).toBe("more");
        expect(Reflect.get(f.view,"drawerExpanded")).toBe(true);
      } else { f.view.perform("drawer"); f.view.refreshChrome(); }
      expect(reader.isVisible).toBe(true);
      const details = actions.children.find(child=>child.name === "match-details") as TextBlock;
      expect(details.text).toContain(briefing);
      if (compact) {
        const widget = actions.children.find(child => child.name === "table-status-widget") as Rectangle;
        expect(widget.heightInPixels).toBeGreaterThan(200);
        expect(actions.children.indexOf(widget)).toBeLessThan(actions.children.indexOf(details));
      }
      const layout = Reflect.get(f.view,"chromeLayout").call(f.view);
      expect(layout.board.y+layout.board.h).toBeLessThanOrEqual(compact ? layout.panel.y : height);
      if (compact) expect(layout.board.h).toBeGreaterThan(0);
      // A swipe in the details reader must scroll without selecting the card behind it.
      hitMore = false;
      // This headless reader has no GUI host; only observe its scroll value here.
      reader.verticalBar.onValueChangedObservable.clear();
      stack.heightInPixels = reader.heightInPixels + 500;
      const x = 100, y = compact ? height-65 : 200;
      f.send("pointerdown",x,y); f.send("pointermove",x,y-40); f.send("pointerup",x,y-40);
      expect(reader.verticalBar.value).toBeGreaterThan(0);
      expect(f.onAction).not.toHaveBeenCalled(); expect(f.onCard).not.toHaveBeenCalled();
      // Tapping an inner-circle character still reaches its card action without hover.
      f.send("pointerdown",compact ? 120 : 420,150);
      f.send("pointerup",compact ? 120 : 420,150);
      expect(f.onCard).toHaveBeenCalledExactlyOnceWith("hand");
    } finally { panel.dispose(); reader.dispose(); stack.dispose(); status.dispose(); more.dispose(); }
  });
  it("opens the hand on release, inspects without committing, then sends a chosen destination once", () => {
    const f=setup(); f.send("pointerdown"); expect(f.state().selectedId).toBeNull(); f.send("pointerup");
    expect(f.state().selectedId).toBeNull(); expect(Reflect.get(f.view,"phoneSheet")).toBe("hand");
    expect(Reflect.get(f.view,"drawerExpanded")).toBe(true); expect(f.onAction).not.toHaveBeenCalled();
    f.view.perform("inspect:hand"); expect(f.onAction).toHaveBeenCalledExactlyOnceWith("inspect:hand");
    f.onAction.mockClear(); f.view.perform("select:hand");
    expect(f.state().selectedId).toBe("hand"); expect(Reflect.get(f.view,"drag")).toBeNull();
    Reflect.set(f.view,"pickDestination",()=>"support"); f.send("pointerdown"); f.send("pointerup");
    expect(f.onAction).toHaveBeenCalledExactlyOnceWith("legal:sponsor:hand"); expect(f.state().cards[0].zone).toBe("hand");
  });
  it.each(["pointercancel","lostpointercapture"])("keeps selection unchanged on %s", type => {
    const f=setup(); f.send("pointerdown"); f.send(type); f.send("pointerup"); expect(f.state().selectedId).toBeNull(); expect(f.onAction).not.toHaveBeenCalled();
  });
  it("ignores swipes and multi-touch without leaving a drag or changing selection", () => {
    const f=setup(); f.send("pointerdown"); f.send("pointermove",140,230); f.send("pointerup",140,230);
    f.send("pointerdown"); f.send("pointerdown",130,200,2); f.send("pointerup"); f.send("pointerup",130,200,2);
    expect(f.state().selectedId).toBeNull(); expect(Reflect.get(f.view,"drag")).toBeNull();
  });
  it("opens the tray for a hand without legal placements and still allows inspection", () => {
    const f=setup(); Reflect.get(f.view,"live").placements.clear(); f.send("pointerdown"); f.send("pointerup");
    expect(Reflect.get(f.view,"phoneSheet")).toBe("hand"); f.view.perform("inspect:hand");
    expect(f.onAction).toHaveBeenCalledExactlyOnceWith("inspect:hand"); expect(f.onCard).not.toHaveBeenCalled();
  });
  it("rejects a gesture after its legal destination changes", () => {
    const f=setup(); f.view.perform("select:hand"); Reflect.set(f.view,"pickDestination",()=>"support");
    f.send("pointerdown"); Reflect.get(f.view,"live").placements.clear(); f.send("pointerup"); expect(f.onAction).not.toHaveBeenCalled();
  });
  it("offers readable card and destination alternatives only on compact screens", () => {
    const f=setup(); f.view.perform("select:hand"); expect(f.view.getActions().map(a=>a.id)).toContain("drawer");
    expect(f.view.getActions().map(a=>a.id)).toContain("inspect:hand"); expect(f.view.getActions().map(a=>a.id)).toContain("target:support");
    f.canvas.clientWidth=1280; expect(f.view.getActions().map(a=>a.id)).toContain("drawer"); expect(f.view.getActions().map(a=>a.id)).not.toContain("inspect:hand");
  });
  it("starts the desktop menu hidden and toggles from its edge tab without selecting a card", () => {
    const f = setup(1280,720), panel = new Rectangle(), tab = Button.CreateSimpleButton("menu-tab", "");
    Object.assign(f.view, {controlPanel:panel, menuTab:tab});
    const fit = () => Reflect.get(f.view,"fitControlPanel").call(f.view);
    const layout = () => Reflect.get(f.view,"chromeLayout").call(f.view);
    Reflect.set(f.view,"guiContains",(control:unknown)=>control === tab);
    try {
      fit();
      expect(panel.isVisible).toBe(false); expect(tab.isVisible).toBe(true);
      expect(tab.leftInPixels).toBe(0); expect(tab.textBlock?.text).toBe("›");
      expect(layout().board.x).toBe(0); expect(layout().board.w).toBe(1280);
      expect(Reflect.get(f.view,"overControls").call(f.view,100,100)).toBe(false);
      expect(f.view.getActions()).toContainEqual({id:"drawer",label:"Show menu",disabled:false});
      f.send("pointerdown",14,360); f.send("pointerup",14,360);
      expect(panel.isVisible).toBe(true); expect(tab.leftInPixels).toBe(280);
      expect(tab.textBlock?.text).toBe("‹"); expect(layout().board.x).toBe(292);
      expect(Reflect.get(f.view,"overControls").call(f.view,100,100)).toBe(true);
      f.send("pointerdown",294,360); f.send("pointerup",294,360);
      expect(panel.isVisible).toBe(false); expect(tab.leftInPixels).toBe(0);
      expect(f.onCard).not.toHaveBeenCalled(); expect(f.onAction).not.toHaveBeenCalled();
    } finally {panel.dispose(); tab.dispose();}
  });
  it("reflows actual controls and hit regions across orientation and desktop transitions", () => {
    const f=setup(); const panel=new Rectangle(), scroller=new ScrollViewer(), stack=new StackPanel(), drawer=Button.CreateSimpleButton("drawer", "");
    Object.assign(f.view,{controlPanel:panel,controlScroll:scroller,controlStack:stack,drawerButton:drawer});
    const fit=()=>Reflect.get(f.view,"fitControlPanel").call(f.view);
    fit(); expect(panel.width).toBe("390px"); expect(panel.height).toBe("52px"); expect(scroller.isVisible).toBe(false);
    f.view.perform("drawer"); expect(scroller.isVisible).toBe(true); expect(scroller.verticalAlignment).toBe(Control.VERTICAL_ALIGNMENT_TOP);
    expect(Reflect.get(f.view,"overControls").call(f.view,10,100)).toBe(false);
    f.canvas.clientWidth=1280; f.canvas.clientHeight=720; fit();
    expect(panel.width).toBe("280px"); expect(panel.height).toBe("720px"); expect(panel.top).toBe("0px"); expect(drawer.isVisible).toBe(false); expect(scroller.isVisible).toBe(true);
    expect(Reflect.get(f.view,"overControls").call(f.view,10,100)).toBe(true);
    panel.dispose(); scroller.dispose(); stack.dispose(); drawer.dispose();
  });
  it("preserves desktop click selection and its existing drag shortcut", () => {
    const f=setup(1280,720);
    const event={clientX:420,clientY:210,button:0,pointerId:1,pointerType:"mouse"};
    Reflect.get(f.view,"onCanvasDown")(event);
    expect(Reflect.get(f.view,"drag")).not.toBeNull(); expect(f.state().selectedId).toBe("hand");
    Reflect.get(f.view,"onCanvasUp")(event); expect(f.onCard).toHaveBeenCalledExactlyOnceWith("hand");
  });
  it("scrolls the action drawer by finger without activating a card or command", () => {
    const f=setup(); const reader={heightInPixels:200,verticalBar:{value:0},isVisible:true};
    Object.assign(f.view,{controlScroll:reader,controlStack:{heightInPixels:600},drawerExpanded:true});
    f.send("pointerdown",100,650); f.send("pointermove",100,600); f.send("pointerup",100,600);
    expect(reader.verticalBar.value).toBeCloseTo(0.125); expect(f.onAction).not.toHaveBeenCalled(); expect(f.state().selectedId).toBeNull();
  });
  it("maps CSS touch coordinates to GUI texture pixels under device scaling", () => {
    const f=setup(); Reflect.set(f.view,"ui",{getSize:()=>({width:780,height:1688})});
    const contains=vi.fn(()=>true);
    expect(Reflect.get(f.view,"guiContains").call(f.view,{isVisible:true,isEnabled:true,contains},{clientX:120,clientY:60})).toBe(true);
    expect(contains).toHaveBeenCalledExactlyOnceWith(200,100);
  });
  it("taps a phone destination label without requiring a precision board hit", () => {
    const f=setup(); const label={notRenderable:false};
    Reflect.get(f.view,"destinations").set("support",{label});
    Reflect.set(f.view,"guiContains",(control:unknown)=>control===label);
    const play=vi.fn(); Reflect.set(f.view,"playDestination",play);
    f.send("pointerdown"); expect(play).not.toHaveBeenCalled(); f.send("pointerup");
    expect(play).toHaveBeenCalledExactlyOnceWith("support"); expect(f.onCard).not.toHaveBeenCalled();
  });

  it.each(["discard", "inspect", "power"])("scrolls the %s reader without clicking through to cards", kind => {
    const f=setup(); const reader={heightInPixels:100,verticalBar:{value:0},isVisible:true}, content={heightInPixels:300};
    Reflect.set(f.view,"guiContains",(control: unknown)=>control===reader);
    if (kind==="discard") Object.assign(f.view,{discardBrowserSeat:"you",discardScroll:reader,discardList:content});
    if (kind==="inspect") { f.state().inspectingId="hand"; Object.assign(f.view,{inspectScroll:reader,inspectText:content}); }
    if (kind==="power") Object.assign(f.view,{powerScroll:reader,powerBody:content,overPowerDetails:()=>true});
    f.send("pointerdown"); f.send("pointermove",120,160); f.send("pointerup",120,160);
    expect(reader.verticalBar.value).toBeCloseTo(0.2); expect(f.onCard).not.toHaveBeenCalled(); expect(f.onAction).not.toHaveBeenCalled();
  });

  it("swipes the hand horizontally without inspecting or submitting a command", () => {
    const f=setup(); const reader={widthInPixels:300,horizontalBar:{value:0},isVisible:true};
    const tile={isVisible:true,isEnabled:true};
    Object.assign(f.view,{phoneSheet:"hand",drawerExpanded:true,handScroll:reader,handStack:{widthInPixels:1000}});
    Reflect.get(f.view,"handButtons").set("inspect:hand",tile);
    Reflect.set(f.view,"guiContains",(control:unknown)=>control===reader || control===tile);
    f.send("pointerdown",220,600); f.send("pointermove",120,600); f.send("pointerup",120,600);
    expect(reader.horizontalBar.value).toBeCloseTo(100/700); expect(f.onAction).not.toHaveBeenCalled();
    f.send("pointerdown",120,600); f.send("pointerup",120,600);
    expect(f.onAction).toHaveBeenCalledExactlyOnceWith("inspect:hand");
  });
  it("never offers opponent or concealed cards in the own-hand tray", () => {
    const f=setup(); const own=f.state().cards[0];
    f.state().cards.push({...own,instanceId:"other",seat:"opponent"},{...own,instanceId:"secret"});
    Reflect.get(f.view,"live").presentation.publicCards.set("secret",{hidden:true});
    expect(Reflect.get(f.view,"phoneHand").call(f.view).map((card:{instanceId:string})=>card.instanceId)).toEqual(["hand"]);
    f.view.perform("inspect:secret"); expect(f.onAction).not.toHaveBeenCalled();
  });

});


it("paints a visible receipt and selected outline without rebuilding acknowledged 3D cards", () => {
  const f=setup(1280,720),controls: Rectangle[]=[];
  const authority=Reflect.get(f.view,"state"),cards=authority.cards;
  const outline={setEnabled:vi.fn(),scaling:{setAll:vi.fn()},freezeWorldMatrix:vi.fn()},other={setEnabled:vi.fn(),scaling:{setAll:vi.fn()},freezeWorldMatrix:vi.fn()};
  Reflect.set(f.view,"ui",{addControl:(control:Rectangle)=>controls.push(control)});
  Reflect.set(f.view,"nodes",new Map([["hand",{outline}],["other",{outline:other}]]));
  Reflect.set(f.view,"resourceHud",()=>({height:100}));
  const rebuild=vi.fn();Reflect.set(f.view,"buildCards",rebuild);
  f.view.showChoiceSubmission("Submitting: Character...",new Set(["hand"]));
  expect(rebuild).not.toHaveBeenCalled();expect(Reflect.get(f.view,"state")).toBe(authority);expect(authority.cards).toBe(cards);
  expect(controls[0].name).toBe("choice-submission");expect(controls[0].isVisible).toBe(true);
  expect((controls[0].children[0] as TextBlock).text).toBe("Submitting: Character...");
  expect(controls[0].leftInPixels).toBeGreaterThanOrEqual(0);expect(controls[0].leftInPixels+controls[0].widthInPixels).toBeLessThanOrEqual(1280);
  expect(outline.setEnabled).toHaveBeenCalledWith(true);expect(other.setEnabled).toHaveBeenCalledWith(false);
  expect(Reflect.get(f.view,"live").boardChoiceActions).toEqual([]);expect(Reflect.get(f.view,"live").placements.size).toBe(0);
  controls.forEach(control=>control.dispose());
});
