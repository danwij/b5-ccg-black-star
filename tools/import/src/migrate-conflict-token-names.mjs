import { DatabaseSync } from "node:sqlite";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Owner-approved token names, 2026-11-08. Unchosen names remain NULL.
export const INITIAL_SOURCE_NAMES = [
  "The Secret Masters", "Against the First Ones", "Armed Resistance",
  "Knowledge is Power", "Media Circus", "Power Politics", "Psi Corps Intelligence",
  "Sebastian", "Seeking Knowledge", "Underutilized Resources", "We Are Not Impressed",
  "Come Join Us", "Eyes and Ears", "Hunting the Blips", "Infiltrate and Exploit",
  "Maintain the Peace", "Onslaught", "Our Own People First", "Prove Your Worth",
  "Subvert the Nexus", "Telepath Colony",
];

export const INITIAL_CUSTOM_NAMES = {
  "Babylon 5 Unrest": "Settle Babylon 5 Unrest",
  "Commerce Raiding": "Stop Commerce Raiding",
  "King Arthur": "Quest for a Card",
  "Independence": "Subjugate {location name}",
};

export function migrateConflictTokenNames(databasePath) {
  const db = new DatabaseSync(databasePath);
  try {
    db.exec("BEGIN IMMEDIATE");
    if (!db.prepare("PRAGMA table_info(CardInformation)").all().some(column => column.name === "ConflictTokenName")) {
      db.exec("ALTER TABLE CardInformation ADD COLUMN ConflictTokenName TEXT CHECK (ConflictTokenName IS NULL OR length(trim(ConflictTokenName)) > 0)");
    }
    const find = db.prepare("SELECT KeyID FROM CardInformation WHERE Name = ?");
    const seed = db.prepare("UPDATE CardInformation SET ConflictTokenName = ? WHERE Name = ? AND ConflictTokenName IS NULL");
    let updated = 0;
    for (const [name, tokenName] of [...INITIAL_SOURCE_NAMES.map(name => [name, name]), ...Object.entries(INITIAL_CUSTOM_NAMES)]) {
      if (!find.all(name).length) throw new Error(`Missing source card: ${name}`);
      updated += Number(seed.run(tokenName, name).changes);
    }
    db.exec("COMMIT");
    return { updated };
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  } finally {
    db.close();
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  console.log(JSON.stringify(migrateConflictTokenNames(resolve(process.argv[2] ?? "data.sqlite"))));
}
