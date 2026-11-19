/** Owner-approved finite Monitored Deal policy; this is not a historical erratum. */
export const MONITORED_POLICY_VERSION = "owner-2026-11-18-v1" as const;
export interface MonitoredEntryRef { id: string; generation: number }
export interface MonitoredClock { turn: number; sequence: number; phase: string }
export type MonitoredConflictType = "diplomacy" | "intrigue" | "military" | "psi" | "leadership" | "untyped";
export type MonitoredConflictSelector =
  | { kind: "exact"; conflictId: string }
  | { kind: "next"; initiatorSeat: string; types?: MonitoredConflictType[]; targetSeat?: string };
export type MonitoredEnd =
  | { kind: "turn"; turn: number }
  | { kind: "match" }
  | { kind: "entry-leaves"; entry: MonitoredEntryRef };
export type MonitoredPublicCondition =
  | { kind: "entry-left"; entry: MonitoredEntryRef }
  | { kind: "war-started"; parties: [string, string] }
  | { kind: "conflict-initiated"; selector: Exclude<MonitoredConflictSelector, {kind:"exact"}> }
  | { kind: "turn-started"; turn: number };
export type MonitoredCondition =
  | { kind: "clause-fulfilled"; clauseId: string }
  | { kind: "public-event"; event: MonitoredPublicCondition };
export interface MonitoredClauseBase {
  id: string;
  obligatedSeat: string;
  beneficiarySeat: string;
  until: MonitoredEnd;
  condition?: MonitoredCondition;
  /** One current period is materialized, even for a large user-entered count. */
  recurrence?: { firstTurn: number; periods: number };
}
export type MonitoredClause = MonitoredClauseBase & (
  | { kind: "no-character-attack" | "no-fleet-attack" | "no-opposition" | "no-war" }
  | { kind: "no-targeted-conflict"; types?: MonitoredConflictType[] }
  | { kind: "support"; conflict: MonitoredConflictSelector; minimum: number; existingContributions: boolean }
  | { kind: "commit"; conflict: MonitoredConflictSelector; entry: MonitoredEntryRef }
  | { kind: "vote"; ballotId: string; entitlementIds: string[]; optionId: string; votes: number | "all" }
);
export interface MonitoredTerms { parties: [string, string]; clauses: MonitoredClause[] }
export interface MonitoredSource {
  sourceId: string;
  sourceGeneration: number;
  sourcePlayId: string;
  monitor: MonitoredEntryRef;
  rotationSequence: number;
  rotationEffectId?: string;
}
export interface MonitoredContext {
  id: string;
  proposerSeat: string;
  source: MonitoredSource;
  createdAt: MonitoredClock;
  expiresTurn: number;
  status: "available" | "drafting" | "accepted" | "closed" | "reversed";
  closeReason?: string;
  /** Suspended by source reversal; never revives a declined/rejected/expired context. */
  reversedFrom?: "available" | "drafting";
}
export interface MonitoredDraft {
  id: string;
  contextId: string;
  revision: number;
  fingerprint: string;
  authorSeat: string;
  terms: MonitoredTerms;
  acceptedBy: string[];
  /** Draft projections are restricted to these two seats. */
  audience: [string, string];
}
export type MonitoredProgressStatus = "waiting" | "due" | "fulfilled" | "impossible" | "ended";
export interface MonitoredClauseProgress {
  clauseId: string;
  period: number;
  status: MonitoredProgressStatus;
  activatedAt?: MonitoredClock;
  selectedConflictId?: string;
  selectedAtSequence?: number;
  fulfilledAt?: MonitoredClock;
  reason?: string;
  requiredVotes?: number;
  voteUnits?: Array<{eventId: string; entitlementId: string; votes: number}>;
}
export interface MonitoredFulfillmentReceipt {
  id: string;
  clauseId: string;
  period: number;
  at: MonitoredClock;
  eventId: string;
}
export interface MonitoredPenaltyReceipt {
  id: string;
  seat: string;
  kind: "breach" | "inability";
  clauseIds: string[];
  at: MonitoredClock;
  reversed: boolean;
}
export interface MonitoredContract {
  id: string;
  contextId: string;
  policyVersion: typeof MONITORED_POLICY_VERSION;
  source: MonitoredSource;
  revision: number;
  fingerprint: string;
  terms: MonitoredTerms;
  acceptedAt: MonitoredClock;
  audience: "public";
  status: "active" | "ended";
  endedReason?: string;
  reversed: boolean;
  progress: MonitoredClauseProgress[];
  fulfillments: MonitoredFulfillmentReceipt[];
  penalties: MonitoredPenaltyReceipt[];
}
export interface MonitoredDealState {
  contexts: MonitoredContext[];
  drafts: MonitoredDraft[];
  contracts: MonitoredContract[];
  processedEventIds: string[];
}
export interface MonitoredEntryFact extends MonitoredEntryRef {
  controllerSeat: string;
  type: string;
  inPlay: boolean;
  public: boolean;
}
export interface MonitoredConflictFact {
  id: string;
  initiatorSeat: string;
  type: MonitoredConflictType;
  targetSeats: string[];
  status: "initiated" | "canceled" | "resolved";
  initiatedTurn: number;
  initiatedSequence: number;
}
export interface MonitoredBallotFact {
  id: string;
  open: boolean;
  optionIds: string[];
  entitlements: Array<{id: string; seat: string; controllerSeat: string; votes: number; remainingVotes: number; optionIds?: string[]}>;
}
/** Facts must come from native semantic attribution, never a whole supporting side total. */
export interface MonitoredSupportContribution {
  seat: string;
  amount: number;
  committedAtSequence: number;
  entry?: MonitoredEntryRef;
}
export interface MonitoredFacts {
  clock: MonitoredClock;
  activeSeats: string[];
  entries: MonitoredEntryFact[];
  conflicts: MonitoredConflictFact[];
  ballots: MonitoredBallotFact[];
}
export type MonitoredEvent = { id: string; at: MonitoredClock } & (
  | { kind: "conflict-initiated"; conflict: MonitoredConflictFact }
  | { kind: "conflict-canceled"; conflictId: string }
  | { kind: "support-evaluated"; conflictId: string; contributions: MonitoredSupportContribution[] }
  | { kind: "committed"; actor: string; entry: MonitoredEntryRef; conflictId: string; role: "support" | "oppose"; actionId: string }
  | { kind: "vote-cast"; /** Actual native directing chooser for these exact entitlement units. */ actor: string; ballotId: string; entitlementId: string; optionId: string; votes: number }
  | { kind: "ballot-closed"; ballotId: string }
  | { kind: "action-round-closed" }
  | { kind: "turn-started" }
  | { kind: "turn-ended" }
  | { kind: "entry-left"; entry: MonitoredEntryRef }
  | { kind: "war-started"; parties: [string, string] }
  | { kind: "eliminated"; seat: string }
  | { kind: "match-ended" }
  | { kind: "objective-inability"; contractId: string; seat: string; clauseIds: string[]; reason: string }
);
export type MonitoredAction = {
  /** Native directing/choosing actor, distinct from physical source ownership. */
  actor: string;
  actionFaction?: string;
  physicalController?: string;
  origin: "voluntary" | "mandatory" | "reversal";
  /** Stable semantic intent; excludes transport command ID and expected version. */
  intentId: string;
} & (
  | { kind: "attack"; targetType: "character" | "fleet"; targetController: string; target?: MonitoredEntryRef }
  | { kind: "oppose"; conflictId: string; initiatorSeat: string }
  | { kind: "war"; affectedSeats: string[] }
  | { kind: "initiate-conflict"; type: MonitoredConflictType; targetSeats: string[] }
  | { kind: "abandon-entry-duty"; entry: MonitoredEntryRef }
  | { kind: "cast-vote"; ballotId: string; entitlementId: string; optionId: string; votes: number; /** Native current-unit snapshot; remaining clause capacity comes from facts. */ remainingVotes: number }
  | { kind: "close-action-round"; unfulfilledDuties: Array<{contractId:string;clauseId:string}> }
);
export interface MonitoredBreachMatch { contractId: string; clauseIds: string[] }
export type MonitoredActionAssessment =
  | { kind: "allow" }
  | { kind: "requires-confirmation"; key: string; actor: string; matches: MonitoredBreachMatch[]; warning: string };
