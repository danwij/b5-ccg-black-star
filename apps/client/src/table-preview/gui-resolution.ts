import type { AdvancedDynamicTexture } from "@babylonjs/gui";

/** GUI geometry uses CSS pixels even when the board renders at reduced resolution or high DPR. */
export function fitGuiResolution(ui: Pick<AdvancedDynamicTexture,"idealWidth"|"idealHeight"|"renderAtIdealSize"|"renderScale"|"getSize"|"scaleTo">,width: number,height: number,renderWidth: number): void {
  // Avoid adaptive font scaling: changing ideal dimensions during rotation can
  // cache a font against the previous texture size. Only scale the GUI texture.
  ui.idealWidth=0;ui.idealHeight=0;ui.renderAtIdealSize=false;
  ui.renderScale=width/Math.max(1,renderWidth);
  const size=ui.getSize();
  if(size.width!==width || size.height!==height)ui.scaleTo(width,height);
}
