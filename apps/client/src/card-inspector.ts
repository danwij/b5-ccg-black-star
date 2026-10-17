import { Container, Graphics, Text } from "pixi.js";
import type { OwnerCardFace } from "@b5/card-catalog/face";
import { formatCardPlainText } from "./card-text-fit";

export interface CardInspectorHandle {
  root: Container;
  plainText: string;
  dispose: () => void;
}

function typeLine(card: OwnerCardFace): string {
  if (card.race) return `${card.race} ${card.primaryType}`;
  return card.subtype ? `${card.primaryType} ${card.subtype}` : card.primaryType;
}

function abilitySummary(card: OwnerCardFace): string {
  const parts: string[] = [];
  for (const [key, label] of [
    ["diplomacy", "D"],
    ["intrigue", "I"],
    ["psi", "P"],
    ["military", "M"],
    ["leadership", "L"],
  ] as const) {
    const value = card.abilities[key];
    if (value) parts.push(`${label}${value}`);
  }
  return parts.length ? parts.join("  ") : "No printed abilities";
}

function markSummary(card: OwnerCardFace): string {
  const parts: string[] = [];
  for (const [key, label] of [
    ["conspiracy", "Conspiracy"],
    ["destiny", "Destiny"],
    ["doom", "Doom"],
    ["strife", "Strife"],
    ["shadow", "Shadow"],
    ["vorlon", "Vorlon"],
  ] as const) {
    const value = card.marks[key];
    if (value) parts.push(value > 1 ? `${label}×${value}` : label);
  }
  return parts.length ? parts.join(", ") : "No marks";
}

