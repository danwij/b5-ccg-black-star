import { Container, Graphics, Text } from "pixi.js";
import { hitTest, type HitBox } from "../layout";

/** Pixi loading and failure screen shown before Babylon owns the view. */
export function renderPreviewGate(width: number, height: number, message: string, showRetry: boolean, titleText = "3D Table Preview", backLabel = "Back"): { root: Container; hits: HitBox[] } {
  const root = new Container();
  const phone = width < 900;
  const panelW = phone ? Math.max(220, width - 48) : 460;
  const x = phone ? 24 : 48;
  let y = phone ? 48 : 72;

  const title = new Text({
    text: titleText,
    style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: phone ? 28 : 36 },
  });
  title.x = x;
  title.y = y;
  root.addChild(title);
  y += title.height + 16;

  const note = new Text({
    text: message,
    style: { fill: "#c8d2c4", fontFamily: "Georgia, serif", fontSize: 16, wordWrap: true, wordWrapWidth: panelW },
  });
  note.x = x;
  note.y = y;
  root.addChild(note);
  y += note.height + 24;

  const hits: HitBox[] = [];
  if (showRetry) {
    hits.push({ id: "menu:retry", x, y, w: panelW, h: 48, label: "Retry", kind: "menu" });
    y += 56;
  }
  hits.push({ id: "menu:back", x, y, w: panelW, h: 48, label: backLabel, kind: "menu" });

  for (const hit of hits) {
    const row = new Graphics();
    row.roundRect(hit.x, hit.y, hit.w, hit.h, 6).fill(0x3d5c49);
    root.addChild(row);
    const label = new Text({
      text: hit.label,
      style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 16 },
    });
    label.x = hit.x + 18;
    label.y = hit.y + 14;
    root.addChild(label);
  }

  return { root, hits };
}

export function hitPreviewGate(hits: readonly HitBox[], x: number, y: number): "retry" | "back" | null {
  const box = hitTest(hits, x, y);
  if (box?.id === "menu:retry") return "retry";
  if (box?.id === "menu:back") return "back";
  return null;
}
