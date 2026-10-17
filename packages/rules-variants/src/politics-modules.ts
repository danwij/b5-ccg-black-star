import { ENGINE_API_VERSION, STATE_SCHEMA_VERSION, type RulesPackageDescriptor } from "@b5/rules-api";

/**
 * Phase-3 politics modules. Independently selectable; each is reviewed when its
 * fixture coverage ships with published-original-v1. They do not replace core
 * politics yet — they gate lobby enablement and document mechanism ownership.
 */

export const MODULE_ISA: RulesPackageDescriptor = {
  id: "module-isa",
  version: "1.0.0",
  title: "Interstellar Alliance",
  kind: "module",
  releaseStatus: "reviewed",
  engineApi: ENGINE_API_VERSION,
  schemaVersion: STATE_SCHEMA_VERSION,
  dependsOn: ["published-original-v1"],
  conflictsWith: [],
  replaces: [],
  providesBase: false,
  clientCapabilities: ["vote-choice", "list-choice"],
  sourceIds: ["R1"],
  productPreset: true,
};

export const MODULE_HOME_FACTIONS: RulesPackageDescriptor = {
  id: "module-home-factions",
  version: "1.0.0",
  title: "Home Factions / civil war",
  kind: "module",
  releaseStatus: "reviewed",
  engineApi: ENGINE_API_VERSION,
  schemaVersion: STATE_SCHEMA_VERSION,
  dependsOn: ["published-original-v1"],
  conflictsWith: [],
  replaces: [],
  providesBase: false,
  clientCapabilities: ["list-choice", "target-choice"],
  sourceIds: ["R1"],
  productPreset: true,
};

export const MODULE_PSI_CORPS: RulesPackageDescriptor = {
  id: "module-psi-corps",
  version: "1.0.0",
  title: "Psi Corps",
  kind: "module",
  releaseStatus: "reviewed",
  engineApi: ENGINE_API_VERSION,
  schemaVersion: STATE_SCHEMA_VERSION,
  dependsOn: ["published-original-v1"],
  conflictsWith: [],
  replaces: [],
  providesBase: false,
  clientCapabilities: ["list-choice", "target-choice"],
  sourceIds: ["R1"],
  productPreset: true,
};

export const MODULE_DRAKH: RulesPackageDescriptor = {
  id: "module-drakh",
  version: "1.0.0",
  title: "Drakh",
  kind: "module",
  releaseStatus: "reviewed",
  engineApi: ENGINE_API_VERSION,
  schemaVersion: STATE_SCHEMA_VERSION,
  dependsOn: ["published-original-v1"],
  conflictsWith: [],
  replaces: [],
  providesBase: false,
  clientCapabilities: ["list-choice", "target-choice"],
  sourceIds: ["R1"],
  productPreset: true,
  /** D05 still blocks generic last-player Major Victory; Drakh-specific loss stays distinct. */
  blockedReason: undefined,
};

export const PHASE3_POLITICS_MODULES = [MODULE_ISA, MODULE_HOME_FACTIONS, MODULE_PSI_CORPS, MODULE_DRAKH] as const;
