/// <reference types="vite/client" />
import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { PublicCard } from "@b5/rules-api";

const portraits = import.meta.glob<string>("./ambassadors/*.webp", {
  eager: true, import: "default", query: "?url&no-inline",
});

function portraitKey(name: string): string {
  return name.normalize("NFD").replace(/\p{Mark}/gu, "").toLowerCase()
    .replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

const titleFallbacks = new Map([
  ["emperor_mollari_ii", "emperor_mollari_ii_old"],
  ["ambassador_cotto_replace", "ambassador_cotto_rep"],
  ["ambassador_cotto_starting", "ambassador_cotto"],
]);

export function ambassadorIconUrl(
  card: Pick<PublicCard, "hidden" | "name" | "definitionId"> | undefined,
  catalog: readonly Pick<OwnerCardFace, "id" | "definitionIds" | "name" | "imageFile">[],
): string | null {
  if (!card || card.hidden) return null;
  let title = card.name && portraitKey(card.name);
  // These replacement printings share a title but have different artwork.
  const id = card.definitionId;
  if (id && (!title || title === "emperor_mollari_ii" || title === "ambassador_cotto")) {
    const printing = catalog.find(face => face.id === id || face.definitionIds?.includes(id));
    if (printing?.imageFile) {
      const art = portraitKey(printing.imageFile.replace(/\.[^.]+$/, ""));
      const url = portraits[`./ambassadors/${art}.webp`];
      if (url) return url;
    }
    title ??= printing && portraitKey(printing.name);
  }
  if (!title) return null;
  return portraits[`./ambassadors/${titleFallbacks.get(title) ?? title}.webp`] ?? null;
}
