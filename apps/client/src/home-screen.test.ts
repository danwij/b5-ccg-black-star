import { describe, expect, it, vi } from "vitest";
import { HomeScreen } from "./home-screen";
vi.mock("pixi.js", async original => {
  const pixi = await original<typeof import("pixi.js")>();
  return { ...pixi, Text: class extends pixi.Container {
    measuredHeight: number;
    constructor(options: {text:string;style:{fontSize:number;wordWrapWidth?:number}}) {
      super(); this.measuredHeight = Math.ceil(options.text.length * options.style.fontSize * 0.5 / (options.style.wordWrapWidth ?? 10000)) * options.style.fontSize * 1.2;
    }
    get height() { return this.measuredHeight; }
  } };
});
describe("home menu responsive bounds", () => {
  it.each([[320,568],[390,844],[844,390]])("keeps every phone menu action visible at %sx%s, including reconnect", (w,h) => {
    const screen=new HomeScreen(); screen.show(w,h,"",true);
    expect(screen.hits.length).toBeGreaterThan(1);
    expect(screen.hits[0].id).toBe("menu:reconnect");
    for (const hit of screen.hits) {
      expect(hit.h).toBeGreaterThanOrEqual(44); expect(hit.y).toBeGreaterThanOrEqual(0);
      expect(hit.x+hit.w).toBeLessThanOrEqual(w); expect(hit.y+hit.h).toBeLessThanOrEqual(h);
      expect(screen.hit(hit.x+hit.w/2,hit.y+hit.h/2)).not.toBeNull();
      for (const other of screen.hits) if (other!==hit)
        expect(hit.x+hit.w<=other.x || other.x+other.w<=hit.x || hit.y+hit.h<=other.y || other.y+other.h<=hit.y).toBe(true);
    }
    screen.dispose();
  });
  it("retains the desktop single-column width, spacing and button height", () => {
    const screen=new HomeScreen(); screen.show(1280,800);
    expect(screen.hits.every(hit=>hit.x===48 && hit.w===420 && hit.h===48)).toBe(true);
    expect(screen.hits[1].y-screen.hits[0].y).toBe(56); screen.dispose();
  });
});

 it("regular users see only allowed features and account navigation", () => {
  const screen = new HomeScreen();
  screen.show(1024, 900, "", true, "Full 3D", "user");
  expect(screen.hits.map(hit => hit.id)).toEqual(["menu:reconnect", "menu:tutorial", "menu:practice", "menu:host", "menu:join", "menu:catalog", "menu:logout"]);
  screen.dispose();
});

it("keeps every admin menu feature reachable through paging", () => {
  const screen = new HomeScreen(), seen = new Set<string>();
  for (let page=0; page<4; page++) {
    screen.page = page; screen.show(320,568,"",true,"Full 3D","admin");
    for (const hit of screen.hits) seen.add(hit.id);
  }
  for (const action of ["users","logout","replay","preview","lab","graphics"]) expect(seen.has(`menu:${action}`)).toBe(true);
  screen.dispose();
});
