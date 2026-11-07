export const ENGINE_API_VERSION = "1.0.0";
export const STATE_SCHEMA_VERSION = 1;

export type CoverageState =
  | "imported"
  | "normalized"
  | "behavior-implemented"
  | "rules-reviewed"
  | "tested"
  | "enabled"
  | "blocked";

export type CardType =
  | "character"
  | "group"
  | "fleet"
  | "location"
  | "enhancement"
  | "agenda"
  | "event"
  | "contingency"
  | "conflict"
  | "aftermath";

export type AbilityName = "diplomacy" | "intrigue" | "psi" | "military" | "leadership";

export type MarkName = "conspiracy" | "destiny" | "doom" | "strife" | "shadow" | "vorlon";

export type IdentityClass = "limited" | "multiple" | "unique";

export type ZoneName =
  | "submitted"
  | "deck"
  | "hand"
  | "innerCircle"
  | "support"
  | "discard"
  | "removed"
  | "agenda"
  | "outside"
  | "crusade";

export interface SourceReference {
  id: string;
  title: string;
  publicationDate: string | null;
  locator: string;
  url: string | null;
  category: "rulebook" | "rulings" | "errata" | "compilation" | "comparison" | "unofficial" | "technical";
  use: string;
}

export {normalizedCharacterRoles} from "./character-roles";

export interface CardDefinition {
  id: string;
  printingIds: readonly string[];
  name: string;
  primaryType: CardType;
  subtypes: readonly string[];
  printedRace: string | null;
  species: readonly string[];
  personalityKey: string | null;
  identityKey: string;
  printedCost: number | null;
  /** Parsed printed requirement; never inferred from marks pictured on the card. */
  printedVorlonRequirement?: number;
  /** Dated ruling: a variable payment supplies no cost for other cards to reference. */
  undefinedInfluenceCost?: boolean;
  printedAbilities: Readonly<Partial<Record<AbilityName, number>>>;
  printedMarks: Readonly<Partial<Record<MarkName, number>>>;
  boldTraits: readonly string[];
  /** Reviewed semantic aliases for printed traits; raw bold text stays immutable. */
  normalizedTraits?: readonly string[];
  identityClass: IdentityClass;
  /** Printed immutable keyword, independent of effect-text suppression. */
  irrevocable?: boolean;
  printedText: string;
  effectiveTextByRuleset: Readonly<Record<string, string>>;
  behaviorRefsByRuleset: Readonly<Record<string, string>>;
  clarificationIds: readonly string[];
  imageRefs: readonly string[];
  provenance: readonly SourceReference[];
  coverageByRuleset: Readonly<Record<string, CoverageState>>;
  coverageNote: string;
  startingAmbassador: boolean;
  raceRestricted: boolean;
  damageResistance: boolean;
  marksGranted: Readonly<Partial<Record<MarkName, number>>>;
  grantOngoing: boolean;
  picturedMarksOnly: boolean;
}

export type PackageKind = "ruleset" | "format" | "module" | "card-pool";
export type ReleaseStatus = "reviewed" | "blocked" | "unavailable";

export type MechanismName =
  | "deckConstruction"
  | "setup"
  | "turnSequence"
  | "initiative"
  | "economy"
  | "sponsorship"
  | "abilities"
  | "participation"
  | "attacks"
  | "damage"
  | "identity"
  | "politics"
  | "voting"
  | "aftermaths"
  | "draws"
  | "victories"
  | "elimination"
  | "effectTiming"
  | "effectLifetimes";

export interface RulesPackageDescriptor {
  id: string;
  version: string;
  title: string;
  kind: PackageKind;
  releaseStatus: ReleaseStatus;
  blockedReason?: string;
  engineApi: string;
  schemaVersion: number;
  dependsOn: readonly string[];
  conflictsWith: readonly string[];
  replaces: readonly MechanismName[];
  providesBase: boolean;
  deckMinimum?: number;
  victoryPower?: number;
  majorMargin?: number;
  clientCapabilities: readonly string[];
  sourceIds: readonly string[];
  productPreset: boolean;
}

export interface PackageDigest {
  id: string;
  version: string;
  contentHash: string;
  releaseStatus: ReleaseStatus;
}

export interface ResolvedRules {
  rulesetId: string;
  rulesetVersion: string;
  formatId: string;
  packages: readonly PackageDigest[];
  decisionsHash: string;
  cardSemanticsHash: string;
  phaseGraphHash: string;
  manifestHash: string;
  schemaVersion: number;
  engineApi: string;
  deckMinimum: number;
  victoryPower: number;
  majorMargin: number;
  mechanismOwners: Readonly<Record<MechanismName, string>>;
  clientCapabilities: readonly string[];
  cardPoolId: string;
}

export interface RuleDecision {
  templateOnly?: false;
  decisionId: string;
  status: "unresolved" | "resolved" | "partial";
  ruleset: { id: string; version: string };
  question: string;
  sources: Array<{
    title: string;
    publicationDate: string | null;
    locator: string;
    url: string | null;
    category: string;
    sourceHash: string | null;
  }>;
  affectedCardIds: string[];
  interpretations: Array<{ id: string; summary: string }>;
  selectedInterpretation: string | null;
  rationale: string | null;
  testIds: string[];
  blockedCoverage: string[];
  reviewedBy: string | null;
}

export interface FactionSetup {
  seatId: string;
  race: string;
  factionId: string;
  designations: readonly string[];
  displayName: string;
}

