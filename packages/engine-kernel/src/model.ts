import type { DiscardOrderBatch } from "./discard-order";
import type { SpecialAttackSpec, CouncilVoteSpec, ConflictPolicyKind, TurnRuleKind, CombatRestriction, SustainedBoostSpec } from "@b5/card-behaviors";
import type {
  AbilityName,
  CommandResult,
  DeckList,
  FactionSetup,
  MarkName,
  MatchCommand,
  PhaseName,
  PublicEvent,
  ResolvedRules,
  ZoneName,
} from "@b5/rules-api";

/** A single packet, retaining its original attack/event provenance after recipient replacement. */
export interface DamageProposal {
  tacticsThreeHandled?:string[];
  gestaltHandled?:string[];
  allocatedAmount?:number;
  id: string;
  sourceId: string | null; sourceGeneration: number | null;
  sourceRefs?: Array<{id:string;generation:number}>;
  originalTargetId: string; originalTargetGeneration: number;
  recipientId: string; recipientGeneration: number;
  kind: "normal" | "severe";
  amount: number;
  attackAbility?: AbilityName;
  attack?: boolean;
  ignoreResistance?: boolean;
  wasAttacked: boolean;
  forceHalf: boolean;
  redirected: boolean;
  reduction: number;
  declinedSeats: string[];
  usedProtections: string[];
  revealedContingencies?:string[];
}

export type AttackDamageStage = "coordinated" | "initial" | "exchange" | "return-from-target" | "return-from-attacker" | "finish";

/** Deterministic command continuation. The checkpoint is private authority state, never a card reversal. */
export interface CommandDecisionFrame {
  checkpoint: MatchState;
  actor: string;
  command: MatchCommand;
  answers: Array<{packetKey: string; chooser: string; optionId: string; sourceGeneration?: number; recipientGeneration?: number}>;

  unsettledDiscardIds?: string[];
  discardAnswers?: Array<{batchKey:string;chooser:string;order:string[]}>;
  guardAnswers?:Array<{key:string;chooser:string;optionId:string}>;
}
export interface DamageCommandContinuation extends CommandDecisionFrame {
  packet: DamageProposal;
  packetKey: string;
}
export interface DiscardCommandContinuation extends CommandDecisionFrame {
  batch: DiscardOrderBatch;
  batchKey: string;
  selected: string[];
  pendingIds?: string[];
}

export interface ContinuousMod {
  assistantPrintedExtra?: number;
  cardActionId?: string;
  afterModifiers?: boolean;
  family?: string;
  requiresExistingPsi?: boolean;
  sustainActionId?: string;
  sourceGeneration?: number;
  ability: AbilityName;
  amount: number;
  until: "endOfTurn" | "whileSourceInPlay" | "whileSourceRotated" | "permanent";
  sourceId: string;
  createsPsi: boolean;
  /** When set, add perMarkAmount × current marks of this type on the host. */
  perMark?: MarkName;
  perMarkAmount?: number;
}

/** Identity of an activated action, independent of later rotations of its source. */
export interface CardActionRecord {
  weaknessAid?: {sourceId:string;sourceGeneration:number;fleetId:string;fleetGeneration:number};
  theoNeutralizedAction?:{turn:number;neutralizationSequence:number|null};
  martialLaw?:{sourceId:string;sourceGeneration:number;actor:string};
  leadAbility?:"diplomacy"|"leadership"|"psi";
  leadForResistance?:boolean;
  gameUseKey?:string;
  halfLeadership?: boolean;
  boostUntilTurn?:number;
  factionAttackWardRace?: string;
  id: string;
  sourceId: string;
  generation: number;
  turn: number;
  rotationSequence?: number;
  key: string;
  assistance?: { ambassadorId: string; generation: number; seatId: string; mode: "abilities" | "discount" };
  canceled: boolean;
  preserved: boolean;
  dispositionRevision?: number;
  boost?: CardInstance["sustainedAbility"];
  leadingFleetId?: string;
  leadingFleetGeneration?: number;
  stopped?: boolean;
}

export interface ActionGrant {
  actionId: string; targetId: string; generation: number; turn: number;
  kind: "oppositionAbility" | "protectLeader" | "resistance" | "halfDamage" | "outgoing" | "participantHalfDamage" | "ignoreDamage" | "clearSuppression" | "suppressStrife";
  sustainActionId?:string;
  amount?: number; ability?: AbilityName; seatId?: string;
}
export interface ReadyActionReceipt {
  withdrawn?: boolean;
  targetId: string; generation: number; turn: number; rotationSequence?: number;
  latestActionId?: string; applied: boolean; guardId?: string; banId?: string;
  canceledCommitments?: Array<{conflictId:string;entry:Commitment}>;
  dispositions: Array<{actionId:string;revision:number;before:{canceled:boolean;preserved:boolean};after:{canceled:boolean;preserved:boolean};sourceId:string;generation:number}>;
}
export interface CardInstance {
  directedEventPlan?:{generation:number;targetId:string|null;choice:{decline?:boolean;characterId?:string;generation?:number;conflictId?:string;role?:"support"|"oppose";rotatorId?:string;rotatorGeneration?:number}};
  eventDefinitionSnapshot?:import("@b5/rules-api").CardDefinition;
  eventApplicationDraft?:EventApplicationContext;
  eventApplicationStart?:{generation:number;index:number;sequence:number};
  eventApplicationActual?:{generation:number;amount:number;entryAmount:number};
  copiedApplication?:{generation:number;actor:string;kind:"coincidence"|"premonition";originalPlayId?:string;amount:number;context:EventApplicationContext;remaining?:number;premiumPaid?:boolean;entryKeys?:string[];funding?:{amount:number;remaining:number;context:EventApplicationContext}};
  premonitionStored?:{generation:number;sourceId:string;sourceGeneration:number};
  unstuckInTime?:{generation:number;definitionId:string;zone:"support"|"innerCircle"};
  valariusFaction?:{generation:number;seatId:string;sourceId:string;sourceGeneration:number};
  loyaltyPendingBid?: {contestId:string;generation:number;actor:string;turn:number};
  /** Public, entry-local snapshot of a publicly copied printing; physical identity remains definitionId. */
  hiddenAgentTarget?:string;
  copiedCard?: {generation:number;scope:"all"|"drone"|"text"|"event";definition:import("@b5/rules-api").CardDefinition;source?:{id:string;generation:number};actionId?:string;grantingActionId?:string;grantingSource?:{id:string;generation:number}};
  psychedelicBeneficiary?: {generation:number;seat:string};
  psychedelicHostGeneration?: number;
  alienTransferStamp?: string;
  defenseTreaty?: {generation:number;seats:[string,string];races:[string,string];beneficiaries?:[string,string]};
  entryPromotionApplications?:{generation:number;amount:number};
  /** Private: may identify original unrevealed attachments. */
  leadersWorldHiveAttachments?:{generation:number;attachments:Array<{id:string;generation:number}>};
  leadersWorldHive?:{generation:number;hostGeneration:number;abilities:Partial<Record<AbilityName,number>>};
  leadersWorldTheo?:{generation:number;turn:number;sourceId:string;sourceGeneration:number;priorActionId?:string;used?:boolean};
  entryPromotionRumor?:{generation:number;groupGeneration:number;version:string};
  entryPromotionChoice?:{generation:number;targetId:string;targetGeneration:number;incomingId:string;incomingGeneration:number;sponsorId?:string;sponsorGeneration?:number};
  plagueReturn?:{turn:number;target:string;generation:number;usedConflictId?:string};
  entryPromotionPresident?:{generation:number;profile:"john"|"reborn"};
  combatSearchPlan?:{generation:number;amount?:number;allocations?:Array<{id:string;generation:number;kind:"fleet"|"conflict3"|"conflict7";amount:number}>;shot?:{purged:number;extraPaid?:boolean;paid?:boolean;costs:Array<{id:string;generation:number;amount:number}>}};
  demonstrativeVictims?:string[];
  shadowwatchSupport?:Array<{id:string;generation:number;actionId:string;turn:number}>;
  masterRacePermission?:Array<{conflictId:string;generation:number;turn:number;sourceId:string;sourceGeneration:number}>;
  oqmPayment?:{generation:number;sourceId:string;sourceGeneration:number;saving:number;damage:number;turn:number};
  cyborgReconstruction?:Partial<Record<AbilityName,number>>;
  cyborgDamage?:number;
  fastTransport?:{fleetId:string;fleetGeneration:number;sourceId:string;sourceGeneration:number;turn:number;actionId:string;used?:boolean};
  continuityInjuryCovered?:boolean;
  continuityObserverTarget?:{seat:string;generation:number;agreed:boolean};
  continuityWithinPayment?:{turn:number;generation:number;useHost:boolean;hostId?:string;hostGeneration?:number};
  continuityInertia?:{generation:number;limit:number;readyTurn:number;sources:Array<{id:string;generation:number}>};
  continuityReturn?:{generation:number;turn:number;kind:"government"|"quadrant"};
  continuityStops?:{hostId:string;hostGeneration:number;generation:number;convertedHere:boolean};
  continuityHeavyExempt?:Array<{seat:string;generation:number;operationId?:string}>;

  responseKulanLease?:{leaderId:string;leaderGeneration:number;generation:number};
  responseSelection?:{kind:string;turn:number;generation:number;ids:string[];entries:Record<string,number>;cardType?:string;agreed?:boolean};
  responseRecalled?:{sourceId:string;sourceGeneration:number;generation:number;tokens:number;lastReadyTurn:number};
  universalAbility?:AbilityName;
  upgradeMarkPayment?:{id:string;generation:number};
  seasonsExclusions?:Array<{generation:number;conflictId:string}>;
  recoveryEventChoice?:{generation:number;plan:RecoveryEventPlan;returnPaid?:boolean;marks?:Array<{id:string;generation:number;mark:MarkName;index:number}>};
  tacticalEventChoice?:{generation:number;plan:TacticalAttackPlan;rotations?:Array<{id:string;generation:number}>};
  majorAgendaGeneration?:number;
  entryPolicyChoice?:{generation:number;entries:Array<{id:string;generation:number;key:string}>};
  eventIrreversibleReason?:string;
  factionEventChoice?:{generation:number;entries:Array<{id:string;generation:number}>};
  resignedTurns?:number;
  eventReadyLocks?:Array<{id:string;generation:number;untilTurn:number}>;
  aftermathBans?:Array<{id:string;generation:number;turn:number}>;
  participantTacticChoice?:{generation:number;targetId:string;targetGeneration:number;conflictId:string;role:"support"|"oppose";permission?:{source:AbilityName;as:AbilityName;half?:boolean;highest?:boolean}};
  entryEventChoice?:{additionalInfluencePaid?:number;targetId:string;targetGeneration:number;sourceGeneration:number;costs?:Array<{id:string;generation:number}>};
  chrysalisChoice?:{oldId:string;oldGeneration:number;replacementId:string;replacementGeneration:number;sourceGeneration:number};
  bluffRevealBan?:{turn:number;generation:number};
  assemblyChoice?:{kind:string;targetId:string;generation:number;elder?:"shadow"|"vorlon"};
  goodPressSelection?:{turn:number;generation:number;use:boolean};
  retrievedSponsorHalf?:{turn:number;generation:number;actor:string};
  shadowWarSponsorship?:{actor:string;generation:number;actionId:string;turn:number};

  /** Private pre-entry snapshot; only the settled public copiedCard is projected. */
  changelingNet?: {generation:number;hostId:string;hostGeneration:number;mode:"copy"|"shield";actionId:string;hostActionId:string};
  droneFleetPlan?: {generation:number;donorId:string;donorGeneration:number;definition:import("@b5/rules-api").CardDefinition};
  /** Private hand-card permission source selection. */
  shadowOfShadowSelectedSource?: {id:string;generation:number;cardGeneration:number};
  shadowOfShadowAdmission?: {generation:number;actor:string;turn:number;sourceId:string;sourceGeneration:number};
  alwynAbility?:AbilityName;
  groupSuppressions?:Array<{id:string;generation:number;rotationSequence:number;actionId?:string;readyCost:number}>;
  providedHostMarksState?:{sourceGeneration:number;hostId:string;hostGeneration:number;active:boolean;marks:Partial<Record<MarkName,number>>};
  providedAmbassadorMarks?:Record<string,NonNullable<CardInstance["providedHostMarksState"]>>;
  publicDeclarationKey?:string;
  sortieConflictId?:string;
  contingencyHostGeneration?:number;

  politicalEventChoice?:{pair:[string,string];amount?:number};

