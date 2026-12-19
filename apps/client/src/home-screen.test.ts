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
  expect(screen.hits.map(hit => hit.id)).toEqual(["menu:reconnect", "menu:tutorial", "menu:practice", "menu:host", "menu:join", "menu:catalog", "menu:settings", "menu:logout"]);
  screen.dispose();
});

it("keeps every admin menu feature reachable through paging", () => {
  const screen = new HomeScreen(), seen = new Set<string>();
  for (let page=0; page<4; page++) {
    screen.page = page; screen.show(320,568,"",true,"Full 3D","admin");
    for (const hit of screen.hits) seen.add(hit.id);
  }
  for (const action of ["users","logout","replay","preview","lab","settings"]) expect(seen.has(`menu:${action}`)).toBe(true);
  screen.dispose();
});


it.each(["admin", "user"] as const)("opens settings with role-appropriate preferences for %s", role => {
  const screen = new HomeScreen();
  screen.show(1280, 800, "", false, "Full 3D", role);
  expect(screen.hits.some(hit => hit.id === "menu:graphics")).toBe(false);
  const settings = screen.hits.find(hit => hit.id === "menu:settings")!;
  expect(screen.hit(settings.x + 1, settings.y + 1)).toBe("settings");
  screen.show(320, 568, "", true, "Reduced 3D", role, true, true);
  expect(screen.hits.map(hit => hit.id)).toEqual(role === "admin"
    ? ["menu:graphics", "menu:theme", "menu:panels", "menu:cards", "menu:music", "menu:commands", "menu:back"] : ["menu:graphics", "menu:theme", "menu:panels", "menu:cards", "menu:music", "menu:back"]);
  expect(screen.hits.find(hit => hit.id === "menu:panels")?.label).toBe("Original panels: status right");
  expect(screen.hits[0].label).toBe("Graphics: Reduced 3D");
  expect(screen.hits.find(hit => hit.id === "menu:theme")?.label).toBe("Table theme: Original");
  expect(screen.hits.find(hit => hit.id === "menu:cards")?.label).toBe("Card style: Original");
  expect(screen.hits.find(hit => hit.id === "menu:music")?.label).toBe("Match music: On");
  for (const hit of screen.hits) {
    expect(hit.y + hit.h).toBeLessThanOrEqual(568);
    expect(screen.hit(hit.x + 1, hit.y + 1)).toBe(hit.id.slice(5));
  }
  screen.show(320, 568, "", true, "Reduced 3D", role, true, true, false);
  expect(screen.hits.find(hit => hit.id === "menu:music")?.label).toBe("Match music: Off");
  screen.show(1280, 800, "", false, "Full 3D", role, true, true, true, undefined, "Holo table", "Steel");
  expect(screen.hits.slice(1, 4).map(hit => hit.label)).toEqual(["Table theme: Holo table", "Holo table panels: status right", "Card style: Steel"]);
  // A theme with a news strip gets a row to place it; both rows answer to their own action.
  screen.show(1280, 800, "", false, "Full 3D", role, true, true, true, undefined, "ISN broadcast", "Steel", "lists right, status left", "top");
  expect(screen.hits.slice(2, 4).map(hit => hit.label)).toEqual(["ISN broadcast panels: lists right, status left", "ISN broadcast news strip: top"]);
  for (const id of ["panels", "news"]) { const hit = screen.hits.find(hit => hit.id === `menu:${id}`)!; expect(screen.hit(hit.x + 1, hit.y + 1)).toBe(id); }
  screen.dispose();
});

it("lists the tutorial parts with a way back, and reports the chosen part", () => {
  const screen = new HomeScreen();
  screen.show(1024, 900, "", true, "Full 3D", "user", false, false, true, ["First", "Second"]);
  expect(screen.hits.map(hit => hit.id)).toEqual(["menu:part1", "menu:part2", "menu:rulebook", "menu:back"]);
  expect(screen.hit(screen.hits[1].x + 1, screen.hits[1].y + 1)).toBe("part2");
  screen.dispose();
});
