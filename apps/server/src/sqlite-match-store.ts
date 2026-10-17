import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { MatchState } from "@b5/engine-kernel";
import type { MatchStore, PersistedMatch } from "./store";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS match_snapshots (
  match_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  snapshot TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS match_events (
  match_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (match_id, sequence)
);
`;

/**
 * Writable match persistence. Uses a separate SQLite file from the read-only
 * owner card catalog (`data.sqlite`).
 */
export class SqliteMatchStore implements MatchStore {
  private readonly db: DatabaseSync;

  constructor(databasePath: string) {
    mkdirSync(dirname(databasePath), { recursive: true });
    this.db = new DatabaseSync(databasePath);
    this.db.exec(SCHEMA);
  }

  async save(match: PersistedMatch): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO match_snapshots (match_id, version, snapshot) VALUES (?, ?, ?)
         ON CONFLICT(match_id) DO UPDATE SET version = excluded.version, snapshot = excluded.snapshot`,
      )
      .run(match.matchId, match.version, JSON.stringify(match.snapshot));
  }

  async load(matchId: string): Promise<PersistedMatch | null> {
    const row = this.db.prepare("SELECT version, snapshot FROM match_snapshots WHERE match_id = ?").get(matchId) as
      | { version: number; snapshot: string }
      | undefined;
    if (!row) return null;
    return { matchId, version: Number(row.version), snapshot: JSON.parse(String(row.snapshot)) as MatchState };
  }

  async append(matchId: string, sequence: number, payload: unknown): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO match_events (match_id, sequence, payload) VALUES (?, ?, ?)
         ON CONFLICT(match_id, sequence) DO NOTHING`,
      )
      .run(matchId, sequence, JSON.stringify(payload));
  }

  close(): void {
    this.db.close();
  }
}