  sponsorshipInvestment?:number;
  quotedInvestment?:number;
  councilPenaltyActive?:boolean;
  discardOnDrawTurn?:number;
  drawPenaltyTurn?:number;
  actionStartPaymentTurn?:number;
  abilityZeroUntilTurn?:Partial<Record<AbilityName,number>>;
  actionDutyPaid?:Record<string,number>;
  actionDutyOffered?:Record<string,number>;
  agendaQualificationReadyRound?:number;
  drawUpkeepTurn?:number;
  /** Vorlon Dreams: receipt of the once-per-turn payment use, not an ongoing discount. */
  turnSponsorDiscount?: { turn: number; generation: number; amount: number };
  replacementTreatmentPending?:boolean;
  rowRevision?:number;
  discardedFromPlay?:boolean;
  peaceTensionChoice?:{generation:number;from:string;to:string};
  tableDrawLossTurn?:number;
  medicalTreatment?:{generation:number;operationId?:string};
  medicalSelection?:{generation:number;target?:{id:string;generation:number};donor?:{id:string;generation:number};mode?:"normal"|"severe0"|"severe1"|"severe2";tokens?:Array<{id:string;generation:number;count:number}>};
  casualtySelection?:{sourceGeneration:number;targetId:string|null;targetGeneration?:number;entries:Array<{id:string;generation:number;key?:string}>;declined?:boolean};
  neutralizationBlanking?:Array<{id:string;generation:number;sequence:number|undefined}>;
  lastDamageTurn?:number;
  normalDamageTaken?:{turn:number;amount:number};
  eventTreatmentTargets?:Array<{id:string;generation:number}>;
  conflictContingencyId?:string;
  eventConflictDestination?:string;
  eventConflictOrder?:string[];
  zathrasRemovedByEffect?:boolean;
  inspectionAllocations?: Array<{seatId:string;amount:number}>;
  eventMode?: string;
  revealedHandKey?: string;
  globalDrawUses?: Array<{turn:number;seatId:string}>;
  sponsorshipLocationUse?: {id:string;generation:number;sponsorId:string;sponsorGeneration:number};
  sourceChaosDiscount?: {amount:number;turn:number;grants?:Array<{amount:number;actionId:string}>};
  /** Entry-local acquired text; independent of the sponsor after the grant. */
  sponsoredIrrevocable?: {sourceId: string; sourceGeneration: number};
  chosenAttackTargetLabel?: string;
  searchMagicSupport?:{turn:number;generation:number};
  politicsSideRace?:string;
  politicsRefuge?:Array<{id:string}>;
  colonyTextPermission?:{generation:number;controller:string};
  agendaVictoryHome?:Array<{actor:string;generation:number;printedMilitary:number}>;
  agendaVictoryHomeCaptureRevision?:number;
  locationControlRevision?:number;
  asylumExile?:boolean;
  reactionNuclearBlanks?:Array<{id:string;generation:number;rotation:number}>;
  reactionOpposeOnly?:Array<{id:string;turn:number;conflictId:string}>;
  reactionEntryApplications?:{generation:number;turn:number;rows:Array<{id:string;sourceId:string;generation:number;turn:number;amount:number}>};
  aidEntryPaid?:{turn:number;generation:number;amount:number};
  unsungHostDiversions?:{generation:number;hostId:string;hostGeneration:number;marks:Partial<Record<MarkName,number>>};
  contextualMarkGrants?: import("./contextual-marks").ContextualMarkGrant[];
  activeIsaAftermathPolicy?: boolean;
  convertedCardType?: "aftermath" | "enhancement" | "contingency";
  convertedSubtypes?:string[];
  conversionMargin?:number;
  readyCounterRound?:number;
  readyHealingRound?:number;
  resolutionDamageTurn?:number;
  agendaRoundData?:{generation:number;species?:string;races?:string[];threshold?:number;seedOccurrences?:string[];seizingClaims?:Array<{victim:string;generation:number;attacker:string;attackerGeneration:number;turn:number}>};
  effectCounters?:Record<string,number>;
  isaEnhancementRelay?: import("./faction-enhancement-targets").IsaEnhancementRelay;
  uncontrolledGlobal?: boolean;
  activationTargetUses?:Array<{turn:number;seatId:string;generation:number}>;
  chosenSponsorshipRace?:string;
  hostAbilitySnapshot?: {hostGeneration:number;amount:number};
  constructionTokens?: number;
  /** Choice for this sponsored fleet entry; absent for other entry methods. */
  fleetMode?: "pre-attack" | "leadership" | "opposition";
  /** Sponsorship of this entry, distinct from replacement or putting into play. */
  sponsoredAtTurn?: number;
  sponsoredBySeat?: string;
  chosenEffectRace?: string;
  inspectionRotationCosts?: Array<{id:string;generation:number}>;
  additionalLeaderOf?: string[];
  participationGuards?: Array<{id:string;turn:number;generation:number;conflictId?:string}>;
  /** Current racial loyalty; raw printing remains immutable. Cleared on departure. */
  omenDirectProviders?:Array<{seat:string;generation:number;raw:number;canceled:number}>;
  loyaltyRace?: string;
  racialHomeworldRace?:string;
  aftermathInfluenceAmount?:number;
  selectedAttackId?:string;
  selectedParticipation?:{historyId:string;role:"support"|"oppose";sideSeat:string};
  promotionFleetChoice?:{id?:string;generation?:number;turn:number;subjectGeneration:number};
  abilityConversions?: Array<{ whenTrait?:string;cardActionId?: string; source: AbilityName; as: AbilityName; untilTurn: number }>;
  rotationSequence?: number;
  neutralizedAtSequence?: number;
  temporaryMarkGrants?: Array<{ id: string; mark: MarkName; amount: number; turn: number }>;
  hostAbilitySelection?: { ability: AbilityName; hostGeneration: number };
  aftermathControl?: {hostGeneration:number; conflictType?:string; ability?:AbilityName; designatedSeat?:string; startTurn?:number; readyUntil?:number};
  aftermathDevelopment?: { hostGeneration: number; ability?: AbilityName; amount?: number; thresholdReduction?: number };
  sponsorshipFactionDestination?: {kind:"faction";seatId:string}|{kind:"isa-relay";hostId:string;generation:number};
  sponsorshipHostId?: string;
  sponsorshipHostGeneration?: number;
  /** Aggregate depleted attachment grants: marks have no source identity. */
  purgedAttachedMarks?: Partial<Record<MarkName, number>>;
  namedEvent?:string;
  teamPlayerDiscount?:{generation:number;hostId:string;hostGeneration:number;turn:number;amount:number};
  designatedPlayer?:{generation:number;seatId:string};
  shadowPlay?:{generation:number;turn:number;value:number;grantId?:string;grantGeneration?:number};
  vorlonPlay?:{generation:number;turn:number;value:number;grantId?:string;grantGeneration?:number};
  protectedCharacter?:{id:string;generation:number;hostGeneration:number};
  ongoingPromotion?:{sourceGeneration:number;hostId:string;hostGeneration:number;controllerSeat:string;active:boolean};
  aftermathOrigin?:{generation:number;actor:string;conflict:ConflictState};
  textSuppressions?: Array<{ cardActionId?: string; id: string; sourceId: string; turn: number; generation: number }>;
  sustainedAbility?: { id: string; generation: number; spec: SustainedBoostSpec; targets: Array<{ id: string; generation: number }> };
  combatRestrictions?: Array<{ protectedSeat?:string;id: string; kind: CombatRestriction; generation: number; untilTurn: number; cardActionId?: string }>;
  /** Faction enhancement target, independent of controller. */
  enhancedFactionSeat?: string;
  /** Race chosen when a conflict such as Technological Espionage is declared. */
  designatedRace?: string;
  purgedPrintedMarks?: Partial<Record<MarkName, number>>;
  ignoreNormalDamageUntilEot?: boolean;
  id: string;
  definitionId: string;
  ownerSeat: string;
  controllerSeat: string;
  zone: ZoneName;
  rotated: boolean;
  neutralized: boolean;
  neutralizedAtTurn: number | null;
  neutralizedAtGeneration?: number | null;
  locationCharacterHealingGeneration?:number;
  locationHealingGrants?:Array<{id:string;generation:number}>;
  normalDamage: number;
  lastNormalDamageTurn?: number;
  severeDamage: number;
  marks: Partial<Record<MarkName, number>>;
  entryGeneration: number;
  /** Completed, turn-limited grant; independent of the granting source. */
  grantedSpecialAttack?: { generation:number; untilTurn:number; spec:SpecialAttackSpec };
  /** Completed special declarations grant retaliation against this entry, using the same ability. */
  specialRetaliations?: Array<{eventId?:string; generation:number; ability:AbilityName; seat?:string }>;
  /** Why this entry last rotated, for effects that ready only sponsor or promote rotations. */
  rotationPurpose?: { turn: number; action: "sponsor" | "promote" };
  /** Event that is currently sponsoring or promoting this character as the same action. */
  sponsorActionMode?: "affirm-alliance" | "seductive" | "leaders-burn";
  sponsorActionEventId?: string;
  sponsorActionEventInfluencePaid?:number;
  alternatePrice?:{kind:"disaffected";generation:number;sourceId:string;sourceGeneration:number}|{kind:"fixed-promotion";generation:number};
  secretKey: string;
  faceDown: boolean;
  attachedTo: string | null;
  /**
   * Seat of Power: enhancement → linked location instance id.
   */
  linkedInstanceId: string | null;
  /**
   * Honored Position: this character may be replaced for free by a hand card of this name.
   */
  freeReplaceWithName: string | null;
  /** Acquired bold text belongs to this entry, independently of its granting source. */
  acquiredTraits?: Array<{id:string;trait:string;generation:number;sourceId:string;sourceGeneration:number}>;
  /** Boldface traits suppressed on this instance (Den'sha strips Ranger One). */
  suppressedBoldTraits: string[];
  readySkips?: Array<{ id: string; turn: number; generation: number }>;
  leaderOf: string | null;
  sustainLeadership: boolean;
  continuous: ContinuousMod[];
  printedDelta: Partial<Record<AbilityName, number>>;
  beginningTurnPsi?:{turn:number;generation:number;value:number};
  recoveryData?:{amount?:number;afterOperationIndex?:number;sourceGeneration?:number;turn?:number;hostGeneration?:number;spent?:boolean;entries?:Array<{id:string;generation:number;amount:number}>;goal?:string;ability?:AbilityName;factionSeat?:string;conflictId?:string};
  zeroed: boolean;
  resolutionDouble: boolean;
  chaos: number;
  suppressed: boolean;
  /** Prior controller when a location is captured (POL04 / R1 p. 25). */
  capturedFromSeat: string | null;
  captureMethod: "war" | "effect" | null;
  /**
   * Temporary control (Moles / Dureena / Ipsha): prior controller restored at end of turn.
   * Distinct from `capturedFromSeat` (location capture history).
   */
  controlUntilEotPriorSeat: string | null;
  /**
   * Doctor Sheridan: captured-location inherent text restored until end of turn.
   * When set, `suppressed` was cleared and should be recomputed at EOT.
   */
  suppressionClearedUntilEot: boolean;
  /**
   * Diplomatic Intrusion: blanked text clears at end of this turn number
   * (`expireEndOfTurn` when `state.turn` equals this value).
   */
  suppressedUntilTurn: number | null;
  /** Day of the Dead / temporary return-to-play (discarded at end of turn). */
  temporaryUntilEndOfTurn: boolean;
  /** Dust: neutralize at end of turn. */
  dustNeutralizeAtEot: boolean;
  /** Dust: started the boost at printed Psi 0. */
  dustStartedZeroPsi: boolean;
  /** Consultants group: instance ids stored face-down on this group. */
  consultantDeployment?: {groupId:string;generation:number};
  retainedDeckEntry?: {id:string;generation:number};
  storedInstanceIds: string[];
  /** Character stored on a Consultants group. */
  storedOnInstanceId: string | null;
  /** How this card most recently entered play (entry-method audit). */
  lastEntryMethod: "sponsor" | "promote" | "replace" | "returnToPlay" | "putIntoPlay" | "consultants" | null;
  /** End-of-turn: cannot be targeted by ordinary conflict attacks. */
  cannotBeAttackedUntilEot?: boolean;
  /** End-of-turn: take half attack damage (rounded up). */
  halfDamageWhenAttackedUntilEot?: boolean;
  /** Optional ability filter for half-damage (e.g. only Diplomacy attacks). */
  halfDamageAbilityFilterUntilEot?: AbilityName | null;
  /** End-of-turn: flat reduction to attack damage received. */
  racialEventChoice?:{turn:number;sourceGeneration:number;targetId?:string;targetGeneration?:number;unrest?:number;fleets?:Array<{id:string;generation:number}>};
  attackDamageResistUntilEot?: number;
  /** End-of-turn: bonus to outgoing attack damage. */
  attackOutgoingBonusUntilEot?: number;
  normalDamageRemovedThisTurn?: number;
  /** Slow Recovery: host cannot heal while `state.turn` equals this value. */
  cannotHealUntilTurn?: number | null;
  /** Slow Recovery / timed aftermaths: discard when EOT runs on this turn number. */
  discardAtEndOfTurnNumber?: number | null;
  /** Lamentations: discard when the next aftermath round opens. */
  discardAtNextAftermathOpen?: boolean;
}

