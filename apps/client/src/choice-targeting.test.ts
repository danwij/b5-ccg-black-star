import { describe, expect, it } from "vitest";
import { cardOptions, nonCardOptions, optionViewRef } from "./choice-targeting";

describe("choice targeting", () => {
  it("maps card-bearing option ids to view refs", () => {
    expect(optionViewRef("sponsor:abc")).toBe("abc");
    expect(optionViewRef("play:xyz")).toBe("xyz");
    expect(optionViewRef("pass")).toBeNull();
  });

  it("highlights the source card of participation and attack actions", () => {
    expect(optionViewRef("support:londo:conflict-1")).toBe("londo");
    expect(optionViewRef("oppose:londo:conflict-1")).toBe("londo");
    expect(optionViewRef("attack:londo:enemy:conflict-1")).toBe("londo");
  });

  it("splits card vs chrome options", () => {
    const decision = {
      decisionId: "d1",
      kind: "action",
      optional: false,
      prompt: "Act",
      min: 1,
      max: 1,
      chooserSeat: "seat-1",
      options: [
        { id: "pass", label: "Pass" },
        { id: "play:card-1", label: "Play Windfall" },
        { id: "sponsor:card-2", label: "Sponsor Diplomat" },
      ],
    };
    expect(cardOptions(decision)).toEqual([
      { optionId: "play:card-1", viewRef: "card-1", label: "Play Windfall" },
      { optionId: "sponsor:card-2", viewRef: "card-2", label: "Sponsor Diplomat" },
    ]);
    expect(nonCardOptions(decision)).toEqual([{ id: "pass", label: "Pass" }]);
  });
});
