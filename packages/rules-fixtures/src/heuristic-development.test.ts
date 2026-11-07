import { describe, expect, it } from "vitest";
import type { AbilityName } from "@b5/rules-api";
import { HeuristicAgent, currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, startAction, cards, must } from "./helpers";
import { conflictFor, chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";

function setup(kind: "lead" | "boost", committed = false, sourceBehavior = "group.rotate-boost-dip-2") {
  const engine = startAction(), catalog = engine["deps"].catalog;
  for (const faction of engine.state.factions) { faction.influenceRating = 10; faction.appliedInfluence = 0; }
  const target = cards(engine.state, HUMAN, kind === "lead" ? "fixture.human.cruiser" : "fixture.human.ambassador")[0];
  target.zone = "support"; target.faceDown = false; target.rotated = committed; target.neutralized = false;
  const ability: AbilityName = kind === "lead" ? "military" : "diplomacy";
  const source = kind === "lead" ? cards(engine.state, HUMAN, "fixture.human.ambassador")[0]
    : injectCard(engine, HUMAN, [...catalog.values()].find(card => card.behaviorRefsByRuleset["published-original-v1"] === sourceBehavior)!, "support");
  source.rotated = false; source.neutralized = false;
  if (kind === "boost") {
    const alternative = injectCard(engine, HUMAN, catalog.get("fixture.human.diplomat")!, "support");
    alternative.printedDelta.diplomacy = -currentAbility(engine.state, alternative, catalog.get(alternative.definitionId)!, "diplomacy", catalog) + 1;
  }
  if (kind === "lead") source.printedDelta.leadership = 3;
  const enemy = cards(engine.state, NARN, kind === "lead" ? "fixture.narn.cruiser" : "fixture.narn.ambassador")[0];
  enemy.zone = "support"; enemy.faceDown = false; enemy.rotated = true;
  const strength = currentAbility(engine.state, target, catalog.get(target.definitionId)!, ability, catalog);
  const enemyBase = currentAbility(engine.state, enemy, catalog.get(enemy.definitionId)!, ability, catalog);
  enemy.printedDelta[ability] = (enemy.printedDelta[ability] ?? 0) + strength + 1 - enemyBase;
  const conflict = conflictFor(engine, enemy.id, ability);
  if (kind === "lead") conflict.behaviorId = "conflict.annex-neutral-world";
  if (committed) conflict.commitments.push({ instanceId: target.id, seatId: HUMAN, sideSeat: HUMAN, role: "support", sourceAbility: ability, asAbility: ability });
  const id = kind === "lead" ? `lead:${source.id}:${target.id}` : `activate:${source.id}`;
  const agent = new HeuristicAgent(catalog.values());
  const input = () => {
    const options = engine["actionOptions"](HUMAN).filter(option => option.id === id || option.id === "pass" || option.id === `support:${target.id}:${conflict.id}`);
    engine.state.pending = { decisionId: "development", chooserSeat: HUMAN, kind: "action", visibility: "public", prompt: "Action", publicPrompt: "Action", min: 1, max: 1, optional: false, options, resume: { flow: "action" } };
    const observation = engine.project(HUMAN);
    return { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 100, deadlineMs: 1000 } };
  };
  return { engine, catalog, target, source, enemy, conflict, id, agent, input, ability };
}

