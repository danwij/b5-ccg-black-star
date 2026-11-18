import { realpathSync as cliRealpath } from "node:fs";
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

import { resolveContextualDeck } from "../../packages/protocol/src/contextual-decks.mjs";

export const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
export const defaultDatabasePath = resolve(projectRoot, 'default-decks.sqlite');
export const seedPath = fileURLToPath(new URL('./seed.json', import.meta.url));

export function readSeed() {
  return JSON.parse(readFileSync(seedPath, 'utf8'));
}

/** Validate construction and opening data, independently of card implementation progress. */
export function validateSeed(seed, cards) {
  const ids = new Set();
  const factions = new Set();
  const sources = new Set(seed.sources.map(s => s.id));
  for (const deck of seed.decks) {
    const fail = message => { throw new Error(`${deck.id}: ${message}`); };
    if (ids.has(deck.id) || factions.has(deck.faction)) fail('duplicate deck or faction');
    ids.add(deck.id);
    factions.add(deck.faction);
    if (!deck.description?.trim()) fail('missing strategy description');
    if (!deck.sourceIds.length || deck.sourceIds.some(id => !sources.has(id))) fail('missing research source');
    if (!['Human', 'Minbari', 'Centauri', 'Narn', 'Non-Aligned'].includes(deck.race)) fail('invalid starting race');
    const contextualIds = new Set();
    for (const rule of deck.contextualCards ?? []) {
      if (contextualIds.has(rule.printingId)) fail('duplicate contextual slot');
      contextualIds.add(rule.printingId);
      if (!deck.cards.some(card => card.printingId === rule.printingId && card.name === rule.name)) fail('contextual card missing');
      if (deck.opening.includes(rule.printingId) || deck.ambassador === rule.printingId || deck.secondaryAmbassador === rule.printingId) fail('contextual setup cards are unsupported');
      if (!['Human', 'Minbari', 'Centauri', 'Narn', 'Non-Aligned'].includes(rule.opponentRace)) fail('invalid contextual race');
      if (rule.fallbackPrintingId === rule.printingId || cards.get(rule.fallbackPrintingId)?.Name !== rule.fallbackName) fail('invalid contextual fallback');
    }
    // Validate every combination of starting-race conditions, including merged copies.
    if (deck.contextualCards?.length) {
      const races = [...new Set(deck.contextualCards.map(rule => rule.opponentRace))];
      for (let mask = 0; mask < 2 ** races.length; mask++) {
        const variant = resolveContextualDeck(deck, races.filter((_, i) => mask & (1 << i)));
        validateSeed({ ...seed, decks: [{ ...variant, contextualCards: [] }] }, cards);
      }
    }
    const counts = new Map();
    const identities = new Map();
    const warFooting = deck.cards.some(entry => cards.get(entry.printingId)?.Name === 'War Footing');
    for (const entry of deck.cards) {
      const card = cards.get(entry.printingId);
      if (!card || card.Name !== entry.name) fail(`printing/name mismatch: ${entry.printingId}`);
      if (!Number.isInteger(entry.count) || entry.count < 1 || entry.count > 3) fail('invalid quantity');
      if (counts.has(entry.printingId)) fail('duplicate printing');
      counts.set(entry.printingId, entry.count);
      const identity = `${card.Name}|${card.typeName}|${card.raceName}`;
      identities.set(identity, (identities.get(identity) ?? 0) + entry.count);
      if (identities.get(identity) > 3) fail(`more than three copies of ${card.Name}`);
      // Curated-library preference, not an original-constructed legality rule.
      // Multiple may appear in either printed text field (e.g. Centauri Agent).
      if (card.typeName === 'Character' && identities.get(identity) > 1
        && !/\bMultiple\./i.test(`${card.BoldText ?? ''} ${card.EffectsText ?? ''}`)) {
        fail(`non-Multiple character must be a singleton: ${card.Name}`);
      }
      // Curated deck efficiency, not a stricter original-constructed copy rule.
      // War Footing permits two racial Limited fleets; it does not waive Unique.
      const printedText = `${card.BoldText ?? ''} ${card.EffectsText ?? ''}`;
      if (['Fleet', 'Location', 'Group'].includes(card.typeName) && !/\bMultiple\./i.test(printedText)) {
        const allowance = card.typeName === 'Fleet' && warFooting && !/\bUnique\./i.test(printedText) ? 2 : 1;
        if (identities.get(identity) > allowance) fail(`exceeds curated in-play copy allowance (${allowance}): ${card.Name}`);
      }
      if (card.typeName === 'Aftermath' && ['Diplomatic Advantage', 'Exploit Opportunities', 'Successful Manipulation'].includes(card.Name)
        && identities.get(identity) > 1) fail(`ambassador-only development aftermath must be a singleton: ${card.Name}`);
      // Foreign characters may be recruited at double cost. Other racial cards need permission.
      if (card.raceName && !['Neutral', deck.race].includes(card.raceName) && card.typeName !== 'Character') {
        if (!(deck.conversion && card.raceName === 'Drakh')) fail(`foreign racial card ${card.Name}`);
      }
    }
    if ([...counts.values()].reduce((a, b) => a + b, 0) !== 60) fail('curated defaults must contain 60 cards including setup');
    const conflicts = deck.cards.reduce((sum, entry) => sum + (cards.get(entry.printingId).typeName === 'Conflict' ? entry.count : 0), 0);
    // A broad library guardrail; the actual ability mix still needs editorial review.
    if (conflicts < 10 || conflicts > 18) fail('curated defaults need 10–18 conflict cards');
    const ambassador = cards.get(deck.ambassador);
    if (!counts.has(deck.ambassador) || ambassador.raceName !== deck.race) fail('invalid ambassador');
    if (deck.race === 'Non-Aligned') {
      const secondary = cards.get(deck.secondaryAmbassador);
      if (!/Ambassador\./.test(ambassador.BoldText) || !secondary || !/Ambassador\./.test(secondary.BoldText)) fail('invalid species ambassadors');
      if (secondary.KeyID === ambassador.KeyID || !counts.has(secondary.KeyID)) fail('invalid secondary ambassador');
    } else if (!/starting.*ambassador/i.test(ambassador.BoldText)) fail('not a starting ambassador');
    const starters = deck.cards.filter(e => /starting.*ambassador/i.test(cards.get(e.printingId).BoldText));
    if (deck.race !== 'Non-Aligned' && (starters.length !== 1 || starters[0].count !== 1)) fail('expected one starting ambassador');
    if (/Home Faction/.test(ambassador.BoldText) !== deck.designations.includes('home-faction')) fail('home designation mismatch');
    if (/Psi Corps Starting/.test(ambassador.BoldText) !== deck.designations.includes('psi-corps')) fail('Psi Corps designation mismatch');
    if (deck.designations.includes('drakh')) fail('Drakh conversion must occur during play');
    // Only these printings grant one additional opening card.
    const extraOpeningCard = (ambassador.KeyID === 565 && ambassador.Name === "G'Kar")
      || (ambassador.KeyID === 198 && ambassador.Name === 'Captain Sheridan');
    const openingCount = extraOpeningCard ? 4 : 3;
    if (deck.opening.length !== openingCount || new Set(deck.opening).size !== openingCount) fail(openingCount === 3 ? 'expected three opening cards' : 'expected four opening cards');
    const openingTypes = new Set();
    for (const id of deck.opening) {
      if (!counts.has(id) || id === deck.ambassador || id === deck.secondaryAmbassador) fail('opening card missing or reused');
      const type = cards.get(id).typeName;
      if (openingTypes.has(type)) fail('opening types must differ');
      openingTypes.add(type);
    }
  }
}