export interface DeckKnowledge {
  deckSeat:string;totalCards:number;compositionExact:boolean;unaccountedCards:number;
  remaining?:Array<{definitionId:string;count:number;minimumCount:number}>;
  knownPositions:Array<{position:number;definitionId:string}>;
}
export interface DeckList {
  factionRace: string;
  cards: readonly { definitionId: string; count: number }[];
}
export interface FilteringCard {
  card:PublicCard;sponsorCost?:number;eventCost?:number;declarationAllowed:boolean;identityAvailable:boolean;
  liveSupport:Array<{conflictId:string;amount:number;otherSupport:number}>;
}
export interface HandFilteringPreview {
  sourceRef:string;sponsorRef?:string;rotationRefs:string[];influenceCost:number;availableInfluence:number;
  draw:number;bottom:number;unsafeDraw:boolean;knowledge?:DeckKnowledge;
  baseline:FilteringCard[];cards:FilteringCard[];heldRefs:string[];
  power:ReplacementPlanPreview["power"];rating:Array<{seatId:string;before:number;after:number}>;
}

export type PhaseName =
  | "setup"
  | "ready"
  | "conflict"
  | "action"
  | "resolution"
  | "draw"
  | "finished";

export interface MatchCommand {
  matchId: string;
  commandId: string;
  expectedVersion: number;
  kind: string;
  args: Record<string, unknown>;
}

export interface PublicEvent {
  sequence: number;
  type: string;
  summary: string;
  seatId?: string;
  data?: Record<string, unknown>;
}

export interface CommandResult {
  ok: boolean;
  commandId: string;
  version: number;
  error?: { code: string; message: string };
  events: PublicEvent[];
}

/** Chooser-authorized quotes for a staged ability-total rotation payment. */
export interface AbilityPaymentPreview {
  sourceRef: string;
  ability: AbilityName;
  required: number;
  selectedRefs: string[];
  selectedAbility: number;
  selectedInfluenceCost: number;
  availableInfluence: number;
  candidates: Array<{ cardRef: string; ability: number; influenceCost: number }>;
  tensionChanges?: Array<{ optionId: string; from: string; to: string; before: number; after: number }>;
}

/** Public estimates for a supported ability boost; not simulated combat or victory. */
export interface AbilityDevelopmentPreview {
  /** Defaults to true for existing leadership and rotating boosts. */
  rotatesSource?: boolean;
  consumesSource?: boolean;
  paymentAmount?: number;
  sourceRef: string;
  influenceCost: number;
  targets: Array<{ targetRef: string; ability: AbilityName; amount: number;
    /** One additional leadership action, revalidated when it is actually taken. */
    followupLeaderRef?: string;
    /** Gain from taking the legal leadership action without this boost. */
    alternativeAmount?: number;
    conflicts: Array<{ conflictId: string; role: "support" | "oppose"; committed: boolean; currentAbility: number; sourceContribution: number }> }>;
}

/** Native recovery outcome and total influence cost for an offered action. */
export interface RecoveryPreview {
  survivalThreatsAvoided?: number;
  conflictGains?: Array<{ conflictId: string; role: "support" | "oppose"; amount: number; committed?: boolean; currentAbility?: number; sourceContribution?: number }>;
  rotatesSource?: boolean;
  consumesSource?: boolean;
  paymentAmount?: number;
  sourceRef: string;
  targetRef: string;
  normalRemoved: number;
  severeRemoved: number;
  unneutralizes: boolean;
  influenceCost: number;
}

