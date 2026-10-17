import { loadOwnerCards } from "@b5/card-catalog/owner";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const faces = loadOwnerCards(join(root, "data.sqlite"), join(root, "card_images"));
const norm = (t: string) => t.replace(/\s+/g, " ").trim();
const strip = (t: string) => t.replace(/^((Unique|Limited|Multiple|Irrevocable)\.?\s+)*/i, "").trim();

const counts: Record<string, number> = {};
function bump(key: string) {
  counts[key] = (counts[key] ?? 0) + 1;
}

for (const f of faces) {
  const b = strip(norm(f.rulesText));
  if (f.primaryType === "Event") {
    if (/suffers? \d+ (points? of )?damage\.?$/i.test(b) && b.length < 140) bump("event-damage-short");
    if (/^Target .{0,80}gains? (a |an |\d+ )?(Conspiracy|Destiny|Doom|Strife|Shadow|Vorlon) Marks?\.?$/i.test(b)) bump("event-mark-grant");
    if (/^Draw \d+ cards?\.?$/i.test(b)) bump("event-draw-only");
    if (/^Draw \d+ cards?\./i.test(b) && b.length < 100) bump("event-draw-prefix");
    if (/^(The )?Shadows gain \d+ influence/i.test(b)) bump("event-shadow-inf");
    if (/^(The )?Vorlons gain \d+ influence/i.test(b)) bump("event-vorlon-inf");
    if (/^Gain \d+ influence\.?$/i.test(b)) bump("event-gain");
    if (/^Lose \d+ influence\.?$/i.test(b)) bump("event-lose");
    if (b.length < 100) bump("event-short-100");
  }
  if (["Character", "Enhancement", "Group", "Fleet", "Location"].includes(f.primaryType)) {
    if (/^Rotate .{0,60}to gain \d+ influence\.?$/i.test(b) || /^Rotate to gain \d+ influence\.?$/i.test(b)) bump("rotate-gain");
    if (/^Rotate .{0,80}Deal \d+ (points? of )?damage/i.test(b)) bump("rotate-damage");
    if (/^Rotate to draw (a|1|\d+) cards?\.?$/i.test(b) || /^Rotate .{0,40}to draw (a|1|\d+) cards?\.?$/i.test(b)) bump("rotate-draw");
  }
  if (f.primaryType === "Aftermath" && b.length < 120) bump("aftermath-short");
  if (f.primaryType === "Conflict" && b.length < 80) bump("conflict-short");
}
console.log(JSON.stringify({ total: faces.length, counts }, null, 2));
