import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { loadOwnerCards } from "./owner-collection";
import { ERRATA_OVERLAYS } from "./errata-overlays";
import { buildTriageReport } from "./mechanism-triage";
import { buildOwnerPool } from "./owner-pool";

describe("mechanism triage", () => {
  it("classifies all owner cards and fully maps the pool", () => {
    const root = join(process.cwd());
    const faces = loadOwnerCards(join(root, "data.sqlite"), join(root, "card_images"));
    const report = buildTriageReport(faces, new Set(ERRATA_OVERLAYS.map((o) => o.printingId)));
    expect(report.ownerCards).toBe(1729);
    expect(report.entries).toHaveLength(1729);
    expect(Object.keys(report.bucketCounts).length).toBeGreaterThan(5);
    const pool = buildOwnerPool(faces);
    expect(pool.fullyMapped).toBe(true);
    expect(pool.enabledCount + pool.blockedCount + pool.overlayLinkedCount).toBe(1729);
  });
});