export interface AftermathResolutionPreview {
  kind:"better-place"|"alone"|"pundits";
  payments:string[];
  paymentInfluence:Record<string,number>;
  influenceCost:number;
  effects:Array<{kind:"influence"|"power"|"damage"|"mark"|"elder";seatId:string;amount:number;targetRef?:string;mark?:MarkName}>;
  fullyModeled:boolean;
  followups?:Array<{count:number;definitionIds:string[]}>;
}
export interface ReplacementPlanPreview {
  followups?:Array<{flow:string;optionId:string;influenceCost:number}>;
  additionalInfluenceCost?:number;
  returnedCards?:Array<{ref:string;seatId:string;definitionId:string}>;
  removedCards?:Array<{ref:string;seatId:string;definitionId:string}>;
  selection?:string[];
  aftermaths?:string[];
  controllerSeat:string;
  power:Array<{seatId:string;before:number;after:number;blockedBefore:boolean;blockedAfter:boolean}>;
  abilities:Array<{seatId:string;before:number;after:number}>;
  marks:Array<{seatId:string;before:Partial<Record<MarkName,number>>;after:Partial<Record<MarkName,number>>}>;
  discardedRefs:string[];
}
export interface HateCrimePreview {
  targetRef:string;
  supportCapacity:number;
  oppositionCapacity:number;
  outcomes:Array<{margin:number;babylonLoss:number;discardTarget:boolean;power:Array<{seatId:string;before:number;after:number}>}>;
}
export interface PublicOpportunityPlan {
  id:string;seatId:string;influenceCost:number;margin:number;requiredMargin:number;
  /** Already committed margin for reviewed direct-currency conflicts, before optional future support. */
  currentMargin?:number;
  power:ReplacementPlanPreview["power"];rating:Array<{seatId:string;before:number;after:number}>;future?:boolean;contested?:{probability:number;margin:number;requiredMargin:number;power:ReplacementPlanPreview["power"];rating:Array<{seatId:string;before:number;after:number}>};
}
export interface PublicPlayResponses<T> {chooserSeat:string;options:Array<{optionId:string;quote:T}>}
export interface NextConflictPreview {
  responses?:PublicPlayResponses<NextConflictPreview>;
  power?:ReplacementPlanPreview["power"];rating?:Array<{seatId:string;before:number;after:number}>;losses?:Array<{ref:string;damage:number;neutralized:boolean;removed:boolean}>;
  influenceCost:number;additionalSlot:boolean;baselineSlots:number;blocked:boolean;candidates:Array<{cardRef:string;ability:AbilityName;automaticOpposition:number;requiredMargin:number;rivalOpposition:number;influenceCost:number;participants:Array<{ref:string;strength:number}>}>
}
/** Conditional lost-leverage bound, not an expected payout or executable future voting strategy. */
export interface CouncilVoteOutcome {
  responses?:PublicPlayResponses<CouncilVoteOutcome>;
  babylon:{before:number;after:number};
  power:ReplacementPlanPreview["power"];
  rating:Array<{seatId:string;before:number;after:number}>;
  margins:Array<{conflictId:string;before:number;after:number}>;
}
export interface CouncilVoteComparison {
  sourceRef:string;conditional:true;
  scenarios:Array<{otherBallots:Record<string,string>;before:CouncilVoteOutcome[];after:CouncilVoteOutcome[]}>;
}
export interface CoordinatedFireOutcome {
  rotationRefs:string[];
  responses?:PublicPlayResponses<CoordinatedFireOutcome>;
  influenceCost:number;
  power:ReplacementPlanPreview["power"];
  rating:Array<{seatId:string;before:number;after:number}>;
  losses:Array<{ref:string;seatId:string;damage:number;neutralized:boolean;removed:boolean}>;
  impact?:NonNullable<NonNullable<ChoiceOption["assetOpportunity"]>[number]["impact"]>;
}
export interface CoordinatedFirePlan {
  selectionRefs:string[];targetRef:string;conflictId:string;returnRef?:string;
  outcome:CoordinatedFireOutcome;
}
export interface EventOpportunityPreview {
  responses?:PublicPlayResponses<EventOpportunityPreview>;
  kind:"conscription"|"block-transfers"|"no-conflicts";
  influenceCost:number;before:PublicOpportunityPlan[];remainingCards?:number;eligibleCopies?:number;
  cases:Array<{definitionId?:string;weight:number;entered:boolean;unrestBefore:number;unrestAfter:number;power:ReplacementPlanPreview["power"];rating:Array<{seatId:string;before:number;after:number}>;after:PublicOpportunityPlan[]}>;
}
export interface CharacterOpportunityOutcome {
  influenceCost:number;power:ReplacementPlanPreview["power"];rating:Array<{seatId:string;before:number;after:number}>;after:PublicOpportunityPlan[];
  impact:NonNullable<NonNullable<ChoiceOption["assetOpportunity"]>[number]["impact"]>;
}
export interface AmbassadorOfferCase {responses?:PublicPlayResponses<AmbassadorOfferCase>;accept:boolean;acceptedSeats:string[];power:ReplacementPlanPreview["power"];rating:Array<{seatId:string;before:number;after:number}>;winners:string[];influenceCost:number;rotationRef?:string;marksBefore:number;marksAfter:number;elderBefore:number;elderAfter:number;losses:Array<{ref:string;damage:number;neutralized:boolean;removed:boolean}>}
export interface AmbassadorOfferPreview {
  mark:"shadow"|"vorlon";stage:"play"|"response";beforeWinners:string[];
  cases:AmbassadorOfferCase[];
}
export interface ElderDevelopmentPreview {
  targetRef:string;
  mark:"shadow"|"vorlon";
  influenceCost:number;
  marksBefore:number;
  marksAfter:number;
  elderBefore:number;
  elderAfter:number;
  beforeWinners:string[];
  winners:string[];
  power:ReplacementPlanPreview["power"];
  rating:Array<{seatId:string;before:number;after:number}>;
  before:PublicOpportunityPlan[];
  after:PublicOpportunityPlan[];
  losses:Array<{ref:string;damage:number;neutralized:boolean;removed:boolean}>;
}
export interface AbilityAftermathPlan { opportunities:PublicOpportunityPlan[];influenceCost:number;fleetRef?:string }
export interface AbilityAftermathPreview {
  targetRef:string;influenceCost:number;power:ReplacementPlanPreview["power"];rating:Array<{seatId:string;before:number;after:number}>;
  before:PublicOpportunityPlan[];after:PublicOpportunityPlan[];beforeWinners:string[];winners:string[];
  losses:ElderDevelopmentPreview["losses"];
  future?:{knowledge:DeckKnowledge;before:AbilityAftermathPlan[];after:AbilityAftermathPlan[];draws:Array<{definitionId:string;before:AbilityAftermathPlan[];after:AbilityAftermathPlan[]}>};
}
export type CurrencyAftermathPreview = Pick<AbilityAftermathPreview,"influenceCost"|"power"|"rating"|"beforeWinners"|"winners"|"losses">;
/** Bounded native current-action plans; chooser-only metadata, never a future hidden-state policy. */
export interface ActionOpportunityPreview {
  kind:"lead"|"rotate-character"|"tension"|"purge-mark"|"repair-led-fleet"|"extra-conflict";sourceRef:string;before:PublicOpportunityPlan[];
  plans:Array<{targetRef?:string;signedAmount?:number;destinationFactionSeat?:string;mark?:MarkName;additional?:PublicOpportunityPlan;additionalCouncil?:CouncilVoteOutcome;additionalLosses?:CharacterOpportunityOutcome["impact"]["losses"];outcome:CharacterOpportunityOutcome;fleet?:{before:PublicCard;after?:PublicCard};recruits:Array<{card:PublicCard;beforeCost?:number;afterCost?:number}>}>;
}
export interface ChoiceOption {
  /** Chooser-only, bounded native outcomes for the deck-priority card package. */
  deckPriority?: { sourceRef:string; modeled:boolean; actionCost:number; promotionOptionsBefore:number; before:PublicOpportunityPlan[]; plans:Array<{
    outcome:CharacterOpportunityOutcome;
    assets:Array<{before:PublicCard;after?:PublicCard}>;
    draws:number; preservedPromotionOptions:number; restored:number; recovered:boolean; consumed:boolean;
    declarations: Array<{ref:string;before?:{cost:number;support:number;opposition:number;margin:number};after?:{cost:number;support:number;opposition:number;margin:number}}>;
  }> };
  actionOpportunity?:ActionOpportunityPreview;
  currencyAftermath?:CurrencyAftermathPreview;
  ambassadorOffer?:AmbassadorOfferPreview;
  characterOpportunity?:{kind:"no-war-tension";sourceRef:string}|{kind:"agitator"|"recruit-discount"|"tension-protection";tensionProtection?:{conditional:true;conflictRefs:string[];before:CharacterOpportunityOutcome;after:CharacterOpportunityOutcome};sourceRef:string;before:PublicOpportunityPlan[];activation:CharacterOpportunityOutcome;recruits:Array<{cardRef:string;before:CharacterOpportunityOutcome[];after:CharacterOpportunityOutcome[]}>};
  economyProtection?:Array<{kind:"counterintelligence"|"construction";defenseReserveLost:boolean;sourceRef:string;sponsorRef?:string;rotationRefs:string[];targetRef?:string;influenceCost:number;recurring:boolean;power:ReplacementPlanPreview["power"];rating:Array<{seatId:string;before:number;after:number}>;conflicts:NonNullable<ChoiceOption["participationTactics"]>;threats:NonNullable<ChoiceOption["contextualControl"]>[number]["threats"];losses:NonNullable<ChoiceOption["contextualControl"]>[number]["losses"];recruits:Array<{card:PublicCard;beforeCost?:number;afterCost?:number;beforePrice?:number;afterPrice?:number;future:boolean}>;knowledge?:DeckKnowledge}>;
  handFiltering?:HandFilteringPreview[];
  coordinatedFire?:CoordinatedFirePlan[];
  assetOpportunity?:Array<{councilVotes?:CouncilVoteComparison[];kind:"war-footing"|"total-war"|"saboteurs";sourceRef:string;sponsorRef?:string;rotationRef?:string;targetRef?:string;influenceCost:number;recurring:boolean;power:ReplacementPlanPreview["power"];rating:Array<{seatId:string;before:number;after:number}>;before:PublicOpportunityPlan[];after:PublicOpportunityPlan[];impact?:{conflicts:NonNullable<ChoiceOption["participationTactics"]>;threats:NonNullable<ChoiceOption["contextualControl"]>[number]["threats"];losses:NonNullable<ChoiceOption["contextualControl"]>[number]["losses"]};recruits:Array<{cardRef:string;beforeCard?:PublicCard;afterCard?:PublicCard;beforeCost?:number;afterCost?:number}>}>;
  eventOpportunity?:EventOpportunityPreview;
  contextualControl?:Array<{kind:"pain"|"drakh-boost"|"drakh-exchange"|"gestalt"|"chaos"|"ready";incomePlans?:{before:PublicOpportunityPlan[];after:PublicOpportunityPlan[]};sourceRef:string;targetRef?:string;payerRef?:string;sponsorRef?:string;downRef?:string;upRef?:string;paymentIds?:string[];influenceCost:number;chaosCost:number;rotationRefs:string[];recurring:boolean;losses:Array<{ref:string;damage:number;neutralized:boolean;removed:boolean}>;outcome:Pick<ReplacementPlanPreview,"power"|"followups">;conflicts:NonNullable<ChoiceOption["participationTactics"]>;recruits:Array<{cardRef:string;beforeCost?:number;afterCost?:number}>;threats:Array<{attackerRef:string;targetRef:string;seatId:string;damageBefore:number;damageAfter:number;neutralizationBefore:boolean;neutralizationAfter:boolean}>}>;
  nextConflictPlan?:NextConflictPreview;
  damageAllocation?:{targetRef:string;seatId:string;amount:number;remaining:number;damage:number;threshold:number};
  fixedSupport?:Array<{sourceRef:string;choiceId:string;ability:AbilityName;amount:number;influenceCost:number;recurring:boolean;rotationRisk?:boolean;sponsorRef?:string;rotationRef?:string;conflictId?:string;beforeMargin?:number;afterMargin?:number;beneficiarySeats:string[]}>;
  abilityAftermath?:AbilityAftermathPreview;
  elderDevelopment?:ElderDevelopmentPreview[];
  aftermathDevelopment?:Array<{targetRef:string;recipientSeat:string;influenceCost:number;abilityChanges:Array<{ability:AbilityName;amount:number}>;promotionBefore?:number;promotionAfter?:number;promoted:boolean;outcome:ReplacementPlanPreview}>;
  participationTactics?:Array<{targetRef:string;conflictId:string;rotationRef?:string;influenceCost:number;beforeMargin:number;afterMargin:number;rotationConsequences?:{damage:number;neutralized:boolean;blocksVictory:boolean};capacities:Array<{seatId:string;supportBefore:number;supportAfter:number;opposeBefore:number;opposeAfter:number}>}>;
  eyeDevelopment?:Array<{hostRef:string;recipientSeat:string;sponsorRef?:string;rotationRef?:string;influenceCost:number;ratingGain:number;destinyGain:number;power:Array<{seatId:string;before:number;after:number}>}>;
  /** Bounded public recovery plan, reusing the native future event action quote. */
  eventRetrieval?:Array<{targetRef:string;influenceCost:number;availableInfluence:number;appliedInfluence:number;temporaryInfluence:number;heldAlternative:boolean;followup?:ChoiceOption}>;
  shadowStrike?:Array<{targetRef:string;influenceCost:number;neutralizedRefs:string[];outcome:NonNullable<NonNullable<ChoiceOption["replacement"]>["plans"]>[number];conflicts:Array<{conflictId:string;beforeMargin:number;afterMargin:number}>}>;
  sustainedSupport?:{sourceRef:string;targets:Array<{targetRef:string;ability:AbilityName;amount:number;atRisk:boolean;incomingPsiPenalty?:number;remainingCapacity?:number}>};
  supportAssets?:Array<{targetRef:string;influenceCost:number;sponsorRef?:string;rotationRef?:string;recurring:boolean;development:AbilityDevelopmentPreview}>;
  weaponSuppression?:Array<{conflictId:string;influenceCost:number;sponsorRef?:string;rotationRef?:string;beforeMargin:number;afterMargin:number;ownLoss:number;enemyLoss:number;ownDamageAvoided:number;enemyDamageAvoided:number;ownNeutralizationsAvoided:number;enemyNeutralizationsAvoided:number}>;
  retrievalChoices?:Array<{targetRef:string;definitionId:string;influenceCost:number;recruitCost?:number;requirementsMet:boolean;heldAlternative:boolean;abilities:Partial<Record<AbilityName,number>>}>;
  hateCrime?:HateCrimePreview[];
  aftermathResolution?:AftermathResolutionPreview;
  /** Native best currently legal participation strength; absent for concealed boards. */
  participationStrength?: number;
  /** Public, reversible numeric receipts only; no private cards or continuations. */
  reversalChoices?: Array<{ playId: string; influenceCost: number; fullyModeled: boolean;
    effects: Array<{ kind: "influence" | "power" | "damage" | "mark" | "elder"; seatId: string; amount: number; targetRef?: string; mark?: MarkName }> }>;
  markDevelopmentChoices?: Array<{ rotationRef?: string; targetRef: string; mark: MarkName; amount: number; influenceCost: number; factionTotal?: number }>;
  /** Public native quote; complex plans use bounded redacted simulations. */
  replacement?: { plans?:ReplacementPlanPreview[]; controllerSeat?:string; targetRef: string; incomingRef: string; influenceCost: number; fullyModeled: boolean; lostLeadership: number; lostCommitments: number; discountedDefinitionIds: string[] };
  /** Public resource cost only; never reveals whether a matching card remains in the deck. */
  markSearch?: { sourceRef: string; mark: MarkName; amount: number; factionTotal: number; holderRef?: string };
  /** Own existing Pawn permission for this offered target. */
  pawnTarget?: {alreadyPawn:boolean};
  leadershipSustain?: { sourceRef: string; fleets: Array<{ targetRef: string; atRiskWithoutLeadership: boolean; leadership: number }> };
  recoveryChoices?: RecoveryPreview[];
  development?: AbilityDevelopmentPreview;
  /** Native public deltas for supported faction-wide trades and caste auras. */
  boardDevelopment?: { readyDamage?:Array<{targetRef:string;amount:number}>; permanent: boolean; influenceCost: number; unrest: number; neutralizationRisk: number;
    abilityChanges: Array<{ targetRef: string; ability: AbilityName; amount: number }>;
    conflicts: Array<{ conflictId: string; beforeMargin: number; afterMargin: number; requiredMargin: number; bonusMargin?: number }> };
  developmentChoices?: AbilityDevelopmentPreview[];
  abilityPayment?: AbilityPaymentPreview;
  protectionChoices?: Array<{ hostRef: string; protectedRef: string; threats: number; hostCapacity: number; protectedCapacity: number; influenceCost: number; rotationRef?: string }>;
  extraFreeDraw?: { gain: number; deckCount: number };
  sponsorshipQuotes?: Array<{ sponsorRef: string; cost: number }>;
  influenceCost?: number;
  assistant?: {
    /** Chosen recipient: faction ambassador, or an eligible Non-Aligned Species Ambassador. */
    ambassadorRef: string;
    abilityBonuses: Partial<Record<AbilityName, number>>;
    discountedRecruitment: Array<{ cardRef: string; cost: number }>;
  };

