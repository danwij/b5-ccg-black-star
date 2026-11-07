import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@b5/rules-api";
import { injectCard } from "./card-matrix/inject";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import {
  declarePressure,
  markedCharacter,
  marks,
  offerPressure,
  playPressure,
  pressureTable,
  scorePressure,
} from "./elder-mark-pressure-fixtures";

const RULESET = "published-original-v1";

function requiredPlay(engine: ReturnType<typeof playPressure>["engine"], mark: "vorlon" | "shadow"): CardDefinition {
  const behavior = mark === "vorlon" ? "event.light-shines" : "event.shadows-fall";
  const base = engine["deps"].catalog.get("owner:256");
  if (!base) throw new Error("Missing event base.");
  const id = `elder-required-${mark}`;
  const definition: CardDefinition = {
    ...base,
    id,
    printingIds: [id],
    name: id,
    behaviorRefsByRuleset: { [RULESET]: behavior },
    coverageByRuleset: { [RULESET]: "enabled" },
  };
  engine["deps"].catalog.set(id, definition);
  return definition;
}

describe("elder mark pressure", () => {
  it("Competing Interests rotates ready marked characters, bans the actor, and purges half rounded up", () => {
    const played = playPressure("owner:256");
    expect(played.ready.rotated).toBe(true);
    expect(played.already.rotated).toBe(true);
    expect(played.neutralized.rotated).toBe(false);
    expect(played.plain.rotated).toBe(false);
    expect(marks(played.engine, HUMAN, "vorlon")).toBe(1);
    expect(marks(played.engine, NARN, "vorlon")).toBe(0);
    expect(played.engine["playDefinitionAllowed"](requiredPlay(played.engine, "vorlon"), HUMAN)).toBe(false);
    expect(played.engine["playDefinitionAllowed"](requiredPlay(played.engine, "vorlon"), NARN)).toBe(true);
    expect(played.engine["playDefinitionAllowed"](played.engine["deps"].catalog.get("owner:256")!, HUMAN)).toBe(true);
    const saved = played.engine.snapshot();
    played.engine.state.instances[played.ready.id].rotated = false;
    played.engine.restore(saved);
    expect(played.engine.state.instances[played.ready.id].rotated).toBe(true);
  });

  it("Conflicting Desires uses the same pressure for Shadow Marks", () => {
    const played = playPressure("owner:261");
    expect(played.ready.rotated).toBe(true);
    expect(played.neutralized.rotated).toBe(false);
    expect(marks(played.engine, HUMAN, "shadow")).toBe(1);
    expect(marks(played.engine, NARN, "shadow")).toBe(0);
    expect(played.engine["playDefinitionAllowed"](requiredPlay(played.engine, "shadow"), HUMAN)).toBe(false);
    expect(played.engine["playDefinitionAllowed"](requiredPlay(played.engine, "shadow"), NARN)).toBe(true);
  });

  it("reverses Competing Interests rotations, purges, and the seat ban", () => {
    const played = playPressure("owner:256");
    const event = played.engine.state.eventPlays.at(-1);
    if (!event) throw new Error("The event was not recorded.");
    const counterDef = [...played.engine["deps"].catalog.values()].find(card => card.behaviorRefsByRuleset[RULESET] === "event.not-meant-to-be");
    if (!counterDef) throw new Error("Missing Not Meant to Be.");
    const counter = injectCard(played.engine, NARN, counterDef, "hand");
    factionOf(played.engine, NARN).influenceRating = 50;
    must(chooseAction(played.engine, NARN, `play:${counter.id}`));
    if (played.engine.state.pending?.resume.flow === "target") must(play(played.engine, NARN, event.id));
    expect(played.engine.state.eventPlays.find(entry => entry.id === event.id)?.reversed).toBe(true);
    expect(played.ready.rotated).toBe(false);
    expect(marks(played.engine, HUMAN, "vorlon")).toBe(3);
    expect(marks(played.engine, NARN, "vorlon")).toBe(1);
    expect(played.engine["playDefinitionAllowed"](requiredPlay(played.engine, "vorlon"), HUMAN)).toBe(true);
  });

  it("Attack the Shadows is refused while the actor has Shadow Marks and won or lost on the printed results", () => {
    const blocked = pressureTable("owner:108");
    markedCharacter(blocked.engine, HUMAN, "shadow", 1);
    markedCharacter(blocked.engine, NARN, "shadow", 1);
    expect(offerPressure(blocked.engine, blocked.card.id)).toBe(false);

    const won = pressureTable("owner:108");
    const target = markedCharacter(won.engine, NARN, "shadow", 3);
    const before = factionOf(won.engine, HUMAN).influenceRating;
    const targetBefore = factionOf(won.engine, NARN).influenceRating;
    declarePressure(won);
    expect(won.engine.state.conflicts[0]?.targetFactionSeat).toBe(NARN);
    scorePressure(won.engine, won.card.id, "support");
    expect(won.card.zone).toBe("hand");
    expect(target.marks.shadow).toBe(1);
    expect(factionOf(won.engine, HUMAN).influenceRating).toBe(before + 1);
    expect(factionOf(won.engine, NARN).influenceRating).toBe(targetBefore - 1);

    const short = pressureTable("owner:108");
    const one = markedCharacter(short.engine, NARN, "shadow", 1);
    declarePressure(short);
    scorePressure(short.engine, short.card.id, "support");
    expect(one.marks.shadow ?? 0).toBe(0);
    expect(short.card.zone).toBe("hand");

    const lost = pressureTable("owner:108");
    markedCharacter(lost.engine, NARN, "shadow", 2);
    const power = factionOf(lost.engine, HUMAN).powerBonus;
    const influence = factionOf(lost.engine, HUMAN).influenceRating;
    const shadows = lost.engine.state.shadowInfluence;
    declarePressure(lost);
    scorePressure(lost.engine, lost.card.id, "oppose");
    expect(lost.card.zone).toBe("discard");
    expect(factionOf(lost.engine, HUMAN).powerBonus).toBe(power - 1);
    expect(factionOf(lost.engine, HUMAN).influenceRating).toBe(influence - 1);
    expect(lost.engine.state.shadowInfluence).toBe(shadows + 1);
  });

  it("lets any positive ability support Attack the Shadows and keeps location support closed", () => {
    const table = pressureTable("owner:108");
    markedCharacter(table.engine, NARN, "shadow", 1);
    const conflict = declarePressure(table);
    table.engine["revealConflicts"]();
    const fighter = markedCharacter(table.engine, HUMAN, "shadow", 0, { diplomacy: 2, leadership: 4 });
    fighter.marks = {};
    const psi = markedCharacter(table.engine, HUMAN, "shadow", 0, { psi: 3 });
    psi.marks = {};
    const fleetBase = table.engine["deps"].catalog.get("owner:1189");
    const locationBase = [...table.engine["deps"].catalog.values()].find(card => card.primaryType === "location");
    if (!fleetBase || !locationBase) throw new Error("Missing fleet or location.");
    const fleet = injectCard(table.engine, HUMAN, { ...fleetBase, printedAbilities: { military: 3 } }, "support");
    const location = injectCard(table.engine, HUMAN, locationBase, "support");
    fleet.faceDown = false;
    location.faceDown = false;
    expect(table.engine["canParticipate"](fighter, conflict, "support")).toBe(true);
    expect(table.engine["canParticipate"](psi, conflict, "support")).toBe(true);
    expect(table.engine["canParticipate"](fleet, conflict, "support")).toBe(true);
    expect(table.engine["canParticipate"](location, conflict, "support")).toBe(false);
    must(chooseAction(table.engine, HUMAN, `support:${fighter.id}:${conflict.id}`));
    expect(table.engine.state.pending?.resume.flow).toBe("participation-ability");
    const leadership = table.engine.state.pending?.options.find(option => option.id.startsWith("leadership:"));
    expect(leadership).toBeTruthy();
    must(play(table.engine, HUMAN, leadership!.id));
    expect(conflict.commitments.find(entry => entry.instanceId === fighter.id)?.sourceAbility).toBe("leadership");
  });

  it("Resist the Vorlons mirrors the unsuccessful Vorlon result", () => {
    const lost = pressureTable("owner:1242");
    markedCharacter(lost.engine, NARN, "vorlon", 2);
    const vorlons = lost.engine.state.vorlonInfluence;
    declarePressure(lost);
    scorePressure(lost.engine, lost.card.id, "oppose");
    expect(lost.card.zone).toBe("discard");
    expect(lost.engine.state.vorlonInfluence).toBe(vorlons + 1);
    expect(factionOf(lost.engine, HUMAN).powerBonus).toBe(-1);
  });
});
