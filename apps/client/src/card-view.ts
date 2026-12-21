import { MeasuredCardTextCache } from "./card-measured-text-fit";
import {cardCopyrightLine} from "./card-copyright";
import { Assets, CanvasTextMetrics, Container, Graphics, Sprite, Text } from "pixi.js";
import {
  ABILITY_STACK,
  abilitySlotY,
  ART_WINDOW,
  CARD_FRAME_HEIGHT,
  CARD_FRAME_WIDTH,
  COST_ANCHOR,
  TEXT_AREA,
  TYPE_BAR,
  type AbilityKind,
  type OwnerCardFace,
} from "@b5/card-catalog/face";
import { abilityValueFontSize, abilityValuePosition } from "./ability-value";
import { fitCardTextSizes } from "./card-text-fit";
import { cardTextOutlineStroke, type CardTextOutline } from "./card-text-outline";
import { readableFrameTexture, type CardTextTexture } from "./card-text-texture";
import { displayedAbilities } from "./card-abilities";
import type { MatchCardFace } from "./public-card-face";
import { getCardTextOutline } from "./card-text-outline";
import { getCardTextTexture } from "./card-text-texture";
import { cardTextStrikes } from "./card-text-strike";
import { pawnOverlay } from "./pawn-overlay";
import { protectionBadge, PAWN_SEAL_OFFSET_WITH_PROTECTION } from "./damage-protection";
import { cardMarks } from "./card-marks";
import { cardMarkRow } from "./card-mark-row";
import { BADGE, cardSkin, getCardStyle, type CardStyle } from "./card-style";

const measuredTextFits = new MeasuredCardTextCache();
// Web fonts completing or failing can change real metrics even for identical text.
if (typeof document !== "undefined" && document.fonts?.addEventListener) {
  document.fonts.addEventListener("loadingdone", () => measuredTextFits.clear());
  document.fonts.addEventListener("loadingerror", () => measuredTextFits.clear());
}

const ABILITY_ICONS = [
  ["diplomacy", "diplomacy.png"],
  ["intrigue", "intrigue.png"],
  ["psi", "psi.png"],
  ["military", "military.png"],
  ["leadership", "leadership.png"],
] as const;
/** The printed badges' own colours, for the flat badge a repainted card draws in their place. */
const ABILITY_TONES: Record<AbilityKind, number> = { diplomacy: 0x2d7b38, intrigue: 0x1e4d79, psi: 0x713673, military: 0x8b311e, leadership: 0x894727 };

let inkContext: CanvasRenderingContext2D | null | undefined;
/**
 * How far down to move a text anchored at its middle so that its drawn glyphs, not its line box, are centred.
 * A line box leaves room for descenders that digits and capitals do not have, by an amount that differs per typeface.
 */
