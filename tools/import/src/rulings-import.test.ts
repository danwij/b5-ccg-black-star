import { spawnSync } from "node:child_process";
import { mkdtempSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

it("reimports without duplicates, records source gaps, and preserves card rows", () => {
  const directory = mkdtempSync(join(tmpdir(), "b5-rulings-"));
  const database = join(directory, "data.sqlite");
  try {
    copyFileSync(resolve("data.sqlite"), database);
    const query = () => {
      const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
        import { DatabaseSync } from 'node:sqlite';
        import { createHash } from 'node:crypto';
        const db = new DatabaseSync(process.argv[1], { readOnly: true });
        console.log(JSON.stringify({
          cards: createHash('sha256').update(JSON.stringify(db.prepare('SELECT * FROM CardInformation ORDER BY KeyID').all())).digest('hex'),
          rulings: db.prepare('SELECT count(*) AS n FROM Ruling').get().n,
          links: db.prepare('SELECT count(*) AS n FROM CardRuling').get().n,
          statuses: db.prepare('SELECT status, count(*) AS n FROM RulingSourceEntry GROUP BY status ORDER BY status').all(),
          invalid: db.prepare('PRAGMA foreign_key_check').all(),
        })); db.close();`, database], { encoding: "utf8" });
      expect(result.status, result.stderr).toBe(0);
      return JSON.parse(result.stdout);
    };
    const before = query();
    for (let i = 0; i < 2; i++) {
      const result = spawnSync(process.execPath, [resolve("tools/import/src/migrate-rulings.mjs"), database], { encoding: "utf8" });
      expect(result.status, result.stderr).toBe(0);
      expect(query()).toEqual(before);
    }
    expect(before.rulings).toBe(1702);
    expect(before.links).toBeGreaterThan(2000);
    expect(before.invalid).toEqual([]);
    expect(before.statuses).toContainEqual({ status: "empty-source", n: 2 });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 15000);
