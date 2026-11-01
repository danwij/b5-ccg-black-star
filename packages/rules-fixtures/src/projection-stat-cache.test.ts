import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import type { CardInstance } from "@b5/engine-kernel";
import { cardTextBlanked, withProjectionStatCache, conditionalAttachedMarkTotal, currentAbility } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, startAction } from "./helpers";

describe("projection-scoped derived values", () => {
  it("matches uncached recipient views after suppression, control, removal and restore", () => {
    const engine = startAction();
    const original = engine.snapshot();
    const host = Object.values(engine.state.instances).find(card => card.zone === "innerCircle")!;
    const check = () => {
      const before = engine.snapshot();
      for (const seat of [HUMAN, NARN, "spectator"]) {
        expect(engine.project(seat)).toEqual(engine["projectView"](seat));
      }
      expect(engine.snapshot()).toEqual(before);
    };
    check();
    host.suppressed = true;
    check();
    host.suppressed = false;
    host.controllerSeat = NARN;
    host.entryGeneration += 1;
    check();
    host.zone = "discard";
    check();
    engine.restore(original);
    check();
  });

  it("drops completed values between reads, including exceptional and nested scopes", () => {
    const engine = startAction(), catalog = catalogMap();
    const card = Object.values(engine.state.instances).find(card => card.zone === "innerCircle")!;
    const read = () => cardTextBlanked(engine.state, card, catalog);
    expect(withProjectionStatCache(engine.state, catalog, () => {
      expect(read()).toBe(false);
      return withProjectionStatCache(engine.state, catalog, read);
    })).toBe(false);
    card.suppressed = true;
    expect(withProjectionStatCache(engine.state, catalog, read)).toBe(true);
    expect(() => withProjectionStatCache(engine.state, catalog, () => {
      expect(read()).toBe(true);
      throw new Error("projection failed");
    })).toThrow("projection failed");
    card.suppressed = false;
    expect(read()).toBe(false);
    expect(withProjectionStatCache(engine.state, catalog, read)).toBe(false);
  });

  it("recomputes attached blanking when a source is neutralized or leaves play", () => {
    const engine = startAction(), catalog = catalogMap();
    const host = Object.values(engine.state.instances).find(card => card.zone === "innerCircle")!;
    const definition = [...catalog.values()].find(card => card.behaviorRefsByRuleset[engine.state.manifest.rulesetId] === "conflict.forced-impairment")!;
    expect(definition).toBeDefined();
    const source: CardInstance = { ...structuredClone(host), id: "blanking-source", definitionId: definition.id, attachedTo: host.id, zone: "support" };
    engine.state.instances[source.id] = source;
    const check = (expected: boolean) => {
      // Live engine checks use the uncached attachment lookup as well as projection scopes.
      expect(cardTextBlanked(engine.state, host, catalog)).toBe(expected);
      expect(withProjectionStatCache(engine.state, catalog, () => cardTextBlanked(engine.state, host, catalog))).toBe(expected);
      expect(engine.project(HUMAN)).toEqual(engine["projectView"](HUMAN));
    };
    check(true);
    source.neutralized = true;
    check(false);
    source.neutralized = false;
    check(true);
    source.zone = "discard";
    check(false);
    source.zone = "support";
    source.attachedTo = "another-host";
    check(false);
    source.attachedTo = host.id;
    check(true);
    source.suppressed = true;
    check(false);
    source.suppressed = false;
    check(true);
    delete engine.state.instances[source.id];
    check(false);
  });

  it("ends derived-stat scopes before leader suppression, damage, attachment and zone changes", () => {
    const engine=startAction(),catalog=catalogMap(),state=engine.state;
    const host=Object.values(state.instances).find(card=>card.zone==="innerCircle")!;
    const leaderDefinition=[...catalog.values()].find(card=>card.behaviorRefsByRuleset[state.manifest.rulesetId]==="character.natoth-strife")!;
    expect(leaderDefinition).toBeDefined();
    const leader:CardInstance={...structuredClone(host),id:"mark-leader",definitionId:leaderDefinition.id,leaderOf:host.id,zone:"support" as const};
    state.instances[leader.id]=leader;
    const marks=()=>conditionalAttachedMarkTotal(state,host,"strife",catalog);
    expect(marks()).toBe(1);
    leader.suppressed=true;expect(marks()).toBe(0);
    leader.suppressed=false;expect(marks()).toBe(1);
    leader.neutralized=true;expect(marks()).toBe(0);
    leader.neutralized=false;leader.leaderOf=null;expect(marks()).toBe(0);
    leader.leaderOf=host.id;expect(marks()).toBe(1);
    const definition=catalog.get(host.definitionId)!;
    const ability=()=>currentAbility(state,host,definition,"diplomacy",catalog);
    const before=ability();host.normalDamage=1;expect(ability()).toBe(Math.max(0,before-1));
    host.normalDamage=0;expect(ability()).toBe(before);
    host.zone="discard";expect(marks()).toBe(0);
  });
});
