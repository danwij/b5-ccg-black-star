import { Matrix, Vector3, type Camera } from "@babylonjs/core";

/** GUI coordinates use a top-left origin; camera viewports use a bottom-left origin. */
export function projectToCanvas(point: Vector3, camera: Camera, width: number, height: number): Vector3 {
  const viewport = camera.viewport.toGlobal(width, height);
  viewport.y = height - viewport.y - viewport.height;
  camera.getViewMatrix();
  camera.getProjectionMatrix();
  return Vector3.Project(point, Matrix.IdentityReadOnly, camera.getTransformationMatrix(), viewport);
}
