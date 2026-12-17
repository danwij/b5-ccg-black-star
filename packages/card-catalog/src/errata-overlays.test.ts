import { expect, it } from "vitest";
import { ERRATA_OVERLAYS } from "./errata-overlays";
import { OWNER_POOL } from "./owner-pool-catalog";

// Rulings belong in the rulings viewer, never in the text on the card face.
it.each(ERRATA_OVERLAYS)("$expectedName shows only its printed text", ({ printingId, effectiveText }) => {
  const printed = OWNER_POOL.find(card => card.id === `owner:${printingId}`)!.printedText;
  expect(effectiveText).toBe(printed.replace(/\s+/g, " ").trim());
});