function inkCentreShift(text: Text): number {
  try {
    inkContext ??= document.createElement("canvas").getContext("2d");
    if (!inkContext) return 0;
    const style = text.style, font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize}px ${style.fontFamily}`;
    inkContext.font = font;
    const glyphs = inkContext.measureText(text.text), line = CanvasTextMetrics.measureFont(font);
    const shift = (glyphs.actualBoundingBoxAscent - glyphs.actualBoundingBoxDescent) / 2 - (line.ascent - line.descent) / 2;
    return Number.isFinite(shift) ? shift : 0;
  } catch { return 0; } // No canvas to measure with: the line box's middle is close.
}

async function loadSprite(url: string): Promise<Sprite | null> {
  try {
    const texture = await Assets.load(url);
    return new Sprite(texture);
  } catch {
    return null;
  }
}

function typeLine(card: OwnerCardFace): string {
  if (card.race) return `${card.race} ${card.primaryType}`;
  return card.subtype ? `${card.primaryType} ${card.subtype}` : card.primaryType;
}

export type ComposeCardOptions = {
  /** Wait until artwork succeeds or fails before returning. Existing callers keep progressive loading. */
  awaitArtwork?: boolean;
  textOutline?: CardTextOutline;
  textTexture?: CardTextTexture;
  /** The card look; defaults to the player's setting. */
  style?: CardStyle;
};

/**
 * Build a card face from in-memory card info + shared `/assets/graphics` chrome.
 * `card_images` artwork is fetched only when this face is composed, and attached
 * asynchronously so search/result scrolling never bulk-loads every portrait.
 * Pass `options.awaitArtwork` when the caller needs the portrait in the returned tree.
 */
export async function composeCard(
  card: MatchCardFace,
  width: number,
  onArtLoaded?: () => void,
  options?: ComposeCardOptions,
): Promise<Container> {
  // Compose every face at the table preview's resolution before scaling it for its view.
  if (width !== 768) {
    const face = await composeCard(card, 768, onArtLoaded, options);
    face.scale.set(width / 768);
    return face;
  }
  const scale = width / CARD_FRAME_WIDTH;
  const height = CARD_FRAME_HEIGHT * scale;
  const root = new Container();
  const showCost = card.printedCost !== null && card.printedCost !== 0;

  const abilities = displayedAbilities(card.primaryType, card.abilities, card.damageReadout);
  const abilityJobs = ABILITY_ICONS.filter(([ability]) => {
    const value = abilities[ability as AbilityKind];
    return value !== undefined && value !== null;
  });
  const marks = cardMarks(card.marks);
  const skin = cardSkin(options?.style ?? getCardStyle(), card.frameFile);
  const plate = skin?.plate(width, height, scale);

  // Shared chrome only — not card_images/.
  const [frame, quote, costIcon, abilityIcons, markIcons] = await Promise.all([
    skin ? Promise.resolve(null) : loadSprite(`/assets/graphics/${card.frameFile}`),
    loadSprite("/assets/graphics/quote.png"),
    showCost ? loadSprite("/assets/graphics/cost.png") : Promise.resolve(null),
    skin ? Promise.resolve([]) : Promise.all(abilityJobs.map(([, file]) => loadSprite(`/assets/graphics/${file}`))),
    Promise.all(marks.map(({ file }) => loadSprite(`/assets/graphics/${file}`))),
  ]);

  if (plate) root.addChild(plate);
  // Added before the picture arrives; the picture is slotted in under it.
  const overlay = skin?.overlay?.(width, height, scale);
  if (overlay) root.addChild(overlay);
  if (frame) {
    frame.texture = readableFrameTexture(frame.texture, options?.textTexture ?? getCardTextTexture());
    frame.width = width;
    frame.height = height;
    root.addChild(frame);
  }

  if (card.imageFile) {
    const artUrl = `/assets/cards/${encodeURIComponent(card.imageFile)}`;
    const attachArt = async (): Promise<void> => {
      const art = await loadSprite(artUrl);
      if (!art || root.destroyed) return;
      const box = skin?.art ?? ART_WINDOW;
      // The printed window has the picture's own shape; any other is filled by cropping, never by stretching.
      const fill = skin?.art ? Math.max(box.width * scale / art.texture.width, box.height * scale / art.texture.height) : null;
      art.width = fill ? art.texture.width * fill : box.width * scale;
      art.height = fill ? art.texture.height * fill : box.height * scale;
      art.x = box.x * scale + (box.width * scale - art.width) / 2;
      art.y = box.y * scale + (box.height * scale - art.height) / 2;
      const mask = new Graphics();
      mask.rect(box.x * scale, box.y * scale, box.width * scale, box.height * scale).fill(0xffffff);
      art.mask = mask;
      // Sit above the frame fill but under name/type/text overlays.
      const insertAt = (plate ?? frame)?.parent === root ? 1 : 0;
      root.addChildAt(mask, insertAt);
      root.addChildAt(art, insertAt + 1);
      onArtLoaded?.();
    };
    if (options?.awaitArtwork) await attachArt();
    else void attachArt();
  }

  if (card.primaryType === "Character" && (card.pawnTokens ?? 0) > 0) root.addChild(pawnOverlay(scale,card.damageProtection?PAWN_SEAL_OFFSET_WITH_PROTECTION:0));
  if(card.damageProtection)root.addChild(protectionBadge(card.damageProtection,scale));
  if (card.unityTokens !== undefined) {
    const badge = new Container();
    badge.label = `Unity tokens: ${card.unityTokens}`;
    badge.eventMode = "none";
    badge.scale.set(scale);
    badge.position.set((ART_WINDOW.x + 10) * scale, (ART_WINDOW.y + 10) * scale);
    const count = new Text({
      text: String(card.unityTokens),
      style: { fill: "#fff6db", fontFamily: "Arial", fontSize: 23, fontWeight: "700" },
    });
    count.anchor.set(0, 0.5);
    count.position.set(54, 21);
    const emblem = new Graphics()
      .roundRect(0, 0, 66 + count.width, 42, 21).fill(0x102533).stroke({ color: 0xf2d590, width: 2 })
      .circle(20, 21, 9).stroke({ color: 0xf2d590, width: 3 })
      .circle(32, 21, 9).stroke({ color: 0xf2d590, width: 3 });
    badge.addChild(emblem, count);
    root.addChild(badge);
  }

  const name = new Text({
    text: card.name,
    style: {
      fill: skin?.name.fill ?? "#111111",
      fontFamily: skin?.name.fontFamily ?? "Arial, Helvetica, sans-serif",
      ...(skin?.name.stroke ? { stroke: { ...skin.name.stroke, width: skin.name.stroke.width * scale } } : {}),
      fontSize: Math.max(13, 17 * scale),
      fontWeight: "700",
      align: "center",
      wordWrap: true,
      wordWrapWidth: width - 36 * scale,
    },
  });
  name.anchor.set(0.5, 0.5);
  name.x = width / 2;
  name.y = 28 * scale;
  root.addChild(name);

  abilityJobs.forEach(([ability], index) => {
    const value = abilities[ability as AbilityKind];
    const icon = abilityIcons[index];
    if (value === undefined || value === null || (!icon && !skin)) return;
    const impaired = card.damageReadout?.abilities.find((entry) => entry.ability === ability);
    const reduced = impaired !== undefined && impaired.current < impaired.beforeDamage;
    const y = abilitySlotY(ability as AbilityKind, card.primaryType) * scale;
    const iconW = ABILITY_STACK.width * scale;
    const iconH = ABILITY_STACK.height * scale;
    const valueStyle = (fontSize: number) => ({
      fill: !reduced ? "#ffffff" : value === 0 ? "#ffb4a2" : "#ffe08a", fontSize, fontWeight: "700" as const,
      fontFamily: skin ? skin.body.fontFamily : "Arial Black, Arial, Helvetica, sans-serif",
    });
    if (skin) {
      const x = ABILITY_STACK.x * scale, tone = ABILITY_TONES[ability as AbilityKind], centreY = y + BADGE.centreY * scale;
      root.addChild(skin.badge(tone, x, y, scale));
      const at = skin.badgeLayout ?? { letterX: BADGE.letterX, letterY: 0, letterSize: 20, valueX: BADGE.valueX, valueSize: 23 };
      const ink = (text: string, size: number, fill: string, centreX: number, down = 0) => {
        const label = new Text({ text, style: { fill, fontFamily: skin.badgeFont, fontSize: size * scale, fontWeight: "700" } });
        label.anchor.set(0.5, 0.5); label.position.set(x + centreX * scale, centreY + down * scale + inkCentreShift(label));
        root.addChild(label);
      };
      ink(ability[0].toUpperCase(), at.letterSize, "#ffffff", at.letterX, at.letterY);
      ink(String(value), String(value).length > 1 ? at.valueSize * 0.83 : at.valueSize, valueStyle(0).fill, at.valueX);
      return;
    }
    if (!icon) return;
    icon.x = ABILITY_STACK.x * scale;
    icon.y = y;
    icon.width = iconW;
    icon.height = iconH;
    root.addChild(icon);
    const fontSize = Math.max(10, abilityValueFontSize(value, iconW, iconH));
    const label = new Text({
      text: String(value),
      style: {
        fill: !reduced ? "#ffffff" : value === 0 ? "#ffb4a2" : "#ffe08a",
        fontFamily: "Arial Black, Arial, Helvetica, sans-serif",
        fontSize,
        fontWeight: "700",
        letterSpacing: String(value).length > 1 ? -0.5 * scale : 0,
        stroke: { color: "#000000", width: Math.max(1.5, 2.25 * scale), join: "round" },
      },
    });
    label.anchor.set(0.5, 0.5);
    const pos = abilityValuePosition(icon.x, y, iconW, iconH);
    label.x = pos.x;
    label.y = pos.y;
    root.addChild(label);
  });

  if (quote) {
    quote.width = 22 * scale;
    quote.height = 22 * scale;
    quote.x = 14 * scale;
    quote.y = (TYPE_BAR.y + 3) * scale;
    root.addChild(quote);
  }

  const type = new Text({
    // A repaint has no frame artwork to say the type, so its type line is as large as its band allows.
    text: skin ? typeLine(card).toUpperCase() : typeLine(card),
    style: {
      ...(skin ? { letterSpacing: 1.5 * scale } : {}),
      fill: skin?.type.fill ?? "#ffffff",
      fontFamily: skin?.type.fontFamily ?? "Arial, Helvetica, sans-serif",
      fontStyle: skin?.type.fontStyle ?? "normal",
      fontSize: Math.max(11, (skin ? 19 : 13) * scale),
      fontWeight: "700",
      align: "center",
    },
  });
  if (skin) type.scale.set(Math.min(1, (width - 60 * scale) / type.width)); // a long type line shrinks to stay on the band
  type.anchor.set(0.5, 0.5);
  type.x = width / 2;
  type.y = (TYPE_BAR.y + TYPE_BAR.height / 2) * scale;
  root.addChild(type);

  const textMaxWidth = TEXT_AREA.width * scale;
  const textMaxHeight = (TEXT_AREA.bottom - TEXT_AREA.y) * scale;
  const fitted = fitCardTextSizes(
    { boldText: card.boldText, rulesText: card.rulesText, flavorText: card.flavorText },
    TEXT_AREA.width,
    TEXT_AREA.bottom - TEXT_AREA.y,
  );

  const textLayer = new Container();
  const textMask = new Graphics();
  textMask.rect(TEXT_AREA.x * scale, TEXT_AREA.y * scale, textMaxWidth, textMaxHeight).fill(0xffffff);
  textLayer.mask = textMask;
  root.addChild(textMask);
  root.addChild(textLayer);

  const boldNode = card.boldText.trim()
    ? new Text({
        text: card.boldText.trim(),
        style: {
          fill: skin?.body.fill ?? "#111111",
          fontFamily: skin?.body.fontFamily ?? "Arial, Helvetica, sans-serif",
          fontSize: 12,
          fontWeight: "700",
          align: "center",
          wordWrap: true,
          wordWrapWidth: textMaxWidth,
        },
      })
    : null;
  const rulesNode = card.rulesText.trim()
    ? new Text({
        text: card.rulesText.trim(),
        style: {
          fill: skin?.body.fill ?? "#111111",
          fontFamily: skin?.body.fontFamily ?? "Arial, Helvetica, sans-serif",
          fontSize: 12,
          align: "center",
          wordWrap: true,
          wordWrapWidth: textMaxWidth,
        },
      })
    : null;
  const flavorNode = card.flavorText.trim()
    ? new Text({
        text: card.flavorText.trim(),
        style: {
          fill: skin?.flavor.fill ?? "#222222",
          fontFamily: skin?.flavor.fontFamily ?? "Georgia, Times New Roman, serif",
          fontSize: 11,
          fontStyle: "italic",
          align: "center",
          wordWrap: true,
          wordWrapWidth: textMaxWidth,
        },
      })
    : null;

  let bodyFont = Math.max(6, fitted.bodyFontSize * scale);
  let flavorFont = Math.max(5.5, fitted.flavorFontSize * scale);
  const minBody = 6 * scale;
  const minFlavor = 5.5 * scale;
  const maxBody = 16 * scale;
  const maxFlavor = 14.5 * scale;

  const layoutText = (): number => {
    let textY = TEXT_AREA.y * scale;
    if (boldNode) {
      boldNode.style.fontSize = bodyFont;
      boldNode.style.lineHeight = bodyFont * 1.25;
      boldNode.anchor.set(0.5, 0);
      boldNode.x = width / 2;
      boldNode.y = textY;
      textY += boldNode.height + 4 * scale;
    }
    if (rulesNode) {
      rulesNode.style.fontSize = bodyFont;
      rulesNode.style.lineHeight = bodyFont * 1.25;
      rulesNode.anchor.set(0.5, 0);
      rulesNode.x = width / 2;
      rulesNode.y = textY;
      textY += rulesNode.height + fitted.gapAfterBody * scale;
    }
    if (flavorNode) {
      flavorNode.style.fontSize = flavorFont;
      flavorNode.style.lineHeight = flavorFont * 1.2;
      flavorNode.anchor.set(0.5, 0);
      flavorNode.x = width / 2;
      flavorNode.y = textY;
      textY += flavorNode.height;
    }
    return textY - TEXT_AREA.y * scale;
  };

  measuredTextFits.fit(
    JSON.stringify([card.boldText, card.rulesText, card.flavorText, textMaxWidth,
      skin?.body.fontFamily ?? "Arial, Helvetica, sans-serif", skin?.flavor.fontFamily ?? "Georgia, Times New Roman, serif"]),
    { body: bodyFont, flavor: flavorFont, minBody, minFlavor, maxBody, maxFlavor, scale, height: textMaxHeight },
    (body, flavor) => { bodyFont = body; flavorFont = flavor; return layoutText(); },
  );

  if (boldNode) textLayer.addChild(boldNode);
  if (rulesNode) textLayer.addChild(rulesNode);
  if (flavorNode) textLayer.addChild(flavorNode);

  // Apply after fitting so the halo never changes font sizes or line spacing.
  const outline = skin ? null : cardTextOutlineStroke(scale, options?.textOutline ?? getCardTextOutline()); // the halo is tuned for the printed frames
  if (outline) {
    for (const node of [name, boldNode, rulesNode, flavorNode]) {
      if (node) {
        node.style.stroke = outline;
        node.style.padding = Math.ceil(outline.width);
      }
    }
  }

  // R1 Boldface: bold traits cannot be blanked. Strike only the effect text.
  if(card.textBlanked && rulesNode)textLayer.addChildAt(cardTextStrikes(rulesNode,[card.blankedRulesText??card.rulesText]),0);

  if (marks.length || card.chaosTokens) root.addChild(cardMarkRow(marks, markIcons, card.chaosTokens, scale, Boolean(skin)));

  if (showCost) {
    if (costIcon) {
      costIcon.width = 32 * scale;
      costIcon.height = 44 * scale;
      costIcon.anchor.set(0.5, 0.5);
      costIcon.x = COST_ANCHOR.x * scale;
      costIcon.y = COST_ANCHOR.y * scale;
      root.addChild(costIcon);
    }
    // Printed cost is a dark digit on the orange seal — light halo keeps it readable.
    // Number size is independent of the seal sprite so the digit stays readable.
    const cost = new Text({
      text: String(card.printedCost),
      style: {
        fill: "#140e08",
        fontFamily: "Arial Black, Arial, Helvetica, sans-serif",
        fontSize: Math.max(15, 20 * scale),
        fontWeight: "700",
        stroke: { color: "#ffe7a8", width: Math.max(2.5, 3.25 * scale), join: "round" },
      },
    });
    cost.anchor.set(0.5, 0.5);
    cost.x = COST_ANCHOR.x * scale;
    cost.y = COST_ANCHOR.y * scale;
    root.addChild(cost);
  }

  const copyrightText=cardCopyrightLine(card);
  if(copyrightText){const copyright=new Text({text:copyrightText,style:{fontFamily:"Arial",fontSize:7*scale,fill:"#f0ece1",stroke:{color:"#18201f",width:0.75*scale}}});copyright.label="card-copyright";copyright.anchor.set(0.5,1);copyright.x=CARD_FRAME_WIDTH*scale/2;copyright.y=(CARD_FRAME_HEIGHT-3)*scale;root.addChild(copyright);}

  return root;
}
