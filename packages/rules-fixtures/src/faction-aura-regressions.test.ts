import { describe, expect, it } from "vitest";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { auraTable, declareAura, enableFactionAuras, findAuraConflict, grantVorlonMarks, military, placeFleet, placeLocation, scoreAura, fleetStrike } from "./faction-aura-fixtures";
import { beginCoordinated, coordinatedSetup } from "./coordinated-fire-fixtures";

describe("faction aura ownership and damage regressions", () => {
  for (const id of ["owner:460", "owner:1455", "owner:1637"]) it(`${id} converts after native declaration, participation and resolution`, () => {
    const engine = auraTable();
    grantVorlonMarks(engine, 5);
    const participant = id === "owner:460" ? placeFleet(engine, HUMAN) : engine.state.instances[factionOf(engine, HUMAN).ambassadorInstanceId!];
    participant.printedDelta = { ...participant.printedDelta, military: 20, intrigue: 20, diplomacy: 20 };
    participant.rotated = false;
    const card = declareAura(engine, id);
    if (id === "owner:1455") {
      const views = [engine.project(HUMAN), engine.project(NARN)];
      engine.restore(engine.snapshot());
      expect([engine.project(HUMAN), engine.project(NARN)]).toEqual(views);
      must(play(engine, HUMAN, "Narn"));
    }
    const conflict = findAuraConflict(engine, card);
    engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
    engine["promptAction"](false);
    const support = `support:${participant.id}:${conflict.id}`;
    expect(engine.state.pending?.options.some(option => option.id === support)).toBe(true);
    must(play(engine, HUMAN, support));
    expect(engine.state.instances[participant.id].rotated).toBe(true);
    for (let n = 0; n < 100 && conflict.status !== "resolved"; n++) {
      const pending = engine.state.pending;
      if (!pending) throw new Error("Missing resolution continuation");
      const choice = pending.options.find(option => ["pass", "decline", "none"].includes(option.id));
      if (!choice) throw new Error(`Unexpected continuation ${pending.resume.flow}`);
      must(play(engine, pending.chooserSeat, choice.id));
    }
    expect(conflict.status).toBe("resolved");
    expect(conflict.won).toBe(true);
    expect(engine.state.instances[card.id].convertedCardType).toBe("enhancement");
  });

  it("limits Technological Espionage copies per faction and race", () => {
    const engine = auraTable();
    const first = declareAura(engine, "owner:1455");
    must(play(engine, HUMAN, "Narn"));
    scoreAura(engine, first, 6);
    const second = injectCard(engine, NARN, engine["deps"].catalog.get("owner:1455")!, "hand");
    engine.state.phase = "action";
    engine.state.pending = null;
    factionOf(engine, NARN).conflictDeclared = false;
    engine["resolveDeclare"](NARN, `declare:${second.id}`);
    must(play(engine, NARN, "Narn"));
    scoreAura(engine, second, 6);
    expect(second.convertedCardType).toBe("enhancement");
    expect(second.enhancedFactionSeat).toBe(NARN);
    const duplicate = declareAura(engine, "owner:1455");
    must(play(engine, HUMAN, "Narn"));
    scoreAura(engine, duplicate, 6);
    expect(duplicate.convertedCardType).toBeUndefined();
  });

  it("does not grant Vorlon Protection to an uncontrolled location", () => {
    const engine = auraTable();
    const owned = placeLocation(engine, HUMAN), neutral = placeLocation(engine, HUMAN);
    neutral.uncontrolledGlobal = true;
    const bareOwned = military(engine, owned), bareNeutral = military(engine, neutral);
    grantVorlonMarks(engine, 5);
    engine.state.vorlonInfluence = 5;
    scoreAura(engine, declareAura(engine, "owner:1637"), 6);
    expect(military(engine, owned)).toBe(bareOwned + 3);
    expect(military(engine, neutral)).toBe(bareNeutral);
  });

  it("does not treat an uncontrolled Military target as its bookkeeping faction", () => {
    const engine = auraTable(), fleet = placeFleet(engine, HUMAN);
    scoreAura(engine, declareAura(engine, "owner:460"), 6);
    const base = military(engine, fleet);
    const target = placeLocation(engine, HUMAN);
    target.uncontrolledGlobal = true;
    const conflict = findAuraConflict(engine, declareAura(engine, "owner:460"));
    conflict.status = "initiated";
    conflict.targetLocationId = target.id;
    expect(military(engine, fleet)).toBe(base);
    target.uncontrolledGlobal = false;
    expect(military(engine, fleet)).toBe(base + 1);
  });

  it("includes race targets in Establish Base's 'targeting you' condition (R1 You or Your)", () => {
    const engine = auraTable(), fleet = placeFleet(engine, HUMAN);
    const source = declareAura(engine, "owner:460");
    scoreAura(engine, source, 6);
    const base = military(engine, fleet);
    const conflict = findAuraConflict(engine, declareAura(engine, "owner:460"));
    conflict.status = "initiated";
    conflict.targetRace = "Human";
    expect(military(engine, fleet)).toBe(base + 1);
    conflict.targetRace = "Narn";
    expect(military(engine, fleet)).toBe(base);
    conflict.targetRace = "Human";
    conflict.status = "resolved";
    expect(military(engine, fleet)).toBe(base);
    engine["moveZone"](engine.state.instances[source.id], "discard");
    expect(military(engine, fleet)).toBe(base - 1);
  });

  it("does not grant faction damage to an uncontrolled defender", () => {
    const engine = auraTable();
    const source = declareAura(engine, "owner:1455");
    must(play(engine, HUMAN, "Narn"));
    scoreAura(engine, source, 6);
    const attacker = placeFleet(engine, NARN), defender = placeLocation(engine, HUMAN);
    defender.uncontrolledGlobal = true;
    const bare = military(engine, defender);
    fleetStrike(engine, attacker, defender);
    expect(attacker.normalDamage + attacker.severeDamage).toBe(bare);
  });

  it("adds both factions' race damage during native Coordinated Fire", () => {
    const s = coordinatedSetup();
    enableFactionAuras(s.engine);
    for (const [seat, race] of [[HUMAN, "Narn"], [NARN, "Human"]]) {
      const source = injectCard(s.engine, seat, s.catalog.get("owner:1455")!, "support");
      source.convertedCardType = "enhancement";
      source.enhancedFactionSeat = seat;
      source.designatedRace = race;
    }
    for (const card of [s.a, s.b, s.target]) card.printedDelta.leadership = 100;
    beginCoordinated(s);
    s.engine.restore(s.engine.snapshot());
    must(play(s.engine, NARN, s.a.id));
    expect(s.engine.state.instances[s.target.id].normalDamage).toBe(9);
    expect(s.engine.state.instances[s.a.id].normalDamage).toBe(7);
    expect(s.engine.state.instances[s.b.id].normalDamage).toBe(0);
  });
});
