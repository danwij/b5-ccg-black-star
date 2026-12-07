import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@b5/rules-api";
import type { Engine } from "@b5/engine-kernel";
import { starterDeck } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { effectiveInfluenceRating, powerOf, spendable } from "../../engine-kernel/src/stats";
import { HUMAN, LEAGUE, NARN, command, factionOf, must, newLeagueEngine, play, startAction, startLeagueAction } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";

/**
 * One group per entry in docs/typescript-rules-bugs.md. Each bug starts as `it.fails`: it asserts the
 * rulebook result, so it turns red when the bug is fixed and then becomes a plain `it`.
 * R1 is rule_books/1. B5r13.md, R2 is packages/card-catalog/data/rulings-r2.json.
 */
const RULES = "published-original-v1";
type Card = ReturnType<typeof injectCard>;
const catalogOf = (e: Engine) => e["deps"].catalog;
const definition = (e: Engine, id: number | string) => {
  const found = typeof id === "number" ? catalogOf(e).get(`owner:${id}`) : catalogOf(e).get(id);
  if (!found) throw new Error(`Missing card ${id}`);
  return found;
};
const add = (e: Engine, seat: string, id: number | string, zone: Parameters<typeof injectCard>[3] = "hand") => {
  const card = injectCard(e, seat, definition(e, id), zone);
  if (zone !== "hand" && zone !== "deck") card.faceDown = false;
  return card;
};
const ambassador = (e: Engine, seat: string) => e.state.instances[factionOf(e, seat).ambassadorInstanceId!];
const live = (e: Engine, card: Card) => e.state.instances[card.id];
const rating = (e: Engine, seat: string) => factionOf(e, seat).influenceRating;
const optionIds = (e: Engine) => (e.state.pending?.options ?? []).map((option) => option.id);
const noAuto = (e: Engine) => {
  for (const seat of e.state.factions) must(command(e, seat.seatId, "setPreference", { autoDeclineOptional: false }));
};
/** A character or fleet with chosen values, for boards that need a plain participant. */
const peer = (e: Engine, seat: string, set: Partial<CardDefinition> = {}, fleet = false) => {
  const id = `fixture.rules-bug-${e.state.nextSerial}`;
  catalogOf(e).set(id, {
    ...definition(e, fleet ? "fixture.human.cruiser" : "fixture.human.diplomat"), id, identityKey: id, personalityKey: null,
    printedRace: seat === HUMAN ? "Human" : "Narn",
    printedAbilities: fleet ? { military: 6 } : { diplomacy: 6, intrigue: 5, psi: 4, leadership: 4 }, ...set,
  });
  return add(e, seat, id, "support");
};
const PASSIVE = ["pass", "decline", "none", "done", "sustain:none", "abstain"];
/** Answers prompts until `done`, taking `pick` when it names an option and the passive answer otherwise. */
const drive = (e: Engine, done: () => boolean, pick?: (pending: NonNullable<Engine["state"]["pending"]>) => string | undefined) => {
  for (let i = 0; i < 80 && !done() && e.state.status !== "finished"; i++) {
    const pending = e.state.pending;
    if (!pending) throw new Error(`No decision in ${e.state.phase}`);
    const option = pick?.(pending) ?? pending.options.find((entry) => PASSIVE.includes(entry.id))?.id;
    if (!option) throw new Error(`No passive answer: ${optionIds(e).join(", ")}`);
    must(play(e, pending.chooserSeat, option));
  }
  if (!done()) throw new Error(`Stopped in ${e.state.phase}, turn ${e.state.turn}`);
};
/** Plays on to the next Conflict Round with Human lowest in initiative, then gives Human influence to spend. */
const humanDeclaresFirst = (e: Engine) => {
  noAuto(e);
  // Annex Neutral World: without a conflict to declare, the engine skips a player's decision.
  for (const seat of [HUMAN, NARN]) add(e, seat, 79);
  factionOf(e, NARN).influenceRating = 9;
  drive(e, () => e.state.phase === "conflict" && e.state.pending?.kind === "declare");
  expect(e.state.pending!.chooserSeat).toBe(HUMAN);
  factionOf(e, HUMAN).influenceRating = 30;
};

describe("Bug 1 / R1 pp. 10-11, 22: rotated neutralized cards ready, then may heal", () => {
  const nextAction = (neutralized: boolean) => {
    const e = startAction();
    const card = ambassador(e, HUMAN);
    if (neutralized) {
      const target = peer(e, NARN, { printedAbilities: { diplomacy: 20 } });
      const conflict = conflictFor(e, target.id, "diplomacy");
      must(chooseAction(e, HUMAN, `attack:${card.id}:${target.id}:${conflict.id}`));
    } else card.rotated = true;
    expect([live(e, card).rotated, live(e, card).neutralized]).toEqual([true, neutralized]);
    e.state.conflicts = [];
    drive(e, () => e.state.turn === 2 && e.state.phase === "action");
    return { e, card: live(e, card) };
  };
  it.fails("an ambassador neutralized by its own attack readies next turn and rotates to heal", () => {
    const { e, card } = nextAction(true);
    expect([card.rotated, card.neutralized]).toEqual([false, true]);
    const severe = card.severeDamage;
    must(chooseAction(e, HUMAN, `heal:${card.id}`));
    expect([live(e, card).severeDamage, live(e, card).rotated]).toEqual([severe - 1, true]);
  });
  it("an ordinary rotated ambassador still readies", () => {
    expect(nextAction(false).card.rotated).toBe(false);
  });
});

