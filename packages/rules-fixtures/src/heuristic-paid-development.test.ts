import { describe, expect, it } from "vitest";
import { Engine, HeuristicAgent, currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, startAction, cards, must } from "./helpers";
import { conflictFor, chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";

function setup(committed = true) {
  const engine = startAction(), catalog = engine["deps"].catalog;
  const seat = engine.state.factions.find(f => f.seatId === HUMAN)!;
  seat.influenceRating = 10; seat.appliedInfluence = 0;
  const source = injectCard(engine, HUMAN, catalog.get("owner:899")!, "support");
  source.rotated = committed;
  const enemy = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
  enemy.rotated = true;
  const ability = () => currentAbility(engine.state, source, catalog.get(source.definitionId)!, "diplomacy", catalog);
  const enemyAbility = currentAbility(engine.state, enemy, catalog.get(enemy.definitionId)!, "diplomacy", catalog);
  enemy.printedDelta.diplomacy = (enemy.printedDelta.diplomacy ?? 0) + ability() + 1 - enemyAbility;
  const conflict = conflictFor(engine, enemy.id);
  if (committed) conflict.commitments.push({ instanceId: source.id, seatId: HUMAN, sideSeat: HUMAN, role: "support", sourceAbility: "diplomacy", asAbility: "diplomacy" });
  const agent = new HeuristicAgent(catalog.values());
  const request = (e = engine) => { const observation = e.project(HUMAN); return { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 100, deadlineMs: 1000 } }; };
  const input = (ids = [`activate:${source.id}`, "pass"]) => {
    engine.state.pending = { decisionId: `paid-${engine.state.nextSerial++}`, chooserSeat: HUMAN, kind: "action", optional: false, visibility: "public", prompt: "Action", publicPrompt: "Action", min: 1, max: 1, resume: { flow: "action" }, options: engine["actionOptions"](HUMAN).filter(o => ids.includes(o.id)) };
    return request();
  };
  return { engine, catalog, seat, source, enemy, conflict, agent, ability, input, request };
}

