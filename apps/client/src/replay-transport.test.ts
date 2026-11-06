import { describe, expect, it } from "vitest";
import { layoutReplayTransport, REPLAY_TRANSPORT_HEIGHT, sequenceFromSlider, thumbCenter, transportControl } from "./replay-transport";

describe("replay film bar", () => {
  it.each([[1200, 800], [390, 844]])("pins a tall enough bar to the bottom at %s by %s", (width, height) => {
    const layout = layoutReplayTransport(width, height);
    expect(layout.bar.y + layout.bar.h).toBe(height);
    expect(layout.bar.h).toBe(REPLAY_TRANSPORT_HEIGHT);
    for (const control of [layout.play, layout.previous, layout.next, layout.slider]) {
      expect(control.w).toBeGreaterThanOrEqual(44);
      expect(control.h).toBeGreaterThanOrEqual(44);
      expect(control.x).toBeGreaterThanOrEqual(0);
      expect(control.x + control.w).toBeLessThanOrEqual(width + 44);
    }
    expect(transportControl(layout, layout.play.x + 4, layout.play.y + 4)).toBe("play");
    expect(transportControl(layout, layout.previous.x + 4, layout.previous.y + 4)).toBe("step-previous");
    expect(transportControl(layout, layout.next.x + 4, layout.next.y + 4)).toBe("step-next");
    expect(transportControl(layout, layout.slider.x + layout.slider.w / 2, layout.slider.y + 8)).toBe("slider");
    expect(layout.caption.y + layout.caption.h).toBeLessThanOrEqual(layout.play.y);
    expect(transportControl(layout, 4, layout.bar.y + 4)).toBe("bar");
    expect(transportControl(layout, 4, layout.bar.y - 1)).toBeNull();
  });
  it("maps the thumb from the first action to the last", () => {
    const slider = layoutReplayTransport(1200, 800).slider;
    expect(sequenceFromSlider(slider.x, slider, 10)).toBe(0);
    expect(sequenceFromSlider(slider.x + slider.w, slider, 10)).toBe(10);
    for (const sequence of [0, 1, 5, 10]) {
      expect(sequenceFromSlider(thumbCenter(sequence, slider, 10), slider, 10)).toBe(sequence);
    }
    expect(sequenceFromSlider(slider.x + slider.w / 2, slider, 0)).toBe(0);
  });
});
