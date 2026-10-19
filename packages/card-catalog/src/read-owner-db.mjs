import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

/** Owner card collection is immutable input — always open read-only. */
const databasePath = process.argv[2];
if (!databasePath) {
  process.stderr.write("Usage: read-owner-db.mjs <data.sqlite>\n");
  process.exit(1);
}

const uri = `${pathToFileURL(databasePath).href}?mode=ro`;
const database = new DatabaseSync(uri, { readOnly: true });
database.exec("PRAGMA query_only = ON");

const rangeRow = database
  .prepare(
    `SELECT
      MIN(Cost) AS costMin, MAX(Cost) AS costMax,
      MIN(Diplomacy) AS diplomacyMin, MAX(Diplomacy) AS diplomacyMax,
      MIN(Intrigue) AS intrigueMin, MAX(Intrigue) AS intrigueMax,
      MIN(Psi) AS psiMin, MAX(Psi) AS psiMax,
      MIN(Leadership) AS leadershipMin, MAX(Leadership) AS leadershipMax,
      MIN(Military) AS militaryMin, MAX(Military) AS militaryMax
    FROM CardInformation`,
  )
  .get();
const dump = {
  types: database.prepare("SELECT KeyID, CardTypeText AS label FROM CardType").all(),
  subtypes: database.prepare("SELECT KeyID, CardSubTypeText AS label FROM CardSubType").all(),
  races: database.prepare("SELECT KeyID, RaceName AS label FROM Races").all(),
  editions: database.prepare("SELECT KeyID, EditionText AS label FROM Editions").all(),
  rarities: database.prepare("SELECT KeyID, RarityText AS label FROM Rarities").all(),
  abilityRanges: {
    cost: { min: Number(rangeRow.costMin ?? 0), max: Number(rangeRow.costMax ?? 0) },
    diplomacy: { min: Number(rangeRow.diplomacyMin ?? 0), max: Number(rangeRow.diplomacyMax ?? 0) },
    intrigue: { min: Number(rangeRow.intrigueMin ?? 0), max: Number(rangeRow.intrigueMax ?? 0) },
    psi: { min: Number(rangeRow.psiMin ?? 0), max: Number(rangeRow.psiMax ?? 0) },
    leadership: { min: Number(rangeRow.leadershipMin ?? 0), max: Number(rangeRow.leadershipMax ?? 0) },
    military: { min: Number(rangeRow.militaryMin ?? 0), max: Number(rangeRow.militaryMax ?? 0) },
  },
  cards: database.prepare("SELECT * FROM CardInformation ORDER BY Name, KeyID").all(),
  rulings: database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='CardRuling'").get()
    ? database.prepare("SELECT cr.printingId, r.* FROM CardRuling cr JOIN Ruling r ON r.id = cr.rulingId ORDER BY r.rulingDate DESC, r.id").all()
    : [],
};
database.close();
process.stdout.write(JSON.stringify(dump));
