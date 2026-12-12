import { afterEach, expect, it, vi } from "vitest";
import { TutorialPanel } from "./tutorial-panel";
import { tutorialTopics } from "./tutorial-topics";

afterEach(() => vi.unstubAllGlobals());

function fixture(width: number, height: number) {
  vi.stubGlobal("window", { innerWidth: width, innerHeight: height, devicePixelRatio: 1 });
  const context = new Proxy({ measureText: (text: string) => ({ width: text.length * 7 }) }, {
    get(target, key) { return key in target ? Reflect.get(target, key) : () => {}; },
  });
  const panel = Object.create(TutorialPanel.prototype) as TutorialPanel;
  Object.assign(panel, { canvas: { style: {}, getContext: () => context }, controls: [], scroll: 0,
    collapsed: false, reading: false, visible: true, placementKey: "", touch: { cancel: vi.fn() },
    handlers: { obstacles: () => ({ cards: [{ x: 0, y: 200, w: width, h: height - 200 }] }), advance: vi.fn() },
    view: { revision: 1, title: "Characters and rotation", body: "A long readable lesson. ".repeat(40), instruction: "Open the highlighted card and choose its enabled action.", cardRef: "card", explainedTypes: [], action: "Continue" },
  });
  return panel;
}

it("opens a readable phone landscape lesson when automatic placement only fits a strip", () => {
  const panel = fixture(844,390);
  Reflect.get(panel,"draw").call(panel);
  expect(Reflect.get(panel,"placement").compact).toBe(true);
  panel.perform("collapse");
  expect(Reflect.get(panel,"reading")).toBe(true);
  expect(Reflect.get(panel,"placement").compact).toBe(false);
  expect(Reflect.get(panel,"maxScroll")).toBeGreaterThan(0);
  panel.perform("scroll"); expect(Reflect.get(panel,"scroll")).toBeGreaterThan(0);
  panel.perform("collapse"); expect(Reflect.get(panel,"reading")).toBe(false);
});

it("preserves desktop tutorial controls and the automatic placement path",()=>{
  const panel=fixture(1280,720); Reflect.get(panel,"handlers").obstacles=()=>({cards:[]});
  Reflect.get(panel,"draw").call(panel);
  const controls=Reflect.get(panel,"controls") as Array<{id:string;h:number}>;
  expect(controls.find(control=>control.id==="collapse")?.h).toBe(34);
  expect(controls.find(control=>control.id==="inspect")?.h).toBe(44);
  expect(Reflect.get(panel,"reading")).toBe(false);
});

it("opens compact lessons before advancing and keeps the next reading open until a table action", () => {
  const panel = fixture(844,390);
  const view = Reflect.get(panel,"view");
  panel.show(view);
  expect(Reflect.get(panel,"controls").map((control: {id: string}) => control.id)).toEqual(["collapse"]);
  panel.perform("collapse");
  panel.show({...view, revision: 2});
  expect(Reflect.get(panel,"placement").compact).toBe(false);
  panel.perform("advance");
  expect(Reflect.get(panel,"handlers").advance).toHaveBeenCalledOnce();
  panel.show({...view, revision: 3, waitingForAction: true});
  expect(Reflect.get(panel,"placement").compact).toBe(true);
  expect(Reflect.get(panel,"controls").map((control: {id: string}) => control.id)).toEqual(["collapse", "inspect"]);
  panel.show({...view, revision: 3, waitingForAction: true}, true);
  expect(Reflect.get(panel,"controls").find((control: {id: string}) => control.id === "inspect").disabled).toBe(true);
});

it.each([[320,568],[390,844],[844,390],[768,1024]])("keeps tutorial touch controls disjoint and at least 44 pixels tall at %sx%s", (width,height) => {
  const panel=fixture(width,height); Reflect.set(panel,"reading",true); Reflect.get(panel,"draw").call(panel);
  const controls=Reflect.get(panel,"controls") as Array<{x:number;y:number;w:number;h:number}>;
  const bounds=Reflect.get(panel,"placement");
  for(const control of controls){ expect(control.h).toBeGreaterThanOrEqual(44); expect(control.y+control.h).toBeLessThanOrEqual(bounds.h); }
  for(let i=0;i<controls.length;i++) for(let j=i+1;j<controls.length;j++) {
    const a=controls[i],b=controls[j];
    expect(a.x<b.x+b.w && a.x+a.w>b.x && a.y<b.y+b.h && a.y+a.h>b.y).toBe(false);
  }
});

