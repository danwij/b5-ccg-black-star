import type { OwnerCardFace } from "@b5/card-catalog/face";

const MARKS = [
  ["conspiracy", "Conspiracy"],
  ["destiny", "Destiny"],
  ["doom", "Doom"],
  ["strife", "Strife"],
  ["shadow", "Shadow"],
  ["vorlon", "Vorlon"],
] as const;

export function cardMarks(marks: OwnerCardFace["marks"]) {
  return MARKS.flatMap(([mark, label]) => {
    const count = marks?.[mark] ?? 0;
    return count > 0 ? [{ label, file: `${mark}.png`, count }] : [];
  });
}