  /** Public legal targets for simple character events; absent means no preview. */
  targetRefs?: string[];
  id: string;
  label: string;
  /** Public conflict this option applies to. Internal ids stay here, not in the label. */
  conflictId?: string;
}

/** Spatial guidance for the isolated visual table, without turn timing or payment. */
export interface CardPlacementPreview {
  targets: Array<{ id: string; kind: "card" | "area"; label: string; seat?: "player" | "opponent" }>;
  reason: string;
}

export interface VisualPlacementRequest {
  sourceId: string;
  cards: Array<{ id: string; definitionId: string; seat: "player" | "opponent"; zone: "hand" | "table"; ambassador?: boolean; attachedTo?: string }>;
}

export interface LegalDecisionDescription {
  handFilteringBottom?:{sourceRef:string;remaining:number;cards:FilteringCard[];protectedRefs:string[]};
  replacementFollowup?:ChoiceOption["replacement"];
  replacement?:ChoiceOption["replacement"];
  hateCrime?:HateCrimePreview[];
  aftermathResolution?:AftermathResolutionPreview;
  /** Chooser-only held aftermaths whose native requirements would be met by this public win. */
  aftermathSetup?: Array<{sourceRef:string;conflictId:string;requiredMargin:number;extraFreeDraw:number}>;