export interface FactionState {
  strikeHeartLorien?: boolean;
  plagueWins?:Record<string,number>;
  roundGambler?:{id:string;generation:number;cardsDrawn:number;marksSeen:boolean};
  reactionBudgetQuote?:{cardId:string;amount:number;active:boolean};
  reactionShadowUses?:Array<{id:string;sourceId:string;generation:number;turn:number;amount:number}>;
  reactionNexusRating?:number;
  reactionReadySkips?:number[];
  martialLawState?:{desired:number;applied:number};
  continuityApplication?:{turn:number;applied:number;limit?:number};

  gatheringDiscountUntilTurn?:number;
  openDeclarationsDeclinedTurn?:number;
  recaptureDeclinedTurn?:number;
  printedConflictDeclinedTurn?:number;
  firstFreeDrawDeclaration?: {turn:number;type:string;sourceId?:string;generation?:number};
  psiInspectionDeclinedTurn?: number;
  bankedSponsorshipDiscount?: number;
  typedSponsorshipDiscounts?: Array<{ amount: number; trait?: string; race?:string; cardType?:"enhancement"; turn: number }>;
  /** One-shot next sponsor/promote discounts and temporary supporting-character sponsor permission. */
  sponsorActionGrants?: Array<{ id: string; kind: "next-discount" | "supporting-sponsors"; amount: number; turn: number; consumed?: boolean }>;
  directRatingBonusApplied?:number;
  seatId: string;
  race: string;
  factionId: string;
  displayName: string;
  designations: string[];
  originalRace: string;
  beginningTurnRating?:{turn:number;rating:number};
  influenceRating: number;
  appliedInfluence: number;
  restrictedRestorations?:Array<{id:string;sourceId:string;sourceGeneration:number;remaining:number;turn:number}>;
  temporaryInfluence: number;
  buildInfluenceBans?:Array<{turn:number;sourceId:string;sourceGeneration:number;conflictId:string}>;
  /** Currently reconciled diplomatic-state rating modifier, never an influence gain. */
  diplomaticRatingBonus?:number;
  scheduledInfluence?: Array<{ homeConquest?:{locationId:string;generation:number}; neutralizationsAtEndTurn?:number; endTurn?:number; extensionChecked?:boolean; id: string; turn: number; amount: number; remaining?: number; allowanceSpent?:number; activated?: boolean; countsForInitiative?: boolean; purpose?:"character-sponsor"; markAtActivation?:MarkName; ratingAtEndTurn?:number; ratingFromSeat?:string; ratingDivisor?:number; sourceId?: string; sourceGeneration?: number; suspended?: boolean }>;
  unrest: number;
  eliminated: boolean;
  forfeitCause: string | null;
  standardVictoryEligible: boolean;
  powerBonus: number;
  /** Permanent agenda gains keep their origin for source-specific power exclusions. */
  permanentAgendaPower?: Array<{definitionId:string;amount:number;sourceId?:string;sourceGeneration?:number;printedRace?:string|null}>;
  thresholdReduction: number;
  sponsorDiscount: number;
  assistantDiscounts?: Array<{ consumed?:boolean; anySponsor?:boolean; printedExtra?:number;ambassadorId: string; generation: number; turn: number; amount: number; actionId: string }>;
  ambassadorInstanceId: string | null;
  conflictDeclared: boolean;
  extraCardConflictUsed?: boolean;
  extraCardConflictsUsed?: number;
  healRotations: string[];
  mercenaryBids: Record<string, number>;
  drakh: boolean;
  psiCorps: boolean;
  homeFaction: boolean;
  voteWeight: number;
  /** Match sequence of the last substantive action (ISN / Nightwatch “since your last action”). */
  lastPassSequence?: number;
  lastTargetOfWonWarTurn?: number;
  lastSubstantiveSequence: number;
}

export interface Commitment {
  monitoredCause?:{actor:string;origin:"voluntary"|"mandatory"|"reversal"};
  unpaidConflictModifiers?:string[];
  /** Own-Psi participation or derived bonus at the resolution checkpoint. */
  usedOwnPsi?: boolean;
  attackedDuringConflict?:boolean;
  participationChangeId?:string;
  contestSuppressedBy?:string[];
  highestTraitAbility?: boolean;
  cardActionId?: string;
  leadingFleetId?: string;
  entryGeneration?: number;
  instanceId: string;
  seatId: string;
  sideSeat: string;
  role: "support" | "oppose" | "attack" | "leader" | "participant";
  sourceAbility: AbilityName;
  asAbility: AbilityName;
  /** Contribute ceil(sourceAbility/2) (half-Psi participation / opposition events). */
  halfContribution?: boolean;
}

export interface ConflictState {
  monitoredInitiator?:{actor:string;origin:"voluntary"|"mandatory"|"reversal"};
  prolongedBase?:{recordId:string;support:number;opposition:number;sides:Record<string,number>};
  prolongedSuccessor?:string;
  worldTargetRaces?:string[];
  /** Private: an agenda donor may still be face down. */
  copyConflictPlan?:{kind:"reverse"|"agenda";definition:import("@b5/rules-api").CardDefinition;sourceGeneration:number;destination?:string;destinationGeneration?:number};
  copyConflictDone?:boolean;
  controlRewardDone?: boolean;
  treatyOppositionApplied?: boolean;
  alienTransfer?: {sourceId:string;generation:number;from:string;stamp?:string};
  feintDutyId?:string;
  feintFirst?:{id:string;generation:number};
  lateConflictInitiationDone?: boolean;
  lateConflictRootId?: string;
  lateConflictSibling?: boolean;
  lateConflictRewardDone?: boolean;
  lateConflictMachineSacrificeDone?: boolean;

  recurringKind?:"cloud"|"killer"|"thirdspace"|"plague";
  recurringIndependent?:boolean;
  recurringRewardDone?:boolean;

  /** Actual separate Conflict-Round reveal, not the temporary face-down frame of face-up Action-Round initiation. */
  agendaRoundSeparateReveal?:boolean;
  agendaRoundInitiationDone?:boolean;
  politicsDouble?:Array<{id:string;generation:number}>;
  politicsSubtleChosen?:boolean;
  politicsInitiated?:boolean;
  agendaVictoryWarVote?:{turn:number;called:boolean;passed:boolean};
  agendaVictorySource?:{id:string;generation:number;kind:"people-first"|"feast"|"onslaught"};
  agendaVictoryWin?:{turn:number;actor:string;kind:"standard"};
  agendaVictoryRewardDone?:boolean;
  initiatedPhase?:MatchState["phase"];
  searchMagicSupport?:number;
  reactionNexusSettled?:boolean;
  reactionPresidentSeat?:string;
  continuityCompensationTarget?:{id:string;generation:number;seat:string;identityKey:string};
  responseTerror?:Array<{actor:string;sourceId:string;generation:number;actionId?:string}>;
  responseConfrontation?:boolean;
  responseTacticalError?:boolean;
  resolvedTurn?:number;
  serviceGoal?:"gain"|"loss"|"ability";
  serviceAbility?:AbilityName;
  serviceOutcomeDone?:boolean;
  targetBeginningPsi?:number;
  actionRoundSupportActions?:string[];
  councilSpecies?:string;
  councilSpeciesEntries?:Array<{id:string;generation:number}>;
  hyachChecked?:boolean;
  initiationTextCostPaid?:boolean;
  cosmicAmbassadors?:Array<{id:string;generation:number}>;
  multilateralTargets?:string[];
  firstMilitarySupportSeat?:string;
  multilateralNeutralizations?:Array<{id:string;generation:number}>;
  seasonsSources?:Array<{id:string;generation:number}>;
  hostMilitaryOpposition?:{id:string;generation:number};
  modifiers?:Array<{id:string;kind:import("@b5/card-behaviors").ConflictModifierKind;actor:string;turn:number;sourceId:string;sourceGeneration?:number;newType?:AbilityName;canceled?:boolean;used?:boolean;recipient?:{id:string;generation:number;actionId?:string};rewardOffered?:boolean;drawBan?:boolean;tensionOffered?:string[]}>;
  conferenceDone?:boolean;
  searchOutcomeDone?:boolean;
  civicTargets?:string[];
  civicCounterpart?:string;
  civicRewardDone?:boolean;
  settlementPartner?:string;
  settlementDone?:boolean;
  specialistMarkOffers?:string[];
  perpetualSource?:{id:string;generation:number};
  targetedRewardDone?:boolean;
  targetedInitiationDone?:boolean;
  rankedResolutionDone?:boolean;
  stopHostilitiesTensionsDone?:boolean;
  completeSupportFinished?:boolean;
  /** Frozen generated-conflict provenance; entry identifies its source for exact-entry aftermath targets. */
  generatedSource?: { definitionId: string; public: boolean; entry?: { id:string; generation:number }; enhancedLocation?: { definitionId: string; public: boolean } };
  /** Pundits affects aftermath eligibility only, never the actual reward. */
  aftermathOutcome?: { id: string; margin?: number };
  irreversibleEffectReason?: string;
  requestedRewardDone?:boolean;
  additionalDeclaration?:boolean;
  pawnSourceId?:string;
  pawnRewardApplied?:boolean;
  targetConflictId?:string;
  chosenParticipationAbilities?:AbilityName[];
  participationChaosRotations?:Record<string,number>;
  incomeVeto?:boolean;
  incomeVetoDeclined?:string[];
  psiInitialSupport?:{id:string;generation:number;actionId:string};
  historicalParticipantSeats?:string[];
  fleetRoleEntries?:Array<{id:string;generation:number;role:"support"|"oppose";cardActionId?:string}>;
  verdictDone?:boolean;
  verdictTensionOffered?:boolean;
  declaredAbility?:import("@b5/rules-api").AbilityName;
  preScoreContingenciesDone?:boolean;
  markedParticipantsAtResolution?:Array<{seatId:string;role:"support"|"oppose";destiny:number;doom:number}>;

  resolvedSupportBySeat?:Record<string,number>;
  supportRewardOffers?:string[];