export type MonitoredEffect =
  | { id: string; kind: "influence-loss"; seat: string; amount: 2; contractId: string; sourcePlayId: string; reason: "breach" | "inability"; clauseIds: string[] }
  | { id: string; kind: "reverse-penalty" | "restore-penalty"; penaltyId: string; contractId: string; sourcePlayId: string }
  | { id: string; kind: "contract-ended"; contractId: string; reason: string }
  | { id: string; kind: "context-closed"; contextId: string; reason: string };
export interface MonitoredReduction { state: MonitoredDealState; effects: MonitoredEffect[] }
/** Structured commands are independent of the ordinary gameplay choice slot. */
export type MonitoredDealIntent =
  | { op: "propose" | "counter"; contextId: string; terms: MonitoredTerms; expectedRevision?: number }
  | { op: "accept"; contextId: string; revision: number; fingerprint: string }
  | { op: "reject" | "abandon"; contextId: string; expectedRevision?: number }
  | { op: "fulfill"; contractId: string; clauseId: string; actionId: string }
  | { op: "confirm-breach" | "cancel-breach"; key: string };
/** Only immutable accepted public terms and their public derived receipts. */
export interface MonitoredPublicSnapshot {
  /** Only current public native commitment identities, never arbitrary Seen state. */
  commitmentSequences?: Array<{key:string;actor:string;sequence:number}>;
  policyVersion: typeof MONITORED_POLICY_VERSION;
  contracts: MonitoredContract[];
}
export interface MonitoredDealProjection {
  /** Only the directing actor receives uncommitted semantic intent metadata. */
  warning?: Extract<MonitoredActionAssessment,{kind:"requires-confirmation"}>;
  fulfillmentChoices?: Array<{contractId:string;clauseId:string;actions:Array<{id:string;label:string}>}>;
  acceptanceOpen?: boolean;
  acceptanceReason?: string;
  /** Public facts only, supplied only to authorized context/draft parties. */
  authoring?: MonitoredFacts;
  contexts: MonitoredContext[];
  drafts: MonitoredDraft[];
  contracts: MonitoredContract[];
}
