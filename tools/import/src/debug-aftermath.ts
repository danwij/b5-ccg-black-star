import { loadOwnerCards } from "@b5/card-catalog/owner";
import { triageCard, ERRATA_OVERLAYS, buildOwnerPool } from "@b5/card-catalog";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const faces = loadOwnerCards(join(root, "data.sqlite"), join(root, "card_images"));
const overlay = new Set(ERRATA_OVERLAYS.map((o) => o.printingId));
const names = ["Assigning Blame", "Successful Manipulation", "Glory", "Learning Experience", "Older but Wiser", "Combat Experience", "Nightmares"];
for (const name of names) {
  const face = faces.find((f) => f.name === name);
  if (!face) {
    console.log("missing", name);
    continue;
  }
  const entry = triageCard(face, overlay);
  console.log(JSON.stringify({ name, text: face.rulesText, proposed: entry.proposedBehaviorId, wave: entry.suggestedWave, prim: entry.primitiveCoverage, gates: entry.decisionGates }, null, 0));
}
const pool = buildOwnerPool(faces);
const enabledAftermath = pool.definitions.filter(
  (d) => d.primaryType === "aftermath" && d.coverageByRuleset["published-original-v1"] === "enabled",
);
console.log("enabled aftermaths", enabledAftermath.length, enabledAftermath.slice(0, 15).map((d) => d.name));
