import { describe, expect, it } from "vitest";
import type { PublicCard } from "@b5/rules-api";
import { matchCardFace, ownerFaceFromPublic } from "./public-card-face";

describe("ownerFaceFromPublic", () => {
  it("renders current Shadow marks rather than restoring purged marks from the catalog", () => {
    const card = { viewRef: "drakh", definitionId: "owner:286", name: "Councilor La'shan", primaryType: "character", marks: {shadow: 1}, hidden: false } as PublicCard;
    const source = { ...ownerFaceFromPublic(card), marks: {shadow: 2} };
    expect(matchCardFace(card, [source]).marks.shadow).toBe(1);
    expect(matchCardFace({...card, marks: {}}, [source]).marks.shadow).toBeUndefined();
  });
  it("resolves exact printing aliases without replacing effective card text or exposing hidden art", () => {
    const card = { viewRef: "visible", definitionId: "published.sinclair", name: "Sinclair", primaryType: "character", marks: {}, text: "Effective rules", abilities: { diplomacy: 7 }, hidden: false } as PublicCard;
    const source = { ...ownerFaceFromPublic(card), id: "owner:731", definitionIds: ["published.sinclair"], printingId: 731, imageFile: "sinclair.webp", rulesText: "Old text", boldText: "Starting Ambassador.", flavorText: "A printed quotation.", subtype: "Ambassador", race: "Human", edition: "Premier" };
    const face = matchCardFace(card, [source]);
    expect(face.imageFile).toBe("sinclair.webp"); expect(face.printingId).toBe(731);
    expect(face.rulesText).toBe("Effective rules"); expect(face.abilities.diplomacy).toBe(7);
    expect(face).toMatchObject({ boldText: source.boldText, flavorText: source.flavorText, subtype: "Ambassador", race: "Human", frameFile: "human.jpg", edition: "Premier" });
    expect(matchCardFace({ ...card, hidden: true }, [source]).flavorText).toBe("");
    expect(matchCardFace({ ...card, hidden: true }, [source]).imageFile).toBeNull();
    expect(matchCardFace({ ...card, definitionId: "unrelated" }, [source]).imageFile).toBeNull();
  });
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
