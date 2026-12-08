// Query probes (Rust port plan, phase 1 step 6): call translated engine methods and helpers on
// both engines after a matched command, when their states are equal, and compare the
// results under the harness comparison rule. Each spec generates argument lists from the
// TypeScript engine; an argument is passed to TypeScript as `ts` and to Rust as `rust` (a card is
// the instance object in TypeScript and its ID in Rust). A spec with `run` probes a module helper
// (named `<module>.<function>`) instead of an engine method. The harness probes the methods both
// this list and the addon's `probe-methods` know; see crates/b5-kernel/src/engine/probe.rs.
import { HeuristicAgent, type Engine } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import type { CardInstance, PendingChoice } from "../../packages/engine-kernel/src/model";
import {
  baseAbility, cardTextBlanked, characterMarkCount, currentAbility, declarationBlanks, effectiveInfluenceRating, effectiveLoyalties,
  effectivePrintedAbility, effectiveTraits, factionMarkCount, hostEffectSources, powerOf, preDamageAbility, shadowWarThreshold, tableEnhancements,
} from "../../packages/engine-kernel/src/stats";
import type { AbilityName, MarkName } from "@b5/rules-api";
import { getBehavior } from "../../packages/card-behaviors/src";
import { monitoredFingerprint } from "../../packages/engine-kernel/src/monitored-contracts";
import type { MonitoredClause, MonitoredDealState, MonitoredTerms } from "@b5/rules-api";

// Mocked rankings do not provide a TypeScript reference for the Rust probe.
const heuristicRankReference = HeuristicAgent.prototype.rank;

const PAIR_CONFLICTS = ["conflict.stop-hostilities", "conflict.severed-ties", "conflict.war-protesters", "conflict.peacekeeping", "conflict.non-aggression-pact"];

export type ProbeArgument = { ts: unknown; rust: unknown };
export type ProbeSpec = {
  method: string;
  calls: (engine: Engine) => ProbeArgument[][];
  /** For module helpers: how TypeScript computes the result from the engine and the `ts` arguments. */
  run?: (engine: Engine, ...args: never[]) => unknown;
  /** The method changes state: both sides run it on a copy and compare the result and the state. `run` gets the copy. */
  mutates?: true;
  /**
   * A variant probe: another way of calling this engine method (other arguments or flags), under
   * its own name so its results are counted apart. It needs `run`.
   */
  variantOf?: string;
};

type MatchSeen = NonNullable<Engine["state"]["monitoredSeen"]>;
const PURGED_MARKS = ["destiny", "conspiracy", "strife", "shadow", "vorlon"] as const;
const same = (value: unknown): ProbeArgument => ({ ts: value, rust: value });
const cards = (engine: Engine) => Object.values(engine.state.instances).map(card => [{ ts: card, rust: card.id }]);
const seatIds = (engine: Engine) => engine.state.factions.map(seat => [same(seat.seatId)]);
const seats = (engine: Engine) => engine.state.factions.map(seat => [{ ts: seat, rust: seat.seatId }]);
const handCardArguments = (engine: Engine) => Object.values(engine.state.instances).filter(card => card.zone === "hand").map(card => [{ ts: card, rust: card.id }]);
// Each hand card with its owner, the pairs sponsorship prompts quote.
const ownHand = (engine: Engine): ProbeArgument[][] => Object.values(engine.state.instances).filter(card => card.zone === "hand")
  .flatMap(card => engine.state.factions.filter(seat => seat.seatId === card.ownerSeat).map(seat => [{ ts: seat, rust: seat.seatId }, { ts: card, rust: card.id }]));
// Each supporting card with its controller, the pairs promotion options quote.
const ownSupport = (engine: Engine): ProbeArgument[][] => Object.values(engine.state.instances).filter(card => card.zone === "support")
  .flatMap(card => engine.state.factions.filter(seat => seat.seatId === card.controllerSeat).map(seat => [{ ts: seat, rust: seat.seatId }, { ts: card, rust: card.id }]));
type Private = Record<string, (...args: unknown[]) => unknown> & { def(card: CardInstance): CardDefinition };
const boardCards = (engine: Engine, primaryType: string) => Object.values(engine.state.instances)
  .filter(card => (card.zone === "support" || card.zone === "innerCircle") && internal(engine).def(card).primaryType === primaryType);
const characterCards = (engine: Engine) => boardCards(engine, "character");
const fleetCards = (engine: Engine) => boardCards(engine, "fleet");
const repairCards = (engine: Engine) => [...fleetCards(engine), ...boardCards(engine, "location")];
const leaderPairs = (engine: Engine): ProbeArgument[][] => characterCards(engine)
  .flatMap(leader => fleetCards(engine).map(fleet => [{ ts: leader, rust: leader.id }, { ts: fleet, rust: fleet.id }]));
const internal = (engine: Engine) => engine as unknown as Private;
// Each ability, by its index in activationChoices, of the cards on the board or in an agenda.
const activations = (engine: Engine) => Object.values(engine.state.instances)
  .filter(card => card.zone === "support" || card.zone === "innerCircle" || card.zone === "agenda")
  .flatMap(card => (internal(engine).activationChoices!(card) as unknown[]).map((_, index) => ({ card, index })))
  .slice(0, 16);
const readyBoard = (copy: Engine) => {
  for (const card of Object.values(copy.state.instances)) {
    if (card.zone !== "support" && card.zone !== "innerCircle") continue;
    card.rotated = false; card.neutralized = false; card.neutralizedAtTurn = null;
  }
  for (const seat of copy.state.factions) seat.appliedInfluence += 30;
};
// Each card with an activated ability and its controller, during an Action Round.
const activationStarts = (engine: Engine): ProbeArgument[][] => engine.state.phase !== "action" || engine.state.status !== "playing" ? []
  : [...new Set(activations(engine).map(({ card }) => card))].map(card => [same(card.controllerSeat), { ts: card, rust: card.id }]);
// Each hand card with its owner during an Action Round, the arguments of a sponsorship.
const sponsorStarts = (engine: Engine): ProbeArgument[][] => engine.state.phase !== "action" || engine.state.status !== "playing" ? []
  : ownHand(engine).map(([seat, card]) => [same((seat!.ts as { seatId: string }).seatId), card!]).slice(0, 24);
// The same with the faction or an Inner Circle character of the seat as sponsor.
const sponsorFinishes = (engine: Engine): ProbeArgument[][] => sponsorStarts(engine).flatMap(([seat, card]) => {
  const characters = characterCards(engine).filter(c => c.controllerSeat === seat!.ts && c.zone === "innerCircle").slice(0, 3);
  return ["faction", ...characters.map(c => c.id)].map(sponsor => [seat!, card!, same(sponsor)]);
}).slice(0, 48);
// The state a sponsorship probe starts from: no prompt, and readied for the readied variants.
const sponsorProbe = (method: "beginSponsor" | "finishSponsor", ready: boolean) => (copy: Engine, actor: string, card: CardInstance, sponsor?: string) => {
  copy.state.pending = null;
  if (ready) readyBoard(copy);
  return (method === "beginSponsor" ? internal(copy).beginSponsor!(actor, card.id) : internal(copy).finishSponsor!(actor, card.id, sponsor)) ?? null;
};
// Each hand event with its owner during an Action Round, the arguments of a play.
const playStarts = (engine: Engine): ProbeArgument[][] => sponsorStarts(engine)
  .filter(([, card]) => internal(engine).def(card!.ts as CardInstance).primaryType === "event");
// The same with no target, a conflict, an ambassador, or a card on the board as target.
const playFinishes = (engine: Engine): ProbeArgument[][] => playStarts(engine).flatMap(([seat, card]) => {
  const targets: Array<string | null> = [null, ...engine.state.conflicts.map(c => c.id).slice(0, 2),
    ...engine.state.factions.map(f => f.ambassadorInstanceId).filter((id): id is string => Boolean(id)).slice(0, 2),
    ...characterCards(engine).slice(0, 3).map(c => c.id), ...fleetCards(engine).slice(0, 2).map(c => c.id)];
  return targets.map(target => [seat!, card!, same(target)]);
}).slice(0, 64);
// A play on a copy with no prompt, readied for the readied variants.
const playProbe = (method: "beginPlay" | "finishPlay", ready: boolean) => (copy: Engine, actor: string, card: CardInstance, target?: string | null) => {
  copy.state.pending = null;
  if (ready) readyBoard(copy);
  return (method === "beginPlay" ? internal(copy).beginPlay!(actor, card.id) : internal(copy).finishPlay!(actor, card.id, target)) ?? null;
};
// Aftermaths in hand against the match's conflicts, each ended won or lost on a copy. A second
// pick answers a target prompt differently.
const aftermathHand = (engine: Engine) => Object.values(engine.state.instances)
  .filter(card => card.zone === "hand" && internal(engine).def(card).primaryType === "aftermath").slice(0, 6);
// The last arguments lend one hand card catalog aftermaths that choose among several targets.
const choosingAftermaths = (engine: Engine) => [...catalog(engine).values()].filter(definition =>
  ["any-faction", "any-ambassador"].includes(String(sponsorBehavior(engine, definition)?.aftermath?.target))).slice(0, 3);
const aftermathPlays = (engine: Engine): ProbeArgument[][] => engine.state.conflicts.slice(0, 2).flatMap(conflict => {
  const hand = aftermathHand(engine);
  const own = hand.flatMap(card => [[true, 0], [true, 1], [false, 0]].map(([won, pick]) => [card, won, pick, null] as const));
  const lent = hand.slice(0, 1).flatMap(card => choosingAftermaths(engine).flatMap(definition =>
    [[true, 1], [false, 0]].map(([won, pick]) => [card, won, pick, definition.id] as const)));
  return [...lent, ...own].map(([card, won, pick, definition]) => [same(card.ownerSeat), { ts: card, rust: card.id },
    { ts: conflict, rust: conflict.id }, same(won), same(pick), same(definition)]);
}).slice(0, 36);
const scoredCopy = (copy: Engine, conflict: { id: string }, won: boolean, ready: boolean) => {
  copy.state.pending = null;
  if (ready) readyBoard(copy);
  const live = copy.state.conflicts.find(entry => entry.id === conflict.id)!;
  live.status = "resolved";
  live.won = won;
  copy.state.resolvingConflictId = live.id;
  copy.state.aftermathMarks = [];
  return live;
};
const aftermathProbe = (ready: boolean) => (copy: Engine, actor: string, card: CardInstance, conflict: { id: string }, won: boolean, pick: number, definition: string | null) => {
  if (definition) copy.state.instances[card.id]!.definitionId = definition;
  scoredCopy(copy, conflict, won, ready);
  internal(copy).resolveAftermath!(actor, `aftermath:${card.id}`);
  const pending = copy.state.pending as { chooserSeat: string; options: Array<{ id: string }>; resume: { flow?: unknown } } | null;
  if (pending?.resume.flow !== "aftermath-target") return null;
  const option = pending.options[pick % pending.options.length]!.id;
  copy.state.pending = null;
  return internal(copy).resolveOptionNative!(pending.chooserSeat, pending, [option]) ?? null;
};
// The play itself with no target, an ambassador, a seat or a card on the board.
const aftermathFinishes = (engine: Engine): ProbeArgument[][] => engine.state.conflicts.slice(0, 1).flatMap(conflict =>
  aftermathHand(engine).slice(0, 4).flatMap(card => [null,
    ...engine.state.factions.map(f => f.ambassadorInstanceId).filter((id): id is string => Boolean(id)).slice(0, 2),
    ...engine.state.factions.slice(0, 2).map(f => `seat:${f.seatId}`),
    ...characterCards(engine).slice(0, 2).map(c => c.id), ...fleetCards(engine).slice(0, 1).map(c => c.id)]
    .map(target => [same(card.ownerSeat), { ts: card, rust: card.id }, { ts: conflict, rust: conflict.id }, same(target)])));
// Casualty aftermaths (spine milestone 30): each kind played on a prepared board with its prompts
// answered. The Rust side of the setup is casualty_probes.rs.
const factionOf = (engine: Engine, seatId: string) => engine.state.factions.find(seat => seat.seatId === seatId);
const casualtyDefinitions = (engine: Engine) => [...catalog(engine).values()].filter(entry => sponsorBehavior(engine, entry)?.aftermath?.casualtySettlement);
const casualtyLent = (engine: Engine, actor: string, kind: string) => [...catalog(engine).values()].find(entry => entry.primaryType === "character" && (
  kind === "harvest" ? sponsorBehavior(engine, entry)?.character?.soulHunter
    : kind === "emotions" ? (entry.printedAbilities.psi ?? 0) > 0
      : kind === "hatred" && entry.race !== factionOf(engine, actor)?.race));
const casualtyAftermaths = (engine: Engine): ProbeArgument[][] => engine.state.conflicts.slice(0, 1).flatMap(conflict =>
  Object.values(engine.state.instances).filter(card => card.zone === "hand").slice(0, 1).flatMap(card => casualtyDefinitions(engine).flatMap(definition => {
    const actor = card.ownerSeat, seat = factionOf(engine, actor);
    if (!seat) return [];
    const kind = String(sponsorBehavior(engine, definition)!.aftermath!.casualtySettlement);
    const lent = casualtyLent(engine, actor, kind);
    const lentCard = lent ? characterCards(engine).find(c => c.controllerSeat === actor && c.id !== seat.ambassadorInstanceId) : undefined;
    const target = kind === "hatred" ? `seat:${actor}` : kind === "martyr" ? null : kind === "emotions" ? lentCard?.id ?? null : seat.ambassadorInstanceId ?? null;
    return [0, 1, 2, 5].map(pick => [same(actor), { ts: card, rust: card.id }, { ts: conflict, rust: conflict.id }, same(definition.id),
      same(lentCard ? lent!.id : null), same(lentCard?.id ?? null), same(target), same(pick)]);
  })));
