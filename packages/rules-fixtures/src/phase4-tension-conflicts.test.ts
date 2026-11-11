import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
import {
  choose,
  declareTension,
  directed,
  findConflict,
  placeFleet,
  revealForDiscard,
  placeLocation,
  score,
  setDirected,
  tensionTable,
} from "./tension-conflicts-fixtures";

describe("tension conflicts", () => {
  it("raises both tensions and discards the outpost, but reaching 5 does not start a war", () => {
    const engine = tensionTable();
    setDirected(engine, HUMAN, NARN, 4);
    setDirected(engine, NARN, HUMAN, 4);
    const location = placeLocation(engine, NARN, "Border Outpost");
    const declared = declareTension(engine, "owner:107");
    choose(engine, `loc-target:${location.id}`);
    expect(engine.state.tensions[directed(engine, HUMAN, NARN)]).toBe(5);
    expect(engine.state.tensions[directed(engine, NARN, HUMAN)]).toBe(5);
    expect(engine.state.relations.some(relation => relation.kind === "war")).toBe(false);
    const saved = engine.snapshot();
    score(engine, declared, 0, 8);
    expect(engine.state.instances[location.id]?.zone).toBe("support");
    engine.restore(saved);
    score(engine, engine.state.instances[declared.id]!, 8);
    expect(engine.state.instances[location.id]?.zone).toBe("discard");
  });

  it("enters war only when a tension was already 5, and an empty discard reverses that", () => {
    const engine = tensionTable();
    setDirected(engine, HUMAN, NARN, 5);
    setDirected(engine, NARN, HUMAN, 2);
    const location = placeLocation(engine, NARN, "Forward Outpost");
    const declared = declareTension(engine, "owner:107");
    choose(engine, `loc-target:${location.id}`);
    const conflict = findConflict(engine, declared);
    expect(engine.state.tensions[directed(engine, HUMAN, NARN)]).toBe(5);
    expect(engine.state.tensions[directed(engine, NARN, HUMAN)]).toBe(3);
    expect(engine.state.relations.some(relation => relation.kind === "war" && relation.parties.includes(HUMAN) && relation.parties.includes(NARN))).toBe(true);
    revealForDiscard(engine, declared);
    const base = engine["deps"].catalog.get("fixture.event.gain-one");
    if (!base) throw new Error("Missing event fixture.");
    const definition: CardDefinition = {
      ...base,
      id: "fixture.event.discard-empty-conflict",
      printingIds: ["fixture.event.discard-empty-conflict"],
      name: "Discard Empty Conflict",
      identityKey: "fixture.event.discard-empty-conflict",
      printedCost: 2,
      behaviorRefsByRuleset: { "published-original-v1": "event.this-was-a-mistake" },
      coverageByRuleset: { "published-original-v1": "enabled" },
    };
    engine["deps"].catalog.set(definition.id, definition);
    const event = injectCard(engine, HUMAN, definition, "hand");
    must(chooseAction(engine, HUMAN, `play:${event.id}`));
    const pending = engine.state.pending;
    if (pending?.resume.flow === "target") must(play(engine, HUMAN, conflict.id));
    expect(engine.state.tensions[directed(engine, HUMAN, NARN)]).toBe(5);
    expect(engine.state.tensions[directed(engine, NARN, HUMAN)]).toBe(2);
    expect(engine.state.relations.some(relation => relation.kind === "war")).toBe(false);
    expect(engine.state.conflicts.find(entry => entry.id === conflict.id)?.status).toBe("canceled");
    engine.state.phase = "action";
    engine["reverseEventPlay"](NARN, engine.state.eventPlays.find(entry => entry.sourceInstanceId === event.id)!.id);
    expect(engine.state.tensions[directed(engine, NARN, HUMAN)]).toBe(3);
    expect(engine.state.relations.some(relation => relation.kind === "war" && relation.parties.includes(HUMAN))).toBe(true);
    expect(engine.state.conflicts.find(entry => entry.id === conflict.id)?.status).toBe("initiated");
  });

  it("rejects a homeworld and a faction below tension 3", () => {
    const engine = tensionTable();
    setDirected(engine, HUMAN, NARN, 4);
    for (const card of Object.values(engine.state.instances)) {
      if (engine["def"](card).primaryType === "location") card.zone = "discard";
    }
    placeLocation(engine, NARN, "Narn Homeworld");
    expect(() => declareTension(engine, "owner:107")).toThrow(/no legal location/i);
    setDirected(engine, HUMAN, NARN, 2);
    expect(() => declareTension(engine, "owner:1170")).toThrow(/no legal faction/i);
  });

  it("losses one influence only when a race was already at tension 5", () => {
    const capped = tensionTable();
    setDirected(capped, HUMAN, NARN, 5);
    const declared = declareTension(capped, "owner:260");
    choose(capped, `faction-target:${NARN}`);
    score(capped, declared, 6);
    expect(capped.state.tensions[directed(capped, HUMAN, NARN)]).toBe(5);
    expect(factionOf(capped, NARN).influenceRating).toBe(11);
    const rising = tensionTable();
    setDirected(rising, HUMAN, NARN, 4);
    const second = declareTension(rising, "owner:260");
    choose(rising, `faction-target:${NARN}`);
    score(rising, second, 6);
    expect(rising.state.tensions[directed(rising, HUMAN, NARN)]).toBe(5);
    expect(factionOf(rising, NARN).influenceRating).toBe(12);
  });

  it("damages fleets and locations once per Free Trade state and needs a margin of 5 to cost influence", () => {
    const engine = tensionTable();
    setDirected(engine, HUMAN, NARN, 3);
    const fleet = placeFleet(engine, NARN);
    const grounded = placeFleet(engine, NARN);
    grounded.neutralized = true;
    const location = placeLocation(engine, NARN, "Trade Port");
    engine.state.relations.push(
      { id: "trade-a", kind: "free-trade", parties: [HUMAN, NARN], duringCivilWar: false, civilWarRacesAtCreation: [], treaty: { id: "treaty-one", races: ["Human", "Narn"], partners: [HUMAN, NARN], sourceId: "trade" } },
      { id: "trade-b", kind: "free-trade", parties: [HUMAN, NARN], duringCivilWar: false, civilWarRacesAtCreation: [], treaty: { id: "treaty-one", races: ["Human", "Narn"], partners: [HUMAN, NARN], sourceId: "trade" } },
    );
    const declared = declareTension(engine, "owner:1170");
    choose(engine, `faction-target:${NARN}`);
    score(engine, declared, 4);
    expect(engine.state.instances[fleet.id]?.normalDamage).toBe(2);
    expect(engine.state.instances[location.id]?.normalDamage).toBe(2);
    expect(engine.state.instances[grounded.id]?.normalDamage).toBe(0);
    expect(factionOf(engine, NARN).influenceRating).toBe(12);
    const wide = tensionTable();
    setDirected(wide, HUMAN, NARN, 3);
    const secondFleet = placeFleet(wide, NARN);
    const second = declareTension(wide, "owner:1170");
    choose(wide, `faction-target:${NARN}`);
    score(wide, second, 6);
    expect(wide.state.instances[secondFleet.id]?.normalDamage).toBe(1);
    expect(factionOf(wide, NARN).influenceRating).toBe(11);
  });
});
