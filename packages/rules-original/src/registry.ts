import type { RulesPackageDescriptor } from "@b5/rules-api";
import { ORIGINAL_CONSTRUCTED } from "@b5/formats";
import { ALTERNATE_FACTION_POWER, CRUSADE_EXPANSION, ENGINE_EDITION, TOURNAMENT_FORMAT } from "@b5/rules-variants";
import { originalBasePackage } from "./compose";

export const SAMPLE_CARD_POOL: RulesPackageDescriptor = {
  id: "sample-card-pool",
  version: "1.0.0",
  title: "Sample enabled card pool",
  kind: "card-pool",
  releaseStatus: "reviewed",
  engineApi: "1.0.0",
  schemaVersion: 1,
  dependsOn: ["published-original-v1"],
  conflictsWith: [],
  replaces: [],
  providesBase: false,
  clientCapabilities: [],
  sourceIds: [],
  productPreset: true,
  blockedReason: undefined,
};

export const PRODUCT_REGISTRY: readonly RulesPackageDescriptor[] = [
  originalBasePackage(),
  ORIGINAL_CONSTRUCTED,
  SAMPLE_CARD_POOL,
  ENGINE_EDITION,
  CRUSADE_EXPANSION,
  TOURNAMENT_FORMAT,
  ALTERNATE_FACTION_POWER,
];

export const DEFAULT_SELECTION = ["published-original-v1", "original-constructed", "sample-card-pool"] as const;
