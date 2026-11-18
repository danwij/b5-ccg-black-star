import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { frameFile, imageSlugVariants, type OwnerCardFace, type CardRuling } from "./card-face";
import printedCostReview from "../data/printed-cost-corrections.json";
import {printingCopyright} from "./printing-copyright";

const ABILITY_COLUMNS = [
  ["Diplomacy", "diplomacy"],
  ["Intrigue", "intrigue"],
  ["Psi", "psi"],
  ["Military", "military"],
  ["Leadership", "leadership"],
] as const;

// Owner corrections (2026-11-06) to zero costs in the immutable database.
// Telepath Recruit is also confirmed by the owner-supplied full card scan.
const PRINTED_COST_CORRECTIONS: Readonly<Record<number, { name: string; cost: number }>> = {
  580: { name: "Gear Up for War", cost: 10 },
  1002: { name: "No Compromises", cost: 5 },
  1070: { name: "Past Victories", cost: 8 },
  1184: { name: "Rabble Rousers", cost: 6 },
  1330: { name: "Shadow Implants", cost: 8 },
  1367: { name: "Sleeping Z'ha'dum", cost: 5 },
  1460: { name: "Telepath Recruit", cost: 6 },
  1630: { name: "Voice of the Resistance", cost: 8 },
  1631: { name: "Vorlon Allies", cost: 5 },
  1730: { name: "Zero Sum Game", cost: 6 },
};

const REVIEWED_PRINTED_COSTS = new Map(printedCostReview.corrections.map(entry => [entry.printingId, entry]));

const MARK_COLUMNS = [
  ["ConspiracyMarks", "conspiracy"],
  ["DestinyMarks", "destiny"],
  ["DoomMarks", "doom"],
  ["StrifeMarks", "strife"],
  ["ShadowMarks", "shadow"],
  ["VorlonMarks", "vorlon"],
] as const;

function lookupMap(rows: Array<{ KeyID: number; label: string }>): Map<number, string> {
  return new Map(rows.map((row) => [Number(row.KeyID), row.label]));
}

export interface ValueRange {
  min: number;
  max: number;
}

export type AbilityRangeMap = Record<"cost" | "diplomacy" | "intrigue" | "psi" | "leadership" | "military", ValueRange>;

export interface OwnerCatalogDump {
  cards: OwnerCardFace[];
  abilityRanges: AbilityRangeMap;
}

/**
 * Loads the owner card dump via a one-shot subprocess that opens data.sqlite
 * read-only (`mode=ro` + `PRAGMA query_only`). Match persistence never uses this file.
 */
