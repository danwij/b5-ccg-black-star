import type { MatchState } from "@b5/engine-kernel";
import type { DeckList } from "@b5/rules-api";

export interface PersistedLobbySeat {
  deckSelectionId?: string;
  deckName?: string;
  resolvedDeck?: DeckList;
  humanDeckId?: string;
  openingRecipe?: {ambassadorDefinitionId:string;otherDefinitionIds:string[];secondaryDefinitionId?:string};
  computerDeckId?: string;
  token: string;
  seatId: string;
  displayName: string;
  race: string;
  designations?: string[];
  controller: "human" | "computer";
  computerPolicy?: "heuristic";
  computerPlayerId?: string;
  computerPlayerHash?: string;
}

export interface PersistedMatch {
  matchId: string;
  version: number;
  snapshot: MatchState;
  /** Present when the match was hosted through the gateway lobby. */
  lobbyId?: string;
  seats?: PersistedLobbySeat[];
  /** Short join code for private rooms (not practice). */
  privateCode?: string | null;
}

export interface MatchStore {
  save(match: PersistedMatch): Promise<void>;
  load(matchId: string): Promise<PersistedMatch | null>;
  loadByPrivateCode?(code: string): Promise<PersistedMatch | null>;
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

  async loadByPrivateCode(code: string): Promise<PersistedMatch | null> {
    const normalized = code.trim().toUpperCase();
    for (const match of this.matches.values()) {
      if (match.privateCode?.toUpperCase() === normalized) return structuredClone(match);
    }
    return null;
  }

  async append(matchId: string, sequence: number, payload: unknown): Promise<void> {
    this.events.push({ matchId, sequence, payload });
  }
}
