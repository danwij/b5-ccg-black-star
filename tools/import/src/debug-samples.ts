import { triageCard, ERRATA_OVERLAYS } from "@b5/card-catalog";
import { loadOwnerCards } from "@b5/card-catalog/owner";

const faces = loadOwnerCards("data.sqlite", "card_images");
const overlays = new Set(ERRATA_OVERLAYS.map((o) => o.printingId));
const names = [
  "Combat Experience",
  "Battle Hardened",
  "Talia Winters",
  "Durlan",
  "United Front",
  "Into Their Own",
  "Journalistic Integrity",
  "Public Outcry",
  "Centauri Courtier",
  "Lord Refa",
  "Lt. David Corwin",
];
for (const name of names) {
  const matches = faces.filter((x) => x.name === name);
  for (const f of matches) {
    const t = triageCard(f, overlays);
    console.log(
      `${name} | ${f.primaryType} | proposed=${t.proposedBehaviorId} wave=${t.suggestedWave} cov=${t.primitiveCoverage}`,
    );
    console.log(`  text=${JSON.stringify(f.rulesText.replace(/\s+/g, " ").trim())}`);
  }
  if (matches.length === 0) console.log(name, "MISSING");
}
