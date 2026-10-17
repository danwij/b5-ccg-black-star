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

function flavorForBody(
  bodyFontSize: number,
  minBody: number,
  maxBody: number,
  minFlavor: number,
  maxFlavor: number,
): number {
  if (maxBody <= minBody) return maxFlavor;
  const t = (bodyFontSize - minBody) / (maxBody - minBody);
  return minFlavor + t * (maxFlavor - minFlavor);
}

/**
 * Pick the largest body/flavor sizes that fit the text area.
 * Grows above the old fixed preferred size when short text leaves empty room.
 */
export function fitCardTextSizes(
  blocks: CardTextBlocks,
  maxWidth: number,
  maxHeight: number,
  preferredBody = 12,
  preferredFlavor = 11,
  minBody = 7,
  minFlavor = 6.5,
  maxBody = 16,
  maxFlavor = 14.5,
): FittedCardTextSizes {
  const hasText = Boolean(blocks.boldText.trim() || blocks.rulesText.trim() || blocks.flavorText.trim());
  if (!hasText) {
    return {
      bodyFontSize: preferredBody,
      flavorFontSize: preferredFlavor,
      bodyLineHeight: preferredBody * 1.25,
      flavorLineHeight: preferredFlavor * 1.2,
      gapAfterBody: 6,
      totalHeight: 0,
      fits: true,
    };
  }

  let lo = minBody;
  let hi = maxBody;
  let bodyFontSize = minBody;
  let flavorFontSize = minFlavor;
  let totalHeight = measureCardTextHeight(blocks, maxWidth, bodyFontSize, flavorFontSize, 6);

  // Largest size that still fits (binary search on body; flavor tracks the same band).
  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2;
    const midFlavor = flavorForBody(mid, minBody, maxBody, minFlavor, maxFlavor);
    const height = measureCardTextHeight(blocks, maxWidth, mid, midFlavor, 6);
    if (height <= maxHeight) {
      bodyFontSize = mid;
      flavorFontSize = midFlavor;
      totalHeight = height;
      lo = mid;
    } else {
      hi = mid;
    }
    if (hi - lo < 0.25) break;
  }

  // If even the minimum overflows, clamp and report.
  if (totalHeight > maxHeight + 0.5 && bodyFontSize <= minBody + 0.01) {
    bodyFontSize = minBody;
    flavorFontSize = minFlavor;
    totalHeight = measureCardTextHeight(blocks, maxWidth, bodyFontSize, flavorFontSize, 6);
  }

  const fits = totalHeight <= maxHeight + 0.5;
  return {
    bodyFontSize: Math.round(bodyFontSize * 10) / 10,
    flavorFontSize: Math.round(flavorFontSize * 10) / 10,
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
