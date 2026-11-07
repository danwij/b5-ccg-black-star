import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INITIAL_SOURCE_NAMES, INITIAL_CUSTOM_NAMES, migrateConflictTokenNames } from "./migrate-conflict-token-names.mjs";

test("token-name migration preserves printed data, both printings, pending names and later custom names", () => {
  const dir = mkdtempSync(join(tmpdir(), "b5-token-names-")), path = join(dir, "cards.sqlite");
  let db = new DatabaseSync(path);
  try {
    db.exec("CREATE TABLE CardInformation (KeyID INTEGER PRIMARY KEY, Name TEXT, EffectsText TEXT)");
    const pending = ["Unconfigured source"];
    const insert = db.prepare("INSERT INTO CardInformation(Name, EffectsText) VALUES (?, ?)");
    for (const name of [...INITIAL_SOURCE_NAMES, ...Object.keys(INITIAL_CUSTOM_NAMES), "Psi Corps Intelligence", ...pending]) insert.run(name, `Printed text for ${name}`);
    const before = db.prepare("SELECT KeyID, Name, EffectsText FROM CardInformation ORDER BY KeyID").all();
    db.close();
    assert.equal(migrateConflictTokenNames(path).updated, INITIAL_SOURCE_NAMES.length + Object.keys(INITIAL_CUSTOM_NAMES).length + 1);
    db = new DatabaseSync(path);
    assert.deepEqual(db.prepare("SELECT KeyID, Name, EffectsText FROM CardInformation ORDER BY KeyID").all(), before);
    assert.equal(db.prepare("SELECT count(*) AS n FROM CardInformation WHERE Name = 'Psi Corps Intelligence' AND ConflictTokenName = Name").get().n, 2);
    for (const name of pending) assert.equal(db.prepare("SELECT ConflictTokenName FROM CardInformation WHERE Name = ?").get(name).ConflictTokenName, null);
    for (const [name, tokenName] of Object.entries(INITIAL_CUSTOM_NAMES)) assert.equal(db.prepare("SELECT ConflictTokenName FROM CardInformation WHERE Name = ?").get(name).ConflictTokenName, tokenName);
    db.prepare("UPDATE CardInformation SET ConflictTokenName = ? WHERE Name = ?").run("Custom token name", "Media Circus");
    assert.throws(() => db.prepare("UPDATE CardInformation SET ConflictTokenName = '' WHERE Name = 'Media Circus'").run());
    db.close();
    assert.equal(migrateConflictTokenNames(path).updated, 0);
    db = new DatabaseSync(path);
    assert.equal(db.prepare("SELECT ConflictTokenName FROM CardInformation WHERE Name = 'Media Circus'").get().ConflictTokenName, "Custom token name");
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  } finally {
    if (db.isOpen) db.close();
    rmSync(path, {force: true});
    rmdirSync(dir);
  }
});