describe("Bug 2 / R1 p. 14: an elimination does not skip the next player's Draw Round", () => {
  const drawRound = (cause: "nobody" | "surrender" | "exhaustion") => {
    const e = startLeagueAction();
    noAuto(e);
    const [first, second, third] = [...e.state.initiative];
    e["addRelation"]("war", [first, third]);
    if (cause === "exhaustion") for (const card of Object.values(e.state.instances)) if (card.ownerSeat === first && card.zone === "deck") e["moveZone"](card, "discard");
    const hand = (seat: string) => Object.values(e.state.instances).filter((card) => card.ownerSeat === seat && card.zone === "hand").length;
    const before = [hand(second), hand(third)], discards: string[] = [];
    drive(e, () => e.state.turn === 2, (pending) => {
      if (pending.kind === "discard") discards.push(pending.chooserSeat);
      return cause === "surrender" && pending.kind === "discard" && pending.chooserSeat === first ? `surrender:${third}` : undefined;
    });
    expect(Boolean(factionOf(e, first).eliminated)).toBe(cause !== "nobody");
    return { discards, order: [first, second, third], drawn: [hand(second) - before[0], hand(third) - before[1]] };
  };
  it.fails.each(["surrender", "exhaustion"] as const)("after %s by the first player both others discard and draw", (cause) => {
    const result = drawRound(cause);
    expect(result.discards).toEqual(result.order);
    expect(result.drawn).toEqual([1, 1]);
  });
  it("everyone draws when nobody leaves", () => {
    const result = drawRound("nobody");
    expect(result.discards).toEqual(result.order);
    expect(result.drawn).toEqual([1, 1]);
  });
});

describe("Bug 3 / R1 p. 5: the Shadow War bars Standard Victory only", () => {
  const winners = (own: number, other: number, drakh = false) => {
    const e = startAction();
    factionOf(e, HUMAN).influenceRating = own;
    factionOf(e, NARN).influenceRating = other;
    e.state.shadowWar = true;
    if (drakh) factionOf(e, HUMAN).standardVictoryEligible = false;
    drive(e, () => e.state.status === "finished" || e.state.turn === 2);
    return e.state.winners ?? [];
  };
  it.fails("35 power against 4 is a Major Victory during the Shadow War", () => {
    expect(winners(35, 4)).toEqual([{ seatId: HUMAN, method: "major-margin" }]);
  });
  it("25 power against 16 is not a victory during the Shadow War", () => expect(winners(25, 16)).toEqual([]));
  it("a faction that may not win by power still cannot", () => expect(winners(35, 4, true)).toEqual([]));
});

describe("Bug 4 / R1 pp. 24, 38; R2:p21:e3: a war conflict needs more support than opposition", () => {
  const war = (supported: boolean) => {
    const e = startAction();
    e["addRelation"]("war", [HUMAN, NARN]);
    factionOf(e, NARN).influenceRating = 8;
    const fleet = peer(e, HUMAN, {}, true);
    drive(e, () => e.state.turn === 3, (pending) => {
      if (pending.chooserSeat !== HUMAN) return undefined;
      if (pending.kind === "declare" && e.state.turn === 2) return pending.options.find((option) => option.id === "declare-war")?.id;
      if (pending.kind === "war-target") return `war-seat:${NARN}`;
      return supported ? pending.options.find((option) => option.id.startsWith(`support:${fleet.id}:`))?.id : undefined;
    });
    return { narn: rating(e, NARN), events: e.state.events.map((event) => event.summary) };
  };
  it.fails("a war conflict nobody supports fails and takes no influence", () => {
    const result = war(false);
    expect(result.events).toContain("military conflict fails.");
    expect(result.narn).toBe(8);
  });
  it("a supported uncontested war conflict still takes 1 influence", () => {
    const result = war(true);
    expect(result.events).toContain("military conflict succeeds.");
    expect(result.narn).toBe(7);
  });
});

describe("Bug 5 / R1 p. 38 Requirements: Short Term Goals purges one of your own Destiny Marks", () => {
  const setup = (own: number, rival: number) => {
    const e = startAction();
    for (const card of Object.values(e.state.instances)) card.marks = {};
    ambassador(e, HUMAN).marks.destiny = own;
    ambassador(e, NARN).marks.destiny = rival;
    return { e, goals: add(e, HUMAN, 1356), before: rating(e, HUMAN) };
  };
  it.fails.each([0, 1])("cannot be played without a mark of your own (rival marks: %s)", (rival) => {
    const { e, goals } = setup(0, rival);
    expect(e["actionOptions"](HUMAN).map((option) => option.id)).not.toContain(`play:${goals.id}`);
  });
  it("pays with your own mark for 1 influence", () => {
    const { e, goals, before } = setup(2, 0);
    must(chooseAction(e, HUMAN, `play:${goals.id}`));
    if (e.state.pending?.chooserSeat === HUMAN && optionIds(e).includes(ambassador(e, HUMAN).id)) must(play(e, HUMAN, ambassador(e, HUMAN).id));
    expect([ambassador(e, HUMAN).marks.destiny, rating(e, HUMAN)]).toEqual([1, before + 1]);
  });
});

/** A conflict started by Human, with an ambassador and a character on each side, ready for aftermaths. */
const aftermathBoard = (won: boolean, type: "diplomacy" | "intrigue" | "psi" | "military") => {
  const e = startAction();
  const own = peer(e, HUMAN), rival = peer(e, NARN), conflict = conflictFor(e, rival.id, type);
  for (const [card, seat, role] of [[ambassador(e, HUMAN), HUMAN, "support"], [own, HUMAN, "support"], [ambassador(e, NARN), NARN, "oppose"]] as const)
    conflict.commitments.push({ instanceId: card.id, entryGeneration: card.entryGeneration, seatId: seat, sideSeat: HUMAN, role, sourceAbility: type, asAbility: type });
  Object.assign(conflict, { status: "resolved", won, support: won ? 20 : 0, opposition: won ? 0 : 20, resolvedTurn: e.state.turn });
  e.state.phase = "resolution";
  e.state.substep = "aftermath";
  e.state.resolutionQueue = [conflict.id];
  e.state.resolvingConflictId = conflict.id;
  e.state.cursor = 0;
  return { e, conflict, own, rival };
};
const printedConditions = (card: CardDefinition) => {
  const text = card.subtypes.join(" ");
  const types = ([["diplom", "diplomacy"], ["intrigue", "intrigue"], ["military", "military"], ["psi\\b", "psi"]] as const)
    .filter(([pattern]) => new RegExp(pattern, "i").test(text)).map(([, type]) => type as string).sort();
  return { won: /\bwon\b/i.test(text) ? true : /\blost\b/i.test(text) ? false : null, types };
};

