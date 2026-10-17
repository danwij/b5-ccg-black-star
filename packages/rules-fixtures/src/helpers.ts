import { catalogMap, starterDeck } from "@b5/card-catalog";
import { Engine, type MatchState } from "@b5/engine-kernel";
import type { CardInstance } from "@b5/engine-kernel";
import type { CommandResult, FactionSetup } from "@b5/rules-api";
import { DEFAULT_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";

export const HUMAN = "seat-human";
export const NARN = "seat-narn";

const seats: FactionSetup[] = [
  { seatId: HUMAN, race: "Human", factionId: "human-faction", designations: [], displayName: "Human" },
  { seatId: NARN, race: "Narn", factionId: "narn-faction", designations: [], displayName: "Narn" },
];

let serial = 1;

export function productManifest(selection: readonly string[] = DEFAULT_SELECTION) {
  return resolvePackages(selection, PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
}

export function newEngine(selection?: readonly string[], seed = 7): Engine {
  return new Engine("match-1", productManifest(selection), seats, seed, { catalog: catalogMap() });
}

export function command(engine: Engine, seat: string, kind: string, args: Record<string, unknown> = {}): CommandResult {
  serial += 1;
  return engine.apply(seat, {
    matchId: engine.state.matchId,
    commandId: `cmd-${serial}`,
    expectedVersion: engine.state.version,
    kind,
    args,
  });
}

export function must(result: CommandResult): void {
  if (!result.ok) throw new Error(result.error?.message ?? "command failed");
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
  const ambassador = cards(engine.state, seat, seat === HUMAN ? "fixture.human.ambassador" : "fixture.narn.ambassador")[0];
  const character = cards(engine.state, seat, characterId ?? (seat === HUMAN ? "fixture.human.diplomat" : "fixture.narn.diplomat"))[0];
  const fleet = cards(engine.state, seat, seat === HUMAN ? "fixture.human.cruiser" : "fixture.narn.cruiser")[0];
  const third = cards(engine.state, seat, thirdId)[0];
  if (!ambassador || !character || !fleet || !third) throw new Error(`Opening cards missing for ${seat}: ${thirdId}`);
  must(command(engine, seat, "selectOpening", {
    ambassadorId: ambassador.id,
    otherIds: [character.id, fleet.id, third.id],
  }));
}

export function play(engine: Engine, seat: string, optionId: string): CommandResult {
  const pending = engine.state.pending;
  if (!pending || pending.chooserSeat !== seat) throw new Error(`Expected ${seat} to choose, pending ${pending?.chooserSeat}`);
  return command(engine, seat, "submitChoice", { decisionId: pending.decisionId, optionIds: [optionId] });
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