export function buildLibrary(databasePath = defaultDatabasePath, seed = readSeed(), catalogPath = resolve(projectRoot, 'data.sqlite')) {
  if (resolve(databasePath) === resolve(catalogPath)) throw new Error('The card database is immutable; choose a separate deck library.');
  const catalog = new DatabaseSync(catalogPath, { readOnly: true });
  let cards;
  try {
    cards = new Map(catalog.prepare(`SELECT c.*, t.CardTypeText typeName, r.RaceName raceName
      FROM CardInformation c JOIN CardType t ON t.KeyID=c.Type JOIN Races r ON r.KeyID=c.Race`)
      .all().map(c => [c.KeyID, c]));
  } finally { catalog.close(); }
  validateSeed(seed, cards);
  const db = new DatabaseSync(databasePath);
  try {
    db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
    db.exec('BEGIN IMMEDIATE');
    const storedVersion = db.prepare("SELECT value FROM deck_library_meta WHERE key='schema_version'").get();
    if (storedVersion && storedVersion.value !== '1') throw new Error('Unsupported deck library schema');
    db.prepare('INSERT OR REPLACE INTO deck_library_meta VALUES (?, ?)').run('schema_version', '1');
    db.prepare('INSERT OR REPLACE INTO deck_library_meta VALUES (?, ?)').run('seed_version', String(seed.version));
    for (const source of seed.sources) db.prepare(`INSERT INTO research_source VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title,url=excluded.url,published_date=excluded.published_date,
      retrieved_on=excluded.retrieved_on,note=excluded.note`)
      .run(source.id, source.title, source.url, source.publishedDate, seed.retrievedOn, source.note);
    for (const deck of seed.decks) {
      // Replace only these curated IDs; preserve any separately authored deck rows.
      db.prepare('DELETE FROM deck WHERE id=?').run(deck.id);
      db.prepare('INSERT INTO deck VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(deck.id, deck.faction, deck.race, deck.title, deck.description, deck.ruleset, deck.format,
          deck.construction, deck.conversion ?? null, seed.retrievedOn);
      db.prepare('INSERT INTO deck_context VALUES (?, ?)').run(deck.id, JSON.stringify(deck.contextualCards ?? []));
      for (const entry of deck.cards) {
        const card = cards.get(entry.printingId);
        db.prepare(`INSERT INTO card_reference VALUES (?, ?, ?, ?, ?) ON CONFLICT(printing_id) DO UPDATE SET
          name=excluded.name,primary_type=excluded.primary_type,race=excluded.race`)
          .run(entry.printingId, `owner:${entry.printingId}`, card.Name, card.typeName.toLowerCase(), card.raceName);
        db.prepare('INSERT INTO deck_card VALUES (?, ?, ?)').run(deck.id, entry.printingId, entry.count);
      }
      const opening = [[deck.ambassador, 'ambassador'], ...deck.opening.map(id => [id, 'hand'])];
      if (deck.secondaryAmbassador) opening.push([deck.secondaryAmbassador, 'secondary-ambassador']);
      opening.forEach(([id, role], index) => db.prepare('INSERT INTO deck_opening VALUES (?, ?, ?, ?)').run(deck.id, id, role, index));
      for (const id of deck.requiredPackages) db.prepare('INSERT INTO deck_package VALUES (?, ?)').run(deck.id, id);
      for (const designation of deck.designations) db.prepare('INSERT INTO deck_designation VALUES (?, ?)').run(deck.id, designation);
      for (const id of deck.sourceIds) db.prepare('INSERT INTO deck_source VALUES (?, ?)').run(deck.id, id);
    }
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Invalid deck library references');
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  } finally { db.close(); }
  return databasePath;
}

