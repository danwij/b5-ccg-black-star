import type { TransformNode } from "@babylonjs/core";

/** Thaw the parent first so children can recompute against its current transform. */
export function thawWorldMatrices(nodes: readonly TransformNode[]): void {
  for (const node of nodes) if (node.isWorldMatrixFrozen) node.unfreezeWorldMatrix();
}

/** Only call after the complete pose is applied, in parent-to-child order. */
export function freezeWorldMatrices(nodes: readonly TransformNode[]): void {
  for (const node of nodes) if (!node.isWorldMatrixFrozen) node.freezeWorldMatrix();
}
