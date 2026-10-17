import { buildOwnerPool } from "@b5/card-catalog";
import { loadOwnerCards } from "@b5/card-catalog/owner";

const faces = loadOwnerCards("data.sqlite", "card_images");
const pool = buildOwnerPool(faces);
const names = [
  "Wear and Tear",
  "Heavy Losses",
  "At Peak Performance",
  "Convincing Words",
  "Hidden Safehouse",
  "Unrecognized Data",
  "Minister Verano",
  "Damage Control Team",
  "Talia Winters",
];
for (const name of names) {
  const cards = pool.definitions.filter((d) => d.name === name);
  for (const d of cards) {
    console.log(
      name,
      d.coverageByRuleset["published-original-v1"],
      d.behaviorRefsByRuleset["published-original-v1"] ?? "(none)",
    );
  }
}
console.log("enabled", pool.enabledCount);