it.each([[320,568],[844,390],[1280,720]])("browses optional topics without submitting gameplay at %sx%s", (width,height) => {
  const panel = fixture(width,height);
  Reflect.get(panel,"handlers").obstacles = () => ({cards:[]});
  Reflect.set(panel,"reading",true);
  Reflect.get(panel,"draw").call(panel);
  const original = Reflect.get(panel,"view");
  original.waitingForAction = true;
  panel.perform("topics");
  expect(Reflect.get(panel,"displayedView").call(panel).title).toContain("Open card actions");
  expect(Reflect.get(panel,"controls").find((c: {id:string}) => c.id === "advance").disabled).toBe(false);
  panel.perform("advance");
  expect(Reflect.get(panel,"displayedView").call(panel).title).toContain("Choose a target");
  panel.perform("topic-next");
  expect(Reflect.get(panel,"displayedView").call(panel).title).toContain("Read the current card");
  panel.perform("topic-previous");
  expect(Reflect.get(panel,"displayedView").call(panel).title).toContain("Open card actions");
  panel.perform("back-to-lesson");
  expect(Reflect.get(panel,"view")).toBe(original);
  expect(Reflect.get(panel,"topic")).toBeUndefined();
  expect(Reflect.get(panel,"handlers").advance).not.toHaveBeenCalled();
  expect(Reflect.get(panel,"controls").find((c: {id:string}) => c.id === "advance").disabled).toBe(true);
});

it("returns to the live lesson on a new server revision and keeps Topics available after completion", () => {
  const panel = fixture(1280,720);
  Reflect.get(panel,"handlers").obstacles = () => ({cards:[]});
  Reflect.get(panel,"draw").call(panel);
  panel.perform("topics");
  const view = { ...Reflect.get(panel,"view"), revision: 2, complete: true };
  panel.show(view);
  expect(Reflect.get(panel,"topic")).toBeUndefined();
  panel.perform("advance");
  expect(Reflect.get(panel,"collapsed")).toBe(true);
  expect(Reflect.get(panel,"dismissed")).not.toBe(true);
  panel.perform("collapse");
  panel.perform("topics");
  expect(Reflect.get(panel,"topic")).toEqual({group:0,lesson:0});
  expect(Reflect.get(panel,"handlers").advance).not.toHaveBeenCalled();
});

it("keeps reference explanations short and covers current table features", () => {
  const pages = tutorialTopics.flatMap(group => [...group.lessons]);
  for (const page of pages) expect(page.body.split(/\s+/).length, page.title).toBeLessThanOrEqual(40);
  expect(pages.map(page => page.title)).toEqual(expect.arrayContaining([
    "Choose a target", "Choose several cards", "Decline an optional choice", "Crossed-out text",
    "Pawn status", "Inspect attachments", "Conditional protection", "Attacking and strength",
    "Faction unrest", "Choose a faction", "Larger tables", "An empty deck", "Concede a solo game",
  ]));
});

it("opens a readable desktop guide from a crowded compact strip", () => {
  const panel = fixture(1280,720);
  Reflect.get(panel,"handlers").obstacles = () => ({cards:[{x:0,y:100,w:1280,h:620}]});
  Reflect.get(panel,"draw").call(panel);
  expect(Reflect.get(panel,"placement").compact).toBe(true);
  panel.perform("collapse");
  expect(Reflect.get(panel,"placement").compact).toBe(false);
  panel.perform("topics");
  expect(Reflect.get(panel,"displayedView").call(panel).title).toContain("Open card actions");
});

it("restores topic focus without stealing focus from other table controls", () => {
  const panel = fixture(1280,720);
  Reflect.get(panel,"handlers").obstacles = () => ({cards:[]});
  const focused: string[] = [];
  type ElementStub = {
    dataset: Record<string,string>; disabled: boolean; textContent: string; children: ElementStub[];
    setAttribute: () => void; addEventListener: () => void; append: (child: ElementStub) => void;
    focus: () => void; querySelector: (selector: string) => ElementStub | undefined;
  };
  function element(): ElementStub {
    const children: ElementStub[] = [];
    return { dataset: {} as Record<string,string>, disabled: false, textContent: "", children,
      setAttribute: vi.fn(), addEventListener: vi.fn(), append: (child: ElementStub) => { children.push(child); },
      focus() { focused.push(this.dataset.tutorialAction); },
      querySelector: (selector: string) => children.find(child => child.dataset.tutorialAction === selector.match(/="([^"]+)"/)?.[1]),
    };
  }
  const documentStub = { activeElement: {dataset:{}}, createElement: () => element() };
  vi.stubGlobal("document",documentStub);
  const root = {...element(),querySelectorAll:()=>[]};
  Reflect.get(panel,"draw").call(panel);
  panel.syncAccessibility(root as unknown as HTMLElement);
  expect(focused).toEqual([]);
  panel.perform("topics");
  panel.syncAccessibility(root as unknown as HTMLElement);
  expect(focused).toEqual(["advance"]);
  documentStub.activeElement = {dataset:{tutorialAction:"advance"}};
  panel.perform("back-to-lesson");
  panel.syncAccessibility(root as unknown as HTMLElement);
  expect(focused).toEqual(["advance","topics"]);
});