describe("Bug 6 / R1 pp. 18-19; R2:p5:e2: aftermaths follow their printed play conditions", () => {
  const listed = [96, 122, 201, 247, 468, 523, 591, 626, 686, 709, 785, 997, 1035, 1187, 1256, 1332, 1404, 1515, 1544, 1593, 1655, 1676, 1707];
  // Hidden Agent and Public Outcry wait for a source check (question D).
  const waiting = [633, 1165];
  const bound = (card: CardDefinition) => {
    const rule = getBehavior(card.behaviorRefsByRuleset[RULES])!.aftermath!;
    return { won: rule.needsWon, types: [...rule.conflictTypes].sort() };
  };
  const catalog = catalogOf(startAction());
  it.fails.each(listed.map((id) => [catalog.get(`owner:${id}`)!.name, id] as const))("%s (owner:%s)", (_name, id) => {
    const card = catalog.get(`owner:${id}`)!;
    expect(bound(card)).toEqual(printedConditions(card));
  });
  it("every other enabled aftermath already matches its printed conditions", () => {
    const wrong = [...catalog.values()].filter((card) => {
      if (card.primaryType !== "aftermath" || !card.id.startsWith("owner:") || card.coverageByRuleset[RULES] !== "enabled" || !card.subtypes.length) return false;
      const rule = getBehavior(card.behaviorRefsByRuleset[RULES])!.aftermath!;
      // Mixed conditions have their own field, War implies Military, and naming every type restricts nothing.
      if (rule.outcomesByType || rule.useSelectedFilter || rule.requireWar || rule.conflictTypes.length === 5) return false;
      return JSON.stringify(bound(card)) !== JSON.stringify(printedConditions(card));
    }).map((card) => Number(card.id.slice(6)));
    expect(wrong.filter((id) => !listed.includes(id) && !waiting.includes(id))).toEqual([]);
  });
  const legal = (id: number, won: boolean, type: "diplomacy" | "intrigue" | "military") => {
    const { e, conflict } = aftermathBoard(won, type);
    return e["aftermathLegal"](HUMAN, add(e, HUMAN, id), conflict);
  };
  it.fails("Nightmares is played on a lost conflict, not a won one", () => {
    expect([legal(997, false, "diplomacy"), legal(997, true, "diplomacy")]).toEqual([true, false]);
  });
  it.fails("Combat Experience is played on won and lost Military conflicts", () => {
    expect([legal(247, true, "military"), legal(247, false, "military")]).toEqual([true, true]);
  });
  it.fails("Glory is not played on an Intrigue conflict", () => {
    expect([legal(591, true, "diplomacy"), legal(591, true, "military"), legal(591, true, "intrigue")]).toEqual([true, true, false]);
  });
});

describe("Bug 7 / R1 p. 13; R2:p47:e8, p79:e9: lasting aftermaths stay on their target, one copy each", () => {
  const lasting = [96, 122, 247, 528, 591, 709, 785, 992, 997, 1035, 1293, 1364, 1495, 1646, 1655, 1684];
  const catalog = catalogOf(startAction());
  const named = lasting.map((id) => [catalog.get(`owner:${id}`)!.name, id] as const);
  /** Plays one copy through the aftermath menu under conditions the binding accepts. */
  const playCopy = (id: number) => {
    const card = catalog.get(`owner:${id}`)!, rule = getBehavior(card.behaviorRefsByRuleset[RULES])!.aftermath!;
    const type = (rule.conflictTypes[0] ?? printedConditions(card).types[0] ?? "diplomacy") as "diplomacy";
    const { e, conflict, own } = aftermathBoard(rule.needsWon ?? true, type);
    Object.assign(own.marks, { doom: 1, ...(id === 1646 ? { vorlon: 1 } : { shadow: 1 }) });
    const ownFleet = peer(e, HUMAN, {}, true), rivalFleet = peer(e, NARN, {}, true);
    for (const [fleet, seat, role] of [[ownFleet, HUMAN, "support"], [rivalFleet, NARN, "oppose"]] as const) {
      fleet.normalDamage = 1;
      fleet.lastDamageTurn = fleet.lastNormalDamageTurn = e.state.turn;
      conflict.commitments.push({ instanceId: fleet.id, entryGeneration: fleet.entryGeneration, seatId: seat, sideSeat: HUMAN, role, sourceAbility: "military", asAbility: "military" });
    }
    if (id === 992) { rivalFleet.neutralized = true; rivalFleet.neutralizedAtTurn = e.state.turn; }
    if (id === 709) catalogOf(e).set(own.definitionId, { ...definition(e, own.definitionId), boldTraits: ["Ambassador's Assistant"] });
    if (id === 1293) for (const entry of conflict.commitments) if (entry.instanceId === own.id) entry.sourceAbility = entry.asAbility = "psi";
    if (id === 1655) conflict.locationsCapturedIds.push(add(e, HUMAN, "fixture.human.outpost", "support").id);
    if (id === 1684) { own.neutralized = true; own.neutralizedAtTurn = e.state.turn; }
    const source = add(e, HUMAN, id);
    e["promptAftermath"]();
    while (e.state.pending?.kind === "aftermath" && e.state.pending.chooserSeat !== HUMAN) must(play(e, e.state.pending.chooserSeat, "pass"));
    expect(optionIds(e)).toContain(`aftermath:${source.id}`);
    must(play(e, HUMAN, `aftermath:${source.id}`));
    for (let i = 0; i < 5 && e.state.pending?.chooserSeat === HUMAN && e.state.pending.kind !== "aftermath" && e.state.pending.kind !== "action"; i++)
      must(play(e, HUMAN, optionIds(e).find((option) => [own.id, ownFleet.id].includes(option)) ?? optionIds(e)[0]));
    expect(e.state.aftermathPlays.some((entry) => entry.definitionId === card.id)).toBe(true);
    return { e, conflict, source: live(e, source), rule };
  };
  it.each(named)("%s (owner:%s) can be played on this board", (_name, id) => {
    playCopy(id);
  });
  it.fails.each(named)("%s (owner:%s) stays in play and bars a second copy on its target", (_name, id) => {
    const { e, conflict, source, rule } = playCopy(id);
    expect(source.zone).toBe("support");
    expect(source.attachedTo).toBeTruthy();
    const second = add(e, HUMAN, id);
    expect(e["aftermathTargets"](HUMAN, conflict, rule.target ?? "none", rule.requireBoldTrait, e["behavior"](second)!.aftermath)).not.toContain(source.attachedTo);
  });
  it("a Discard after play aftermath still goes to the discard pile", () => {
    const { e } = aftermathBoard(true, "military");
    const source = add(e, HUMAN, 1676);
    e["promptAftermath"]();
    while (e.state.pending?.kind === "aftermath" && e.state.pending.chooserSeat !== HUMAN) must(play(e, e.state.pending.chooserSeat, "pass"));
    must(play(e, HUMAN, `aftermath:${source.id}`));
    expect(live(e, source).zone).toBe("discard");
  });
});

