import { describe, expect, it } from "vitest";
import type { PublicCard } from "@b5/rules-api";
import { matchCardFace, ownerFaceFromPublic } from "./public-card-face";
import { addedCardText } from "./added-card-text";
import { setup, HUMAN, NARN, injectCard, must, chooseAction, ability } from "../../../packages/rules-fixtures/src/drakh-completion-five-fixtures";
import { homeSetup, enterHome } from "../../../packages/rules-fixtures/src/home-assistant-fixtures";
import { nightwatchSetup, xenophobia, newtonAttack, play } from "../../../packages/rules-fixtures/src/nightwatch-five-fixtures";
import type { Engine } from "@b5/engine-kernel";
import { lockSetup, sponsorLock } from "../../../packages/rules-fixtures/src/conditional-locks-five-fixtures";
import { corpsSetup } from "../../../packages/rules-fixtures/src/corps-combat-fixtures";
import { isaPolicySetup, sponsorIsa } from "../../../packages/rules-fixtures/src/isa-policy-card-fixtures";

function face(engine: Engine, id: string, viewer = HUMAN) {
  const view = engine.project(viewer);
  const card = [...view.cards, ...view.hand].find(card => card.viewRef === id)!;
  expect(card).toBeDefined();
  const definition = engine["deps"].catalog.get(card.definitionId!)!;
  const printed = { ...ownerFaceFromPublic(card), boldText: definition.boldTraits.join(" "), rulesText: definition.printedText };
  return matchCardFace(card, [printed]);
}

describe("Live granted card text", () => {
  it("Drakh Entire shows the real assistant role and enables native assistance", () => {
    const s = setup(), assistant = injectCard(s.engine, HUMAN, s.catalog.get("owner:1252")!, "support");
    assistant.marks = {};
    expect(face(s.engine, assistant.id).rulesText).toContain("Added text: Drakh Ambassador's Assistant.");
    expect(face(s.engine, s.ambassador.id).rulesText).not.toContain("Added text: Drakh Ambassador's Assistant");
    const before = ability(s, s.ambassador, "diplomacy");
    must(chooseAction(s.engine, HUMAN, `assist:${assistant.id}:abilities`));
    expect(ability(s, s.ambassador, "diplomacy")).toBe(before + 1);
    s.engine.restore(JSON.parse(JSON.stringify(s.engine.snapshot())));
    expect(face(s.engine, assistant.id).rulesText).toContain("Added text: Drakh Ambassador's Assistant.");
    s.engine.state.instances[s.subject.id].suppressed = true;
    expect(face(s.engine, assistant.id).rulesText).not.toContain("Added text: Drakh Ambassador's Assistant");
  });

  for (const id of ["owner:104", "owner:467", "owner:1181", "owner:1255"]) {
    it(`${id}: paid home-assistant attachment shows and removes its actual bestowed text`, () => {
      const s = homeSetup(id);
      enterHome(s);
      const trait = s.engine["behavior"](s.subject)!.enhancement!.hostBoldTraits![0];
      expect(face(s.engine, s.host.id).rulesText).toContain(`Added text: ${trait}.`);
      s.subject.suppressed = true;
      expect(face(s.engine, s.host.id).rulesText).not.toContain(`Added text: ${trait}`);
      s.subject.suppressed = false;
      expect(face(s.engine, s.host.id).rulesText).toContain(`Added text: ${trait}.`);
      s.engine["removeInstance"](s.subject, "discard");
      expect(face(s.engine, s.host.id).rulesText).not.toContain(`Added text: ${trait}`);
    });
  }

  it.each(["xenophobia", "newton"])("%s: a native permanent Nightwatch grant is visible after its source leaves", kind => {
    const s = nightwatchSetup(kind === "xenophobia" ? "owner:1709" : "owner:994");
    if (kind === "xenophobia") xenophobia(s);
    else { newtonAttack(s); must(play(s.engine, HUMAN, `reveal:${s.subject.id}`)); }
    expect(s.subject.zone).toBe("discard");
    expect(face(s.engine, s.host.id).rulesText).toMatch(/Added text:.*Nightwatch\./);
    expect(face(s.engine, s.host.id, NARN).rulesText).toMatch(/Added text:.*Nightwatch\./);
  });

  it("Greed's Mercenary text follows its native attachment and source blanking", () => {
    const s = lockSetup("owner:601");
    sponsorLock(s);
    expect(face(s.engine, s.target.id).rulesText).toContain("Added text: Mercenary.");
    s.subject.suppressed = true;
    expect(face(s.engine, s.target.id).rulesText).not.toContain("Added text: Mercenary");
  });

  it("Join the Corps exposes the host's bestowed Psi Corps identity", () => {
    const s = corpsSetup();
    expect(face(s.engine, s.host.id).rulesText).toContain("Added text: Psi Corps.");
    s.subject.suppressed = true;
    expect(face(s.engine, s.host.id).rulesText).not.toContain("Added text: Psi Corps");
  });

  it("The Rangers shows ISA on eligible cards in hand as well as in play", () => {
    const s = isaPolicySetup("owner:1505");
    const definition = { ...s.catalog.get("fixture.human.diplomat")!, id: "fixture.grant-ranger", identityKey: "fixture.grant-ranger", boldTraits: ["Ranger."] };
    s.catalog.set(definition.id, definition);
    const ranger = injectCard(s.engine, HUMAN, definition, "hand");
    sponsorIsa(s);
    expect(face(s.engine, ranger.id).rulesText).toContain("Added text: ISA.");
    s.engine["enterPlay"](ranger, "support", HUMAN, "returnToPlay");
    expect(face(s.engine, ranger.id).rulesText).toContain("Added text: ISA.");
    s.subject.suppressed = true;
    expect(face(s.engine, ranger.id).rulesText).not.toContain("Added text: ISA");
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