/** Returns a DeckList-compatible value plus its saved strategy and setup metadata. */
export function loadDefaultDeck(id, databasePath = defaultDatabasePath) {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const row = db.prepare('SELECT * FROM deck_summary WHERE id=?').get(id);
    if (!row) throw new Error(`Unknown default deck: ${id}`);
    return {
      ...row,
      contextualCards: db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='deck_context'").get()
        ? JSON.parse(db.prepare('SELECT rules FROM deck_context WHERE deck_id=?').get(id)?.rules ?? '[]') : [],
      deck: { factionRace: row.faction_race, cards: db.prepare(`SELECT r.definition_id AS definitionId, c.count
        FROM deck_card c JOIN card_reference r USING(printing_id) WHERE c.deck_id=? ORDER BY c.printing_id`).all(id) },
      opening: db.prepare(`SELECT r.definition_id AS definitionId, o.role FROM deck_opening o
        JOIN card_reference r USING(printing_id) WHERE o.deck_id=? ORDER BY o.position`).all(id),
      designations: db.prepare('SELECT designation FROM deck_designation WHERE deck_id=? ORDER BY designation').all(id).map(r => r.designation),
      requiredPackages: db.prepare('SELECT package_id FROM deck_package WHERE deck_id=? ORDER BY package_id').all(id).map(r => r.package_id),
      sources: db.prepare(`SELECT s.* FROM research_source s JOIN deck_source ds ON ds.source_id=s.id WHERE ds.deck_id=? ORDER BY s.id`).all(id),
    };
  } finally { db.close(); }
}

if (process.argv[1] && cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))) {
  const path = buildLibrary(process.argv[2] ? resolve(process.argv[2]) : defaultDatabasePath);
  console.log(`Saved ${readSeed().decks.length} researched default decks to ${path}`);
}