describe("Bug 8 / R1 pp. 13, 19; R2:p5:e1: only Participant aftermaths reach other factions", () => {
  // Refugees and Ostracized wait for a source check. Intolerable Interference names its own target.
  const listed = [23, 27, 101, 150, 169, 181, 221, 377, 454, 723, 775, 1023, 1066, 1084, 1166, 1175, 1244, 1402, 1580, 1596, 1650, 1705];
  const catalog = catalogOf(startAction());
  const foreignTargets = (id: number) => {
    const card = catalog.get(`owner:${id}`)!, printed = printedConditions(card);
    const { e, conflict } = aftermathBoard(printed.won ?? true, (printed.types[0] ?? "diplomacy") as "diplomacy");
    for (const seat of [HUMAN, NARN]) ambassador(e, seat).marks.doom = 1;
    const rule = e["behavior"](add(e, HUMAN, id))!.aftermath!;
    return e["aftermathTargets"](HUMAN, conflict, rule.target!, rule.requireBoldTrait, rule).filter((target) => e["targetSeat"]([target], HUMAN) !== HUMAN);
  };
  it.fails.each(listed.map((id) => [catalog.get(`owner:${id}`)!.name, id] as const))("%s (owner:%s) cannot target a faction that did not initiate", (_name, id) => {
    expect(foreignTargets(id)).toEqual([]);
  });
  it.each([["Hunted", 664], ["Skeletons in the Closet", 1364]] as const)("%s says Participant and still reaches the opposing faction", (_name, id) => {
    expect(foreignTargets(id).length).toBeGreaterThan(0);
  });
  it("Intolerable Interference still reaches a player who opposed", () => {
    const { e, conflict } = aftermathBoard(false, "diplomacy"), rule = e["behavior"](add(e, HUMAN, 710))!.aftermath!;
    expect(e["aftermathTargets"](HUMAN, conflict, rule.target!, undefined, rule)).toContain(`seat:${NARN}`);
  });
});

describe("Bug 9 / R1 p. 22; R2:p50:e3: a hidden agenda must be sponsorable when it is revealed", () => {
  const reveal = (name: string, shadow: number) => {
    const e = startAction();
    const card = [...catalogOf(e).values()].find((entry) => entry.primaryType === "agenda" && entry.name === name)!;
    const agenda = injectCard(e, HUMAN, card, "agenda");
    agenda.faceDown = true;
    if (card.identityClass === "unique") e.state.usedUnique.push(card.identityKey);
    ambassador(e, HUMAN).marks = { shadow };
    must(chooseAction(e, HUMAN, `reveal-agenda:${agenda.id}`));
    return [live(e, agenda).zone, live(e, agenda).faceDown];
  };
  it.fails("Forced Evolution is discarded with 4 of its 5 Shadow Marks", () => expect(reveal("Forced Evolution", 4)).toEqual(["discard", false]));
  it.each([["Forced Evolution", 5], ["Telepath Colony", 0], ["Rule By the Masses", 0], ["The Hope of Peace", 0]] as const)(
    "%s with %s Shadow Marks is revealed", (name, shadow) => expect(reveal(name, shadow)).toEqual(["agenda", false]));
});

describe("Bug 10 / R1 p. 22; R2:p72:e4-e10: the highest bidder dictates each mercenary's action", () => {
  /** Two Telepaths for Hire in the Human faction and a Psi conflict they may join. */
  const setup = () => {
    const e = startAction();
    noAuto(e);
    const hires = [add(e, HUMAN, 1462, "support"), add(e, HUMAN, 1462, "support")];
    for (const seat of [HUMAN, NARN]) factionOf(e, seat).influenceRating = 10;
    const conflict = conflictFor(e, peer(e, NARN).id, "psi");
    conflict.initiatorSeat = NARN;
    return { e, hires };
  };
  const windows = (bids: Array<[seat: string, hire: number]>) => {
    const { e, hires } = setup(), seen: Array<{ seat: string; uses: number[] }> = [];
    for (const [seat, hire] of bids) must(chooseAction(e, seat, `bid:${hires[hire].id}`));
    drive(e, () => e.state.phase !== "action", (pending) => {
      if (pending.kind === "mercenary-action") seen.push({ seat: pending.chooserSeat, uses: hires.flatMap((hire, i) => pending.options.some((option) => option.id.includes(hire.id)) ? [i] : []) });
      return undefined;
    });
    return seen;
  };
  it.fails("the Narn player wins a Human-controlled mercenary and may use it", () => {
    expect(windows([[NARN, 0]])).toEqual([{ seat: NARN, uses: [0] }]);
  });
  it.fails("the winner may not use the window for his own cards", () => {
    const { e, hires } = setup();
    must(chooseAction(e, NARN, `bid:${hires[0].id}`));
    drive(e, () => e.state.pending?.kind === "mercenary-action");
    expect(optionIds(e).filter((option) => option !== "pass" && !option.includes(hires[0].id))).toEqual([]);
  });
  it.fails("equal bids on different mercenaries are not a tie", () => {
    const seen = windows([[HUMAN, 0], [NARN, 1]]);
    expect(seen).toHaveLength(2);
    expect(seen).toEqual(expect.arrayContaining([{ seat: HUMAN, uses: [0] }, { seat: NARN, uses: [1] }]));
  });
  it.fails("one player may win two mercenaries", () => {
    expect(windows([[NARN, 0], [NARN, 1]]).map((window) => window.uses)).toEqual([[0], [1]]);
  });
  it.fails("a single bid may apply more than 1 influence", () => {
    const { e, hires } = setup();
    must(chooseAction(e, NARN, `bid:${hires[0].id}`));
    expect([e.state.pending?.chooserSeat, optionIds(e).includes("2")]).toEqual([NARN, true]);
  });
  it("equal bids on one mercenary leave it unused (D06)", () => expect(windows([[HUMAN, 0], [NARN, 0]])).toEqual([]));
  it("nobody uses a mercenary without a bid", () => expect(windows([])).toEqual([]));
});