const casualtyAftermathProbe = (copy: Engine, actor: string, card: CardInstance, conflict: { id: string }, definition: string,
  lent: string | null, lentCard: string | null, target: string | null, pick: number) => {
  const state = copy.state;
  state.instances[card.id]!.definitionId = definition;
  if (lent && lentCard) state.instances[lentCard]!.definitionId = lent;
  state.pending = null;
  readyBoard(copy);
  const characters = Object.values(state.instances).filter(c => (c.zone === "support" || c.zone === "innerCircle") && internal(copy).def(c).primaryType === "character");
  for (const c of characters) if (c.controllerSeat === actor) { c.marks.doom = 1; c.marks.destiny = 1; }
  (state.attackHistory ??= []).push({ id: "probe-attack", turn: state.turn, sequence: 0, attackerId: "probe-attacker", attackerGeneration: 0,
    targetId: "probe-fleet", targetGeneration: 0, targetSeat: actor, targetAmbassador: false, damage: 6, completed: true,
    conflictId: conflict.id, attackerSeat: actor, targetType: "fleet", neutralized: true, targetMilitary: 6 } as never);
  const live = state.conflicts.find(entry => entry.id === conflict.id)!;
  live.status = "resolved"; live.won = true; live.type = "military" as never; live.initiatorSeat = actor; live.support = live.opposition + 6;
  live.casualtyNeutralizations = characters.filter(c => c.zone === "support").slice(0, 4).map(c => ({ id: c.id, generation: c.entryGeneration, zone: "support" as const,
    printed: { diplomacy: 3, intrigue: 2, military: 0, psi: 1, leadership: 1 }, ability: "diplomacy" as const }));
  if (lentCard) live.commitments.push({ instanceId: lentCard, seatId: actor, sideSeat: actor, role: "support", sourceAbility: "diplomacy", asAbility: "diplomacy" } as never);
  state.resolvingConflictId = live.id;
  state.aftermathMarks = [];
  factionOf(copy, actor)!.unrest = 5;
  internal(copy).finishAftermathPlay!(actor, state.instances[card.id], live, target ? [target] : []);
  for (let step = 0; step < 3; step++) {
    const pending = copy.state.pending as PendingChoice | null;
    if (pending?.resume.flow !== "casualty-aftermath") break;
    const count = pending.options.length, wanted = pending.min + pick % (pending.max - pending.min + 1);
    const chosen = Array.from({ length: Math.min(wanted, count) }, (_, i) => pending.options[(pick + i) % count]!.id);
    copy.state.pending = null;
    internal(copy).resolveOptionNative!(pending.chooserSeat, pending, chosen);
  }
  return null;
};
// Treatment events on a board with payers and recipients, answered at the picked options. The Rust
// side is probe_casualty_treatment.
const casualtyTreatments = (engine: Engine): ProbeArgument[][] => {
  if (!actionPhase(engine)) return [];
  const events = definitionsWhere(engine, (_, behavior) => behavior?.event?.casualtyTreatment, 8);
  return engine.state.factions.slice(0, 2).flatMap(seat => {
    const [card, ...rest] = handOf(engine, seat.seatId);
    const lent = [...catalog(engine).values()].find(entry => entry.primaryType === "character" && entry.identityClass !== "multiple" &&
      entry.printedCost !== null && entry.printedCost <= 3 && entry.printedRace === seat.race);
    if (!card || !lent) return [];
    const held = rest.slice(0, 3).map(entry => entry.id);
    return events.flatMap(event => [0, 1, 2, 3].map(pick =>
      [same(seat.seatId), { ts: card, rust: card.id }, same(event.id), same(lent.id), same(held), same(pick)]));
  });
};
const casualtyTreatmentProbe = (copy: Engine, actor: string, card: CardInstance, definition: string, lent: string, held: string[], pick: number) => {
  const e = internal(copy), state = copy.state;
  state.pending = null;
  readyBoard(copy);
  state.instances[card.id]!.definitionId = definition;
  const zones = ["support", "innerCircle", "hand"] as const;
  held.forEach((id, index) => { const entry = state.instances[id]!; entry.definitionId = lent; entry.zone = zones[index]!; });
  for (const c of Object.values(state.instances).filter(c => c.controllerSeat === actor && (c.zone === "support" || c.zone === "innerCircle") && e.def(c).primaryType === "character")) {
    c.marks.conspiracy = 1; c.marks.shadow = 1;
    if (c.zone === "innerCircle") { c.neutralized = true; c.rotated = true; c.normalDamage = 1; c.severeDamage = 1; }
    else if (pick >= 2) c.neutralized = true;
  }
  e.beginPlay!(actor, card.id);
  const answered: unknown[] = [];
  for (let step = 0; step < 3; step++) {
    const pending = copy.state.pending as PendingChoice | null;
    const flow = String(pending?.resume.flow);
    if (!pending || !["target", "casualty-selection"].includes(flow)) break;
    const count = pending.options.length;
    const chosen = Array.from({ length: Math.min(pending.min, count) }, (_, i) => pending.options[(pick + i) % count]!.id);
    const error = e.submitChoice!(pending.chooserSeat, { decisionId: pending.decisionId, optionIds: chosen }) as { message: string } | null;
    if (error) { answered.push(error.message); break; }
    answered.push(flow);
  }
  const open = (copy.state.pending as PendingChoice | null)?.resume.flow;
  if (open) answered.push(`open:${String(open)}`);
  return answered;
};
const casualtyBoard = (engine: Engine, actor: string) => {
  const e = internal(engine), ids = (list: unknown) => (list as CardInstance[]).map(c => c.id);
  return { hunters: ids(e.casualtySoulHunters!(actor)), victims: ids(e.martyrVictims!(actor)), holders: ids(e.casualtyDoomHolders!(actor)),
    payers: ["subversion", "suicide", "expendable"].map(kind => (e.casualtyPayers!(actor, kind) as unknown[]).length) };
};
// The smaller Action Round answers. Arguments are the seat, the kind of answer, the subject card,
// another card, the definitions that replace theirs, and the option picked.
const actionPhase = (engine: Engine) => engine.state.phase === "action" && engine.state.status === "playing";
const actionCall = (actor: string, kind: string, subject: CardInstance, other: CardInstance | null = null,
  definition: string | null = null, otherDefinition: string | null = null, pick = 0): ProbeArgument[] =>
  [same(actor), same(kind), { ts: subject, rust: subject.id }, other ? { ts: other, rust: other.id } : same(null), same(definition), same(otherDefinition), same(pick)];
const definitionsWhere = (engine: Engine, wanted: (definition: CardDefinition, behavior: ReturnType<typeof getBehavior>) => unknown, limit: number) =>
  [...catalog(engine).values()].filter(entry => wanted(entry, sponsorBehavior(engine, entry))).slice(0, limit);
const handOf = (engine: Engine, seatId: string) => Object.values(engine.state.instances).filter(card => card.zone === "hand" && card.ownerSeat === seatId);
const boardOf = (engine: Engine, seatId: string) => characterCards(engine).filter(card => card.controllerSeat === seatId);
const assistCalls = (engine: Engine): ProbeArgument[][] => !actionPhase(engine) ? [] : engine.state.factions.flatMap(seat => {
  const race = seat.race.toLowerCase();
  const titled = definitionsWhere(engine, entry => entry.primaryType === "character" && entry.boldTraits.some(trait => {
    const text = trait.toLowerCase();
    return text.includes("assistant") && (text.includes(race) || seat.psiCorps && text.includes("psi corps"));
  }), 2);
  const assistants = boardOf(engine, seat.seatId).filter(card => card.id !== seat.ambassadorInstanceId).slice(0, 2);
  return assistants.flatMap(card => [null, ...titled.map(entry => entry.id)].flatMap(definition =>
    [0, 1, 2].map(pick => actionCall(seat.seatId, "assist", card, null, definition, null, pick))));
}).slice(0, 48);
const healCalls = (engine: Engine): ProbeArgument[][] => !actionPhase(engine) ? [] : characterCards(engine).slice(0, 8)
  .flatMap(card => [0, 1, 2].map(pick => actionCall(card.controllerSeat, "heal", card, null, null, null, pick)));
const promoteCalls = (engine: Engine): ProbeArgument[][] => !actionPhase(engine) ? [] : characterCards(engine)
  .filter(card => card.zone === "support").slice(0, 8)
  .flatMap(card => [0, 1].map(pick => actionCall(card.controllerSeat, "promote", card, null, null, null, pick)));
const placeCalls = (engine: Engine): ProbeArgument[][] => {
  if (!actionPhase(engine)) return [];
  const contingencies = definitionsWhere(engine, entry => entry.primaryType === "contingency", 200);
  const spread = contingencies.filter((_, index) => index % Math.max(1, Math.floor(contingencies.length / 8)) === 0);
  return engine.state.factions.flatMap(seat => handOf(engine, seat.seatId).slice(0, 1).flatMap(card =>
    spread.flatMap(definition => [0, 1].map(pick => actionCall(seat.seatId, "place", card, null, definition.id, null, pick))))).slice(0, 48);
};
// A free replacement names the hand card on the target. A paid one gives the pair catalog
// definitions with a naming route.
const replaceCalls = (engine: Engine): ProbeArgument[][] => {
  if (!actionPhase(engine)) return [];
  const e = internal(engine);
  const named = definitionsWhere(engine, (entry, behavior) => entry.primaryType === "character" && behavior?.character?.canReplaceNamed?.length, 12)
    .flatMap(entry => {
      const wanted = sponsorBehavior(engine, entry)!.character!.canReplaceNamed![0]!.toLowerCase();
      const target = [...catalog(engine).values()].find(other => other.primaryType === "character" && other.name.toLowerCase() === wanted);
      return target ? [[entry.id, target.id] as const] : [];
    });
  return engine.state.factions.flatMap(seat => {
    const hand = handOf(engine, seat.seatId).filter(card => e.def(card).primaryType === "character").slice(0, 2);
    const board = boardOf(engine, seat.seatId).slice(0, 3);
    const free = hand.flatMap(card => board.map(target => actionCall(seat.seatId, "replace-free", card, target)));
    const paid = hand.slice(0, 1).flatMap(card => board.slice(0, 2).flatMap(target =>
      named.map(([incoming, outgoing]) => actionCall(seat.seatId, "replace", card, target, incoming, outgoing))));
    return [...free, ...paid];
  }).slice(0, 64);
};
const homeworldCalls = (engine: Engine): ProbeArgument[][] => !actionPhase(engine) ? [] : homeworldReplacements(engine).slice(0, 12)
  .map(([card, target]) => actionCall((card!.ts as CardInstance).ownerSeat, "replace-homeworld", card!.ts as CardInstance, target!.ts as CardInstance));
const dutyCalls = (engine: Engine): ProbeArgument[][] => {
  if (!actionPhase(engine)) return [];
  const duties = definitionsWhere(engine, (_, behavior) => behavior?.enhancement?.actionInfluenceDutyCost, 3);
  return engine.state.factions.flatMap(seat => handOf(engine, seat.seatId).slice(0, 1).flatMap(card =>
    duties.map(definition => actionCall(seat.seatId, "action-duty", card, null, definition.id))));
};
const agendaRevealCalls = (engine: Engine): ProbeArgument[][] => {
  if (!actionPhase(engine)) return [];
  const agendas = definitionsWhere(engine, entry => entry.primaryType === "agenda", 60);
  const spread = agendas.filter((_, index) => index % Math.max(1, Math.floor(agendas.length / 10)) === 0);
  return engine.state.factions.slice(0, 2).flatMap(seat => handOf(engine, seat.seatId).slice(0, 1).flatMap(card =>
    spread.map(definition => actionCall(seat.seatId, "reveal-agenda", card, null, definition.id))));
};
const contingencyRevealCalls = (engine: Engine): ProbeArgument[][] => {
  if (!actionPhase(engine)) return [];
  const returning = definitionsWhere(engine, (_, behavior) => behavior?.contingency?.actionReveal, 3);
  return engine.state.factions.flatMap(seat => handOf(engine, seat.seatId).slice(0, 1).flatMap(card =>
    boardOf(engine, seat.seatId).slice(0, 2).flatMap(host => returning.map(definition => actionCall(seat.seatId, "reveal-action", card, host, definition.id)))));
};
const actionAnswer = (copy: Engine, actor: string, kind: string, card: CardInstance, otherCard: CardInstance | null,
  definition: string | null, otherDefinition: string | null, pick: number) => {
  const e = internal(copy);
  copy.state.pending = null;
  readyBoard(copy);
  const subject = copy.state.instances[card.id]!, other = otherCard ? copy.state.instances[otherCard.id]! : undefined;
  if (definition !== null) subject.definitionId = definition;
  if (other && otherDefinition !== null) other.definitionId = otherDefinition;
  let option: string;
  switch (kind) {
    case "assist": {
      const mode = ["abilities", "discount", "neither"][pick] ?? "abilities";
      option = other ? `assist:${subject.id}:${mode}:${other.id}:${other.entryGeneration}` : `assist:${subject.id}:${mode}`;
      break;
    }
    case "heal":
      if (pick === 0) subject.normalDamage = 2;
      else { subject.neutralized = true; subject.severeDamage = pick === 1 ? 1 : 0; }
      option = `heal:${subject.id}`;
      break;
    case "promote": option = `promote:${subject.id}`; break;
    case "place": option = `place:${subject.id}`; break;
    case "replace-free":
      other!.freeReplaceWithName = e.def(subject).name;
      other!.marks.destiny = 2;
      option = `replace-free:${other!.id}:${subject.id}`;
      break;
    case "replace":
      other!.marks.destiny = 2;
      other!.normalDamage = 1;
      option = `replace:${other!.id}:${subject.id}`;
      break;
    case "replace-homeworld": {
      const race = copy.state.factions.find(seat => seat.seatId === subject.ownerSeat)!.race;
      subject.zone = "hand";
      other!.zone = "support";
      other!.controllerSeat = subject.ownerSeat;
      other!.racialHomeworldRace = race;
      option = `replace-homeworld:${other!.id}:${subject.id}`;
      break;
    }
    case "action-duty":
      subject.zone = "support";
      subject.enhancedFactionSeat = actor;
      subject.faceDown = false;
      option = `action-duty:${subject.id}:${subject.entryGeneration}`;
      break;
    case "reveal-agenda":
      subject.zone = "agenda";
      subject.faceDown = true;
      option = `reveal-agenda:${subject.id}`;
      break;
    default:
      subject.zone = "support";
      subject.controllerSeat = actor;
      subject.faceDown = true;
      subject.attachedTo = other!.id;
      delete subject.contingencyHostGeneration;
      option = `reveal-action:${subject.id}:${subject.entryGeneration}:${other!.entryGeneration}`;
  }
  e.resolveActionNative!(actor, option, false);
  const answered: string[] = [];
  for (let step = 0; step < 3; step++) {
    const pending = copy.state.pending as PendingChoice | null;
    const flow = String(pending?.resume.flow);
    if (!pending || !["sponsor-pick", "attach-contingency"].includes(flow) || !pending.options.length) break;
    const chosen = pending.options[pick % pending.options.length]!;
    const error = e.submitChoice!(pending.chooserSeat, { decisionId: pending.decisionId, optionIds: [chosen.id] }) as { message: string } | null;
    if (error) { answered.push(error.message); break; }
    answered.push(flow);
  }
  const open = (copy.state.pending as PendingChoice | null)?.resume.flow;
  if (open) answered.push(`open:${String(open)}`);
  return answered;
};
const actionAnswerSpec = (method: string, calls: ProbeSpec["calls"]): ProbeSpec =>
  ({ method, variantOf: "resolveActionNative", mutates: true, calls, run: actionAnswer });
// Sponsorships and their answers. Arguments are the seat, the card, a definition that replaces the
// card's, the option picked and the number of answers.
const sponsorAnswers = (engine: Engine): ProbeArgument[][] => sponsorStarts(engine).slice(0, 8)
  .flatMap(([actor, card]) => [[0, 0], [0, 3], [1, 3]].map(([pick, steps]) => [actor!, card!, same(null), same(pick), same(steps)]));
