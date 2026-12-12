import { expect, it } from "vitest";
import pool from "../../../packages/card-catalog/src/generated/owner-pool.json";
import { ambassadorIconUrl } from "./ambassador-icon";

it("gives every printed Ambassador a distinct cutout by character, including species and Drakh Ambassadors", () => {
  const names = new Set(pool.filter(card => card.primaryType === "character" &&
    (card.startingAmbassador || card.boldTraits.some(trait => /\bAmbassador\b(?!['’]s)/i.test(trait))))
    .map(card => card.name));
  const icons = Array.from(names, name => {
    const url = ambassadorIconUrl({ name, hidden: false }, []);
    expect(url, name).toBeTruthy();
    return url;
  });
  expect(new Set(icons).size).toBe(names.size);
});

it.each([
  ["Jeffrey Sinclair", "Captain Sinclair", "Entil'Zha"],
  ["Captain Sheridan", "John Sheridan", "Sheridan Reborn", "President Sheridan", "Entil'Zha Sheridan"],
  ["Delenn", "Delenn Transformed", "Entil'Zha Delenn", "Delenn the Legend", "President Delenn"],
  ["G'Kar", "Citizen G'Kar", "G'Kar Forsaken", "G'Kar Enlightened", "G'Kar the Prophet"],
  ["Londo Mollari", "Lord Mollari", "Prime Minister Mollari", "Emperor Mollari", "Emperor Mollari II"],
  ["Lord Refa", "Prime Minister Refa", "Emperor Refa"],
  ["Neroon", "Alyt Neroon", "Shai Alyt Neroon"],
  ["Na'Far", "Councilor Na'Far"], ["Bester", "Alfred Bester"], ["Vizak", "Juphar Trkider"],
  ["Vir Cotto", "Attaché Cotto", "Ambassador Cotto (replace)", "Emperor Cotto"],
])("uses distinct card portraits for versions of %s", (...names) => {
  const urls = names.map(name => ambassadorIconUrl({ name, hidden: false }, []));
  expect(urls).not.toContain(null);
  expect(new Set(urls).size).toBe(names.length);
});

it("uses the observed Emperor Mollari II printing, including a definition alias", () => {
  const name = "Emperor Mollari II";
  const catalog = [
    { id: "owner:448", name, imageFile: "emperor_mollari_ii_(old).webp" },
    { id: "owner:449", name, imageFile: "emperor_mollari_ii_(young).webp", definitionIds: ["younger"] },
  ];
  const url = (definitionId: string) => ambassadorIconUrl({ name, definitionId, hidden: false }, catalog);
  expect(url("owner:448")).toContain("emperor_mollari_ii_old");
  expect(url("younger")).toContain("emperor_mollari_ii_young");
  expect(ambassadorIconUrl({ definitionId: "younger", hidden: false }, catalog)).toBe(url("younger"));
  expect(ambassadorIconUrl({ name, definitionId: "younger", hidden: true }, catalog)).toBeNull();
});
