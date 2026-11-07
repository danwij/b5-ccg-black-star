import { resolveContextualDeck } from "@b5/protocol";
import { realpathSync as cliRealpath } from "node:fs";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { recordGame } from "./game-recording";
import { catalogMap, phase2DuelDeck } from "@b5/card-catalog";
import { Engine, HeuristicAgent, NativePlanningAgent, LegalPassAgent, LegalRandomAgent, runSeatAgents } from "@b5/engine-kernel";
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

export interface ComputerMatchOptions { opponentDeckId?: string; reverseSeats?: boolean }

export function createComputerSmokeMatch(seed = 7, options: ComputerMatchOptions = {}): Engine {
  const library = JSON.parse(readFileSync(new URL("../../default-decks/seed.json", import.meta.url), "utf8"));
  const load = (id: string, opponentRaces: string[]) => {
    const original = library.decks.find((deck: { id: string }) => deck.id === id);
    const saved = original ? resolveContextualDeck(original, opponentRaces) : undefined;
    if (!saved) throw new Error(`Unknown curated deck: ${id}`);
    const deck: DeckList = { factionRace: saved.race, cards: saved.cards.map((entry: { printingId: number; count: number }) => ({ definitionId: playablePrinting(`owner:${entry.printingId}`), count: entry.count })) };
    return { saved, deck, secondaryAmbassador: saved.secondaryAmbassador ? playablePrinting(`owner:${saved.secondaryAmbassador}`) : undefined, ambassador: playablePrinting(`owner:${saved.ambassador}`), opening: saved.opening.map((id: number) => playablePrinting(`owner:${id}`)) as string[] };
  };
  const opponentRace = library.decks.find((deck: { id: string }) => deck.id === options.opponentDeckId)?.race ?? "Narn";
  const human = load("human-diplomacy", [opponentRace]), opponent = options.opponentDeckId ? load(options.opponentDeckId, [human.saved.race]) : undefined;
  // Conversion decks use their ordinary opening; the agent must convert through legal play.
  const packages = [...new Set<string>([...DEFAULT_SELECTION, ...human.saved.requiredPackages, ...(opponent?.saved.requiredPackages ?? [])])];
  const manifest = resolvePackages(packages, PRODUCT_REGISTRY, { cardSemanticsHash: "computer-smoke-local-catalog" });
  const factions = [
    { seatId: "human", factionId: "human-faction", race: human.saved.race, designations: human.saved.designations, displayName: human.saved.title },
    { seatId: "narn", factionId: "narn-faction", race: opponent?.saved.race ?? "Narn", designations: opponent?.saved.designations ?? [], displayName: opponent?.saved.title ?? "Narn synthetic test deck" },
  ];
  if (options.reverseSeats) factions.reverse();
  const engine = new Engine("computer-smoke", manifest, factions, seed, { catalog });
  recordGame(engine, { source: "evaluation", seed, seats: factions.map(seat => ({ seatId: seat.seatId,
    controller: "computer", deckName: seat.displayName })) });
  let serial = 0;
  const apply = (seat: string, kind: string, args: MatchCommand["args"] = {}) => {
    const result = engine.apply(seat, { matchId: engine.state.matchId, commandId: `setup-${++serial}`, expectedVersion: engine.project(seat).version, kind, args });
    if (!result.ok) throw new Error(result.error?.message ?? "Setup failed.");
  };
  const setups = [
    { seat: "human", ...human },
    { seat: "narn", ...(opponent ?? { deck: phase2DuelDeck("Narn"), secondaryAmbassador: undefined, ambassador: "fixture.narn.ambassador", opening: ["fixture.narn.diplomat", "fixture.narn.cruiser", "fixture.event.gain-one"] }) },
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
    apply(setup.seat, "selectOpening", { ambassadorId: select(setup.ambassador), otherIds: setup.opening.map(select), ...(setup.secondaryAmbassador ? { secondaryAmbassadorId: select(setup.secondaryAmbassador) } : {}) });
  }
  return engine;
}

export async function runComputerSmoke(seed = 7, limit = 300, policy = "pass", opponentPolicy = "pass", options: ComputerMatchOptions = {}) {
  if (![policy, opponentPolicy].every(value => ["pass", "random", "heuristic", "native"].includes(value))) throw new Error("Policy must be pass, random, heuristic or native.");
  const engine = createComputerSmokeMatch(seed, options);
  const agent = (policy: string, offset: number) => policy === "native" ? new NativePlanningAgent(catalog.values()) : policy === "heuristic" ? new HeuristicAgent(catalog.values()) : policy === "random" ? new LegalRandomAgent(seed + offset) : new LegalPassAgent();
  const report = await runSeatAgents(engine, { human: agent(policy, 101), narn: agent(opponentPolicy, 202) }, { maxSteps: policy === "native" || opponentPolicy === "native" ? 8 : 1, deadlineMs: 1000 }, limit);
  const view = engine.project("human");
  return { ...report, seed, policy, opponentPolicy, turn: engine.state.turn, status: engine.state.status, winners: view.winners, factions: view.factions.map(faction => ({ seat: faction.seatId, influence: faction.influenceRating, power: faction.power })), decks: ["human-diplomacy", options.opponentDeckId ?? "synthetic-narn-starter"], seatOrder: engine.state.factions.map(faction => faction.seatId) };
}

if (process.argv[1] && cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))) {
  const seed = Number(process.argv[2] ?? 7);
  const limit = Number(process.argv[3] ?? 300);
  if (!Number.isInteger(seed)) throw new Error("Seed must be an integer.");
  console.log(JSON.stringify(await runComputerSmoke(seed, limit, process.argv[4] ?? "pass", process.argv[5] ?? "pass"), null, 2));
}