function readOwnerDump(databasePath: string): {
  types: Array<{ KeyID: number; label: string }>;
  subtypes: Array<{ KeyID: number; label: string }>;
  races: Array<{ KeyID: number; label: string }>;
  editions: Array<{ KeyID: number; label: string }>;
  rarities: Array<{ KeyID: number; label: string }>;
  abilityRanges: AbilityRangeMap;
  cards: Array<Record<string, unknown>>;
  rulings: Array<CardRuling & { printingId: number }>;
} {
  const reader = join(dirname(fileURLToPath(import.meta.url)), "read-owner-db.mjs");
  const result = spawnSync(process.execPath, [reader, databasePath], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(result.stderr || "Could not read data.sqlite.");
  return JSON.parse(result.stdout) as ReturnType<typeof readOwnerDump>;
}

export function loadOwnerCatalog(databasePath: string, imageDirectory: string): OwnerCatalogDump {
  const files = new Set(readdirSync(imageDirectory).map((name) => name.toLowerCase()));
  const dump = readOwnerDump(databasePath);
  const tables = {
    types: lookupMap(dump.types),
    subtypes: lookupMap(dump.subtypes),
    races: lookupMap(dump.races),
    editions: lookupMap(dump.editions),
    rarities: lookupMap(dump.rarities),
  };
  return {
    cards: dump.cards.map((row) => ({
      ...toFace(row, tables, files),
      rulings: dump.rulings.filter((ruling) => ruling.printingId === Number(row.KeyID))
        .map(({ printingId, ...ruling }) => ruling),
    })),
    abilityRanges: dump.abilityRanges,
  };
}

export function loadOwnerCards(databasePath: string, imageDirectory: string): OwnerCardFace[] {
  return loadOwnerCatalog(databasePath, imageDirectory).cards;
}

function toFace(
  row: Record<string, unknown>,
  tables: {
    types: Map<number, string>;
    subtypes: Map<number, string>;
    races: Map<number, string>;
    editions: Map<number, string>;
    rarities: Map<number, string>;
  },
  files: Set<string>,
): OwnerCardFace {
  const name = String(row.Name);
  const primaryType = tables.types.get(Number(row.Type)) ?? "Unknown";
  const raceName = tables.races.get(Number(row.Race)) ?? "";
  const race = raceName === "" ? null : raceName;
  const boldText = String(row.BoldText ?? "");
  const imageKey = row.ImageName ? String(row.ImageName) : name;
  const imageFile =
    imageSlugVariants(imageKey)
      .flatMap((slug) => [".webp", ".jpg", ".png"].map((extension) => `${slug}${extension}`))
      .find((file) => files.has(file)) ?? null;
  const abilities: OwnerCardFace["abilities"] = {};
  for (const [column, ability] of ABILITY_COLUMNS) {
    const value = Number(row[column] ?? 0);
    if (value > 0) abilities[ability] = value;
  }
  const marks: OwnerCardFace["marks"] = {};
  for (const [column, mark] of MARK_COLUMNS) {
    const value = Number(row[column] ?? 0);
    if (value > 0) marks[mark] = value;
  }
  const startingAmbassador = /starting ambassador/i.test(boldText);
  let rulesText = String(row.EffectsText ?? "");
  if (Number(row.KeyID) === 1536) {
    // Owner-confirmed transcription correction, 2026-11-06.
    const typo = "This enhancement's coat is equal to that character's influence cost.";
    const corrected = "This enhancement's cost is equal to that character's influence cost.";
    if (name !== "Ties to the Mighty" || (!rulesText.includes(typo) && !rulesText.includes(corrected))) {
      throw new Error("Ties to the Mighty text correction no longer matches its source printing.");
    }
    rulesText = rulesText.replace(typo, corrected);
  }
  let printedCost = startingAmbassador ? null : Number(row.Cost ?? 0);
  const costCorrection = PRINTED_COST_CORRECTIONS[Number(row.KeyID)];
  if (costCorrection) {
    if (name !== costCorrection.name || (printedCost !== 0 && printedCost !== costCorrection.cost)) {
      throw new Error(`${costCorrection.name} cost correction no longer matches its source printing.`);
    }
    printedCost = costCorrection.cost;
  }
  const reviewedCost = REVIEWED_PRINTED_COSTS.get(Number(row.KeyID));
  if (reviewedCost) {
    if (name !== reviewedCost.expectedName || primaryType !== reviewedCost.expectedType
      || (printedCost !== 0 && printedCost !== reviewedCost.printedCost)) {
      throw new Error(`${reviewedCost.expectedName} reviewed cost no longer matches its source printing.`);
    }
    printedCost = reviewedCost.printedCost;
  }
  return {
    id: `owner:${Number(row.KeyID)}`,
    printingId: Number(row.KeyID),
    name,
    ...(typeof row.ConflictTokenName === "string" && row.ConflictTokenName.trim() ? {conflictTokenName: row.ConflictTokenName.trim()} : {}),
    primaryType,
    subtype: tables.subtypes.get(Number(row.SubType)) ?? "",
    race,
    edition: tables.editions.get(Number(row.Edition)) ?? "",
    ...printingCopyright(Number(row.KeyID),tables.editions.get(Number(row.Edition)),name),
    rarity: tables.rarities.get(Number(row.Rarity)) ?? "",
    printedCost,
    abilities,
    marks,
    boldText,
    rulesText,
    flavorText: String(row.FlavorText ?? ""),
    imageFile,
    frameFile: frameFile(primaryType, race),
    coverage: "normalized",
    enabled: false,
  };
}
