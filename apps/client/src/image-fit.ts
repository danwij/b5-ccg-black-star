/** Contain the whole image without changing its natural proportions. */
export function containImage(width: number, height: number, box: {x: number; y: number; w: number; h: number}) {
  if (width <= 0 || height <= 0) return {x: box.x, y: box.y, w: 0, h: 0};
  const scale = Math.min(box.w / width, box.h / height), w = width * scale, h = height * scale;
  return {x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h};
}
