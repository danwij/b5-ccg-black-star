import {
  ENGINE_API_VERSION,
  STATE_SCHEMA_VERSION,
  contentHash,
  type MechanismName,
  type ResolvedRules,
  type RulesPackageDescriptor,
} from "@b5/rules-api";
import { DECISIONS, decisionsHashInput } from "./decisions";
import { PROFILE_ID, PROFILE_VERSION } from "./sources";

export const MECHANISMS: readonly MechanismName[] = [
  "deckConstruction",
  "setup",
  "turnSequence",
  "initiative",
  "economy",
  "sponsorship",
  "abilities",
  "participation",
  "attacks",
  "damage",
  "identity",
  "politics",
  "voting",
  "aftermaths",
  "draws",
  "victories",
  "elimination",
  "effectTiming",
  "effectLifetimes",
];

export class CompositionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CompositionError";
  }
}

export function packageHash(pkg: RulesPackageDescriptor): string {
  return contentHash({
    id: pkg.id,
    version: pkg.version,
    kind: pkg.kind,
    releaseStatus: pkg.releaseStatus,
    replaces: pkg.replaces,
    deckMinimum: pkg.deckMinimum ?? null,
    victoryPower: pkg.victoryPower ?? null,
    majorMargin: pkg.majorMargin ?? null,
    dependsOn: pkg.dependsOn,
    conflictsWith: pkg.conflictsWith,
  });
}

