import { describe, expect, it } from "vitest";
import type { PublicCard } from "@b5/rules-api";
import { matchCardFace, ownerFaceFromPublic } from "./public-card-face";

describe("ownerFaceFromPublic", () => {
  const publicState = { ownerSeat: "seat-1", controllerSeat: "seat-1", zone: "agenda", rotated: false,
    neutralized: false, normalDamage: 0, severeDamage: 0, hidden: false } as const;
  it("uses the Intrigue subtype only for the conflict face of Forced Impairment", () => {
    const card: PublicCard = { ...publicState, zone: "support", viewRef: "forced", definitionId: "owner:543",
      name: "Forced Impairment", primaryType: "conflict", marks: {} };
    const printed = { ...ownerFaceFromPublic(card), subtype: "Intrigue", imageFile: "forced_impairment.webp" };
    expect(matchCardFace(card, [printed])).toMatchObject({ primaryType: "Conflict", subtype: "Intrigue" });
    expect(matchCardFace({ ...card, primaryType: "enhancement" }, [printed])).toMatchObject({
      primaryType: "Enhancement", subtype: "", imageFile: printed.imageFile,
    });
  });
  it("keeps Thought Police outcome bookkeeping out of the printed rules without changing game state", () => {
    const card={...publicState,viewRef:"thought-police",name:"Thought Police",primaryType:"agenda",marks:{},text:"Whenever an opponent loses an opposable conflict, gain +1 power if qualified.",
      effectCounters:{"outcome:conflict-3057":1,"outcome:conflict-5393":1,readyControl:9,councilYes:2,"won:conflict-42":1}} as PublicCard;
    const before=structuredClone(card);
    expect(ownerFaceFromPublic(card).rulesText).toBe(card.text);
    expect(matchCardFace(card,[ownerFaceFromPublic(card)]).rulesText).toBe(card.text);
    expect(card).toEqual(before);
  });
  it("retains real card tokens while excluding unknown implementation counters", () => {
    const card={...publicState,viewRef:"tokens",primaryType:"aftermath",marks:{},text:"Printed rules.",effectCounters:{probe:5,empathy:2,unity:1,pawn:1,"bio-weapon":3,"psi-win":2,dreaming:4,futureInternalGuard:7}} as PublicCard;
    const text=ownerFaceFromPublic(card).rulesText;
    for(const label of ["Probe tokens: 5","Empathy tokens: 2","Unity tokens: 1","Pawn tokens: 1","Bio-weapon tokens: 3","Psi-win tokens: 2","Dreaming tokens: 4"])expect(text).toContain(label);
    expect(text).not.toMatch(/futureInternalGuard/i);
    expect(ownerFaceFromPublic({...card,hidden:true}).rulesText).not.toContain("tokens:");
    expect(ownerFaceFromPublic(card).unityTokens).toBe(1);
    expect(ownerFaceFromPublic({...card,rotated:true,effectCounters:{unity:4}}).unityTokens).toBe(4);
    expect(ownerFaceFromPublic({...card,effectCounters:{unity:0}}).unityTokens).toBe(0);
    expect(ownerFaceFromPublic({...card,hidden:true}).unityTokens).toBeUndefined();
  });
  it("keeps a generated token to four short lines without printing source activation, victory rules or live status", () => {
    const text = "Initiated by The Secret Masters.\nTarget: Na'Toth.\nSupport: Intrigue or Psi.\nOpposition: Diplomacy or Intrigue or Leadership.\nRotate to initiate a conflict. If successful, place a Pawn token. If you have at least 15 power, score a Major Victory.\nThis temporary token disappears when resolved.\n\nConflict status\nSupport 7 · Opposition 4";
    const card = { viewRef: "conflict-token:pawn", primaryType: "conflict", marks: {}, text,
      conflictToken: { conflictId: "pawn", type: "Intrigue and Psi", participationAbilities: ["intrigue", "psi"], oppositionAbilities: ["diplomacy", "intrigue", "leadership"] } } as PublicCard;
    const face = ownerFaceFromPublic(card);
    expect(face.rulesText).toBe("Target: Na'Toth.\nSupport: Intrigue or Psi.\nOppose: Diplomacy or Intrigue or Leadership.\nWin: place a Pawn on the target.");
    expect(face.readableText).toBe(text);
  });
  it.each([true, false])("uses public source artwork for a generated token (source ID present: %s), preserving conflict text and type", explicit => {
    const token = { viewRef: "conflict-token:pawn", name: "The Secret Masters", primaryType: "conflict", hidden: false, marks: {},
      text: "Initiated by The Secret Masters.\nSupport: Intrigue or Psi.\nPlace a Pawn token.",
      conflictToken: { conflictId: "pawn", type: "Intrigue and Psi", participationAbilities: ["intrigue", "psi"], oppositionAbilities: ["psi"],
        ...(explicit ? { sourceDefinitionId: "owner:1508" } : {}) } } as PublicCard;
    const source = { ...ownerFaceFromPublic(token), id: "printing-1508", definitionIds: ["owner:1508"], name: "The Secret Masters",
      primaryType: "Agenda", subtype: "Major", race: "Drakh", imageFile: "the_secret_masters.webp", boldText: "Major Agenda.", flavorText: "Source flavor." };
    expect(matchCardFace(token, [source])).toMatchObject({ name: "The Secret Masters", primaryType: "Conflict", subtype: "Intrigue and Psi",
      race: null, imageFile: "the_secret_masters.webp", rulesText: "Support: Intrigue or Psi.\nOppose: Psi.\nWin: place a Pawn on the target.", boldText: "Temporary conflict token.", flavorText: "", readableText: token.text });
    expect(matchCardFace({ ...token, hidden: true }, [source]).imageFile).toBeNull();
    expect(matchCardFace({ ...token, text: "Generated conflict.", conflictToken: { ...token.conflictToken!, sourceDefinitionId: undefined } }, [source]).imageFile).toBeNull();
  });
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

it("shows Sanctuary tokens on the public host while filtering internal reaction counters",()=>{const card={viewRef:"warded-ambassador",name:"Ambassador",primaryType:"character",ownerSeat:"human",controllerSeat:"human",zone:"innerCircle",rotated:false,neutralized:false,normalDamage:0,severeDamage:0,hidden:false,printedCost:null,marks:{},text:"Printed rules.",effectCounters:{sanctuary:7,"rose:resolved-conflict":1}} as PublicCard;expect(ownerFaceFromPublic(card).rulesText).toContain("Sanctuary tokens: 7");expect(ownerFaceFromPublic(card).rulesText).not.toContain("rose:");expect(ownerFaceFromPublic({...card,hidden:true}).rulesText).not.toContain("Sanctuary");});
