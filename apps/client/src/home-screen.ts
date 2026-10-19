import { Container, Graphics, Text } from "pixi.js";
import { hitTest, type HitBox } from "./layout";

export type HomeAction = "practice" | "catalog" | "lab" | "host" | "join" | "reconnect";

/**
 * Canvas home: practice, private 2-player room, catalog, and reconnect.
 */
export class HomeScreen {
  readonly root = new Container();
  hits: HitBox[] = [];

  show(width: number, height: number, status = "", canReconnect = false): void {
    this.root.removeChildren();
    const phone = width < 900;
    const panelW = phone ? width - 48 : 420;
    const x = phone ? 24 : 48;
    let y = phone ? 48 : 64;

    const title = new Text({
      text: "Babylon 5 CCG",
      style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: phone ? 28 : 36 },
    });
    title.x = x;
    title.y = y;
    this.root.addChild(title);
    y += 48;

    const blurb = new Text({
      text: "Practice versus a scripted seat, host a private 2-player table, inspect card mechanics, or browse the catalog.",
      style: { fill: "#c8d2c4", fontFamily: "Georgia, serif", fontSize: 16, wordWrap: true, wordWrapWidth: panelW },
    });
    blurb.x = x;
    blurb.y = y;
    this.root.addChild(blurb);
    y += 56;

    this.hits = [
      { id: "menu:practice", x, y, w: panelW, h: 48, label: "Practice versus scripted seat", kind: "menu" },
      { id: "menu:host", x, y: y + 56, w: panelW, h: 48, label: "Host private table", kind: "menu" },
      { id: "menu:join", x, y: y + 112, w: panelW, h: 48, label: "Join with code", kind: "menu" },
      { id: "menu:catalog", x, y: y + 168, w: panelW, h: 48, label: "Card catalog", kind: "menu" },
      { id: "menu:lab", x, y: y + 224, w: panelW, h: 48, label: "Mechanic lab", kind: "menu" },
    ];
    if (canReconnect) {
      this.hits.push({ id: "menu:reconnect", x, y: y + 280, w: panelW, h: 48, label: "Reconnect to match", kind: "menu" });
    }
    for (const hit of this.hits) {
      const row = new Graphics();
      row.roundRect(hit.x, hit.y, hit.w, hit.h, 6).fill(0x3d5c49);
      this.root.addChild(row);
      const label = new Text({
        text: hit.label,
        style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 16 },
      });
      label.x = hit.x + 18;
      label.y = hit.y + 14;
      this.root.addChild(label);
    }

    if (status) {
      const note = new Text({
        text: status,
        style: { fill: "#8a9688", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: panelW },
      });
      note.x = x;
      note.y = y + (canReconnect ? 346 : 292);
      this.root.addChild(note);
    }
  }

  hit(x: number, y: number): HomeAction | null {
    const box = hitTest(this.hits, x, y);
    if (box?.id === "menu:practice") return "practice";
    if (box?.id === "menu:host") return "host";
    if (box?.id === "menu:join") return "join";
    if (box?.id === "menu:catalog") return "catalog";
    if (box?.id === "menu:lab") return "lab";
    if (box?.id === "menu:reconnect") return "reconnect";
    return null;
  }

  dispose(): void {
    this.root.destroy({ children: true });
  }
}
