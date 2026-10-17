import type { AbilityKind, OwnerCardFace } from "@b5/card-catalog/face";

export type FilterPanelId =
  | "types"
  | "subtypes"
  | "marks"
  | "races"
  | "diplomacy"
  | "intrigue"
  | "psi"
  | "leadership"
  | "military"
  | "editions"
  | "rarity"
  | "cost"
  | "owned"
  | "wishlisted";

export type TriFilter = "all" | "yes" | "no";

export interface CatalogFilterState {
  openPanels: Set<FilterPanelId>;
  types: Set<string>;
  subtypes: Set<string>;
  marks: Set<string>;
  races: Set<string>;
  editions: Set<string>;
  rarity: Set<string>;
  costMin: string;
  costMax: string;
  diplomacyMin: string;
  diplomacyMax: string;
  intrigueMin: string;
  intrigueMax: string;
  psiMin: string;
  psiMax: string;
  leadershipMin: string;
  leadershipMax: string;
  militaryMin: string;
  militaryMax: string;
  owned: TriFilter;
  wishlisted: TriFilter;
  query: string;
}

export const FILTER_PANEL_LABELS: Record<FilterPanelId, string> = {
  types: "Type",
  subtypes: "SubTypes",
  marks: "Mark",
  races: "Race",
  diplomacy: "Diplomacy",
  intrigue: "Intrigue",
  psi: "Psi",
  leadership: "Leadership",
  military: "Military",
  editions: "Edition",
  rarity: "Rarity",
  cost: "Cost",
  owned: "Owned",
  wishlisted: "Wishlisted",
};

export const FILTER_PANEL_ORDER: readonly FilterPanelId[] = [
  "types",
  "subtypes",
  "marks",
  "races",
  "diplomacy",
  "intrigue",
  "psi",
  "leadership",
  "military",
  "editions",
  "rarity",
  "cost",
  "owned",
  "wishlisted",
];

const ABILITY_RANGE: Record<AbilityKind, { min: keyof CatalogFilterState; max: keyof CatalogFilterState }> = {
  diplomacy: { min: "diplomacyMin", max: "diplomacyMax" },
  intrigue: { min: "intrigueMin", max: "intrigueMax" },
  psi: { min: "psiMin", max: "psiMax" },
  leadership: { min: "leadershipMin", max: "leadershipMax" },
  military: { min: "militaryMin", max: "militaryMax" },
};

export function emptyFilterState(): CatalogFilterState {
  return {
    openPanels: new Set(),
    types: new Set(),
    subtypes: new Set(),
    marks: new Set(),
    races: new Set(),
    editions: new Set(),
    rarity: new Set(),
    costMin: "",
    costMax: "",
    diplomacyMin: "",
    diplomacyMax: "",
    intrigueMin: "",
    intrigueMax: "",
    psiMin: "",
    psiMax: "",
    leadershipMin: "",
    leadershipMax: "",
    militaryMin: "",
    militaryMax: "",
    owned: "all",
    wishlisted: "all",
    query: "",
  };
}

export interface ValueRange {
  min: number;
  max: number;
}

export type RangeKey = "cost" | "diplomacy" | "intrigue" | "psi" | "leadership" | "military";

export interface CatalogFilterOptions {
  types: string[];
  subtypes: string[];
  marks: string[];
  races: string[];
  editions: string[];
  rarity: string[];
  /** Min/max from CardInformation in data.sqlite. */
  abilityRanges: Record<RangeKey, ValueRange>;
}

const MARK_KEYS = ["conspiracy", "destiny", "doom", "strife", "shadow", "vorlon"] as const;

const DEFAULT_RANGES: Record<RangeKey, ValueRange> = {
  cost: { min: 0, max: 0 },
  diplomacy: { min: 0, max: 0 },
  intrigue: { min: 0, max: 0 },
  psi: { min: 0, max: 0 },
  leadership: { min: 0, max: 0 },
  military: { min: 0, max: 0 },
};

export function collectFilterOptions(
  catalog: readonly OwnerCardFace[],
  abilityRanges: Record<RangeKey, ValueRange> = DEFAULT_RANGES,
): CatalogFilterOptions {
  const types = new Set<string>();
  const subtypes = new Set<string>();
  const races = new Set<string>();
  const editions = new Set<string>();
  const rarity = new Set<string>();
  for (const card of catalog) {
    if (card.primaryType) types.add(card.primaryType);
    subtypes.add(card.subtype || "(None)");
    races.add(card.race ?? "(None)");
    if (card.edition) editions.add(card.edition);
    if (card.rarity) rarity.add(card.rarity);
  }
  return {
    types: [...types].sort(),
    subtypes: [...subtypes].sort((a, b) => (a === "(None)" ? -1 : b === "(None)" ? 1 : a.localeCompare(b))),
    marks: MARK_KEYS.map((key) => key[0].toUpperCase() + key.slice(1)),
    races: [...races].sort((a, b) => (a === "(None)" ? -1 : b === "(None)" ? 1 : a.localeCompare(b))),
    editions: [...editions].sort(),
    rarity: [...rarity].sort(),
    abilityRanges,
  };
}

