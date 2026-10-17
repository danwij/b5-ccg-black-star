import { ENGINE_API_VERSION, STATE_SCHEMA_VERSION, type RulesPackageDescriptor } from "@b5/rules-api";

export const ORIGINAL_CONSTRUCTED: RulesPackageDescriptor = {
  id: "original-constructed",
  version: "1.0.0",
  title: "Original constructed",
  kind: "format",
  releaseStatus: "reviewed",
  engineApi: ENGINE_API_VERSION,
  schemaVersion: STATE_SCHEMA_VERSION,
  dependsOn: ["published-original-v1"],
  conflictsWith: [],
  replaces: [],
  providesBase: false,
  deckMinimum: 45,
  clientCapabilities: ["list-choice", "target-choice", "amount-choice"],
  sourceIds: ["R1"],
  productPreset: true,
};

/** Architectural fixture only. Not a product tournament preset (D07). */
export const TEST_DECK_MINIMUM_60: RulesPackageDescriptor = {
  id: "test-format-deck-60",
  version: "0.0.0-test",
  title: "Test format with a 60-card minimum",
  kind: "format",
  releaseStatus: "reviewed",
  engineApi: ENGINE_API_VERSION,
  schemaVersion: STATE_SCHEMA_VERSION,
  dependsOn: ["published-original-v1"],
  conflictsWith: ["original-constructed"],
  replaces: ["deckConstruction"],
  providesBase: false,
  deckMinimum: 60,
  clientCapabilities: ["list-choice", "target-choice", "amount-choice"],
  sourceIds: [],
  productPreset: false,
};