describe("Bug 11 / R1 pp. 10, 14: every player finishes a Draw Round step before the next step", () => {
  const steps = () => {
    const e = startAction();
    noAuto(e);
    const seen: string[] = [];
    drive(e, () => e.state.turn === 2, (pending) => { if (e.state.phase === "draw") seen.push(pending.kind); return undefined; });
    return seen;
  };
  it.fails("both players discard before anyone may buy", () => expect(steps()).toEqual(["discard", "discard", "buy", "buy"]));
  it("each player still gets one discard and one purchase decision", () => expect(steps().sort()).toEqual(["buy", "buy", "discard", "discard"]));
});

describe("Bug 12 / R1 p. 12; R2:p135:e10: targets are named after everyone has declared", () => {
  const declare = (setup: (e: Engine) => string) => {
    const e = startAction();
    noAuto(e);
    for (const key of Object.keys(e.state.tensions)) e.state.tensions[key] = 5;
    humanDeclaresFirst(e);
    const option = setup(e);
    e["promptConflict"]();
    const start = e.state.events.length;
    must(play(e, HUMAN, option));
    return { e, said: () => e.state.events.slice(start).map((event) => event.summary).filter((text) => /targets|against/.test(text)) };
  };
  it.fails("Border Raid: Narn decides on a conflict before any target is chosen or logged", () => {
    const { e, said } = declare((engine) => `declare:${add(engine, HUMAN, 161).id}`);
    expect([e.state.pending?.kind, e.state.pending?.chooserSeat]).toEqual(["declare", NARN]);
    expect(e.state.conflicts.at(-1)!.targetFactionSeat ?? null).toBeNull();
    expect(said()).toEqual([]);
  });
  it.fails("war: the location or race is chosen after Narn has declared", () => {
    const { e } = declare((engine) => { engine["addRelation"]("war", [HUMAN, NARN]); add(engine, NARN, "fixture.human.outpost", "support"); return "declare-war"; });
    expect([e.state.pending?.kind, e.state.pending?.chooserSeat]).toEqual(["declare", NARN]);
  });
  it("the target is known once conflicts are revealed", () => {
    const { e } = declare((engine) => `declare:${add(engine, HUMAN, 161).id}`);
    drive(e, () => e.state.phase === "action");
    expect(e.state.conflicts.at(-1)!.targetFactionSeat).toBe(NARN);
  });
});

/** Declares a conflict card from the Human hand and stops when the Action Round opens. */
const declareCard = (id: number) => {
  const e = startAction();
  for (const key of Object.keys(e.state.tensions)) e.state.tensions[key] = 5;
  humanDeclaresFirst(e);
  const card = add(e, HUMAN, id);
  e["promptConflict"]();
  must(play(e, HUMAN, `declare:${card.id}`));
  drive(e, () => e.state.phase === "action");
  return e.state.conflicts.find((conflict) => conflict.cardInstanceId === card.id)!;
};
describe("Bug 13 / C49: a Military conflict without target text has no target", () => {
  it.fails.each([["Crusade", 297], ["Destroy Babylon 5", 355], ["Dogfight", 393], ["Reign of Terror", 1222], ["Show the Colors", 1358], ["With an Iron Fist", 1699]] as const)("%s (owner:%s)", (_name, id) => {
    const conflict = declareCard(id);
    expect([conflict.status, conflict.targetFactionSeat ?? null, conflict.targetLocationId ?? null]).toEqual(["initiated", null, null]);
  });
  it("Border Raid, which names a faction, keeps its target", () => expect(declareCard(161).targetFactionSeat).toBe(NARN));
});

describe("Bug 14 / R1 pp. 8, 11, 20: an ongoing Influence Rating bonus is part of the rating", () => {
  const isa = (aftermath: boolean) => {
    const e = startAction();
    noAuto(e);
    must(chooseAction(e, HUMAN, `play:${add(e, HUMAN, 706).id}`));
    for (let i = 0; i < 8 && e.state.pending && e.state.pending.kind !== "action"; i++)
      must(play(e, e.state.pending.chooserSeat, (e.state.pending.options.find((option) => /join|yes|agree|accept/i.test(option.id + option.label)) ?? e.state.pending.options[0]).id));
    expect(e.state.isa.members).toEqual(expect.arrayContaining([HUMAN, NARN]));
    if (aftermath) Object.assign(add(e, HUMAN, 550, "support"), { convertedCardType: "aftermath" });
    return e;
  };
  const spacelanes = () => {
    const e = startAction();
    add(e, HUMAN, [...catalogOf(e).values()].find((card) => card.name === "Pak'ma'ra Spacelanes")!.id, "support");
    e.state.relations.push({ id: "trade", kind: "free-trade", parties: [HUMAN, NARN], duringCivilWar: false });
    return e;
  };
  const sources = { "ISA membership": () => isa(false), "the ISA Free Trade aftermath": () => isa(true), "Pak'ma'ra Spacelanes": spacelanes };
  for (const [name, setup] of Object.entries(sources)) {
    it.fails(`${name}: the bonus can be applied and stops building at 10`, () => {
      const e = setup(), seat = factionOf(e, HUMAN);
      // Leave the effective rating at exactly 10, whether or not the stored rating includes the bonus.
      seat.influenceRating += 10 - effectiveInfluenceRating(e.state, seat, catalogOf(e));
      seat.appliedInfluence = 0;
      expect(effectiveInfluenceRating(e.state, seat, catalogOf(e))).toBe(10);
      expect([spendable(seat), e["canBuild"](seat)]).toEqual([10, false]);
    });
  }
  it.fails("a Spacelanes player at 10 acts after a player at 9", () => {
    const e = spacelanes();
    for (const [seat, wanted] of [[HUMAN, 10], [NARN, 9]] as const) factionOf(e, seat).influenceRating += wanted - effectiveInfluenceRating(e.state, factionOf(e, seat), catalogOf(e));
    ambassador(e, HUMAN).normalDamage = 1; // Human would lose a tie at 9.
    e["calculateInitiative"]();
    expect(e.state.initiative).toEqual([NARN, HUMAN]);
  });
  it("without a bonus, a player at 9 may build and a player at 10 may not", () => {
    const e = startAction(), seat = factionOf(e, HUMAN), allowed = [9, 10].map((value) => { seat.influenceRating = value; return e["canBuild"](seat); });
    expect(allowed).toEqual([true, false]);
  });
});

