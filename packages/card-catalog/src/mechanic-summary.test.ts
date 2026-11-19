import { describe, expect, it, vi } from "vitest";
import * as cards from "./cards";
import { ownerPoolEnabled } from "./owner-pool-catalog";
import { summarizeMechanic } from "./mechanic-summary";

describe("mechanic summary", () => {
  it("describes an enabled published event", () => {
    const summary = summarizeMechanic("published.dust");
    expect(summary.found).toBe(true);
    expect(summary.playableDefinitionId).toBe("published.dust");
    expect(summary.coverage).toBe("enabled");
    expect(summary.behaviorId).toBe("event.dust");
    expect(summary.placeable).toBe(true);
    expect(summary.canEnterPlay).toBe(false);
    expect(summary.fields).toEqual(
      expect.arrayContaining([
        { label: "event influenceCost", value: "10" },
        { label: "event target", value: "controlled-character" },
        { label: "event ops", value: "dustBoost" },
      ]),
    );
  });

  it("resolves an overlay-linked owner printing to the published definition", () => {
    const summary = summarizeMechanic("owner:422");
    expect(summary.found).toBe(true);
    expect(summary.playableDefinitionId).toBe("published.dust");
    expect(summary.coverage).toBe("enabled");
    expect(summary.behaviorId).toBe("event.dust");
    expect(summary.placeable).toBe(true);
    expect(summary.coverageNote).toMatch(/reviewed errata overlay/i);
  });

  it("keeps a blocked card inspectable and unplaceable", () => {
    const reviewed=cards.getCard("owner:1148")!;
    const blocked={...structuredClone(reviewed),id:"fixture.unreviewed-summary-group",
      coverageByRuleset:{...reviewed.coverageByRuleset,"published-original-v1":"blocked" as const},coverageNote:"Blocked: explicitly unreviewed test definition."};
    const original=cards.getCard;
    const lookup=vi.spyOn(cards,"getCard").mockImplementation(id=>id===blocked.id?blocked:original(id));
    try {
      const summary=summarizeMechanic(blocked.id);
      expect(summary.found).toBe(true);
      expect(summary.coverage).toBe("blocked");
      expect(summary.placeable).toBe(false);
      expect(summary.coverageNote.length).toBeGreaterThan(0);
      expect(summary.placeableReason).toBe(summary.coverageNote);
      lookup.mockImplementation(id=>id===blocked.id?{...blocked,coverageByRuleset:{...blocked.coverageByRuleset,"published-original-v1":"enabled"}}:original(id));
      expect(summarizeMechanic(blocked.id).placeable).toBe(true);
    } finally {lookup.mockRestore();}
  });

  it("treats an enabled body with no behavior id as placeable", () => {
    const vanilla = ownerPoolEnabled().find(
      (card) => card.primaryType === "character" && !card.behaviorRefsByRuleset["published-original-v1"],
    );
    expect(vanilla).toBeTruthy();
    const summary = summarizeMechanic(vanilla!.id);
    expect(summary.placeable).toBe(true);
    expect(summary.behaviorId).toBeNull();
    expect(summary.canEnterPlay).toBe(true);
    expect(summary.fields.some((field) => field.label === "body")).toBe(true);
  });
});
