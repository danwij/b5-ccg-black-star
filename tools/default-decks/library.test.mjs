import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildLibrary, loadDefaultDeck, projectRoot, readSeed, validateSeed } from './library.mjs';

test('contextual alternatives are validated even when the template is legal', () => {
  const catalog = new DatabaseSync(resolve(projectRoot, 'data.sqlite'), { readOnly: true });
  try {
    const cards = new Map(catalog.prepare(`SELECT c.*, t.CardTypeText typeName, r.RaceName raceName
      FROM CardInformation c JOIN CardType t ON t.KeyID=c.Type JOIN Races r ON r.KeyID=c.Race`)
      .all().map(c => [c.KeyID, c]));
    const seed = readSeed(), deck = seed.decks.find(deck => deck.id === 'centauri-home-intrigue');
    const rule = { printingId: 1303, name: 'Security Fleet', opponentRace: 'Centauri', fallbackPrintingId: 1071, fallbackName: 'Patrol Fleet' };
    deck.contextualCards = [rule];
    validateSeed(seed, cards);
    // A fallback that duplicates a non-Multiple character must fail construction.
    rule.fallbackPrintingId = 826; rule.fallbackName = 'Lord Refa';
    assert.throws(() => validateSeed(seed, cards), /singleton/);
    rule.fallbackPrintingId = 1071; rule.fallbackName = 'Patrol Fleet';
    rule.printingId = deck.opening[0]; rule.name = deck.cards.find(card => card.printingId === rule.printingId).name;
    assert.throws(() => validateSeed(seed, cards), /setup cards/);
  } finally { catalog.close(); }
});

test('curated decks share at most 60 percent of their card slots by gameplay identity', () => {
  const db = new DatabaseSync(resolve(projectRoot, 'data.sqlite'), { readOnly: true });
  try {
    // Alternate printings count together; same-named fleets of different races do not.
    const identities = new Map(db.prepare('SELECT KeyID, Name, Type, Race FROM CardInformation').all()
      .map(card => [card.KeyID, JSON.stringify([card.Name, card.Type, card.Race])]));
    const decks = readSeed().decks.map(deck => {
      const counts = new Map();
      for (const card of deck.cards) {
        const identity = identities.get(card.printingId);
        assert.ok(identity, `Unknown printing ${card.printingId}`);
        counts.set(identity, (counts.get(identity) ?? 0) + card.count);
      }
      return { id: deck.id, counts };
    });
    for (let i = 0; i < decks.length; i++) for (let j = i + 1; j < decks.length; j++) {
      const a = decks[i], b = decks[j];
      const shared = [...a.counts].reduce((sum, [identity, count]) => sum + Math.min(count, b.counts.get(identity) ?? 0), 0);
      assert.ok(shared <= 36, `${a.id} and ${b.id} share ${shared}/60 slots; review their strategic identities`);
    }
  } finally { db.close(); }
});

test('curated lists reject duplicate non-Multiple characters without banning Multiple recruits or upgrades', () => {
  const catalog = new DatabaseSync(resolve(projectRoot, 'data.sqlite'), { readOnly: true });
  try {
    const cards = new Map(catalog.prepare(`SELECT c.*, t.CardTypeText typeName, r.RaceName raceName
      FROM CardInformation c JOIN CardType t ON t.KeyID=c.Type JOIN Races r ON r.KeyID=c.Race`)
      .all().map(c => [c.KeyID, c]));
    validateSeed(readSeed(), cards); // Includes Multiple recruits and distinct replacement upgrades.
    const seed = readSeed();
    const shadows = seed.decks.find(d => d.id === 'centauri-shadows');
    shadows.cards.find(c => c.name === 'Vir Cotto').count = 2;
    shadows.cards.find(c => c.name === 'Meditation').count -= 1;
    assert.throws(() => validateSeed(seed, cards), /singleton: Vir Cotto/);

    // Alternate printings must not bypass the character-identity check.
    const alternate = 999999;
    cards.set(alternate, { ...cards.get(1625), KeyID: alternate });
    shadows.cards.find(c => c.name === 'Vir Cotto').count = 1;
    shadows.cards.push({ printingId: alternate, name: 'Vir Cotto', count: 1 });
    assert.throws(() => validateSeed(seed, cards), /singleton: Vir Cotto/);

    const starved = readSeed();
    const deck = starved.decks[0];
    // Keep 60 cards while moving six conflict slots into events.
    for (const name of ['Affirmation of Power', 'Trade Pact']) deck.cards.find(c => c.name === name).count = 1;
    deck.cards.find(c => c.name === 'Test Their Mettle').count = 1;
    let slots = 6;
    for (const entry of deck.cards.filter(entry => cards.get(entry.printingId).typeName === 'Event')) {
      const added = Math.min(3 - entry.count, slots);
      entry.count += added;
      slots -= added;
    }
    assert.equal(slots, 0, 'fixture must preserve all 60 slots');
    assert.throws(() => validateSeed(starved, cards), /10–18 conflict cards/);
  } finally { catalog.close(); }
});

