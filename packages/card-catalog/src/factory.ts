import type { AbilityName, CardDefinition, CardType, CoverageState, IdentityClass, MarkName } from "@b5/rules-api";

const RULESET = "published-original-v1";

export function defineCard(input: {
  id: string;
  name: string;
  primaryType: CardType;
  race?: string | null;
  species?: readonly string[];
  personalityKey?: string | null;
  identityKey?: string;
  printedCost?: number | null;
  abilities?: Partial<Record<AbilityName, number>>;
  printedMarks?: Partial<Record<MarkName, number>>;
  boldTraits?: readonly string[];
  identityClass?: IdentityClass;
  irrevocable?: boolean;
  text: string;
  behaviorId?: string;
  coverage: CoverageState;
  note: string;
  startingAmbassador?: boolean;
  raceRestricted?: boolean;
  damageResistance?: boolean;
  marksGranted?: Partial<Record<MarkName, number>>;
  grantOngoing?: boolean;
  picturedMarksOnly?: boolean;
  subtypes?: readonly string[];
  clarificationIds?: readonly string[];
}): CardDefinition {
  const behaviorId = input.behaviorId;
  return {
    id: input.id,
    printingIds: [`${input.id}#synthetic-1`],
    name: input.name,
    primaryType: input.primaryType,
    subtypes: input.subtypes ?? [],
    printedRace: input.race === undefined ? null : input.race,
    species: input.species ?? [],
    personalityKey: input.personalityKey ?? null,
    identityKey: input.identityKey ?? input.id,
    printedCost: input.printedCost === undefined ? null : input.printedCost,
    printedAbilities: input.abilities ?? {},
    printedMarks: input.printedMarks ?? {},
    boldTraits: input.boldTraits ?? [],
    identityClass: input.identityClass ?? (input.primaryType === "character" || input.primaryType === "fleet" || input.primaryType === "location" || input.primaryType === "group" ? "limited" : "multiple"),
    ...(input.irrevocable ? { irrevocable: true } : {}),
    printedText: input.text,
    effectiveTextByRuleset: { [RULESET]: input.text },
    behaviorRefsByRuleset: behaviorId ? { [RULESET]: behaviorId } : {},
    clarificationIds: input.clarificationIds ?? [],
    imageRefs: [],
    provenance: [],
    coverageByRuleset: { [RULESET]: input.coverage },
    coverageNote: input.note,
    startingAmbassador: input.startingAmbassador ?? false,
    raceRestricted: input.raceRestricted ?? false,
    damageResistance: input.damageResistance ?? false,
    marksGranted: input.marksGranted ?? {},
    grantOngoing: input.grantOngoing ?? false,
    picturedMarksOnly: input.picturedMarksOnly ?? false,
  };
}