function detectCycle(selected: RulesPackageDescriptor[]): void {
  const byId = new Map(selected.map((pkg) => [pkg.id, pkg]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const walk = (id: string) => {
    if (visited.has(id)) return;
    if (visiting.has(id)) throw new CompositionError(`Cyclic package dependency at ${id}.`);
    visiting.add(id);
    const pkg = byId.get(id);
    if (pkg) {
      for (const dep of pkg.dependsOn) {
        if (byId.has(dep)) walk(dep);
      }
    }
    visiting.delete(id);
    visited.add(id);
  };
  for (const pkg of selected) walk(pkg.id);
}

export function resolvePackages(
  selectedIds: readonly string[],
  registry: readonly RulesPackageDescriptor[],
  options?: { cardSemanticsHash?: string; allowNonProduct?: boolean },
): ResolvedRules {
  const unique = [...new Set(selectedIds)];
  const selected: RulesPackageDescriptor[] = [];
  for (const id of unique) {
    const pkg = registry.find((entry) => entry.id === id);
    if (!pkg) throw new CompositionError(`Unknown package ${id}.`);
    if (!options?.allowNonProduct && !pkg.productPreset) {
      throw new CompositionError(`${pkg.title} is not a selectable product preset.`);
    }
    if (pkg.releaseStatus !== "reviewed") {
      throw new CompositionError(pkg.blockedReason ?? `${pkg.title} is ${pkg.releaseStatus} and cannot start a match.`);
    }
    if (pkg.engineApi !== ENGINE_API_VERSION || pkg.schemaVersion !== STATE_SCHEMA_VERSION) {
      throw new CompositionError(`${pkg.id} is incompatible with this engine.`);
    }
    selected.push(pkg);
  }
  detectCycle(selected);
  const selectedIdsSet = new Set(selected.map((pkg) => pkg.id));
  for (const pkg of selected) {
    for (const dep of pkg.dependsOn) {
      if (!selectedIdsSet.has(dep)) throw new CompositionError(`${pkg.id} requires ${dep}.`);
    }
    for (const conflict of pkg.conflictsWith) {
      if (selectedIdsSet.has(conflict)) {
        throw new CompositionError(`${pkg.id} conflicts with ${conflict}.`);
      }
    }
  }
  const bases = selected.filter((pkg) => pkg.providesBase);
  if (bases.length !== 1) {
    throw new CompositionError("A match needs exactly one base ruleset.");
  }
  const owners = {} as Record<MechanismName, string>;
  for (const name of MECHANISMS) owners[name] = bases[0].id;
  for (const pkg of selected) {
    if (pkg.providesBase) continue;
    for (const name of pkg.replaces) {
      if (owners[name] !== bases[0].id && owners[name] !== pkg.id) {
        throw new CompositionError(`Both ${owners[name]} and ${pkg.id} replace ${name}.`);
      }
      const others = selected.filter((other) => other.id !== pkg.id && other.replaces.includes(name) && !other.providesBase);
      if (others.length > 0) {
        throw new CompositionError(`${pkg.id} and ${others[0].id} both replace ${name}.`);
      }
      owners[name] = pkg.id;
    }
  }
  const formats = selected.filter((pkg) => pkg.kind === "format");
  if (formats.length !== 1) throw new CompositionError("Choose exactly one format.");
  const pools = selected.filter((pkg) => pkg.kind === "card-pool");
  if (pools.length !== 1) throw new CompositionError("Choose exactly one card pool.");
  const deckMinimum = formats[0].deckMinimum ?? 45;
  const victoryPackage = selected.find((pkg) => pkg.victoryPower !== undefined && pkg.replaces.includes("victories"));
  const victoryPower = victoryPackage?.victoryPower ?? 20;
  const majorMargin = victoryPackage?.majorMargin ?? 10;
  const capabilities = [...new Set(selected.flatMap((pkg) => pkg.clientCapabilities))];
  const digests = selected.map((pkg) => ({
    id: pkg.id,
    version: pkg.version,
    contentHash: packageHash(pkg),
    releaseStatus: pkg.releaseStatus,
  }));
  const decisionsHash = contentHash(decisionsHashInput());
  const cardSemanticsHash = options?.cardSemanticsHash ?? "unbound";
  const phaseGraphHash = contentHash(["ready", "conflict", "action", "resolution", "draw"]);
  const manifestHash = contentHash({
    rulesetId: bases[0].id,
    rulesetVersion: bases[0].version,
    formatId: formats[0].id,
    packages: digests,
    decisionsHash,
    cardSemanticsHash,
    phaseGraphHash,
    schemaVersion: STATE_SCHEMA_VERSION,
    engineApi: ENGINE_API_VERSION,
    deckMinimum,
    victoryPower,
    majorMargin,
    owners,
  });
  return {
    rulesetId: bases[0].id,
    rulesetVersion: bases[0].version || PROFILE_VERSION,
    formatId: formats[0].id,
    packages: digests,
    decisionsHash,
    cardSemanticsHash,
    phaseGraphHash,
    manifestHash,
    schemaVersion: STATE_SCHEMA_VERSION,
    engineApi: ENGINE_API_VERSION,
    deckMinimum,
    victoryPower,
    majorMargin,
    mechanismOwners: owners,
    clientCapabilities: capabilities,
    cardPoolId: pools[0].id,
  };
}

export function originalBasePackage(): RulesPackageDescriptor {
  return {
    id: PROFILE_ID,
    version: PROFILE_VERSION,
    title: "Published original rules",
    kind: "ruleset",
    releaseStatus: "reviewed",
    engineApi: ENGINE_API_VERSION,
    schemaVersion: STATE_SCHEMA_VERSION,
    dependsOn: [],
    conflictsWith: ["engine-edition"],
    replaces: [],
    providesBase: true,
    victoryPower: 20,
    majorMargin: 10,
    clientCapabilities: ["list-choice", "target-choice", "amount-choice", "vote-choice"],
    sourceIds: ["R1", "R2", "R3"],
    productPreset: true,
  };
}

export const CLIENT_CAPABILITIES = ["list-choice", "target-choice", "amount-choice", "vote-choice"] as const;

export function assertClientCanPlay(resolved: ResolvedRules, supported: readonly string[]): void {
  const missing = resolved.clientCapabilities.filter((cap) => !supported.includes(cap));
  if (missing.length > 0) {
    throw new CompositionError(`Client is missing capabilities: ${missing.join(", ")}.`);
  }
}