/** Canvas card text inspector with scrollable full rules text. */
export function buildCardInspector(
  card: OwnerCardFace,
  width: number,
  height: number,
  onClose: () => void,
  onCopy: () => void,
): CardInspectorHandle {
  const phone = width < 800;
  const panelW = Math.min(phone ? width - 24 : 520, width - 24);
  const panelH = Math.min(phone ? height - 24 : height - 48, height - 24);
  const panelX = phone ? 12 : Math.max(24, (width - panelW) / 2);
  const panelY = phone ? 12 : 24;
  const pad = 20;
  const textWidth = panelW - pad * 2;

  const plainText = formatCardPlainText({
    name: card.name,
    typeLine: typeLine(card),
    boldText: card.boldText,
    rulesText: card.rulesText,
    flavorText: card.flavorText,
  });

  const root = new Container();
  root.eventMode = "static";
  root.zIndex = 1000;

  const dim = new Graphics();
  dim.rect(0, 0, width, height).fill({ color: 0x000000, alpha: 0.55 });
  dim.eventMode = "static";
  dim.on("pointertap", onClose);
  root.addChild(dim);

  const panel = new Graphics();
  panel.roundRect(panelX, panelY, panelW, panelH, 8).fill(0x1a2420);
  panel.eventMode = "static";
  panel.on("pointertap", (event) => event.stopPropagation());
  root.addChild(panel);

  const title = new Text({
    text: card.name,
    style: { fill: "#f4e7c5", fontFamily: "Georgia, serif", fontSize: phone ? 22 : 26, fontWeight: "700", wordWrap: true, wordWrapWidth: textWidth - 80 },
  });
  title.x = panelX + pad;
  title.y = panelY + pad;
  root.addChild(title);

  const close = new Graphics();
  close.roundRect(panelX + panelW - 52, panelY + 14, 36, 32, 4).fill(0x3d5c49);
  close.eventMode = "static";
  close.cursor = "pointer";
  close.on("pointertap", (event) => {
    event.stopPropagation();
    onClose();
  });
  root.addChild(close);
  const closeLabel = new Text({
    text: "✕",
    style: { fill: "#f7f3ea", fontFamily: "Arial, sans-serif", fontSize: 16 },
  });
  closeLabel.anchor.set(0.5);
  closeLabel.x = panelX + panelW - 34;
  closeLabel.y = panelY + 30;
  root.addChild(closeLabel);

  const meta = new Text({
    text: `${typeLine(card)}\n${abilitySummary(card)} · Cost ${card.printedCost ?? "—"}\n${markSummary(card)}`,
    style: { fill: "#c8d2c4", fontFamily: "Georgia, serif", fontSize: 14, lineHeight: 20, wordWrap: true, wordWrapWidth: textWidth },
  });
  meta.x = panelX + pad;
  meta.y = title.y + title.height + 10;
  root.addChild(meta);

  const copyBtn = new Graphics();
  const copyY = meta.y + meta.height + 12;
  copyBtn.roundRect(panelX + pad, copyY, 120, 34, 4).fill(0x3d5c49);
  copyBtn.eventMode = "static";
  copyBtn.cursor = "pointer";
  copyBtn.on("pointertap", (event) => {
    event.stopPropagation();
    onCopy();
  });
  root.addChild(copyBtn);
  const copyLabel = new Text({
    text: "Copy text",
    style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 14 },
  });
  copyLabel.x = panelX + pad + 18;
  copyLabel.y = copyY + 8;
  root.addChild(copyLabel);

  const scrollTop = copyY + 46;
  const scrollBottom = panelY + panelH - pad;
  const scrollH = Math.max(80, scrollBottom - scrollTop);
  const scrollMask = new Graphics();
  scrollMask.rect(panelX + pad, scrollTop, textWidth, scrollH).fill(0xffffff);

  const scrollContent = new Container();
  scrollContent.x = panelX + pad;
  scrollContent.y = scrollTop;
  scrollContent.mask = scrollMask;
  root.addChild(scrollMask);
  root.addChild(scrollContent);

  let y = 0;
  if (card.boldText.trim()) {
    const bold = new Text({
      text: card.boldText.trim(),
      style: { fill: "#f7f3ea", fontFamily: "Georgia, serif", fontSize: 16, fontWeight: "700", wordWrap: true, wordWrapWidth: textWidth, lineHeight: 22 },
    });
    bold.y = y;
    scrollContent.addChild(bold);
    y += bold.height + 12;
  }
  if (card.rulesText.trim()) {
    const rules = new Text({
      text: card.rulesText.trim(),
      style: { fill: "#e8eee4", fontFamily: "Georgia, serif", fontSize: 16, wordWrap: true, wordWrapWidth: textWidth, lineHeight: 24 },
    });
    rules.y = y;
    scrollContent.addChild(rules);
    y += rules.height + 14;
  }
  if (card.flavorText.trim()) {
    const flavor = new Text({
      text: card.flavorText.trim(),
      style: { fill: "#b8c4b4", fontFamily: "Georgia, serif", fontSize: 15, fontStyle: "italic", wordWrap: true, wordWrapWidth: textWidth, lineHeight: 22 },
    });
    flavor.y = y;
    scrollContent.addChild(flavor);
    y += flavor.height;
  }

  let scrollOffset = 0;
  const maxScroll = Math.max(0, y - scrollH);
  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    scrollOffset = Math.min(maxScroll, Math.max(0, scrollOffset + Math.sign(event.deltaY) * 28));
    scrollContent.y = scrollTop - scrollOffset;
  };
  const canvas = document.querySelector("canvas");
  canvas?.addEventListener("wheel", onWheel, { passive: false });

  const hint = new Text({
    text: maxScroll > 0 ? "Scroll to read full text · Esc closes" : "Esc closes",
    style: { fill: "#8a9688", fontFamily: "Georgia, serif", fontSize: 12 },
  });
  hint.x = panelX + pad;
  hint.y = panelY + panelH - 18;
  hint.anchor.set(0, 1);
  root.addChild(hint);

  return {
    root,
    plainText,
    dispose: () => {
      canvas?.removeEventListener("wheel", onWheel);
      root.destroy({ children: true });
    },
  };
}