describe("Bug 15 / R1 p. 29; R2:p12:e3: war with a shared race involves all its factions", () => {
  const board = (shared: boolean) => {
    const e = startLeagueAction();
    if (shared) Object.assign(factionOf(e, LEAGUE), { race: "Narn", homeFaction: true });
    e.state.tensions["Human->Narn"] = 5;
    for (const seat of [NARN, LEAGUE]) factionOf(e, seat).influenceRating = 8;
    return e;
  };
  const enemies = (e: Engine) => {
    must(chooseAction(e, HUMAN, `play:${add(e, HUMAN, 323).id}`));
    if (e.state.pending?.chooserSeat === HUMAN && e.state.pending.kind !== "action") must(play(e, HUMAN, optionIds(e).find((option) => option.includes(NARN)) ?? optionIds(e)[0]));
    return e.state.relations.filter((entry) => entry.kind === "war").flatMap((entry) => entry.parties.filter((seat) => seat !== HUMAN)).sort();
  };
  const losses = (e: Engine) => {
    const fleet = peer(e, HUMAN, {}, true), war = conflictFor(e, fleet.id, "military");
    Object.assign(war, { war: true, warTargetsRace: true, targetFactionSeat: NARN, warDefenderSeat: NARN });
    Object.assign(war.commitments[0], { role: "support", sideSeat: HUMAN });
    e.state.phase = "resolution";
    e["scoreConflict"](war);
    expect([war.won, war.contested]).toEqual([true, false]);
    return [8 - rating(e, NARN), 8 - rating(e, LEAGUE)];
  };
  it.fails("Declaration of War on the Narn includes the Narn home faction", () => expect(enemies(board(true))).toEqual([LEAGUE, NARN].sort()));
  it.fails("an uncontested race war costs both Narn factions 1 influence", () => expect(losses(board(true))).toEqual([1, 1]));
  it("another race stays out of the war", () => expect(enemies(board(false))).toEqual([NARN]));
  it("another race loses nothing", () => expect(losses(board(false))).toEqual([1, 0]));
});

describe("Bug 16 / card text: the Ipsha Battleglobe costs 2 influence to rotate", () => {
  const support = (available: number) => {
    const e = startAction(), globe = add(e, HUMAN, 714, "support"), seat = factionOf(e, HUMAN);
    Object.assign(seat, { influenceRating: 6, appliedInfluence: 6 - available });
    const conflict = conflictFor(e, peer(e, NARN, {}, true).id, "military");
    const result = chooseAction(e, HUMAN, `support:${globe.id}:${conflict.id}`);
    return { ok: result.ok, rating: rating(e, HUMAN), applied: factionOf(e, HUMAN).appliedInfluence, rotated: live(e, globe).rotated };
  };
  it.fails("supporting with it applies 2 influence and leaves the rating alone", () => expect(support(6)).toEqual({ ok: true, rating: 6, applied: 2, rotated: true }));
  it.fails("it cannot rotate with only 1 influence available", () => expect(support(1)).toEqual({ ok: false, rating: 6, applied: 5, rotated: false }));
  it("an ordinary fleet rotates for free", () => {
    const e = startAction(), fleet = peer(e, HUMAN, {}, true), conflict = conflictFor(e, peer(e, NARN, {}, true).id, "military"), before = { ...factionOf(e, HUMAN) };
    must(chooseAction(e, HUMAN, `support:${fleet.id}:${conflict.id}`));
    expect([rating(e, HUMAN), factionOf(e, HUMAN).appliedInfluence]).toEqual([before.influenceRating, before.appliedInfluence]);
  });
});

describe("Bug 17 / card text: Bread and Circuses gives its influence for one turn at a time", () => {
  const attached = () => {
    const e = startAction();
    factionOf(e, HUMAN).homeFaction = true;
    const source = add(e, HUMAN, 169, "support");
    Object.assign(source, { attachedTo: ambassador(e, HUMAN).id, convertedCardType: "aftermath" });
    add(e, HUMAN, "fixture.human.outpost", "support");
    return { e, source };
  };
  const extra = (e: Engine, turns: number[]) => turns.map((turn) => {
    drive(e, () => e.state.turn === turn && e.state.phase === "action");
    return spendable(factionOf(e, HUMAN)) - rating(e, HUMAN);
  });
  it.fails("one loyal location gives 1 extra influence on every turn", () => expect(extra(attached().e, [2, 3, 4])).toEqual([1, 1, 1]));
  it.fails("blanked text gives nothing", () => {
    const { e, source } = attached();
    source.suppressed = true;
    expect(extra(e, [2])).toEqual([0]);
  });
  it.fails("it cannot target an ordinary ambassador", () => {
    const { e, conflict } = aftermathBoard(true, "diplomacy"), rule = e["behavior"](add(e, HUMAN, 169))!.aftermath!;
    expect(e["aftermathTargets"](HUMAN, conflict, rule.target!, undefined, rule)).not.toContain(ambassador(e, HUMAN).id);
  });
  it("the first turn gives 1 extra influence", () => expect(extra(attached().e, [2])).toEqual([1]));
});

