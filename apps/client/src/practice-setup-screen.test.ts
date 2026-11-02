import { describe, expect, it, vi } from "vitest";
import { PracticeSetupScreen, practiceSetupLayout } from "./practice-setup-screen";
import type { PracticeDeckSummary } from "@b5/protocol";

describe("practice deck selection", () => {
  it("keeps selectors separate and starts with both chosen IDs", () => {
    const onStart = vi.fn();
    const screen = new PracticeSetupScreen({ onStart, onBack() {}, onChange() {} });
    screen.setDecks(["human-diplomacy", "narn-war", "minbari-fleets"].map(id => ({ id, title: id, race: id, cardCount: 60, ambassadorPrintingId: 731, openingPrintingIds: [], description: "", opening: [], unavailableReason: null } satisfies PracticeDeckSummary)));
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
});
