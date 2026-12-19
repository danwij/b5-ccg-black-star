import { Control, Image, Rectangle, TextBlock } from "@babylonjs/gui";
import type { PlayerResources } from "../player-resources";
import { paintInfluencePlaque, type InfluenceFaction } from "./influence-plaque";
import { TensionTable, type TensionTableView } from "./tension-table";

const order: InfluenceFaction[] = ["vorlonInfluence", "shadowInfluence", "babylon5Influence"];
export type GlobalInfluenceValues = Record<InfluenceFaction, number>;

/** One fixed information panel, with the original three faction reliefs. */
export class TableStatusWidget {
  readonly panel = new Rectangle("table-status-widget");
  readonly tension = new TensionTable();
  readonly unrestHeading = new TextBlock("faction-unrest-heading", "FACTION UNREST");
  readonly unrestRows = new Map<string, { name: TextBlock; value: TextBlock }>();
  collapsed = false;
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
    this.unrestHeading.heightInPixels = 24;
    this.unrestHeading.fontFamily = "Arial, Helvetica, sans-serif";
    this.unrestHeading.fontSize = 13; this.unrestHeading.fontWeight = "bold";
    this.unrestHeading.color = "#d6eaf3";
    this.unrestHeading.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
    this.unrestHeading.isHitTestVisible = false; this.unrestHeading.isVisible = false;
    panel.addControl(this.unrestHeading);
    for (const key of order) {
      const image = new Image(`status-${key}`);
      image.stretch = Image.STRETCH_UNIFORM;
      image.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
      image.isHitTestVisible = false;
      panel.addControl(image); this.plaques.set(key, { image, value: null });
    }
  }

  update(tension: TensionTableView, values: GlobalInfluenceValues, showPlaques = true,
    factions: readonly PlayerResources[] = [], summary = false, space?: { width: number; height: number }, maxHeight = Infinity): void {
    this.tension.update(tension);
    const factionLabel = (f: PlayerResources) => `${f.seat === "player" ? "You · " : ""}${f.race ? f.race + " · " : ""}${f.name}`;
    const labelWidth = Math.min(300, Math.max(0, ...factions.map(f => Math.ceil(factionLabel(f).length * 6.8) + 76)));
    const fullWidth = Math.max(224, this.tension.panel.widthInPixels + 24, labelWidth);
    const gridBottom = tension.races.length ? this.tension.panel.heightInPixels + 24 : 12;
    const fullPlaqueHeight = Math.min(240, fullWidth - 24) * 248 / 660 + 8;
    const fullHeight = gridBottom + (factions.length ? 32 + factions.length * 24 : 0) + (showPlaques ? order.length * fullPlaqueHeight : 0) + 4;
    this.collapsed = summary || Boolean(space && (fullHeight > space.height || fullWidth > space.width));
    summary = this.collapsed;
    if (summary) factions = [];
    const width = summary ? 306 : fullWidth;
    this.tension.panel.isVisible = !summary && tension.races.length > 0;
    this.unrestHeading.text = summary ? "Politics  ▾" : "FACTION UNREST";
    this.unrestHeading.isVisible = summary || factions.length > 0;
    this.unrestHeading.topInPixels = summary ? 2 : gridBottom;
    this.unrestHeading.widthInPixels = width - 24;
    const ids = new Set(factions.map(faction => faction.seatId));
    for (const [id, row] of this.unrestRows) if (!ids.has(id)) {
      row.name.dispose(); row.value.dispose(); this.unrestRows.delete(id);
    }
    const sorted = [...factions].sort((a,b) => (a.race ?? "").localeCompare(b.race ?? "") || a.name.localeCompare(b.name) || a.seatId.localeCompare(b.seatId));
    sorted.forEach((faction, index) => {
      let row = this.unrestRows.get(faction.seatId);
      if (!row) {
        row = { name: new TextBlock(`unrest-name-${faction.seatId}`), value: new TextBlock(`unrest-value-${faction.seatId}`) };
        for (const label of [row.name, row.value]) {
          label.fontFamily = "Arial, Helvetica, sans-serif"; label.fontSize = 13;
          label.heightInPixels = 24; label.isHitTestVisible = false;
          label.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP; label.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
          this.panel.addControl(label);
        }
        row.name.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        this.unrestRows.set(faction.seatId, row);
      }
      const name = factionLabel(faction);
      const limit = Math.max(1, Math.floor((width - 76) / 6.8));
      row.name.text = name.length > limit ? `${name.slice(0, limit - 1)}…` : name;
      row.name.leftInPixels = 12; row.name.widthInPixels = width - 76;
      row.value.leftInPixels = width - 52; row.value.widthInPixels = 40;
      row.value.text = Number.isFinite(faction.unrest) ? String(faction.unrest) : "—";
      for (const label of [row.name, row.value]) {
        label.topInPixels = gridBottom + 26 + index * 24;
        label.color = faction.seat === "player" ? "#f5cf72" : "#e5edf3";
        label.fontWeight = faction.seat === "player" ? "bold" : "normal";
      }
    });
    const top = gridBottom + (factions.length ? 32 + factions.length * 24 : 0);
    // Short of room, the three counters give way first, down to 150 wide, so the text above them keeps its size.
    const fitted = ((maxHeight - top - 4) / order.length - 8) * 660 / 248;
    const plaqueWidth = summary ? 96 : Math.min(240, width - 24, Math.max(150, fitted)), plaqueHeight = plaqueWidth * 248 / 660;
    const pitch = plaqueHeight + 8;
    this.panel.widthInPixels = width;
    this.panel.heightInPixels = summary ? (showPlaques ? 66 : 44) : top + (showPlaques ? order.length * pitch : 0) + 4;
    for (const [index, key] of order.entries()) {
      const plaque = this.plaques.get(key)!;
      plaque.image.isVisible = showPlaques;
      plaque.image.leftInPixels = summary ? (index - 1) * 98 : 0;
      plaque.image.topInPixels = summary ? 24 : top + index * pitch;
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
