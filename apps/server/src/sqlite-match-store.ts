import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { MatchState } from "@b5/engine-kernel";
import type { MatchStore, PersistedMatch } from "./store";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS match_snapshots (
  match_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  lobby_id TEXT,
  seats_json TEXT,
  private_code TEXT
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
    this.migrate();
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_match_private_code ON match_snapshots(private_code)");
  }

  private migrate(): void {
    const columns = this.db.prepare("PRAGMA table_info(match_snapshots)").all() as Array<{ name: string }>;
    const names = new Set(columns.map((column) => column.name));
    if (!names.has("lobby_id")) this.db.exec("ALTER TABLE match_snapshots ADD COLUMN lobby_id TEXT");
    if (!names.has("seats_json")) this.db.exec("ALTER TABLE match_snapshots ADD COLUMN seats_json TEXT");
    if (!names.has("private_code")) this.db.exec("ALTER TABLE match_snapshots ADD COLUMN private_code TEXT");
  }

  async save(match: PersistedMatch): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO match_snapshots (match_id, version, snapshot, lobby_id, seats_json, private_code) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(match_id) DO UPDATE SET
           version = excluded.version,
           snapshot = excluded.snapshot,
           lobby_id = excluded.lobby_id,
           seats_json = excluded.seats_json,
           private_code = excluded.private_code`,
      )
      .run(
        match.matchId,
        match.version,
        JSON.stringify(match.snapshot),
        match.lobbyId ?? null,
        match.seats ? JSON.stringify(match.seats) : null,
        match.privateCode ?? null,
      );
  }

  async load(matchId: string): Promise<PersistedMatch | null> {
    const row = this.db
      .prepare("SELECT version, snapshot, lobby_id, seats_json, private_code FROM match_snapshots WHERE match_id = ?")
      .get(matchId) as
      | { version: number; snapshot: string; lobby_id: string | null; seats_json: string | null; private_code: string | null }
      | undefined;
    if (!row) return null;
    return this.rowToMatch(matchId, row);
  }

  async loadByPrivateCode(code: string): Promise<PersistedMatch | null> {
    const normalized = code.trim().toUpperCase();
    const row = this.db
      .prepare(
        "SELECT match_id, version, snapshot, lobby_id, seats_json, private_code FROM match_snapshots WHERE upper(private_code) = ?",
      )
      .get(normalized) as
      | {
          match_id: string;
          version: number;
          snapshot: string;
          lobby_id: string | null;
          seats_json: string | null;
          private_code: string | null;
        }
      | undefined;
    if (!row) return null;
    return this.rowToMatch(row.match_id, row);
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

  private rowToMatch(
    matchId: string,
    row: {
      version: number;
      snapshot: string;
      lobby_id: string | null;
      seats_json: string | null;
      private_code: string | null;
    },
  ): PersistedMatch {
    return {
      matchId,
      version: Number(row.version),
      snapshot: JSON.parse(String(row.snapshot)) as MatchState,
      lobbyId: row.lobby_id ?? undefined,
      seats: row.seats_json ? (JSON.parse(String(row.seats_json)) as PersistedMatch["seats"]) : undefined,
      privateCode: row.private_code,
    };
  }
}
