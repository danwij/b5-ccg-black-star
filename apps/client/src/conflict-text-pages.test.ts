import { expect, it } from "vitest";
import { conflictTextPages } from "./conflict-text-pages";

it("keeps all dense conflict details readable within each panel page", () => {
  const text = ["Trade Pact", "Started by a faction with a long name", "Support 20 · Opposition 12",
    ...Array.from({ length: 12 }, (_, i) => `Participant${i} supports a faction (4)`), "X".repeat(120)].join("\n");
  const pages = conflictTextPages(text, 100, value => value.length * 5);
  expect(pages.length).toBeGreaterThan(1);
  for (const page of pages) {
    expect(page.split("\n").length).toBeLessThanOrEqual(4);
    expect(page.split("\n").every(line => line.length * 5 <= 100)).toBe(true);
  }
  expect(pages.join(" ").replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
});
