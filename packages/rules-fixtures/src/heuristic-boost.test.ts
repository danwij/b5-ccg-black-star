import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HeuristicAgent, LegalPassAgent } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, command, must, startAction } from "./helpers";

function setup() {
  const engine = startAction({ humanThird: "fixture.conflict.diplomacy", declareHuman: true });
  const event = Object.values(engine.state.instances).find(card => card.ownerSeat === HUMAN && card.zone === "deck")!;
  event.definitionId = "owner:1111"; event.zone = "hand";
  const target = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
  target.marks.destiny = 2;
  const conflict = engine.state.conflicts[0];
  const base = engine.project(HUMAN).cards.find(card => card.viewRef === target.id)!.abilities!.diplomacy!;
  conflict.rewardMargin = base + 3;
  engine["promptAction"](false);
  return { engine, event, target, conflict };
}
function input(engine: ReturnType<typeof setup>["engine"], seat = HUMAN) {
  const observation = engine.project(seat);
  return { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
}
const agent = () => new HeuristicAgent(catalogMap().values());

describe("temporary boost tactics", () => {
  it("plays and legally targets Popular Support to close a visible deficit", async () => {
    const { engine, event, target, conflict } = setup();
    const policy = agent();
    const before = engine.snapshot();
    const first = await policy.decide(input(engine));
    expect(engine.snapshot()).toEqual(before);
    expect(first.command.args.optionIds).toEqual([`play:${event.id}`]);
    must(command(engine, HUMAN, "submitChoice", first.command.args));
    const next = input(engine);
    expect(next.decision.sourceRef).toBe(event.id);
    expect(engine.project(NARN).pending?.decision?.sourceRef).toBeUndefined();
    expect(engine.project("spectator").pending?.decision?.sourceRef).toBeUndefined();
    const saved = engine.snapshot();
    engine.restore(saved);
    expect(input(engine).decision).toEqual(next.decision);
    const selected = await policy.decide(input(engine));
    expect(selected.command.args.optionIds).toEqual([target.id]);
    must(command(engine, HUMAN, "submitChoice", selected.command.args));
    for (let i = 0; i < 8; i++) {
      const seat = engine.state.pending!.chooserSeat;
      const current = input(engine, seat);
      const result = await (seat === HUMAN ? policy : new LegalPassAgent()).decide(current);
      must(command(engine, seat, "submitChoice", result.command.args));
      if ((result.command.args.optionIds as string[]).includes(`support:${target.id}:${conflict.id}`)) break;
    }
    expect(engine.project(HUMAN).conflicts[0].currentStrength!.support).toBeGreaterThanOrEqual(conflict.rewardMargin!);
  });

  it("uses a boost to reach an achievable bonus reward margin", async () => {
    const { engine, event } = setup();
    const request = input(engine), current = request.observation.conflicts[0].currentStrength!;
    current.bonusMargin = current.requiredMargin;
    current.requiredMargin = 1;
    expect((await agent().decide(request)).command.args.optionIds).toEqual([`play:${event.id}`]);
    current.bonusMargin = 100;
    expect(agent().rank(request).find(option => option.id === `play:${event.id}`)!.score).toBeLessThan(0);
  });

  it("withholds play when no legal ready target can close the gap", () => {
    const { engine, event, target } = setup();
    const request = input(engine);
    const option = request.decision.options.find(option => option.id === `play:${event.id}`)!;
    expect(option.targetRefs).toContain(target.id);
    option.targetRefs = [];
    expect(agent().rank(request).find(option => option.id === `play:${event.id}`)!.score).toBeLessThan(0);
  });

  it.each(["ahead", "unknown", "no-marks", "enemy", "rotated"])("does not spend the boost with %s targets or strength", (condition) => {
    const { engine, event, target } = setup();
    const request = input(engine), view = request.observation;
    const character = view.cards.find(card => card.viewRef === target.id)!;
    request.decision.options.find(option => option.id === `play:${event.id}`)!.targetRefs = [target.id];
    if (condition === "ahead") view.conflicts[0].currentStrength!.support = 100;
    if (condition === "unknown") view.conflicts[0].currentStrength = undefined;
    if (condition === "no-marks") character.marks.destiny = 0;
    if (condition === "enemy") character.controllerSeat = NARN;
    if (condition === "rotated") character.rotated = true;
    expect(agent().rank(request).find(option => option.id === `play:${event.id}`)!.score).toBeLessThan(0);
  });

  it("keeps previews invariant under hidden opponent hand and deck changes", () => {
    const { engine, event } = setup();
    const before = input(engine);
    const hidden = Object.values(engine.state.instances).find(card => card.ownerSeat === NARN && card.zone === "hand")!;
    hidden.definitionId = "fixture.event.power";
    engine.state.deckOrder[NARN].reverse();
    const after = input(engine);
    expect(after.decision.options.find(option => option.id === `play:${event.id}`)).toEqual(before.decision.options.find(option => option.id === `play:${event.id}`));
    expect(agent().rank(after)).toEqual(agent().rank(before));
  });
});
