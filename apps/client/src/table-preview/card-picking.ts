import type { AbstractMesh, Scene } from "@babylonjs/core";

/** Pick the nearest actual card surface, including its current animated transform.
 * A resting fan approximation cannot determine which overlapping card is visible.
 */
export function pickCardMesh(scene: Scene, x: number, y: number): AbstractMesh | null {
  return scene.pick(x, y, (mesh) => mesh.isPickable && Boolean(mesh.metadata?.cardId), false, scene.getCameraByName("preview-camera") ?? scene.activeCamera)?.pickedMesh ?? null;
}
