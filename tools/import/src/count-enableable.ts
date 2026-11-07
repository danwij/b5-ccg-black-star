import { loadOwnerCards } from "@b5/card-catalog/owner";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const faces = loadOwnerCards(join(root, "data.sqlite"), join(root, "card_images"));
const norm = (t: string) => t.replace(/\s+/g, " ").trim();
const strip = (t: string) => t.replace(/^((Unique|Limited|Multiple|Irrevocable)\.?\s+)*/i, "").trim();
const pats: Record<string, number> = {};
const samples: Record<string, string[]> = {};
const bump = (k: string, sample?: string) => {
  pats[k] = (pats[k] ?? 0) + 1;
  if (sample) {
    samples[k] ??= [];
    if (samples[k].length < 3) samples[k].push(sample);
  }
};

for (const f of faces) {
  const b = strip(norm(f.rulesText));
  if (f.primaryType === "Character") {
    if (/^cannot attack\.?$/i.test(b)) bump("char-cannot-attack-only", b);
    if (/cannot attack/i.test(b) && b.length < 90) bump("char-cannot-attack-short", `${f.name}: ${b}`);
    if (/^rotate to give (a |target )?character \+?\d+ (diplomacy|intrigue|leadership|military|psi)/i.test(b)) {
      bump("char-rotate-boost", b);
    }
    if (/^rotate .{0,40}to give .{0,50}\+?\d+ (diplomacy|intrigue|leadership)/i.test(b)) {
      bump("char-rotate-boost-named", b);
    }
    if (/gains? \+?\d+ (diplomacy|intrigue|leadership|psi) while/i.test(b) && b.length < 110) {
      bump("char-while-boost", b);
    }
    if (/babylon 5 gains \+?\d+ influence when/i.test(b)) bump("char-b5-on-sponsor", b);
    if (/unrest grows by \d+ when/i.test(b)) bump("char-unrest-on-sponsor", b);
    if (/may replace /i.test(b) && b.length < 60) bump("char-replace", b);
    if (/^you may apply \d+ additional influence each turn\.?$/i.test(b)) bump("char-extra-inf", b);
    if (/^rotate to (alter|move|change).{0,40}tension/i.test(b) || /^rotate to move tension/i.test(b)) {
      bump("char-rotate-tension", b);
    }
  }
  if (f.primaryType === "Event") {
    if (
      /^target (a |one )?character gains? \+?\d+ (diplomacy|intrigue|leadership|psi) for (the rest of )?this turn\.?$/i.test(
        b,
      )
    ) {
      bump("evt-temp-boost", b);
    }
    if (/^target (a |one )?character gains? \+?\d+ (diplomacy|intrigue|leadership|psi)\.?$/i.test(b)) {
      bump("evt-perm-boost", b);
    }
    if (/^target player('s)? unrest (increases|grows|decreases|is reduced) by \+?\d+\.?$/i.test(b)) {
      bump("evt-unrest", b);
    }
    if (/^lose \d+ power\.?$/i.test(b)) bump("evt-lose-power", b);
    if (/^gain \d+ power\.?$/i.test(b)) bump("evt-gain-power", b);
    if (/^target (a |one )?character\. (the )?target (character )?gains? \+?\d+/i.test(b) && b.length < 120) {
      bump("evt-target-gains", b);
    }
  }
  if (f.primaryType === "Aftermath") {
    if (/gains? \+?\d+ (diplomacy|intrigue|leadership|military|psi)/i.test(b) && b.length < 140) {
      bump("aft-ability-gain", `${f.name}: ${b}`);
    }
    if (/loses? \d+ (diplomacy|intrigue|leadership|psi)/i.test(b) && b.length < 140) {
      bump("aft-ability-lose", b);
    }
    if (/^target (a |one )?participant (character )?gains? \+?\d+ (diplomacy|intrigue|leadership|psi)\.?$/i.test(b)) {
      bump("aft-part-simple", b);
    }
    if (/^target (an? |the )?ambassador gains? \+?\d+ (diplomacy|intrigue|leadership)\.?$/i.test(b)) {
      bump("aft-amb-simple", b);
    }
    if (
      /^your ambassador gains? \+?\d+ (diplomacy|intrigue|leadership) while supporting conflicts you initiate\.?$/i.test(b)
    ) {
      bump("aft-united-front-style", b);
    }
  }
  if (f.primaryType === "Conflict") {
    if (/^if successful,? .{0,90}$/i.test(b) && b.length < 100) bump("conf-if-success-short", b);
    if (/babylon 5 gains \+?\d+ influence/i.test(b) && /if successful/i.test(b) && b.length < 140) {
      bump("conf-b5-win", b);
    }
    if (/^if successful,? (you )?gain \+?\d+ influence\.?$/i.test(b)) bump("conf-gain-inf-exact", b);
    if (/^if successful,? (you )?lose \d+ influence\.?$/i.test(b)) bump("conf-lose-inf-exact", b);
    if (/^if successful,? babylon 5 gains \+?\d+ influence\.?$/i.test(b)) bump("conf-b5-exact", b);
  }
  if (f.primaryType === "Enhancement" || f.primaryType === "Group") {
    if (/^target (a |one )?(character|fleet)\.?$/i.test(b) || b.length === 0) bump("enh-vanilla-attach", `${f.primaryType}: ${b || "(empty)"}`);
    if (/^rotate and target .{0,40}gains? \+?\d+/i.test(b) && b.length < 120) bump("group-rotate-boost", b);
  }
}
console.log(JSON.stringify({ pats, samples }, null, 2));
