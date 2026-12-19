import { describe, expect, it } from "vitest";
import { catalogMap, starterDeck } from "@b5/card-catalog";
import { coverageReport, getCard, isEnabled } from "@b5/card-catalog";
import { TEST_DECK_MINIMUM_60 } from "@b5/formats";
import { CompositionError, DECISIONS, PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import { ENGINE_EDITION, testVictoryPackage } from "@b5/rules-variants";
import { HUMAN, NARN, cards, command, factionOf, must, newEngine, play, productManifest, startAction } from "./helpers";
import { captureFixture } from "../../../tools/kernel-parity/fixture";

describe("phase 0 contracts", () => {
  it("records D01-D13 and the original profile", () => {
    expect(DECISIONS.map((decision) => decision.decisionId)).toEqual(["D01", "D02", "D03", "D04", "D05", "D06", "D07", "D08", "D09", "D10", "D11", "D12", "D13"]);
    expect(DECISIONS.find((decision) => decision.decisionId === "D03")?.selectedInterpretation).toBe("intrigue");
    expect(DECISIONS.find((decision) => decision.decisionId === "D04")?.status).toBe("resolved");
    expect(DECISIONS.find((decision) => decision.decisionId === "D04")?.selectedInterpretation).toBe(
      "check-after-extraction-excluding-opening",
    );
    const manifest = productManifest();
    expect(manifest.rulesetId).toBe("published-original-v1");
    expect(manifest.deckMinimum).toBe(45);
    expect(manifest.victoryPower).toBe(20);
  });

  it("rejects unsourced and conflicting packages", () => {
    expect(() => resolvePackages(["engine-edition", "original-constructed", "sample-card-pool"], PRODUCT_REGISTRY)).toThrow(CompositionError);
    expect(ENGINE_EDITION.releaseStatus).toBe("unavailable");
    expect(() => resolvePackages(["published-original-v1", "original-constructed", "sample-card-pool", "crusade-expansion"], PRODUCT_REGISTRY)).not.toThrow();
    expect(resolvePackages(["published-original-v1", "original-constructed", "sample-card-pool", "crusade-expansion"], PRODUCT_REGISTRY).packages.some((pkg) => pkg.id === "crusade-expansion")).toBe(true);
    const registry = [...PRODUCT_REGISTRY, testVictoryPackage(20), testVictoryPackage(30), TEST_DECK_MINIMUM_60];
    expect(() =>
      resolvePackages(["published-original-v1", "original-constructed", "sample-card-pool", "test-victory-20", "test-victory-30"], registry, { allowNonProduct: true }),
    ).toThrow(/both replace/i);
    const race = resolvePackages([...PHASE3_SELECTION, "race-teams"], PRODUCT_REGISTRY);
    expect([race.mechanismOwners.victories, race.victoryPower, race.majorMargin]).toEqual(["race-teams", 40, 20]);
    const sixty = resolvePackages(["published-original-v1", "test-format-deck-60", "sample-card-pool"], registry, { allowNonProduct: true });
    expect(sixty.deckMinimum).toBe(60);
  });

  it("claims fullPublishedPool once every owner printing is mapped", () => {
    const report = coverageReport();
    expect(report.fullPublishedPool).toBe(true);
    expect(isEnabled(getCard("published.a-crusade")!)).toBe(true);
    expect(isEnabled(getCard("published.not-meant-to-be")!)).toBe(true);
    expect(isEnabled(getCard("published.non-aligned-agent")!)).toBe(true);
    expect(report.enabled.length).toBeGreaterThan(0);
    expect(report.statement).toMatch(/fullPublishedPool is true|every printing/i);
  });
});

describe("setup and economy", () => {
  it("SET01 rejects 44 and accepts 45", () => {
    const engine = newEngine();
    must(command(engine, HUMAN, "acknowledge"));
    const short = starterDeck("Human", 45);
    short.cards = short.cards.map((entry) => ({ ...entry }));
    const diplomat = short.cards.find((entry) => entry.definitionId === "fixture.human.diplomat");
    if (!diplomat || diplomat.count < 2) throw new Error("deck shape");
    diplomat.count -= 1;
    expect(command(engine, HUMAN, "submitDeck", { deck: short }).ok).toBe(false);
    expect(command(engine, HUMAN, "submitDeck", { deck: starterDeck("Human") }).ok).toBe(true);
  });

  it("SET05 starts in the Conflict round before any Ready round", () => {
    const engine = startAction();
    expect(engine.state.turn).toBe(1);
    expect(engine.state.readyRounds).toBe(0);
    expect(engine.state.phase).toBe("action");
    expect(engine.state.initiative[0]).toBe(HUMAN);
  });

  it("ECO01 applying three leaves rating unchanged", () => {
    const engine = startAction({ humanThird: "fixture.event.spend-three" });
    const event = cards(engine.state, HUMAN, "fixture.event.spend-three", "hand")[0];
    must(play(engine, HUMAN, `play:${event.id}`));
    const seat = factionOf(engine, HUMAN);
    expect(seat.influenceRating).toBe(4);
    expect(seat.appliedInfluence).toBe(3);
  });

  it("ECO02 a gain raises rating without erasing applied influence", () => {
    const engine = startAction();
    const trace = captureFixture("ECO02 build and influence gain", engine, catalogMap());
    must(play(engine, HUMAN, "build", trace?.apply));
    expect(factionOf(engine, HUMAN).influenceRating).toBe(5);
    expect(factionOf(engine, HUMAN).appliedInfluence).toBe(3);
    const event = cards(engine.state, NARN, "fixture.event.gain-one", "hand")[0];
    must(play(engine, NARN, `play:${event.id}`, trace?.apply));
    expect(factionOf(engine, NARN).influenceRating).toBe(5);
    expect(factionOf(engine, NARN).appliedInfluence).toBe(0);
    trace?.save();
  });
});
