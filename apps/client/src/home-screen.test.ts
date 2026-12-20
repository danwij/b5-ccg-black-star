import { describe, expect, it, vi } from "vitest";
import { HomeScreen } from "./home-screen";
vi.mock("pixi.js", async original => {
  const pixi = await original<typeof import("pixi.js")>();
  return { ...pixi, Text: class extends pixi.Container {
    measuredHeight: number; text: string;
    constructor(options: {text:string;style:{fontSize:number;wordWrapWidth?:number}}) {
      super(); this.text = options.text; this.measuredHeight = Math.ceil(options.text.length * options.style.fontSize * 0.5 / (options.style.wordWrapWidth ?? 10000)) * options.style.fontSize * 1.2;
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
    ? ["menu:graphics", "menu:look", "menu:music", "menu:score", "menu:listen", "menu:follow", "menu:commands", "menu:back"] : ["menu:graphics", "menu:look", "menu:music", "menu:score", "menu:listen", "menu:follow", "menu:back"]);
  expect(screen.hits[0].label).toBe("Graphics: Reduced 3D");
  expect(screen.hits.find(hit => hit.id === "menu:look")?.label).toBe("Table look: Original, Original cards");
  expect(screen.hits.find(hit => hit.id === "menu:music")?.label).toBe("Match music: On");
  expect(screen.hits.find(hit => hit.id === "menu:score")?.label).toBe("Music score: Long Watch");
  expect(screen.hits.find(hit => hit.id === "menu:listen")?.label).toBe("Listen to score: Off");
  expect(screen.hits.find(hit => hit.id === "menu:follow")?.label).toBe("Follow active player: On");
  for (const hit of screen.hits) {
    expect(hit.y + hit.h).toBeLessThanOrEqual(568);
    expect(screen.hit(hit.x + 1, hit.y + 1)).toBe(hit.id.slice(5));
  }
  screen.show(320, 568, "", true, "Reduced 3D", role, true, true, false);
  expect(screen.hits.find(hit => hit.id === "menu:music")?.label).toBe("Match music: Off");
  screen.dispose();
});

it("gives the table's look a section of its own, with room for a preview beside or under it", () => {
  const screen = new HomeScreen();
  screen.show(1280, 800, "", false, "Full 3D", "user", true, false, true, undefined, "Holo table", "Steel", "lists left, status right", undefined, true);
  expect(screen.hits.map(hit => hit.label)).toEqual(["Table theme: Holo table", "Holo table panels: lists left, status right", "Card style: Steel", "Card size: 0%", "Back to settings"]);
  // A theme with a news strip gets a row to place it; every row answers to its own action.
  screen.show(1280, 800, "", false, "Full 3D", "user", true, false, true, undefined, "ISN broadcast", "Steel", "lists right, status left", "top", true, "+20%");
  expect(screen.hits.map(hit => hit.label)).toEqual(["Table theme: ISN broadcast", "ISN broadcast panels: lists right, status left", "ISN broadcast news strip: top", "Card style: Steel", "Card size: +20%", "Back to settings"]);
  for (const hit of screen.hits) expect(screen.hit(hit.x + 1, hit.y + 1)).toBe(hit.id.slice(5));
  // Beside the menu on a wide screen: clear of every row, inside the window.
  let area = screen.previewArea;
  expect(area.x).toBeGreaterThan(Math.max(...screen.hits.map(hit => hit.x + hit.w)));
  expect(area.x + area.w).toBeLessThanOrEqual(1280); expect(area.y + area.h).toBeLessThanOrEqual(800); expect(area.w).toBeGreaterThan(600);
  // Under the menu on a phone.
  screen.show(390, 844, "", false, "Full 3D", "user", true, false, true, undefined, "ISN broadcast", "Steel", "lists right, status left", "top", true);
  area = screen.previewArea;
  expect(area.y).toBeGreaterThan(Math.max(...screen.hits.map(hit => hit.y + hit.h)));
  expect(area.y + area.h).toBeLessThanOrEqual(844); expect(area.x + area.w).toBeLessThanOrEqual(390); expect(area.h).toBeGreaterThan(160);
  screen.dispose();
});

it("lists the tutorial parts with a way back, and reports the chosen part", () => {
  const screen = new HomeScreen();
  screen.show(1024, 900, "", true, "Full 3D", "user", false, false, true, ["First", "Second"]);
  expect(screen.hits.map(hit => hit.id)).toEqual(["menu:part1", "menu:part2", "menu:rulebook", "menu:back"]);
  expect(screen.hit(screen.hits[1].x + 1, screen.hits[1].y + 1)).toBe("part2");
  screen.dispose();
});

it("offers each invitation as a join button and lists who is online and what they are doing", () => {
  const screen = new HomeScreen();
  const presence = { users: [{ name: "Alice", activity: "human" as const }, { name: "Bob", activity: "menu" as const }], invites: [{ from: "Carol", code: "ABC123" }] };
  screen.show(1280, 800, "", true, "Full 3D", "user", false, false, true, undefined, "Original", "Original", "status right", undefined, false, "0%", "Long Watch", "Off", presence);
  expect(screen.hits.slice(0, 2).map(hit => [hit.id, hit.label])).toEqual([["menu:reconnect", "Reconnect to match"], ["menu:invite:ABC123", "Join Carol's table"]]);
  expect(screen.hit(screen.hits[1].x + 1, screen.hits[1].y + 1)).toBe("invite:ABC123");
  const texts = (screen.root.children as Array<{ text?: unknown }>).map(child => child.text).filter(Boolean);
  expect(texts).toEqual(expect.arrayContaining(["Alice · playing another player", "Bob · in the menu"]));
  // Settings show neither.
  screen.show(1280, 800, "", false, "Full 3D", "user", true, false, true, undefined, "Original", "Original", "status right", undefined, false, "0%", "Long Watch", "Off", presence);
  expect(screen.hits.some(hit => hit.id.startsWith("menu:invite:"))).toBe(false);
  screen.dispose();
});