describe("Bug 18 / R1 p. 34: a Drakh player may move any number of Chaos Tokens after each action", () => {
  const pass = () => {
    const e = startAction();
    noAuto(e);
    factionOf(e, HUMAN).drakh = true;
    const [from, to] = [add(e, HUMAN, 266, "support"), add(e, HUMAN, 405, "support")];
    from.chaos = 3;
    expect([from, to].map((card) => definition(e, card.definitionId).printedRace)).toEqual(["Drakh", "Drakh"]);
    must(chooseAction(e, HUMAN, "pass"));
    return { e, from, to };
  };
  it.fails("passing opens the move between two Drakh fleets", () => {
    const { e, from, to } = pass();
    expect([e.state.pending?.kind, e.state.pending?.chooserSeat]).toEqual(["chaos", HUMAN]);
    expect(optionIds(e).some((option) => option.includes(from.id) && option.includes(to.id))).toBe(true);
  });
  it.fails("the move can be declined", () => {
    const { e, from } = pass();
    expect(e.state.pending?.kind).toBe("chaos");
    must(play(e, HUMAN, "decline"));
    expect(live(e, from).chaos).toBe(3);
  });
  it.fails("all three tokens can move at once", () => {
    const { e, from, to } = pass();
    expect(e.state.pending?.kind).toBe("chaos");
    for (let i = 0; i < 2 && e.state.pending?.chooserSeat === HUMAN && e.state.pending.kind !== "action"; i++)
      must(play(e, HUMAN, optionIds(e).find((option) => option === "3" || option.endsWith(":3")) ?? optionIds(e).find((option) => option.includes(to.id))!));
    expect([live(e, from).chaos, live(e, to).chaos]).toEqual([0, 3]);
  });
  it("a player who is not Drakh gets no such choice", () => {
    const e = startAction();
    noAuto(e);
    add(e, HUMAN, 266, "support").chaos = 3;
    must(chooseAction(e, HUMAN, "pass"));
    expect(e.state.pending?.kind).not.toBe("chaos");
  });
});

describe("Bug 19 / R2:p105:e5: Seeds of Anarchy with no single leader costs everyone 2 influence", () => {
  const seeds = (human: number, narn: number) => {
    const e = startAction(), source = add(e, HUMAN, 1312, "support");
    for (const seat of [HUMAN, NARN]) factionOf(e, seat).influenceRating = 9;
    const cards = [peer(e, HUMAN, { printedAbilities: { intrigue: human } }), peer(e, NARN, { printedAbilities: { intrigue: narn } })];
    const conflict = conflictFor(e, cards[0].id, "intrigue");
    Object.assign(conflict, { cardInstanceId: source.id, behaviorId: e["behavior"](source)!.id, multiSide: true });
    conflict.commitments = cards.map((card, i) => ({ instanceId: card.id, entryGeneration: card.entryGeneration, seatId: [HUMAN, NARN][i], sideSeat: [HUMAN, NARN][i], role: "support" as const, sourceAbility: "intrigue" as const, asAbility: "intrigue" as const }));
    e.state.phase = "resolution";
    e["scoreConflict"](conflict);
    return [rating(e, HUMAN), rating(e, NARN)];
  };
  it.fails("a 5-5 tie", () => expect(seeds(5, 5)).toEqual([7, 7]));
  it("a single leader is spared", () => expect(seeds(5, 6)).toEqual([7, 9]));
});

describe("Bug 20 / R1 pp. 8, 38 Requirements: losing influence is a cost that must be payable", () => {
  const attempt = (id: number, value: number) => {
    const e = startAction(), card = add(e, HUMAN, id), seat = factionOf(e, HUMAN);
    Object.assign(seat, { influenceRating: value, appliedInfluence: 0, temporaryInfluence: 20 });
    const offered = e["actionOptions"](HUMAN).some((option) => option.id === `play:${card.id}`), ok = chooseAction(e, HUMAN, `play:${card.id}`).ok;
    return { offered, ok, rating: rating(e, HUMAN), power: powerOf(factionOf(e, HUMAN), e.state, catalogOf(e)), babylon: e.state.babylon5Influence };
  };
  it.fails("Long Term Investment is not playable at rating 3", () => expect(attempt(822, 3)).toEqual({ offered: false, ok: false, rating: 3, power: 3, babylon: 4 }));
  it.fails("For the Common Good is not playable at rating 3", () => expect(attempt(533, 3)).toEqual({ offered: false, ok: false, rating: 3, power: 3, babylon: 4 }));
  it("both work at rating 4", () => {
    expect(attempt(822, 4)).toEqual({ offered: true, ok: true, rating: 3, power: 4, babylon: 4 });
    expect(attempt(533, 4)).toEqual({ offered: true, ok: true, rating: 3, power: 3, babylon: 6 });
  });
});

describe("Bug 21 / R1 p. 24; R2:p136:e7: any attack contests a war conflict", () => {
  const contested = (attacker: string | null) => {
    const e = startAction(), fleet = peer(e, HUMAN, {}, true), war = conflictFor(e, fleet.id, "military");
    Object.assign(war, { war: true, targetFactionSeat: NARN });
    Object.assign(war.commitments[0], { role: "support", sideSeat: HUMAN });
    if (attacker) war.commitments.push({ ...war.commitments[0], instanceId: peer(e, attacker, {}, true).id, seatId: attacker, sideSeat: attacker, role: "attack" });
    return e["conflictIsContested"](war);
  };
  it.fails("an attack by the initiator", () => expect(contested(HUMAN)).toBe(true));
  it("an attack by another faction", () => expect(contested(NARN)).toBe(true));
  it("support alone does not contest", () => expect(contested(null)).toBe(false));
});

