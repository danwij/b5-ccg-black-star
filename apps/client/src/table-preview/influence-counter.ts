import { Mesh, MeshBuilder, TransformNode, Vector3, type AbstractMesh, type Camera, type Scene } from "@babylonjs/core";
import { AdvancedDynamicTexture, Control, TextBlock } from "@babylonjs/gui";

/** A scene surface, so foreground cards occlude the number through normal depth testing. */
export function createInfluenceSurface(name: string, scene: Scene): Mesh {
  const mesh = MeshBuilder.CreatePlane(name, { width: 1, height: 0.75 }, scene);
  mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
  mesh.isPickable = false;
  mesh.renderingGroupId = 0;
  return mesh;
}

export function positionInfluenceSurface(mesh: Mesh, anchor: AbstractMesh, camera: Camera, viewportHeight: number): void {
  anchor.computeWorldMatrix();
  camera.getViewMatrix();
  const bounds = anchor.getBoundingInfo().boundingBox;
  const center = bounds.centerWorld;
  const direction = camera.globalPosition.subtract(center).normalize();
  // Clear the model's fins and raised details as well as its hull, while
  // remaining on the same viewing ray so the number stays centered on it.
  const parts = anchor.parent instanceof TransformNode ? anchor.parent.getChildMeshes() : [anchor];
  let surfaceDistance = 0;
  for (const part of parts) {
    part.computeWorldMatrix();
    const box = part.getBoundingInfo().boundingBox;
    const support = (box.centerWorld.x - center.x) * direction.x
      + (box.centerWorld.y - center.y) * direction.y
      + (box.centerWorld.z - center.z) * direction.z
      + box.extendSizeWorld.x * Math.abs(direction.x)
      + box.extendSizeWorld.y * Math.abs(direction.y)
      + box.extendSizeWorld.z * Math.abs(direction.z);
    surfaceDistance = Math.max(surfaceDistance, support);
  }
  mesh.position.copyFrom(center.add(direction.scale(surfaceDistance + 0.02)));
  const depth = Vector3.Dot(mesh.position.subtract(camera.globalPosition), camera.getForwardRay().direction);
  const height = 2 * Math.max(0.1, depth) * Math.tan(camera.fov / 2) * 34 / Math.max(1, viewportHeight);
  mesh.scaling.setAll(height / 0.75);
}

export class InfluenceCounter {
  readonly mesh: Mesh;
  private readonly texture: AdvancedDynamicTexture;
  private readonly text: TextBlock;

  constructor(name: string, scene: Scene, private readonly anchor: AbstractMesh, color: string) {
    this.mesh = createInfluenceSurface(name, scene);
    // Alpha testing preserves both depth testing and transparent space around
    // each glyph. The fullscreen controls remain a separate UI layer.
    this.texture = AdvancedDynamicTexture.CreateForMesh(this.mesh, 256, 192, false, true);
    this.text = new TextBlock(`${name}-text`, "0");
    this.text.color = color;
    this.text.fontFamily = "Georgia, serif";
    this.text.fontWeight = "bold";
    this.text.fontSize = 124;
    this.text.outlineColor = "#000000";
    this.text.outlineWidth = 17;
    this.text.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.text.isHitTestVisible = false;
    this.texture.addControl(this.text);
  }

  update(value: number, camera: Camera, viewportHeight: number): void {
    const text = String(value);
    if (this.text.text !== text) this.text.text = text;
    positionInfluenceSurface(this.mesh, this.anchor, camera, viewportHeight);
  }

  dispose(): void {
    this.texture.dispose();
    this.mesh.dispose(false, true);
  }
}
