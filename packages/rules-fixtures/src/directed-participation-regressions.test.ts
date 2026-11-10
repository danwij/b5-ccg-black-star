import { it, expect } from "vitest";
import { directedTable, person, openedConflict, supportConflict, fewestNarn, live, commitmentFor, playRacialCommand, playCallForHelp, resolveUpperHand } from "./directed-participation-fixtures";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";

// Printed rotation cost and R1 ready/rotated cards: the payer must be in play.
it.each(["hand", "deck", "discard", "removed"] as const)("Hidden Pressures cannot pay its rotation using a character in %s", zone => {
  const engine = directedTable();
  const target = person(engine, HUMAN, "Human", 20, "support");
  const hand = person(engine, NARN, "Narn", 30, "hand");
  engine["moveZone"](hand, zone);
  const conflict = openedConflict(engine, { id: "review-hand" });
  supportConflict(engine, HUMAN, target, conflict);
  const event = injectCard(engine, NARN, engine["deps"].catalog.get("owner:637")!, "hand");
  expect(chooseAction(engine, NARN, `play:${event.id}`).ok).toBe(false);
  expect(factionOf(engine, NARN).appliedInfluence).toBe(0);
  expect(live(engine, hand.id).rotated).toBe(false);
  expect(live(engine, event.id).zone).toBe("hand");
});

it("A Call For Help must preserve the participant cap from Internal Disruptions", () => {
  const engine = directedTable();
  const narn = fewestNarn(engine);
  const conflict = openedConflict(engine, { id: "review-cap" });
  const base = engine["deps"].catalog.get("fixture.human.diplomat")!;
  const def = { ...base, id: "review-cap-source", identityKey: "review-cap-source", behaviorRefsByRuleset: { "published-original-v1": "enhancement.internal-disruptions" } };
  engine["deps"].catalog.set(def.id, def);
  injectCard(engine, HUMAN, def, "support");
  factionOf(engine, NARN).unrest = 4;
  for (let i = 0; i < 3; i++) supportConflict(engine, NARN, person(engine, NARN, "Narn", 3, "support"), conflict);
  expect(engine["canParticipate"](narn, conflict, "support")).toBe(false);
  expect(engine["callForHelpOptions"](HUMAN, NARN).some(option => option.id === `join:${narn.id}:${conflict.id}:support`)).toBe(false);
});

it("A Call For Help reverses rotation and commitment after choosing a supported side", () => {
  const engine = directedTable();
  const narn = fewestNarn(engine);
  const conflict = openedConflict(engine, { id: "review-side", multiSide: true, behaviorId: "conflict.power-politics-generated" });
  const event = injectCard(engine, HUMAN, engine["deps"].catalog.get("owner:4")!, "hand");
  must(chooseAction(engine, HUMAN, `play:${event.id}`));
  must(play(engine, HUMAN, `join:${narn.id}:${conflict.id}:support`));
  expect(engine.state.pending?.resume.flow).toBe("participation-side");
  const saved = engine.snapshot(); engine.restore(saved);
  must(play(engine, HUMAN, HUMAN));
  expect(live(engine, narn.id).rotated).toBe(true);
  const played = engine.state.eventPlays.find(entry => entry.sourceInstanceId === event.id)!;
  engine["reverseEventPlay"](NARN, played.id);
  expect(live(engine, narn.id).rotated).toBe(false);
  expect(commitmentFor(engine.state.conflicts.find(entry => entry.id === conflict.id)!, narn.id)).toBeUndefined();
});

it("Racial Command preserves foreign-character permission across a conversion choice", () => {
  const engine = directedTable();
  const character = person(engine, NARN, "Human", 3, "support");
  const def = engine["deps"].catalog.get(character.definitionId)!;
  engine["deps"].catalog.set(def.id, { ...def, printedAbilities: { diplomacy: 3, intrigue: 4, leadership: 2 } });
  character.abilityConversions = [
    { source: "intrigue", as: "diplomacy", untilTurn: engine.state.turn },
    { source: "leadership", as: "diplomacy", untilTurn: engine.state.turn },
  ];
  const conflict = openedConflict(engine, { id: "review-conversion" });
  playRacialCommand(engine);
  must(chooseAction(engine, HUMAN, "racial-command"));
  must(play(engine, HUMAN, `command:${character.id}:${conflict.id}:support`));
  expect(engine.state.pending?.resume.flow).toBe("character-ability-use");
  const saved = engine.snapshot(); engine.restore(saved);
  const result = play(engine, HUMAN, "intrigue");
  expect(result.ok, result.error?.message).toBe(true);
  expect(commitmentFor(engine.state.conflicts.find(entry => entry.id === conflict.id)!, character.id)?.seatId).toBe(HUMAN);
});

