import { describe, expect, it } from "vitest";
import type { PublicCard } from "@b5/rules-api";
import { addedCardText } from "./added-card-text";
import { matchCardFace, ownerFaceFromPublic } from "./public-card-face";
import { savedBoard, savedValue } from "./recordings/saved-board";

describe("card text for what happened to a card in this game", () => {
  it.each([
    ["win-win-chaos", "owner:1694", "Chaos tokens: 1"],
    ["blood-oath", "owner:150", "Strife when attacking: Human"],
    ["government-opposition", "owner:598", "Chosen race: Narn"],
    ["protection", "owner:1088", "\nProtects: Fixture Human Ambassador"],
    ["xenophobia", "fixture.human.ambassador", "Acquired text: Nightwatch"],
    ["bio-weapon", "fixture.human.cruiser", "Bio-weapon tokens: 1"],
    ["probe-tokens", "owner:1136", "Probe tokens: 5"],
  ])("%s", (board, definitionId, text) => {
    const faces = savedBoard(board).cards.filter(card => card.definitionId === definitionId).map(card => ownerFaceFromPublic(card).rulesText);
    expect(faces.filter(rules => rules?.includes(text))).toHaveLength(1);
  });
});

describe("text that another card grants", () => {
  const cards = savedValue<Array<{ name: string; printedTraits: string; added: string | null; card: PublicCard }>>("granted-text-cards");
  it.each(cards)("$name", ({ card, printedTraits, added }) => {
    const printed = { ...ownerFaceFromPublic(card), boldText: printedTraits };
    expect(matchCardFace(card, [printed]).rulesText!.split("\nAdded text: ")[1]).toBe(added ? `${added}.` : undefined);
  });

  it("uses live traits over stale acquired text, deduplicates compound printings and omits query aliases", () => {
    const card = { hidden: false, effectiveTraits: ["Drakh Ambassador.", "Drakh Ambassador's Assistant", "Ambassador's Assistant", "ISA", "ISA"], acquiredTraits: ["Nightwatch"] } as PublicCard;
    expect(addedCardText(card, "Drakh Ambassador.")).toBe("\nAdded text: Drakh Ambassador's Assistant. ISA.");
    expect(addedCardText({ ...card, hidden: true }, "")).toBe("");
    expect(addedCardText({ acquiredTraits: ["Nightwatch"] } as PublicCard, "")).toBe("\nAdded text: Nightwatch.");
  });

  it("keeps current grants with a legacy catalog-text fallback", () => {
    const card = {viewRef: "legacy", definitionId: "legacy", primaryType: "character", marks: {}, effectiveTraits: ["Mercenary"]} as PublicCard;
    const printed = { ...ownerFaceFromPublic(card), rulesText: "Original rules.", boldText: "" };
    expect(matchCardFace(card, [printed]).rulesText).toBe("Original rules.\nAdded text: Mercenary.");
    expect(matchCardFace({ ...card, hidden: true }, [printed]).rulesText).not.toContain("Mercenary");
  });
});