  pairTargets?:[string,string];
  warTargetsRace?:boolean;
  participantTensionOffered?:boolean;
  /** Faction-provided opposition at resolution, retained for later aftermaths. */
  resolvedOppositionBySeat?:Record<string,number>;
  timingEnhancementOffersCaptured?:boolean;
  fleetResolutionBonuses?:Array<{id:string;generation:number;amount:number}>;
  suppliedStrength?:Commitment[];
  outcomeObligationsTurn?:number;
  conquestThreatKey?:string;
  recaptureSource?:{id:string;generation:number;locationId:string;locationGeneration:number;rewardApplied?:boolean};
  warDefenderSeat?:string;
  vitalInterestsApplied?:boolean;
  contingencyResponsesDone?:boolean;
  attackOccurred?:boolean;
  initiatedTurn?:number;
  initiatedType?:string;
  printedSource?:{id:string;generation:number;kind:"arthur"|"sebastian"|"media-circus"|"knowledge";rewardApplied?:boolean;snapshot?:CardInstance};
  /** Influence required by the source to initiate this conflict, never its sponsorship price. */
  initiationInfluenceCost?:number;
  generatedByEvent?:boolean;
  controlRevision?:number;
  initiationOperations?:Array<{kind:"mark";targetId:string;generation:number;mark:MarkName;amount:number}|{kind:"unrest";seatId:string;amount:number}|{kind:"tension";key:string;amount:number}|{kind:"war";relationId:string;parties:string[];duringCivilWar?:boolean;civilWarRacesAtCreation?:string[]}|{kind:"civilWar";race:string}|{kind:"babylon";amount:number}>;
  resolveLast?:boolean;
  attackPreludeGrants?:Array<{amount:number;seatId:string;turn:number;cardActionId?:string}>;
  attackedReductions?:Array<{amount:number;seatId:string;turn:number;cardActionId?:string}>;
  characterContributionReductions?:Array<{id:string;amount:number;turn:number;cardActionId?:string}>;
  resolutionOppositionOffers?:string[];
  characterOutcomeRewards?: string[];
  leadingInspectionSeat?: string;
  targetRace?: string;
  inspectionRewardDone?: boolean;
  inspectionSourceId?: string;
  firstRotatedSupporter?: {id:string;generation:number;basePsi:number};
  attacks?: Array<{attackerSeat:string;targetSeat:string;targetType:string}>;
  attackNeutralizations?: Array<{victimId:string;victimGeneration:number;seatId:string;attackerId:string;attackerGeneration:number;attackerSeat:string}>;
  participationMarkGrants?: Array<{id:string;mark:MarkName;amount:number}>;
  deckInspectionReward?: {sourceId:string;deckSeat:string;amount:number;applied?:boolean};
  elderTarget?: "shadow"|"vorlon";
  elderRewardApplied?: boolean;
  isaDeclarationChecked?: boolean;
  isaOverridePayment?: {sourceId:string;generation:number;amount:number};
  declarationBlankedAtReveal?: boolean;
  declarationSourceGeneration?: number;
  discardSourceOnWin?: {id:string;generation:number};
  targetCardGeneration?: number;
  /** Instant applied strength, distinct from commitments and removed by its own reversal record. */
  strengthAdjustments?: Array<{ contests?:boolean;actorSeat?:string;sourceGeneration?:number;cardActionId?:string; turn?:number; id: string; sourceInstanceId: string; amount: number; amountFromAbility?:AbilityName; role: "support" | "oppose"; sideSeat?: string }>;
  /** Outcome-triggered unrest is applied once, including when scoring opens a choice. */
  unrestOutcomeApplied?: boolean;
  /** Effective traits of the card that initiated this conflict, including generated conflicts. */
  initiatingCardTraits?: string[];
  supportingParticipantCount?: number;
  fleetSupportEntries?: Array<{ id: string; generation: number }>;
  neutralizedCharacterEntries?: Array<{ id: string; generation: number; seatId: string; multiple: boolean }>;
  casualtyNeutralizations?:Array<{id:string;generation:number;zone:CardInstance["zone"];printed:Partial<Record<AbilityName,number>>;ability?:AbilityName}>;
  recoveryNeutralizations?:Array<{id:string;generation:number;seatId:string;type:"character"|"fleet"}>;
  recoveryParticipants?:Array<{id:string;generation:number;seatId:string;actionId?:string}>;
  id: string;
  origin: "card" | "agenda" | "war" | "group" | "enhancement" | "event" | "character" | "location" | "aftermath" | "contingency" | "fleet";
  initiatorSeat: string;
  type: string;
  cardInstanceId: string | null;
  behaviorId: string;
  faceDown: boolean;
  status: "declared" | "initiated" | "canceled" | "resolved" | "postponed";
  resolveFirst: boolean;
  rewardMargin: number | null;
  multiSide: boolean;
  war: boolean;
  automaticOpposition: number;
  /** Snapshot of initiation-only card support; no participant is created. */
  initiationAutomaticSupport?: number;
  rebellionTargetGeneration?:number;
  targetLocationId: string | null;
  targetLocationGeneration?: number;
  targetFactionSeat: string | null;
  /** Optional card instance targeted by the conflict (characters, fleets, etc.). */
  targetCardId: string | null;
  commitments: Commitment[];
  /** Abilities that may be used to support/oppose instead of the conflict type (ability-as events). */
  alternateParticipationAbilities: AbilityName[];
  /** Abilities that may be used only to oppose (Mind Games). */
  alternateOppositionAbilities?: AbilityName[];
  /** Subset of alternate opposition abilities that contribute at half strength (Hidden Hand). */
  halfAlternateOppositionAbilities?: AbilityName[];
  /** Seats whose participating characters take half attack damage in this conflict. */
  participantHalfDamageSeats: string[];
  won: boolean | null;
  rewardThresholdMet: boolean | null;
  contested: boolean | null;
  support: number;
  opposition: number;
  sides: Record<string, number>;
  declarationOrder: number;
  immediateAftermaths: string[];
  selectedFilter: { type: string; won: boolean } | null;
  /** Location instance ids captured while resolving this conflict (War Hero / Wrong Place). */
  locationsCapturedIds: string[];
  /** Location instance ids neutralized while this conflict is initiated/resolving (Wrong Place). */
  locationsNeutralizedIds: string[];
  /** Den'sha: hand card revealed at initiation (discarded on loss / free-played on win). */
  revealedCardId: string | null;
  /** Turn on which this conflict was declared (Freedom of Choice). */
  declaredTurn?: number;
}

/** Reversible tension/unrest ledger for ISN / Nightwatch Agent. */
export interface DirectedChangeRecord {
  /** Substantive-action counters at the actual change; logging sequence can remain unchanged across an action. */
  actionOrdinals?:Record<string,number>;
  before?: number;
  turn?: number;
  id: string;
  kind: "tension" | "unrest";
  /** Tension map key, when kind is tension. */
  tensionKey?: string;
  /** Seat whose unrest changed, when kind is unrest. */
  unrestSeatId?: string;
  amount: number;
  sequence: number;
  reversed: boolean;
}

export type OperationKind = "monitoredSource" | "monitoredPenalty" | "foreignCharacterAction" | "prolongedTalks" | "agendaConspiracy" | "copyAgendaEntry" | "controlConversion" | "controlAlienTransfer" | "controlAmbassador" | "loyaltyContest" | "unexpectedActivity" | "feint" | "doomedReturn" | "lateConflictAftermath" | "lateConflictSanction" | "lateConflictPresident" | "tacticsThree" | "timeJumpPermission" | "agendaVictoryStandard" | "heroicLeadership" | "tacticalAction" | "tacticalRetaliation" | "uniqueAgenda" | "eventReadyLock" | "promotionExpiry" | "markAbilityEffect" | "aftermathBan" | "conflictModifier" | "eventRotation" | "eventEntry" | "cardReturn" | "restrictedRestoration" | "aftermathOutcome" | "conflictIncomeRedirect" | "pawnPermission"
  | "readyLock" | "conflictConversion"
  | "gestalt"
  | "locationHealing"
  | "eventRecovery"
  | "councilSuccessPenalty"
  | "medicalFaceUp"
  | "casualtyDiscard" | "casualtyReady"
  | "neutralizationBlanking"
  | "supportingControl" | "neutralizationState" | "rowTransition" | "influenceRestoration"
  | "conflictGeneration"
  | "politicsUnrest" | "politicsRefuge" | "reactionNuclearBlank" | "racePsiWard" | "reactionRestriction" | "reactionPurse" | "reactionChange" | "conflictCardTarget" | "babylonDestroyed"
  | "conflictControl"
  | "conflictOrder"
  | "traitGrant"
  | "participationEffect"
  | "participationWithdrawal"
  | "directedChange"
  | "readyAction"
  | "forcedRotation"
  | "scheduledInfluence"
  | "councilAbstention"
  | "drawObligation"
  | "readyPayment"
  | "attachmentMove"
  | "eventZoneChange"
  | "conflictStrength"
  | "pairRule" | "relationRemoval" | "civilWarEnd" | "politicalSchedule" | "councilVoteControl" | "relationCreation"
  | "conflictPolicy"
  | "readySkip"
  | "turnRule"
  | "handDiscard"
  | "handReductionReversal"
  | "effectTextApplication"
  | "damageRemoval"
  | "garrisonDuty"
  | "temporaryMarkGrant"
  | "contextualMarkPurge"
  | "contextualMarkGrant"
  | "abilityActionGrant"
  | "conflictParticipationMark"
  | "majorVictory"
  | "conflictDiscard"
  | "oppositionPermission"
  | "leadershipClear"
  | "attachedMarkPurge"
  | "forcedApplication"
  | "textSuppression"
  | "gainInfluence"
  | "loseInfluence"
  | "buildInfluence"
  | "uniqueUse"
  | "damage"
  | "other"
  | "powerBonus"
  | "markGrant"
  | "discardRetrieval"
  | "babylonInfluence"
  | "entryPolicy"
  | "shadowInfluence"
  | "vorlonInfluence"
  | "printedAbility"
  | "continuousAbility"
  | "combatRestriction"
  | "attackResistance"
  | "chaos"
  | "sponsorAction";

export interface OperationRecord {
  monitoredSource?: {sourcePlayId:string; toReversed:boolean; restoresOperationId?:string;monitor:import("@b5/rules-api").MonitoredEntryRef;rotationSequence:number;rotationTurn:number;rotationActionId?:string;restoreRotation?:boolean};
  monitoredPenalty?: {id:string;contractId:string;sourcePlayId:string;reason:"breach"|"inability"};
  prolongedTransfer?:{beneficiary:string;operationId:string};
  applicationPayments?:import("./final-payments").ApplicationPaymentRefund[];
  controlConversionController?: string;
  controlConversionBefore?: {controller:string;factionSeat?:string;beneficiaries?:[string,string];psychedelic?:{generation:number;seat:string};operationId:string};
  controlAlienTargets?: {before:string;after:string;beforeStamp?:string;afterStamp:string};
  controlAmbassador?: {actor:string;before:{id:string;generation:number};after:{id:string;generation:number};attachments:Array<{id:string;generation:number}>;providers:Array<{id:string;generation:number}>};
  feintBefore?:{conflict:ConflictState;card?:CardInstance;generationAfter?:number};
  latePresidentBefore?:{host:string;generation:number;controller:string};
  latePresidentAfter?:{host:string;generation:number};
  latePresidentTransfer?:string;
  lateAftermathTransfer?:{controller:string;operationId:string;ballotController?:{generation:number;seatId:string}};
  effectPhase?:MatchState["phase"];
  rotationBefore?:boolean;
  entryOrigin?:"hand"|"discard";
  restrictedApplied?:Array<{id:string;amount:number}>;
  aftermathOutcomeBefore?: ConflictState["aftermathOutcome"];
  entryPolicyId?:string;
  temporaryElder?:boolean;
  casualtyDiscard?:{zone:CardInstance["zone"];controller:string;generation:number;faceDown:boolean};
  controlReceipt?:{before:string;after:string;zone:CardInstance["zone"];rowRevision:number};
  neutralizationBefore?:boolean;
  neutralizationAfter?:boolean;
  neutralizationSequence?:number;
  rowReceipt?:{before:CardInstance["zone"];after:CardInstance["zone"];revision:number;controller:string};
  generatedConflicts?:Array<{id:string;cardId?:string;generation?:number}>;
  timeJumpTransfer?:{actor:string;operationId:string};
  agendaVictoryTransfer?:{actor:string;operationId:string};
  politicsUnrestTransfer?:{priorSeat:string;priorDelta:number;operationId:string};
  pacificationTransfer?:{actionId:string;before:NonNullable<CardInstance["sustainedAbility"]>;afterId:string;operationId:string};
  politicsRefuge?:{id:string;captureRevision?:number;priorController?:string;priorSuppressed?:boolean;priorCapturedFromSeat?:string|null;priorCaptureMethod?:"war"|"effect"|null;priorPermission?:{generation:number;controller:string};attachments?:Array<{id:string;before:CardInstance;afterGeneration:number}>};
  reactionAttachment?:{id:string;generation:number;before:{zone:CardInstance["zone"];controller:string;host:string|null;hostGeneration?:number};after:{controller:string;host:string}};
  reactionPurse?:Array<{id:string;sourceId:string;generation:number;turn:number;amount:number}>;
  reactionFactionReadySkip?:{actor:string;turn:number};
  reactionRetarget?:{id:string;revision:number;key:"targetCardId"|"targetLocationId"|"targetFactionSeat"|"targetRace"|"targetConflictId";before:string;after:string;beforeGeneration?:number;afterGeneration?:number};
  conflictCardTarget?:{id:string;revision:number;beforeId:string;beforeGeneration:number;afterId:string;afterGeneration:number;turn:number};
  conflictControlReceipt?:{id:string;revision:number;turn:number;status:ConflictState["status"];target:string|null;afterTarget:string|null;mode:"cancel"|"retarget"|"discard-empty";cardId?:string;generation?:number;zone?:CardInstance["zone"];negated?:ConflictState["initiationOperations"]};
  removedPrinted?: number;
  /** Direct delayed effect belongs to this turn rule, not to the action that triggered it. */
  causalRuleId?: string;
  addedParticipationId?:string;
  contestSuppressionId?:string;
  withdrawnCommitments?: Array<{conflictId:string;entry:Commitment}>;
  readyReceipt?: ReadyActionReceipt;
  afterModifiers?: boolean;
  zoneBefore?: CardInstance["zone"];
  discardedEnhancement?: Pick<CardInstance, "faceDown" | "storedOnInstanceId" | "leaderOf" | "additionalLeaderOf" | "ongoingPromotion" | "aftermathOrigin" | "teamPlayerDiscount" | "designatedPlayer" | "designatedRace" | "uncontrolledGlobal" | "isaEnhancementRelay" | "protectedCharacter" | "namedEvent" | "sponsorshipInvestment" | "zone" | "attachedTo" | "hostAbilitySelection" | "hostAbilitySnapshot" | "chosenSponsorshipRace" | "linkedInstanceId" | "continuous" | "printedDelta" | "enhancedFactionSeat" | "combatRestrictions" | "sustainedAbility" | "neutralizedAtGeneration" | "readySkips" | "entryGeneration" | "convertedCardType" | "convertedSubtypes" | "conversionMargin" | "readyCounterRound" | "readyHealingRound" | "effectCounters" | "resolutionDamageTurn" | "agendaQualificationReadyRound" | "actionStartPaymentTurn" | "actionDutyPaid" | "actionDutyOffered" | "discardOnDrawTurn" | "drawPenaltyTurn" | "councilPenaltyActive" | "racialHomeworldRace" | "loyaltyRace"> & {chaos?:number;controllerSeat?:string};
  attachmentMove?:{from:string;fromGeneration:number;to:string;toGeneration:number};
  discardedChildren?: Array<{ id: string; zone: CardInstance["zone"]; generation: number }>;
  priorController?: string;
  zoneChange?: "promote" | "discard";
  restoredHostGeneration?: number;
  retrievalHandKey?: string;
  cardReturn?: {before:CardInstance;afterGeneration:number;afterZone:CardInstance["zone"];handKey:string;children:CardInstance[];links:MatchState["grantLinks"]};
  removedRelation?:MatchState["relations"][number];
  ruleEffectId?: string;
  repairRemoval?: boolean;
  severeRemoval?: boolean;
  severeDamage?: boolean;
  effectSequence?: number;
  discardedConflict?: { id: string; status: ConflictState["status"]; zone: CardInstance["zone"]; faceDown: boolean };
  clearedLeadership?: {
    fleetId: string;
    fleetGeneration: number;
    sustained: boolean;
    commitments: Array<{ conflictId: string; commitment: Commitment }>;
  };
  /** Event permission ownership; baseline excludes other event grants. */
  targetConflictId?: string;
  oppositionBaseline?: boolean;
  halfOppositionBaseline?: boolean;
  halfOppositionGrant?: boolean;
  /** Homeworld offers already resolved for this gain; serialized for save/replay. */
  homeworldOffers?: string[];
  homeworldCandidates?: Array<{ instanceId: string; generation: number }>;
  homeworldBonus?: boolean;
  effectTurn?: number;
  ordinaryApplied?: number;
  temporaryApplied?: number;
  combatRestrictionId?: string;
  targetEntryGeneration?: number;
  id: string;
  kind: OperationKind;
  seatId: string;
  amount: number;
  reversible: boolean;
  reversed: boolean;
  irreversibility?: string;
  /** When set, this gain is attributable to a specific conflict (Stolen Spoils / To the Victor). */
  conflictId?: string;
  /** Aftermath play that produced this operation (In the Spotlight). */
  aftermathPlayId?: string;
  mark?: MarkName;
  ability?: AbilityName;
  targetInstanceId?: string;
  sourceInstanceId?: string;
  sourceGeneration?: number;
  until?: ContinuousMod["until"];
  createsPsi?: boolean;
  sponsorActionReceipt?: {
    mode: "affirm-alliance" | "seductive" | "crawling-chaos" | "hindsight" | "arms-race" | "change-heart";
    characterId?: string;
    characterGeneration?: number;
    fromZone?: "hand" | "support";
    toZone?: "support" | "innerCircle";
    ordinaryApplied?: number;
    temporaryApplied?: number;
    readied?: Array<{ id: string; generation: number; sequence: number }>;
    rotations?: Array<{ id: string; generation: number; sequence: number }>;
    discards?: Array<{ id: string; generation: number; key: string }>;
    chaos?: Array<{ id: string; generation: number; amount: number }>;
    drawn?: { id: string; key: string; generation: number };
    grantId?: string;
  };
}

