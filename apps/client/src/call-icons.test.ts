import { describe, expect, it, vi } from "vitest";
import { CALL_ICON_COLORS, callIconFill, drawCallIcon, type CallIconId } from "./call-icons";

function recorder() {
  const context = {
    save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    moveTo: vi.fn(), lineTo: vi.fn(), roundRect: vi.fn(), translate: vi.fn(), rotate: vi.fn(),
    fillStyle: "", strokeStyle: "", lineWidth: 1, lineCap: "butt" as CanvasLineCap, lineJoin: "miter" as CanvasLineJoin,
  };
  return context;
}
/** The "off" slash runs corner to corner through the icon. */
const slashed = (context: ReturnType<typeof recorder>, cx: number, cy: number) =>
  context.moveTo.mock.calls.some(([x, y]) => x === cx - 9 && y === cy - 9) && context.lineTo.mock.calls.some(([x, y]) => x === cx + 9 && y === cy + 9);

describe("call icons", () => {
  it("colors each control by call state", () => {
    const state = { micMuted: false, micBlocked: false, soundMuted: false };
    expect(callIconFill("join", state)).toBe(CALL_ICON_COLORS.on);
    expect(callIconFill("leave", state)).toBe(CALL_ICON_COLORS.leave);
    expect(callIconFill("mic", state)).toBe(CALL_ICON_COLORS.on);
    expect(callIconFill("mic", { ...state, micMuted: true })).toBe(CALL_ICON_COLORS.off);
    // No microphone at all is a different state from a muted one.
    expect(callIconFill("mic", { ...state, micMuted: true, micBlocked: true })).toBe(CALL_ICON_COLORS.disabled);
    expect(callIconFill("sound", state)).toBe(CALL_ICON_COLORS.on);
    expect(callIconFill("sound", { ...state, soundMuted: true })).toBe(CALL_ICON_COLORS.off);
    // The microphone does not change the loudspeaker, nor the reverse.
    expect(callIconFill("sound", { ...state, micMuted: true })).toBe(CALL_ICON_COLORS.on);
    expect(callIconFill("mic", { ...state, soundMuted: true })).toBe(CALL_ICON_COLORS.on);
  });

  it("marks an off microphone or loudspeaker with a slash, not by color alone", () => {
    for (const id of ["mic", "sound"] as const) {
      const on = recorder(), off = recorder();
      drawCallIcon(on, id, 50, 20, CALL_ICON_COLORS.on, false);
      drawCallIcon(off, id, 50, 20, CALL_ICON_COLORS.off, true);
      expect(slashed(on, 50, 20)).toBe(false);
      expect(slashed(off, 50, 20)).toBe(true);
    }
  });

  it("draws sound waves only while sound is on", () => {
    const on = recorder(), off = recorder();
    drawCallIcon(on, "sound", 0, 0, CALL_ICON_COLORS.on, false);
    drawCallIcon(off, "sound", 0, 0, CALL_ICON_COLORS.off, true);
    // One arc is the round button; the other two are the waves.
    expect(on.arc).toHaveBeenCalledTimes(3);
    expect(off.arc).toHaveBeenCalledTimes(1);
  });

  it("tilts the handset to join and lays it flat to hang up, never slashed", () => {
    const join = recorder(), leave = recorder();
    drawCallIcon(join, "join", 10, 10, CALL_ICON_COLORS.on, true);
    drawCallIcon(leave, "leave", 10, 10, CALL_ICON_COLORS.leave, true);
    expect(join.rotate).toHaveBeenCalledWith(-Math.PI * 0.75);
    expect(leave.rotate).toHaveBeenCalledWith(0);
    expect(slashed(join, 10, 10)).toBe(false);
    expect(slashed(leave, 10, 10)).toBe(false);
  });

  it.each(["join", "mic", "sound", "leave"] as CallIconId[])("leaves the canvas state as it found it after drawing %s", id => {
    const context = recorder();
    drawCallIcon(context, id, 0, 0, CALL_ICON_COLORS.on, false, true);
    expect(context.save).toHaveBeenCalledOnce();
    expect(context.restore).toHaveBeenCalledOnce();
  });
});
