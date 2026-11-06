import { describe, expect, it, vi } from "vitest";
import { PracticeSetupScreen, practiceSetupLayout, practiceDeckLayout, practiceCardContains } from "./practice-setup-screen";
import type { PracticeDeckSummary } from "@b5/protocol";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { Container } from "pixi.js";
import { composeCard } from "./card-view";

vi.mock("./card-view", () => ({ composeCard: vi.fn() }));

describe("practice deck selection", () => {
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
  it("keeps all paged deck rows above navigation on desktop and phone", () => {
    for (const [width, height] of [[1280, 720], [390, 844], [360, 640]]) {
      for (const contentTop of [82, 150]) {
        const layout = practiceDeckLayout(width!, height!, contentTop);
        expect(contentTop + (layout.rows - 1) * 48 + 40).toBeLessThanOrEqual(layout.footerY - 24);
        expect(layout.footerY + 40).toBeLessThanOrEqual(height!);
        expect(layout.pageSize).toBeGreaterThan(0);
      }
    }
  });
});
