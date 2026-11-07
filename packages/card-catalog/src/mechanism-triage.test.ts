import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { loadOwnerCards } from "./owner-collection";
import { ERRATA_OVERLAYS } from "./errata-overlays";
import { buildTriageReport } from "./mechanism-triage";
import { buildOwnerPool } from "./owner-pool";

describe("mechanism triage", () => {
  it("Nightwatch Agent keeps its exact behavior when Nightwatch moves into the bold field",()=>{
    const face=loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images")).find(card=>card.id==="owner:998")!;
    const text="Rotate and discard this character to reverse a change in Human unrest that occurred since your last action.";
    for(const split of[false,true]){const pool=buildOwnerPool([{...face,boldText:split?"Nightwatch.":"",rulesText:split?text:`Nightwatch. ${text}`}]);const card=pool.definitions.find(card=>card.id==="owner:998")!;expect(card.coverageByRuleset["published-original-v1"]).toBe("enabled");expect(card.behaviorRefsByRuleset["published-original-v1"]).toBe("character.nightwatch-reverse-human-unrest");if(split)expect(card.boldTraits).toContain("Nightwatch.");}
  });
  it("Nightwatch Agent split-field guard rejects changed effect text",()=>{
    const face=loadOwnerCards(join(process.cwd(),"data.sqlite"),join(process.cwd(),"card_images")).find(card=>card.id==="owner:998")!;
    const pool=buildOwnerPool([{...face,boldText:"Nightwatch.",rulesText:"Rotate and discard this character to reverse a change in Narn unrest that occurred since your last action."}]);expect(pool.definitions.find(card=>card.id==="owner:998")!.coverageByRuleset["published-original-v1"]).toBe("blocked");
  });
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
