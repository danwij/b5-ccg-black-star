import { Container, Graphics, Text } from "pixi.js";
import { CARD_FRAME_HEIGHT, CARD_FRAME_WIDTH, type OwnerCardFace } from "@b5/card-catalog/face";
import { formatCardPlainText } from "./card-text-fit";
import { composeCard } from "./card-view";

export interface CardInspectorHandle {
  root: Container;
  plainText: string;
  dispose: () => void;
}

export interface CardInspectorOptions {
  /** Outer-panel header. Defaults to the card name. Catalog passes the printing edition. */
  headerText?: string;
  /** Copy control and Esc hint under the card. Catalog large view omits both. */
  showUtilityRow?: boolean;
}

function typeLine(card: OwnerCardFace): string {
  if (card.race) return `${card.race} ${card.primaryType}`;
  return card.subtype ? `${card.primaryType} ${card.subtype}` : card.primaryType;
}

/** Card-search enlarged face. Catalog passes showUtilityRow false. */
export function enlargedCardSize(
  width: number,
  height: number,
  options: { showUtilityRow?: boolean } = {},
): { cardW: number; cardH: number } {
  const showUtilityRow = options.showUtilityRow ?? false;
  const phone = width < 800;
  const topChrome = 52;
  const bottomChrome = showUtilityRow ? 60 : 20;
  const margin = phone ? 12 : 24;
  const maxCardH = Math.max(200, height - margin * 2 - topChrome - bottomChrome);
  const maxCardW = Math.max(160, width - margin * 2 - 24);
  const byHeight = maxCardH * (CARD_FRAME_WIDTH / CARD_FRAME_HEIGHT);
  const cardW = Math.min(phone ? maxCardW : 440, maxCardW, byHeight);
  const cardH = cardW * (CARD_FRAME_HEIGHT / CARD_FRAME_WIDTH);
  return { cardW, cardH };
}

/** Canvas inspector: large composed card face with compact chrome (not a full-height empty panel). */
export async function buildCardInspector(
  card: OwnerCardFace,
  width: number,
  height: number,
  onClose: () => void,
  onCopy?: () => void,
  onArtLoaded?: () => void,
  options: CardInspectorOptions = {},
): Promise<CardInspectorHandle> {
  const showUtilityRow = options.showUtilityRow !== false && Boolean(onCopy);
  const phone = width < 800;
  const topChrome = 52;
  const bottomChrome = showUtilityRow ? 60 : 20;
  const margin = phone ? 12 : 24;
  const { cardW, cardH } = enlargedCardSize(width, height, { showUtilityRow });

  const panelW = Math.min(width - margin * 2, Math.max(cardW + 40, phone ? width - margin * 2 : cardW + 48));
  const panelH = Math.min(height - margin * 2, cardH + topChrome + bottomChrome);
  const panelX = (width - panelW) / 2;
  const panelY = Math.max(margin, (height - panelH) / 2);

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

  const close = new Graphics();
  close.roundRect(panelX + panelW - 52, panelY + 12, 36, 32, 4).fill(0x3d5c49);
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
  closeLabel.y = panelY + 28;
  root.addChild(closeLabel);

  const title = new Text({
    text: options.headerText ?? card.name,
    style: {
      fill: "#f4e7c5",
      fontFamily: "Georgia, serif",
      fontSize: phone ? 18 : 20,
      fontWeight: "700",
      wordWrap: true,
      wordWrapWidth: panelW - 80,
    },
  });
  title.x = panelX + 16;
  title.y = panelY + 14;
  root.addChild(title);

  const face = await composeCard(card, cardW, onArtLoaded);
  face.x = panelX + (panelW - cardW) / 2;
  face.y = panelY + topChrome;
  face.eventMode = "static";
  face.on("pointertap", (event) => event.stopPropagation());
  root.addChild(face);

  if (showUtilityRow && onCopy) {
    const copyBtn = new Graphics();
    const copyY = face.y + cardH + 12;
    copyBtn.roundRect(panelX + 16, copyY, 120, 32, 4).fill(0x3d5c49);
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
    copyLabel.x = panelX + 34;
    copyLabel.y = copyY + 7;
    root.addChild(copyLabel);

    const hint = new Text({
      text: "Esc closes",
      style: { fill: "#8a9688", fontFamily: "Georgia, serif", fontSize: 12 },
    });
    hint.anchor.set(1, 0.5);
    hint.x = panelX + panelW - 16;
    hint.y = copyY + 16;
    root.addChild(hint);
  }

  return {
    root,
    plainText,
    dispose: () => {
      root.destroy({ children: true });
    },
  };
}
