/** Average glyph width as a fraction of font size for wrapped measurement. */
const CHAR_WIDTH = 0.52;

export interface CardTextBlocks {
  boldText: string;
  rulesText: string;
  flavorText: string;
}

export interface FittedCardTextSizes {
  bodyFontSize: number;
  flavorFontSize: number;
  bodyLineHeight: number;
  flavorLineHeight: number;
  gapAfterBody: number;
  totalHeight: number;
  fits: boolean;
}

export function wrapLineCount(text: string, maxWidth: number, fontSize: number): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const avg = Math.max(1, fontSize * CHAR_WIDTH);
  const maxChars = Math.max(1, Math.floor(maxWidth / avg));
  let lines = 0;
  for (const paragraph of trimmed.split(/\n+/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines += 1;
      continue;
    }
    let remaining = maxChars;
    lines += 1;
    for (const word of words) {
      const needed = word.length + (remaining === maxChars ? 0 : 1);
      if (needed > remaining) {
        lines += 1;
        remaining = maxChars - word.length;
      } else {
        remaining -= needed;
      }
    }
  }
  return lines;
}

export function measureCardTextHeight(
  blocks: CardTextBlocks,
  maxWidth: number,
  bodyFontSize: number,
  flavorFontSize: number,
  gapAfterBody: number,
): number {
  const body = [blocks.boldText, blocks.rulesText].filter((part) => part.trim()).join("\n\n");
  const bodyLines = wrapLineCount(body, maxWidth, bodyFontSize);
  const flavorLines = wrapLineCount(blocks.flavorText, maxWidth, flavorFontSize);
  const bodyHeight = bodyLines * bodyFontSize * 1.25;
  const flavorHeight = flavorLines * flavorFontSize * 1.2;
  const gap = bodyLines > 0 && flavorLines > 0 ? gapAfterBody : 0;
  return bodyHeight + gap + flavorHeight;
}

export function fitCardTextSizes(
  blocks: CardTextBlocks,
  maxWidth: number,
  maxHeight: number,
  preferredBody = 12,
  preferredFlavor = 11,
  minBody = 7,
  minFlavor = 6.5,
): FittedCardTextSizes {
  let bodyFontSize = preferredBody;
  let flavorFontSize = preferredFlavor;
  let totalHeight = measureCardTextHeight(blocks, maxWidth, bodyFontSize, flavorFontSize, 8);
  while (totalHeight > maxHeight && (bodyFontSize > minBody || flavorFontSize > minFlavor)) {
    if (bodyFontSize > minBody) bodyFontSize = Math.max(minBody, bodyFontSize - 0.5);
    if (flavorFontSize > minFlavor) flavorFontSize = Math.max(minFlavor, flavorFontSize - 0.4);
    totalHeight = measureCardTextHeight(blocks, maxWidth, bodyFontSize, flavorFontSize, 6);
  }
  const fits = totalHeight <= maxHeight + 0.5;
  return {
    bodyFontSize,
    flavorFontSize,
    bodyLineHeight: bodyFontSize * 1.25,
    flavorLineHeight: flavorFontSize * 1.2,
    gapAfterBody: 6,
    totalHeight,
    fits,
  };
}

export function formatCardPlainText(blocks: CardTextBlocks & { name: string; typeLine: string }): string {
  const parts = [blocks.name, blocks.typeLine];
  if (blocks.boldText.trim()) parts.push(blocks.boldText.trim());
  if (blocks.rulesText.trim()) parts.push(blocks.rulesText.trim());
  if (blocks.flavorText.trim()) parts.push(blocks.flavorText.trim());
  return parts.join("\n\n");
}