const sponsorBehavior = (engine: Engine, definition: CardDefinition) => getBehavior(definition.behaviorRefsByRuleset[engine.state.manifest.rulesetId]);
// One hand card of each seat given a catalog definition that opens a destination or faction
// enhancement prompt, when the catalog has one.
const sponsorSwaps = (wanted: (behavior: ReturnType<typeof getBehavior>) => unknown) => (engine: Engine): ProbeArgument[][] => {
  const starts = sponsorStarts(engine);
  if (!starts.length) return [];
  const definition = [...catalog(engine).values()].find(entry => wanted(sponsorBehavior(engine, entry)));
  if (!definition) return [];
  return [...new Map(starts.map(start => [start[0]!.rust, start])).values()].flatMap(([actor, card]) =>
    [[0, 0], [0, 1], [1, 3]].map(([pick, steps]) => [actor!, card!, same(definition.id), same(pick), same(steps)]));
};
const answerSponsorship = (copy: Engine, actor: string, card: CardInstance, definition: string | null, pick: number, steps: number) => {
  const e = internal(copy);
  copy.state.pending = null;
  readyBoard(copy);
  const subject = copy.state.instances[card.id]!;
  if (definition !== null) {
    subject.definitionId = definition;
    const need = getBehavior(catalog(copy).get(definition)!.behaviorRefsByRuleset[copy.state.manifest.rulesetId])?.character?.sponsorIntoFactionWithMarks;
    if (need) for (const seat of copy.state.factions) {
      const ambassador = copy.state.instances[seat.ambassadorInstanceId ?? ""];
      if (ambassador) ambassador.marks[need.mark] = 1;
    }
  }
  e.beginSponsor!(actor, subject.id);
  const answered: string[] = [];
  for (let step = 0; step < steps; step++) {
    const pending = copy.state.pending as PendingChoice | null;
    const flow = String(pending?.resume.flow);
    if (!pending || !["sponsor-pick", "sponsor-destination", "enhance-faction", "elder-location-rotate",
      "sponsor-enhancement-host", "attach-enhancement", "acolyte-use", "acolyte-discard"].includes(flow)) break;
    const option = pending.options[pick % pending.options.length];
    if (!option) break;
    const error = e.submitChoice!(pending.chooserSeat, { decisionId: pending.decisionId, optionIds: [option.id] }) as { message: string } | null;
    if (error) { answered.push(error.message); break; }
    answered.push(flow);
  }
  const open = (copy.state.pending as PendingChoice | null)?.resume.flow;
  if (open) answered.push(`open:${String(open)}`);
  return answered;
};
// Hand events played on a readied copy, then answers to their prompts. Arguments are the seat,
// the card, the option picked and the number of answers.
const playAnswers = (engine: Engine): ProbeArgument[][] => playStarts(engine).slice(0, 16)
  .flatMap(([actor, card]) => [[0, 5], [1, 5], [3, 5], [0, 1]].map(([pick, steps]) => [actor!, card!, same(pick), same(steps)]));
const answerPlay = (copy: Engine, actor: string, card: CardInstance, pick: number, steps: number) => {
  const e = internal(copy);
  copy.state.pending = null;
  readyBoard(copy);
  e.beginPlay!(actor, card.id);
  const answered: string[] = [];
  const flows = ["target", "event-chosen-influence", "event-strength-choice", "event-rotation-cost", "player-intervention-prevent", "player-intervention-discard", "combat-history-choice", "event-mark-cost"];
  for (let step = 0; step < steps; step++) {
    const pending = copy.state.pending as PendingChoice | null;
    const flow = String(pending?.resume.flow);
    if (!pending || !flows.includes(flow)) break;
    const option = pending.options[pick % pending.options.length];
    if (!option) break;
    const error = e.submitChoice!(pending.chooserSeat, { decisionId: pending.decisionId, optionIds: [option.id] }) as { message: string } | null;
    if (error) { answered.push(error.message); break; }
    answered.push(flow);
  }
  const open = (copy.state.pending as PendingChoice | null)?.resume.flow;
  if (open) answered.push(`open:${String(open)}`);
  return answered;
};
// Each seat's targets of the two sponsorship action events that choose a character.
const sponsorModes = (engine: Engine): ProbeArgument[][] => engine.state.phase !== "action" || engine.state.status !== "playing" ? []
  : engine.state.factions.flatMap(seat => ["affirm-alliance", "seductive"].map(mode => [same(seat.seatId), same(mode)]));
// One hand card of each seat made each sponsorship action event, played, answered and reversed.
// Arguments are the seat, the card, the event, the reversal event, the option picked and the
// number of answers.
const sponsorEvents = (engine: Engine): ProbeArgument[][] => {
  const starts = sponsorStarts(engine);
  if (!starts.length) return [];
  const definitions = [...catalog(engine).values()];
  const events = definitions.filter(entry => sponsorBehavior(engine, entry)?.event?.sponsorAction);
  const reversal = definitions.find(entry => sponsorBehavior(engine, entry)?.event?.ops.some(op => op.op === "reverseEventPlay"));
  if (!reversal) return [];
  return [...new Map(starts.map(start => [start[0]!.rust, start])).values()].slice(0, 2).flatMap(([actor, card]) =>
    events.flatMap(event => [[0, 6], [1, 6], [2, 2]].map(([pick, steps]) =>
      [actor!, card!, same(event.id), same(reversal.id), same(pick), same(steps)])));
};
const answerSponsorEvent = (copy: Engine, actor: string, card: CardInstance, definition: string, reversal: string, pick: number, steps: number) => {
  const e = internal(copy);
  copy.state.pending = null;
  readyBoard(copy);
  copy.state.factions.find(seat => seat.seatId === actor)!.drakh = true;
  Object.values(copy.state.instances)
    .filter(held => held.controllerSeat === actor && (held.zone === "support" || held.zone === "innerCircle")).slice(0, 2)
    .forEach((held, index) => {
      held.chaos = 2;
      if (index === 0) { held.rotated = true; held.rotationPurpose = { turn: copy.state.turn, action: "sponsor" }; }
    });
  copy.state.instances[card.id]!.definitionId = definition;
  const before = copy.state.eventPlays.length;
  e.beginPlay!(actor, card.id);
  const answered: unknown[] = [];
  const flows = ["sponsor-action-target", "chaos-count", "chaos-source", "chaos-draw", "acolyte-use", "acolyte-discard"];
  for (let step = 0; step < steps; step++) {
    const pending = copy.state.pending as PendingChoice | null;
    const flow = String(pending?.resume.flow);
    if (!pending || !flows.includes(flow)) break;
    const option = pending.options[pick % pending.options.length];
    if (!option) break;
    const error = e.submitChoice!(pending.chooserSeat, { decisionId: pending.decisionId, optionIds: [option.id] }) as { message: string } | null;
    if (error) { answered.push(error.message); break; }
    answered.push(flow);
  }
  const open = (copy.state.pending as PendingChoice | null)?.resume.flow;
  if (open) answered.push(`open:${String(open)}`);
  const play = copy.state.eventPlays[before];
  const reverser = copy.state.factions.map(seat => seat.seatId).find(seat => seat !== actor);
  if (!play || !reverser) return answered;
  const held = (e.hand!(reverser) as CardInstance[])[0];
  if (held) {
    copy.state.instances[held.id]!.definitionId = reversal;
    answered.push(e.reversalPreviews!(reverser, copy.state.instances[held.id]) ?? null);
  }
  e.reverseEventPlay!(reverser, play.id, play.sourceInstanceId);
  return answered;
};
// Each enhancement in hand or in play with each card on the board, at most 64 pairs spread over
// the enhancements.
// One hand card of each seat given each kind of attaching enhancement the catalog has.
const hostSwaps = (engine: Engine): ProbeArgument[][] => [
  "character", "location", "fleet", "any-in-play",
].flatMap(kind => sponsorSwaps(behavior => behavior?.enhancement?.attachTo === kind)(engine))
  .concat(sponsorSwaps(behavior => behavior?.enhancement?.sponsorCostFromHost)(engine))
  .concat(sponsorSwaps(behavior => behavior?.enhancement?.namedHostSponsorDiscount)(engine))
  .concat(sponsorSwaps(behavior => behavior?.enhancement?.squadron)(engine));
// A character of the seat given an Acolyte definition, and a hand card given a character of the
// race it discounts. Arguments are the seat, the card, the Acolyte, its definition, the card's
// definition, the option picked and the number of answers.
const acolyteCalls = (engine: Engine): ProbeArgument[][] => {
  const starts = sponsorStarts(engine);
  const definitions = [...catalog(engine).values()];
  const acolyte = definitions.find(entry => sponsorBehavior(engine, entry)?.character?.optionalSponsorDiscount?.actions.includes("sponsor"));
  const race = acolyte && sponsorBehavior(engine, acolyte)?.character?.optionalSponsorDiscount?.race;
  // Several candidates: a card that needs marks or is already in play cannot be sponsored.
  const subjects = definitions.filter(entry => entry.primaryType === "character" && entry.printedRace === race
    && entry.identityKey !== acolyte?.identityKey && entry.identityClass !== "unique" && Number(entry.printedCost) >= 2
    && !sponsorBehavior(engine, entry)?.character?.characterPolicy).slice(0, 4);
  if (!acolyte) return [];
  return [...new Map(starts.map(start => [start[0]!.rust, start])).values()].flatMap(([actor, card]) => {
    const seat = (actor!.ts as string);
    const source = characterCards(engine).find(c => c.controllerSeat === seat && c.id !== card!.rust);
    if (!source) return [];
    return subjects.flatMap(subject => [[0, 0], [0, 3], [1, 3], [1, 6], [2, 6]].map(([pick, steps]) =>
      [actor!, card!, { ts: source, rust: source.id }, same(acolyte.id), same(subject.id), same(pick), same(steps)]));
  });
};
const answerAcolyteSponsorship = (copy: Engine, actor: string, card: CardInstance, source: CardInstance,
  sourceDefinition: string, definition: string, pick: number, steps: number) => {
  copy.state.instances[source.id]!.definitionId = sourceDefinition;
  return answerSponsorship(copy, actor, card, definition, pick, steps);
};
// A card of another seat made a Seeds of Destruction agenda. Arguments are the acting seat, the
// card and the definition.
const seedsCalls = (engine: Engine): ProbeArgument[][] => {
  const definition = [...catalog(engine).values()].find(entry => sponsorBehavior(engine, entry)?.agenda?.agendaRoundPolicy === "seeds");
  if (!definition || engine.state.status !== "playing") return [];
  return engine.state.factions.flatMap(seat => {
    const card = Object.values(engine.state.instances).find(c => c.controllerSeat !== seat.seatId);
    return card ? [[same(seat.seatId), { ts: card, rust: card.id }, same(definition.id)]] : [];
  });
};
const attachmentPairs = (engine: Engine): ProbeArgument[][] => {
  const all = Object.values(engine.state.instances);
  const sources = all.filter(card => (card.zone === "hand" || card.zone === "support") && internal(engine).behavior!(card)
    && (internal(engine).behavior!(card) as { enhancement?: unknown }).enhancement);
  const hosts = all.filter(card => card.zone === "support" || card.zone === "innerCircle" || card.zone === "agenda");
  return sources.slice(0, 8).flatMap(source => hosts.slice(0, 8).map(host => [{ ts: source, rust: source.id }, { ts: host, rust: host.id }]));
};
// Each Multiple Homeworld of the match with other locations, at most 16 pairs.
const homeworldReplacements = (engine: Engine): ProbeArgument[][] => {
  const replacements = cards(engine)
    .filter(([card]) => (internal(engine).behavior!(card!.ts) as { location?: { multipleHomeworld?: boolean } } | undefined)?.location?.multipleHomeworld)
    .slice(0, 4);
  const locations = cards(engine).filter(([card]) => internal(engine).def(card!.ts).primaryType === "location");
  return replacements.flatMap(([replacement]) => locations.filter(([target]) => target!.rust !== replacement!.rust)
    .slice(0, 4).map(([target]) => [replacement!, target!]));
};
// Pairs of cards on the board of different controllers, attacker then target, at most 24.
const attackPairs = (engine: Engine): ProbeArgument[][] => {
  const board = [...characterCards(engine), ...fleetCards(engine)];
  return board.flatMap(attacker => board.filter(target => target.controllerSeat !== attacker.controllerSeat)
    .map(target => [{ ts: attacker, rust: attacker.id }, { ts: target, rust: target.id }])).slice(0, 24);
};
// Lead options of each seat's own characters and fleets, with their previews. TypeScript quotes
// at most sixteen.
const leadMenus = (engine: Engine): ProbeArgument[][] => engine.state.phase !== "action" || engine.state.status !== "playing" ? []
  : engine.state.factions.flatMap(seat => {
    const options = leaderPairs(engine)
      .filter(([leader, fleet]) => (leader!.ts as CardInstance).controllerSeat === seat.seatId && (fleet!.ts as CardInstance).controllerSeat === seat.seatId)
      .slice(0, 16)
      .map(([leader, fleet]) => ({ id: `lead:${leader!.rust}:${fleet!.rust}`, label: "Lead." }));
    return options.length ? [[same(seat.seatId), same(options)]] : [];
  });
const conflictCards = (engine: Engine) => engine.state.status === "playing"
  ? Object.values(engine.state.instances).filter(card => card.zone === "hand" && internal(engine).def(card).primaryType === "conflict")
  : [];
const declarationOptions = (engine: Engine) => {
  const pending = engine.state.pending;
  return pending?.resume.flow === "declare" ? pending.options.slice(0, 8).map(option => [same(pending.chooserSeat), same(option.id)]) : [];
};
const costed = (method: string): ProbeSpec => ({
  method, calls: ownHand, run: (engine: Engine, seat: unknown, card: CardInstance) => internal(engine)[method]!(seat, internal(engine).def(card)),
});
const onCard = (method: string): ProbeSpec => ({
  method, calls: ownHand, run: (engine: Engine, seat: unknown, card: CardInstance) => internal(engine)[method]!(seat, card),
});
const bySource = (engine: Engine): ProbeArgument[][] => ownHand(engine).flatMap(([seat, card]) =>
  (internal(engine).legalSponsors!(seat!.ts, "sponsor") as CardInstance[]).map(source => [seat!, card!, { ts: source, rust: source.id }]));
const each = (...values: unknown[]) => () => values.map(value => [same(value)]);
const catalog = (engine: Engine) => (engine as unknown as { deps: { catalog: Map<string, CardDefinition> } }).deps.catalog;

const ABILITY_NAMES: AbilityName[] = ["diplomacy", "intrigue", "psi", "military", "leadership"];
const MARK_NAMES: MarkName[] = ["conspiracy", "destiny", "doom", "strife", "shadow", "vorlon"];
/** Every card with each value (an ability or a mark). */
const cardsBy = (values: readonly string[]) => (engine: Engine) => cards(engine).flatMap(([card]) => values.map(value => [card, same(value)]));
const definitionOf = (engine: Engine, card: CardInstance) => catalog(engine).get(card.definitionId)!;

const MARKS = ["conspiracy", "destiny", "doom", "strife", "shadow", "vorlon"];
const AGENDA_ROUND_POLICIES = ["chosen", "forging", "mobilization", "seeds", "seizing"];

