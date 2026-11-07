import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadOwnerCards } from "./owner-collection";
import { buildOwnerPool } from "./owner-pool";
import { OWNER_POOL } from "./owner-pool-catalog";

// Owner-approved full-scan transcription audit, 6 November 2026.
const behaviorCases = [
  [138, "Black Omega Fighters", "Psi Corps Fleet.", "Psi Corps Fleet.", "fleet.black-omega-fighters"],
  [140, "Black Omega Squadron", "Psi Corps Enhancement.", "Psi Corps Enhancement.", "enhancement.black-omega-squadron"],
  [156, "Body Armor", "Armor.", "Armor.", "enhancement.armor-1"],
  [437, "Elite Black Omega", "Psi Corps Fleet.", "Psi Corps Fleet.", "fleet.elite-black-omega"],
  [441, "Elric", "Technomage.", "Techno-mage.", "character.elric"],
  [967, "Napar'ishu", "Drakh Ambassador's Assistant.", "Drakh Ambassador's Assistant.", "character.naparishu"],
  [1007, "Nobody Can Stop Us", "Psi Corps Agenda.", "Psi Corps Agenda.", "agenda.nobody-can-stop-us"],
  [1152, "Psi Corps Intelligence", "Psi Corps Group.", "Psi Corps Group.", "group.psi-corps-intelligence"],
  [1235, "Reprogramming Team", "Psi Corps Group.", "Psi Corps Group.", "group.reprogramming-team"],
  [1454, "Techno-mage", "Techno-mage.", "Techno-mage.", "character.techno-mage"],
  [1461, "Telepath Recruiters", "Psi Corps Group.", "Psi Corps Group.", "group.telepath-recruiters"],
  [1476, "The Badge & The Gloves", "Psi Corps Enhancement.", "Psi Corps Enhancement.", "enhancement.badge-gloves"],
  [1480, "The Corps Is Mother", "Psi Corps Agenda.", "Psi Corps Agenda.", "agenda.the-corps-is-mother"],
  [1481, "The Corps is Father", "Psi Corps Enhancement.", "Psi Corps Enhancement.", "enhancement.the-corps-is-father"],
] as const;
const traitCases = [
  [137, "Psi Corps Fleet."],
  [138, "Psi Corps Fleet."],
  [140, "Psi Corps Enhancement."],
  [156, "Armor."],
  [219, "Centauri Homeworld."],
  [416, "Member of the Kha'Ri."],
  [421, "Grey Council Member. Worker Caste."],
  [427, "Human Homeworld."],
  [437, "Psi Corps Fleet."],
  [441, "Technomage."],
  [488, "Ranger Agenda."],
  [616, "Ranger Agenda."],
  [671, "ISA."],
  [878, "Psi Corps Enhancement."],
  [906, "Minbari Homeworld."],
  [921, "Centauri Prime Minister."],
  [967, "Drakh Ambassador's Assistant."],
  [973, "Narn Homeworld."],
  [995, "Pak'ma'ra."],
  [1007, "Psi Corps Agenda."],
  [1152, "Psi Corps Group."],
  [1235, "Psi Corps Group."],
  [1259, "Soul Hunter."],
  [1379, "Soul Hunter."],
  [1440, "Psi Corps Location."],
  [1454, "Techno-mage."],
  [1461, "Psi Corps Group."],
  [1476, "Psi Corps Enhancement."],
  [1480, "Psi Corps Agenda."],
  [1481, "Psi Corps Enhancement."],
  [1666, "Psi Corps Enhancement."],
] as const;
const faces = loadOwnerCards(join(process.cwd(), "data.sqlite"), join(process.cwd(), "card_images"));
const ruleset = "published-original-v1";

describe("reviewed split subtitles", () => {
  it.each(behaviorCases)("%s %s retains its reviewed behavior in either field layout", (id, name, trait, legacyPrefix, behavior) => {
    const face = faces.find(card => card.printingId === id)!;
    expect(face.name).toBe(name);
    expect(face.boldText).toBe(trait);
    expect(face.rulesText.startsWith(legacyPrefix)).toBe(false);
    for (const candidate of [face, { ...face, boldText: "", rulesText: `${legacyPrefix} ${face.rulesText}` }]) {
      const card = buildOwnerPool([candidate]).definitions[0];
      expect(card.behaviorRefsByRuleset[ruleset]).toBe(behavior);
      expect(card.coverageByRuleset[ruleset]).toBe("enabled");
    }
    const generated = OWNER_POOL.find(card => card.id === face.id)!;
    expect(generated.behaviorRefsByRuleset[ruleset]).toBe(behavior);
    expect(generated.printedText).toBe(face.rulesText.trim());
  });

  it.each(behaviorCases)("%s %s still rejects changed effect text", (id, _name, _trait, _prefix, behavior) => {
    const face = faces.find(card => card.printingId === id)!;
    const changed = { ...face, rulesText: "Draw 99 cards." };
    expect(buildOwnerPool([changed]).definitions[0].behaviorRefsByRuleset[ruleset]).not.toBe(behavior);
  });

  it.each(traitCases)("%s keeps corrected printed traits in the generated game catalog", (id, trait) => {
    expect(faces.find(card => card.printingId === id)?.boldText).toBe(trait);
    expect(OWNER_POOL.find(card => card.id === `owner:${id}`)?.boldTraits).toEqual([trait]);
  });

  it("keeps Durlan a Worker rather than Warrior and retains the verified Deluxe Ranger traits", () => {
    expect(OWNER_POOL.find(card => card.id === "owner:421")?.boldTraits.join(" ")).toContain("Worker Caste.");
    expect(OWNER_POOL.find(card => card.id === "owner:421")?.boldTraits.join(" ")).not.toContain("Warrior Caste.");
    for (const [id, trait] of [[866, "Ranger."], [1200, "Ranger Group."], [1202, "Ranger Group."]] as const) {
      expect(OWNER_POOL.find(card => card.id === `owner:${id}`)?.boldTraits).toContain(trait);
    }
  });
});