/** Ledger entry for an aftermath play (In the Spotlight). */
export interface AftermathPlayRecord {
  id: string;
  definitionId: string;
  playerSeat: string;
  conflictId: string;
  sequence: number;
  /** Match turn when the aftermath was played (Freedom of Choice). */
  turn?: number;
  operationIds: string[];
  targets: string[];
  /** Serialized EffectOps for optional replay onto another faction. */
  opsJson: string;
  reversed: boolean;
}

/** Ledger entry for an event play (Not Meant to Be / REV). */
export interface EventApplicationContext {
  amount:number;
  effectTextPaid?:number;
  printedPaid?:number;
  variableAmount?:number;
  mode?:string;
  copiedFrom?:string;
}
export interface EventPlayRecord {
  effectiveDefinition?:import("@b5/rules-api").CardDefinition;
  applicationContext?:EventApplicationContext;
  /** Printed prevention negates the effect without erasing the fact that this event was played. */
  prevented?:boolean;
  conflictIds?:string[];
  handReductionSeat?: string;
  irrevocableWhileTargetDrakhSeat?: string;
  origin?: {zone:"discard"; ownerSeat:string; permissionSourceId:string};
  sourceEntryGeneration?:number;
  sourceInstanceId?: string;
  id: string;
  definitionId: string;
  playerSeat: string;
  sequence: number;
  /** Match turn when the event was played (Freedom of Choice). */
  turn?: number;
  /** Total actually applied for the completed event, including a combined sponsorship effect; forced application effects are separate. */
  influencePaid: number;
  marksRequired: number;
  operationIds: string[];
  irreversibleReason?: string;
  reversed: boolean;
  /** Anti-Psi Training remembers the Psi conflict that later rotations strengthen. */
  targetConflictId?: string;
  /** Solo Flight returned to hand after another hand card was discarded. */
  recycledToHand?: boolean;
  /** Private identity of this play's return; a later return must survive an older reversal. */
  recycledHandKey?: string;
}

export interface ChoiceOption {
  ambassadorOffer?: import("@b5/rules-api").ChoiceOption["ambassadorOffer"];
  markDevelopmentChoices?: import("@b5/rules-api").ChoiceOption["markDevelopmentChoices"];
  id: string;
  label: string;
  /** Public conflict this option applies to. Internal ids stay here, not in the label. */
  conflictId?: string;
}

export interface PendingChoice {
  /** The card asking this question; presentation provenance, never a selected target. */
  questionSourceId?: string;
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

/** Only the identity already known when an effect asked its question, not hidden live state. */
export interface QuestionSourceIdentity {
  id: string;
  definitionId: string;
  ownerSeat: string;
  controllerSeat: string;
  zone: CardInstance["zone"];
  public: boolean;
  knownTo: string[];
}

export interface GrantLink {
  sourceInstanceId: string;
  mark: MarkName;
  amount: number;
  recipientSeat: string;
}

export interface TurnRuleEffect {
  aidDisabled?:boolean;
  conflictId?:string;
  amount?:number;
  discountUsed?:boolean;
  observedPlays?:number;
  targetId?:string;
  targetGeneration?:number;
  /** Fixed-at-sponsorship reductions, bound to the recipient entry rather than its controller. */
  sponsoredAbilityReductions?: Array<{id: string; generation: number; amounts: Partial<Record<AbilityName, number>>}>;
  actorSeat?: string;
  targetSeat?: string;
  cardActionId?: string;
  fromRace?: string;
  id: string;
  kind: TurnRuleKind;
  sourceId: string;
  startTurn: number;
  endTurn: number;
  race?: string;
  passedSeats: string[];
}

export interface ConflictPolicyEffect {
  outcomeApplied?:boolean;
  sourceSnapshot?:CardInstance;
  id: string;
  sourceId: string;
  kind: ConflictPolicyKind;
  startTurn: number;
  endTurn: number;
  seatId: string;
  conflictId?: string;
}

export interface ParticipationEffect {
 sourceId?:string;sourceGeneration?:number;
 immediate?:boolean;triggerActionId?:string;consumed?:boolean;
 id:string;kind:"suppress-support"|"resolution-psi"|"supply-only"|"next-fleet-half"|"block-entry"|"suppress-opposition"|"ban-ability"|"global-entry-ban";turn:number;sourceSeat:string;
 targetId?:string;generation?:number;conflictId?:string;ability?:AbilityName;actionId?:string;active?:boolean;
}

/** Private authoritative provenance, never projected as an opponent's draw identities. */
export interface DrawContext {
  kind: "free" | "purchase" | "card-effect";
  influencePaid?: number;
  sourceId?: string;
  sourceGeneration?: number;
}
export interface DrawRecord extends DrawContext {
  seatId: string;
  instanceId: string;
  generation: number;
  turn: number;
  phase: MatchState["phase"];
  sequence: number;
  pile: "deck" | "crusade";
}

export interface CharacterSearchRequest {
 doomedTrace?:{sourceId:string;sourceGeneration:number};
  fromCrusade?:boolean;
 actor:string;sourceId:string;filter:"any"|"group"|"non-ambassador"|"different-ambassador"|"aftermath-copies"|"isabelle"|"ceo";excludeName?:string;names?:string[];
}
export interface DiscardOrigin {
 id:string;generation:number;type:string;race:string|null;owner:string;controller:string;fromPlay:boolean;
 identity:"limited"|"multiple"|"unique";cost:number|null;printedMaximum:number;printedMilitary:number;
 races:Record<string,string>;venlesh:boolean;
 sources:Array<{id:string;generation:number;actor:string;kind:DiscardResponseOffer["kind"]}>;
}
export interface DiscardResponseOffer {
 id:string;kind:"civil-servants"|"lurkers"|"salvage"|"venlesh"|"shambah";sourceId:string;sourceGeneration:number;
 targetId:string;targetGeneration:number;actor:string;cost:number;rotationCost:number;
}
export interface DiscardResponseBatch {
 id:string;origins:DiscardOrigin[];declined:string[];used:string[];
 prevention?:{offer:DiscardResponseOffer;remaining:string[]};
}
export interface RecoveryEventPlan {kind:import("@b5/card-behaviors").RecoveryEventKind;mode:string;targetId:string;targetGeneration:number;payerId?:string;payerGeneration?:number;conflictId?:string;marks:number;}
export interface TacticalAttackPlan {kind:"breach"|"hostile"|"rampage"|"lashing"|"dragon"|"shot-dark";attackerId:string;attackerGeneration:number;targetId:string;targetGeneration:number;conflictId?:string;ability?:AbilityName;}
export interface MatchState {
  /** Runtime contains private authorizations/drafts; accepted public DTOs are projected explicitly. */
  monitoredDeals?:import("@b5/rules-api").MonitoredDealState;
  monitoredNegotiationRevision?:number;
  monitoredPsi?:{entries:Array<{target:{id:string;generation:number};rotationSequence:number;groups:Array<{id:string;generation:number}>}>;saved?:{pending:PendingChoice|null;activeSeat:string|null};readying?:boolean};
  monitoredOpening?:{actor:string;sourceId:string;sourceGeneration:number;monitor:import("@b5/rules-api").MonitoredEntryRef;rotationSequence:number;rotationActionId?:string;operationIds:string[]};
  monitoredPenaltyEffects?:Array<{id:string;operationId:string;contractId:string;sourcePlayId:string}>;
  monitoredBreach?:{actor:string;key:string;action:import("@b5/rules-api").MonitoredAction;assessment:Extract<import("@b5/rules-api").MonitoredActionAssessment,{kind:"requires-confirmation"}>;at:import("@b5/rules-api").MonitoredClock;entries:Array<{id:string;generation:number}>;checkpoint:MatchState;root:CommandDecisionFrame};
  monitoredFulfillment?:{actor:string;contractId:string;clauseId:string;actionId:string;entry?:{id:string;generation:number}};
  monitoredSeen?:{turn:number;phase:string;entries:Array<{id:string;generation:number}>;conflicts:Array<{id:string;status:string;initiated:boolean;sequence:number}>;commitments:Array<{key:string;actor:string;sequence:number}>;wars:string[];eliminated:string[]};
  /** Private while the replacement conflict is selected from its controller's hand. */
  muddyExchange?: {actor:string;turn:number;sourceId:string;sourceGeneration:number;oldCardId:string;oldCardGeneration:number;newCardId:string;newCardGeneration:number;beforeIds:string[];cursor:number};
  premonitionReplays?:Array<{actor:string;eventId:string;generation:number;sequence:number;pending:PendingChoice|null;resumeStack:MatchState["resumeStack"];phase:MatchState["phase"];substep:string;cursor:number;activeSeat:string|null;actionOpportunitySeat?:string}>;
  privateZoneCustody?:Record<string,{generation:number;seatId:string}>;
  prolongedTalks?:Array<{id:string;actor:string;beneficiary?:string;sourceId:string;sourceGeneration:number;conflictId:string;turn:number;dueTurn:number;grantTurn:number;stage:"waiting"|"postponed"|"reinitiated"|"expired";revoked?:boolean;physicalGeneration?:number;totals?:{support:number;opposition:number;sides:Record<string,number>};reinitiatedConflictId?:string}>;
  abandonedSources?:Array<{id:string;generation:number}>;
  characterPayments?:Array<{key:string;actor:string;cardId:string;generation:number;remaining:number}>;
  corporateDebts?:Array<{id:string;borrower:string;lender:string;amount:number;turn:number;sourceId:string;sourceGeneration:number;settled:boolean;paymentId?:string}>;
  paymentReceipts?:Array<{id:string;actor:string;payer:string;amount:number;ordinary:number;temporary:number;restricted:Array<{id:string;amount:number}>;turn:number;sequence:number;characterId?:string;characterGeneration?:number;actionKey?:string;eventSourceId?:string;eventSourceGeneration?:number;discount?:number;refunded:boolean}>;
  /** Private authority/chooser continuation; no physical ownership is reassigned. */
  foreignCharacterAction?: import("./foreign-character-actions").ForeignCharacterAction;
  /** Bounded private performed-action history for action-type restrictions. */
  nativeCharacterActions?: import("./foreign-character-actions").NativeCharacterActionOccurrence[];
  nativeCharacterRotations?: Array<{id:string;generation:number;turn:number;sequence:number}>;
  /** Private physical-card permission history; survives either card leaving and reentering. */
  shadowOfShadowHistory?: Array<{actor:string;sourceId:string;cardId:string}>;
  loyaltyContests?: Array<{id:string;sourceId:string;sourceGeneration:number;dueTurn:number;entries:Array<{id:string;generation:number;seat:string}>;bids:Record<string,number>;settled?:boolean}>;
  lateConflictCouncilUsedRaces?: string[];
  lateConflictSanctions?: Array<{id:string;seat:string;sourceId:string;sourceGeneration:number;untilTurn:number}>;

