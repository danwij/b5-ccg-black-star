import { getBehavior, type Behavior } from "@b5/card-behaviors";
import type { CardDefinition, CardType, CoverageState } from "@b5/rules-api";
import { CATALOG, coverageOf, getCard } from "./cards";

const RULESET = "published-original-v1";

const ENTER_PLAY_TYPES = new Set<CardType>(["character", "fleet", "group", "location", "enhancement", "agenda"]);

export interface MechanicField {
  label: string;
  value: string;
}

/** Read-only projection of a catalog card's compiled mechanic. */
export interface MechanicSummary {
  requestedId: string;
  found: boolean;
  /** Enforced definition used for play. Overlay-linked owner rows resolve to published.*. */
  playableDefinitionId: string | null;
  name: string;
  primaryType: string;
  printedText: string;
  effectiveText: string;
  coverage: CoverageState | "missing";
  coverageNote: string;
  behaviorId: string | null;
  /**
   * Enabled, and when a behavior id is present that behavior resolves.
   * Enabled vanilla bodies have no behavior id and remain placeable.
   */
  placeable: boolean;
  placeableReason: string;
  /** Permanent types can be put into play. Events and conflicts cannot. */
  canEnterPlay: boolean;
  fields: MechanicField[];
}

export function resolveLabCard(id: string): { requested: CardDefinition | null; playable: CardDefinition | null } {
  const requested = getCard(id) ?? null;
  if (!requested) return { requested: null, playable: null };
  if (coverageOf(requested) !== "normalized") return { requested, playable: requested };
  const printing = requested.printingIds.find((entry) => entry.startsWith("owner:"));
  if (!printing) return { requested, playable: null };
  const published = CATALOG.find((card) => card.id.startsWith("published.") && card.printingIds.includes(printing));
  return { requested, playable: published ?? null };
}

export function placeableReason(card: CardDefinition | null): { placeable: boolean; reason: string } {
  if (!card) return { placeable: false, reason: "That card is not in the catalog." };
  const coverage = coverageOf(card);
  if (coverage !== "enabled") {
    return { placeable: false, reason: card.coverageNote || `Coverage is ${coverage}.` };
  }
  const behaviorId = card.behaviorRefsByRuleset[RULESET];
  if (behaviorId && !getBehavior(behaviorId)) {
    return { placeable: false, reason: `Behavior ${behaviorId} does not resolve.` };
  }
  return { placeable: true, reason: behaviorId ? `Behavior ${behaviorId}.` : "Enabled vanilla body." };
}

function fieldsFromRecord(record: Record<string, unknown>, prefix: string): MechanicField[] {
  const fields: MechanicField[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (value == null || value === false || value === "") continue;
    if (key === "ops" && Array.isArray(value)) {
      const names = value
        .map((op) => (op && typeof op === "object" && "op" in op ? String((op as { op: unknown }).op) : ""))
        .filter(Boolean);
      fields.push({ label: `${prefix} ops`, value: names.join(", ") || "(none)" });
      continue;
    }
    if (Array.isArray(value)) {
      if (value.length === 0) continue;
      fields.push({
        label: `${prefix} ${key}`,
        value: value.map((entry) => (typeof entry === "object" ? JSON.stringify(entry) : String(entry))).join(", "),
      });
      continue;
    }
    if (typeof value === "object") {
      fields.push({ label: `${prefix} ${key}`, value: JSON.stringify(value) });
      continue;
    }
    fields.push({ label: `${prefix} ${key}`, value: String(value) });
  }
  return fields;
}

function summarizeBehavior(behavior: Behavior): MechanicField[] {
  const fields: MechanicField[] = [];
  for (const [section, value] of Object.entries(behavior)) {
    if (section === "id" || value == null || value === false) continue;
    if (typeof value !== "object") {
      fields.push({ label: section, value: String(value) });
      continue;
    }
    fields.push(...fieldsFromRecord(value as Record<string, unknown>, prefixFrom(section)));
  }
  return fields;
}

function prefixFrom(section: string): string {
  return section;
}

function emptySummary(id: string, note: string): MechanicSummary {
  return {
    requestedId: id,
    found: false,
    playableDefinitionId: null,
    name: "",
    primaryType: "",
    printedText: "",
    effectiveText: "",
    coverage: "missing",
    coverageNote: note,
    behaviorId: null,
    placeable: false,
    placeableReason: note,
    canEnterPlay: false,
    fields: [],
  };
}

/** Describe the compiled mechanic for a catalog id. Does not evaluate rules text. */
export function summarizeMechanic(id: string): MechanicSummary {
  const { requested, playable } = resolveLabCard(id);
  if (!requested) return emptySummary(id, "No catalog card matches that id.");
  const card = playable ?? requested;
  const coverage = coverageOf(card);
  const behaviorId = card.behaviorRefsByRuleset[RULESET] ?? null;
  const behavior = behaviorId ? getBehavior(behaviorId) : undefined;
  const place = playable ? placeableReason(playable) : { placeable: false, reason: requested.coverageNote || "No published definition is linked." };
  const fields = behavior ? summarizeBehavior(behavior) : [];
  if (!behaviorId && place.placeable) {
    fields.push({ label: "body", value: "Enabled vanilla body. No compiled effect." });
  }
  return {
    requestedId: id,
    found: true,
    playableDefinitionId: playable?.id ?? null,
    name: card.name,
    primaryType: card.primaryType,
    printedText: requested.printedText,
    effectiveText: card.effectiveTextByRuleset[RULESET] ?? card.printedText,
    coverage,
    coverageNote: card.coverageNote,
    behaviorId,
    placeable: place.placeable,
    placeableReason: place.reason,
    canEnterPlay: ENTER_PLAY_TYPES.has(card.primaryType),
    fields,
  };
}
