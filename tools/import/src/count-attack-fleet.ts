import { buildOwnerPool } from "@b5/card-catalog";
import { loadOwnerCards } from "@b5/card-catalog/owner";

const faces = loadOwnerCards("data.sqlite", "card_images");
const pool = buildOwnerPool(faces);
const enabled = new Set(
  pool.definitions
    .filter((d) => d.coverageByRuleset["published-original-v1"] === "enabled")
    .map((d) => d.id),
);
const norm = (t: string) => t.replace(/\s+/g, " ").trim();
const strip = (t: string) => t.replace(/^((Unique|Limited|Multiple|Irrevocable)\.?\s+)*/i, "").trim();

const counts: Record<string, number> = {};
const samples: Record<string, string[]> = {};
const add = (k: string, s: string) => {
  counts[k] = (counts[k] ?? 0) + 1;
  samples[k] ??= [];
  if (samples[k].length < 4) samples[k].push(s);
};

for (const f of faces) {
  if (enabled.has(f.id)) continue;
  const b = strip(norm(f.rulesText));
  const label = `${f.primaryType} | ${f.name}: ${b}`;
  if (/cannot attack/i.test(b) && b.length < 120) add("cannot-attack-variants", label);
  if (/cannot be attacked/i.test(b) && b.length < 120) add("cannot-be-attacked", label);
  if (/during (an |the |all )?attacks?/i.test(b) && b.length < 140) add("during-attacks", label);
  if (/when (attacking|attacked)/i.test(b) && b.length < 140) add("when-attacking", label);
  if (/participant fleet/i.test(b) && b.length < 140) add("participant-fleet", label);
  if (/lead(s|ing)? (a |the )?fleet/i.test(b) && b.length < 140) add("lead-fleet", label);
  if (/gains? \+?\d+ military/i.test(b) && b.length < 120) add("gain-military", label);
  if (/inflict.+damage|suffers?.+damage/i.test(b) && /fleet/i.test(b) && b.length < 140) {
    add("fleet-damage", label);
  }
  if (/half damage/i.test(b) && b.length < 120) add("half-damage", label);
  if (/damage resistance/i.test(b) && b.length < 120) add("damage-resistance", label);
  if (/rotate .{0,40}to attack/i.test(b) && b.length < 140) add("rotate-to-attack-special", label);
  if (f.primaryType === "Aftermath" && /fleet/i.test(b) && b.length < 140) add("aft-fleet", label);
  if (f.primaryType === "Enhancement" && /military|attack|fleet|armor|damage/i.test(b) && b.length < 120) {
    add("enh-combat-short", label);
  }
}

console.log(
  JSON.stringify(
    {
      enabled: enabled.size,
      counts: Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1])),
      samples,
    },
    null,
    2,
  ),
);
