import { loadOwnerCards } from "@b5/card-catalog/owner";
import { buildOwnerPool } from "@b5/card-catalog";

const faces = loadOwnerCards("data.sqlite", "card_images");
const pool = buildOwnerPool(faces);
const enabled = new Set(
  pool.definitions.filter((d) => d.coverageByRuleset["published-original-v1"] === "enabled").map((d) => d.id),
);
const norm = (t: string) => t.replace(/\s+/g, " ").trim();
const strip = (t: string) => t.replace(/^((Unique|Limited|Multiple|Irrevocable)\.?\s+)*/i, "").trim();

const counts: Record<string, number> = {};
const samples: Record<string, string[]> = {};
const add = (k: string, s: string) => {
  counts[k] = (counts[k] ?? 0) + 1;
  samples[k] ??= [];
  if (samples[k].length < 5) samples[k].push(s);
};

for (const f of faces) {
  if (enabled.has(f.id)) continue;
  const b = strip(norm(f.rulesText));
  if (f.primaryType === "Enhancement") {
    if (!b) add("enh-empty", f.name);
    if (/^target (a |one )?(character|fleet|location)\.?$/i.test(b)) add("enh-target-only", `${f.name}: ${b}`);
    if (/^target (a |one )?character\. .+gains? \+?\d+/i.test(b) && b.length < 120) add("enh-target-boost", b);
    if (/gains? \+?\d+ (diplomacy|intrigue|leadership|military|psi)/i.test(b) && b.length < 100) {
      add("enh-boost-short", `${f.name}: ${b}`);
    }
    if (b.length < 80) add("enh-short-80", `${f.name}: ${b}`);
  }
  if (f.primaryType === "Group" && b.length < 100) add("group-short", `${f.name}: ${b}`);
  if (f.primaryType === "Agenda" && b.length < 120) add("agenda-short", `${f.name}: ${b}`);
  if (f.primaryType === "Contingency" && b.length < 100) add("contingency-short", `${f.name}: ${b}`);
}

console.log(JSON.stringify({ counts, samples }, null, 2));
