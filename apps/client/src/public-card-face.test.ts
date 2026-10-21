import { describe, expect, it } from "vitest";
import type { PublicCard } from "@b5/rules-api";
import { ownerFaceFromPublic } from "./public-card-face";

describe("ownerFaceFromPublic", () => {
  it("builds a composeable face from a projected hand card", () => {
    const card = {
      viewRef: "inst-1",
      definitionId: "fixture.human.ambassador",
      name: "Fixture Human Ambassador",
      primaryType: "character",
      ownerSeat: "seat-1",
      controllerSeat: "seat-1",
      zone: "hand",
      rotated: false,
      neutralized: false,
      normalDamage: 0,
      severeDamage: 0,
      marks: {},
      hidden: false,
      abilities: { diplomacy: 1, intrigue: 1, leadership: 1 },
      printedCost: null,
      text: "Starting ambassador.",
    } as PublicCard;
    const face = ownerFaceFromPublic(card, "Human");
    expect(face.name).toBe("Fixture Human Ambassador");
    expect(face.primaryType).toBe("Character");
    expect(face.race).toBe("Human");
    expect(face.frameFile).toBe("human.jpg");
    expect(face.abilities.diplomacy).toBe(1);
    expect(face.imageFile).toBeNull();
  });
  it("shows the authoritative public construction token count",()=>{ const card={viewRef:"tokens",name:"General Hague",primaryType:"character",marks:{},text:"Printed rules.",constructionTokens:3} as PublicCard;expect(ownerFaceFromPublic(card).rulesText).toContain("Construction tokens: 3");expect(ownerFaceFromPublic({...card,constructionTokens:undefined}).rulesText).not.toContain("Construction tokens"); });

});
