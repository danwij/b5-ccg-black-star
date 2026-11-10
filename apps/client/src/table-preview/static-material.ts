import type { StandardMaterial } from "@babylonjs/core";

/** Fixed shader features; texture pixel uploads and mesh transforms remain live. */
export function freezeStaticTableMaterial<T extends StandardMaterial>(material: T): T {
  if (!material.isFrozen) material.freeze();
  return material;
}
