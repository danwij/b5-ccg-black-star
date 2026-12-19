import { describe, expect, it } from "vitest";
import { chatBubbleRect, tableChatLayout, wrapChatText, type ChatRect } from "./table-chat-layout";

const inside = (rect: ChatRect, w: number, h: number) => rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= w + 0.001 && rect.y + rect.h <= h + 0.001;
const overlap = (a: ChatRect, b: ChatRect) => a.x < b.x + b.w - 0.001 && b.x < a.x + a.w - 0.001 && a.y < b.y + b.h - 0.001 && b.y < a.y + a.h - 0.001;

describe("table chat layout", () => {
  // Desktop, phone portrait, phone portrait with the keyboard open, phone landscape.
  const viewports = [[1280, 800], [375, 812], [375, 420], [812, 375]] as const;

  it.each(viewports)("keeps every control inside the panel and the panel inside %ix%i", (width, height) => {
    for (const inCall of [false, true]) {
      const layout = tableChatLayout(width, height, 44, inCall), { panel } = layout;
      expect(panel.y).toBeGreaterThanOrEqual(44);
      expect(panel.x + panel.w).toBeLessThanOrEqual(width);
      expect(panel.y + panel.h).toBeLessThanOrEqual(height);
      const parts = [layout.close, layout.roster, layout.messages, layout.notice, layout.compose, layout.send, ...layout.callButtons.map(button => button.rect)];
      for (const part of parts) expect(inside(part, panel.w, panel.h)).toBe(true);
      // The stacked rows never cover each other.
      const rows = [layout.roster, layout.messages, layout.notice, layout.compose];
      for (let a = 0; a < rows.length; a++) for (let b = a + 1; b < rows.length; b++) expect(overlap(rows[a], rows[b])).toBe(false);
      expect(overlap(layout.compose, layout.send)).toBe(false);
      // Call controls live in the header: clear of the title, the close button and each other.
      const icons = layout.callButtons.map(button => button.rect);
      for (const [index, icon] of icons.entries()) {
        expect(icon.y + icon.h).toBeLessThanOrEqual(layout.roster.y);
        expect(icon.x).toBeGreaterThanOrEqual(110);
        expect(overlap(icon, layout.close)).toBe(false);
        if (index) expect(overlap(icons[index - 1], icon)).toBe(false);
      }
      // There is room to read at least a few lines.
      expect(layout.messages.h).toBeGreaterThanOrEqual(98);
    }
  });

  it.each(viewports)("keeps the pending decision reachable at %ix%i", (width, height) => {
    const { returnToDecision, panel, recipient, messages, compose } = tableChatLayout(width, height, 78, true, true);
    expect(Boolean(returnToDecision)).toBe(width < 1040);
    if (returnToDecision) {
      expect(inside(returnToDecision, panel.w, panel.h)).toBe(true);
      expect(returnToDecision.h).toBeGreaterThanOrEqual(44);
      for (const control of [messages, recipient, compose]) expect(overlap(control, returnToDecision)).toBe(false);
    }
  });

  it("offers Join before the call and microphone, sound and leave during it, each a usable target", () => {
    expect(tableChatLayout(375, 812, 44, false).callButtons.map(button => button.id)).toEqual(["join"]);
    const buttons = tableChatLayout(375, 812, 44, true).callButtons;
    expect(buttons.map(button => button.id)).toEqual(["mic", "sound", "leave"]);
    for (const button of buttons) {
      expect(button.rect.w).toBeGreaterThanOrEqual(40);
      expect(button.rect.h).toBeGreaterThanOrEqual(44);
    }
    // Leaving sits next to the close button, furthest from the title.
    expect(buttons[2].rect.x).toBeGreaterThan(buttons[0].rect.x);
  });

  it("gives the call controls no row of their own, so messages start right under the roster line", () => {
    for (const inCall of [false, true]) {
      const layout = tableChatLayout(1280, 800, 44, inCall);
      expect(layout.roster.y).toBe(44);
      expect(layout.messages.y).toBe(layout.roster.y + layout.roster.h + 4);
    }
  });

  it("is narrower than a desktop table and full width on a phone", () => {
    expect(tableChatLayout(1280, 800, 44, false).panel).toEqual({ x: 912, y: 352, w: 360, h: 440 });
    expect(tableChatLayout(375, 812, 44, false).panel.w).toBe(359);
  });
});

describe("chat bubble", () => {
  it.each([[1280, 800], [375, 812], [812, 375]] as const)("is a touch-sized button in the bottom right corner at %ix%i, and the panel opens over it", (width, height) => {
    const bubble = chatBubbleRect(width, height), { panel } = tableChatLayout(width, height, 78, false);
    expect(inside(bubble, width, height)).toBe(true);
    expect(Math.min(bubble.w, bubble.h)).toBeGreaterThanOrEqual(44);
    expect(bubble.x).toBeGreaterThan(width / 2); expect(bubble.y).toBeGreaterThan(height / 2);
    expect(overlap(bubble, panel)).toBe(true);
  });

  it("waits above the table's bottom bar on a small screen, and in the corner on a large one", () => {
    for (const [width, height] of [[375, 812], [800, 900]] as const) { const bubble = chatBubbleRect(width, height); expect(bubble.y + bubble.h).toBeLessThanOrEqual(height - 52); }
    expect(chatBubbleRect(1280, 800)).toEqual({ x: 1212, y: 732, w: 56, h: 56 });
  });
});

describe("chat text wrapping", () => {
  const measure = (text: string) => text.length * 10;

  it("wraps on spaces and never exceeds the width", () => {
    const lines = wrapChatText(measure, "Bo: will you support my vote this turn", 120);
    expect(lines).toEqual(["Bo: will you", "support my", "vote this", "turn"]);
    for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(120);
  });

  it("splits a word that is longer than a whole line instead of overflowing", () => {
    const lines = wrapChatText(measure, "see aaaaaaaaaaaaaaaaaaaaaaaaa ok", 100);
    expect(lines).toEqual(["see", "aaaaaaaaaa", "aaaaaaaaaa", "aaaaa ok"]);
    for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(100);
  });

  it("returns one empty line for empty text so a row still has height", () => {
    expect(wrapChatText(measure, "   ", 100)).toEqual([""]);
  });
});
