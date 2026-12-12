import { expect, it, vi } from "vitest";
import { TablePreviewScreen } from "./table-preview-screen";
import { TableStatusWidget } from "./table-status-widget";
import { createDemoState } from "./demo-state";
import { tensionTableView } from "./tension-table";
import { REPLAY_HEADER_HEIGHT } from "../replay-transport";

it("sizes and refreshes public status without a desktop command menu", () => {
  const screen = new TablePreviewScreen({ clientWidth: 1280, clientHeight: 800 } as HTMLCanvasElement,
    { onExit() {}, onAccessibility() {}, onContextLost() {} });
  const widget = new TableStatusWidget();
  const faction = { seatId: "you", name: "Earth", race: "Human", seat: "player" as const,
    rating: 5, available: 3, applied: 2, temporary: 0, unrest: 1 };
  const live = { actions: [], status: "", showCommandMenu: false,
    presentation: { publicCards: new Map(), tensionTable: tensionTableView(undefined, ["Human", "Narn"]), resourcePlayers: [faction] } };
  Reflect.set(screen, "live", live); Reflect.set(screen, "state", createDemoState([]));
  Reflect.set(screen, "statusWidget", widget); Reflect.set(screen, "influenceStyle", "models");
  for (const name of ["syncTransport", "syncDiscardBrowser", "syncTurnPrompt", "paintFocus"])
    Reflect.set(screen, name, vi.fn());
  const call = (name: string) => Reflect.get(screen, name).call(screen);
  try {
    call("fitControlPanel");
    expect(Reflect.get(screen, "controlPanel")).toBeNull();
    expect(widget.panel.widthInPixels).toBeGreaterThanOrEqual(224);
    expect(widget.panel.widthInPixels).toBeLessThan(640);
    expect(widget.panel.heightInPixels).toBeLessThan(800);
    expect(widget.panel.isVisible).toBe(true);
    expect(widget.unrestRows.size).toBe(1);
    Object.assign(Reflect.get(screen,"canvas"), {clientHeight:180});
    call("fitStatusWidget"); expect(widget.collapsed).toBe(true);
    Object.assign(Reflect.get(screen,"canvas"), {clientHeight:800});
    call("fitStatusWidget"); expect(widget.collapsed).toBe(false);
    screen.perform("politics"); expect(widget.collapsed).toBe(true);
    screen.perform("politics");
    expect(widget.unrestRows.get("you")!.value.text).toBe("1");
    faction.unrest = 4; call("syncLiveControls");
    expect(widget.unrestRows.get("you")!.value.text).toBe("4");
    expect(Reflect.get(screen, "controlPanel")).toBeNull();
    Reflect.set(live, "transport", {});
    call("fitStatusWidget");
    expect(widget.panel.topInPixels).toBeGreaterThanOrEqual(REPLAY_HEADER_HEIGHT);
    expect(call("statusWidgetRect").y).toBe(widget.panel.topInPixels);
  } finally { widget.panel.dispose(); }
});