type EventEngine = {
  def(card: CardInstance): CardDefinition;
  identityAllows(definition: CardDefinition, seat?: string): boolean;
  playDefinitionAllowed(definition: CardDefinition, seat?: string): boolean;
  roundDefinitionAllowed(seat: string, definition: CardDefinition): boolean;
  targetsFor(actor: string, target: string): CardInstance[];
  copiedEventPayment(): { source: CardInstance; copy: unknown } | undefined;
  finalPaymentHooks(): { currentActor?: string };
};
const events = (engine: Engine) => engine as unknown as EventEngine;
// Every card in a hand with its controller, the event cards among them, and the event cards
// with each target an event quote names: none, every seat's ambassador and a missing ID.
const handCards = (engine: Engine) => Object.values(engine.state.instances).filter(card => card.zone === "hand");
const handEvents = (engine: Engine) => handCards(engine).filter(card => catalog(engine).get(card.definitionId)?.primaryType === "event");
const eventsWithController = (engine: Engine) => handEvents(engine).map(card => [same(card.controllerSeat), { ts: card, rust: card.id }]);
const eventTargets = (engine: Engine) => [null, ...engine.state.factions.flatMap(seat => seat.ambassadorInstanceId ? [seat.ambassadorInstanceId] : [])];
const TARGET_KINDS = [
  "none", "faction", "conflict", "any-in-play", "character", "enhancement", "fleet", "character-or-fleet", "controlled-character",
  "supporting-character", "location", "group", "outside", "discard-event", "discard-character", "reversible-event",
];

// Monitored deals (gameplay spine, milestone 16). A deal state built from the probed state is
// installed on a copy, so observing, negotiating and fulfilling run from states without one.
const SEEN_EDITS = ["unprimed", "none", "turn", "closed", "fresh", "left", "finished"] as const;
// A penalty needs the contract's source event play; a state without one gets this record.
const probeEventPlay = (engine: Engine) => ({
  id: "probe-play", definitionId: "probe-definition", playerSeat: engine.state.factions[0]!.seatId,
  sequence: 0, influencePaid: 0, marksRequired: 0, operationIds: [] as string[], reversed: false,
});
const activeSeats = (engine: Engine) => engine.state.factions.filter(seat => !seat.eliminated).map(seat => seat.seatId);
const publicEntries = (engine: Engine) => engine.monitoredDealFacts().entries;
const monitoredTerms = (engine: Engine, first: string, second: string): MonitoredTerms => {
  const turn = engine.state.turn, entries = publicEntries(engine);
  const conflict = engine.state.conflicts.find(item => item.status === "initiated" && !item.faceDown);
  const supporter = conflict?.commitments.find(item => item.role === "support" && (item.seatId === first || item.seatId === second));
  const promisor = supporter?.seatId ?? first, other = promisor === first ? second : first;
  const entry = supporter
    ? { id: supporter.instanceId, generation: supporter.entryGeneration ?? engine.state.instances[supporter.instanceId]!.entryGeneration }
    : entries.filter(item => item.controllerSeat === first && ["character", "fleet"].includes(item.type)).map(({ id, generation }) => ({ id, generation }))[0];
  const duty = { obligatedSeat: first, beneficiarySeat: second };
  const next = { kind: "next" as const, initiatorSeat: second };
  const exact = conflict ? { kind: "exact" as const, conflictId: conflict.id } : next;
  const clauses: MonitoredClause[] = [
    { id: "peace", kind: "no-opposition", ...duty, until: { kind: "match" } },
    { id: "quiet", kind: "no-targeted-conflict", ...duty, until: { kind: "turn", turn } },
    { id: "wary", kind: "no-targeted-conflict", obligatedSeat: second, beneficiarySeat: first, until: { kind: "turn", turn: turn + 1 }, types: ["military", "intrigue"] },
    { id: "war", kind: "no-war", ...duty, until: { kind: "match" }, condition: { kind: "public-event", event: { kind: "turn-started", turn } } },
    { id: "later", kind: "support", ...duty, until: { kind: "match" }, conflict: next, minimum: 1, existingContributions: false, recurrence: { firstTurn: turn, periods: 2 } },
    { id: "after", kind: "no-fleet-attack", ...duty, until: { kind: "match" }, condition: { kind: "clause-fulfilled", clauseId: "promise" } },
    { id: "promise", kind: "support", obligatedSeat: promisor, beneficiarySeat: other, until: { kind: "turn", turn }, conflict: exact, minimum: 0, existingContributions: true },
  ];
  if (entry) clauses.push(
    { id: "commit", kind: "commit", obligatedSeat: promisor, beneficiarySeat: other, until: { kind: "entry-leaves", entry }, conflict: exact, entry },
    { id: "gone", kind: "no-character-attack", ...duty, until: { kind: "match" }, condition: { kind: "public-event", event: { kind: "entry-left", entry: { id: "probe-gone", generation: 1 } } } },
  );
  return { parties: [first, second], clauses };
};
/** Accepted contracts between the first seats, one open context and one drafted context. */
const monitoredDeals = (engine: Engine): MonitoredDealState => {
  const [a, b, c] = activeSeats(engine);
  const clock = { turn: engine.state.turn, sequence: 0, phase: "action" };
  const source = { sourceId: "probe-source", sourceGeneration: 1, sourcePlayId: engine.state.eventPlays[0]?.id ?? "probe-play", monitor: { id: "probe-monitor", generation: 1 }, rotationSequence: 1 };
  const contracts = [[a, b], [b, a], [c ?? a, b]].filter(([x, y]) => x && y && x !== y).map(([first, second], index) => {
    const terms = monitoredTerms(engine, first!, second!);
    return {
      id: `probe-${index}:contract`, contextId: `probe-${index}`, policyVersion: "owner-2026-11-18-v1" as const, source, revision: 1,
      fingerprint: monitoredFingerprint(terms), terms, acceptedAt: clock, audience: "public" as const, status: "active" as const, reversed: false,
      progress: terms.clauses.map(clause => ({
        clauseId: clause.id, period: 0, status: clause.condition ? "waiting" as const : "due" as const,
        ...(clause.condition ? {} : { activatedAt: clock }),
      })),
      fulfillments: [], penalties: [],
    };
  });
  const context = (id: string, status: "available" | "drafting") => ({ id, proposerSeat: a!, source, createdAt: clock, expiresTurn: engine.state.turn, status });
  const drafted: MonitoredTerms = { parties: [a!, b!], clauses: [{ id: "calm", kind: "no-war", obligatedSeat: a!, beneficiarySeat: b!, until: { kind: "match" } }] };
  return {
    contexts: a && b ? [context("probe-open", "available"), context("probe-drafted", "drafting")] : [],
    drafts: a && b ? [{ id: "probe-drafted:draft", contextId: "probe-drafted", revision: 1, fingerprint: monitoredFingerprint(drafted), authorSeat: a, terms: drafted, acceptedBy: [b], audience: [a, b] }] : [],
    contracts, processedEventIds: [],
  };
};
/** Legal and rejected negotiation intents for the installed deal state. */
const monitoredIntents = (engine: Engine): ProbeArgument[][] => {
  const [a, b] = activeSeats(engine);
  if (engine.state.status !== "playing" || !a || !b) return [];
  const deals = monitoredDeals(engine), draft = deals.drafts[0]!, terms = monitoredTerms(engine, a, b);
  const supported = { parties: [a, b], clauses: terms.clauses.filter(clause => clause.id !== "gone") };
  const broken = { parties: [a, b], extra: true, clauses: [
    5,
    { id: "x", kind: "no-war", obligatedSeat: a, beneficiarySeat: a, until: { kind: "never" }, recurrence: { firstTurn: 0, periods: 0 }, condition: { kind: "maybe" }, note: 1 },
    { id: "x", kind: "support", obligatedSeat: a, beneficiarySeat: b, until: { kind: "turn", turn: 0 }, conflict: { kind: "next", initiatorSeat: "nobody", types: [], targetSeat: "nobody" }, minimum: -1 },
    { kind: "commit", obligatedSeat: a, beneficiarySeat: b, until: { kind: "entry-leaves", entry: { id: "nothing", generation: 1 } }, conflict: { kind: "exact", conflictId: "nothing" }, entry: { id: "nothing" }, recurrence: { firstTurn: engine.state.turn, periods: 2 } },
    { id: "v", kind: "vote", obligatedSeat: a, beneficiarySeat: b, until: { kind: "match" }, ballotId: "none", entitlementIds: [], optionId: "yes", votes: "all" },
    { id: "t", kind: "no-targeted-conflict", obligatedSeat: a, beneficiarySeat: b, until: { kind: "match" }, types: ["gossip"], condition: { kind: "public-event", event: { kind: "war-started", parties: [a, a] } } },
  ] };
  const cycle = { parties: [a, b], clauses: ["one", "two"].map((id, index) => ({
    id, kind: "support", obligatedSeat: a, beneficiarySeat: b, until: { kind: "match" }, conflict: { kind: "next", initiatorSeat: b }, minimum: 1, existingContributions: true,
    condition: { kind: "clause-fulfilled", clauseId: index ? "one" : "two" },
  })) };
  const intents: Array<[string, Record<string, unknown>]> = [
    [a, { op: "propose", contextId: "probe-open", terms: supported }],
    [a, { op: "propose", contextId: "probe-open", terms }],
    [a, { op: "propose", contextId: "probe-open", terms: broken }],
    [a, { op: "propose", contextId: "probe-open", terms: cycle }],
    [b, { op: "propose", contextId: "probe-open", terms: supported }],
    [a, { op: "counter", contextId: "probe-open", terms: supported }],
    [b, { op: "counter", contextId: "probe-drafted", terms: supported, expectedRevision: 1 }],
    [a, { op: "accept", contextId: "probe-drafted", revision: 1, fingerprint: draft.fingerprint }],
    [a, { op: "accept", contextId: "probe-drafted", revision: 2, fingerprint: draft.fingerprint }],
    [b, { op: "reject", contextId: "probe-drafted", expectedRevision: 1 }],
    [a, { op: "abandon", contextId: "probe-open" }],
    [a, { op: "abandon", contextId: "probe-drafted", expectedRevision: 5 }],
    [a, { op: "withdraw", contextId: "probe-open" }],
  ];
  return intents.map(([actor, intent]) => [same(deals), same(actor), same(intent)]);
};

// Milestone 17: joining conflicts, the support evaluation and the preflights.
const joinOptions = (engine: Engine): Array<[string, string]> => engine.state.status !== "playing" || engine.state.phase !== "action" ? [] :
  engine.state.conflicts.filter(conflict => conflict.status === "initiated").flatMap(conflict => activeSeats(engine)
    .flatMap(seat => (internal(engine).participationOptions!(seat, conflict, false) as Array<{ id: string }>)
      .map(option => [seat, option.id] as [string, string]))).slice(0, 10);
const joinNow = (copy: Engine, actor: string, option: string) => {
  copy.state.pending = null;
  internal(copy).participate!(actor, option);
  return internal(copy).promptMonitoredPsi!();
};
/** The installed deals with the "promise" duty changed. */
const promised = (engine: Engine, change: Record<string, unknown>): MonitoredDealState => {
  const deals = structuredClone(monitoredDeals(engine));
  for (const contract of deals.contracts) {
    contract.terms.clauses = contract.terms.clauses.map(clause => clause.id === "promise" ? { ...clause, ...change } as MonitoredClause : clause);
  }
  return deals;
};
/** One accepted contract between the actor and another seat. */
const dealsBetween = (engine: Engine, actor: string, other: string): MonitoredDealState => {
  const deals = structuredClone(monitoredDeals(engine)), contract = deals.contracts[0]!;
  contract.terms = monitoredTerms(engine, actor, other);
  contract.fingerprint = monitoredFingerprint(contract.terms);
  contract.progress = contract.terms.clauses.map(clause => ({
    clauseId: clause.id, period: 0, status: clause.condition ? "waiting" as const : "due" as const,
    ...(clause.condition ? {} : { activatedAt: contract.acceptedAt }),
  }));
  deals.contracts = [contract];
  return deals;
};
const inCommand = (copy: Engine, deals: MonitoredDealState, actor: string) => {
  copy.state.monitoredDeals = structuredClone(deals);
  const engine = copy as unknown as { commandCheckpoint?: unknown; executingCommand?: unknown };
  engine.commandCheckpoint = structuredClone(copy.state);
  engine.executingCommand = { actor, command: { kind: "probe", args: {} } };
};
const outOfCommand = (copy: Engine) => {
  const engine = copy as unknown as { commandCheckpoint?: unknown; executingCommand?: unknown };
  delete engine.commandCheckpoint;
  delete engine.executingCommand;
};

/** The deal forbids one kind of attack on one seat; a breaching attack throws the staged warning. */
const attackBans = (engine: Engine, actor: string, other: string, kind: "no-character-attack" | "no-fleet-attack"): MonitoredDealState => {
  const deals = dealsBetween(engine, actor, other), contract = deals.contracts[0]!;
  contract.terms = { parties: [actor, other], clauses: [{ id: "ban", kind, obligatedSeat: actor, beneficiarySeat: other, until: { kind: "match" } }] };
  contract.fingerprint = monitoredFingerprint(contract.terms);
  contract.progress = [{ clauseId: "ban", period: 0, status: "due", activatedAt: contract.acceptedAt }];
  return deals;
};

// Milestone 19: leading a fleet, with the cards as they are, readied, and with the fleet committed.
const leadCalls = (engine: Engine): ProbeArgument[][] => engine.state.status !== "playing" || engine.state.phase !== "action" ? []
  : characterCards(engine).flatMap(leader => fleetCards(engine).filter(fleet => fleet.controllerSeat === leader.controllerSeat)
    .map(fleet => [same(leader.controllerSeat), same(leader.id), same(fleet.id)])).slice(0, 12);
const leadNow = (copy: Engine, actor: string, leaderId: string, fleetId: string) => {
  copy.state.pending = null;
  return internal(copy).lead!(actor, leaderId, fleetId);
};
const readyLead = (copy: Engine, ids: string[]) => {
  for (const id of ids) {
    const card = copy.state.instances[id]!;
    card.rotated = false; card.neutralized = false; card.neutralizedAtTurn = null;
  }
};

