import { describe, expect, it } from "vitest";
import { layoutReplayTransport, replayTransportHeight, sequenceFromSlider, thumbCenter, transportControl } from "./replay-transport";

describe("replay film bar", () => {
  it.each([[1200,800],[320,568],[390,844],[568,320],[844,390],[768,1024],[1024,768]])("pins separate touch targets to the bottom at %s by %s", (width, height) => {
    const layout = layoutReplayTransport(width, height);
    expect(layout.bar.y + layout.bar.h).toBe(height);
    expect(layout.bar.h).toBe(replayTransportHeight(width));
    for (const control of [layout.back, layout.perspective, layout.export, layout.play, layout.previous, layout.next, layout.slider]) {
      expect(control.w).toBeGreaterThanOrEqual(44);
      expect(control.h).toBeGreaterThanOrEqual(44);
      expect(control.x).toBeGreaterThanOrEqual(0);
      expect(control.x + control.w).toBeLessThanOrEqual(width);
      expect(control.y + control.h).toBeLessThanOrEqual(height);
    }
    const controls = [layout.back,layout.perspective,layout.export,layout.play,layout.previous,layout.next,layout.slider];
    expect(layout.back).toEqual({x:12,y:12,w:width < 480 ? 76 : 104,h:48});
    expect(transportControl(layout, 20, 20)).toBe("archive");
    expect(transportControl(layout, layout.perspective.x + 4, layout.perspective.y + 4)).toBe("perspective");
    expect(transportControl(layout, layout.export.x + 4, layout.export.y + 4)).toBe("export");
    for (let i=0;i<controls.length;i++) for (const b of controls.slice(i+1)) {
      const a=controls[i]; expect(a.x+a.w<=b.x || b.x+b.w<=a.x || a.y+a.h<=b.y || b.y+b.h<=a.y).toBe(true);
    }
    expect(transportControl(layout, layout.play.x + 4, layout.play.y + 4)).toBe("play");
    expect(transportControl(layout, layout.previous.x + 4, layout.previous.y + 4)).toBe("step-previous");
    expect(transportControl(layout, layout.next.x + 4, layout.next.y + 4)).toBe("step-next");
    expect(transportControl(layout, layout.slider.x + layout.slider.w / 2, layout.slider.y + 8)).toBe("slider");
    expect(layout.caption.y + layout.caption.h).toBeLessThanOrEqual(layout.play.y);
    expect(transportControl(layout, 4, layout.bar.y + 4)).toBe("bar");
    expect(transportControl(layout, 4, layout.bar.y - 1)).toBeNull();
  });
  it("preserves the desktop film bar geometry",()=>{
    expect(layoutReplayTransport(1280,800)).toMatchObject({bar:{y:700,h:100},play:{x:12,y:740,w:104,h:48},previous:{x:124,w:92},next:{x:1176,w:92},slider:{x:224,y:740,w:944,h:48}});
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
