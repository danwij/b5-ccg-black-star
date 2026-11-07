import { coverageReport, ERRATA_OVERLAYS, PUBLISHED_BLOCKED, PUBLISHED_ENABLED, OWNER_POOL } from "@b5/card-catalog";
import { loadOwnerCards } from "@b5/card-catalog/owner";
import { join } from "node:path";

const owner = loadOwnerCards(join(process.cwd(), "data.sqlite"), join(process.cwd(), "card_images"));
const report = coverageReport();
const withArt = owner.filter((card) => card.imageFile).length;
const overlayPrintingIds = new Set(ERRATA_OVERLAYS.map((overlay) => overlay.printingId));
const ownerLinked = owner.filter((card) => overlayPrintingIds.has(card.printingId));

console.log(
  JSON.stringify(
    {
      ...report,
      ownerCards: owner.length,
      ownerWithArt: withArt,
      ownerEnabledFaces: owner.filter((card) => card.enabled).length,
      ownerLinkedToOverlays: ownerLinked.length,
      ownerPoolDefinitions: OWNER_POOL.length,
      publishedSeedEnabled: PUBLISHED_ENABLED.length,
      publishedSeedBlocked: PUBLISHED_BLOCKED.length,
      triageHint: "Run: npx tsx tools/import/src/triage.ts",
    },
    null,
    2,
  ),
);
