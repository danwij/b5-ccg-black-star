import { describe, expect, it, vi } from "vitest";
import { PracticeSetupScreen, practiceSetupLayout, practiceDeckLayout, practiceCardContains } from "./practice-setup-screen";
import type { PracticeDeckSummary } from "@b5/protocol";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { Container, Text } from "pixi.js";
import { composeCard } from "./card-view";

vi.mock("./card-view", () => ({ composeCard: vi.fn() }));

describe("practice deck selection", () => {
  it("disables starting for identical decks and different decks of the same faction, then recovers", () => {
    const textHeight = vi.spyOn(Text.prototype, "height", "get").mockReturnValue(20);
    const onStart = vi.fn(), screen = new PracticeSetupScreen({ onStart, onBack() {}, onChange() {} });
    screen.setDecks([
      { id: "human-diplomacy", race: "Human" },
      { id: "human-other", race: "Human" },
      { id: "narn-war", race: "Narn" },
    ].map(deck => ({ ...deck, title: deck.id, cardCount: 60, ambassadorPrintingId: 731,
      openingPrintingIds: [], cards: [], description: "", opening: [], unavailableReason: null })));
    for (const opponent of [0, 1]) {
      Reflect.set(screen, "selected", [0, opponent]);
      screen.show(1280, 720, "");
      expect(screen.getActions().find(action => action.id === "start")?.disabled).toBe(true);
      expect(screen.selectionDescription()).toContain("different factions");
      screen.perform("start");
      expect(onStart).not.toHaveBeenCalled();
    }
    screen.perform("computer:next");
    screen.show(1280, 720, "");
    expect(screen.getActions().find(action => action.id === "start")?.disabled).toBe(false);
    screen.perform("start");
    expect(onStart).toHaveBeenCalledWith("human-diplomacy", "narn-war");
    textHeight.mockRestore();
  });
  it.each([[568,320],[667,375],[844,390],[932,430],[768,1024],[1024,768]])("keeps deck panels and the footer in view at %sx%s", (width,height) => {
    for(const players of [false,true]){
      const layout=practiceSetupLayout(width,height,players);
      expect(layout.footerY+44).toBeLessThanOrEqual(height);
      for(const panel of layout.panels){
        expect(panel.x).toBeGreaterThanOrEqual(0); expect(panel.y).toBeGreaterThanOrEqual(0);
        expect(panel.x+panel.w).toBeLessThanOrEqual(width);
        expect(panel.y+panel.h).toBeLessThan(layout.footerY);
        expect(panel.h).toBeGreaterThanOrEqual(130);
      }
    }
  });
  it("cycles opponent versions with keyboard actions and passes the selected stable ID", () => {
    const onStart = vi.fn(), screen = new PracticeSetupScreen({ onStart, onBack() {}, onChange() {} });
    screen.setDecks([{ id: "human-diplomacy", title: "Human", race: "Human" },
      { id: "narn-war", title: "Narn", race: "Narn" }].map(deck => ({ ...deck, cards: [], opening: [], unavailableReason: null,
        description: "", cardCount: 60, ambassadorPrintingId: 731, openingPrintingIds: [] })));
    screen.setPlayers([{ id: "original", title: "Original", description: "Saved", calibration: "baseline", hash: "a" }, { id: "relaxed", title: "Relaxed", description: "Experimental", calibration: "experimental", hash: "b" }]);
    Reflect.set(screen, "actions", ["version:next", "start"].map(id => ({ id, disabled: false })));
    screen.perform("version:next");
    expect(screen.selectionDescription()).toContain("Relaxed"); screen.perform("start");
    expect(onStart).toHaveBeenCalledWith("human-diplomacy", "narn-war", "relaxed");
    screen.setPlayers([...screen.players]); expect(screen.selectionDescription()).toContain("Relaxed");
    for (const [w, h] of [[1100, 800], [390, 844]]) {
      const layout = practiceSetupLayout(w, h, true);
      expect(layout.panels[0].y).toBeGreaterThan(126); expect(layout.footerY + 40).toBeLessThanOrEqual(h);
    }
  });
  const geometry = { x: 100, y: 200, w: 80, h: 120, rotation: Math.PI / 10, clip: { x: 0, y: 0, w: 400, h: 400 } };
  it("hit tests rotated cards in local coordinates and respects the panel clip", () => {
    const transform = (x: number, y: number) => ({
      x: geometry.x + (x - 40) * Math.cos(geometry.rotation) - (y - 120) * Math.sin(geometry.rotation),
      y: geometry.y + (x - 40) * Math.sin(geometry.rotation) + (y - 120) * Math.cos(geometry.rotation),
    });
    const inside = transform(1, 1), outside = transform(-5, 60);
    expect(practiceCardContains(geometry, inside.x, inside.y)).toBe(true);
    expect(practiceCardContains(geometry, outside.x, outside.y)).toBe(false);
    expect(practiceCardContains({ ...geometry, clip: { x: 0, y: 0, w: 10, h: 10 } }, inside.x, inside.y)).toBe(false);
  });
  it("inspects the topmost overlapping card with pointer or keyboard", () => {
    const onInspect = vi.fn();
    const screen = new PracticeSetupScreen({ onStart() {}, onBack() {}, onChange() {}, onInspect });
    const faces = [{ name: "First" }, { name: "Second" }] as OwnerCardFace[];
    Reflect.set(screen, "cards", faces.map(face => ({ ...geometry, rotation: 0, face })));
    screen.hit(100, 150);
    expect(onInspect).toHaveBeenLastCalledWith(faces[1]);
    screen.perform("inspect:0");
    expect(onInspect).toHaveBeenLastCalledWith(faces[0]);
  });
  it("disposes a late hover render after the pointer leaves", async () => {
    let resolve!: (card: Container) => void;
    vi.mocked(composeCard).mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const screen = new PracticeSetupScreen({ onStart() {}, onBack() {}, onChange() {} });
    Reflect.set(screen, "cards", [{ ...geometry, rotation: 0, face: { name: "First" } }]);
    Reflect.set(screen, "viewport", { w: 1280, h: 720 });
    screen.hover(100, 150);
    const preview = screen.root.children[0]!;
    // The enlarged face stays over its source card, clamped inside the viewport.
    expect(preview.x).toBe(16);
    expect(preview.y).toBe(16);
    expect(preview.x).toBeLessThan(geometry.x);
    expect(preview.y).toBeLessThan(geometry.y);
    expect(composeCard).toHaveBeenLastCalledWith(expect.anything(), 768, undefined,
      expect.objectContaining({ awaitArtwork: true, textOutline: "off", textTexture: "Original" }));
    screen.clearHover();
    const card = new Container();
    resolve(card);
    await vi.waitFor(() => expect(card.destroyed).toBe(true));
    expect(screen.root.children).toHaveLength(0);
  });
  it("keeps selectors separate and starts with both chosen IDs", () => {
    const onStart = vi.fn();
    const screen = new PracticeSetupScreen({ onStart, onBack() {}, onChange() {} });
    screen.setDecks(["human-diplomacy", "narn-war", "minbari-fleets"].map(id => ({ id, title: id, race: id, cardCount: 60, ambassadorPrintingId: 731, openingPrintingIds: [], cards: [], description: "", opening: [], unavailableReason: null } satisfies PracticeDeckSummary)));
    // Hit/action wiring is independent of a browser graphics context.
    Reflect.set(screen, "actions", ["player:next", "computer:next", "start"].map(id => ({ id, disabled: false })));
    screen.perform("player:next"); screen.perform("computer:next"); screen.perform("start");
    expect(onStart).toHaveBeenCalledWith("narn-war", "minbari-fleets");
  });
  it("fits both panels and start button on desktop and phone", () => {
    for (const [width, height] of [[1280, 720], [390, 844], [360, 640]]) {
      const layout = practiceSetupLayout(width!, height!);
      for (const panel of layout.panels) {
        expect(panel.x + panel.w).toBeLessThanOrEqual(width!);
        expect(panel.y + panel.h).toBeLessThanOrEqual(layout.footerY);
      }
      expect(layout.footerY + 40).toBeLessThanOrEqual(height!);
    }
  });
  it("browses either full deck, inspects non-opening cards and preserves the pairing", () => {
    const onInspect = vi.fn(), onStart = vi.fn();
    const screen = new PracticeSetupScreen({ onStart, onInspect, onBack() {}, onChange() {} });
    screen.setDecks(["human-diplomacy", "narn-war"].map((id, i) => ({
      id, title: id, race: id, cardCount: 60, ambassadorPrintingId: 731, openingPrintingIds: [],
      cards: [{ printingId: 100 + i, count: 3 }], description: "", opening: [], unavailableReason: null,
    })));
    const faces = [{ printingId: 100, name: "Player card" }, { printingId: 101, name: "Computer card" }] as OwnerCardFace[];
    Reflect.set(screen, "catalog", faces);
    const actions = (ids: string[]) => Reflect.set(screen, "actions", ids.map(id => ({ id, disabled: false })));
    for (const side of ["player", "computer"]) {
      actions([`${side}:deck`]); screen.perform(`${side}:deck`);
      expect(screen.selectionDescription()).toContain("Full deck: 60 cards");
      actions(["deck:card:0", "deck:next", "deck:close"]);
      screen.perform("deck:card:0");
      expect(onInspect).toHaveBeenLastCalledWith(faces[side === "player" ? 0 : 1]);
      screen.perform("deck:next");
      // Background selection/start actions cannot fire while the deck browser is open.
      screen.perform("start"); expect(onStart).not.toHaveBeenCalled();
      screen.closeDeck();
      expect(screen.focusedAction()).toBe(`${side}:deck`);
    }
    actions(["start"]); screen.perform("start");
    expect(onStart).toHaveBeenCalledWith("human-diplomacy", "narn-war");
  });
  it("keeps contact sheet cards inside the viewport and above navigation", () => {
    for (const [width, height] of [[1280, 720], [390, 844], [360, 640]]) {
      for (const contentTop of [82, 150]) {
        const layout = practiceDeckLayout(width!, height!, contentTop, 41);
        expect(contentTop + layout.rows * layout.cardH + (layout.rows - 1) * layout.gap).toBeLessThanOrEqual(layout.footerY - 24);
        expect(layout.columns * layout.cardW + (layout.columns - 1) * layout.gap).toBeLessThanOrEqual(width! - 40);
        expect(layout.footerY + 40).toBeLessThanOrEqual(height!);
        expect(layout.pageSize).toBeGreaterThan(0);
      }
    }
  });
  it("fits a whole desktop deck while keeping phone thumbnails large and paged", () => {
    const desktop = practiceDeckLayout(1280, 720, 100, 41);
    expect(desktop.pageSize).toBeGreaterThanOrEqual(41);
    expect(desktop.cardW).toBeGreaterThanOrEqual(72);
    const phone = practiceDeckLayout(390, 844, 150, 41);
    expect(phone.pageSize).toBeLessThan(41);
    expect(phone.cardW).toBeGreaterThanOrEqual(96);
  });
  it("previews contact sheet cards and opens the same face on click", async () => {
    vi.mocked(composeCard).mockResolvedValueOnce(new Container());
    const onInspect = vi.fn();
    const screen = new PracticeSetupScreen({ onStart() {}, onBack() {}, onChange() {}, onInspect });
    const face = { printingId: 100, name: "Contact card" } as OwnerCardFace;
    Reflect.set(screen, "viewport", { w: 1280, h: 720 });
    Reflect.set(screen, "catalog", [face]);
    screen.setDecks([{ id: "human-diplomacy", title: "Deck", race: "Human", cardCount: 3, ambassadorPrintingId: 100,
      openingPrintingIds: [], cards: [{ printingId: 100, count: 3 }], description: "", opening: [], unavailableReason: null }]);
    Reflect.set(screen, "deckBrowser", { side: 0, page: 0 });
    Reflect.set(screen, "cards", [{ ...geometry, rotation: 0, face, actionId: "deck:card:0" }]);
    Reflect.set(screen, "actions", [{ id: "deck:card:0", disabled: false }]);
    screen.hover(100, 150);
    expect(composeCard).toHaveBeenLastCalledWith(face, 768, undefined, expect.anything());
    await Promise.resolve();
    expect(screen.root.children).toHaveLength(1);
    expect(screen.getActions().map(action => action.id)).toEqual(["deck:card:0"]);
    screen.hit(100, 150);
    expect(onInspect).toHaveBeenCalledWith(face);
    expect(screen.focusedAction()).toBe("deck:card:0");
    expect(screen.root.children).toHaveLength(0);
  });
  it("navigates across contact sheet pages, skips missing faces and wraps around", () => {
    const onInspect = vi.fn();
    const screen = new PracticeSetupScreen({ onStart() {}, onBack() {}, onChange() {}, onInspect });
    const faces = [100, 102, 103].map(printingId => ({ printingId, name: String(printingId) })) as OwnerCardFace[];
    screen.setDecks([{ id: "human-diplomacy", title: "Deck", race: "Human", cardCount: 4, ambassadorPrintingId: 100,
      openingPrintingIds: [], cards: [100, 101, 102, 103].map(printingId => ({ printingId, count: 1 })), description: "", opening: [], unavailableReason: null }]);
    Reflect.set(screen, "catalog", faces);
    const browser = { side: 0, page: 0 };
    Reflect.set(screen, "deckBrowser", browser);
    Reflect.set(screen, "deckPageSize", 2);
    screen.inspectorNavigation(faces[0]!)!.next();
    expect(onInspect).toHaveBeenLastCalledWith(faces[1]);
    expect(browser.page).toBe(1);
    expect(screen.focusedAction()).toBe("deck:card:2");
    expect(screen.inspectorNavigation(faces[1]!)!.label).toBe("2 / 3");
    screen.inspectorNavigation(faces[0]!)!.previous();
    expect(onInspect).toHaveBeenLastCalledWith(faces[2]);
    screen.inspectorNavigation(faces[2]!)!.next();
    expect(onInspect).toHaveBeenLastCalledWith(faces[0]);
    expect(browser.page).toBe(0);
    screen.closeDeck();
    expect(screen.inspectorNavigation(faces[0]!)).toBeUndefined();
  });
});
