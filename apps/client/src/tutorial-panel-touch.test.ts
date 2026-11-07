import { afterEach, expect, it, vi } from "vitest";
import { TutorialPanel } from "./tutorial-panel";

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
  expect(controls.find(control=>control.id==="inspect")?.h).toBe(32);
  expect(Reflect.get(panel,"reading")).toBe(false);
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