it("A Call For Help bypasses Limited Strike's faction admission gate", () => {
  const engine = directedTable();
  const narn = fewestNarn(engine);
  engine.state.factions.push({ ...structuredClone(factionOf(engine, HUMAN)), seatId: "review-minbari", factionId: "review-minbari", race: "Minbari", originalRace: "Minbari", ambassadorInstanceId: null });
  const minbari = person(engine, "review-minbari", "Minbari", 1, "innerCircle");
  factionOf(engine, "review-minbari").ambassadorInstanceId = minbari.id;
  person(engine, "review-minbari", "Minbari", 1, "innerCircle");
  const def = engine["deps"].catalog.get(narn.definitionId)!;
  engine["deps"].catalog.set(def.id, { ...def, printedAbilities: { diplomacy: 4 } });
  narn.abilityConversions = [{ source: "diplomacy", as: "military", untilTurn: engine.state.turn }];
  const conflict = openedConflict(engine, { id: "review-limited", type: "military", behaviorId: "conflict.limited-strike", targetFactionSeat: "review-minbari" });
  expect(engine["uniqueFewestInnerCircleSeat"]()).toBe(NARN);
  expect(engine["canParticipate"](narn, conflict, "support")).toBe(false);
  expect(engine["callForHelpOptions"](HUMAN, NARN).some(option => option.id === `join:${narn.id}:${conflict.id}:support`)).toBe(true);
  playCallForHelp(engine, conflict);
  expect(commitmentFor(engine.state.conflicts.find(entry => entry.id === conflict.id)!, narn.id)).toMatchObject({ seatId: NARN, sourceAbility: "diplomacy", asAbility: "military" });
});

it("A Call For Help cannot waive Well of Forever's Legacy or Crusade requirement", () => {
  const engine = directedTable();
  const narn = fewestNarn(engine);
  const ambassador = live(engine, factionOf(engine, HUMAN).ambassadorInstanceId!);
  ambassador.marks.destiny = 2;
  const conflict = openedConflict(engine, { id: "review-trait", type: "special", multiSide: true, behaviorId: "conflict.well-of-forever" });
  expect(engine["effectiveBoldTraits"](narn)).not.toContain("Legacy");
  expect(engine["effectiveBoldTraits"](narn)).not.toContain("Crusade");
  expect(engine["canParticipate"](narn, conflict, "support")).toBe(false);
  expect(engine["callForHelpOptions"](HUMAN, NARN).some(option => option.id === `join:${narn.id}:${conflict.id}:support`)).toBe(false);
  const definition = engine["deps"].catalog.get(narn.definitionId)!;
  engine["deps"].catalog.set(definition.id, { ...definition, boldTraits: ["Legacy"] });
  expect(engine["callForHelpOptions"](HUMAN, NARN).some(option => option.id === `join:${narn.id}:${conflict.id}:support`)).toBe(true);
});

it.each(["contextual", "conversion"] as const)("A Call For Help records one reversible action through %s ability and side choices", mode => {
  const engine = directedTable(), narn = fewestNarn(engine);
  const definition = engine["deps"].catalog.get(narn.definitionId)!;
  engine["deps"].catalog.set(definition.id, { ...definition, printedAbilities: { diplomacy: 4, intrigue: 5 } });
  if (mode === "conversion") narn.abilityConversions = [{ source: "intrigue", as: "diplomacy", untilTurn: engine.state.turn }];
  else {
    const learned = [...engine["deps"].catalog.values()].find(card => card.behaviorRefsByRuleset["published-original-v1"] === "aftermath.there-is-danger-remember")!;
    const attachment = injectCard(engine, NARN, learned, "support");
    attachment.attachedTo = narn.id;
    attachment.aftermathControl = { hostGeneration: narn.entryGeneration, conflictType: "diplomacy", ability: "intrigue" };
  }
  const conflict = openedConflict(engine, { id: `review-chain-${mode}`, multiSide: true, behaviorId: "conflict.power-politics-generated", alternateParticipationAbilities: mode === "contextual" ? ["intrigue"] : [] });
  const event = injectCard(engine, HUMAN, engine["deps"].catalog.get("owner:4")!, "hand");
  const ordinal = engine.state.actionOrdinal[HUMAN] ?? 0;
  must(chooseAction(engine, HUMAN, `play:${event.id}`));
  must(play(engine, HUMAN, `join:${narn.id}:${conflict.id}:support`));
  expect(engine.state.pending?.resume.flow).toBe(mode === "contextual" ? "participation-ability" : "character-ability-use");
  let saved = engine.snapshot(); engine.restore(saved);
  must(play(engine, HUMAN, engine.state.pending!.options.find(option => option.id.includes("intrigue"))!.id));
  expect(engine.state.pending?.resume.flow).toBe("participation-side");
  saved = engine.snapshot(); engine.restore(saved);
  must(play(engine, HUMAN, NARN));
  const joined = engine.state.conflicts.find(entry => entry.id === conflict.id)!;
  expect(commitmentFor(joined, narn.id)).toMatchObject({ seatId: NARN, sideSeat: NARN, sourceAbility: "intrigue" });
  expect(engine.state.actionOrdinal[HUMAN]).toBe(ordinal + 1);
  expect(factionOf(engine, HUMAN).appliedInfluence).toBe(1);
  const played = engine.state.eventPlays.find(entry => entry.sourceInstanceId === event.id)!;
  const receipts = played.operationIds.map(id => engine.state.operations.find(entry => entry.id === id)!.kind);
  expect(receipts.filter(kind => kind === "forcedRotation")).toHaveLength(1);
  expect(receipts.filter(kind => kind === "participationWithdrawal")).toHaveLength(1);
  const reversal = [...engine["deps"].catalog.values()].find(card => card.behaviorRefsByRuleset["published-original-v1"] === "event.not-meant-to-be")!;
  const source = injectCard(engine, NARN, reversal, "hand");
  must(chooseAction(engine, NARN, `play:${source.id}`));
  if (engine.state.pending?.options.some(option => option.id === played.id)) must(play(engine, NARN, played.id));
  expect(engine.state.eventPlays.find(entry => entry.id === played.id)?.reversed).toBe(true);
  expect(live(engine, narn.id).rotated).toBe(false);
  expect(commitmentFor(engine.state.conflicts.find(entry => entry.id === conflict.id)!, narn.id)).toBeUndefined();
  expect(factionOf(engine, HUMAN).appliedInfluence).toBe(1);
});