  timeJumpGrants?:Array<{id:string;actor:string;sourceId:string;sourceGeneration:number;targetId:string;targetGeneration:number;startTurn:number;endTurn:number;used?:boolean;revoked?:boolean}>;
  recurringConflicts?:Array<{id:string;kind:"cloud"|"killer"|"thirdspace";dueTurn:number;sourceId?:string;generation?:number;actor:string;behaviorId:string;type:string;priorConflictId:string;done?:boolean}>;
  entryPromotionInstallments?:Array<{id:string;actor:string;targetId:string;generation:number;due:number;remaining:number;cardActionId:string}>;
  roundFinalUsed?:{turn:number;actors:string[]};
  roundFinalAction?:{actor:string;turn:number};
  roundForcedEnd?:{actor:string;turn:number};
  /** Private authoritative parent participation continuation. */
  roundSneak?:{actor:string;turn:number;fleetId:string;fleetGeneration:number;conflictId:string;eventId?:string;supportCost?:number;seen:string[];args:{option:string;selectedSource?:AbilityName;selectedPermission?:{source:AbilityName;as:AbilityName;half?:boolean;highest?:boolean};selectedSide?:string;resolutionReaction:boolean;silent:boolean;holoPayments:Record<string,boolean>}};

  racePsiConflictWards?:Array<{id:string;actor:string;target:string;turn:number}>;
  searchSignsUses?:string[];
  searchMeddleTargets?:Array<{target:string;turn:number}>;
  reactionPresidentConflictSeat?:{turn:number;actor?:string};
  reactionPredictions?:Array<{actor:string;sourceId:string;sourceGeneration:number;turn:number;answers:Array<{id:string;success:boolean}>;settled?:boolean}>;
  reactionDues?:Array<{actor:string;turn:number;amount:number;settled?:boolean}>;
  mobilizationInitiation?:{conflictId:string;actor:string;target:string;activeSeat:string|null;responseQueue:string[];responseIndex:number;revealedThisTrigger:string[];triggerSerial:number};
  mobilizationResolutionTurn?:number;
  babylonDestroyedCount?:number;
  continuityRuleChoice?:(CommandDecisionFrame & {key:string;chooser:string;sourceId:string;generation:number;kind:string;options:string[]});
  continuityAnytimeResume?:{pending:PendingChoice|null};
  continuityNotOne?:{actor:string;sourceId:string;generation:number;turn:number;cursor:number;passes:number};
  continuityStopsPlayed?:string[];
  continuityAgendaBans?:Array<{actor:string;identityKey:string}>;

  responseParticipation?:{actor:string;sourceId:string;generation:number;conflictId:string;role:"support"|"oppose"};
  ongoingGalenOffers?:string[];
  ongoingFirstSponsorships?:string[];
  ongoingMarkOffers?:Array<{sourceId:string;generation:number;targetId:string;targetGeneration:number;actor:string}>;
  ongoingConsents?:string[];
  ongoingAdmissions?:Array<{actor:string;sourceId:string;sourceGeneration:number;targetId:string;generation:number;turn:number;actionId:string}>;
  ongoingKosh?:Array<{actor:string;amount:number;turn:number}>;
  ongoingDuties?:Array<{id:string;sourceId:string;actor:string;race:string;level:number;payerId?:string;payerGeneration?:number;turn:number;countered:string[];done?:boolean;playId?:string}>;
  ongoingSponsorBans?:Array<{id:string;actor:string;definitionId:string;turn:number}>;
  ongoingSponsorships?:Array<{actor:string;targetId:string;generation:number;definitionId:string;sequence:number;paid:number}>;
  ongoingMajorVictories?:Array<{id:string;actor:string;turn:number}>;
  ongoingVictoryCheckpoint?:Array<{seatId:string;method:string}>;
  forceBackDormant?:boolean;
  trapAttacks?:Array<{actor:string;initiator:string;turn:number;targets:Array<{id:string;generation:number}>;attackers:Array<{id:string;generation:number}>}>;
  consumedChoices?:Array<{actor:string;sourceId:string;targetSeat:string;stage:"character"|"purge"}>;
  kemmerAdmissions?:Array<{sourceId:string;targetId:string;generation:number;conflictId:string;turn:number;actionId:string}>;
  agendaVictoryFeastWars?:Array<{actor:string;turn:number}>;
  agendaVictoryLosses?:Array<{id:string;generation:number;seat:string;turn:number;military:number}>;
  conditionRules?:Array<{playId?:string;id:string;kind:"sanctity"|"nightwatch-purge";sourceId:string;actor:string;target:string;turn:number}>;
  conditionPayments?:Array<{sourceId:string;actor:string;targetId:string;generation:number;cost:number}>;
  abilityAdmissions?:Array<{ruleId?:string;sourceId:string;sourceGeneration:number;targetId:string;generation:number;conflictId?:string;turn:number;kind:"sanctity"|"trace";actionId:string}>;
  organelleHealing?:Array<{id:string;generation:number;turn:number;mode:"inner"|"ambassador"}>;
  mageReadyOffers?:Array<{targetId:string;generation:number;rotation:number;turn:number;sources:Array<{id:string;generation:number}>}>;
  plaguedSpecies?:string[];
  leagueSupportSeat?:string;
  jupharDraws?:Array<{actor:string;sourceId:string}>;
  edgarsConsequences?:Array<{seat:string;sourceId:string;turn:number;done?:boolean}>;
  immediateActionBurst?:{actor:string;remaining:number;fresh?:boolean;blocked:Array<{id:string;generation:number}>};
  recoveryRecycle?:{actor:string;sourceId:string;generation:number;playId?:string};
  tacticalAttack?:{shot?:{multiplier:number;purged:number;generation:number};actor:string;sourceId:string;playId?:string;plan:TacticalAttackPlan;started:boolean;rotatedBefore?:boolean;rotationSequence?:number};
  holoPaymentQueue?:Array<{actor:string;targetId:string;generation:number;actionId?:string;conflictId:string;modifierId:string}>;
  uniqueAgendaEffects?:Array<{id:string;key:string;canceled?:boolean}>;
  uniqueAgendaKeys?:string[];
  startingTensions?:Record<string,number>;
  sinclairAssumedReplaced?:boolean;
  promotionExpiries?:Array<{id:string;targetId:string;generation:number;turn:number;canceled?:boolean}>;
  markAbilityEffects?:Array<{id:string;turn:number;mark:MarkName;amount:number;targetId:string;targetGeneration:number;canceled?:boolean}>;
  eventReadyQueue?:{preserve?:boolean;actor:string;sourceId:string;sourceGeneration:number;turn:number;entries:Array<{id:string;generation:number}>};
  neutralizationHistory?:Array<{id:string;generation:number;seatId:string;turn:number}>;
  visitorDiscounts?:Array<{identityKey:string;turn:number;amount:number}>;
  /** Scripted teaching session; rules still execute through ordinary legal choices. */
  tutorial?: {
    revision: number;
    stage: "intro" | "sponsor-agenda" | "sponsor-fleet" | "develop" | "recruit" | "promote" | "declare" | "support" | "resolve" | "victory" | "complete";
    intro: number;
    explainedDraws: number;
    /** Absent on saved tutorials using the original opening sequence. */
    curriculum?: 2;
    readLessons?: string[];
    conflictId?: string;
    influenceBeforeConflict?: number;
  };
  airRestorationOffers?:Array<{sourceId:string;generation:number;recipient:string;turn:number}>;
  presidentialCoupPlayed?:boolean;
  nextActionEventProtections?:Array<{protectedSeat:string;actorSeat:string;eventName?:string}>;
  conflictIncomeRedirects?:Array<{id:string;conflictId:string;actor:string;turn:number;canceled?:boolean}>;
  pawnPermissions?:Array<{id:string;actor:string;targetId:string;generation:number;canceled?:boolean}>;
  attackInterruptions?:Array<{context:NonNullable<MatchState["attackContext"]>;actor:string;option:string;forceHalf:boolean}>;
  pawnAction?:{actor:string;targetId:string;generation:number;controller:string};
  deckDeclaration?:{actor:string;cardId:string;cursor:number};
  deckDeclarationUses?:Array<{actor:string;turn:number;failed?:boolean}>;
  /** Private exact hand-entry provenance; never expose searched identities. */
  unexpectedActivities?:Array<{id:string;actor:string;target:string;sourceId:string;turn:number;used?:boolean;canceled?:boolean}>;
  /** Private, exact one-card capability for the pending forced initiation only. */
  unexpectedDeclaration?:{actor:string;owner:string;cardId:string;generation:number;key:string;sourceId:string;grantId:string;turn:number};
  feintDuties?:Array<{id:string;actor:string;sourceId:string;cardId:string;generation:number;canceled?:boolean;conflictId?:string}>;
  hiddenAgentSchedule?:{turn:number;settled:string[];checked:string[];stack:Array<{observer:string;watched:string;sourceId:string;generation:number;cursor:number}>};
  worldGoneMad?:Array<{id:string;sourceId:string;actor:string;controller:string;targetId:string;generation:number;race:string;due:number;playId?:string;settled?:boolean}>;
  fateIgnores?:Array<{sourceId:string;generation:number;actor:string;turn:number;actionId?:string}>;
  doomedSearches?:Array<{actor:string;sourceId:string;sourceGeneration:number;sequence:number;turn:number;cards:Array<{id:string;generation:number;key:string}>}>;
  doomedReturns?:Array<{id:string;sourceId:string;generation:number;eventId:string;actor:string;turn:number;canceled?:boolean;done?:boolean}>;
  apocalypsePurges?:Array<{hostId:string;generation:number;sourceId:string;turn:number;amounts:Partial<Record<MarkName,number>>;done?:boolean}>;
  tacticsThree?:Array<{id:string;actor:string;sourceId:string;turn:number;canceled?:boolean;members:Array<{id:string;generation:number;neutralizationSequence:number}>}>;
  gestalts?:Array<{id:string;actor:string;conflictId:string;turn:number;sourceId?:string;canceled?:boolean}>;
  globalShadowDiscounts?:Array<{amount:number;turn:number;sourceId:string;generation:number;cardActionId?:string}>;
  sheridanSucceededSinclair?:boolean;
  omenInevitable?:Array<{actor:string;sourceId:string;conflictId:string;selectedId:string;stage:"waiting"|"playing"}>;
  cardPlayWindow?:{actor:string;sourceId:string;generation:number;kind:"event"|"aftermath";entry:"event"|"sponsor-target"|"arms-race"|"chaos"|"hindsight"|"aftermath";args:unknown[];targets:string[];factionTargets:string[];requiresShadow:boolean;requiresElder:boolean;marks:number;influence:number;nativeApplicationInfluence?:number;copiedRotationApplication?:boolean;rotations:Array<{id:string;generation:number}>;declined:string[];usedNames:string[];references:Record<string,number>;confirmed?:{id:string;generation:number};markCost?:{id:string;generation:number;mark:MarkName};costsPaid?:boolean};
  aftermathNegationBans?:Array<{name:string;seat:string;turn:number}>;
  verdictRevealPending?:boolean;
  verdictTensionResume?:{pending:PendingChoice|null;activeSeat:string|null};
  conflictGameUses?:Array<{seatId:string;behaviorId:string}>;
  buildingInfluence?:{actor:string;ratingBefore:number;builderId:string;generation:number};
  resolutionDiscards?:Array<{id:string;targetId:string;generation:number;turn:number;sourceId:string;seatId:string;done?:boolean}>;
  contingencyActionUses?:Array<{seatId:string;turn:number;kind:string}>;
  influenceLossResponses?:Array<{id:string;seatId:string;turn:number;revealed:string[];entries:Array<{id:string;generation:number;hostId:string;hostGeneration:number}>}>;
  influenceLossResume?:{pending:PendingChoice|null;activeSeat:string|null;refreshAction?:boolean};

