import { ENGINE_API_VERSION, STATE_SCHEMA_VERSION, type RulesPackageDescriptor } from "@b5/rules-api";

export {
  MODULE_DRAKH,
  MODULE_HOME_FACTIONS,
  MODULE_ISA,
  MODULE_PSI_CORPS,
  PHASE3_POLITICS_MODULES,
} from "./politics-modules";

/** Shown in the lobby as unavailable. It does not implement Engine rules. */
export const ENGINE_EDITION: RulesPackageDescriptor = {
  id: "engine-edition",
  version: "0.0.0",
  title: "Engine rules",
  kind: "ruleset",
  releaseStatus: "unavailable",
  blockedReason: "Engine is an unofficial rewrite (R7) and is not implemented. D08 excludes it from the original game.",
  engineApi: ENGINE_API_VERSION,
  schemaVersion: STATE_SCHEMA_VERSION,
  dependsOn: [],
  conflictsWith: ["published-original-v1"],
  replaces: [],
  providesBase: true,
  clientCapabilities: [],
  sourceIds: ["R7"],
  productPreset: true,
};

export const CRUSADE_EXPANSION: RulesPackageDescriptor = {
  id: "crusade-expansion",
  version: "1.0.0",
  title: "Crusade expansion",
  kind: "module",
  releaseStatus: "reviewed",
  engineApi: ENGINE_API_VERSION,
  schemaVersion: STATE_SCHEMA_VERSION,
  dependsOn: ["published-original-v1"],
  conflictsWith: [],
  replaces: [],
  providesBase: false,
  clientCapabilities: ["list-choice", "action"],
  sourceIds: ["R2", "R3"],
  productPreset: true,
};

export const TOURNAMENT_FORMAT: RulesPackageDescriptor = {
  id: "tournament-format",
  version: "0.0.0",
  title: "Tournament",
  kind: "format",
  releaseStatus: "unavailable",
  blockedReason: "D07: no complete tournament packet is recorded, so this preset is not offered as faithful tournament rules.",
  engineApi: ENGINE_API_VERSION,
  schemaVersion: STATE_SCHEMA_VERSION,
  dependsOn: ["published-original-v1"],
  conflictsWith: [],
  replaces: ["deckConstruction"],
  providesBase: false,
  clientCapabilities: [],
  sourceIds: ["R1"],
  productPreset: true,
};

export const ALTERNATE_FACTION_POWER: RulesPackageDescriptor = {
  id: "optional-alternate-faction-power",
  version: "0.0.0",
  title: "Optional alternate-faction power",
  kind: "module",
  releaseStatus: "blocked",
  blockedReason:
    "The specification states a same-race power subtraction and an extra Standard Victory margin, but it does not print that margin. The module stays blocked instead of inventing the number.",
  engineApi: ENGINE_API_VERSION,
  schemaVersion: STATE_SCHEMA_VERSION,
  dependsOn: ["published-original-v1"],
  conflictsWith: [],
  replaces: ["victories"],
  providesBase: false,
  clientCapabilities: [],
  sourceIds: ["R1"],
  productPreset: true,
};

/** House format: two factions per race win together. The host may set the target (30-40) and lead (10-20) per match. */
export const RACE_TEAMS: RulesPackageDescriptor = {
  id: "race-teams",
  version: "1.0.0",
  title: "Race against race",
  kind: "module",
  releaseStatus: "reviewed",
  engineApi: ENGINE_API_VERSION,
  schemaVersion: STATE_SCHEMA_VERSION,
  dependsOn: ["published-original-v1"],
  conflictsWith: [],
  replaces: ["victories"],
  providesBase: false,
  victoryPower: 40,
  majorMargin: 20,
  clientCapabilities: [],
  sourceIds: [],
  productPreset: true,
};

/** Test-only victory replacements. Not product presets. */
export function testVictoryPackage(power: number): RulesPackageDescriptor {
  return {
    id: `test-victory-${power}`,
    version: "0.0.0-test",
    title: `Test victory threshold ${power}`,
    kind: "module",
    releaseStatus: "reviewed",
    engineApi: ENGINE_API_VERSION,
    schemaVersion: STATE_SCHEMA_VERSION,
    dependsOn: ["published-original-v1"],
    conflictsWith: [],
    replaces: ["victories"],
    providesBase: false,
    victoryPower: power,
    majorMargin: 10,
    clientCapabilities: ["list-choice", "target-choice", "amount-choice", "vote-choice"],
    sourceIds: [],
    productPreset: false,
  };
}