  /** Only identities already authorized by this chooser's completed inspection. */
  inspectedBottom?: { deckSeat: string; candidates: Array<{ optionId: string; definitionId: string }> };
  protectionChoices?: ChoiceOption["protectionChoices"];
  inspectionConflict?: {sourceRef: string; influenceCost: number};
  freeDrawCount?: { minimum: number; maximum: number };

  /** Only the chooser receives identities already offered by a private card search. No deck order. */
  cardSearch?: { destination?: "hand" | "play"; stage: "offer" | "select"; candidates: Array<{optionId:string; definitionId:string;
    /** Current sponsorship prerequisites, not an affordability or entry-method guarantee. */
    sponsorship?: { requirementsMet: boolean; marks?: { mark: MarkName; required: number; available: number } };
  }> };
  abilityPayment?: AbilityPaymentPreview;
  /** Own event being targeted or participant choosing an ability; only its chooser. */
  sourceRef?: string;
  /** Conflict whose side this decision is choosing, when the whole decision is about one conflict. */
  conflictId?: string;
  decisionId: string;
  kind: string;
  optional: boolean;
  prompt: string;
  min: number;
  max: number;
  options: ChoiceOption[];
  chooserSeat: string;
}

export interface ConflictBriefingParticipant {
  viewRef: string;
  name?: string;
  role: "support" | "oppose" | "attack" | "leader";
  sideSeat: string | null;
  /** Present only while the live strength estimate is public. */
  amount?: number;
  kind: "commitment" | "supplied" | "applied";
}