  discardResponses?:DiscardResponseBatch[];
  discardResponseResume?:{pending:PendingChoice|null;activeSeat:string|null};
  deferredPoliticalRules?:Array<{id:string;kind:"armistice"|"skip-ready";sourceId:string;actor:string;turn:number;settled?:boolean;eventPlayId?:string}>;
  councilVoteControls?:Array<{id:string;actor:string;target:string;roundId?:string}>;

  endTurnEventReturns?:Array<{handOnly?:boolean;id:string;actor:string;sourceId:string;generation:number;turn:number;resolved:boolean;canceled?:boolean;destination?:"hand"|"deck";returnSecretKey?:string}>;

  characterSearches?: CharacterSearchRequest[];
  characterSearchResume?: {pending:PendingChoice|null;afterDraw?:boolean};
  retainedAftermathHistory?: Array<{actor:string;turn:number;definitionId:string;name:string}>;
  resolutionSearchTurn?: number;
  readyResourcesOpen?:boolean;
  zathrasEntryTransfers?:Array<{actor:string;sourceId:string;generation:number}>;
  zathrasEffects?:Array<{kind:"next-card-cost"|"restore-text"|"intercept-influence";sourceId:string;sourceGeneration:number;actor:string;target:string;targetGeneration?:number;turn:number;cardActionId?:string;observedPlays?:number}>;
  specialCardPlayHistory?:Array<{definitionId:string;instanceId:string;generation:number;playerSeat:string;turn:number}>;
  sponsoredCardHistory?:Array<{definitionId:string;playerSeat:string;turn:number}>;
  councilAbstentions?:Array<{id:string;ambassadorId:string;generation:number;seatId:string;sourceVoteId:string}>;
  groupReadyQueue?: {actor:string;sourceId:string;sourceGeneration:number;turn:number;entries:Array<{id:string;generation:number}>};
  drawServiceUses?:Record<string,number>;
  drawRotationOffers?:Array<{id:string;sourceId:string;sourceGeneration:number;hostId:string;hostGeneration:number;rotation:number;actor:string;turn:number}>;
  drawRotationResume?:{pending:PendingChoice|null};
  immediateDeclaration?:{requiredCardId?:string;actor:string;eventId:string;generation:number;beforeIds:string[];cursor:number;ordinal:number;choosing:boolean;normalSlot?:boolean;additionalAction?:boolean;cardOnly?:boolean};
  declarationSourceUses?:Array<{actor:string;turn:number;key:string}>;
  pendingDeclarationSource?:{actor:string;key:string};
  repeatConflictSeat?:string;
  conflictOrderEffects?:import("./conflict-order").ConflictOrderEffect[];
  zathrasReplacementReturns?:Array<{actor:string;targetId:string;generation:number;owner:string;familyDiscard?:boolean}>;
  entryMarkPurges?:Array<{actor:string;sourceId:string;generation:number;mark:MarkName}>;
  inspectionQueue?: {actor:string;sourceId:string;allocations:Array<{seatId:string;amount:number}>};
  traitBenefits?: Array<{id:string;sourceId:string;sourceGeneration:number;targetId:string;generation:number;seatId:string}>;
  traitBenefitResume?: {pending:PendingChoice|null};
  actionFirstSeat?:string;
  enhancementDrawQueue?:Array<{seatId:string;count:number;sourceId:string;generation:number}>;
  drawAwards?: {queue:Array<{seatId:string;count:number;sourceId:string;generation:number}>;returnSeat:string;after:"buy"|"action"|"event"|"knowledge";conflictId?:string;discardCount?:number};
  drawHistory?: DrawRecord[];
  drawRoundStart?: {turn:number;handSizes:Record<string,number>};
  actionOpportunitySeat?:string;
  tensionDiscards?:Array<{actor:string;sourceId:string}>;
  tensionDiscardResume?:{pending:PendingChoice|null};
  grantedAbilityActions?: Array<{questionSourceId?:string;id:string;seatId:string;turn:number;spec:import("@b5/card-behaviors").AbilityActionSpec;target?:{id:string;generation:number}} >;
  /** In-progress optional Acolyte payments for the character action being committed. */
  acolyteUses?: Array<{ sourceId: string; sourceGeneration: number; discardId: string; discardGeneration: number; discardKey: string }>;
  isaFleetTransfer?: {fleetId:string;generation:number;priorPending:PendingChoice|null};
  mandatoryFleetOpposition?: {fleetId:string;generation:number;priorPending:PendingChoice|null};
  influenceOnlyAgendaBindings?: Array<{seatId:string;agendaId:string;generation:number}>;
  resolvingConflictId?: string;
  voteRound?: {
    backroomUsed?:string[];
    backroomVirtualVotes?:Record<string,string>;
    proxyVote?:{vote:string;actor:string};
    leaguePowerAwarded?:boolean;
    leagueBallotSeats?:Record<string,string>;
    id:string;kind:"council"|"isa"|"player";phase:"before"|"ballot"|"passed"|"done";
    voteControllers?:Record<string,string>;
    passed?:boolean;passivesApplied?:boolean;yesAmbassadors:Array<{id:string;generation:number;seatId:string}>;
    noRaces?:string[];noPassivesApplied?:boolean;
    noAmbassadors?:Array<{id:string;generation:number;seatId:string}>;
    abstentionIds?:string[];
    raceAbstentions?:Array<{id:string;generation:number;race:string}>;
    sponsored?:{actor:string;id:string;generation:number};
    ballot?:{order:string[];index:number;votes:Record<string,string>;isa:boolean;league:boolean;playerVote:boolean;ordered:boolean};
    after?:{aftermathPlayId?:string;afterConflictId?:string};
  };
  leadersWorldConflictLosses?:Array<{turn:number;seatId:string;conflictId:string;initiatorSeat:string}>;
  agendaWinMarkTriggers?: string[];
  borrowedDiscardCharacters?: Array<{instanceId: string; generation: number; turn: number; ownerSeat: string}>;
  discardEventPlay?: {actor: string; eventId: string; eventGeneration: number; sourceId: string; sourceGeneration: number; discardOwner: string; committed?: boolean};
  /** Top first; optional for legacy snapshots predating authoritative discard order. */
  discardOrder?: Record<string, string[]>;
  /** Unordered historical membership; never invent chronology for legacy/manual states. */
  discardUnknown?: Record<string, string[]>;
  discardCommandContinuation?: DiscardCommandContinuation;
  participationPolicies?:Array<{id:string;kind:import("@b5/card-behaviors").ParticipationPolicyKind;oneConflict?:boolean;cardActionId?:string;actorSeat:string;turn:number;sourceId:string;targetId?:string;generation?:number;conflictId?:string;settled?:boolean;allowedInitiatedConflictIds?:string[]}>;
  participationEffects?:ParticipationEffect[];
  hostBoostUses?:Array<{id:string;generation:number;turn:number}>;
  delayedCharacterDamage?:Array<{id:string;generation:number;turn:number;amount:number;sourceId:string}>;
  cultSponsorship?:{sourceId:string;sourceGeneration:number;hostId:string;hostGeneration:number;cardId:string;cardGeneration:number;handKey:string;turn:number};
  mercenaryServiceUses?:Array<{id:string;generation:number;turn:number}>;
  groupServiceTargets?:Array<{sourceId:string;sourceGeneration:number;targetId:string;targetGeneration?:number;turn:number}>;
  shadowWarBans?:number[];
  favorObligations?:Array<{actor:string;recipient:string;seenConflictIds:string[];conflictId?:string}>;
  rabbleBonuses?:Array<{consumed?:boolean;sourceId:string;actionId:string;actor:string;hostId:string;generation:number;targetRace:string;turn:number}>;
  homunculusGains?:Array<{sourceId:string;generation:number;hostId:string;hostGeneration:number;actor:string;conflictId:string;turn:number;bonusDone?:boolean;returnDone?:boolean}>;
  sourceActions?: CardActionRecord[];
  actionGrants?: ActionGrant[];
  actionControls?: Array<{actionId:string;targetId:string;generation:number;turn:number;priorSeat:string;seat:string;appliedSeat:string}>;
  participationHistory?: Array<{sourceId:string;generation:number;turn:number;conflictId:string;supported?:boolean}>;
  actionBans?: Array<{id:string;sourceId:string;generation:number;turn:number;key:string}>;

