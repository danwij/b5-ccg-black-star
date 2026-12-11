import { catalogMap } from "@b5/card-catalog";
import { resolveLabCard } from "@b5/card-catalog/mechanic";
import { Engine } from "@b5/engine-kernel";
import { PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import type { CardPlacementPreview, VisualPlacementRequest } from "@b5/rules-api";

const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "visual-placement" });
const engine = new Engine("visual-placement", manifest, [], 1, { catalog: catalogMap(), lab: true });

/** Public catalog/visual state only. No match, session or persistence is consulted. */
export function visualPlacement(body: unknown): CardPlacementPreview {
  const request = body as VisualPlacementRequest;
  if (!request || typeof request.sourceId !== "string" || !Array.isArray(request.cards) || request.cards.length > 64)
    throw new Error("Invalid visual table.");
  const ids = new Set<string>();
  const cards = request.cards.map(entry => {
    if (!entry || typeof entry.id !== "string" || ids.has(entry.id) || typeof entry.definitionId !== "string" ||
        !["player", "opponent"].includes(entry.seat) || !["hand", "table"].includes(entry.zone) ||
        (entry.attachedTo !== undefined && typeof entry.attachedTo !== "string")) throw new Error("Invalid visual card.");
    ids.add(entry.id);
    const { playable, requested } = resolveLabCard(entry.definitionId);
    return { id: entry.id, definitionId: (playable ?? requested)?.id ?? entry.definitionId,
      seat: entry.seat, zone: entry.zone, ambassador: entry.ambassador === true, attachedTo: entry.attachedTo };
  });
  const input = { sourceId: request.sourceId, cards };
  return engine.previewVisualPlacement(input);
}
