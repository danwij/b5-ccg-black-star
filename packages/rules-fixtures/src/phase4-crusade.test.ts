import { describe, expect, it } from "vitest";
import { catalogMap, getCard, isEnabled, starterDeck } from "@b5/card-catalog";
import { Engine } from "@b5/engine-kernel";
import type { DeckList, FactionSetup } from "@b5/rules-api";
import { DECISIONS, PHASE4_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import { CRUSADE_EXPANSION } from "@b5/rules-variants";
import { HUMAN, NARN, command, must, play } from "./helpers";

describe("D04 Crusade setup resolution", () => {
  it("resolves D04 and reviews the crusade-expansion package", () => {
    const d04 = DECISIONS.find((decision) => decision.decisionId === "D04");
    expect(d04?.status).toBe("resolved");
    expect(d04?.selectedInterpretation).toBe("check-after-extraction-excluding-opening");
    expect(CRUSADE_EXPANSION.releaseStatus).toBe("reviewed");
    expect(isEnabled(getCard("published.a-crusade")!)).toBe(true);
    const manifest = resolvePackages(PHASE4_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
    expect(manifest.packages.some((pkg) => pkg.id === "crusade-expansion")).toBe(true);
  });

  it("CRU04 opening with A Crusade enforces 20 pile and 70 remaining deck (D04)", () => {
    const engine = crusadeEngine();
    const deck = crusadeDeck(100);
    must(command(engine, HUMAN, "acknowledge"));
    must(command(engine, NARN, "acknowledge"));
    must(command(engine, HUMAN, "submitDeck", { deck }));
    must(command(engine, NARN, "submitDeck", { deck: starterDeck("Narn") }));
    injectCrusadeAssets(engine, HUMAN, 20);
    const opening = pickOpening(engine, HUMAN);
    must(
      command(engine, HUMAN, "selectOpening", {
        ambassadorId: opening.ambassadorId,
        otherIds: opening.otherIds,
        crusadeId: opening.crusadeId,
      }),
    );
    expect(engine.state.crusadeOrder[HUMAN]?.length).toBeGreaterThanOrEqual(20);
    expect(engine.state.deckOrder[HUMAN]?.length).toBeGreaterThanOrEqual(70);
    expect(engine.state.crusadeHostId[HUMAN]).toBeTruthy();
    const host = engine.state.instances[engine.state.crusadeHostId[HUMAN]!];
    expect(host.zone).toBe("support");
    expect(engine.state.instances[opening.otherIds[0]].zone).toBe("hand");
  });

  it("CRU04 rejects a deck that cannot leave 70 after extraction", () => {
    const engine = crusadeEngine();
    const deck = crusadeDeck(50); // too small for 70 remaining after 20 pile + opening
    must(command(engine, HUMAN, "acknowledge"));
    must(command(engine, NARN, "acknowledge"));
    must(command(engine, HUMAN, "submitDeck", { deck }));
    must(command(engine, NARN, "submitDeck", { deck: starterDeck("Narn") }));
    injectCrusadeAssets(engine, HUMAN, 20);
    const opening = pickOpening(engine, HUMAN);
    const result = command(engine, HUMAN, "selectOpening", {
      ambassadorId: opening.ambassadorId,
      otherIds: opening.otherIds,
      crusadeId: opening.crusadeId,
    });
    expect(result.ok).toBe(false);
    expect(result.error?.message ?? "").toMatch(/70/);
  });

  it("CRU01 generic search uses the main deck, not the Crusade pile", () => {
    const engine = startCrusadeAction();
    const beforePile = [...(engine.state.crusadeOrder[HUMAN] ?? [])];
    let search = Object.values(engine.state.instances).find(
      (card) => card.ownerSeat === HUMAN && card.definitionId === "fixture.event.search" && card.zone === "hand",
    );
    if (!search) {
      search = Object.values(engine.state.instances).find(
        (card) => card.ownerSeat === HUMAN && card.definitionId === "fixture.event.search",
      );
      if (!search) throw new Error("search event missing");
      search.zone = "hand";
      search.faceDown = true;
    }
    engine.state.pending?.options.push({ id: `play:${search.id}`, label: "search" });
    must(play(engine, HUMAN, `play:${search.id}`));
    if (engine.state.pending?.resume.flow === "search") must(play(engine, HUMAN, "none"));
    expect(engine.state.crusadeOrder[HUMAN]).toEqual(beforePile);
    expect(Object.values(engine.state.instances).every((card) => card.zone !== "crusade" || beforePile.includes(card.id))).toBe(true);
  });

  it("CRU02 Techno-mage without Legacy boldface is not Crusade-pile eligible", () => {
    const trait = "Crusade";
    const mage = getCard("fixture.techno.mage")!;
    expect(mage.boldTraits.some((entry) => entry.toLowerCase() === trait.toLowerCase())).toBe(false);
    expect(mage.boldTraits).toContain("Techno-mage");
  });

  it("CRU03 empty Crusade pile draw does not forfeit as deck exhaustion", () => {
    const engine = startCrusadeAction();
    engine.state.crusadeOrder[HUMAN] = [];
    const hostId = engine.state.crusadeHostId[HUMAN]!;
    engine.state.pending?.options.push({ id: `crusade-draw:${hostId}`, label: "draw" });
    must(play(engine, HUMAN, `crusade-draw:${hostId}`));
    expect(engine.state.status).not.toBe("finished");
    expect(engine.state.instances[hostId].rotated).toBe(true);
    expect(engine.state.events.some((event) => event.summary.includes("empty"))).toBe(true);
  });
});

function crusadeEngine(): Engine {
  const setups: FactionSetup[] = [
    { seatId: HUMAN, race: "Human", factionId: "human-faction", designations: [], displayName: "Human" },
    { seatId: NARN, race: "Narn", factionId: "narn-faction", designations: [], displayName: "Narn" },
  ];
  const manifest = resolvePackages(PHASE4_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
  return new Engine("crusade-match", manifest, setups, 19, { catalog: catalogMap() });
}

function crusadeDeck(minimum: number): DeckList {
  const base = starterDeck("Human", Math.max(45, minimum - 2));
  const counts = new Map(base.cards.map((entry) => [entry.definitionId, entry.count]));
  counts.set("published.a-crusade", 1);
  counts.set("fixture.event.search", Math.max(counts.get("fixture.event.search") ?? 0, 1));
  counts.set("fixture.crusade.asset", Math.max(counts.get("fixture.crusade.asset") ?? 0, 1));
  let total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  const fillers = base.cards.map((entry) => entry.definitionId);
  let i = 0;
  while (total < minimum) {
    const id = fillers[i % fillers.length];
    const next = (counts.get(id) ?? 0) + 1;
    if (next <= 3) {
      counts.set(id, next);
      total += 1;
    }
    i += 1;
    if (i > 5000) throw new Error("could not fill crusade deck");
  }
  return {
    factionRace: "Human",
    cards: [...counts.entries()].map(([definitionId, count]) => ({ definitionId, count })),
  };
}

function injectCrusadeAssets(engine: Engine, seat: string, count: number): void {
  for (let i = 0; i < count; i += 1) {
    const id = `crusade-fill-${seat}-${i}`;
    engine.state.instances[id] = {
      id,
      definitionId: "fixture.crusade.asset",
      ownerSeat: seat,
      controllerSeat: seat,
      zone: "submitted",
      rotated: false,
      neutralized: false,
      neutralizedAtTurn: null,
      normalDamage: 0,
      severeDamage: 0,
      marks: {},
      entryGeneration: 1,
      secretKey: `c-${i}`,
      faceDown: true,
      attachedTo: null,
      leaderOf: null,
      sustainLeadership: false,
      continuous: [],
      printedDelta: {},
      zeroed: false,
      resolutionDouble: false,
      chaos: 0,
      suppressed: false,
      capturedFromSeat: null,
      captureMethod: null,
      controlUntilEotPriorSeat: null,
      temporaryUntilEndOfTurn: false,
      dustNeutralizeAtEot: false,
      dustStartedZeroPsi: false,
      storedInstanceIds: [],
      storedOnInstanceId: null,
      lastEntryMethod: null,
    };
  }
}

function pickOpening(engine: Engine, seat: string) {
  const owned = Object.values(engine.state.instances).filter((card) => card.ownerSeat === seat && card.zone === "submitted");
  const ambassador = owned.find((card) => card.definitionId === "fixture.human.ambassador")!;
  const crusade = owned.find((card) => card.definitionId === "published.a-crusade")!;
  const character = owned.find((card) => card.definitionId === "fixture.human.diplomat")!;
  const fleet = owned.find((card) => card.definitionId === "fixture.human.cruiser")!;
  const event = owned.find((card) => card.definitionId === "fixture.event.gain-one" || card.definitionId === "fixture.event.search")!;
  return { ambassadorId: ambassador.id, crusadeId: crusade.id, otherIds: [character.id, fleet.id, event.id] };
}

function startCrusadeAction(): Engine {
  const engine = crusadeEngine();
  const deck = crusadeDeck(100);
  must(command(engine, HUMAN, "acknowledge"));
  must(command(engine, NARN, "acknowledge"));
  must(command(engine, HUMAN, "submitDeck", { deck }));
  must(command(engine, NARN, "submitDeck", { deck: starterDeck("Narn") }));
  injectCrusadeAssets(engine, HUMAN, 20);
  const opening = pickOpening(engine, HUMAN);
  must(
    command(engine, HUMAN, "selectOpening", {
      ambassadorId: opening.ambassadorId,
      otherIds: opening.otherIds,
      crusadeId: opening.crusadeId,
    }),
  );
  // Narn opening so the match starts
  const narnOwned = Object.values(engine.state.instances).filter((card) => card.ownerSeat === NARN && card.zone === "submitted");
  const nAmb = narnOwned.find((card) => card.definitionId === "fixture.narn.ambassador")!;
  const nChar = narnOwned.find((card) => card.definitionId === "fixture.narn.diplomat")!;
  const nFleet = narnOwned.find((card) => card.definitionId === "fixture.narn.cruiser")!;
  const nEvent = narnOwned.find((card) => card.definitionId === "fixture.event.gain-one")!;
  must(
    command(engine, NARN, "selectOpening", {
      ambassadorId: nAmb.id,
      otherIds: [nChar.id, nFleet.id, nEvent.id],
    }),
  );
  must(command(engine, HUMAN, "setPreference", { autoDeclineOptional: true }));
  must(command(engine, NARN, "setPreference", { autoDeclineOptional: true }));
  while (engine.state.phase === "conflict" && engine.state.pending?.options.some((option) => option.id === "decline")) {
    must(play(engine, engine.state.pending.chooserSeat, "decline"));
  }
  // Ensure search event in hand for CRU01
  const search = Object.values(engine.state.instances).find(
    (card) => card.ownerSeat === HUMAN && card.definitionId === "fixture.event.search",
  );
  if (search && search.zone === "deck") {
    search.zone = "hand";
    search.faceDown = true;
  }
  return engine;
}
