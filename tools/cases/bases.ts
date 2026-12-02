// Base boards for case files: each is a fixture setup run once and stored as a snapshot
// (packages/rules-fixtures/cases/bases/<name>.json). Translators reference bases by name; only the
// vocabulary owner adds one here, then runs `npm run cases:bases`.
import { readFileSync } from "node:fs";
import { catalogMap, starterDeck } from "@b5/card-catalog";
import { Engine } from "@b5/engine-kernel";
import type { DeckList, FactionSetup } from "@b5/rules-api";
import { DEFAULT_SELECTION, PHASE3_SELECTION, PHASE4_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import { HUMAN, LEAGUE, NARN, command, must, newEngine, newPhase3Engine, play, productManifest, startAction } from "../../packages/rules-fixtures/src/helpers";
import { feintSetup } from "../../packages/rules-fixtures/src/tactics-feint-fixtures";
import { serviceSetup } from "../../packages/rules-fixtures/src/ongoing-twenty-fixtures";
import { monitoredSetup } from "../../packages/rules-fixtures/src/monitored-deal-native-fixtures";
import { paymentsCopySetup } from "../../packages/rules-fixtures/src/final-payments-copy-fixtures";
import { zathrasSetup } from "../../packages/rules-fixtures/src/zathras-five-fixtures";
import { createComputerSmokeMatch } from "../import/src/computer-player-smoke";
import { createMultiplayerMatch } from "../import/src/computer-player-multiplayer";

/** What a builder hands back: the engine, plus objects whose IDs become the base's bindings. */
export type Built = { engine: Engine; bind?: Record<string, unknown>; foreign?: boolean };

/** Fixture setups return a bag of fields; strings and things with an `id` or `seatId` become bindings. */
const bag = (s: Record<string, unknown>): Built => ({ engine: s.engine as Engine, bind: s });

/** heuristic-council-agendas' `table(count)`: a 4- or 5-seat council table past its openings. */
function councilTable(count: number): Built {
  const races = ["Human", "Narn", "Minbari", "Centauri", "Vorlon"].slice(0, count);
  const seats = races.map((race, i) => ({ seatId: i === 0 ? HUMAN : i === 1 ? NARN : `extra-${i}`, race, factionId: `faction-${i}`, designations: [], displayName: race })) as FactionSetup[];
  const e = new Engine("council-table", productManifest(), seats, 13, { catalog: catalogMap() });
  for (const seat of seats) { must(command(e, seat.seatId, "acknowledge")); must(command(e, seat.seatId, "submitDeck", { deck: starterDeck(seat.race) })); }
  for (const seat of seats) {
    const hand = e.project(seat.seatId).hand, prefix = `fixture.${seat.race.toLowerCase()}`;
    const ref = (id: string) => hand.find(c => c.definitionId === id)!.viewRef;
    must(command(e, seat.seatId, "selectOpening", { ambassadorId: ref(`${prefix}.ambassador`), otherIds: [ref(`${prefix}.diplomat`), ref(`${prefix}.cruiser`), ref("fixture.event.gain-one")] }));
  }
  for (const seat of seats) must(command(e, seat.seatId, "setPreference", { autoDeclineOptional: true }));
  while (e.state.phase === "conflict" && e.state.pending?.options.some(o => o.id === "decline")) must(play(e, e.state.pending.chooserSeat, "decline"));
  return { engine: e };
}

/** Two saved default decks opened against each other, as the *-completion-opening tests build them. */
function deckOpening(matchId: string, deckIds: string[], reverse: boolean): Built {
  const library = JSON.parse(readFileSync(new URL("../default-decks/seed.json", import.meta.url), "utf8")) as { decks: Array<Record<string, unknown>> };
  const catalog = catalogMap();
  const saved = deckIds.map(id => library.decks.find(deck => deck.id === id)!);
  const seats = saved.map((deck, index) => ({ seatId: `seat-${index}`, factionId: `faction-${index}`, race: deck.race, designations: deck.designations, displayName: deck.title })) as FactionSetup[];
  if (reverse) seats.reverse();
  const required = saved.flatMap(deck => deck.requiredPackages as string[]);
  const manifest = resolvePackages([...new Set<string>([...DEFAULT_SELECTION, ...required])], PRODUCT_REGISTRY, { cardSemanticsHash: matchId });
  const engine = new Engine(matchId, manifest, seats, 27, { catalog });
  const resolve = (n: number) => {
    const id = `owner:${n}`;
    if (catalog.get(id)!.coverageByRuleset["published-original-v1"] === "enabled") return id;
    return [...catalog.values()].find(card => card.id.startsWith("published.") && card.printingIds.includes(id))!.id;
  };
  const decks: Record<string, DeckList> = {};
  for (const [index, deck] of saved.entries()) {
    decks[`deck${index}`] = { factionRace: deck.race as string, cards: (deck.cards as Array<{ printingId: number; count: number }>).map(entry => ({ definitionId: resolve(entry.printingId), count: entry.count })) };
  }
  return { engine, bind: decks };
}

function labInstallEngine(lab: boolean): Engine {
  const seats: FactionSetup[] = [
    { seatId: "seat-1", race: "Human", factionId: "human-seat-1", designations: [], displayName: "Human" },
    { seatId: "seat-2", race: "Narn", factionId: "narn-seat-2", designations: [], displayName: "Narn" },
  ];
  return new Engine("lab-match", resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" }), seats, 11, { catalog: catalogMap(), lab });
}

export const BASES: Record<string, () => Built> = {
  "new/human-narn": () => ({ engine: newEngine() }),
  // blanked-attachment-combat-audit.test.ts: a module-level startAction() seed, restored into a fresh
  // engine (no seats, seed 1) per test. The seed's commands ran outside the test, so they stay foreign.
  "action/human-narn-seed": () => {
    const seed = startAction();
    const catalog = (seed as unknown as { deps: { catalog: Map<string, unknown> } }).deps.catalog;
    return { engine: new Engine(seed.state.matchId, seed.state.manifest, [], 1, { catalog } as never, seed.snapshot()), foreign: true };
  },
  "action/human-narn": () => ({ engine: startAction() }),
  "action/human-narn-spend-three": () => ({ engine: startAction({ humanThird: "fixture.event.spend-three" }) }),
  "phase3/human-home-narn-league": () => ({
    engine: newPhase3Engine([
      { seatId: HUMAN, race: "Human", factionId: "human-faction", designations: ["home-faction"], displayName: "Human" },
      { seatId: NARN, race: "Narn", factionId: "narn-faction", designations: [], displayName: "Narn" },
      { seatId: LEAGUE, race: "Non-Aligned", factionId: "na-faction", designations: [], displayName: "League" },
    ]),
  }),
  "psi-deck-opening/forward": () => deckOpening("psi-deck-opening", ["psi-corps-control", "human-diplomacy"], false),
  "psi-deck-opening/reverse": () => deckOpening("psi-deck-opening", ["psi-corps-control", "human-diplomacy"], true),
  "drakh-deck-opening/forward": () => deckOpening("drakh-deck-opening", ["drakh-pawns", "human-diplomacy"], false),
  "drakh-deck-opening/reverse": () => deckOpening("drakh-deck-opening", ["drakh-pawns", "human-diplomacy"], true),
  "near-ready-decks/forward": () => deckOpening("near-ready-decks", ["narn-home-peace", "non-aligned-coalition"], false),
  "near-ready-decks/reverse": () => deckOpening("near-ready-decks", ["narn-home-peace", "non-aligned-coalition"], true),
  "narn-final-deck-opening/forward": () => deckOpening("narn-final-deck-opening", ["narn-war", "human-diplomacy"], false),
  "narn-final-deck-opening/reverse": () => deckOpening("narn-final-deck-opening", ["narn-war", "human-diplomacy"], true),
  "war-deck-opening/forward": () => deckOpening("war-deck-opening", ["minbari-fleets", "human-diplomacy"], false),
  "war-deck-opening/reverse": () => deckOpening("war-deck-opening", ["minbari-fleets", "human-diplomacy"], true),
  // phase4-crusade.test.ts's crusadeEngine(): PHASE4_SELECTION, Human and Narn seats, seed 19, no decks submitted yet.
  "council/table-4": () => councilTable(4),
  "council/table-5": () => councilTable(5),
  "crusade/human-narn-seed-19": () => ({
    engine: new Engine("crusade-match", resolvePackages(PHASE4_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" }), [
      { seatId: HUMAN, race: "Human", factionId: "human-faction", designations: [], displayName: "Human" },
      { seatId: NARN, race: "Narn", factionId: "narn-faction", designations: [], displayName: "Narn" },
    ], 19, { catalog: catalogMap() }),
  }),
  // conflict-declaration-marks.test.ts: the multiplayer match builder, seed 1103.
  "multiplayer/four-seat-war-2002": () => ({ engine: createMultiplayerMatch({ seed: 2002, decks: ["human-diplomacy", "minbari-fleets", "narn-war", "centauri-shadows"], rotation: 2 }) }),
  "multiplayer/human-diplomacy-narn-war-2002": () => ({ engine: createMultiplayerMatch({ seed: 2002, decks: ["human-diplomacy", "narn-war"], rotation: 0 }) }),
  "multiplayer/human-diplomacy-centauri-shadows-1103": () => ({ engine: createMultiplayerMatch({ seed: 1103, decks: ["human-diplomacy", "centauri-shadows"], rotation: 0 }) }),
  // lab-install.test.ts: PHASE3_SELECTION, seats seat-1 (Human) and seat-2 (Narn), seed 11, the lab off or on.
  "lab-install/human-narn": () => ({ engine: labInstallEngine(false) }),
  "lab-install/human-narn-lab": () => ({ engine: labInstallEngine(true) }),
  "service/feint": () => bag(feintSetup() as unknown as Record<string, unknown>),
  "service/owner-275": () => bag(serviceSetup("owner:275") as unknown as Record<string, unknown>),
  "monitored/owner-240": () => bag(monitoredSetup("owner:240", paymentsCopySetup("owner:240")) as unknown as Record<string, unknown>),
  // The computer-player smoke match: Clark's saved Narn Home Faction deck against human-home-politics.
  "computer-smoke/human-home-politics-23": () => ({ engine: createComputerSmokeMatch(23, { opponentDeckId: "human-home-politics" }) }),
  "computer-smoke/human-home-politics-23-reversed": () => ({ engine: createComputerSmokeMatch(23, { opponentDeckId: "human-home-politics", reverseSeats: true }) }),
  // clark-home.test.ts's own table: default selection, Human and Narn seats without designations, seed 23.
  "clark-setup/human-narn": () => ({
    engine: new Engine("clark-setup", resolvePackages(DEFAULT_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "test" }), [
      { seatId: "human", factionId: "h", race: "Human", designations: [], displayName: "Human" },
      { seatId: "narn", factionId: "n", race: "Narn", designations: [], displayName: "Narn" },
    ], 23, { catalog: catalogMap() }),
  }),
  // phase4-zathras-five.test.ts's mechanic lab: zathrasSetup's catalog with owner:1725 enabled, a fresh lab engine.
  "zathras-lab/human-narn": () => {
    const s = zathrasSetup();
    s.catalog.set("owner:1725", { ...s.catalog.get("owner:1725")!, coverageByRuleset: { "published-original-v1": "enabled" } });
    return { engine: new Engine("zathras-lab", s.engine.state.manifest, [
      { seatId: HUMAN, race: "Human", factionId: "human", displayName: "Human", designations: [] },
      { seatId: NARN, race: "Narn", factionId: "narn", displayName: "Narn", designations: [] },
    ], 1, { catalog: s.catalog, lab: true }) };
  },
  "monitored/owner-1128": () => bag(monitoredSetup("owner:1128", paymentsCopySetup("owner:1128")) as unknown as Record<string, unknown>),
};

/** The bindings a base exports: strings as they are, instances by `id`, factions by `seatId`, other plain JSON as is. */
export function bindingsOf(bind: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(bind ?? {})) {
    if (key === "engine" || key === "catalog" || typeof value === "function") continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") out[key] = value;
    else if (value && typeof value === "object" && typeof (value as { id?: unknown }).id === "string" && "definitionId" in value) out[key] = (value as { id: string }).id;
    else if (value && typeof value === "object" && typeof (value as { seatId?: unknown }).seatId === "string") out[key] = (value as { seatId: string }).seatId;
    else if (value && typeof value === "object" && !(value instanceof Map)) {
      try { out[key] = JSON.parse(JSON.stringify(value)); } catch { /* not data */ }
    }
  }
  return out;
}
