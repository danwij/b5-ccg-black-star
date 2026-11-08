import { describe, expect, it } from "vitest";
import type { CardInstance } from "@b5/engine-kernel";
import type { ConflictState } from "../../engine-kernel/src/model";
import { command, HUMAN, NARN, factionOf, must, play } from "./helpers";
import { attackConflict, declareDiplomatic, diplomaticTable, menu, offerConflict, scoreDiplomatic } from "./diplomatic-states-fixtures";
import { injectCard } from "./card-matrix/inject";
import type { CardDefinition } from "@b5/rules-api";

function piece(table: ReturnType<typeof diplomaticTable>, seat: string, type: "character" | "fleet", race: string, ability: "diplomacy" | "leadership" | "military", amount: number): CardInstance {
  const base = table.engine["deps"].catalog.get(type === "fleet" ? "owner:1189" : "owner:735");
  if (!base) throw new Error(`Missing ${type} base.`);
  const id = `fixture-diplomatic-${type}-${race}-${table.engine.state.nextSerial}`;
  const definition: CardDefinition = {
    ...base,
    id,
    printingIds: [id],
    name: `${race} ${type}`,
    primaryType: type,
    printedRace: race,
    species: [],
    subtypes: [],
    printedCost: 1,
    undefinedInfluenceCost: false,
    printedAbilities: { [ability]: amount },
    printedMarks: {},
    identityKey: id,
    identityClass: "multiple",
    boldTraits: [],
    behaviorRefsByRuleset: {},
    coverageByRuleset: { "published-original-v1": "enabled" },
  };
  table.engine["deps"].catalog.set(id, definition);
  const card = injectCard(table.engine, seat, definition, "support");
  card.faceDown = false;
  card.marks = {};
  return card;
}

function attacks(engine: ReturnType<typeof diplomaticTable>["engine"], attacker: CardInstance, target: CardInstance, type: "military" | "diplomacy"): string[] {
  return engine["calculateAttackTargets"](attacker, attackConflict(attacker, target, type)).map((card: CardInstance) => card.id);
}