describe("computer leadership and activated development", () => {
  it.each(["lead", "boost"] as const)("chooses %s to reach a reward and executes through native commands", async kind => {
    const s = setup(kind), input = s.input();
    const preview = input.decision.options.find(o => o.id === s.id)?.development;
    expect(preview?.targets.some(t => t.targetRef === s.target.id && t.conflicts.length)).toBe(true);
    const command = await s.agent.decide(input);
    expect(command.command.args.optionIds).toEqual([s.id]);
    must(s.engine.apply(HUMAN, command.command));
    if (s.engine.state.pending?.resume.flow === "activate-target") {
      const observation = s.engine.project(HUMAN);
      const targetCommand = await s.agent.decide({ ...input, observation, decision: observation.pending!.decision! });
      expect(targetCommand.command.args.optionIds).toEqual([s.target.id]);
      must(s.engine.apply(HUMAN, targetCommand.command));
    }
    expect(s.source.rotated).toBe(true);
    must(chooseAction(s.engine, HUMAN, `support:${s.target.id}:${s.conflict.id}`));
    const strength = s.engine.project(HUMAN).conflicts.find(c => c.id === s.conflict.id)!.currentStrength!;
    expect(strength.support - strength.opposition).toBeGreaterThanOrEqual(strength.requiredMargin);
    expect(currentAbility(s.engine.state, s.target, s.catalog.get(s.target.definitionId)!, s.ability, s.catalog)).toBeGreaterThan(preview!.targets.find(t => t.targetRef === s.target.id)!.conflicts[0].currentAbility);
  });
  it("uses the sustained-boost descriptor on Mars Colony through the same target policy", async () => {
    const s = setup("boost", false, "location.mars-colony"), input = s.input();
    expect((await s.agent.decide(input)).command.args.optionIds).toEqual([s.id]);
    must(chooseAction(s.engine, HUMAN, s.id));
    const observation = s.engine.project(HUMAN);
    const selected = await s.agent.decide({ ...input, observation, decision: observation.pending!.decision! });
    expect(selected.command.args.optionIds).toEqual([s.target.id]);
    must(s.engine.apply(HUMAN, selected.command));
    must(chooseAction(s.engine, HUMAN, `support:${s.target.id}:${s.conflict.id}`));
    const strength = s.engine.project(HUMAN).conflicts[0].currentStrength!;
    expect(strength.support - strength.opposition).toBeGreaterThanOrEqual(strength.requiredMargin);
  });
  it("boosts an already committed participant", async () => {
    const s = setup("boost", true);
    expect((await s.agent.decide(s.input())).command.args.optionIds).toEqual([s.id]);
  });
  it.each(["lead", "boost"] as const)("preserves readiness when %s cannot close the deficit", async kind => {
    const s = setup(kind); s.enemy.printedDelta[s.ability] = 100;
    expect(s.agent.rank(s.input()).find(option => option.id === s.id)!.score).toBeLessThan(0);
  });
  it("does not spend an ability on an already secured reward", async () => {
    const s = setup("boost", true); s.enemy.printedDelta.diplomacy = -100;
    expect((await s.agent.decide(s.input())).command.args.optionIds).toEqual(["pass"]);
  });
  it("prices influence and preserves a source that can directly earn the same reward", () => {
    const s = setup("boost"), input = s.input(), option = input.decision.options.find(o => o.id === s.id)!;
    expect(s.agent.rank(input).find(o => o.id === s.id)!.score).toBeGreaterThan(0);
    option.development!.influenceCost = input.observation.factions.find(f => f.seatId === HUMAN)!.availableInfluence + 1;
    expect(s.agent.rank(input).find(o => o.id === s.id)!.score).toBeLessThan(0);
    option.development!.influenceCost = 0;
    for (const target of option.development!.targets) for (const conflict of target.conflicts) conflict.sourceContribution = 20;
    expect(s.agent.rank(input).find(o => o.id === s.id)!.score).toBeLessThan(0);
  });
  it("reserves opposition boosts for a visible rival victory threat", () => {
    const s = setup("boost"); s.conflict.initiatorSeat = NARN;
    s.conflict.commitments[0].role = "support";
    const input = s.input();
    const rival = input.observation.factions.find(f => f.seatId === NARN)!;
    rival.power = 19;
    expect(s.agent.rank(input).find(o => o.id === s.id)!.score).toBeGreaterThan(0);
    rival.power = 5;
    expect(s.agent.rank(input).find(o => o.id === s.id)!.score).toBeLessThan(0);
  });
  it("uses the least costly ranked alternative when an action is mandatory and every score is negative", async () => {
    const s = setup("boost"), input = s.input();
    input.observation.conflicts[0].currentStrength = { basis: "current-phase", support: 100, opposition: 0, requiredMargin: 1 };
    const activation = input.decision.options.find(o => o.id === s.id)!;
    const support = input.decision.options.find(o => o.id.startsWith("support:"))!;
    input.decision.options = [activation, support];
    const ranked = s.agent.rank(input);
    expect(ranked.every(o => o.score < 0)).toBe(true);
    expect(ranked[0].id).toBe(support.id);
    expect((await s.agent.decide(input)).command.args.optionIds).toEqual([support.id]);
  });
  it("does not expose private decisions to another seat and does not mutate state when previewing", () => {
    const s = setup("boost"), before = JSON.stringify(s.engine.snapshot());
    s.engine["actionOptions"](HUMAN);
    expect(JSON.stringify(s.engine.snapshot())).toBe(before);
    s.input(); expect(s.engine.project(NARN).pending?.decision?.options ?? []).toEqual([]);
    const original = s.agent.rank(s.input());
    for (const card of Object.values(s.engine.state.instances)) if (card.ownerSeat === NARN && ["hand", "deck"].includes(card.zone)) card.definitionId = "owner:745";
    expect(s.agent.rank(s.input())).toEqual(original);
  });
  it("does not preview hidden conflicts or blanked boost text", () => {
    const s = setup("boost"); s.conflict.faceDown = true;
    expect(s.input().decision.options.find(o => o.id === s.id)?.development?.targets.every(t => !t.conflicts.length)).toBe(true);
    s.source.suppressed = true;
    expect(s.input().decision.options.find(o => o.id === s.id)?.development).toBeUndefined();
  });
});
