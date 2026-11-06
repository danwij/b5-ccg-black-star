import { Container, Graphics, Text } from "pixi.js";
import { hitTest, type HitBox } from "./layout";

export type HomeAction = "tutorial" | "practice" | "catalog" | "lab" | "preview" | "host" | "join" | "reconnect" | "graphics" | "replay";

/**
 * Canvas home: practice, private 2-player room, catalog, and reconnect.
 */
export class HomeScreen {
  readonly root = new Container();
  hits: HitBox[] = [];

  show(width: number, height: number, status = "", canReconnect = false, graphics = "Full 3D"): void {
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
      text: "Choose both decks and practice against the computer, host a private table, inspect card mechanics, or browse the catalog. 3D Table Preview is a visual demo without gameplay rules.",
      style: { fill: "#c8d2c4", fontFamily: "Georgia, serif", fontSize: 16, wordWrap: true, wordWrapWidth: panelW },
    });
    blurb.x = x;
    blurb.y = y;
    this.root.addChild(blurb);
    y += blurb.height + 20;

    const entries = [
      { id: "menu:tutorial", label: "Learn to play · guided tutorial" },
      { id: "menu:practice", label: "Practice against computer" },
      { id: "menu:host", label: "Host private table" },
      { id: "menu:join", label: "Join with code" },
      { id: "menu:replay", label: "Recorded games" },
      { id: "menu:catalog", label: "Card catalog" },
      { id: "menu:lab", label: "Mechanic lab" },
      { id: "menu:preview", label: "3D Table Preview" },
      { id: "menu:graphics", label: `Graphics: ${graphics}` },
    ];
    if (canReconnect) entries.push({ id: "menu:reconnect", label: "Reconnect to match" });
    this.hits = entries.map((entry, index) => ({
      id: entry.id,
      x,
      y: y + index * Math.min(56, Math.max(34, (height - y - 30) / entries.length)),
      w: panelW,
      h: Math.min(48, Math.max(30, (height - y - 30) / entries.length - 6)),
      label: entry.label,
      kind: "menu" as const,
    }));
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

    const last = this.hits[this.hits.length - 1];
    if (status && last) {
      const note = new Text({
        text: status,
        style: { fill: "#8a9688", fontFamily: "Georgia, serif", fontSize: 14, wordWrap: true, wordWrapWidth: panelW },
      });
      note.x = x;
      note.y = last.y + last.h + 16;
      this.root.addChild(note);
    }
  }

  hit(x: number, y: number): HomeAction | null {
    const box = hitTest(this.hits, x, y);
    if (box?.id === "menu:tutorial") return "tutorial";
    if (box?.id === "menu:graphics") return "graphics";
    if (box?.id === "menu:practice") return "practice";
    if (box?.id === "menu:replay") return "replay";
    if (box?.id === "menu:host") return "host";
    if (box?.id === "menu:join") return "join";
    if (box?.id === "menu:catalog") return "catalog";
    if (box?.id === "menu:lab") return "lab";
    if (box?.id === "menu:preview") return "preview";
    if (box?.id === "menu:reconnect") return "reconnect";
    return null;
  }

  dispose(): void {
    this.root.destroy({ children: true });
  }
}
