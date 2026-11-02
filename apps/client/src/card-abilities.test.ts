import { describe, expect, it } from "vitest";
import { visibleCardAbilities } from "./card-abilities";
import { ownerFaceFromPublic } from "./public-card-face";
import type { PublicCard } from "@b5/rules-api";

describe("visible card stats", () => {
  it.each(["Character", "Location", "Fleet"])("keeps nonzero %s stats and omits zero or absent values", primaryType => {
    expect(visibleCardAbilities(primaryType, { diplomacy: 0, intrigue: undefined, military: 5, leadership: 2 }))
      .toEqual({ military: 5, leadership: 2 });
    expect(visibleCardAbilities(primaryType, { military: 0 })).toEqual({});
  });
  it.each(["Event", "Conflict", "Agenda", "Enhancement", "Group", "Aftermath", "Contingency"])("hides stats on %s even when supplied", primaryType => {
    expect(visibleCardAbilities(primaryType, { military: 5, diplomacy: 0 })).toEqual({});
    const face = ownerFaceFromPublic({ viewRef: "card", primaryType: primaryType.toLowerCase(), marks: {}, abilities: { military: 5, diplomacy: 0 } } as PublicCard);
    expect(face.abilities).toEqual({});
  });
  it("omits zero projected stats without changing the authoritative values", () => {
    const card = { viewRef: "card", primaryType: "character", marks: {}, abilities: { diplomacy: 0, intrigue: 3 } } as PublicCard;
    expect(ownerFaceFromPublic(card).abilities).toEqual({ intrigue: 3 });
    expect(card.abilities?.diplomacy).toBe(0);
  });
});