export interface ConflictBriefing {
  targetLabel?: string;
  /** Omitted once the conflict is no longer being fought. `concealed` withholds every number. */
  standing?: { concealed: true } | {
    concealed: false;
    support?: number;
    opposition?: number;
    sides?: Record<string, number>;
    requiredMargin?: number;
  };
  participants: ConflictBriefingParticipant[];
}

/**
 * How normal damage, severe damage and neutralization change the abilities a player can use.
 * `current` is authoritative. `beforeDamage` is the value before normal-damage subtraction.
 * Severe damage is reported separately: it does not lower abilities.
 */
export interface AbilityDamageLine {
  ability: AbilityName;
  beforeDamage: number;
  current: number;
}

export type DamageReadoutKind = "ordinary" | "ignored" | "neutralized" | "severe" | "altered";

export interface DamageReadout {
  kind: DamageReadoutKind;
  normalDamage: number;
  severeDamage: number;
  neutralized: boolean;
  abilities: AbilityDamageLine[];
}

export interface PublicCard {
  /** Effective public traits, including normalized roles and current suppression. */
  effectiveTraits?: string[];
  /** Publicly chosen protection link; hidden or departed target identities stay concealed. */
  protection?:{targetRef?:string;targetLabel:string;targetPresent:boolean};
  /** Authorized, currently possessed acquired bold text; raw catalog text remains unchanged. */
  acquiredTraits?: string[];
  /** Current racial loyalty, independently of the catalog printing. */
  race?: string | null;
  viewRef: string;
  definitionId?: string;
  name?: string;
  primaryType?: CardType;
  ownerSeat: string;
  controllerSeat: string;
  uncontrolledGlobal?: boolean;
  zone: ZoneName;
  rotated: boolean;
  neutralized: boolean;
  effectCounters?:Record<string,number>;
  constructionTokens?: number;
  chosenEffectRace?: string;
  chosenAttackTargetLabel?: string;
  chaos?: number;
  normalDamage: number;
  severeDamage: number;
  marks: Partial<Record<MarkName, number>>;
  hidden: boolean;
  enhancedFactionSeat?: string;
  attachedTo?: string;
  leaderOf?: string;
  leadingFleetIds?: string[];
  abilities?: Partial<Record<AbilityName, number>>;
  /** Present when this revealed card is damaged or neutralized. Hidden cards omit it. */
  damageReadout?: DamageReadout;
  printedCost?: number | null;
  text?: string;
  errata?: boolean;
}

