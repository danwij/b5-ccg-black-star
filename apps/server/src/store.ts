import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { MatchState } from "@b5/engine-kernel";

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export interface PersistedMatch {
  matchId: string;
  version: number;
  snapshot: MatchState;
}

export interface MatchStore {
  save(match: PersistedMatch): Promise<void>;
  load(matchId: string): Promise<PersistedMatch | null>;
  append(matchId: string, sequence: number, payload: unknown): Promise<void>;
}

export class MemoryMatchStore implements MatchStore {
  readonly matches = new Map<string, PersistedMatch>();
  readonly events: Array<{ matchId: string; sequence: number; payload: unknown }> = [];

  async save(match: PersistedMatch): Promise<void> {
    this.matches.set(match.matchId, structuredClone(match));
  }

  async load(matchId: string): Promise<PersistedMatch | null> {
    const found = this.matches.get(matchId);
    return found ? structuredClone(found) : null;
  }

  async append(matchId: string, sequence: number, payload: unknown): Promise<void> {
    this.events.push({ matchId, sequence, payload });
  }
}

export class PostgresMatchStore implements MatchStore {
  constructor(private readonly db: Queryable) {}

  static schemaSql(): string {
    const here = dirname(fileURLToPath(import.meta.url));
    return readFileSync(join(here, "schema.sql"), "utf8");
  }

  async ensureSchema(): Promise<void> {
    await this.db.query(PostgresMatchStore.schemaSql());
  }

  async save(match: PersistedMatch): Promise<void> {
    await this.db.query(
      `INSERT INTO match_snapshots (match_id, version, snapshot) VALUES ($1, $2, $3)
       ON CONFLICT (match_id) DO UPDATE SET version = EXCLUDED.version, snapshot = EXCLUDED.snapshot`,
      [match.matchId, match.version, JSON.stringify(match.snapshot)],
    );
  }

  async load(matchId: string): Promise<PersistedMatch | null> {
    const result = await this.db.query("SELECT version, snapshot FROM match_snapshots WHERE match_id = $1", [matchId]);
    const row = result.rows[0];
    if (!row) return null;
    const snapshot = typeof row.snapshot === "string" ? JSON.parse(row.snapshot) : row.snapshot;
    return { matchId, version: Number(row.version), snapshot };
  }

  async append(matchId: string, sequence: number, payload: unknown): Promise<void> {
    await this.db.query(
      `INSERT INTO match_events (match_id, sequence, payload) VALUES ($1, $2, $3)
       ON CONFLICT (match_id, sequence) DO NOTHING`,
      [matchId, sequence, JSON.stringify(payload)],
    );
  }
}
