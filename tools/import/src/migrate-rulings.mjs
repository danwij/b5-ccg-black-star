import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { importR2 } from "./import-rulings-r2.mjs";

// Explicit content migration. Runtime catalog reads remain read-only.
const db = new DatabaseSync(resolve(process.argv[2] ?? "data.sqlite"));
db.exec(`PRAGMA foreign_keys = ON;
CREATE UNIQUE INDEX IF NOT EXISTS CardInformation_printing_id ON CardInformation(KeyID);
CREATE TABLE IF NOT EXISTS Ruling (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('errata', 'clarification')),
  text TEXT NOT NULL CHECK(length(trim(text)) > 0),
  ruleset TEXT NOT NULL,
  sourceTitle TEXT NOT NULL,
  sourceUrl TEXT NOT NULL,
  locator TEXT NOT NULL,
  rulingDate TEXT
);
CREATE TABLE IF NOT EXISTS CardRuling (
  printingId INTEGER NOT NULL REFERENCES CardInformation(KeyID),
  rulingId TEXT NOT NULL REFERENCES Ruling(id),
  PRIMARY KEY(printingId, rulingId)
);`);

// Only the published-card section: exclude dream cards and Engine rule changes.
const source = readFileSync(new URL("../../../rule_books/2. Enginechanges.md", import.meta.url), "utf8");
const section = source.split(/Errata to published cards\r?\n/)[1].split("Errata to dream cards")[0];
const names = ["Elizabeth Trent", "Full Mobilization", "Eyes and Ears"];
db.exec("BEGIN");
try {
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const start = section.indexOf(name);
    const end = i + 1 < names.length ? section.indexOf(names[i + 1]) : section.length;
    if (start < 0 || end <= start) throw new Error(`Missing published errata: ${name}`);
    const text = section.slice(start, end).replace(/\s+/g, " ").trim();
    const printings = db.prepare("SELECT KeyID FROM CardInformation WHERE Name = ?").all(name);
    if (!printings.length) throw new Error(`No printing for ${name}`);
    const id = `RE:published:${name.toLowerCase().replaceAll(" ", "-")}`;
    db.prepare(`INSERT INTO Ruling VALUES (?, 'errata', ?, 'published-original-v1', ?, ?, ?, NULL)
      ON CONFLICT(id) DO UPDATE SET text=excluded.text, sourceTitle=excluded.sourceTitle,
      sourceUrl=excluded.sourceUrl, locator=excluded.locator`).run(id, text,
      "B5:CCG Engine Rules Summary — published-card errata (compiled 2006-11-10)",
      "/sources/published-card-errata.pdf#page=1",
      `Local source: rule_books/2. Enginechanges.md, page 1, Errata to published cards — ${name}`);
    for (const printing of printings) {
      db.prepare("INSERT OR IGNORE INTO CardRuling VALUES (?, ?)").run(printing.KeyID, id);
    }
  }
  importR2(db);
  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
} finally {
  db.close();
}