test('curated identity guards reject redundant Limited cards and ambassador aftermaths while preserving War Footing and Multiple', () => {
  const catalog = new DatabaseSync(resolve(projectRoot, 'data.sqlite'), { readOnly: true });
  try {
    const cards = new Map(catalog.prepare(`SELECT c.*, t.CardTypeText typeName, r.RaceName raceName
      FROM CardInformation c JOIN CardType t ON t.KeyID=c.Type JOIN Races r ON r.KeyID=c.Race`)
      .all().map(c => [c.KeyID, c]));
    validateSeed(readSeed(), cards);
    for (const [deckId, name, message] of [
      ['human-diplomacy', 'Earth', /copy allowance/],
      ['human-diplomacy', 'Oversight Committee', /copy allowance/],
      ['narn-war', 'First Battle Fleet', /copy allowance/],
      ['minbari-home-warriors', 'First Battle Fleet', /copy allowance \(2\)/],
      ['human-diplomacy', 'Diplomatic Advantage', /ambassador-only/],
      ['human-home-politics', 'Successful Manipulation', /ambassador-only/],
      ['centauri-home-intrigue', 'Exploit Opportunities', /ambassador-only/],
    ]) {
      const seed = readSeed(), deck = seed.decks.find(deck => deck.id === deckId);
      deck.cards.find(card => card.name === name).count++;
      deck.cards.find(card => card.name === 'Meditation').count--;
      assert.throws(() => validateSeed(seed, cards), message, `${deckId}: ${name}`);
    }
    // A different printing cannot bypass identity limits.
    const seed = readSeed(), deck = seed.decks.find(deck => deck.id === 'human-diplomacy');
    cards.set(999998, { ...cards.get(427), KeyID: 999998 });
    deck.cards.push({ printingId: 999998, name: 'Earth', count: 1 });
    deck.cards.find(card => card.name === 'Meditation').count--;
    assert.throws(() => validateSeed(seed, cards), /copy allowance/);
  } finally { catalog.close(); }
});

test('all faction lists persist with strategies, exact card IDs, legal openings and sources; rebuild is idempotent', () => {
  const directory = mkdtempSync(join(tmpdir(), 'b5-default-decks-'));
  const path = join(directory, 'decks.sqlite');
  const catalogPath = resolve(projectRoot, 'data.sqlite');
  const hash = () => createHash('sha256').update(readFileSync(catalogPath)).digest('hex');
  const before = hash();
  try {
    const seed = readSeed();
    buildLibrary(path);
    buildLibrary(path);
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT count(*) n FROM deck').get().n, 11);
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    } finally { db.close(); }
    for (const expected of seed.decks) {
      const actual = loadDefaultDeck(expected.id, path);
      assert.equal(actual.description, expected.description);
      assert.deepEqual(actual.contextualCards, expected.contextualCards ?? []);
      assert.equal(actual.card_count, 60);
      assert.equal(actual.deck.factionRace, expected.race);
      assert.deepEqual(actual.deck.cards.map(c => ({ ...c })), expected.cards.map(c => ({ definitionId: `owner:${c.printingId}`, count: c.count })));
      assert.deepEqual(actual.designations, [...expected.designations].sort());
      assert.deepEqual(actual.requiredPackages, [...expected.requiredPackages].sort());
      assert.deepEqual(actual.sources.map(s => s.id), [...expected.sourceIds].sort());
      assert.equal(actual.opening.filter(c => c.role === 'hand').length, 3);
      assert.equal(actual.opening.filter(c => c.role === 'ambassador').length, 1);
      assert.equal(actual.opening.length, expected.race === 'Non-Aligned' ? 5 : 4);
    }
    const drakh = loadDefaultDeck('drakh-pawns', path);
    assert.equal(drakh.deck.factionRace, 'Centauri');
    assert.ok(drakh.requiredPackages.includes('module-drakh'));
    assert.ok(!drakh.designations.includes('drakh'));
    assert.match(drakh.conversion_description, /during play/);
    assert.throws(() => loadDefaultDeck('Shadow', path), /Unknown default deck/);
    assert.equal(hash(), before, 'owner card database must remain byte-for-byte unchanged');
  } finally {
    rmSync(path, { force: true });
    rmdirSync(directory);
  }
});

