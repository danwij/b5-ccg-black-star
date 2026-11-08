import { Control, Image, Rectangle } from "@babylonjs/gui";
import { paintInfluencePlaque, type InfluenceFaction } from "./influence-plaque";
import { TensionTable, type TensionTableView } from "./tension-table";

const order: InfluenceFaction[] = ["vorlonInfluence", "shadowInfluence", "babylon5Influence"];
export type GlobalInfluenceValues = Record<InfluenceFaction, number>;

/** One fixed information panel, with the original three faction reliefs. */
export class TableStatusWidget {
  readonly panel = new Rectangle("table-status-widget");
  readonly tension = new TensionTable();
  private readonly plaques = new Map<InfluenceFaction, { image: Image; value: number | null }>();
  constructor() {
    const panel = this.panel;
    panel.background = "#0b111a"; panel.color = "#6e7b87"; panel.thickness = 2; panel.cornerRadius = 10;
    panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
    panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    panel.isHitTestVisible = false; panel.zIndex = 5;
    const inset = new Rectangle("status-widget-inset");
    inset.width = "100%"; inset.height = "100%";
    inset.paddingLeft = inset.paddingRight = inset.paddingTop = inset.paddingBottom = "5px";
    inset.color = "#293745"; inset.thickness = 1; inset.cornerRadius = 7; inset.isHitTestVisible = false;
    panel.addControl(inset);
    this.tension.panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
    this.tension.panel.topInPixels = 12;
    panel.addControl(this.tension.panel);
    for (const key of order) {
      const image = new Image(`status-${key}`);
      image.stretch = Image.STRETCH_UNIFORM;
      image.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      image.isHitTestVisible = false;
      panel.addControl(image); this.plaques.set(key, { image, value: null });
    }
  }

  update(tension: TensionTableView, values: GlobalInfluenceValues, showPlaques = true): void {
    this.tension.update(tension);
    const width = Math.max(224, this.tension.panel.widthInPixels + 24);
    const top = tension.races.length ? this.tension.panel.heightInPixels + 24 : 12;
    const plaqueWidth = Math.min(240, width - 24), plaqueHeight = plaqueWidth * 248 / 660;
    const pitch = plaqueHeight + 8;
    this.panel.widthInPixels = width;
    this.panel.heightInPixels = top + (showPlaques ? order.length * pitch : 0) + 4;
    for (const [index, key] of order.entries()) {
      const plaque = this.plaques.get(key)!;
      plaque.image.isVisible = showPlaques;
      plaque.image.topInPixels = top + index * pitch;
      plaque.image.widthInPixels = plaqueWidth; plaque.image.heightInPixels = plaqueHeight;
      if (!showPlaques || plaque.value === values[key] || typeof document === "undefined") continue;
      const canvas = document.createElement("canvas");
      canvas.width = 1320; canvas.height = 496;
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      paintInfluencePlaque(ctx, key, values[key]);
      plaque.image.source = canvas.toDataURL("image/png");
      plaque.value = values[key];
    }
  }
}
