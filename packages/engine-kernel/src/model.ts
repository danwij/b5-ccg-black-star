import type {
  AbilityName,
  CommandResult,
  FactionSetup,
  MarkName,
  PhaseName,
  PublicEvent,
  ResolvedRules,
  ZoneName,
} from "@b5/rules-api";

export interface ContinuousMod {
  ability: AbilityName;
  amount: number;
  until: "endOfTurn" | "whileSourceInPlay";
  sourceId: string;
  createsPsi: boolean;
}

export interface CardInstance {
  id: string;
  definitionId: string;
  ownerSeat: string;
  controllerSeat: string;
  zone: ZoneName;
  rotated: boolean;
  neutralized: boolean;
  neutralizedAtTurn: number | null;
  normalDamage: number;
  severeDamage: number;
  marks: Partial<Record<MarkName, number>>;
  entryGeneration: number;
  secretKey: string;
  faceDown: boolean;
  attachedTo: string | null;
  leaderOf: string | null;
  sustainLeadership: boolean;
  continuous: ContinuousMod[];
  printedDelta: Partial<Record<AbilityName, number>>;
  zeroed: boolean;
  resolutionDouble: boolean;
  chaos: number;
  suppressed: boolean;
  /** Prior controller when a location is captured (POL04). */
  capturedFromSeat: string | null;
  captureMethod: "war" | null;
}

export interface FactionState {
  seatId: string;
  race: string;
  factionId: string;
  displayName: string;
  designations: string[];
  originalRace: string;
  influenceRating: number;
  appliedInfluence: number;
  temporaryInfluence: number;
  unrest: number;
  eliminated: boolean;
  forfeitCause: string | null;
  standardVictoryEligible: boolean;
  powerBonus: number;
  thresholdReduction: number;
  sponsorDiscount: number;
  ambassadorInstanceId: string | null;
  conflictDeclared: boolean;
  healRotations: string[];
  mercenaryBids: Record<string, number>;
  drakh: boolean;
  psiCorps: boolean;
  homeFaction: boolean;
  voteWeight: number;
}

export interface Commitment {
  instanceId: string;
  seatId: string;
  sideSeat: string;
  role: "support" | "oppose" | "attack" | "leader";
  sourceAbility: AbilityName;
  asAbility: AbilityName;
}

export interface ConflictState {
  id: string;
  origin: "card" | "agenda" | "war";
  initiatorSeat: string;
  type: string;
  cardInstanceId: string | null;
  behaviorId: string;
  faceDown: boolean;
  status: "declared" | "initiated" | "canceled" | "resolved";
  resolveFirst: boolean;
  rewardMargin: number | null;
  multiSide: boolean;
  war: boolean;
  automaticOpposition: number;
  targetLocationId: string | null;
  targetFactionSeat: string | null;
  commitments: Commitment[];
  won: boolean | null;
  rewardThresholdMet: boolean | null;
  contested: boolean | null;
  support: number;
  opposition: number;
  sides: Record<string, number>;
  declarationOrder: number;
  immediateAftermaths: string[];
  selectedFilter: { type: string; won: boolean } | null;
}

export interface OperationRecord {
  id: string;
  kind: "gainInfluence" | "buildInfluence" | "uniqueUse" | "damage" | "other";
  seatId: string;
  amount: number;
  reversible: boolean;
  reversed: boolean;
  irreversibility?: string;
}

export interface ChoiceOption {
  id: string;
  label: string;
}

export interface PendingChoice {
  decisionId: string;
  chooserSeat: string;
  kind: string;
  optional: boolean;
  visibility: "public" | "chooser";
  prompt: string;
  publicPrompt: string;
  options: ChoiceOption[];
  min: number;
  max: number;
  resume: Record<string, unknown>;
}

export interface GrantLink {
  sourceInstanceId: string;
  mark: MarkName;
  amount: number;
  recipientSeat: string;
}

