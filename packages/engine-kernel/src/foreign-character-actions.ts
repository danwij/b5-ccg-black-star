/** Action categories are the rulebook's Action Details, rather than card ability names. */
export type NativeCharacterActionKind =
  | "sponsor" | "promote" | "build" | "effect"
  | "lead" | "participate" | "attack" | "heal";

export interface NativeCharacterActor {
  actor: string;
  id: string;
  generation: number;
  kind: NativeCharacterActionKind;
  conflictId?: string;
  paymentKey?: string;
}

/** Permission to perform one action never changes the physical controller or owner. */
export interface ForeignCharacterAction {
  id: string;
  kind: "draal" | "puppeteer" | "racial" | "sworn";
  director: string;
  actionFaction: string;
  payer: string;
  paymentKey?: string;
  controller: string;
  targetId: string;
  targetGeneration: number;
  sourceId: string;
  sourceGeneration: number;
  turn: number;
  rotationPrepaid: boolean;
  rotationConsumed?: boolean;
  rotationSequence?: number;
  eventPlayId?: string;
  eventSequence?: number;
  committedActionId?: string;
  selectedOption?: string;
  parent?: ForeignCharacterAction;
}

export interface NativeCharacterActionOccurrence extends NativeCharacterActor {
  turn: number;
  actionId?: string;
  rotationSequence?: number;
  grantingSourceId?: string;
}
