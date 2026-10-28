import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildLibrary, loadDefaultDeck, projectRoot, readSeed } from './library.mjs';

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