export interface MatchState {
  matchId: string;
  version: number;
  manifest: ResolvedRules;
  status: "setup" | "playing" | "finished";
  turn: number;
  phase: PhaseName;
  substep: string;
  initiative: string[];
  factions: FactionState[];
  instances: Record<string, CardInstance>;
  conflicts: ConflictState[];
  tensions: Record<string, number>;
  civilWarRaces: string[];
  relations: Array<{ id: string; kind: string; parties: string[]; duringCivilWar: boolean }>;
  babylon5Influence: number;
  shadowInfluence: number;
  vorlonInfluence: number;
  shadowWar: boolean;
  isa: { exists: boolean; founderSeat: string | null; members: string[] };
  pending: PendingChoice | null;
  events: PublicEvent[];
  randomState: number;
  randomLog: string[];
  operations: OperationRecord[];
  usedUnique: string[];
  removedPersonalities: string[];
  receipts: Record<string, CommandResult>;
  acknowledged: Record<string, boolean>;
  decksSubmitted: Record<string, boolean>;
  openingsSelected: Record<string, boolean>;
  deckOrder: Record<string, string[]>;
  resumeStack: Array<{ type: "after-action" | "after-mercenary"; actor: string; substantive: boolean }>;
  nextSerial: number;
  sequence: number;
  readyRounds: number;
  activeSeat: string | null;
  passMarks: string[];
  cursor: number;
  resolutionQueue: string[];
  aftermathMarks: string[];
  grantLinks: GrantLink[];
  preferences: Record<string, { autoDeclineOptional: boolean }>;
  winners: Array<{ seatId: string; method: string }>;
  fractionProbe: { rounded: number; groups: number } | null;
  costProbe: { defined: boolean; value: number | null } | null;
  triggerSerial: number;
  revealedThisTrigger: string[];
  responseQueue: string[];
  responseIndex: number;
  lastChanceSequence: Record<string, number>;
  actionOrdinal: Record<string, number>;
  configFrozen: boolean;
  mercenaryTie: boolean;
  currentArgs: Record<string, unknown>;
  deckBottomsArePrivate: true;
}

export function tensionKey(from: string, to: string): string {
  return `${from}->${to}`;
}

export function createMatchState(matchId: string, manifest: ResolvedRules, seats: FactionSetup[], seed: number): MatchState {
  const factions: FactionState[] = seats.map((seat) => ({
    seatId: seat.seatId,
    race: seat.race,
    factionId: seat.factionId,
    displayName: seat.displayName,
    designations: [...seat.designations],
    originalRace: seat.race,
    influenceRating: 4,
    appliedInfluence: 0,
    temporaryInfluence: 0,
    unrest: seat.race === "Non-Aligned" ? 2 : 1,
    eliminated: false,
    forfeitCause: null,
    standardVictoryEligible: true,
    powerBonus: 0,
    thresholdReduction: 0,
    sponsorDiscount: 0,
ambassadorInstanceId: null,
      conflictDeclared: false,
      healRotations: [],
    mercenaryBids: {},
    drakh: seat.designations.includes("drakh"),
    psiCorps: seat.designations.includes("psi-corps"),
    homeFaction: seat.designations.includes("home-faction"),
    voteWeight: 0,
  }));
  const races = [...new Set(seats.map((seat) => seat.race))];
  const tensions: Record<string, number> = {};
  for (const from of races) {
    for (const to of races) {
      if (from === to) continue;
      tensions[tensionKey(from, to)] = initialTension(from, to);
    }
  }
  for (let i = 0; i < seats.length; i += 1) {
    for (let j = i + 1; j < seats.length; j += 1) {
      if (seats[i].race === seats[j].race) {
        tensions[tensionKey(seats[i].factionId, seats[j].factionId)] = 2;
        tensions[tensionKey(seats[j].factionId, seats[i].factionId)] = 2;
      }
    }
  }
  return {
    matchId,
    version: 0,
    manifest,
    status: "setup",
    turn: 0,
    phase: "setup",
    substep: "decks",
    initiative: [],
    factions,
    instances: {},
    conflicts: [],
    tensions,
    civilWarRaces: [],
    relations: [],
    babylon5Influence: 4,
    shadowInfluence: 4,
    vorlonInfluence: 4,
    shadowWar: false,
    isa: { exists: false, founderSeat: null, members: [] },
    pending: null,
    events: [],
    randomState: seed >>> 0,
    randomLog: [],
    operations: [],
    usedUnique: [],
    removedPersonalities: [],
    receipts: {},
    acknowledged: {},
    decksSubmitted: {},
    openingsSelected: {},
    deckOrder: {},
    resumeStack: [],
    nextSerial: 1,
    sequence: 0,
    readyRounds: 0,
    activeSeat: null,
    passMarks: [],
    cursor: 0,
    resolutionQueue: [],
    aftermathMarks: [],
    grantLinks: [],
    preferences: {},
    winners: [],
    fractionProbe: null,
    costProbe: null,
    triggerSerial: 0,
    revealedThisTrigger: [],
    responseQueue: [],
    responseIndex: 0,
    lastChanceSequence: {},
    actionOrdinal: {},
    configFrozen: false,
    mercenaryTie: false,
    currentArgs: {},
    deckBottomsArePrivate: true,
  };
}

function initialTension(a: string, b: string): number {
  const key = [a, b].sort().join("|");
  if (key === "Centauri|Human") return 1;
  if (key === "Human|Minbari") return 3;
  if (key === "Centauri|Narn") return 4;
  return 2;
}

export function activeFactions(state: MatchState): FactionState[] {
  return state.factions.filter((faction) => !faction.eliminated && !faction.forfeitCause);
}
