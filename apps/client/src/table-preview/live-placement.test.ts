import { describe, expect, it, vi } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { livePlacements } from "./live-placement";
import { createDemoState } from "./demo-state";
import { TablePreviewScreen } from "./table-preview-screen";

function observation(): SeatObservation {
  return { recipient: "you", hand: [{ viewRef: "hand", primaryType: "character" }, { viewRef: "illegal", primaryType: "character" }],
    pending: { decision: { chooserSeat: "you", options: [{ id: "sponsor:hand", label: "Sponsor character" }] } },
  } as unknown as SeatObservation;
}

function setup() {
  const view = new TablePreviewScreen({ style: {}, hasPointerCapture: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
  } as unknown as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
  const state = createDemoState([]);
  state.cards = [{ instanceId: "hand", definitionId: "face", name: "Character", primaryType: "Character", ambassador: false, seat: "player", zone: "hand", order: 0 }];
  const onAction = vi.fn();
  Reflect.set(view, "state", state);
  Reflect.set(view, "live", { presentation: { publicCards: new Map(), crystalInfluence: [] }, placements: livePlacements(observation()), actions: [], onAction });
  return { view, onAction };
}

describe("live hand placement", () => {
  it("offers only current chooser-authorized hand plays", () => {
    const input = observation();
    expect([...livePlacements(input).keys()]).toEqual(["hand"]);
    input.pending!.decision!.chooserSeat = "other";
    expect(livePlacements(input).size).toBe(0);
  });
  it("uses only the server-offered visible cards for follow-up event targets", () => {
    const input = observation();
    input.cards = [{ viewRef: "host", hidden: false }, { viewRef: "secret", hidden: true }] as SeatObservation["cards"];
    input.pending!.decision!.sourceRef = "hand";
    input.pending!.decision!.options = [{ id: "host", label: "Target host" }, { id: "secret", label: "Hidden" }, { id: "decline", label: "Decline" }];
    expect(livePlacements(input).get("hand")).toEqual([{ actionId: "host", target: { id: "host", kind: "card", label: "Target host" } }]);
  });
  it("click-selects a destination and sends a legal action without moving the card locally", () => {
    const { view, onAction } = setup();
    view.perform("select:hand");
    expect(onAction).not.toHaveBeenCalled();
    expect(view.getActions()).toContainEqual(expect.objectContaining({ id: "target:support" }));
    view.perform("target:illegal");
    expect(onAction).not.toHaveBeenCalled();
    view.perform("target:support");
    expect(onAction).toHaveBeenCalledExactlyOnceWith("legal:sponsor:hand");
    expect(Reflect.get(view, "state").cards[0].zone).toBe("hand");
    expect(Reflect.get(view, "state").selectedId).toBeNull();
  });
  it("uses the same legal action for a valid drop and cancels an invalid drop", () => {
    const { view, onAction } = setup();
    view.perform("select:hand");
    Reflect.set(view, "drag", { id: "hand", pointerId: 1, active: true, previous: null });
    Reflect.set(view, "pickDestination", () => null);
    Reflect.get(view, "onCanvasUp")({ pointerId: 1, clientX: 500, clientY: 350 });
    expect(onAction).not.toHaveBeenCalled();
    expect(Reflect.get(view, "state").selectedId).toBeNull();
    view.perform("select:hand");
    Reflect.set(view, "drag", { id: "hand", pointerId: 1, active: true, previous: null });
    Reflect.set(view, "pickDestination", () => "support");
    Reflect.get(view, "onCanvasUp")({ pointerId: 1, clientX: 500, clientY: 350 });
    expect(onAction).toHaveBeenCalledExactlyOnceWith("legal:sponsor:hand");
  });
  it("rejects a destination after the legal action is withdrawn", () => {
    const { view, onAction } = setup();
    view.perform("select:hand");
    Reflect.get(view, "live").placements = new Map();
    view.perform("target:support");
    expect(onAction).not.toHaveBeenCalled();
  });
});