export const PROBES: readonly ProbeSpec[] = [
  { method: "lead", mutates: true, calls: leadCalls, run: leadNow },
  { method: "leadReadied", variantOf: "lead", mutates: true, calls: leadCalls,
    run: (copy: Engine, actor: string, leaderId: string, fleetId: string) => {
      readyLead(copy, [leaderId, fleetId]);
      return leadNow(copy, actor, leaderId, fleetId);
    } },
  { method: "leadCommitted", variantOf: "lead", mutates: true,
    calls: engine => engine.state.conflicts.some(conflict => conflict.status === "initiated") ? leadCalls(engine) : [],
    run: (copy: Engine, actor: string, leaderId: string, fleetId: string) => {
      readyLead(copy, [leaderId, fleetId]);
      const fleet = copy.state.instances[fleetId]!;
      fleet.rotated = true;
      copy.state.conflicts.find(conflict => conflict.status === "initiated")!.commitments.push({
        instanceId: fleet.id, seatId: fleet.controllerSeat, sideSeat: fleet.controllerSeat, role: "support",
        entryGeneration: fleet.entryGeneration, sourceAbility: "military", asAbility: "military",
      });
      return leadNow(copy, actor, leaderId, fleetId);
    } },
  {
    method: "attackMonitored", variantOf: "attack", mutates: true,
    calls: engine => engine.state.status !== "playing" || engine.state.phase !== "action" ? [] : Object.values(engine.state.instances)
      .filter(card => card.zone === "support" || card.zone === "innerCircle")
      .flatMap(card => engine.state.conflicts.filter(conflict => conflict.status === "initiated")
        .flatMap(conflict => (internal(engine).attackTargets!(card, conflict) as CardInstance[])
          .filter(target => target.controllerSeat !== card.controllerSeat)
          .flatMap(target => (["no-character-attack", "no-fleet-attack"] as const)
            .map(kind => [same(attackBans(engine, card.controllerSeat, target.controllerSeat, kind)), same(card.controllerSeat), same(`attack:${card.id}:${target.id}:${conflict.id}`)]))))
      .slice(0, 8),
    run: (copy: Engine, deals: MonitoredDealState, actor: string, option: string) => {
      copy.state.pending = null;
      inCommand(copy, deals, actor);
      try { return internal(copy).attack!(actor, option); }
      finally { outOfCommand(copy); }
    },
  },
  {
    method: "participate", mutates: true,
    calls: engine => joinOptions(engine).map(([actor, option]) => [same(actor), same(option)]),
    run: joinNow,
  },
  {
    method: "participateFulfilling", variantOf: "participate", mutates: true,
    calls: engine => activeSeats(engine).length > 1
      ? joinOptions(engine).map(([actor, option]) => [same(monitoredDeals(engine)), same(actor), same(option)]) : [],
    run: (copy: Engine, deals: MonitoredDealState, actor: string, option: string) => {
      const entry = copy.state.instances[option.split(":")[1]!]!;
      copy.state.monitoredDeals = structuredClone(deals);
      copy.state.monitoredFulfillment = { actor, contractId: "probe-0:contract", clauseId: "promise", actionId: option, entry: { id: entry.id, generation: entry.entryGeneration } };
      return joinNow(copy, actor, option);
    },
  },
  {
    method: "monitoredSupportCheckpoint", mutates: true,
    calls: engine => engine.state.status !== "playing" || activeSeats(engine).length < 2 ? [] : engine.state.conflicts
      .filter(conflict => conflict.status === "initiated" && conflict.commitments.length)
      .flatMap(conflict => [{}, { minimum: 99 }, { minimum: 1, existingContributions: false }]
        .map(change => [same(promised(engine, change)), { ts: conflict.id, rust: conflict.id }, same(probeEventPlay(engine))])),
    run: (copy: Engine, deals: MonitoredDealState, id: string, play: Engine["state"]["eventPlays"][number]) => {
      if (!copy.state.eventPlays.length) copy.state.eventPlays.push(structuredClone(play));
      copy.state.monitoredDeals = structuredClone(deals);
      delete copy.state.monitoredSeen;
      copy.primeMonitoredPublicState();
      return internal(copy).monitoredSupportCheckpoint!(copy.state.conflicts.find(conflict => conflict.id === id)!);
    },
  },
  {
    method: "monitoredDeclarationPreflight", mutates: true,
    calls: engine => engine.state.status !== "playing" ? [] : Object.values(engine.state.instances)
      .filter(card => !!(internal(engine).behavior!(card) as { conflict?: { targetFaction?: unknown } } | undefined)?.conflict?.targetFaction)
      .slice(0, 4)
      .flatMap(card => activeSeats(engine).filter(seat => seat !== card.controllerSeat)
        .map(other => [same(dealsBetween(engine, card.controllerSeat, other)), same(card.controllerSeat), same(card.id)])),
    run: (copy: Engine, deals: MonitoredDealState, actor: string, id: string) => {
      copy.state.instances[id]!.zone = "hand";
      const seat = copy.state.factions.find(item => item.seatId === actor);
      if (seat) seat.conflictDeclared = false;
      inCommand(copy, deals, actor);
      try { return internal(copy).monitoredDeclarationPreflight!(actor, copy.state.instances[id]!); }
      finally { outOfCommand(copy); }
    },
  },
  {
    method: "monitoredDeclaredTargets", mutates: true,
    calls: engine => engine.state.status !== "playing" || activeSeats(engine).length < 2 ? [] : engine.state.conflicts.slice(0, 4)
      .flatMap(conflict => activeSeats(engine).filter(seat => seat !== conflict.initiatorSeat)
        .map(other => [same(dealsBetween(engine, conflict.initiatorSeat, other)), { ts: conflict.id, rust: conflict.id }, same(other), same(probeEventPlay(engine))])),
    run: (copy: Engine, deals: MonitoredDealState, id: string, target: string, play: Engine["state"]["eventPlays"][number]) => {
      if (!copy.state.eventPlays.length) copy.state.eventPlays.push(structuredClone(play));
      copy.state.monitoredDeals = structuredClone(deals);
      const conflict = copy.state.conflicts.find(item => item.id === id)!;
      conflict.status = "declared";
      conflict.civicTargets = [target];
      delete conflict.monitoredInitiator;
      return internal(copy).monitoredDeclaredTargets!();
    },
  },
  {
    method: "monitoredClosingAction", mutates: true,
    calls: engine => engine.state.status !== "playing" || engine.state.phase !== "action" ? [] : activeSeats(engine)
      .flatMap(actor => activeSeats(engine).filter(other => other !== actor)
        .map(other => [same(dealsBetween(engine, actor, other)), same(actor)])).slice(0, 6),
    run: (copy: Engine, deals: MonitoredDealState, actor: string) => {
      inCommand(copy, deals, actor);
      try { return internal(copy).monitoredClosingAction!(); }
      finally { outOfCommand(copy); }
    },
  },
  { method: "monitoredAcceptanceOpen", calls: () => [[]] },
  { method: "monitoredDealFacts", calls: () => [[]] },
  { method: "monitoredTargetSeats", calls: engine => engine.state.conflicts.map(conflict => [{ ts: conflict, rust: conflict.id }]) },
  {
    method: "monitoredObserveNative", mutates: true,
    calls: engine => engine.state.status === "playing" && activeSeats(engine).length > 1
      ? SEEN_EDITS.map(edit => [same(monitoredDeals(engine)), same(edit), same(probeEventPlay(engine))]) : [],
    run: (copy: Engine, deals: MonitoredDealState, edit: string, play: Engine["state"]["eventPlays"][number]) => {
      if (!copy.state.eventPlays.length) copy.state.eventPlays.push(structuredClone(play));
      copy.state.monitoredDeals = structuredClone(deals);
      delete copy.state.monitoredSeen;
      if (edit !== "unprimed") copy.primeMonitoredPublicState();
      const seen = copy.state.monitoredSeen as MatchSeen | undefined;
      if (seen && edit === "turn") { seen.phase = "action"; copy.state.turn += 1; }
      if (seen && edit === "closed") { seen.phase = "action"; copy.state.phase = "resolution"; }
      if (seen && (edit === "fresh" || edit === "finished")) { seen.conflicts = []; seen.commitments = []; seen.wars = []; seen.eliminated = []; }
      if (seen && edit === "left") seen.entries.push({ id: "probe-gone", generation: 1 });
      if (edit === "finished") copy.state.status = "finished";
      return internal(copy).monitoredObserveNative!();
    },
  },
  {
    method: "monitoredNativeCommand", mutates: true, calls: monitoredIntents,
    run: (copy: Engine, deals: MonitoredDealState, actor: string, intent: unknown) => {
      copy.state.monitoredDeals = structuredClone(deals);
      return internal(copy).monitoredNativeCommand!(actor, structuredClone(intent));
    },
  },
  {
    method: "monitoredFulfillmentChoices", mutates: true,
    calls: engine => engine.state.status === "playing" && engine.state.pending && activeSeats(engine).length > 1
      ? [[same(monitoredDeals(engine)), same(engine.state.pending.chooserSeat)]] : [],
    run: (copy: Engine, deals: MonitoredDealState, actor: string) => {
      copy.state.monitoredDeals = structuredClone(deals);
      return internal(copy).monitoredFulfillmentChoices!(actor);
    },
  },
  { method: "activeAgenda", calls: seats },
  { method: "activeHostEnhancements", calls: engine => Object.values(engine.state.instances).filter(card => card.zone === "support" || card.zone === "innerCircle").map(card => [{ ts: card, rust: card.id }]), run: (engine: Engine, host: CardInstance) => internal(engine).activeHostEnhancements!(host) },
  // The attack damage pipeline: resistance and modifiers for pairs of board cards, and each
  // legal attack run whole on a copy.
  {
    method: "resist",
    calls: engine => attackPairs(engine).flatMap(([attacker, target]) => [[1, false, "diplomacy", true], [9, false, "military", true], [7, true, "psi", true], [5, false, "intrigue", false]]
      .map(([amount, half, ability, attacked]) => [target!, same(amount), same(ability), same(half), attacker!, same(attacked)])),
    run: (engine: Engine, card: CardInstance, amount: number, ability: string, half: boolean, opponent: CardInstance, attacked: boolean) =>
      internal(engine).resist!(card, amount, ability, half, opponent, attacked),
  },
  { method: "canCycleHand", calls: engine => Object.values(engine.state.instances).filter(card => card.zone === "agenda").map(card => [same(card.controllerSeat), { ts: card, rust: card.id }]), run: (engine: Engine, actor: string, source: CardInstance) => internal(engine).canCycleHand!(actor, source) },
  { method: "medicalPakmara", calls: () => [[]], run: (engine: Engine) => internal(engine).medicalPakmara!() },
  { method: "medicalDonors", mutates: true, calls: seatIds,
    run: (copy: Engine, actor: string) => internal(copy).medicalDonors!(actor) },
  { method: "markTotal", calls: engine => [...characterCards(engine), ...fleetCards(engine)].flatMap(card => MARKS.map(mark => [{ ts: card, rust: card.id }, same(mark)])) },
  { method: "outgoingDamage", calls: engine => [...characterCards(engine), ...fleetCards(engine)].flatMap(card => ABILITY_NAMES.map(ability => [{ ts: card, rust: card.id }, same(ability)])) },
  { method: "attackOutgoingBonus", calls: engine => [...characterCards(engine), ...fleetCards(engine)].map(card => [{ ts: card, rust: card.id }]), run: (engine: Engine, card: CardInstance) => internal(engine).attackOutgoingBonus!(card) },
  { method: "agendaFleetAttackBonus", calls: engine => fleetCards(engine).flatMap(attacker => fleetCards(engine).map(target => [{ ts: attacker, rust: attacker.id }, { ts: target, rust: target.id }])), run: (engine: Engine, attacker: CardInstance, target: CardInstance) => internal(engine).agendaFleetAttackBonus!(attacker, target) },
  { method: "participantFleets", calls: engine => engine.state.conflicts.map(conflict => [{ ts: conflict, rust: conflict.id }]), run: (engine: Engine, conflict: import("../../packages/engine-kernel/src/model").ConflictState) => internal(engine).participantFleets!(conflict) },
  { method: "strifeAttackDamage", calls: attackPairs },
  {
    method: "attack", mutates: true,
    calls: engine => engine.state.status !== "playing" || engine.state.phase !== "action" ? [] : Object.values(engine.state.instances)
      .filter(card => card.zone === "support" || card.zone === "innerCircle")
      .flatMap(card => engine.state.conflicts.filter(conflict => conflict.status === "initiated")
        .flatMap(conflict => (internal(engine).attackTargets!(card, conflict) as CardInstance[])
          .map(target => [same(card.controllerSeat), same(`attack:${card.id}:${target.id}:${conflict.id}`)])))
      .slice(0, 8),
    run: (copy: Engine, actor: string, option: string) => { copy.state.pending = null; return internal(copy).attack!(actor, option); },
  },
  // Each ordinary attack outside a conflict run whole on a copy (gameplay spine, milestone 31).
  {
    method: "attackOutside", variantOf: "attack", mutates: true,
    calls: engine => engine.state.status !== "playing" || engine.state.phase !== "action" ? [] : [...characterCards(engine), ...fleetCards(engine)]
      .flatMap(card => (internal(engine).outsideAttackTargets!(card, false, false, card.controllerSeat) as CardInstance[])
        .map(target => [same(card.controllerSeat), same(`attack:${card.id}:${target.id}:outside`)]))
      .slice(0, 8),
    run: (copy: Engine, actor: string, option: string) => { copy.state.pending = null; return internal(copy).attack!(actor, option); },
  },
  // The planning card view with its damage readout: as it stands, and harmed first on a copy.
  { method: "planningCardView", calls: engine => [...characterCards(engine), ...fleetCards(engine)].map(card => [{ ts: card, rust: card.id }]) },
  {
    method: "planningCardViewHarmed", variantOf: "planningCardView", mutates: true,
    calls: engine => [...characterCards(engine), ...fleetCards(engine)].slice(0, 8)
      .flatMap(card => ["normal", "severe", "neutralized", "ignored"].map(harm => [same(card.id), same(harm)])),
    run: (copy: Engine, id: string, harm: string) => {
      const card = copy.state.instances[id]!;
      if (harm === "normal") card.normalDamage += 1;
      else if (harm === "severe") card.severeDamage += 1;
      else if (harm === "neutralized") card.neutralized = true;
      else { card.normalDamage += 2; card.ignoreNormalDamageUntilEot = true; }
      return internal(copy).planningCardView!(card);
    },
  },
  { method: "activeIsaMembers", calls: () => [[]] },
  { method: "activeParticipantPolicies", calls: () => [[]] },
  // Sponsorship costs and legality, for each hand card with its owner.
  {
    // Rust answers each plan's card as its ID.
    method: "alternatePricingPlans", calls: seatIds,
    run: (engine: Engine, seatId: string) => (internal(engine).alternatePricingPlans!(seatId) as Array<{ card: CardInstance }>)
      .map(plan => ({ ...plan, card: plan.card.id })),
  },
  costed("factionCostDelta"),
  costed("sponsorBaseCost"),
  costed("calculateSponsorCost"),
  costed("sponsorCost"),
  costed("appliedSponsorshipDiscount"),
  onCard("sponsorInstanceCost"),
  onCard("canSponsor"),
  onCard("ancientSponsorshipAvailable"),
  { method: "sponsorPayable", calls: ownHand, run: (engine: Engine, seat: unknown, card: CardInstance) => internal(engine).sponsorPayable!(seat, internal(engine).def(card), 5) },
  { method: "canSponsorRequirements", variantOf: "canSponsor", calls: ownHand, run: (engine: Engine, seat: unknown, card: CardInstance) => internal(engine).canSponsor!(seat, card, false, true) },
  { method: "sponsorshipSponsors", calls: ownHand, run: (engine: Engine, seat: unknown, card: CardInstance) => (internal(engine).sponsorshipSponsors!(seat, card) as CardInstance[]).map(source => source.id) },
  { method: "optionalSponsorSavings", calls: ownHand, run: (engine: Engine, seat: unknown, card: CardInstance) => internal(engine).optionalSponsorSavings!(seat, card, "sponsor") },
  { method: "vorlonDreamPotential", calls: ownHand, run: (engine: Engine, seat: unknown, card: CardInstance) => internal(engine).vorlonDreamPotential!(seat, card, "sponsor") },
  {
    // Each hand card against each source that may sponsor, with the source's legality and affordability.
    method: "enhancementSponsorLegal", calls: bySource,
    run: (engine: Engine, _seat: unknown, card: CardInstance, source: CardInstance) => internal(engine).enhancementSponsorLegal!(card, source),
  },
  {
    method: "sponsorAffordable", calls: bySource,
    run: (engine: Engine, seat: unknown, card: CardInstance, source: CardInstance) => internal(engine).sponsorAffordable!(seat, card, source),
  },
  // Mutators: each runs on a copy of the engine in both languages.
  { method: "agendaRoundObserve", calls: () => [[]], mutates: true },
  { method: "agendaVictoryHomeAllowances", calls: () => [[]], mutates: true },
  { method: "assumeSinclairReplacement", calls: () => [[]], mutates: true },
  { method: "checkShadowWarThreshold", calls: () => [[]], mutates: true },
  { method: "forgetDeckOrder", calls: seatIds, mutates: true },
  {
    // A public and a chooser event, with and without a seat.
    method: "log", mutates: true,
    calls: engine => [["public", "Probe event.", undefined], ["chooser", "Probe choice.", engine.state.factions[0]?.seatId]]
      .map(([visibility, summary, seat]) => [same(visibility), same(summary), { ts: seat, rust: seat ?? null }]),
  },
  // Re-prompting the pending choice, the one well-formed choice a state carries.
  { method: "prompt", calls: engine => engine.state.pending ? [[same(engine.state.pending)]] : [], mutates: true },
  { method: "reconcileDiscardLedger", calls: () => [[]], mutates: true },
  // The reconciles every command runs around dispatch, and the pump that resolves what they queue.
  { method: "observeContextualMarkGains", calls: () => [[]], mutates: true },
  { method: "omenPrimeDirectProviders", calls: () => [[]], mutates: true },
  { method: "politicsReconcile", calls: () => [[]], mutates: true },
  { method: "pump", calls: () => [[]], mutates: true },
  // The match start (gameplay spine, milestone 1), run on whatever state the command left.
  { method: "calculateInitiative", calls: () => [[]], mutates: true },
  { method: "completeVerdictReveal", calls: () => [[]], mutates: true },
  // The Action Round answers (gameplay spine, milestone 2).
  { method: "canHeal", calls: cards },
  // Whether a window before an attack's damage is ruled out (gameplay spine, milestone 15), asked
  // with an attack context of two opposing board cards, which is put back afterwards.
  {
    method: "anyContingencyMatches",
    calls: engine => Object.values(engine.state.instances).some(card => card.faceDown && card.attachedTo
      || getBehavior(definitionOf(engine, card).behaviorId)?.character?.captainContingencySearch) ? attackPairs(engine) : [],
    run: (engine: Engine, attacker: CardInstance, target: CardInstance) => {
      const state = engine.state, previous = state.attackContext;
      state.attackContext = { actor: attacker.controllerSeat, attackOption: `attack:${attacker.id}:${target.id}:outside`, attackerId: attacker.id,
        targetId: target.id, attackerGeneration: attacker.entryGeneration, targetGeneration: target.entryGeneration, conflictId: "outside" } as never;
      try { return internal(engine).anyContingencyMatches!("preAttack"); }
      finally { if (previous === undefined) delete state.attackContext; else state.attackContext = previous; }
    },
  },
  // The assist and outside attack options (gameplay spine, milestone 15), for every board card.
  { method: "canAssist", calls: engine => engine.state.factions.flatMap(seat => characterCards(engine).map(card => [same(seat.seatId), { ts: card, rust: card.id }])) },
  {
    method: "outsideAttackTargets",
    calls: engine => [...characterCards(engine), ...fleetCards(engine)].map(card => [{ ts: card, rust: card.id }]),
    run: (engine: Engine, card: CardInstance) => (internal(engine).outsideAttackTargets!(card, false, false, card.controllerSeat) as CardInstance[]).map(target => target.id),
  },
  // Repairs (gameplay spine, milestone 15): every board fleet and location with its controller, as
  // it stands, and readied and damaged on a copy.
  { method: "canRepair", calls: engine => repairCards(engine).flatMap(card => engine.state.factions.filter(seat => seat.seatId === card.controllerSeat)
    .map(seat => [{ ts: seat, rust: seat.seatId }, { ts: card, rust: card.id }])) },
  {
    method: "canRepairHarmed", variantOf: "canRepair", mutates: true,
    calls: engine => repairCards(engine).slice(0, 8).flatMap(card => [1, 3].map(damage => [same(card.id), same(damage)])),
    run: (copy: Engine, id: string, damage: number) => {
      const card = copy.state.instances[id]!;
      card.normalDamage = damage; card.rotated = false; card.neutralized = false;
      const e = internal(copy), actor = card.controllerSeat;
      const free = (e.freeRepairSources!(actor, card) as CardInstance[]).map(source => ({ id: source.id, preview: e.freeRepairRecoveryPreview!(card, source) }));
      const repairable = e.canRepair!(copy.state.factions.find(seat => seat.seatId === actor), card) as boolean;
      return { repairable, choices: repairable ? e.repairRecoveryChoices!(card) : [], free };
    },
  },
  // Promotion (gameplay spine, milestone 4), for each supporting card with its controller.
  { method: "canPromote", calls: ownSupport },
  { method: "canPromoteRequirements", variantOf: "canPromote", calls: ownSupport, run: (engine: Engine, seat: unknown, card: CardInstance) => internal(engine).canPromote!(seat, card, true) },
  { method: "promotionCost", calls: ownSupport },
  { method: "promotionPermission", calls: cards },
  { method: "promotionRestriction", calls: cards },
  // Leading and alyt (gameplay spine, milestone 4): characters against the fleets in play.
  { method: "fleetLeaderAllowed", calls: leaderPairs },
  { method: "fleetLeaderAdmissionAllowed", calls: leaderPairs },
  { method: "fleetHasLeaderSpace", calls: engine => leaderPairs(engine).map(([leader, fleet]) => [fleet!, leader!]) },
  { method: "alytLegal", calls: leaderPairs },
  { method: "chainOfCommandBlocksLead", calls: engine => characterCards(engine).map(card => [{ ts: card, rust: card.id }]) },
  { method: "abilityDevelopmentPreview", calls: engine => leaderPairs(engine).map(([leader, fleet]) => [same((leader!.ts as CardInstance).controllerSeat), leader!, fleet!]) },
  // The same preview without a leader target, for each card with an activated ability.
  { method: "abilityDevelopmentPreviewBoard", variantOf: "abilityDevelopmentPreview",
    calls: engine => engine.state.status !== "playing" ? [] : [...new Set(activations(engine).map(({ card }) => card))]
      .map(card => [same(card.controllerSeat), { ts: card, rust: card.id }]),
    run: (engine: Engine, actor: string, source: CardInstance) => internal(engine).abilityDevelopmentPreview!(actor, source) },
  { method: "defenseTreatyAuthority", calls: engine => fleetCards(engine).flatMap(fleet => engine.state.factions.map(seat => [same(seat.seatId), { ts: fleet, rust: fleet.id }])) },
  { method: "highestBid", calls: () => [[]] },
  // Participation and the strength its labels report, for each conflict in play.
  {
    method: "participationOptions",
    calls: engine => engine.state.conflicts.flatMap(conflict => engine.state.factions.map(seat => [same(seat.seatId), { ts: conflict, rust: conflict.id }])),
  },
  {
    method: "canParticipate",
    calls: engine => engine.state.conflicts.flatMap(conflict => Object.values(engine.state.instances)
      .filter(card => card.zone === "support" || card.zone === "innerCircle")
      .flatMap(card => ["support", "oppose"].map(role => [{ ts: card, rust: card.id }, { ts: conflict, rust: conflict.id }, same(role)]))),
  },
  { method: "conflictStrength", calls: engine => engine.state.conflicts.map(conflict => [{ ts: conflict, rust: conflict.id }]), run: (engine: Engine, conflict: unknown) => {
    const totals = internal(engine).conflictStrength!(conflict) as { support: number; opposition: number; opposingParticipants: number };
    return { support: totals.support, opposition: totals.opposition, opposingParticipants: totals.opposingParticipants };
  } },
  { method: "observeMarkedCardPlays", calls: () => [[]], mutates: true },
  // Activation options (gameplay spine, milestone 18): each ability of a card on the board against
  // the cards on the board, the conflicts and no target, and its availability to every seat.
  { method: "activatedTargetLegal", calls: engine => activations(engine).flatMap(({ card, index }) =>
    [null, ...Object.values(engine.state.instances).filter(target => target.zone === "support" || target.zone === "innerCircle").map(target => target.id),
      ...engine.state.conflicts.map(conflict => conflict.id)].map(target => [{ ts: card, rust: card.id }, same(index), same(target)])),
    run: (engine: Engine, source: CardInstance, index: number, targetId: string | null) => {
      const e = internal(engine);
      return e.activatedTargetLegal!(source.controllerSeat, source, (e.activationChoices!(source) as unknown[])[index], targetId ? engine.state.instances[targetId] : undefined, targetId ?? undefined);
    } },
  { method: "sharedActivationAvailable", calls: engine => activations(engine).flatMap(({ card, index }) =>
    engine.state.factions.map(seat => [same(seat.seatId), { ts: card, rust: card.id }, same(index)])),
    run: (engine: Engine, actor: string, source: CardInstance, index: number) => {
      const e = internal(engine);
      return e.sharedActivationAvailable!(actor, source, (e.activationChoices!(source) as unknown[])[index]);
    } },
  // beginActivate on a copy, as the board stands and with it readied and influence added.
  { method: "beginActivate", mutates: true, calls: engine => activationStarts(engine),
    run: (copy: Engine, actor: string, source: CardInstance) => {
      copy.state.pending = null;
      return internal(copy).beginActivate!(actor, source.id) ?? null;
    } },
  { method: "beginActivateReadied", variantOf: "beginActivate", mutates: true, calls: engine => activationStarts(engine),
    run: (copy: Engine, actor: string, source: CardInstance) => {
      copy.state.pending = null;
      readyBoard(copy);
      return internal(copy).beginActivate!(actor, source.id) ?? null;
    } },
  // An aftermath played on a copy, through its target prompt.
  { method: "playAftermath", variantOf: "resolveAftermath", mutates: true, calls: aftermathPlays, run: aftermathProbe(false) },
  { method: "playAftermathReadied", variantOf: "resolveAftermath", mutates: true, calls: aftermathPlays, run: aftermathProbe(true) },
  { method: "finishAftermathPlay", mutates: true, calls: aftermathFinishes,
    run: (copy: Engine, actor: string, card: CardInstance, conflict: { id: string }, target: string | null) => {
      const live = scoredCopy(copy, conflict, true, false);
      return internal(copy).finishAftermathPlay!(actor, copy.state.instances[card.id], live, target ? [target] : []) ?? null;
    } },
  { method: "casualtyAftermath", variantOf: "finishAftermathPlay", mutates: true, calls: casualtyAftermaths, run: casualtyAftermathProbe },
  { method: "casualtyTreatment", variantOf: "beginPlay", mutates: true, calls: casualtyTreatments, run: casualtyTreatmentProbe },
  { method: "casualtyBoard", variantOf: "casualtyPayers", calls: seatIds, run: casualtyBoard },
  { method: "casualtyTargetLegal", calls: engine => engine.state.factions.flatMap(seat => characterCards(engine).slice(0, 12)
    .flatMap(card => ["suicide", "expendable", "not-for-you"].map(kind => [same(seat.seatId), same(kind), { ts: card, rust: card.id }]))) },
  // An event play on a copy: the prompt or the whole play that follows.
  { method: "beginPlay", mutates: true, calls: playStarts, run: playProbe("beginPlay", false) },
  { method: "beginPlayReadied", variantOf: "beginPlay", mutates: true, calls: playStarts, run: playProbe("beginPlay", true) },
  { method: "finishPlay", mutates: true, calls: playFinishes, run: playProbe("finishPlay", false) },
  { method: "finishPlayReadied", variantOf: "finishPlay", mutates: true, calls: playFinishes, run: playProbe("finishPlay", true) },
  { method: "playAnswer", variantOf: "beginPlay", mutates: true, calls: playAnswers, run: answerPlay },
  { method: "sponsorActionTargets", calls: sponsorModes },
  { method: "sponsorEventAnswer", variantOf: "beginPlay", mutates: true, calls: sponsorEvents, run: answerSponsorEvent },
  // A sponsorship on a copy: the prompt or the whole entry that follows.
  { method: "beginSponsor", mutates: true, calls: sponsorStarts, run: sponsorProbe("beginSponsor", false) },
  { method: "beginSponsorReadied", variantOf: "beginSponsor", mutates: true, calls: sponsorStarts, run: sponsorProbe("beginSponsor", true) },
  { method: "finishSponsor", mutates: true, calls: sponsorFinishes, run: sponsorProbe("finishSponsor", false) },
  { method: "finishSponsorReadied", variantOf: "finishSponsor", mutates: true, calls: sponsorFinishes, run: sponsorProbe("finishSponsor", true) },
  { method: "enhancementAttachmentLegal", calls: attachmentPairs },
  // Two occurrences in one action: the second adds nothing.
  { method: "agendaRoundSeedsOccurrence", mutates: true, calls: seedsCalls,
    run: (copy: Engine, target: string, card: CardInstance, definition: string) => {
      const source = copy.state.instances[card.id]!;
      source.zone = "agenda"; source.faceDown = false; source.neutralized = false; source.definitionId = definition;
      copy.state.phase = "action"; copy.state.actionOpportunitySeat = target;
      internal(copy).agendaRoundSeedsOccurrence!(target);
      return internal(copy).agendaRoundSeedsOccurrence!(target) ?? null;
    } },
  { method: "sponsorAnswerHost", variantOf: "beginSponsor", mutates: true, calls: hostSwaps, run: answerSponsorship },
  { method: "sponsorAnswerAcolyte", variantOf: "beginSponsor", mutates: true, calls: acolyteCalls, run: answerAcolyteSponsorship },
  // An attachment of the pair, whether or not the source is in play.
  { method: "applyAttachEnhancement", mutates: true, calls: attachmentPairs,
    run: (copy: Engine, source: CardInstance, host: CardInstance) => {
      copy.state.pending = null;
      return internal(copy).applyAttachEnhancement!(source.controllerSeat, source.id, host.id, true) ?? null;
    } },
  // homeworldReplacementLegal with the replacement in its owner's hand and the target in play as
  // the owner's racial Homeworld.
  { method: "homeworldReplacementLegal", mutates: true, calls: homeworldReplacements,
    run: (copy: Engine, card: CardInstance, other: CardInstance) => {
      const replacement = copy.state.instances[card.id]!, target = copy.state.instances[other.id]!;
      replacement.zone = "hand";
      target.zone = "support";
      target.controllerSeat = replacement.ownerSeat;
      target.racialHomeworldRace = copy.state.factions.find(seat => seat.seatId === replacement.ownerSeat)!.race;
      return internal(copy).homeworldReplacementLegal!(replacement.ownerSeat, target, replacement);
    } },
  // agendaRoundEnter for each agenda with a round policy, face up and without its round data.
  { method: "agendaRoundEnter", mutates: true,
    calls: engine => cards(engine).filter(([card]) => (internal(engine).behavior!(card!.ts) as { agenda?: { agendaRoundPolicy?: string } } | undefined)?.agenda?.agendaRoundPolicy).slice(0, 8),
    run: (copy: Engine, card: CardInstance) => {
      const agenda = copy.state.instances[card.id]!;
      agenda.faceDown = false;
      delete agenda.agendaRoundData;
      internal(copy).agendaRoundEnter!(agenda);
      return null;
    } },
  // observeMarkedCardPlays with this turn's plays unobserved, then the First One location prompt
  // answered at option `pick`.
  { method: "elderRotation", variantOf: "observeMarkedCardPlays", mutates: true,
    calls: engine => engine.state.status === "playing" ? [[same(0)], [same(1)]] : [],
    run: (copy: Engine, pick: number) => {
      const e = internal(copy);
      copy.state.pending = null;
      copy.state.observedMarkedPlays = [];
      e.observeMarkedCardPlays!();
      const answered: string[] = [];
      for (let step = 0; step < 3; step++) {
        const pending = copy.state.pending as PendingChoice | null;
        if (!pending || pending.resume.flow !== "elder-location-rotate") break;
        const option = pending.options[pick % pending.options.length]!;
        const error = e.submitChoice!(pending.chooserSeat, { decisionId: pending.decisionId, optionIds: [option.id] }) as { message: string } | null;
        if (error) { answered.push(error.message); break; }
        answered.push(option.id);
      }
      return answered;
    } },
  // beginSponsor on the readied board, then answers to its prompts, at option `pick`.
  { method: "sponsorAnswer", variantOf: "beginSponsor", mutates: true, calls: sponsorAnswers, run: answerSponsorship },
  { method: "sponsorAnswerDestination", variantOf: "beginSponsor", mutates: true, run: answerSponsorship,
    calls: sponsorSwaps(behavior => behavior?.character?.sponsorIntoFactionWithMarks) },
  { method: "sponsorAnswerFaction", variantOf: "beginSponsor", mutates: true, run: answerSponsorship,
    calls: sponsorSwaps(behavior => behavior?.enhancement?.targetFaction) },
  // An Action Round answer on the readied board, with the prompts it opens.
  actionAnswerSpec("assistAnswer", assistCalls),
  actionAnswerSpec("healAnswer", healCalls),
  actionAnswerSpec("promoteAnswer", promoteCalls),
  actionAnswerSpec("placeAnswer", placeCalls),
  actionAnswerSpec("replaceAnswer", replaceCalls),
  actionAnswerSpec("homeworldAnswer", homeworldCalls),
  actionAnswerSpec("actionDutyAnswer", dutyCalls),
  actionAnswerSpec("agendaRevealAnswer", agendaRevealCalls),
  actionAnswerSpec("contingencyRevealAnswer", contingencyRevealCalls),
  // beginActivate on the readied board, then answers to the activation prompts it opens, the lists
  // starting at option `pick`. With `stale`, the source changes entry before the first answer.
  { method: "activationAnswer", variantOf: "beginActivate", mutates: true,
    calls: engine => activationStarts(engine).flatMap(([actor, card]) =>
      [[0, false], [1, false], [0, true]].map(([pick, stale]) => [actor!, card!, same(pick), same(stale)])),
    run: (copy: Engine, actor: string, source: CardInstance, pick: number, stale: boolean) => {
      const e = internal(copy);
      copy.state.pending = null;
      readyBoard(copy);
      e.beginActivate!(actor, source.id);
      if (stale) copy.state.instances[source.id]!.entryGeneration += 1;
      const answered: string[] = [];
      for (let step = 0; step < 3; step++) {
        const pending = copy.state.pending as PendingChoice | null;
        const flow = String(pending?.resume.flow);
        if (!pending || !["activate-choice", "activate-target", "aftermath-copies", "location-draw-keep", "location-damage-restore"].includes(flow)) break;
        const listed = pending.options.length;
        if (!listed || listed < pending.min) break;
        const optionIds = Array.from({ length: pending.min }, (_, index) => pending.options[(pick + index) % listed]!.id);
        const error = e.submitChoice!(pending.chooserSeat, { decisionId: pending.decisionId, optionIds }) as { message: string } | null;
        if (error) { answered.push(error.message); break; }
        answered.push(flow);
      }
      return answered;
    } },
  // actionOptions on a copy with the board readied and influence added, which reaches more abilities.
  { method: "actionOptionsReadied", variantOf: "actionOptions", mutates: true,
    calls: engine => engine.state.phase === "action" && engine.state.status === "playing" ? seatIds(engine) : [],
    run: (copy: Engine, actor: string) => {
      readyBoard(copy);
      return internal(copy).actionOptions!(actor);
    } },
  // On a copy: actionOptions refreshes engine fields outside the state. Asked of every seat in an Action Round.
  { method: "actionOptions", mutates: true, calls: engine => engine.state.phase === "action" && engine.state.status === "playing" ? seatIds(engine) : [] },
  { method: "promptConflict", calls: () => [[]], mutates: true },
  // The whole Resolution flow, from any Action Round with a declared conflict. The Action Round
  // prompt is cleared first, as answering it would: with a prompt left, scoring stops early.
  { method: "beginResolutionCleared", variantOf: "beginResolution", mutates: true, calls: engine => engine.state.phase === "action" && engine.state.status === "playing"
    && engine.state.conflicts.some(conflict => conflict.status === "initiated") ? [[]] : [],
    run: (copy: Engine) => { copy.state.pending = null; return internal(copy).beginResolution!(); } },
  // The same with every declared conflict forced to succeed or fail, which reaches the rewards and
  // penalties that the fixtures' own boards rarely do. The "-bare" outcomes also take the
  // aftermaths out of the hands, so a playable one does not stop the flow before it is compared.
  { method: "beginResolutionForced", variantOf: "beginResolution", mutates: true,
    calls: engine => engine.state.phase === "action" && engine.state.status === "playing"
      && engine.state.conflicts.some(conflict => conflict.status === "initiated")
      ? ["win", "lose", "win-bare", "lose-bare"].map(outcome => [same(outcome)]) : [],
    run: (copy: Engine, outcome: string) => {
      copy.state.pending = null;
      for (const conflict of copy.state.conflicts) if (conflict.status === "initiated") {
        if (outcome.startsWith("win")) conflict.initiationAutomaticSupport = 100;
        else conflict.automaticOpposition = 100;
      }
      if (outcome.endsWith("-bare")) for (const card of Object.values(copy.state.instances))
        if (card.zone === "hand" && internal(copy).def(card).primaryType === "aftermath") card.zone = "outside";
      return internal(copy).beginResolution!();
    } },
  // The Resolution flow with every aftermath prompt passed, which reaches the cleanup of each
  // conflict and the end of the round.
  { method: "beginResolutionRound", variantOf: "beginResolution", mutates: true,
    calls: engine => engine.state.phase === "action" && engine.state.status === "playing"
      && engine.state.conflicts.some(conflict => conflict.status === "initiated")
      ? ["as-is", "win", "lose"].map(outcome => [same(outcome)]) : [],
    run: (copy: Engine, outcome: string) => {
      copy.state.pending = null;
      for (const conflict of copy.state.conflicts) if (conflict.status === "initiated") {
        if (outcome === "win") conflict.initiationAutomaticSupport = 100;
        else if (outcome === "lose") conflict.automaticOpposition = 100;
      }
      internal(copy).beginResolution!();
      for (let step = 0; step < 40; step++) {
        const pending = copy.state.pending;
        if (pending?.resume.flow !== "aftermath") break;
        const actor = pending.chooserSeat;
        copy.state.pending = null;
        internal(copy).resolveAftermath!(actor, "pass");
      }
    } },
  // Every scored conflict against every aftermath in hand, for its owner.
  { method: "aftermathLegal",
    calls: engine => engine.state.conflicts.filter(conflict => conflict.won !== null).flatMap(conflict =>
      Object.values(engine.state.instances)
        .filter(card => card.zone === "hand" && internal(engine).def(card).primaryType === "aftermath")
        .map(card => [same(card.ownerSeat), { ts: card, rust: card.id }, { ts: conflict, rust: conflict.id }])) },
  // A few cards in play, discarded and removed from the game.
  { method: "removeInstance", mutates: true,
    calls: engine => {
      const inPlay = Object.values(engine.state.instances).filter(card => card.zone === "support" || card.zone === "innerCircle");
      const picked = inPlay.filter((_, index) => index % Math.max(1, Math.floor(inPlay.length / 5)) === 0).slice(0, 6);
      return picked.flatMap(card => ["discard", "removed"].map(zone => [same(card.id), same(zone)]));
    },
    run: (copy: Engine, id: string, zone: string) => internal(copy).removeInstance!(copy.state.instances[id]!, zone) },
  { method: "reactionReconcile", calls: () => [[]], mutates: true },
  { method: "reconcileAttachedMarkPurges", calls: () => [[]], mutates: true },
  { method: "reconcileContinuityCards", calls: () => [[]], mutates: true },
  { method: "reconcileCultureUnrestFloors", calls: () => [[]], mutates: true },
  { method: "reconcileDamageFloors", calls: () => [[]], mutates: true },
  { method: "reconcileDirectRating", calls: () => [[]], mutates: true },
  { method: "reconcileIsaFormation", calls: () => [[]], mutates: true },
  { method: "reconcileMartialLaw", calls: () => [[]], mutates: true },
  { method: "drawsForbidden", calls: seatIds },
  { method: "forfeitsFreeDraw", calls: seatIds },
  { method: "freeDrawCounts", calls: seatIds },
  { method: "paidDrawCost", calls: seatIds },
  // Every card of a seat's hand discarded together, which the engine records without an ordering
  // choice outside a command.
  { method: "discardHand", variantOf: "moveZone", mutates: true, calls: engine => engine.state.status === "playing" ? seatIds(engine) : [],
    run: (copy: Engine, seat: string) => internal(copy).withDiscardBatch!(() => {
      for (const card of internal(copy).hand!(seat) as CardInstance[]) internal(copy).moveZone!(card, "discard");
    }) },
  // A Draw round from its first discard prompt, answered by every seat but the last (whose answers
  // end the round): "discard" discards at every other prompt and buys, "pass" only moves on.
  { method: "drawRound", variantOf: "promptDiscard", mutates: true,
    calls: engine => engine.state.status === "playing" ? ["pass", "discard"].map(mode => [same(mode)]) : [],
    run: (copy: Engine, mode: string) => {
      copy.state.pending = null;
      copy.state.phase = "draw";
      copy.state.cursor = 0;
      internal(copy).promptDiscard!();
      const seatCount = (internal(copy).turnOrder!() as string[]).length;
      for (let step = 0; step < 12; step++) {
        const pending = copy.state.pending as Engine["state"]["pending"];
        if (!pending || copy.state.cursor >= seatCount - 1) break;
        const flow = pending.resume.flow, actor = pending.chooserSeat, options = pending.options;
        copy.state.pending = null;
        if (flow === "discard") internal(copy).finishDiscard!(actor, [mode === "discard" && step % 2 === 0 && options.length > 1 ? options[1]!.id : "none"], pending);
        else if (flow === "buy") internal(copy).finishBuy!(actor, mode === "discard" && options.some(option => option.id === "buy") ? "buy" : "decline");
        else if (flow === "forfeit-pick") internal(copy).finishForfeitPick!(actor, options[0]!.id);
        else { copy.state.pending = pending; break; }
      }
    } },
  { method: "stats.powerOf", calls: seats,
    run: (engine, seat: Engine["state"]["factions"][number]) => powerOf(seat, engine.state, catalog(engine)) },
  { method: "currentVictoryCandidates", calls: engine => engine.state.status === "playing" ? [[]] : [] },
  // The end of a turn from any state: the victory check, the end-of-turn expiries and the Ready
  // round up to the next declaration. "win" first raises one faction high enough to win.
  // "win-clear" also empties the other ratings, so a victory (and its log) is certain.
  { method: "checkVictory", mutates: true,
    calls: engine => engine.state.status === "playing" ? [[same("as-is")], [same("win")], [same("win-clear")]] : [],
    run: (copy: Engine, mode: string) => {
      copy.state.pending = null;
      if (mode === "win" || mode === "win-clear") copy.state.factions.forEach((seat, index) => {
        if (index === 0) {
          seat.influenceRating = 40;
          if (mode === "win-clear") seat.standardVictoryEligible = true;
        } else if (mode === "win-clear") seat.influenceRating = 0;
      });
      return internal(copy).checkVictory!();
    } },
  // Conflict declarations: whether each conflict card in a hand may be offered, and its admission.
  { method: "cardConflictOfferLegal", calls: engine => conflictCards(engine).map(card => [same(card.ownerSeat), { ts: card, rust: card.id }, same(false), same(false)]) },
  { method: "conversionDeclarationAllowed", calls: engine => conflictCards(engine).map(card => [same(card.ownerSeat), { ts: card, rust: card.id }]) },
  { method: "warConflictEnemySeats", calls: seatIds },
  { method: "warTargetCosts", calls: seatIds },
  // Special conflicts: pair targets of every pair behavior, the motive search's payments, and
  // whether a conflict's text admits a card, as itself or as a fleet's leader.
  { method: "factionPairChoices",
    calls: engine => engine.state.status === "playing"
      ? engine.state.factions.flatMap(seat => PAIR_CONFLICTS.map(id => [same(seat.seatId), same(id)])) : [],
    run: (engine: Engine, actor: unknown, behaviorId: string) => internal(engine).factionPairChoices!(actor, getBehavior(behaviorId)!.conflict) },
  { method: "motivePayments", calls: seatIds },
  // The targets of every card in play in every initiated conflict.
  { method: "attackTargets",
    calls: engine => engine.state.conflicts.filter(conflict => conflict.status === "initiated").flatMap(conflict =>
      Object.values(engine.state.instances).filter(card => card.zone === "support" || card.zone === "innerCircle")
        .map(card => [{ ts: card, rust: card.id }, { ts: conflict, rust: conflict.id }])),
    run: (engine: Engine, attacker: CardInstance, conflict: unknown) => (internal(engine).attackTargets!(attacker, conflict) as CardInstance[]).map(target => target.id) },
  // A one-mark purge from each marked character, by its controller and with itself as source.
  { method: "purgeMark", variantOf: "applyOps", mutates: true,
    calls: engine => engine.state.status !== "playing" ? [] : Object.values(engine.state.instances)
      .filter(card => (card.zone === "support" || card.zone === "innerCircle") && internal(engine).def!(card).primaryType === "character")
      .flatMap(card => PURGED_MARKS.filter(mark => (card.marks[mark] ?? 0) + (internal(engine).def!(card).printedMarks[mark] ?? 0) > 0)
        .map(mark => [same(card.controllerSeat), { ts: card, rust: card.id }, same({ op: "purgeMark", mark, amount: 1 })])),
    run: (copy: Engine, actor: string, card: CardInstance, op: unknown) => internal(copy).applyOps!(actor, copy.state.instances[card.id], [op], [card.id]) },
  // Time Jump's next-turn forecast of every discarded conflict for every seat.
  { method: "timeJumpForecast", calls: engine => engine.state.status !== "playing" ? [] : Object.values(engine.state.instances)
    .filter(card => card.zone === "discard" && internal(engine).def!(card).primaryType === "conflict").slice(0, 4)
    .flatMap(card => engine.state.factions.map(seat => [same(seat.seatId), { ts: card, rust: card.id }])) },
  { method: "actionOpportunityOptions", calls: leadMenus },
  { method: "legalFactionEnhancementTargets", calls: cards },
  { method: "participationTextAllows", calls: engine => engine.state.conflicts.flatMap(conflict => Object.values(engine.state.instances)
    .filter(card => card.zone === "support" || card.zone === "innerCircle")
    .flatMap(card => [false, true].map(leader => [{ ts: card, rust: card.id }, { ts: conflict, rust: conflict.id }, same(leader)]))) },
  // Every option of a declaration prompt, answered on a copy; "declareThrough" also answers the
  // target and lets the other seats decline, which reveals the conflicts.
  { method: "resolveDeclare", mutates: true, calls: declarationOptions,
    run: (copy: Engine, actor: string, option: string) => { copy.state.pending = null; return internal(copy).resolveDeclare!(actor, option); } },
  { method: "declareThrough", variantOf: "resolveDeclare", mutates: true, calls: declarationOptions,
    run: (copy: Engine, actor: string, option: string) => {
      copy.state.pending = null;
      internal(copy).resolveDeclare!(actor, option);
      for (let step = 0; step < 8; step++) {
        const pending = copy.state.pending as Engine["state"]["pending"];
        if (!pending) break;
        const chooser = pending.chooserSeat, flow = String(pending.resume.flow ?? "");
        if (flow === "declare") {
          copy.state.pending = null;
          internal(copy).resolveDeclare!(chooser, "decline");
          continue;
        }
        const first = pending.options[0]?.id;
        if (first === undefined || !flow.endsWith("-target")) break;
        copy.state.pending = null;
        internal(copy).resolveOptionNative!(chooser, pending, [first]);
      }
    } },
  { method: "reconcileProvidedHostMarks", calls: () => [[]], mutates: true },
  { method: "reconcileRecoveryConstraints", calls: () => [[]], mutates: true },
  { method: "reconcileRootControl", calls: () => [[]], mutates: true },
  { method: "reconcileServiceAttachments", calls: () => [[]], mutates: true },
  { method: "reconcileFiniteInfluence", calls: () => [[]], mutates: true },
  { method: "recordBabylonMilestone", calls: () => [[]], mutates: true },
  {
    // Each seat's deck order reversed, which also forgets what seats knew of it.
    method: "setDeckOrder", mutates: true,
    calls: engine => Object.entries(engine.state.deckOrder).map(([seat, order]) => [same(seat), same([...order].reverse())]),
  },
  {
    method: "agendaRoundControlAllowed",
    calls: engine => engine.state.factions.flatMap(seat => cards(engine).map(([card]) => [same(seat.seatId), card])),
  },
  {
    // Every policy, for each controller and for none; Rust answers with the cards' IDs.
    method: "agendaRoundSources",
    calls: engine => AGENDA_ROUND_POLICIES.flatMap(kind => [undefined, ...engine.state.factions.map(seat => seat.seatId)]
      .map(actor => [same(kind), { ts: actor, rust: actor ?? null }])),
    run: (engine, kind: string, actor: string | undefined) => (engine as unknown as {
      agendaRoundSources(kind: string, actor?: string): CardInstance[];
    }).agendaRoundSources(kind, actor).map(card => card.id),
  },
  { method: "ambassadorAbility", calls: engine => seats(engine).flatMap(([seat]) => ABILITY_NAMES.map(ability => [seat, same(ability)])) },
  { method: "behavior", calls: cards },
  { method: "bluffRevealBanned", calls: cards },
  { method: "chrysalisWaiver", calls: seatIds },
  { method: "continuityKind", calls: cards },
  {
    method: "continuitySources",
    // The kinds cards on the board have, and one kind (Shambah) for the empty answer.
    calls: engine => [...new Set([...Object.values(engine.state.instances).map(card => (engine as unknown as {
      continuityKind(card: CardInstance): string | undefined;
    }).continuityKind(card)), "shambah"])].filter(kind => kind !== undefined)
      .flatMap(kind => [false, true].map(includeBlanked => [same(kind), same(includeBlanked)])),
    run: (engine, kind: string, includeBlanked: boolean) => (engine as unknown as {
      continuitySources(kind: string, includeBlanked: boolean): CardInstance[];
    }).continuitySources(kind, includeBlanked).map(card => card.id),
  },
  // Without the undeclared field some tests add, which the registered Rust catalog leaves out.
  { method: "def", calls: cards, run: (engine: Engine, card: CardInstance) => {
    const { cardTypes: _testOnly, ...definition } = internal(engine).def(card) as CardDefinition & { cardTypes?: unknown };
    return definition;
  } },
  { method: "effectiveBabylonInfluence", calls: () => [[]] },
  // The seat projection: every seat and a spectator. Computer seats read only this.
  { method: "project", calls: engine => [...engine.state.factions.map(seat => [same(seat.seatId)]), [same("spectator")]] },
  // The heuristic computer player's ranking, for the seat that must answer (run on its own projection).
  { method: "heuristicRank", calls: engine => engine.state.pending && HeuristicAgent.prototype.rank === heuristicRankReference
    ? [[same(engine.state.pending.chooserSeat)]] : [], run: (engine: Engine, seat: string) => {
    const observation = engine.project(seat);
    return new HeuristicAgent(catalog(engine).values()).rank({ observation, decision: observation.pending?.decision ?? null, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } });
  } },
  { method: "projectEvents", calls: engine => [...engine.state.factions.map(seat => [same(seat.seatId)]), [same("spectator")]] },
  { method: "entryPolicies", calls: each("gravity", "retaliation", "intervention", "sortie") },
  {
    method: "factionMarkTotal",
    calls: engine => engine.state.factions.flatMap(seat => MARKS.map(mark => [{ ts: seat, rust: seat.seatId }, same(mark)])),
  },
  {
    // Each seat judging each card in a hand.
    method: "factionMaySponsor",
    calls: engine => engine.state.factions.flatMap(seat => handCardArguments(engine).map(([card]) => [{ ts: seat, rust: seat.seatId }, card])),
  },
  { method: "hasActivePreeminence", calls: cards },
  { method: "hostTextBlanked", calls: cards },
  { method: "inPlay", calls: cards },
  { method: "leadersWorldTheoAllowed", calls: cards },
  {
    // The races an agenda round names, a race no card has, and null (which matches a null loyalty).
    method: "loyalTo",
    calls: engine => cards(engine).flatMap(([card]) => ["Centauri", "Human", "Minbari", "Narn", "Shadow", null].map(race => [card, same(race)])),
  },
  {
    // Every seat, for any action and for each sponsorship action; Rust answers with the cards' IDs.
    method: "legalSponsors",
    calls: engine => engine.state.factions.flatMap(seat => [undefined, "sponsor", "promote", "build"]
      .map(action => [{ ts: seat, rust: seat.seatId }, { ts: action, rust: action ?? null }])),
    run: (engine, seat: unknown, action: string | undefined) => (engine as unknown as {
      legalSponsors(seat: unknown, action?: string): CardInstance[];
    }).legalSponsors(seat, action).map(card => card.id),
  },
  { method: "name", calls: engine => [...seatIds(engine), [same("no-such-seat")]] },
  {
    method: "omenDirectValues",
    calls: engine => [undefined, ...engine.state.factions.map(seat => seat.seatId)].map(controller => [{ ts: controller, rust: controller ?? null }]),
    run: (engine, controller: string | undefined) => (engine as unknown as {
      omenDirectValues(controller?: string): Array<{ source: CardInstance; seat: { seatId: string }; raw: number }>;
    }).omenDirectValues(controller).map(({ source, seat, raw }) => ({ source: source.id, seat: seat.seatId, raw })),
  },
  { method: "ongoingKind", calls: cards },
  { method: "permanentElder", calls: each("shadow", "vorlon") },
  { method: "politicalRace", calls: seats },
  { method: "politicsMaximumUnrest", calls: seats },
  {
    // Each seat judging each card as if it controlled it in play.
    method: "roundControlAllowed",
    calls: engine => engine.state.factions.flatMap(seat => cards(engine).map(([card]) => [same(seat.seatId), card])),
  },
  // Event play legality and event costs (engine/events.rs, event_costs.rs, payments.rs).
  {
    method: "cardEntryApplication",
    calls: engine => handCards(engine).flatMap(card => eventTargets(engine).map(target => [same(card.controllerSeat), { ts: card, rust: card.id }, same(target)])),
  },
  { method: "copiedApplicationCapacity", calls: engine => engine.state.factions.flatMap(seat => [0, 5, 100].map(ordinary => [{ ts: seat, rust: seat.seatId }, same(ordinary)])) },
  {
    method: "copiedEventPayment", calls: () => [[]],
    run: engine => { const active = events(engine).copiedEventPayment(); return active ? { source: active.source.id, copy: active.copy } : null; },
  },
  { method: "eventActionLegal", calls: eventsWithController },
  {
    method: "eventEffectTextCost",
    calls: engine => handEvents(engine).flatMap(card => eventTargets(engine).map(target => [{ ts: card, rust: card.id }, same(target), same(card.controllerSeat)])),
  },
  { method: "eventGlobalCostSurcharge", calls: () => [[]] },
  {
    // Each seat against every card in play and conflict, as an event of each kind would target it.
    method: "eventHostProtected",
    calls: engine => engine.state.factions.flatMap(seat => [...Object.values(engine.state.instances).filter(card => card.zone === "support" || card.zone === "innerCircle" || card.zone === "agenda").map(card => card.id), ...engine.state.conflicts.map(c => c.id), null]
      .flatMap(target => ["any-in-play", "character", "conflict", "faction"].map(kind => [same(seat.seatId), same(target), same(kind)]))),
  },
  {
    method: "eventInfluenceCost",
    calls: engine => handEvents(engine).flatMap(card => eventTargets(engine).map(target => [same(card.controllerSeat), { ts: card, rust: card.id }, same(target)])),
  },
  {
    method: "eventInfluenceCostBeforeAid",
    calls: engine => handEvents(engine).flatMap(card => eventTargets(engine).map(target => [same(card.controllerSeat), { ts: card, rust: card.id }, same(target)])),
  },
  { method: "eventPlayLegal", calls: eventsWithController },
  { method: "eventPlayLegalWithBudgetQuote", calls: eventsWithController },
  {
    method: "finalPaymentHooks", calls: () => [[]],
    run: engine => ({ currentActor: events(engine).finalPaymentHooks().currentActor }),
  },
  {
    // The cards in hand under their controller, and with no seat.
    method: "identityAllows",
    calls: engine => handCards(engine).flatMap(card => [card.controllerSeat, null].map(seat => [{ ts: card, rust: card.id }, same(seat)])),
    run: (engine, card: CardInstance, seat: string | null) => events(engine).identityAllows(events(engine).def(card), seat ?? undefined),
  },
  { method: "paymentSpendable", calls: seats },
  {
    method: "playDefinitionAllowed",
    calls: engine => handCards(engine).flatMap(card => [card.controllerSeat, null].map(seat => [{ ts: card, rust: card.id }, same(seat)])),
    run: (engine, card: CardInstance, seat: string | null) => events(engine).playDefinitionAllowed(events(engine).def(card), seat ?? undefined),
  },
  { method: "responseEventLegal", calls: eventsWithController },
  {
    method: "roundDefinitionAllowed",
    calls: engine => handCards(engine).map(card => [same(card.controllerSeat), { ts: card, rust: card.id }]),
    run: (engine, seat: string, card: CardInstance) => events(engine).roundDefinitionAllowed(seat, events(engine).def(card)),
  },
  { method: "roundEventLegal", calls: eventsWithController },
  { method: "roundPlayAllowed", calls: eventsWithController },
  {
    method: "targetsFor",
    calls: engine => engine.state.factions.flatMap(seat => TARGET_KINDS.map(kind => [same(seat.seatId), same(kind)])),
    run: (engine, actor: string, kind: string) => events(engine).targetsFor(actor, kind).map(card => card.id),
  },
  { method: "takeOverBlocks", calls: cards },
  { method: "stats.shadowWarThreshold", calls: () => [[]], run: engine => shadowWarThreshold(engine.state, catalog(engine)) },
  {
    method: "stats.tableEnhancements", calls: () => [[]],
    run: engine => tableEnhancements(engine.state, catalog(engine)).map(({ source, effect }) => ({ source: source.id, effect })),
  },
  {
    method: "stats.cardTextBlanked", calls: cards,
    run: (engine, card: CardInstance) => cardTextBlanked(engine.state, card, catalog(engine)),
  },
  {
    method: "stats.declarationBlanks", calls: cards,
    run: (engine, card: CardInstance) => declarationBlanks(engine.state, card, catalog(engine)),
  },
  {
    method: "stats.effectiveLoyalties", calls: cards,
    run: (engine, card: CardInstance) => effectiveLoyalties(card, catalog(engine).get(card.definitionId)!, engine.state, catalog(engine)),
  },
  {
    method: "stats.effectiveTraits", calls: cards,
    run: (engine, card: CardInstance) => effectiveTraits(engine.state, card, catalog(engine).get(card.definitionId)!, catalog(engine)),
  },
  // The ability engine: every card with each ability, every card and seat with each mark.
  {
    method: "stats.currentAbility", calls: cardsBy(ABILITY_NAMES),
    run: (engine, card: CardInstance, ability: AbilityName) => currentAbility(engine.state, card, definitionOf(engine, card), ability, catalog(engine)),
  },
  {
    method: "stats.preDamageAbility", calls: cardsBy(ABILITY_NAMES),
    run: (engine, card: CardInstance, ability: AbilityName) => preDamageAbility(engine.state, card, definitionOf(engine, card), ability, catalog(engine)),
  },
  {
    method: "stats.baseAbility", calls: cardsBy(ABILITY_NAMES),
    run: (engine, card: CardInstance, ability: AbilityName) => baseAbility(card, definitionOf(engine, card), ability, engine.state, catalog(engine)),
  },
  {
    method: "stats.effectivePrintedAbility", calls: cardsBy(ABILITY_NAMES),
    run: (engine, card: CardInstance, ability: AbilityName) => effectivePrintedAbility(card, definitionOf(engine, card), ability, engine.state, catalog(engine)),
  },
  {
    method: "stats.characterMarkCount", calls: cardsBy(MARK_NAMES),
    run: (engine, card: CardInstance, mark: MarkName) => characterMarkCount(engine.state, card, mark, catalog(engine)),
  },
  {
    method: "stats.factionMarkCount",
    calls: engine => seats(engine).flatMap(([seat]) => MARK_NAMES.map(mark => [seat, same(mark)])),
    run: (engine, seat: Engine["state"]["factions"][number], mark: MarkName) => factionMarkCount(engine.state, seat, mark, catalog(engine)),
  },
  {
    method: "stats.effectiveInfluenceRating", calls: seats,
    run: (engine, seat: Engine["state"]["factions"][number]) => effectiveInfluenceRating(engine.state, seat, catalog(engine)),
  },
  {
    method: "stats.hostEffectSources", calls: cards,
    run: (engine, card: CardInstance) => hostEffectSources(engine.state, card, catalog(engine)).map(source => source.id),
  },
];
