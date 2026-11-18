import type { CardDefinition, CoverageState } from "@b5/rules-api";
import { ERRATA_OVERLAYS } from "./errata-overlays";
import {printingCopyright} from "./printing-copyright";
import { defineCard } from "./factory";

const RULESET = "published-original-v1";

/**
 * Phase-4 reviewed published seed. Linked to owner printing ids via errata overlays.
 * Only cards with enableWhenReady + passing fixtures are `enabled`; others stay blocked.
 */

function published(input: {
  overlayId: string;
  primaryType: CardDefinition["primaryType"];
  race?: string | null;
  species?: readonly string[];
  personalityKey?: string;
  identityKey?: string;
  printedCost?: number | null;
  abilities?: CardDefinition["printedAbilities"];
  boldTraits?: readonly string[];
  identityClass?: CardDefinition["identityClass"];
  behaviorId?: string;
  coverage: CoverageState;
  subtypes?: readonly string[];
  raceRestricted?: boolean;
}): CardDefinition {
  const overlay = ERRATA_OVERLAYS.find((entry) => entry.cardId === input.overlayId);
  if (!overlay) throw new Error(`Missing overlay ${input.overlayId}`);
  const note =
    input.coverage === "enabled"
      ? `Owner printing ${overlay.printingId} with reviewed errata overlay; behavior ${input.behaviorId ?? "n/a"}; fixtures pass.`
      : overlay.blockedReason ?? "Imported/normalized with errata overlay; not enabled for enforced matches.";
  const card = defineCard({
    id: overlay.cardId,
    name: overlay.expectedName.replace(/\.\.\.$/, ""),
    primaryType: input.primaryType,
    race: input.race,
    species: input.species,
    personalityKey: input.personalityKey ?? null,
    identityKey: input.identityKey ?? overlay.cardId,
    printedCost: input.printedCost,
    abilities: input.abilities,
    boldTraits: input.boldTraits,
    identityClass: input.identityClass,
    text: overlay.effectiveText,
    behaviorId: input.behaviorId,
    coverage: input.coverage,
    note,
    subtypes: input.subtypes,
    raceRestricted: input.raceRestricted,
    clarificationIds: overlay.clarificationIds,
  });
  return {
    ...card,
    printingIds: [`owner:${overlay.printingId}`],
    ...printingCopyright(overlay.printingId),
    provenance: overlay.sourceIds.map((id) => ({
      id,
      title: id,
      publicationDate: null,
      locator: overlay.cardId,
      url: null,
      category: "errata" as const,
      use: "Phase-4 errata overlay",
    })),
    coverageByRuleset: { [RULESET]: input.coverage },
  };
}

/** Enabled Phase-4 seed (behavior + fixtures). */
export const PUBLISHED_ENABLED: readonly CardDefinition[] = [
  published({
    overlayId: "published.day-of-the-dead",
    primaryType: "event",
    race: null,
    printedCost: 7,
    identityClass: "unique",
    behaviorId: "event.day-of-the-dead",
    coverage: "enabled",
  }),
  published({
    overlayId: "published.dust",
    primaryType: "event",
    race: null,
    printedCost: 10,
    identityClass: "multiple",
    behaviorId: "event.dust",
    coverage: "enabled",
  }),
  published({
    overlayId: "published.non-aligned-agent",
    primaryType: "character",
    race: "Non-Aligned",
    species: ["Hyach"],
    personalityKey: "published-non-aligned-agent",
    printedCost: 4,
    abilities: { intrigue: 2, diplomacy: 1 },
    boldTraits: ["Hyach"],
    identityClass: "multiple",
    behaviorId: "character.non-aligned-agent",
    coverage: "enabled",
  }),
  published({
    overlayId: "published.non-aligned-aide",
    primaryType: "character",
    race: "Non-Aligned",
    species: ["Gaim"],
    personalityKey: "published-non-aligned-aide",
    printedCost: 6,
    abilities: { diplomacy: 3, intrigue: 1 },
    boldTraits: ["Gaim"],
    identityClass: "multiple",
    behaviorId: "character.non-aligned-aide",
    coverage: "enabled",
  }),
  published({
    overlayId: "published.non-aligned-captain",
    primaryType: "character",
    race: "Non-Aligned",
    species: ["Brakiri"],
    personalityKey: "published-non-aligned-captain",
    printedCost: 4,
    abilities: { leadership: 2, diplomacy: 1 },
    boldTraits: ["Brakiri"],
    identityClass: "multiple",
    behaviorId: "character.non-aligned-captain",
    coverage: "enabled",
  }),
  published({
    overlayId: "published.destined-to-be",
    primaryType: "event",
    race: null,
    printedCost: 1,
    identityClass: "multiple",
    behaviorId: "event.destined-to-be",
    coverage: "enabled",
  }),
  published({
    overlayId: "published.consultants",
    primaryType: "group",
    race: "Non-Aligned",
    printedCost: 6,
    identityClass: "limited",
    behaviorId: "group.consultants",
    coverage: "enabled",
  }),
  published({
    overlayId: "published.tualakh-vitlokh",
    primaryType: "character",
    race: "Non-Aligned",
    species: ["Llort"],
    personalityKey: "published-tualakh-vitlokh",
    printedCost: 6,
    abilities: { diplomacy: 2, intrigue: 2, leadership: 2 },
    boldTraits: ["Llort"],
    identityClass: "limited",
    behaviorId: "character.tualakh-vitlokh",
    coverage: "enabled",
  }),
  published({
    overlayId: "published.a-crusade",
    primaryType: "enhancement",
    race: null,
    printedCost: null,
    identityClass: "unique",
    behaviorId: "enhancement.a-crusade",
    coverage: "enabled",
  }),
  published({
    overlayId: "published.carrier-group",
    primaryType: "fleet",
    race: "Human",
    printedCost: 6,
    abilities: { military: 3 },
    identityClass: "limited",
    behaviorId: "fleet.carrier-group",
    coverage: "enabled",
    raceRestricted: true,
  }),
  published({
    overlayId: "published.wastelands",
    primaryType: "enhancement",
    race: null,
    printedCost: 4,
    identityClass: "limited",
    behaviorId: "enhancement.wastelands",
    coverage: "enabled",
  }),
  published({
    overlayId: "published.sheridan-reborn",
    primaryType: "character",
    race: "Human",
    species: ["Human"],
    personalityKey: "john-sheridan",
    printedCost: 0,
    abilities: { diplomacy: 5, intrigue: 2, leadership: 4 },
    identityClass: "unique",
    behaviorId: "character.sheridan-reborn",
    coverage: "enabled",
  }),
  published({
    overlayId: "published.not-meant-to-be",
    primaryType: "event",
    race: null,
    printedCost: null,
    identityClass: "multiple",
    behaviorId: "event.not-meant-to-be",
    coverage: "enabled",
  }),
];

/** Blocked seed — imported with overlays; not enforceable. Empty after Phase-4 seed enablement. */
export const PUBLISHED_BLOCKED: readonly CardDefinition[] = [];

export const PUBLISHED_SEED: readonly CardDefinition[] = [...PUBLISHED_ENABLED, ...PUBLISHED_BLOCKED];
