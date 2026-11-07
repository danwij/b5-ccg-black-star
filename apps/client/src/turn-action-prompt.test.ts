import { describe, expect, it, vi } from "vitest";
import { StackPanel, TextBlock } from "@babylonjs/gui";
import type { SeatObservation } from "@b5/rules-api";
import { layoutTurnActionPrompt, turnActionPrompt } from "./turn-action-prompt";
import { TablePreviewScreen } from "./table-preview/table-preview-screen";
import { createDemoState } from "./table-preview/demo-state";

function observation(version = 1): SeatObservation {
  return { recipient: "you", version, legalActions: [
    { id: "pass", label: "Pass", explanation: "" },
    { id: "next", label: "Continue", explanation: "" },
    { id: "sponsor:card", label: "Sponsor Character", explanation: "" },
  ] } as SeatObservation;
}

function setup(width = 1280, height = 800) {
  const canvas = { clientWidth: width, clientHeight: height } as HTMLCanvasElement;
  const view = new TablePreviewScreen(canvas, { onExit() {}, onAccessibility() {}, onContextLost() {} });
  const onAction = vi.fn();
  const live = { turnPrompt: turnActionPrompt(observation()),
    actions: observation().legalActions.map(action => ({ ...action, id: `legal:${action.id}`, disabled: false })),
    presentation: { publicCards: new Map(), crystalInfluence: [], diplomaticStates: "" }, status: "Your action", onAction };
  Object.assign(view, { live, state: createDemoState([]), ui: { addControl: vi.fn() },
    liveActions: new StackPanel(), liveStatus: new TextBlock() });
  const sync = () => Reflect.get(view, "syncTurnPrompt").call(view);
  sync();
  return { view, live, onAction, sync };
}

describe("nonmodal Continue / Pass prompts", () => {
  it("offers only projected Continue / Pass actions and changes context with the snapshot", () => {
    expect(turnActionPrompt(observation())!.actions.map(action => action.id)).toEqual(["pass", "next"]);
    expect(turnActionPrompt(observation(2))!.key).not.toBe(turnActionPrompt(observation())!.key);
    const input = observation(); input.legalActions = [];
    expect(turnActionPrompt(input)).toBeNull();
  });

  it.each([[320,568], [390,844], [844,390], [1280,800]])("keeps the prompt in its board at %sx%s", (w,h) => {
    const board = { x: 0, y: 100, w, h: h - 152 };
    const rect = layoutTurnActionPrompt(board, 2);
    expect(rect.x).toBeGreaterThanOrEqual(board.x);
    expect(rect.y).toBeGreaterThanOrEqual(board.y);
    expect(rect.x + rect.w).toBeLessThanOrEqual(board.x + board.w);
    expect(rect.y + rect.h).toBeLessThanOrEqual(board.y + board.h);
  });

  it("places the prompt away from a card when another corner is clear", () => {
    const card = { x: 900, y: 10, w: 100, h: 200 };
    const rect = layoutTurnActionPrompt({ x: 292, y: 0, w: 988, h: 800 }, 1, [card]);
    expect(rect.x + rect.w <= card.x || rect.x >= card.x + card.w || rect.y >= card.y + card.h).toBe(true);
  });

  it("keeps other legal actions enabled and rejects an action removed by a newer snapshot", () => {
    const f = setup();
    expect(Reflect.get(f.view, "turnPromptPanel")).not.toBeNull();
    expect(Reflect.get(f.view, "overControls").call(f.view, 500, 400)).toBe(false);
    f.view.perform("legal:sponsor:card");
    expect(f.onAction).toHaveBeenCalledWith("legal:sponsor:card");
    f.view.perform("legal:pass");
    expect(f.onAction).toHaveBeenCalledWith("legal:pass");
    f.onAction.mockClear(); f.live.actions = [];
    f.view.perform("legal:pass");
    expect(f.onAction).not.toHaveBeenCalled();
  });

  it("dismisses without submitting a command and returns for the next snapshot", () => {
    const f = setup();
    f.view.perform("turn-prompt:hide");
    expect(Reflect.get(f.view, "turnPromptPanel")).toBeNull();
    expect(f.onAction).not.toHaveBeenCalled();
    expect(f.view.getActions().some(action => action.id === "legal:pass")).toBe(true);
    f.sync(); expect(Reflect.get(f.view, "turnPromptPanel")).toBeNull();
    f.live.turnPrompt = turnActionPrompt(observation(2)); f.sync();
    expect(Reflect.get(f.view, "turnPromptPanel")).not.toBeNull();
  });

  it("routes a phone tap to the prompt button without opening the action drawer", () => {
    const f = setup(390, 844);
    const buttons = Reflect.get(f.view, "turnPromptButtons");
    const pass = buttons.get("legal:pass");
    Reflect.set(f.view, "scene", {});
    Reflect.set(f.view, "pointerPoint", () => ({ x: 200, y: 220, width: 390, height: 844 }));
    Reflect.set(f.view, "guiContains", (control: unknown) => control === pass);
    const target = Reflect.get(f.view, "touchTarget").call(f.view, {});
    expect(target).toBe("action:legal:pass");
    Reflect.get(f.view, "activateTouch").call(f.view, {});
    expect(f.onAction).toHaveBeenCalledExactlyOnceWith("legal:pass");
    expect(Reflect.get(f.view, "drawerExpanded")).toBe(false);
  });
});
