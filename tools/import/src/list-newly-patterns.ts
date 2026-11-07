import { loadOwnerCards } from "@b5/card-catalog/owner";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const faces = loadOwnerCards(join(root, "data.sqlite"), join(root, "card_images"));
const norm = (t: string) => t.replace(/\s+/g, " ").trim();
const strip = (t: string) => t.replace(/^((Unique|Limited|Multiple|Irrevocable)\.?\s+)*/i, "").trim();

const pats: Record<string, string[]> = {};
const bump = (k: string, sample: string) => {
  pats[k] ??= [];
  if (pats[k].length < 5) pats[k].push(sample);
  (pats as Record<string, string[]> & { __count?: Record<string, number> }).__count ??= {};
};

const counts: Record<string, number> = {};
const add = (k: string, sample: string) => {
  counts[k] = (counts[k] ?? 0) + 1;
  pats[k] ??= [];
  if (pats[k].length < 4) pats[k].push(sample);
};

for (const f of faces) {
  const b = strip(norm(f.rulesText));
  if (f.primaryType === "Character") {
    if (/^cannot be attacked\.?$/i.test(b)) add("cannot-be-attacked", `${f.name}: ${b}`);
    if (/cannot attack\.?$/i.test(b) && /cannot be attacked/i.test(b) && b.length < 90) {
      add("cannot-attack-or-be", `${f.name}: ${b}`);
    }
    if (/^rotate to (alter|move|change).{0,50}tension.{0,40}\.?$/i.test(b)) add("rotate-tension", b);
    if (/^may replace .+\.?$/i.test(b) && b.length < 50) add("may-replace", b);
    if (/gains? \+?\d+ (diplomacy|intrigue|leadership) while .{10,80}\.?$/i.test(b) && b.length < 100) {
      add("while-boost", `${f.name}: ${b}`);
    }
    if (/^requires \d+ .+ marks? to sponsor\.?$/i.test(b)) add("req-marks-sponsor", b);
  }
  if (f.primaryType === "Event") {
    if (/^lose \d+ power\.?$/i.test(b)) add("lose-power", b);
    if (/^gain \d+ power\.?$/i.test(b)) add("gain-power", b);
    if (/^move .{0,40}tension .{0,30}\.?$/i.test(b) && b.length < 80) add("move-tension", b);
    if (/^purge .{0,50}marks?/i.test(b) && b.length < 100) add("purge-mark", b);
    if (/^target (a |one )?character\. (the )?target gains? \+?\d+/i.test(b) && b.length < 110) {
      add("target-gains", b);
    }
  }
  if (f.primaryType === "Aftermath") {
    if (/gains? \+?\d+ (diplomacy|intrigue|leadership|military|psi)/i.test(b) && b.length < 140) {
      add("aft-gain", `${f.name}: ${b}`);
    }
    if (/loses? \d+ influence/i.test(b) && b.length < 140) add("aft-lose-inf", b);
    if (/babylon 5 gains/i.test(b) && b.length < 140) add("aft-b5", b);
  }
  if (f.primaryType === "Enhancement") {
    if ((!b || IDENTITY_ONLY(b)) && f.primaryType === "Enhancement") add("enh-empty", f.name);
    if (/^target (a |one )?(character|fleet|location)\.?$/i.test(b)) add("enh-target-only", b);
  }
  if (f.primaryType === "Group") {
    if ((!b || IDENTITY_ONLY(b))) add("group-empty", f.name);
  }
  if (f.primaryType === "Fleet" || f.primaryType === "Location") {
    if ((!b || IDENTITY_ONLY(b))) add(`${f.primaryType.toLowerCase()}-empty`, f.name);
  }
}

function IDENTITY_ONLY(t: string) {
  return /^(unique\.?|limited\.?|multiple\.?|irrevocable\.?)(\s+(unique\.?|limited\.?|multiple\.?|irrevocable\.?))*$/i.test(
    t,
  );
}

console.log(JSON.stringify({ counts, pats }, null, 2));
