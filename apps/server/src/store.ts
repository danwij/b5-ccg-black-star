import type { MatchState } from "@b5/engine-kernel";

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