test('invalid seed is rejected before writing and a failed import preserves existing saved decks', () => {
  const directory = mkdtempSync(join(tmpdir(), 'b5-default-decks-'));
  const path = join(directory, 'decks.sqlite');
  try {
    buildLibrary(path);
    for (const mutate of [
      s => { s.decks[0].cards[0].printingId = -1; },
      s => { s.decks[0].cards[0].count = 4; },
      s => { s.decks[0].cards[0].name = 'Wrong printing'; },
      s => { s.decks[0].opening = [1437, 660, 1016]; },
      s => { s.decks[0].description = ''; },
      s => { s.decks[0].race = 'Vorlon'; },
      s => { s.decks[0].sourceIds = ['missing']; },
    ]) {
      const seed = readSeed();
      mutate(seed);
      assert.throws(() => buildLibrary(path, seed));
      assert.equal(loadDefaultDeck('human-diplomacy', path).card_count, 60);
    }
    // A unique-faction collision occurs after writes begin; transaction must roll back.
    const db = new DatabaseSync(path);
    db.prepare("UPDATE deck SET faction='Human Home Faction' WHERE id='human-home-politics'").run();
    db.prepare("UPDATE deck SET faction='Reserved Human' WHERE id='human-diplomacy'").run();
    db.prepare("INSERT INTO deck SELECT 'custom-human', 'Human', faction_race, title, description, ruleset, format, construction_notes, conversion_description, researched_on FROM deck WHERE id='human-diplomacy'").run();
    db.close();
    assert.throws(() => buildLibrary(path), /UNIQUE/);
    assert.equal(loadDefaultDeck('human-diplomacy', path).faction, 'Reserved Human');
    assert.equal(loadDefaultDeck('human-diplomacy', path).card_count, 60);
    assert.throws(() => buildLibrary(resolve(projectRoot, 'data.sqlite')), /immutable/);
  } finally {
    rmSync(path, { force: true });
    rmdirSync(directory);
  }
});

test("four-card G'Kar requires four distinct opening types", () => {
 const db = new DatabaseSync(resolve(projectRoot,"data.sqlite"),{readOnly:true});
 try {
  const cards=new Map(db.prepare(`SELECT c.*, t.CardTypeText typeName, r.RaceName raceName FROM CardInformation c JOIN CardType t ON t.KeyID=c.Type JOIN Races r ON r.KeyID=c.Race`).all().map(c=>[c.KeyID,c]));
  const seed=readSeed(), deck=seed.decks.find(d=>d.race==="Narn"), old=deck.ambassador;
  deck.cards.find(c=>c.printingId===old).printingId=565;deck.cards.find(c=>c.printingId===565).name="G'Kar";deck.ambassador=565;
  assert.throws(()=>validateSeed(seed,cards),/four opening cards/);
  const types=new Set(deck.opening.map(id=>cards.get(id).typeName));
  const fourth=deck.cards.find(c=>c.printingId!==565&&!types.has(cards.get(c.printingId).typeName));assert.ok(fourth);
  deck.opening.push(fourth.printingId);validateSeed(seed,cards);
  deck.opening[3]=deck.opening[0];assert.throws(()=>validateSeed(seed,cards),/four opening cards/);
 } finally {db.close();}
});

test('only the extra-card Captain Sheridan printing imports a fourth opening card', () => {
  const directory = mkdtempSync(join(tmpdir(), 'b5-sheridan-opening-'));
  const path = join(directory, 'decks.sqlite');
  const seed = readSeed();
  const deck = seed.decks.find(deck => deck.id === 'human-diplomacy');
  const ambassador = deck.cards.find(card => card.printingId === deck.ambassador);
  const fourth = 39; // Affirmation of Power, a Conflict.
  try {
    Object.assign(ambassador, { printingId: 198, name: 'Captain Sheridan' });
    deck.ambassador = 198;
    assert.throws(() => buildLibrary(path, seed), /expected four opening cards/);

    deck.opening.push(fourth);
    buildLibrary(path, seed);
    const saved = loadDefaultDeck(deck.id, path);
    assert.equal(saved.card_count, 60);
    assert.deepEqual(saved.opening.map(card => [card.definitionId, card.role]), [
      ['owner:198', 'ambassador'],
      ['owner:1437', 'hand'],
      ['owner:16', 'hand'],
      ['owner:1016', 'hand'],
      ['owner:39', 'hand'],
    ]);

    deck.opening[3] = 894; // Meditation duplicates the opening Event type.
    assert.throws(() => buildLibrary(path, seed), /opening types must differ/);
    deck.opening[3] = fourth;
    ambassador.printingId = deck.ambassador = 199;
    assert.throws(() => buildLibrary(path, seed), /expected three opening cards/);
  } finally {
    rmSync(path, { force: true });
    rmdirSync(directory);
  }
});