export interface SeatObservation {
  recipient: string;
  /** Owner's submitted composition only; never current deck order or other seats' lists. */
  ownDeckList?: DeckList;
  deckKnowledge?: DeckKnowledge[];
  manifest: ResolvedRules;
  version: number;
  turn: number;
  phase: PhaseName;
  substep: string;
  initiative: readonly string[];
  activeSeat: string | null;
  factions: Array<{
    seatId: string;
    displayName: string;
    race: string;
    factionId: string;
    influenceRating: number;
    appliedInfluence: number;
    temporaryInfluence: number;
    bankedSponsorshipDiscount?: number;
    scheduledInfluence?: Array<{turn: number; amount: number;purpose?:"character-sponsor";remaining?:number;markAtActivation?:MarkName}>;
    readyPayments?: Array<{turn:number;timing:"ready"|"endReady";amount:number;perFreeTrade?:boolean;perMark?:MarkName}>;
    availableInfluence: number;
    /** Restored influence usable only for character promotion and fleet repair. */
    developmentInfluence?:number;
    power: number;
    /** Authoritative, public contributions; amounts sum to power. */
    powerBreakdown?: Array<{ label: string; amount: number }>;
    unrest: number;
    /** Face-down Crusade pile size. Identities and order stay hidden. */
    crusadePile?: number;
    ambassadorViewRef: string | null;
    innerCircle: number;
    eliminated: boolean;
    forfeitCause: string | null;
    designations: readonly string[];
  }>;
  cards: PublicCard[];
  hand: PublicCard[];
  opponentHandCounts: Record<string, number>;
  deckCounts: Record<string, number>;
  discardCounts: Record<string, number>;
  /** Public order. An incomplete ledger alone does not establish a top or bottom. */
  discardPiles?: Record<string, {
    topToBottom: string[];
    complete: boolean;
    /** Confirmed top prefix above an unordered legacy tail; empty while discards are unsettled. */
    knownTopToBottom?: string[];
  }>;
  politicalEffects?:Array<{id:string;kind:"armistice"|"skip-ready"|"council-vote";actorSeat:string;targetSeat?:string;turn?:number;voteId?:string}>;
  diplomaticRules?:Array<{id:string;kind:"cease-fire"|"war-cost";warOnly?:boolean;pair:[string,string];startsOnTurn:number;untilTurn?:number;warIds?:string[]}>;
  conflicts: Array<{
    hateCrime?:HateCrimePreview;
    deckInspectionReward?: { deckSeat: string; amount: number };
    participationAbilities?:AbilityName[];
    oppositionAbilities?:AbilityName[];
    targetConflictId?:string;
    targetCharacterRef?:string;
    /** Committed strength now; excludes future decisions and resolution-only modifiers.
     * Absent for concealed sources, hidden/multiside or non-initiated conflicts.
     * Stored support/opposition below remain resolved totals.
     * Multi-side totals and participant roles live on `briefing`. */
    currentStrength?: { basis: "current-phase"; support: number; opposition: number; oppositionBySeat?: Record<string, number>; oppositionPowerSeats?: string[]; requiredMargin: number; bonusMargin?: number };
    /** Public target, live sides, and visible participants. Numbers follow the same concealment gate as current strength. */
    briefing?: ConflictBriefing;
    /** Conflict card, when this seat may see it. Wars and other cardless conflicts omit it. */
    cardViewRef?: string;
    pairTargets?:[string,string];
    elderTarget?: "shadow"|"vorlon";
    appliedStrength?: Array<{ role: "support" | "oppose"; amount: number; sideSeat: string | null; sourceViewRef: string }>;
    id: string;
    initiatorSeat: string;
    type: string;
    faceDown: boolean;
    name?: string;
    status: string;
    resolveFirst: boolean;
    support: number;
    opposition: number;
    sides: Record<string, number>;
    won: boolean | null;
    rewardThresholdMet: boolean | null;
    contested: boolean | null;
  }>;
  tensions: Array<{ from: string; to: string; value: number }>;
  states: Array<{ id: string; kind: string; parties: string[]; active?:boolean }>;
  globals: {
    babylon5Influence: number;
    shadowInfluence: number;
    vorlonInfluence: number;
    shadowWar: boolean;
    isaExists: boolean;
    isaFounder: string | null;
    isaMembers: readonly string[];
  };
  pending: {
    decisionId: string;
    chooserSeat: string;
    youAreChooser: boolean;
    publicPrompt: string;
    decision: LegalDecisionDescription | null;
  } | null;
  legalActions: Array<{ id: string; label: string; explanation: string }>;
  log: PublicEvent[];
  winners: Array<{ seatId: string; method: string }>;
  status: string;
}

export interface AgentDecision {
  command: MatchCommand;
}

export interface DecisionBudget {
  maxSteps: number;
  deadlineMs: number;
}

export interface DecisionAgent {
  agentType: string;
  agentVersion: string;
  decide(input: {
    observation: SeatObservation;
    decision: LegalDecisionDescription | null;
    simulation?: PublicHealingExport;
    /** Seat-authorized public world for bounded turn planning; never an authority snapshot. */
    planningState?: PublicStateReconstruction;
    rememberedEvents: readonly PublicEvent[];
    budget: DecisionBudget;
  }): Promise<AgentDecision>;
}

export function canonicalString(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalString(item)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalString(obj[key])}`)
    .join(",")}}`;
}