describe("diplomatic states", () => {
  // R1, States / War: entering war cancels other states unless specified otherwise.
  it.each([
    ["owner:986", "neutrality"],
    ["owner:1008", "non-aggression"],
    ["owner:1034", "officer-exchange"],
  ])("war ends %s, restores attacks, and releases exchange leaders", (cardId, kind) => {
    const table = diplomaticTable(cardId);
    const humanFleet = piece(table, HUMAN, "fleet", "Human", "military", 4);
    const narnFleet = piece(table, NARN, "fleet", "Narn", "military", 4);
    const leader = piece(table, HUMAN, "character", "Human", "leadership", 3);
    declareDiplomatic(table);
    scoreDiplomatic(table.engine, table.card.id);
    expect(table.engine.state.relations.some(relation => relation.kind === kind)).toBe(true);
    if (kind === "officer-exchange") {
      table.engine.state.phase = "action";
      table.engine.state.pending = null;
      table.engine.state.cursor = table.engine["turnOrder"]().indexOf(HUMAN);
      table.engine["promptAction"](false);
      must(play(table.engine, HUMAN, `lead:${leader.id}:${narnFleet.id}`));
      must(play(table.engine, NARN, "permit"));
      expect(leader.leaderOf).toBe(narnFleet.id);
    } else {
      expect(attacks(table.engine, humanFleet, narnFleet, "military")).not.toContain(narnFleet.id);
    }
    // A state with a third race must survive this war.
    const minbari = "seat-minbari";
    table.engine.state.factions.push({ ...structuredClone(factionOf(table.engine, NARN)), seatId: minbari, factionId: "minbari-faction", race: "Minbari" });
    table.engine.state.relations.push({ id: "unrelated-neutrality", kind: "neutrality", parties: [HUMAN, minbari], treaty: {
      id: "unrelated-treaty", races: ["Human", "Minbari"], partners: [HUMAN, minbari], sourceId: table.card.id,
    } });
    const beforeWar = table.engine.snapshot();
    const enterWar = () => table.engine["declareWar"](HUMAN, NARN, "forced");
    enterWar();
    expect(table.engine.state.relations.some(relation => relation.kind === kind && relation.id !== "unrelated-neutrality")).toBe(false);
    expect(table.engine.state.relations.some(relation => relation.kind === "war")).toBe(true);
    expect(table.engine.state.relations.some(relation => relation.id === "unrelated-neutrality")).toBe(true);
    expect(attacks(table.engine, humanFleet, narnFleet, "military")).toContain(narnFleet.id);
    if (kind === "non-aggression") expect(table.engine["blockedMilitary"](HUMAN, NARN)).toBe(false);
    if (kind === "officer-exchange") {
      expect(leader.leaderOf).toBeNull();
      expect(table.engine["officerExchangeBetween"](HUMAN, NARN)).toBe(false);
    }
    const settled = table.engine.snapshot();
    table.engine.restore(beforeWar);
    enterWar();
    expect(table.engine.snapshot()).toEqual(settled);
  });

  it("preserves a pre-civil-war Officer Exchange for reunification", () => {
    const table = diplomaticTable("owner:1034");
    factionOf(table.engine, NARN).race = "Human";
    declareDiplomatic(table);
    scoreDiplomatic(table.engine, table.card.id);
    table.engine["beginCivilWar"]("Human");
    expect(table.engine.state.relations.some(relation => relation.kind === "officer-exchange")).toBe(true);
    expect(table.engine["officerExchangeBetween"](HUMAN, NARN)).toBe(false);
    table.engine["endCivilWar"]("Human");
    expect(table.engine["officerExchangeBetween"](HUMAN, NARN)).toBe(true);
  });

  it("creates Neutrality, doubles Diplomacy, and blocks attacks between the two races", () => {
    const table = diplomaticTable("owner:986");
    const human = piece(table, HUMAN, "character", "Human", "diplomacy", 4);
    const narn = piece(table, NARN, "character", "Narn", "diplomacy", 3);
    const humanFleet = piece(table, HUMAN, "fleet", "Human", "military", 3);
    const narnFleet = piece(table, NARN, "fleet", "Narn", "military", 3);
    const neutral = piece(table, HUMAN, "fleet", "Neutral", "military", 3);
    expect(attacks(table.engine, human, narn, "diplomacy")).toContain(narn.id);
    expect(attacks(table.engine, humanFleet, narnFleet, "military")).toContain(narnFleet.id);
    declareDiplomatic(table);
    const conflict = table.engine.state.conflicts.find(entry => entry.cardInstanceId === table.card.id);
    if (!conflict) throw new Error("Neutrality was not declared.");
    expect(conflict.targetRace).toBe("Narn");
    table.engine.state.phase = "resolution";
    const commitment = { instanceId: human.id, seatId: HUMAN, sideSeat: HUMAN, role: "support" as const, sourceAbility: "diplomacy" as const, asAbility: "diplomacy" as const, entryGeneration: human.entryGeneration };
    conflict.commitments.push(commitment);
    const doubled = table.engine["contribution"](commitment, conflict);
    conflict.declarationBlankedAtReveal = true;
    const plain = table.engine["contribution"](commitment, conflict);
    expect(plain).toBeGreaterThan(0);
    expect(doubled).toBe(plain * 2);
    conflict.declarationBlankedAtReveal = false;
    scoreDiplomatic(table.engine, table.card.id);
    expect(table.engine.state.relations.filter(relation => relation.kind === "neutrality").length).toBeGreaterThan(0);
    expect(attacks(table.engine, human, narn, "diplomacy")).not.toContain(narn.id);
    expect(attacks(table.engine, narnFleet, humanFleet, "military")).not.toContain(humanFleet.id);
    expect(attacks(table.engine, neutral, narnFleet, "military")).toContain(narnFleet.id);
    const again = injectCard(table.engine, HUMAN, table.engine["deps"].catalog.get("owner:986")!, "hand");
    again.faceDown = true;
    expect(offerConflict(table.engine, again.id)).toBe(false);
  });

  it("lets either race cancel Neutrality during the draw round and restores it from a snapshot", () => {
    const table = diplomaticTable("owner:986");
    declareDiplomatic(table);
    scoreDiplomatic(table.engine, table.card.id);
    table.engine.state.pending = null;
    table.engine.state.cursor = 0;
    table.engine["promptDiscard"]();
    const cancel = menu(table.engine)?.options.find(option => option.id.startsWith("cancel-neutrality:"));
    expect(cancel).toBeTruthy();
    const saved = table.engine.snapshot();
    must(play(table.engine, menu(table.engine)!.chooserSeat, cancel!.id));
    expect(table.engine.state.relations.some(relation => relation.kind === "neutrality")).toBe(false);
    table.engine.restore(saved);
    expect(table.engine.state.relations.some(relation => relation.kind === "neutrality")).toBe(true);
    table.engine.state.cursor = table.engine["turnOrder"]().indexOf(NARN);
    table.engine.state.pending = null;
    table.engine["promptDiscard"]();
    const narnCancel = menu(table.engine)?.options.find(option => option.id.startsWith("cancel-neutrality:"));
    expect(narnCancel).toBeTruthy();
    must(play(table.engine, NARN, narnCancel!.id));
    expect(table.engine.state.relations.some(relation => relation.kind === "neutrality")).toBe(false);
  });

  it("creates a Non-Aggression Pact from a race pair and ends it at tension 4", () => {
    const table = diplomaticTable("owner:1008");
    const human = piece(table, HUMAN, "character", "Human", "diplomacy", 2);
    const narn = piece(table, NARN, "character", "Narn", "diplomacy", 2);
    const humanFleet = piece(table, HUMAN, "fleet", "Human", "military", 3);
    const narnFleet = piece(table, NARN, "fleet", "Narn", "military", 3);
    table.engine["setTension"]("Human->Narn", 3);
    expect(offerConflict(table.engine, table.card.id)).toBe(false);
    table.engine["setTension"]("Human->Narn", 2);
    const before = table.engine.state.babylon5Influence;
    declareDiplomatic(table);
    const conflict = table.engine.state.conflicts.find(entry => entry.cardInstanceId === table.card.id);
    expect(conflict?.pairTargets).toEqual([HUMAN, NARN]);
    scoreDiplomatic(table.engine, table.card.id);
    expect(table.engine.state.babylon5Influence).toBe(before + 1);
    expect(table.engine["blockedMilitary"](HUMAN, NARN)).toBe(true);
    expect(table.engine["factionConflictTargetLegal"](HUMAN, factionOf(table.engine, NARN), { otherFaction: true }, { type: "diplomacy", behaviorId: "" })).toBe(true);
    expect(table.engine["factionConflictTargetLegal"](HUMAN, factionOf(table.engine, NARN), { otherFaction: true }, { type: "military", behaviorId: "" })).toBe(false);
    expect(attacks(table.engine, human, narn, "diplomacy")).toContain(narn.id);
    expect(attacks(table.engine, humanFleet, narnFleet, "military")).not.toContain(narnFleet.id);
    table.engine["setTension"]("Narn->Human", 4);
    expect(table.engine.state.relations.some(relation => relation.kind === "non-aggression")).toBe(false);
    expect(table.engine["blockedMilitary"](HUMAN, NARN)).toBe(false);
    expect(attacks(table.engine, humanFleet, narnFleet, "military")).toContain(narnFleet.id);
  });

  it("grants Officer Exchange to another faction, including the same race, and asks permission to lead", () => {
    const table = diplomaticTable("owner:1034");
    factionOf(table.engine, NARN).race = "Human";
    table.engine["setTension"]("Human->Human", 3);
    expect(offerConflict(table.engine, table.card.id)).toBe(false);
    table.engine["setTension"]("Human->Human", 2);
    const before = factionOf(table.engine, HUMAN).influenceRating;
    declareDiplomatic(table);
    scoreDiplomatic(table.engine, table.card.id);
    expect(factionOf(table.engine, HUMAN).influenceRating).toBe(before + 1);
    expect(table.engine.state.relations.filter(relation => relation.kind === "officer-exchange")).toHaveLength(1);
    const second = injectCard(table.engine, HUMAN, table.engine["deps"].catalog.get("owner:1034")!, "hand");
    second.faceDown = true;
    expect(offerConflict(table.engine, second.id)).toBe(true);
    declareDiplomatic({ engine: table.engine, card: second });
    scoreDiplomatic(table.engine, second.id);
    expect(factionOf(table.engine, HUMAN).influenceRating).toBe(before + 2);
    expect(table.engine.state.relations.filter(relation => relation.kind === "officer-exchange")).toHaveLength(1);
    table.engine["setTension"]("Human->Human", 5);
    expect(table.engine.state.relations.some(relation => relation.kind === "officer-exchange")).toBe(false);
  });

  it("requires the fleet controller's permission and drops a foreign leader when the exchange ends", () => {
    const table = diplomaticTable("owner:1034");
    const leader = piece(table, HUMAN, "character", "Human", "leadership", 3);
    const fleet = piece(table, NARN, "fleet", "Narn", "military", 4);
    declareDiplomatic(table);
    scoreDiplomatic(table.engine, table.card.id);
    table.engine.state.phase = "action";
    table.engine.state.pending = null;
    table.engine.state.cursor = table.engine["turnOrder"]().indexOf(HUMAN);
    table.engine["promptAction"](false);
    const lead = menu(table.engine)?.options.find(option => option.id === `lead:${leader.id}:${fleet.id}`);
    expect(lead).toBeTruthy();
    must(play(table.engine, HUMAN, lead!.id));
    expect(menu(table.engine)?.chooserSeat).toBe(NARN);
    const saved = table.engine.snapshot();
    must(play(table.engine, NARN, "decline"));
    expect(leader.rotated).toBe(false);
    expect(leader.leaderOf ?? null).toBeNull();
    table.engine.restore(saved);
    must(play(table.engine, NARN, "permit"));
    expect(table.engine.state.instances[leader.id].rotated).toBe(true);
    expect(table.engine.state.instances[leader.id].leaderOf).toBe(fleet.id);
    const limited = { id: "limited-lead", status: "initiated", type: "diplomacy", initiatorSeat: HUMAN, behaviorId: "conflict.pull-from-behind", origin: "card", faceDown: false, declarationBlankedAtReveal: false, commitments: [] } as unknown as ConflictState;
    const open = { ...limited, id: "open-lead", behaviorId: "" } as ConflictState;
    expect(table.engine["participationTextAllows"](fleet, limited, false)).toBe(false);
    expect(table.engine["participationTextAllows"](fleet, open, false)).toBe(true);
    table.engine["setTension"]("Human->Narn", 5);
    table.engine["setTension"]("Narn->Human", 5);
    expect(table.engine.state.instances[leader.id].leaderOf).toBeNull();
    expect(table.engine.state.relations.some(relation => relation.kind === "officer-exchange")).toBe(false);
    table.engine.state.phase = "action";
    table.engine.state.pending = null;
    table.engine["promptAction"](false);
    const decision = menu(table.engine)!;
    const forged = command(table.engine, HUMAN, "submitChoice", { decisionId: decision.decisionId, optionIds: [`lead:${leader.id}:${fleet.id}`] });
    expect(forged.ok).toBe(false);
    expect(table.engine.state.instances[leader.id].leaderOf).toBeNull();
  });
});
