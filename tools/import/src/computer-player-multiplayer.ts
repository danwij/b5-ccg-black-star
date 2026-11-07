import { resolveContextualDeck } from "@b5/protocol";
import { realpathSync as cliRealpath } from "node:fs";
import { readFileSync } from "node:fs";
import { recordGame } from "./game-recording";
import { catalogMap } from "@b5/card-catalog";
import { Engine, HeuristicAgent, runSeatAgents } from "@b5/engine-kernel";
import type { DeckList, MatchCommand } from "@b5/rules-api";
import { DEFAULT_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import { playablePrinting } from "./computer-player-smoke";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const catalog = catalogMap();
export interface MultiplayerCase { seed: number; decks: string[]; rotation: number }
// The full table retains the exact curated Narn list. Never substitute cards for missing coverage.
export const MULTIPLAYER_LINEUP = ["human-diplomacy", "minbari-fleets", "centauri-shadows",
  "non-aligned-coalition", "psi-corps-control", "human-home-politics", "minbari-home-warriors",
  "centauri-home-intrigue", "narn-home-peace", "non-aligned-coalition", "narn-war"];
export function multiplayerCases(seeds = [271, 277], counts = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]): MultiplayerCase[] {
  if (!seeds.length || seeds.some(seed => !Number.isInteger(seed)) || new Set(seeds).size !== seeds.length ||
      !counts.length || counts.some(count => !Number.isInteger(count) || count < 2 || count > 11) || new Set(counts).size !== counts.length)
    throw new Error("Use distinct integer seeds and player counts from 2 through 11.");
  return counts.flatMap(count => seeds.flatMap(seed => [false, true].flatMap(drakh => {
    const decks = MULTIPLAYER_LINEUP.slice(0, count);
    if (drakh) decks[count >= 3 ? 2 : 1] = "drakh-pawns";
    return decks.map((_, rotation) => ({seed, decks: [...decks], rotation}));
  })));
}
export function createMultiplayerMatch(spec: MultiplayerCase): Engine {
  if (!Number.isInteger(spec.seed) || spec.decks.length < 2 || spec.decks.length > 11 ||
      !Number.isInteger(spec.rotation) || spec.rotation < 0 || spec.rotation >= spec.decks.length)
    throw new Error("Invalid multiplayer seed, lineup or rotation.");
  const library = JSON.parse(readFileSync(new URL("../../default-decks/seed.json", import.meta.url), "utf8"));
  const load = (id: string, opponentRaces: string[]) => {
    const original = library.decks.find((deck: { id: string }) => deck.id === id);
    const saved = original ? resolveContextualDeck(original, opponentRaces) : undefined;
    if (!saved) throw new Error(`Unknown curated deck: ${id}`);
    const deck: DeckList = { factionRace: saved.race, cards: saved.cards.map((entry: { printingId: number; count: number }) => ({ definitionId: playablePrinting(`owner:${entry.printingId}`), count: entry.count })) };
    return { saved, deck, secondaryAmbassador: saved.secondaryAmbassador ? playablePrinting(`owner:${saved.secondaryAmbassador}`) : undefined, ambassador: playablePrinting(`owner:${saved.ambassador}`), opening: saved.opening.map((id: number) => playablePrinting(`owner:${id}`)) as string[] };
  };

  const setups = spec.decks.map((id, index) => ({seat: `seat-${index + 1}`, ...load(id, spec.decks.filter((_, other) => other !== index).map(other => library.decks.find((d: { id: string }) => d.id === other)?.race ?? ""))}));
  const packages = [...new Set<string>([...DEFAULT_SELECTION, ...setups.flatMap(setup => setup.saved.requiredPackages)])];
  const manifest = resolvePackages(packages, PRODUCT_REGISTRY, {cardSemanticsHash: "computer-multiplayer-local-catalog"});
  const ordered = [...setups.slice(spec.rotation), ...setups.slice(0, spec.rotation)];
  const factions = ordered.map(setup => ({seatId: setup.seat, factionId: `${setup.seat}-faction`,
    race: setup.saved.race, designations: setup.saved.designations, displayName: setup.saved.title}));
  const engine = new Engine("computer-multiplayer", manifest, factions, spec.seed, {catalog});
  recordGame(engine, { source: "evaluation", seed: spec.seed, seats: factions.map(seat => ({ seatId: seat.seatId,
    controller: "computer", deckName: seat.displayName })) });
  let serial = 0;
  const apply = (seat: string, kind: string, args: MatchCommand["args"] = {}) => {
    const result = engine.apply(seat, { matchId: engine.state.matchId, commandId: `setup-${++serial}`, expectedVersion: engine.project(seat).version, kind, args });
    if (!result.ok) throw new Error(result.error?.message ?? "Setup failed.");
  };
  // Preflight every deck before submitting any; setup choices use only each seat's projection.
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
export interface MultiplayerProgress { commands: number; rejected: number; turn: number; elapsedMs: number }
export async function runMultiplayerCase(spec: MultiplayerCase, limit = 100, onProgress?: (value: MultiplayerProgress) => void) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("Use a positive decision limit.");
  let engine: Engine;
  try { engine = createMultiplayerMatch(spec); }
  catch (error) { return {spec, status: "blocked-setup", error: String(error)}; }
  const trace = createHash("sha256");
  let rejected = 0, commands = 0;
  const started = performance.now();
  const checkpoint = () => onProgress?.({commands, rejected, turn: engine.state.turn, elapsedMs: performance.now() - started});
  checkpoint();
  const apply = engine.apply.bind(engine);
  engine.apply = (seat, command) => {
    const result = apply(seat, command);
    if (!result.ok) rejected++;
    trace.update(JSON.stringify({seat, command, ok: result.ok}));
    commands++;
    if (commands % 25 === 0) checkpoint();
    return result;
  };
  const agents = Object.fromEntries(engine.state.factions.map(f => [f.seatId, new HeuristicAgent(catalog.values())]));
  try {
    const run = await runSeatAgents(engine, agents, {maxSteps: 1, deadlineMs: 1000}, limit);
    return {spec, status: run.reason, run, rejected, elapsedMs: performance.now() - started,
      commandHash: trace.digest("hex"), stateHash: createHash("sha256").update(JSON.stringify(engine.state)).digest("hex"),
      seatOrder: engine.state.factions.map(f => f.seatId), winners: engine.project("seat-1").winners,
      factions: engine.state.factions.map(f => ({seat: f.seatId, race: f.race, drakh: f.drakh, designations: f.designations}))};
  } catch (error) { return {spec, status: "failed", rejected, error: String(error)}; }
}
if (process.argv[1] && cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))) {
  if (process.argv[2] === "--worker") {
    const result = await runMultiplayerCase(JSON.parse(process.argv[3]), Number(process.argv[4]), value => process.send?.({kind: "progress", value}));
    if (!process.send) throw new Error("Multiplayer worker needs an IPC parent.");
    process.send({kind: "result", value: result}, () => process.disconnect());
  } else {
  // One bounded match per invocation. The full matrix is opt-in for external supervision.
  const count = Number(process.argv[2] ?? 3), seed = Number(process.argv[3] ?? 271);
  const cases = multiplayerCases([seed], [count]);
  const result = await runMultiplayerCase(cases[0], Number(process.argv[4] ?? 100));
  console.log(JSON.stringify(result, null, 2));
  if (result.status === "failed" || result.status === "blocked-setup" || result.rejected) process.exitCode = 1;
}
}