export function selectedRange(state: CatalogFilterState, key: RangeKey, bounds: ValueRange): [number, number] {
  const minKey = `${key}Min` as keyof CatalogFilterState;
  const maxKey = `${key}Max` as keyof CatalogFilterState;
  const min = parseBound(String(state[minKey] ?? "")) ?? bounds.min;
  const max = parseBound(String(state[maxKey] ?? "")) ?? bounds.max;
  return [Math.min(min, max), Math.max(min, max)];
}

export function rangeIsNarrowed(state: CatalogFilterState, key: RangeKey, bounds: ValueRange): boolean {
  const [min, max] = selectedRange(state, key, bounds);
  return min > bounds.min || max < bounds.max;
}

function parseBound(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function inSetOrEmpty(selected: Set<string>, value: string): boolean {
  return selected.size === 0 || selected.has(value);
}

function abilityInRange(value: number, minRaw: string, maxRaw: string): boolean {
  const min = parseBound(minRaw);
  const max = parseBound(maxRaw);
  if (min === null && max === null) return true;
  if (min !== null && value < min) return false;
  if (max !== null && value > max) return false;
  return true;
}

export function panelIsActive(
  state: CatalogFilterState,
  panel: FilterPanelId,
  ranges: Record<RangeKey, ValueRange> = DEFAULT_RANGES,
): boolean {
  switch (panel) {
    case "types":
      return state.types.size > 0;
    case "subtypes":
      return state.subtypes.size > 0;
    case "marks":
      return state.marks.size > 0;
    case "races":
      return state.races.size > 0;
    case "editions":
      return state.editions.size > 0;
    case "rarity":
      return state.rarity.size > 0;
    case "cost":
      return rangeIsNarrowed(state, "cost", ranges.cost);
    case "diplomacy":
    case "intrigue":
    case "psi":
    case "leadership":
    case "military":
      return rangeIsNarrowed(state, panel, ranges[panel]);
    case "owned":
      return state.owned !== "all";
    case "wishlisted":
      return state.wishlisted !== "all";
  }
}

export function cardMatchesFilters(
  card: OwnerCardFace,
  state: CatalogFilterState,
  ownedIds: ReadonlySet<string>,
  wishlistedIds: ReadonlySet<string>,
): boolean {
  const query = state.query.trim().toLowerCase();
  if (query) {
    // Search name, type line, and rules/bold text — not flavor/quote text.
    const haystack = `${card.name} ${card.primaryType} ${card.subtype} ${card.race ?? ""} ${card.boldText} ${card.rulesText}`.toLowerCase();
    if (!haystack.includes(query)) return false;
  }
  if (!inSetOrEmpty(state.types, card.primaryType)) return false;
  if (!inSetOrEmpty(state.subtypes, card.subtype || "(None)")) return false;
  if (!inSetOrEmpty(state.races, card.race ?? "(None)")) return false;
  if (!inSetOrEmpty(state.editions, card.edition)) return false;
  if (!inSetOrEmpty(state.rarity, card.rarity)) return false;
  if (state.marks.size > 0) {
    const has = MARK_KEYS.some((key) => state.marks.has(key[0].toUpperCase() + key.slice(1)) && (card.marks[key] ?? 0) > 0);
    if (!has) return false;
  }
  const costMin = parseBound(state.costMin);
  const costMax = parseBound(state.costMax);
  if (costMin !== null || costMax !== null) {
    if (card.printedCost === null) return false;
    if (costMin !== null && card.printedCost < costMin) return false;
    if (costMax !== null && card.printedCost > costMax) return false;
  }
  for (const ability of Object.keys(ABILITY_RANGE) as AbilityKind[]) {
    const { min, max } = ABILITY_RANGE[ability];
    const minRaw = String(state[min] ?? "");
    const maxRaw = String(state[max] ?? "");
    // Empty bounds mean the full DB range (no constraint).
    if (!minRaw.trim() && !maxRaw.trim()) continue;
    if (!abilityInRange(card.abilities[ability] ?? 0, minRaw, maxRaw)) return false;
  }
  const owned = ownedIds.has(card.id);
  if (state.owned === "yes" && !owned) return false;
  if (state.owned === "no" && owned) return false;
  const wish = wishlistedIds.has(card.id);
  if (state.wishlisted === "yes" && !wish) return false;
  if (state.wishlisted === "no" && wish) return false;
  return true;
}

const OWNED_KEY = "b5.catalog.owned";
const WISH_KEY = "b5.catalog.wishlisted";

export function loadIdSet(storageKey: string): Set<string> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

export function saveIdSet(storageKey: string, ids: ReadonlySet<string>): void {
  localStorage.setItem(storageKey, JSON.stringify([...ids]));
}

export function loadOwnedIds(): Set<string> {
  return loadIdSet(OWNED_KEY);
}

export function loadWishlistedIds(): Set<string> {
  return loadIdSet(WISH_KEY);
}

export function persistOwnedIds(ids: ReadonlySet<string>): void {
  saveIdSet(OWNED_KEY, ids);
}

export function persistWishlistedIds(ids: ReadonlySet<string>): void {
  saveIdSet(WISH_KEY, ids);
}

export function toggleSetValue(set: Set<string>, value: string): Set<string> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}