  conflictPolicies?: ConflictPolicyEffect[];
  readyHealingQueue?:Array<{sourceId:string;generation:number;targetId:string;targetGeneration:number;actor:string;round:number}>;
  turnRules?: TurnRuleEffect[];
  conflictVictories?:Array<{conflictId:string;seatId:string;turn:number}>;
  exposedDeadlines?:Array<{sourceId:string;seatId:string;startTurn:number;dueTurn:number;done?:boolean}>;
  warObservedTurn?:number;
  sponsorshipIdentityBans?:Array<{seatId:string;identityKey:string;turn:number;sourceId:string}>;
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
  relations: Array<{ questionSourceId?: string; id: string; kind: string; parties: string[]; duringCivilWar?: boolean; civilWarRacesAtCreation?:string[]; treaty?:{id:string;races:string[];partners:string[];sourceId:string}; ratingBonus?:number }>;
  babylon5Influence: number;
  conflictEntryPolicies?:Array<{id:string;kind:"gravity"|"retaliation"|"intervention"|"sortie";actor:string;turn:number;startSequence:number;source:CardInstance;conflictId?:string;targetId?:string;targetGeneration?:number;seen:string[];done?:boolean;canceled?:boolean}>;
  entryRetaliations?:Array<{policyId:string;key:string;race:string|null;actor:string}>;
  temporaryElderInfluence?:Array<{elder:"shadow"|"vorlon";amount:number;turn:number;operationId?:string}>;
  shadowInfluence: number;
  vorlonInfluence: number;
  shadowWar: boolean;
  /** Entry requirements can depend on a war having begun even after it ends. */
  shadowWarHasBegun?: boolean;
  babylonReachedTwentyBeforeShadowWar?: boolean;
  babylonTransferUsage?: Array<{seatId:string;turn:number;identityKey:string}>;
  /** After Shadow War ends: Shadow/Vorlon influence cannot increase (Who Do You Serve? / We Say It's Over). */
  shadowVorlonInfluenceLocked: boolean;
  /** Turn number when a control-bid was last used on an instance (Ipsha Battleglobe). */
  controlBidUsedTurn: Record<string, number>;
  /** Impasse: when `turn` equals this value, skip the Action round after conflict reveal. */
  skipActionRoundUntilTurn: number | null;
  /** Disruption: while `turn` is less than or equal to this value, sustain is forbidden. */
  forbidSustainUntilTurn: number | null;
  /** Maintain Control: while `turn` ≤ this, events cannot be played. */
  forbidEventsUntilTurn: number | null;
  /** Maintain Control: while `turn` ≤ this, characters cannot be sponsored. */
  forbidCharacterSponsorUntilTurn: number | null;
  /** Parliament of Dreams: while `turn` ≤ this, characters/fleets cannot declare attacks. */
  cannotAttackUntilTurn: number | null;
  /** Shine in the Night: only this seat may declare conflicts while `turn` ≤ the paired until. */
  onlyInitiatorMayDeclareSeat: string | null;
  onlyInitiatorMayDeclareUntilTurn: number | null;
  isa: { exists: boolean; founderSeat: string | null; members: string[]; sourceId?:string;generation?:number };
  observedMarkedPlays?:string[];
  promotionReactions?:Array<{sourceId:string;generation:number;actor:string;triggerId:string;triggerGeneration:number}>;
  promotionReactionResume?:{pending:PendingChoice|null};
  characterReactions?: Array<{sourceId:string;generation:number;actor:string;amount:number;race?:string;own:boolean;optional:boolean}>;
  characterReactionResume?: {pending:PendingChoice|null};
  delayedPowerBonuses?: Array<{actor:string;turn:number;amount:number;sourceId:string}>;
  pending: PendingChoice | null;
  events: PublicEvent[];
  randomState: number;
  randomLog: string[];
  operations: OperationRecord[];
  eventPlays: EventPlayRecord[];
  /** Aftermath plays during the current resolution's aftermath round. */
  aftermathPlays: AftermathPlayRecord[];
  usedUnique: string[];
  /** Beyond the Rim: identity keys banned from re-entering play. */
  bannedIdentityKeys: string[];
  removedPersonalities: string[];
  /** Definition names that have entered play at least once (Honored Position → Entil'zha). */
  everEnteredNames: string[];
  receipts: Record<string, CommandResult>;
  acknowledged: Record<string, boolean>;
  decksSubmitted: Record<string, boolean>;
  /** Absent in legacy snapshots; do not reconstruct from secret current zones. */
  submittedDeckLists?: Record<string, DeckList>;
  openingsSelected: Record<string, boolean>;
  deckOrder: Record<string, string[]>;
  /** Recipient-private observations, never actual unobserved deck order. */
  deckObservations?:Record<string,Record<string,Array<{position:number;definitionId:string}>>>;
  /** Face-down Crusade pile order per seat (C45: not the main deck). */
  crusadeOrder: Record<string, string[]>;
  /** Enhancement instance id hosting the pile, if any. */
  crusadeHostId: Record<string, string | null>;
  combatSearchValen?:{actor:string;sourceId:string;conflictId:string;cardId:string;generation:number;stage:"waiting"|"playing"};
  freeCharacterEntries?: Array<{combatSearchValen?:boolean;afterConflictId?:string;cardId:string;pending:PendingChoice|null;activeSeat:string|null;responseQueue:string[];responseIndex:number;revealedThisTrigger:string[];triggerSerial:number;acolyteUses:MatchState["acolyteUses"]}>;
  resumeStack: Array<{ type: "after-action" | "after-mercenary" | "after-free-entry"; actor: string; substantive: boolean }>;
  nextSerial: number;
  sequence: number;
  readyRounds: number;
  /** One-shot delayed event payments; independent of the source's zone. */
  readyPayments?: Array<{id:string;turn:number;timing:"ready"|"endReady";amount:number;perFreeTrade?:boolean;perMark?:MarkName;seatId:string;sourceId:string;operationId:string}>;
  activeSeat: string | null;
  passMarks: string[];
  cursor: number;
  resolutionQueue: string[];
  aftermathMarks: string[];
  grantLinks: GrantLink[];
  conquestResponses?:Array<{id:string;kind:"conquerLocation"|"hostConquestThreat";actor:string;locationId:string;locationGeneration:number;conflictId?:string;sources:Array<{id:string;generation:number;hostId:string;hostGeneration:number}>;revealed:string[]}>;
  conquestResponseResume?:{pending:PendingChoice|null};
  drawObligations?:Array<{id:string;turn:number;kind:"unique-conflict-winner"|"initiate-conflict";amount:number;seatId:string;sourceId:string;operationId:string}>;
  characterPenalties?:Array<{turn:number;seatId:string;amount:number;sourceId:string;sourceGeneration:number;conflictId:string}>;
  freeDrawForfeits?:{turn:number;seats:string[]};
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
  /** Action opportunities, including passes, scoped to their turn. Optional for old snapshots. */
  actionChances?: Record<string,{turn:number;count:number}>;
  configFrozen: boolean;
  mercenaryTie: boolean;
  currentArgs: Record<string, unknown>;
  deckBottomsArePrivate: true;
  /** Active ordinary attack while contingency response windows run (postAttack). */
  pendingDiscardRetrieval?: { reactionAction?:string; eventOperationId?:string;afterDuel?:{conflictId:string;operationId:string};soulReturn?:{sourceId:string;playId?:string}; assemblyReturn?:boolean; afterTargetedConflict?:{conflictId:string;sourceId:string}; afterRoamConflictId?:string; cardId: string; seatId: string; generation?:number; ownerSeat?:string };
  aftermathRecoveryQueue?:{actor:string;sourceId:string;playId?:string;entries:Array<{id:string;generation:number}>};
  damageCommandContinuation?: DamageCommandContinuation;
  /** Frozen exchange packets and a serializable continuation; no damage commits while choices wait. */
  namedCharacterControllers?:Record<string,string[]>;
  corpsSponsorIncome?:Array<{sourceId:string;generation:number;actor:string;cardId:string;cardGeneration:number}>;
  corpsSponsorIncomeResume?:{pending:PendingChoice|null};
  guardedDiscardContinuation?: CommandDecisionFrame & {key:string;chooser:string;targetId:string;targetGeneration:number;guards:Array<{id:string;generation:number}>};
  fleetCopyAllowances?:Array<{actor:string;sourceId:string;sourceGeneration:number;identityKey:string}>;
  fleetCopyReturn?:{actor:string;identityKey:string;entries:Array<{id:string;generation:number}>;pending:PendingChoice|null};
  coordinatedAttack?: {
    notAlone?:{targets:Array<{id:string;generation:number;conflictId:string}>;actionId?:string;earlyReturns?:string[]};
    actor:string;sourceId:string;conflictId:string;targetId:string;targetGeneration:number;
    attackers:Array<{id:string;generation:number}>;
    phase:"event"|"register"|"pre"|"damage"|"post";index:number;stage:"prelude"|"early"|"late"|"finish";
    contexts:Array<NonNullable<MatchState["attackContext"]>>;returnId?:string;earlyIds?:string[];returnEarly?:boolean;
  };
  attackDamageBatch?: {
    actor: string; option: string; forceHalfOnTarget: boolean; nextStage: AttackDamageStage;
    attackerGeneration: number; targetGeneration: number;
    proposals: DamageProposal[]; index: number;
    rotations: Array<{id: string; generation: number; seatId: string; cost: number}>;
  };
  attackHistory?:Array<{collarGunQualifier?:boolean;targetWasOpposing?:boolean;sourceAbility?:AbilityName;asAbility?:AbilityName;neutralizedTargets?:Array<{id:string;generation:number;seatId:string;type:string}>;conflictId?:string;attackerSeat?:string;attackerRace?:string|null;targetType?:string;targetBaseMilitary?:number;targetMilitary?:number;neutralized?:boolean;id:string;turn:number;sequence:number;attackerId:string;attackerGeneration:number;targetId:string;targetGeneration:number;targetSeat:string;targetAmbassador:boolean;damage:number;completed:boolean}>;
  pairConflictRules?:Array<{id:string;kind:"cease-fire"|"war-cost";warOnly?:boolean;pair:[string,string];startTurn:number;untilTurn?:number;warIds?:string[]}>;
  stateNegations?:Array<{relationId:string;turn:number;sourceId:string}>;
  attackContext: {
    captainSearched?:string[];
    captainProtection?:{targetId:string;generation:number;recipientId:string;recipientGeneration:number;prevent:boolean;redirected:boolean};
    combatSearchMainGunDone?:string[];
    combatSearchShot?:{sourceId:string;generation:number;multiplier:number;severeRemaining:number};
    responseCanceled?:boolean;
    mageReactionOffers?:string[];
    takeOverResistance?:number;
    reactionProtection?:number;
    reactionLocationWard?:boolean;
    interruptDeclined?:string[];
    historyId?:string;
    withdrawalDeclined?:string[]; priorCommitments?:Commitment[];
    attackerLoyalties?:Array<string|null>;targetLoyalties?:Array<string|null>;
    attackerRace?: string|null; targetRace?: string|null; targetType?: import("@b5/rules-api").CardType;
    returnSource?: AbilityName;
    attackerId: string; targetId: string; conflictId: string;
    attackOption?: string; actor?: string; forceHalfOnTarget?: boolean;
    fleetRetaliationDone?: boolean;
    wushPurgeDone?:boolean;
    discardSpecialAttacker?: boolean;
    outsideConflict?: boolean; attackerGeneration?:number; targetGeneration?:number; attackAbility?:AbilityName; sourceAbility?:AbilityName;
    preventDamage?: boolean; attackBonus?: number; entrap?: boolean; revenge?: boolean;
    /** Double-cross: the attacker suffers half of this exchange's return damage, rounded up. */
    halveAttackerDamage?: boolean;
    discardAttackerAfterAttack?: boolean;
    deferredAttackerMarkSource?:string;
    deferredAttackerMarkActor?:string;
    /** Chosen during the pre-attack reveal and applied after this exchange, so it does not change the same damage. */
    deferredAttackerMark?: "conspiracy" | "strife" | "destiny";
  } | null;
  /** Tension/unrest changes available to reverse (ISN / Nightwatch). */
  changeLog: DirectedChangeRecord[];
  /**
   * Active player-vote effect (Secrets of Success): resolved when the vote tallies.
   */
  councilConflictPenalties?: Array<{id:string;conflictId:string;turn:number;sourceId:string;operationId?:string;settled?:boolean}>;
  councilVoteEffect?: {
    sourceSnapshot?:CardInstance;
    actionId?:string;
    afterConflictId?:string;
    sourceId:string; actorSeat:string; chair:string; targetId?:string; targetGeneration?:number; targetSeat:string;
    spec:CouncilVoteSpec; eventPlayId?:string; sequence:number; turn:number; aftermathPlayId?:string;
    councilYes?:number; councilNo?:number; yesSeats:string[];
    ballotSeats?:Record<string,string>;
  };
  playerVoteEffect: {
    kind: "takeOutsideIntoHand";
    actorSeat: string;
    outsideId: string;
  } | null;
  /**
   * Babylon 4 rebuild queue: seats who may rebuild, current seat index, and step.
   */
  babylon4Rebuild: {
    conflictId: string;
    seats: string[];
    index: number;
    step: "offer" | "remove-deck" | "add-outside" | "pick-hand";
  } | null;
  /** Mechanic lab match. Absent on snapshots saved before the lab existed. */
  lab?: boolean;
  /** Lab board has been installed once. A second install is refused. */
  labInstalled?: boolean;
  /** The action prompt has been opened after lab install. */
  labBooted?: boolean;
  /** Seat whose observation the lab browser is viewing. */
  labViewSeat?: string | null;
  /** Short mechanic line shown on the lab table. */
  labNote?: string;
  vorlonDreamPayment?: {subjectId:string;subjectGeneration:number;sourceId:string;sourceGeneration:number;holderId?:string;holderGeneration?:number;turn:number;action:"sponsor"|"promote"};
  mediaPermissions?: Array<{cardId:string;cardGeneration:number;actionCardId:string;actionCardGeneration:number;conflictId:string;actor:string;action:string}>;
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
    lastSubstantiveSequence: 0,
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
    startingTensions:{...tensions},
    civilWarRaces: [],
    relations: [],
    babylon5Influence: 4,
    shadowInfluence: 4,
    vorlonInfluence: 4,
    shadowWar: false,
    shadowVorlonInfluenceLocked: false,
    controlBidUsedTurn: {},
    skipActionRoundUntilTurn: null,
    forbidSustainUntilTurn: null,
    forbidEventsUntilTurn: null,
    forbidCharacterSponsorUntilTurn: null,
    cannotAttackUntilTurn: null,
    onlyInitiatorMayDeclareSeat: null,
    onlyInitiatorMayDeclareUntilTurn: null,
    isa: { exists: false, founderSeat: null, members: [] },
    pending: null,
    events: [],
    randomState: seed >>> 0,
    randomLog: [],
    operations: [],
    leadersWorldConflictLosses: [],
    eventPlays: [],
    aftermathPlays: [],
    observedMarkedPlays: [],
    usedUnique: [],
    bannedIdentityKeys: [],
    removedPersonalities: [],
    everEnteredNames: [],
    playerVoteEffect: null,
    babylon4Rebuild: null,
    receipts: {},
    acknowledged: {},
    decksSubmitted: {},
    openingsSelected: {},
    discardOrder: {},
    deckOrder: {},
    crusadeOrder: {},
    crusadeHostId: {},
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
    actionChances: {},
    configFrozen: false,
    mercenaryTie: false,
    currentArgs: {},
    deckBottomsArePrivate: true,
    attackContext: null,
    changeLog: [],
    lab: false,
    labInstalled: false,
    labBooted: false,
    labViewSeat: null,
    labNote: "",
  };
}

export function initialTension(a: string, b: string): number {
  const key = [a, b].sort().join("|");
  if (key === "Centauri|Human") return 1;
  if (key === "Human|Minbari") return 3;
  if (key === "Centauri|Narn") return 4;
  return 2;
}

export function activeFactions(state: MatchState): FactionState[] {
  return state.factions.filter((faction) => !faction.eliminated && !faction.forfeitCause);
}
