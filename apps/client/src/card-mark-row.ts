import { Container, Graphics, Sprite, Text, Texture } from "pixi.js";
import { COST_ANCHOR, MARK_ANCHOR } from "@b5/card-catalog/face";
import type { cardMarks } from "./card-marks";
import { chaosSymbol, chaosSymbolLayout } from "./chaos-symbol";

const MARK_STEP = 30;
const COUNTED_MARK_STEP = 41;
const MARK_SIZE = 28;
const MARK_ROW_END = COST_ANCHOR.x - 22;
/** The centred copyright line starts here; a row this long rises above it. */
const COPYRIGHT_LEFT = 160;
const COPYRIGHT_LIFT = 10;

function markCountBadge(total: number, scale: number): Container {
  const badge = new Container();
  const text = new Text({ text: `×${total}`, style: {
    fontFamily: "Arial, sans-serif", fontSize: 15 * scale, fontWeight: "700", fill: "#fff6dc",
  } });
  text.anchor.set(0.5);
  if (text.width > 32 * scale) text.width = 32 * scale;
  const width = Math.max(22 * scale, text.width + 8 * scale);
  const height = 17 * scale;
  const background = new Graphics().roundRect(-width, 0, width, height, 4 * scale)
    .fill(0x24201c).stroke({ color: 0xe6c897, width: scale });
  text.position.set(-width / 2, height / 2);
  badge.addChild(background, text);
  return badge;
}

const paleTextures = new WeakMap<Texture, Texture>();
/** The mark's shape in one pale tone. Painted once here: the table's canvas renderer ignores filters, and a tint cannot lighten black. */
function paleTexture(texture: Texture): Texture {
  let pale = paleTextures.get(texture);
  if (!pale) {
    const canvas = document.createElement("canvas"), context = canvas.getContext("2d");
    if (!context) return texture;
    canvas.width = texture.source.pixelWidth; canvas.height = texture.source.pixelHeight;
    context.drawImage(texture.source.resource as CanvasImageSource, 0, 0);
    context.globalCompositeOperation = "source-in";
    context.fillStyle = "#ede0c7";
    context.fillRect(0, 0, canvas.width, canvas.height);
    pale = Texture.from(canvas);
    paleTextures.set(texture, pale);
  }
  return pale;
}

/** The marks are dark prints made for a light card: on a dark card each gets a thin light edge in its own shape. */
function lightEdge(icon: Sprite, scale: number): Container {
  const edge = new Container(), pale = paleTexture(icon.texture), reach = 1.5 * scale;
  for (let turn = 0; turn < 8; turn++) {
    const copy = new Sprite(pale);
    copy.width = icon.width; copy.height = icon.height;
    copy.position.set(icon.x + Math.cos(turn * Math.PI / 4) * reach, icon.y + Math.sin(turn * Math.PI / 4) * reach);
    edge.addChild(copy);
  }
  return edge;
}

export function cardMarkRow(marks: ReturnType<typeof cardMarks>, icons: (Sprite | null)[], chaosTokens: number | undefined, scale: number, backed = false): Container {
  const row = new Container();
  row.eventMode = "none";
  const markY = MARK_ANCHOR.y - MARK_SIZE / 2;
  let markX = MARK_ANCHOR.x;
  const addMarkBadge = (total: number) => {
    const badge = markCountBadge(total, scale);
    badge.position.set((markX + COUNTED_MARK_STEP - 2) * scale, (markY + 14) * scale);
    row.addChild(badge);
  };
  for (const [index, icon] of icons.entries()) {
    if (!icon) continue;
    const { label, count } = marks[index];
    icon.label = `${label} mark ×${count}`;
    icon.width = MARK_SIZE * scale;
    icon.height = MARK_SIZE * scale;
    icon.position.set(markX * scale, markY * scale);
    if (backed) row.addChild(lightEdge(icon, scale));
    row.addChild(icon);
    if (count > 1) addMarkBadge(count);
    markX += count > 1 ? COUNTED_MARK_STEP : MARK_STEP;
  }
  const chaos = chaosSymbolLayout(chaosTokens, Math.floor((MARK_ROW_END - markX) / MARK_STEP));
  for (let index = 0; index < chaos.copies; index++) {
    const icon = chaosSymbol(MARK_SIZE * scale);
    icon.position.set(markX * scale, markY * scale);
    row.addChild(icon);
    if (chaos.total !== undefined) addMarkBadge(chaos.total);
    markX += MARK_STEP;
  }
  if (markX > COPYRIGHT_LEFT) row.y = -COPYRIGHT_LIFT * scale;
  return row;
}
