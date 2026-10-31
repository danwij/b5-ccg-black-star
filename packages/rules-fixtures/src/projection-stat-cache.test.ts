import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import type { CardInstance } from "@b5/engine-kernel";
import { cardTextBlanked, withProjectionStatCache } from "../../engine-kernel/src/stats";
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
  });
});
