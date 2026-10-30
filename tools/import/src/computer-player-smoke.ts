import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { catalogMap, phase2DuelDeck } from "@b5/card-catalog";
import { Engine, HeuristicAgent, LegalPassAgent, LegalRandomAgent, runSeatAgents } from "@b5/engine-kernel";
import type { DeckList, MatchCommand } from "@b5/rules-api";
import { DEFAULT_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";

const catalog = catalogMap();
const ruleset = "published-original-v1";

/** Resolve exact printing aliases, never substitute cards to hide a coverage gap. */
export function playablePrinting(id: string): string {
  let card = catalog.get(id);
  if (card?.coverageByRuleset[ruleset] === "normalized") {
    card = [...catalog.values()].find(entry => entry.id.startsWith("published.") && entry.printingIds.includes(id));
  }
  if (!card || card.coverageByRuleset[ruleset] !== "enabled") throw new Error(`Unsupported smoke deck printing: ${id}`);
  return card.id;
}

export function createComputerSmokeMatch(seed = 7): Engine {
  const library = JSON.parse(readFileSync(new URL("../../default-decks/seed.json", import.meta.url), "utf8"));
  const saved = library.decks.find((deck: { id: string }) => deck.id === "human-diplomacy");
  if (!saved) throw new Error("Human diplomacy deck is missing.");
  const humanDeck: DeckList = {
    factionRace: "Human",
    cards: saved.cards.map((entry: { printingId: number; count: number }) => ({ definitionId: playablePrinting(`owner:${entry.printingId}`), count: entry.count })),
  };
  const manifest = resolvePackages(DEFAULT_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "computer-smoke-local-catalog" });
  const engine = new Engine("computer-smoke", manifest, [
    { seatId: "human", factionId: "human-faction", race: "Human", designations: [], displayName: "Human curated deck" },
    { seatId: "narn", factionId: "narn-faction", race: "Narn", designations: [], displayName: "Narn synthetic test deck" },
  ], seed, { catalog });
  let serial = 0;
  const apply = (seat: string, kind: string, args: MatchCommand["args"] = {}) => {
    const result = engine.apply(seat, { matchId: engine.state.matchId, commandId: `setup-${++serial}`, expectedVersion: engine.project(seat).version, kind, args });
    if (!result.ok) throw new Error(result.error?.message ?? "Setup failed.");
  };
  const setups = [
    { seat: "human", deck: humanDeck, ambassador: playablePrinting(`owner:${saved.ambassador}`), opening: saved.opening.map((id: number) => playablePrinting(`owner:${id}`)) as string[] },
    { seat: "narn", deck: phase2DuelDeck("Narn"), ambassador: "fixture.narn.ambassador", opening: ["fixture.narn.diplomat", "fixture.narn.cruiser", "fixture.event.gain-one"] },
  ];
  // Preflight both decks before submitting either; setup choices use only each seat's projection.
  for (const setup of setups) {
    const problem = engine.validateDeck(setup.seat, setup.deck);
    if (problem) throw new Error(problem);
  }
  for (const setup of setups) {
    apply(setup.seat, "acknowledge");
    apply(setup.seat, "submitDeck", { deck: setup.deck });
  }
  for (const setup of setups) {
    const hand = engine.project(setup.seat).hand;
    const used = new Set<string>();
    const select = (id: string) => {
      const card = hand.find(card => card.definitionId === id && !used.has(card.viewRef));
      if (!card) throw new Error(`Opening printing ${id} is unavailable to ${setup.seat}.`);
      used.add(card.viewRef);
      return card.viewRef;
    };
    apply(setup.seat, "selectOpening", { ambassadorId: select(setup.ambassador), otherIds: setup.opening.map(select) });
  }
  return engine;
}

export async function runComputerSmoke(seed = 7, limit = 300, policy = "pass") {
  if (!["pass", "random", "heuristic"].includes(policy)) throw new Error("Policy must be pass, random or heuristic.");
  const engine = createComputerSmokeMatch(seed);
  const agent = (offset: number) => policy === "heuristic" ? new HeuristicAgent(catalog.values()) : policy === "random" ? new LegalRandomAgent(seed + offset) : new LegalPassAgent();
  const report = await runSeatAgents(engine, { human: agent(101), narn: new LegalPassAgent() }, { maxSteps: 1, deadlineMs: 1000 }, limit);
  const view = engine.project("human");
  return { ...report, seed, policy, turn: engine.state.turn, status: engine.state.status, winners: view.winners, factions: view.factions.map(faction => ({ seat: faction.seatId, influence: faction.influenceRating, power: faction.power })), decks: ["human-diplomacy", "synthetic-narn-starter"] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const seed = Number(process.argv[2] ?? 7);
  const limit = Number(process.argv[3] ?? 300);
  if (!Number.isInteger(seed)) throw new Error("Seed must be an integer.");
  console.log(JSON.stringify(await runComputerSmoke(seed, limit, process.argv[4] ?? "pass"), null, 2));
}
