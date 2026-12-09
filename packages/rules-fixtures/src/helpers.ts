import { catalogMap, starterDeck } from "@b5/card-catalog";
import { Engine, type MatchState } from "@b5/engine-kernel";
import type { CardInstance } from "@b5/engine-kernel";
import type { CommandResult, FactionSetup, MatchCommand } from "@b5/rules-api";
import { DEFAULT_SELECTION, PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";

export const HUMAN = "seat-human";
export const NARN = "seat-narn";
export const LEAGUE = "seat-league";

const seats: FactionSetup[] = [
  { seatId: HUMAN, race: "Human", factionId: "human-faction", designations: [], displayName: "Human" },
  { seatId: NARN, race: "Narn", factionId: "narn-faction", designations: [], displayName: "Narn" },
];

const leagueSeats: FactionSetup[] = [
  ...seats,
  { seatId: LEAGUE, race: "Non-Aligned", factionId: "na-faction", designations: [], displayName: "League" },
];

let serial = 1;

export function productManifest(selection: readonly string[] = DEFAULT_SELECTION) {
  return resolvePackages(selection, PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
}

export function newEngine(selection?: readonly string[], seed = 7): Engine {
  return new Engine("match-1", productManifest(selection), seats, seed, { catalog: catalogMap() });
}

export function newLeagueEngine(selection?: readonly string[], seed = 11): Engine {
  return new Engine("match-league", productManifest(selection), leagueSeats, seed, { catalog: catalogMap() });
}

/** Phase-3 module selection for politics exit fixtures. */
export function newPhase3Engine(setups: FactionSetup[], seed = 13): Engine {
  return new Engine("match-phase3", productManifest(PHASE3_SELECTION), setups, seed, { catalog: catalogMap() });
}

type ApplyFixtureCommand = (seat: string, command: MatchCommand) => CommandResult;

export function command(engine: Engine, seat: string, kind: string, args: Record<string, unknown> = {}, apply?: ApplyFixtureCommand): CommandResult {
  serial += 1;
  const input = {
    matchId: engine.state.matchId,
    commandId: `cmd-${serial}`,
    expectedVersion: engine.state.version,
    kind,
    args,
  };
  return apply ? apply(seat, input) : engine.apply(seat, input);
}

export function must(result: CommandResult): void {
  if (!result.ok) throw new Error(result.error?.message ?? "command failed");
}

/** A complete event-play record for `card` with nothing paid or applied, for tests that only need a play the source can be found by. */
export function eventPlayFor(card: CardInstance): MatchState["eventPlays"][number] {
  return { id: `play-${card.id}`, definitionId: card.definitionId, playerSeat: card.ownerSeat, sequence: 0, influencePaid: 0, marksRequired: 0, operationIds: [], reversed: false, sourceInstanceId: card.id };
}

export function cards(state: MatchState, seat: string, definitionId: string, zone?: string): CardInstance[] {
  return Object.values(state.instances).filter((card) => card.ownerSeat === seat && card.definitionId === definitionId && (!zone || card.zone === zone));
}

export function startAction(options?: { humanThird?: string; narnThird?: string; humanCharacter?: string; declareHuman?: boolean }): Engine {
  const engine = newEngine();
  for (const seat of [HUMAN, NARN]) {
    must(command(engine, seat, "acknowledge"));
    must(command(engine, seat, "submitDeck", { deck: starterDeck(seat === HUMAN ? "Human" : "Narn") }));
  }
  chooseOpening(engine, HUMAN, options?.humanThird ?? "fixture.event.gain-one", options?.humanCharacter);
  chooseOpening(engine, NARN, options?.narnThird ?? "fixture.event.gain-one");
  must(command(engine, HUMAN, "setPreference", { autoDeclineOptional: true }));
  must(command(engine, NARN, "setPreference", { autoDeclineOptional: true }));
  while (engine.state.phase === "conflict" && engine.state.pending?.options.some((option) => option.id === "decline")) {
    const declare = options?.declareHuman && engine.state.pending.chooserSeat === HUMAN
      ? engine.state.pending.options.find((option) => option.id.startsWith("declare:"))?.id
      : undefined;
    must(command(engine, engine.state.pending.chooserSeat, "submitChoice", {
      decisionId: engine.state.pending.decisionId,
      optionIds: [declare ?? "decline"],
    }));
  }
  return engine;
}

function chooseOpening(engine: Engine, seat: string, thirdId: string, characterId?: string): void {
  const race = factionOf(engine, seat).race;
  const ambassadorId =
    race === "Human"
      ? "fixture.human.ambassador"
      : race === "Narn"
        ? "fixture.narn.ambassador"
        : race === "Non-Aligned"
          ? "fixture.na.drazi"
          : `fixture.${race.toLowerCase()}.ambassador`;
  const characterIdResolved =
    characterId ??
    (race === "Non-Aligned"
      ? "fixture.na.vree"
      : race === "Human"
        ? "fixture.human.diplomat"
        : race === "Narn"
          ? "fixture.narn.diplomat"
          : race === "Minbari"
            ? "fixture.minbari.diplomat"
            : race === "Centauri"
              ? "fixture.centauri.diplomat"
              : race === "Vorlon"
                ? "fixture.vorlon.diplomat"
                : ambassadorId);
  const fleetId =
    race === "Non-Aligned"
      ? "fixture.na.cruiser"
      : race === "Narn"
        ? "fixture.narn.cruiser"
        : race === "Minbari"
          ? "fixture.minbari.cruiser"
          : race === "Centauri"
            ? "fixture.centauri.cruiser"
            : race === "Vorlon"
              ? "fixture.vorlon.cruiser"
              : "fixture.human.cruiser";
  const ambassador = cards(engine.state, seat, ambassadorId)[0];
  const character = cards(engine.state, seat, characterIdResolved)[0] ?? cards(engine.state, seat, ambassadorId).find((card) => card.id !== ambassador?.id);
  const fleet = cards(engine.state, seat, fleetId)[0] ?? Object.values(engine.state.instances).find((card) => card.ownerSeat === seat && card.definitionId.includes("cruiser"));
  const third = cards(engine.state, seat, thirdId)[0];
  if (!ambassador || !character || !fleet || !third) throw new Error(`Opening cards missing for ${seat}: ${thirdId}`);
  const secondary =
    race === "Non-Aligned"
      ? cards(engine.state, seat, "fixture.na.vree").find((card) => card.id !== ambassador.id)
      : undefined;
  must(command(engine, seat, "selectOpening", {
    ambassadorId: ambassador.id,
    otherIds: [character.id, fleet.id, third.id],
    ...(secondary ? { secondaryAmbassadorId: secondary.id } : {}),
  }));
}

/** Three-seat setup (Human / Narn / Non-Aligned League) for VOT02. */
export function startLeagueAction(options?: { humanThird?: string }): Engine {
  const engine = newLeagueEngine();
  const races: Record<string, string> = { [HUMAN]: "Human", [NARN]: "Narn", [LEAGUE]: "Non-Aligned" };
  for (const seat of [HUMAN, NARN, LEAGUE]) {
    must(command(engine, seat, "acknowledge"));
    must(command(engine, seat, "submitDeck", { deck: starterDeck(races[seat]) }));
  }
  chooseOpening(engine, HUMAN, options?.humanThird ?? "fixture.event.vote");
  chooseOpening(engine, NARN, "fixture.event.gain-one");
  chooseOpening(engine, LEAGUE, "fixture.event.gain-one");
  for (const seat of [HUMAN, NARN, LEAGUE]) must(command(engine, seat, "setPreference", { autoDeclineOptional: true }));
  while (engine.state.phase === "conflict" && engine.state.pending?.options.some((option) => option.id === "decline")) {
    must(command(engine, engine.state.pending.chooserSeat, "submitChoice", {
      decisionId: engine.state.pending.decisionId,
      optionIds: ["decline"],
    }));
  }
  return engine;
}

export function play(engine: Engine, seat: string, optionId: string, apply?: ApplyFixtureCommand): CommandResult {
  const pending = engine.state.pending;
  if (!pending || pending.chooserSeat !== seat) throw new Error(`Expected ${seat} to choose, pending ${pending?.chooserSeat}`);
  return command(engine, seat, "submitChoice", { decisionId: pending.decisionId, optionIds: [optionId] }, apply);
}

export function factionOf(engine: Engine, seat: string) {
  const found = engine.state.factions.find((entry) => entry.seatId === seat);
  if (!found) throw new Error(seat);
  return found;
}

export function passRound(engine: Engine, actor: string, other: string): void {
  must(play(engine, actor, "pass"));
  if (engine.state.phase === "action" && engine.state.pending?.chooserSeat === other) must(play(engine, other, "pass"));
}

const DEFAULT_ANSWERS = ["pass", "decline", "none", "sustain:none", "abstain"];

export function answerUntil(engine: Engine, done: () => boolean): void {
  let guard = 0;
  while (!done() && engine.state.status !== "finished" && engine.state.pending && guard < 80) {
    guard += 1;
    const option = engine.state.pending.options.find((entry) => DEFAULT_ANSWERS.includes(entry.id));
    if (!option) {
      throw new Error(`No default answer during ${engine.state.phase}/${engine.state.substep}: ${engine.state.pending.options.map((entry) => entry.id).join(", ")}`);
    }
    must(play(engine, engine.state.pending.chooserSeat, option.id));
  }
  if (!done() && engine.state.status !== "finished") throw new Error(`Stopped in ${engine.state.phase} at turn ${engine.state.turn}`);
}