export function contentHash(value: unknown): string {
  const input = canonicalString(value);
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export interface ReplayExport {
  audience: "public" | "seat" | "audit";
  manifestHash: string;
  schemaVersion: number;
  events: PublicEvent[];
  finalVersion: number;
  winners: Array<{ seatId: string; method: string }>;
}

export interface PublicSustainedBoost {
  id:string;generation:number;targets:Array<{id:string;generation:number}>;
  spec:{kind:"nonzero"|"sourceMilitary"|"sourcePsi"|"intrigue"|"ability"|"all"|"suppressStrife"|"readyLock";
    readyLock?:boolean;
    existingAbilitiesOnly?:boolean;
    damageResist?:number;assistant?:boolean;assistantPrintedBonus?:boolean;assistantPrintedExtra?:number;abilityAmounts?:Partial<Record<AbilityName,number>>;
    actorAmbassador?:boolean;ability?:AbilityName;targetHalfPsi?:boolean;targetMarkAmount?:MarkName;sourceFactionMarkAmount?:MarkName;
    exclusiveTargetKey?:string;amount?:number;targetTrait?:string;requireIntrigueTarget?:boolean;allNamed?:string;whileRotated?:boolean;neutralizeSourceWithTarget?:boolean};
}

export interface PublicHealingExport {
  schema: "b5.public-actions.v6";
  binding: { recipient: string; version: number; decisionId: string; manifestHash: string };
  manifest: SeatObservation["manifest"];
  turn: number;
  factions: Array<{ seatId: string; factionId: string; race: string; displayName: string; designations:string[]; influenceRating: number; appliedInfluence: number; ambassadorInstanceId: string | null; temporaryInfluence: number }>;
  world: {
    scalars: Record<string, number | string | boolean | null>;
    usedRecruitIdentities: string[];
    sponsoredCardHistory:Array<{definitionId:string;playerSeat:string;turn:number}>;
    tensions: Record<string,number>; civilWarRaces:string[]; initiative:string[]; passMarks:string[];
    isa:{exists:boolean;founderSeat:string|null;members:string[]};
    relations:Array<{id:string;kind:string;parties:string[];duringCivilWar?:boolean;civilWarRacesAtCreation?:string[];ratingBonus?:number;treaty?:{id:string;races:string[];partners:string[];sourceId:string}}>;
    factions:Array<{seatId:string;values:Record<string,number|string|boolean|null>;healRotations:string[];assistantDiscounts:Array<{anySponsor?:boolean;printedExtra?:number;ambassadorId:string;generation:number;turn:number;amount:number;actionId:string}>}>;
    actionGrants:Array<{actionId:string;targetId:string;generation:number;turn:number;kind:string;sustainActionId?:string;amount?:number;ability?:AbilityName;seatId?:string}>;
    actionControls:Array<{actionId:string;targetId:string;generation:number;turn:number;priorSeat:string;seat:string;appliedSeat:string}>;
    participationEffects:Array<{id:string;kind:string;turn:number;sourceSeat:string;triggerActionId?:string;consumed?:boolean;targetId?:string;generation?:number;conflictId?:string;ability?:AbilityName;actionId?:string;active?:boolean}>;
    turnRules:Array<{id:string;kind:string;sourceId:string;startTurn:number;endTurn:number;race?:string;passedSeats:string[];observedPlays?:number;targetId?:string;targetGeneration?:number;actorSeat?:string;targetSeat?:string;cardActionId?:string;fromRace?:string;sponsoredAbilityReductions?:Array<{id:string;generation:number;amounts:Partial<Record<AbilityName,number>>}>}>;
    participationHistory:Array<{sourceId:string;generation:number;turn:number;conflictId:string}>;
    actionBans:Array<{id:string;sourceId:string;generation:number;turn:number;key:string}>;
    conflictVictories:Array<{conflictId:string;seatId:string;turn:number}>;
    lastChanceSequence:Record<string,number>; actionOrdinal:Record<string,number>;actionChances:Record<string,{turn:number;count:number}>;
  };
  actions: Array<{id:string;sourceId:string;generation:number;turn:number;rotationSequence?:number;key:string;canceled:boolean;preserved:boolean;stopped?:boolean;dispositionRevision?:number;leadingFleetId?:string;leadingFleetGeneration?:number;assistance?:{ambassadorId:string;generation:number;seatId:string;mode:"abilities"|"discount"};boost?:PublicSustainedBoost}>;
  cards: Array<{ ref: string; definitionId: string; owner: string; controller: string; zone: "support" | "innerCircle" | "hand" | "agenda"; rotated: boolean; lastEntryMethod?: "sponsor" | "promote" | "replace" | "returnToPlay" | "putIntoPlay" | "consultants" | null; sponsoredAtTurn?:number; sponsoredBySeat?:string; rotationPurpose?:{turn:number;action:"sponsor"|"promote"}; normalDamage: number; generation: number; severeDamage: number;
    marks: Partial<Record<MarkName,number>>; neutralized:boolean; neutralizedAtTurn:number|null; neutralizedAtGeneration?:number|null;
    status:{suppressed:boolean;zeroed:boolean;suppressedUntilTurn:number|null;suppressionClearedUntilEot:boolean;cannotHealUntilTurn?:number|null;normalDamageRemovedThisTurn?:number;suppressedBoldTraits:string[]};
    sustainedAbility?:PublicSustainedBoost;
    rotationSequence?: number; leaderOf: string | null; additionalLeaderOf?: string[]; sustainLeadership: boolean;
    attachment?: { hostRef: string; hostGeneration: number };
    printedDelta: Partial<Record<AbilityName, number>>;
    modifiers: Array<{ sourceRef: string; sourceGeneration?: number; cardActionId?: string; sustainActionId?: string; perMark?:MarkName;perMarkAmount?:number;family?:string;assistantPrintedExtra?:number; ability: AbilityName; amount: number;
      until: "endOfTurn" | "permanent" | "whileSourceInPlay" | "whileSourceRotated";
      createsPsi: boolean; afterModifiers?: boolean; requiresExistingPsi?: boolean }> }>;
  conflicts?: Array<{ id: string; type: AbilityName; initiator: string; behaviorId: string; requiredMargin: number | null; source?: { ref: string; generation: number }; declaredTurn?: number; initiatedTurn?: number; initiatedType?: string; isaDeclarationChecked?: boolean; warDefenderSeat?: string; targetFactionSeat: string | null; initiatingCardTraits?: string[];
    commitments: Array<{ ref: string; seat: string; role: "support" | "oppose" | "leader"; ability: AbilityName; sourceAbility:AbilityName; sideSeat:string; halfContribution?:boolean; cardActionId?: string; leadingFleetId?: string }> }>;
  options: string[];
  unknown: { hands: Record<string, number>; decks: Record<string, number> };
}

export type PublicRuleValue = null | boolean | number | string | PublicRuleValue[] | { [key:string]:PublicRuleValue };
/** Seat-authorized rule data, not a MatchState snapshot or a command checkpoint. */
export interface PublicStateReconstruction {
  schema:"b5.public-state.v1";
  binding:{recipient:string;version:number;manifestHash:string;decisionId:string|null};
  manifest:SeatObservation["manifest"];
  world:Record<string,PublicRuleValue>;
  factions:Record<string,PublicRuleValue>[];
  cards:Record<string,PublicRuleValue>[];
  conflicts:Record<string,PublicRuleValue>[];
  history:{usedUnique:string[];everEnteredNames:string[]};
  aftermathEffects:Record<string,PublicRuleValue[]>;
  decision:SeatObservation["pending"];
  continuation:"ordinary-action"|"boundary"|"none";
  unknown:{hands:Record<string,number>;decks:Record<string,number>;stored:Record<string,number>;concealedCards:number;references:boolean};
}
