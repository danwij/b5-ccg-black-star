import { describe, expect, it } from "vitest";
import { HUMAN, NARN, must, play } from "./helpers";
import { serviceSetup, sponsorService } from "./fleet-service-fixtures";
import { statPeer } from "./faction-stat-fixtures";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";

function setup() {
  const s = serviceSetup("owner:408");
  sponsorService(s);
  s.engine.state.cursor = s.engine["turnOrder"]().indexOf(HUMAN);
  s.engine["promptAction"](false);
  return { ...s, action: `activate:${s.subject.id}` };
}

// owner:408 printed text: target another player's ready fleet with lower current Military.
describe("Drakh Raiders explicit targeting", () => {
  it("rejects the only lower-Military fleet after that fleet attacked and exhausted itself", () => {
    const s = setup(), { engine, subject, target, action } = s;
    const victim = statPeer(s, "Human", "fleet", 1, HUMAN);
    const conflict = conflictFor(engine, victim.id, "military");
    must(chooseAction(engine, NARN, `attack:${target.id}:${victim.id}:${conflict.id}`));
    expect(target.rotated).toBe(true);
    expect(target.neutralized).toBe(false);
    expect(target.normalDamage).toBe(1);
    expect(engine.project(HUMAN).legalActions.some(option => option.id === action)).toBe(false);
    const result = chooseAction(engine, HUMAN, action);
    expect(result.ok).toBe(false);
    expect(result.error?.message).toMatch(/no legal target/i);
    expect(engine.state.instances[subject.id].rotated).toBe(false);
    expect(engine.state.instances[target.id].normalDamage).toBe(1);
  });
  it("does not offer the ability with no eligible fleet", () => {
    const { engine, subject, target, action } = setup();
    target.zone = "discard";
    engine["promptAction"](false);
    expect(engine.project(HUMAN).legalActions.some(option => option.id === action)).toBe(false);
    expect(subject.rotated).toBe(false);
  });

  it("rejects a stale activation after its last target disappears without paying rotation", () => {
    const { engine, subject, target, action } = setup();
    target.zone = "discard";
    const { receipts: ignored, ...before } = engine.snapshot();
    const result = play(engine, HUMAN, action);
    expect(result.ok).toBe(false);
    expect(result.error?.message).toMatch(/no legal target/i);
    const { receipts: afterReceipts, ...after } = engine.snapshot();
    expect(after).toEqual(before);
    expect(subject.rotated).toBe(false);
  });

  it("shows even a sole eligible fleet before rotating or dealing damage, and replays the choice", () => {
    const { engine, subject, target, action } = setup();
    must(play(engine, HUMAN, action));
    expect(engine.state.pending?.resume.flow).toBe("activate-target");
    expect(engine.state.pending!.options).toHaveLength(1);
    expect(engine.state.pending!.options[0]).toMatchObject({ id: target.id });
    expect(engine.state.pending!.options[0].label).toContain("Military 4");
    expect(subject.rotated).toBe(false);
    expect(target.rotated).toBe(false);
    expect(target.normalDamage).toBe(0);
    const pending = JSON.parse(JSON.stringify(engine.snapshot()));
    must(play(engine, HUMAN, target.id));
    expect(subject.rotated).toBe(true);
    expect(target.rotated).toBe(true);
    expect(target.normalDamage).toBe(1);
    expect(engine.state.events.some(event => event.summary.includes("uses Drakh Raiders's ability on") && event.summary.includes(engine["deps"].catalog.get(target.definitionId)!.name))).toBe(true);
    const result = engine.project(HUMAN);
    engine.restore(pending);
    must(play(engine, HUMAN, target.id));
    expect(engine.project(HUMAN)).toEqual(result);
  });

  it("keeps Raiders ready if its sole selected target exhausts before confirmation", () => {
    const { engine, subject, target, action } = setup();
    must(play(engine, HUMAN, action));
    target.rotated = true;
    const { receipts: ignored, ...before } = engine.snapshot();
    expect(play(engine, HUMAN, target.id).ok).toBe(false);
    const { receipts: afterReceipts, ...after } = engine.snapshot();
    expect(after).toEqual(before);
    expect(engine.state.instances[subject.id].rotated).toBe(false);
    expect(engine.state.instances[target.id].normalDamage).toBe(0);
  });
});