it("The Upper Hand preserves permission across a foreign host's conversion choice", () => {
  const engine = directedTable(), host = person(engine, NARN, "Narn", 3, "support");
  const definition = engine["deps"].catalog.get(host.definitionId)!;
  engine["deps"].catalog.set(definition.id, { ...definition, printedAbilities: { diplomacy: 3, intrigue: 4 } });
  host.abilityConversions = [{ source: "intrigue", as: "diplomacy", untilTurn: engine.state.turn }];
  const conflict = openedConflict(engine, { id: "review-upper-conversion" });
  const enhancement = injectCard(engine, HUMAN, engine["deps"].catalog.get("owner:1514")!, "support");
  resolveUpperHand(engine, enhancement, host, true);
  const ordinal = engine.state.actionOrdinal[HUMAN] ?? 0;
  must(chooseAction(engine, HUMAN, `activate:${enhancement.id}`));
  must(play(engine, HUMAN, "support"));
  expect(engine.state.pending?.resume.flow).toBe("character-ability-use");
  const saved = engine.snapshot(); engine.restore(saved);
  must(play(engine, HUMAN, "intrigue"));
  expect(live(engine, enhancement.id).zone).toBe("discard");
  expect(live(engine, host.id).controllerSeat).toBe(NARN);
  expect(commitmentFor(engine.state.conflicts.find(entry => entry.id === conflict.id)!, host.id)).toMatchObject({ seatId: HUMAN, sourceAbility: "intrigue", asAbility: "diplomacy" });
  expect(engine.state.actionOrdinal[HUMAN]).toBe(ordinal + 1);
});

it("directed admission neither reuses nor poisons ordinary forecast permissions", () => {
  const engine = directedTable(), narn = fewestNarn(engine);
  const conflict = openedConflict(engine, { id: "review-scope", behaviorId: "conflict.rally-the-people" });
  const saved = engine.snapshot();
  engine["withParticipationReadScope"](() => {
    expect(engine["canParticipate"](narn, conflict, "support")).toBe(false);
    expect(engine["callForHelpOptions"](HUMAN, NARN).some(option => option.id === `join:${narn.id}:${conflict.id}:support`)).toBe(true);
    expect(engine["canParticipate"](narn, conflict, "support")).toBe(false);
  });
  expect(engine.snapshot()).toEqual(saved);
});

it("Racial Command checks Limited Strike admission for the director while preserving the character's controller", () => {
  const engine = directedTable();
  engine.state.factions.push({ ...structuredClone(factionOf(engine, HUMAN)), seatId: "director-minbari", factionId: "director-minbari", race: "Minbari", originalRace: "Minbari", ambassadorInstanceId: null });
  const minbari = person(engine, "director-minbari", "Minbari", 1, "innerCircle");
  factionOf(engine, "director-minbari").ambassadorInstanceId = minbari.id;
  const character = person(engine, NARN, "Human", 4, "support");
  character.abilityConversions = [{ source: "diplomacy", as: "military", untilTurn: engine.state.turn }];
  const conflict = openedConflict(engine, { id: "director-limited", type: "military", behaviorId: "conflict.limited-strike", targetFactionSeat: "director-minbari" });
  expect(engine["canParticipate"](character, conflict, "support")).toBe(false);
  playRacialCommand(engine);
  must(chooseAction(engine, HUMAN, "racial-command"));
  must(play(engine, HUMAN, `command:${character.id}:${conflict.id}:support`));
  expect(commitmentFor(engine.state.conflicts.find(entry => entry.id === conflict.id)!, character.id)?.seatId).toBe(HUMAN);
  expect(live(engine, character.id).controllerSeat).toBe(NARN);
  const excluded = openedConflict(engine, { id: "director-excluded", initiatorSeat: "director-minbari", type: "military", behaviorId: "conflict.limited-strike", targetFactionSeat: NARN });
  live(engine, character.id).rotated = false;
  expect(engine["racialCommandOptions"](HUMAN).some(option => option.id.includes(`:${excluded.id}:`))).toBe(false);
});