describe("paid Diplomacy and committed event boosts", () => {
  it.each([false, true])("pays only the amount needed for Miagi, already participating=%s", async committed => {
    const s = setup(committed), before = s.ability();
    const action = await s.agent.decide(s.input());
    expect(action.command.args.optionIds).toEqual([`activate:${s.source.id}`]);
    must(s.engine.apply(HUMAN, action.command));
    expect(s.engine.state.pending!.resume.flow).toBe("variable-influence");
    const payment = await s.agent.decide(s.request());
    expect(payment.command.args.optionIds).toEqual(["4"]);
    must(s.engine.apply(HUMAN, payment.command));
    expect(s.seat.appliedInfluence).toBe(4);
    expect(s.ability()).toBe(before + 2);
    expect(s.source.rotated).toBe(committed);
    if (!committed) must(chooseAction(s.engine, HUMAN, `support:${s.source.id}:${s.conflict.id}`));
    const strength = s.engine.project(HUMAN).conflicts[0].currentStrength!;
    expect(strength.support - strength.opposition).toBeGreaterThanOrEqual(strength.requiredMargin);
    expect((await s.agent.decide(s.input())).command.args.optionIds).toEqual(["pass"]);
  });
  it("uses native payment caps and does not begin an unreachable boost", async () => {
    const s = setup(); s.source.printedDelta.diplomacy = (s.source.printedDelta.diplomacy ?? 0) + 9 - s.ability();
    s.enemy.printedDelta.diplomacy = 100;
    const input = s.input(), quotes = input.decision.options.find(o => o.id.startsWith("activate:"))!.developmentChoices!;
    expect(quotes.map(p => p.paymentAmount)).toEqual([0, 2]);
    expect(quotes.at(-1)!.targets[0].amount).toBe(1);
    expect((await s.agent.decide(input)).command.args.optionIds).toEqual(["pass"]);
  });
  it("preserves influence when the payment is unaffordable", async () => {
    const s = setup(); s.seat.influenceRating = 3;
    expect(s.input().decision.options.find(o => o.id.startsWith("activate:"))!.developmentChoices!.map(p => p.paymentAmount)).toEqual([0, 2]);
    expect((await s.agent.decide(s.input())).command.args.optionIds).toEqual(["pass"]);
  });
  it("can choose zero after the public position changes during a payment prompt", async () => {
    const s = setup(); must(chooseAction(s.engine, HUMAN, `activate:${s.source.id}`));
    s.enemy.printedDelta.diplomacy = 100;
    const payment = await s.agent.decide(s.request());
    expect(payment.command.args.optionIds).toEqual(["0"]);
    must(s.engine.apply(HUMAN, payment.command)); expect(s.seat.appliedInfluence).toBe(0);
  });
  it("replays the paid choice from a snapshot and hides it from another seat", async () => {
    const s = setup(); must(chooseAction(s.engine, HUMAN, `activate:${s.source.id}`));
    const restored = new Engine(s.engine.state.matchId, s.engine.state.manifest, [], 1, { catalog: s.catalog }, JSON.parse(JSON.stringify(s.engine.snapshot())));
    expect(restored.project(NARN).pending?.decision?.options ?? []).toEqual([]);
    for (const engine of [s.engine, restored]) must(engine.apply(HUMAN, (await s.agent.decide(s.request(engine))).command));
    expect(restored.project(HUMAN)).toEqual(s.engine.project(HUMAN));
  });
  it("pays one point of extra opposition to deny a rival near victory", async () => {
    const s = setup(); s.conflict.initiatorSeat = NARN; s.conflict.commitments[0].role = "support"; s.conflict.commitments[1].role = "oppose";
    s.engine.state.factions.find(f => f.seatId === NARN)!.influenceRating = 19;
    expect((await s.agent.decide(s.input())).command.args.optionIds).toEqual([`activate:${s.source.id}`]);
    must(chooseAction(s.engine, HUMAN, `activate:${s.source.id}`));
    const payment = await s.agent.decide(s.request()); expect(payment.command.args.optionIds).toEqual(["2"]);
    must(s.engine.apply(HUMAN, payment.command));
    const strength = s.engine.project(HUMAN).conflicts[0].currentStrength!;
    expect(strength.support - strength.opposition).toBeLessThan(strength.requiredMargin);
  });
  it("uses Popular Support on a rotated participant and counts Destiny marks", async () => {
    const s = setup(), event = injectCard(s.engine, HUMAN, s.catalog.get("owner:1111")!, "hand");
    s.source.marks.destiny = 1;
    const before = s.ability(), input = s.input([`play:${event.id}`, "pass"]);
    const preview = input.decision.options.find(o => o.id.startsWith("play:"))!.developmentChoices!.find(p => p.targets.some(t => t.targetRef === s.source.id))!;
    expect(preview.targets[0].amount).toBe(3); expect(preview.consumesSource).toBe(true);
    const action = await s.agent.decide(input); expect(action.command.args.optionIds).toEqual([`play:${event.id}`]); must(s.engine.apply(HUMAN, action.command));
    if (s.engine.state.pending?.resume.flow === "target") {
      const selected = await s.agent.decide(s.request()); expect(selected.command.args.optionIds).toEqual([s.source.id]); must(s.engine.apply(HUMAN, selected.command));
    }
    expect(s.ability()).toBe(before + 3); expect(event.zone).toBe("discard"); expect(s.source.rotated).toBe(true);
  });
  it("does not loop on zero payments when passing is forbidden", async () => {
    const s = setup(false); s.conflict.initiatorSeat = NARN; s.conflict.commitments[0].role = "support";
    s.source.printedDelta.diplomacy = (s.source.printedDelta.diplomacy ?? 0) + 10 - s.ability();
    const oppose = `oppose:${s.source.id}:${s.conflict.id}`;
    const input = s.input([`activate:${s.source.id}`, oppose]);
    expect(input.decision.options.find(o => o.id.startsWith("activate:"))!.developmentChoices!.map(p => p.paymentAmount)).toEqual([0]);
    const action = await s.agent.decide(input); expect(action.command.args.optionIds).toEqual([oppose]);
    must(s.engine.apply(HUMAN, action.command)); expect(s.source.rotated).toBe(true);
  });
  it("does not value payments without a visible live conflict or through blanked text", async () => {
    const s = setup(); s.conflict.faceDown = true;
    expect((await s.agent.decide(s.input())).command.args.optionIds).toEqual(["pass"]);
    s.conflict.faceDown = false; s.source.suppressed = true;
    expect(s.input().decision.options.find(o => o.id.startsWith("activate:"))?.developmentChoices).toBeUndefined();
  });
});
