/**
 * Per-card test layers (see docs/card-testing.md).
 * Every enabled owner-pool card must exercise each layer via the matrix harness.
 */
export const CARD_TEST_LAYERS = [
  "core",
  "mechanism",
  "spot",
  "type-interaction",
  "property",
] as const;

export type CardTestLayer = (typeof CARD_TEST_LAYERS)[number];

export const LAYER_PURPOSE: Record<CardTestLayer, string> = {
  core: "Attack/damage/participation/economy rules with this card present",
  mechanism: "Shared EffectOp or behavior flag used by this printing",
  spot: "Enabled coverage + behavior template mapping",
  "type-interaction":
    "When this card interacts with another card type, run against a stratified sample of enabled printings of that type (full sweep via B5_MATRIX_FULL_TYPE_SWEEP=1)",
  property: "Short legal sequence keeps zones, influence, and uniqueness invariants",
};