describe("Bug 22 / R2:p81:e4: Non-Aligned may open with two ambassadors of one species", () => {
  const open = (species: string) => {
    const e = newLeagueEngine();
    const vree = definition(e, "fixture.na.vree");
    catalogOf(e).set(vree.id, { ...vree, species: [species] });
    must(command(e, LEAGUE, "acknowledge"));
    must(command(e, LEAGUE, "submitDeck", { deck: starterDeck("Non-Aligned") }));
    const cards = Object.values(e.state.instances).filter((card) => card.ownerSeat === LEAGUE), of = (id: string) => cards.filter((card) => card.definitionId === id);
    const main = of("fixture.na.drazi")[0], second = of(vree.id)[0], types = new Set<string>(), others: string[] = [];
    for (const card of cards) {
      const type = definition(e, card.definitionId).primaryType;
      if (card === main || card === second || types.has(type) || others.length === 3) continue;
      types.add(type);
      others.push(card.id);
    }
    const result = command(e, LEAGUE, "selectOpening", { ambassadorId: main.id, otherIds: others, secondaryAmbassadorId: second.id });
    catalogOf(e).set(vree.id, vree);
    return { ok: result.ok, zone: e.state.instances[second.id].zone };
  };
  it.fails("two Drazi", () => expect(open("Drazi")).toEqual({ ok: true, zone: "hand" }));
  it("a Drazi and a Vree", () => expect(open("Vree")).toEqual({ ok: true, zone: "hand" }));
});

describe("Bug 23 / R1 p. 26: blanked Pak'ma'ra Spacelanes gives no Influence Rating", () => {
  const bonus = (blanked: boolean) => {
    const e = startAction(), seat = factionOf(e, HUMAN), before = effectiveInfluenceRating(e.state, seat, catalogOf(e));
    add(e, HUMAN, [...catalogOf(e).values()].find((card) => card.name === "Pak'ma'ra Spacelanes")!.id, "support").suppressed = blanked;
    e.state.relations.push({ id: "trade", kind: "free-trade", parties: [HUMAN, NARN], duringCivilWar: false });
    return effectiveInfluenceRating(e.state, seat, catalogOf(e)) - before;
  };
  it.fails("blanked", () => expect(bonus(true)).toBe(0));
  it("active", () => expect(bonus(false)).toBe(1));
});

describe("Bug 24 / R1 p. 38 You or Your: an enhancement may go on another faction's card", () => {
  const cards = [["Body Armor", 156], ["Changeling Net", 226], ["Concealed Weapon", 258], ["Credit Chip", 295], ["Fast Transport", 498], ["Latent Telepath", 778], ["Luxuries of Homeworld", 844], ["Modern Refit", 933], ["Telekinesis", 1456], ["Veteran Fleet", 1620]] as const;
  const legal = (id: number, seat: string) => {
    const e = startAction(), fleet = definition(e, id).subtypes.includes("Fleet");
    const host = peer(e, seat, fleet ? {} : { printedRace: "Human", printedAbilities: { diplomacy: 5, intrigue: 5, leadership: 5, ...(id === 778 ? {} : { psi: 5 }) } }, fleet);
    return e["enhancementAttachmentLegal"](add(e, HUMAN, id), host);
  };
  it.fails.each(cards)("%s (owner:%s) on a Narn-controlled card", (_name, id) => expect(legal(id, NARN)).toBe(true));
  it.each(cards)("%s (owner:%s) on your own card", (_name, id) => expect(legal(id, HUMAN)).toBe(true));
  it("Advanced Training says you control, so it stays on your own Ranger", () => {
    const e = startAction(), traits = { boldTraits: ["Ranger"] }, training = add(e, HUMAN, 36);
    expect([HUMAN, NARN].map((seat) => e["enhancementAttachmentLegal"](training, peer(e, seat, traits)))).toEqual([true, false]);
  });
});

/** What the declaration menu offers on a board with no supporting cards, agendas or locations. */
const declarationMenu = (id: number, setup?: (e: Engine) => void) => {
  const e = startAction();
  humanDeclaresFirst(e);
  for (const card of Object.values(e.state.instances)) if (["support", "agenda"].includes(card.zone)) e["moveZone"](card, "discard");
  setup?.(e);
  const card = add(e, HUMAN, id);
  e["promptConflict"]();
  return optionIds(e).includes(`declare:${card.id}`);
};
const narnLocation = (race: string) => (e: Engine) => {
  const id = `fixture.rules-bug-location-${race}`;
  catalogOf(e).set(id, { ...definition(e, "fixture.human.outpost"), id, identityKey: id, printedRace: race });
  add(e, NARN, id, "support");
};
describe("Bug 25 / R1 p. 25 Legal Targets: a conflict is offered only with a legal target", () => {
  const narnAgenda = (e: Engine) => { add(e, NARN, [...catalogOf(e).values()].find((card) => card.name === "The Hope of Peace")!.id, "agenda"); };
  const sameRace = (next: (e: Engine) => void) => (e: Engine) => { Object.assign(factionOf(e, NARN), { race: "Human", homeFaction: true, unrest: 5 }); next(e); };
  const cards: Array<[string, number, (e: Engine) => void]> = [
    ["Attacking Pawns", 110, (e) => { peer(e, NARN); }],
    ["Hate Crime", 622, (e) => { peer(e, NARN); }],
    ["Shadow Symbiont", 1337, (e) => { peer(e, NARN); }],
    ["Mutiny", 952, (e) => { factionOf(e, NARN).unrest = 5; peer(e, NARN, { printedRace: "Human" }, true); }],
    ["Sponsor Rebels", 1386, narnLocation("Narn")],
    ["Terrorist Strike", 1472, sameRace(narnLocation("Human"))],
    ["Forget Something?", 546, narnAgenda],
    ["Diplomatic Intrusion", 367, narnAgenda],
  ];
  it.fails.each(cards)("%s (owner:%s) is not offered without a target", (_name, id) => expect(declarationMenu(id)).toBe(false));
  it.each(cards)("%s (owner:%s) is offered with one", (_name, id, setup) => expect(declarationMenu(id, setup)).toBe(true));
});

describe("Bug 26 / card text: Death of a Planet needs a Techno-mage", () => {
  const menu = (mage: boolean) => declarationMenu(318, (e) => {
    narnLocation("Narn")(e);
    if (mage) peer(e, HUMAN, { boldTraits: ["Techno-mage"] });
  });
  it.fails("it is not offered without one", () => expect(menu(false)).toBe(false));
  it("it is offered with one", () => expect(menu(true)).toBe(true));
});
