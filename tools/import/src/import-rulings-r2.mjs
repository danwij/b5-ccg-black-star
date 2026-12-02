import { readFileSync } from "node:fs";

// Reviewed printings that perform, authorize, or set terms for a non-agenda
// replacement. Agenda sponsorship follows its own rule (R2:p5:e12).
const replacementCostPrintings = new Set([
  54, 67, 78, 103, 121, 194, 195, 196, 198, 199, 200, 232, 234, 235, 251, 281,
  285, 287, 312, 335, 346, 347, 382, 391, 392, 402, 447, 448, 449, 450, 455,
  456, 562, 563, 564, 565, 583, 584, 654, 735, 743, 773, 802, 810, 811, 825,
  847, 849, 850, 895, 917, 928, 947, 964, 965, 1129, 1133, 1134, 1156, 1198,
  1257, 1340, 1344, 1351, 1352, 1604, 1712, 1721, 1722, 1723, 1724, 1725,
  1726, 1727, 1728, 1729,
]);

export function importR2(db) {
  const packet = JSON.parse(readFileSync(new URL("../../../packages/card-catalog/data/rulings-r2.json", import.meta.url), "utf8"));
  db.exec(`CREATE TABLE IF NOT EXISTS RulingSourceEntry (
    id TEXT PRIMARY KEY, subject TEXT NOT NULL, related TEXT NOT NULL,
    page INTEGER NOT NULL, sourceHash TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('mapped', 'unmapped', 'empty-source'))
  );
  CREATE TABLE IF NOT EXISTS CardRulingMapping (
    printingId INTEGER NOT NULL REFERENCES CardInformation(KeyID),
    rulingId TEXT NOT NULL REFERENCES Ruling(id),
    basis TEXT NOT NULL,
    PRIMARY KEY(printingId, rulingId)
  );`);
  const normalize = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const cards = db.prepare("SELECT KeyID, Name FROM CardInformation").all();
  const byName = new Map();
  for (const card of cards) {
    const key = normalize(card.Name);
    byName.set(key, [...(byName.get(key) ?? []), card]);
  }
  // Explicit expansions of clipped/compound headings in the source PDF.
  const aliases = {
    "Non-Aligned Aide/Agent/Capt": ["Non-Aligned Aide", "Non-Aligned Agent", "Non-Aligned Captain"],
    "Accident/The Just Suffer": ["Accident", "The Just Suffer"],
    "Between You and the Abyss": ["Between You & The Abyss"],
    "Counciller Na'Far": ["Councilor Na'Far"],
    "Councillor Na'Far": ["Councilor Na'Far"],
    "Defectory Revealed": ["Defector Revealed"],
    "Do As You're Told": ["Do as You Are Told"],
    "Friendless and Forgotten": ["Friendless & Forgotten"],
    "Guarded Resources": ["Guarded Resource"],
    "Inteference": ["Interference"],
    "Learn Their Weaknesses": ["Learn Their Weakness"],
    "Master Manipulator": ["Master Manipulation"],
    "Meeting of Minds": ["A Meeting of Minds"],
    "Syncophant": ["Sycophant"],
    "First/Second Third United Flee": ["First United Fleet", "Second United Fleet", "Third United Fleet"],
    "First/Second/Third United Flee": ["First United Fleet", "Second United Fleet", "Third United Fleet"],
  };
  const variants = {
    "Delenn (Promoter)": [343],
    "Londo Mollari (Diplomat)": [818],
    "G'kar (4 cards)": [565],
    "Support Fleet (Centauri)": cards.filter((card) => card.Name === "Support Fleet" &&
      db.prepare("SELECT RaceName FROM Races WHERE KeyID = (SELECT Race FROM CardInformation WHERE KeyID = ?)").get(card.KeyID)?.RaceName === "Centauri").map((card) => card.KeyID),
  };
  const insertRuling = db.prepare(`INSERT INTO Ruling VALUES (?, 'clarification', ?, 'published-original-v1', ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET text=excluded.text, sourceTitle=excluded.sourceTitle,
      sourceUrl=excluded.sourceUrl, locator=excluded.locator, rulingDate=excluded.rulingDate`);
  const insertEntry = db.prepare(`INSERT INTO RulingSourceEntry VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET subject=excluded.subject, related=excluded.related,
      page=excluded.page, sourceHash=excluded.sourceHash, status=excluded.status`);
  const link = db.prepare("INSERT OR IGNORE INTO CardRuling VALUES (?, ?)");
  const basis = db.prepare("INSERT OR REPLACE INTO CardRulingMapping VALUES (?, ?, ?)");
  const unresolved = new Set();
  let mapped = 0;
  let empty = 0;
  for (const entry of packet.entries) {
    db.prepare("DELETE FROM CardRuling WHERE rulingId = ?").run(entry.id);
    db.prepare("DELETE FROM CardRulingMapping WHERE rulingId = ?").run(entry.id);
    const matches = new Map();
    const matchName = (name, reason) => {
      for (const card of byName.get(normalize(name)) ?? []) matches.set(card.KeyID, reason);
    };
    matchName(entry.subject, "subject");
    for (const name of aliases[entry.subject] ?? []) matchName(name, "reviewed heading expansion");
    for (const printingId of variants[entry.subject] ?? []) matches.set(printingId, "specific printing variant");
    for (const name of entry.subject.split("/")) matchName(name, "compound subject");
    matchName(entry.related, "related card");
    for (const name of entry.related.split("/")) matchName(name, "related card");
    // Only explicit, whole card names in the ruling body; never fuzzy name matching.
    // Short/general names are deliberately excluded from body matching.
    for (const [name, printings] of byName) {
      const printedName = printings[0].Name;
      if (name.length < 7 || printings.length !== 1) continue;
      const escaped = printedName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i").test(entry.text)) {
        for (const card of printings) if (!matches.has(card.KeyID)) matches.set(card.KeyID, "explicit body reference");
      }
    }
    if (entry.id === "R2:p99:e1") {
      for (const card of cards) {
        if (replacementCostPrintings.has(card.KeyID) && !matches.has(card.KeyID)) {
          matches.set(card.KeyID, "reviewed replacement cost applicability");
        }
      }
    }
    if (!entry.text) {
      empty++;
      insertEntry.run(entry.id, entry.subject, entry.related, entry.page, packet.sha256, "empty-source");
      continue;
    }
    insertRuling.run(entry.id, entry.text, packet.sourceTitle, `${packet.sourceUrl}#page=${entry.page}`,
      `Page ${entry.page}; ${entry.subject}; relates to: ${entry.related || "—"}; entry ${entry.id}`, entry.rulingDate);
    insertEntry.run(entry.id, entry.subject, entry.related, entry.page, packet.sha256, matches.size ? "mapped" : "unmapped");
    for (const [printingId, reason] of matches) {
      link.run(printingId, entry.id);
      basis.run(printingId, entry.id, reason);
    }
    if (matches.size) mapped++;
    else unresolved.add(entry.subject);
  }
  console.log(JSON.stringify({ entries: packet.entries.length, mapped, empty, unmatchedSubjects: [...unresolved].sort() }, null, 2));
}
