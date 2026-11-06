import { describe, expect, it } from "vitest";
import { cards, HUMAN, NARN, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";

describe("public damage readout", () => {
  it("shows each ability lowered by normal damage, and the same lesson to the opponent", () => {
    const engine = startAction();
    const card = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]!;
    card.normalDamage = 2;
    const own = engine.project(HUMAN).cards.find((entry) => entry.viewRef === card.id)!;
    const theirs = engine.project(NARN).cards.find((entry) => entry.viewRef === card.id)!;
    expect(own.damageReadout?.kind).toBe("ordinary");
    expect(own.damageReadout?.normalDamage).toBe(2);
    expect(own.damageReadout?.abilities.length).toBeGreaterThan(0);
    for (const line of own.damageReadout!.abilities) {
      expect(own.abilities?.[line.ability]).toBe(line.current);
      expect(line.current).toBe(Math.max(0, line.beforeDamage - 2));
      expect(line.beforeDamage).toBeGreaterThan(line.current);
    }
    expect(theirs.damageReadout).toEqual(own.damageReadout);
  });

  it("omits the lesson from an undamaged character", () => {
    const engine = startAction();
    const card = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]!;
    expect(engine.project(HUMAN).cards.find((entry) => entry.viewRef === card.id)?.damageReadout).toBeUndefined();
  });

  it("lowers a fleet's military the same way", () => {
    const engine = startAction();
    const fleet = cards(engine.state, HUMAN, "fixture.human.cruiser")[0]!;
    fleet.zone = "support";
    fleet.faceDown = false;
    fleet.normalDamage = 3;
    const view = engine.project(HUMAN).cards.find((entry) => entry.viewRef === fleet.id)!;
    const military = view.damageReadout?.abilities.find((line) => line.ability === "military");
    expect(view.damageReadout?.kind).toBe("ordinary");
    expect(military?.current).toBe(Math.max(0, (military?.beforeDamage ?? 0) - 3));
    expect(view.abilities?.military).toBe(military?.current);
  });

  it("keeps neutralization and severe damage distinct from ability loss", () => {
    const engine = startAction();
    const card = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]!;
    card.neutralized = true;
    card.normalDamage = 0;
    card.severeDamage = 2;
    const readout = engine.project(HUMAN).cards.find((entry) => entry.viewRef === card.id)?.damageReadout;
    expect(readout?.kind).toBe("neutralized");
    expect(readout?.severeDamage).toBe(2);
    expect(readout?.abilities.every((line) => line.current === 0)).toBe(true);
    expect(readout?.abilities.some((line) => line.beforeDamage > 0)).toBe(true);
  });

  it("reports damage that does not reduce abilities", () => {
    const engine = startAction();
    const card = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]!;
    card.normalDamage = 2;
    card.ignoreNormalDamageUntilEot = true;
    const readout = engine.project(HUMAN).cards.find((entry) => entry.viewRef === card.id)?.damageReadout;
    expect(readout?.kind).toBe("ignored");
    expect(readout?.abilities.every((line) => line.current === line.beforeDamage)).toBe(true);
  });

  it("does not claim a simple loss when an attack effect also changes the ability", () => {
    const engine = startAction();
    const ruleset = engine.state.manifest.rulesetId;
    const garibaldi = [...engine["deps"].catalog.values()].find((definition) => definition.behaviorRefsByRuleset[ruleset] === "character.michael-garibaldi");
    expect(garibaldi).toBeDefined();
    const card = injectCard(engine, HUMAN, garibaldi!, "support");
    card.faceDown = false;
    card.normalDamage = 1;
    engine.state.attackContext = { attackerId: cards(engine.state, HUMAN, "fixture.human.ambassador")[0]!.id, targetId: card.id, conflictId: "damage-readout" };
    const view = engine.project(HUMAN).cards.find((entry) => entry.viewRef === card.id);
    const intrigue = view?.damageReadout?.abilities.find((line) => line.ability === "intrigue");
    const reduced = Math.max(0, (intrigue?.beforeDamage ?? 0) - 1);
    expect(intrigue?.beforeDamage).toBeGreaterThan(1);
    expect(intrigue?.current).toBe(reduced * 2);
    expect(view?.damageReadout?.kind).toBe("altered");
  });

  it("hides the lesson on a concealed card and still shows it to the controller", () => {
    const engine = startAction();
    const card = cards(engine.state, HUMAN, "fixture.human.ambassador")[0]!;
    card.faceDown = true;
    card.normalDamage = 2;
    const hidden = engine.project(NARN).cards.find((entry) => entry.viewRef === card.secretKey);
    expect(hidden?.hidden).toBe(true);
    expect(hidden?.damageReadout).toBeUndefined();
    expect(hidden?.normalDamage).toBe(0);
    expect(engine.project(HUMAN).cards.find((entry) => entry.viewRef === card.id)?.damageReadout?.kind).toBe("ordinary");
  });
});
