import { describe, expect, it } from "vitest";
import { HeuristicAgent } from "@b5/engine-kernel";
import type { AbilityPaymentPreview, SeatObservation } from "@b5/rules-api";
import { planAbilityPayment } from "../../engine-kernel/src/ability-payment-plan";
import { setup, payer, HUMAN, NARN, must, chooseAction, play, injectCard, snapshot } from "./rise-republic-fixtures";

function input(view: SeatObservation) {
  return { observation: view, decision: view.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
}
function fixture() {
  const s = setup();
  s.seat.influenceRating = 10;
  s.engine.state.tensions["Centauri->Narn"] = 3;
  payer(s, 8); payer(s, 7); payer(s, 7);
  // Refresh the normal action decision after preparing the scenario.
  s.engine["promptAction"](false);
  return { ...s, agent: new HeuristicAgent(s.catalog.values()) };
}
function rank(s: ReturnType<typeof fixture>) {
  return s.agent.rank(input(s.engine.project(HUMAN))).find(option => option.id === `activate:${s.subject.id}`)!;
}

describe("Shared ability-payment planning and Rise strategy", () => {
  it("optimizes a complete group rather than greedily selecting the cheapest individual", () => {
    const preview: AbilityPaymentPreview = { sourceRef: "agenda", ability: "diplomacy", required: 15, selectedRefs: [], selectedAbility: 0, selectedInfluenceCost: 0, availableInfluence: 2,
      candidates: [{cardRef:"tiny",ability:1,influenceCost:0},{cardRef:"eight",ability:8,influenceCost:1},{cardRef:"seven",ability:7,influenceCost:1},{cardRef:"large",ability:15,influenceCost:3}] };
    const costs: Record<string,number> = {tiny:1,eight:3,seven:3,large:1};
    expect(planAbilityPayment(preview, ref => costs[ref], price => price * 4)?.refs).toEqual(["eight","seven"]);
    preview.selectedRefs = ["eight"]; preview.selectedAbility = 8; preview.selectedInfluenceCost = 1;
    preview.candidates = preview.candidates.filter(card => card.cardRef !== "eight");
    expect(planAbilityPayment(preview, ref => costs[ref], price => price * 4)?.refs).toEqual(["seven"]);
  });

  it("matches exhaustive affordable payment costs on small groups", () => {
    for (let seed = 1; seed <= 24; seed++) {
      const candidates = Array.from({length: 6}, (_, i) => ({cardRef:String(i),ability:1 + (seed * (i + 3)) % 10,influenceCost:(seed + i) % 3}));
      const preview: AbilityPaymentPreview = {sourceRef:"a",ability:"diplomacy",required:15,selectedRefs:[],selectedAbility:0,selectedInfluenceCost:0,availableInfluence:5,candidates};
      const readiness = (ref: string) => 1 + (Number(ref) * 7 + seed) % 11;
      let best = Infinity;
      for (let mask = 0; mask < 64; mask++) {
        const group = candidates.filter((_, i) => mask & (1 << i));
        const price = group.reduce((sum, entry) => sum + entry.influenceCost, 0);
        if (price <= 5 && group.reduce((sum, entry) => sum + entry.ability, 0) >= 15)
          best = Math.min(best, group.reduce((sum, entry) => sum + readiness(entry.cardRef), 0) + price * 4);
      }
      const plan = planAbilityPayment(preview, readiness, price => price * 4);
      expect(plan ? plan.readinessCost + plan.influenceCost * 4 : Infinity).toBe(best);
    }
  });

  it("preserves the versatile conflict participant when another complete group is available", async () => {
    const s = fixture();
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    must(play(s.engine, HUMAN, "race:Narn"));
    const view = s.engine.project(HUMAN), preview = view.pending!.decision!.abilityPayment!;
    const expensive = preview.candidates[0];
    // Both alternatives can cover the payment; only this character can contribute to intrigue.
    preview.candidates.forEach(card => { card.ability = 15; });
    view.cards.filter(card => preview.candidates.some(candidate => candidate.cardRef === card.viewRef)).forEach(card => { card.abilities = {diplomacy:15,intrigue:card.viewRef === expensive.cardRef ? 9 : 0}; });
    view.conflicts = [{id:"intrigue",initiatorSeat:HUMAN,type:"intrigue",faceDown:false,status:"initiated",resolveFirst:false,support:0,opposition:0,sides:{},won:null,rewardThresholdMet:null,contested:null,
      currentStrength:{basis:"current-phase",support:0,opposition:0,requiredMargin:1}}];
    const answer = await s.agent.decide(input(view));
    expect(answer.command.args.optionIds).not.toContain(expensive.cardRef);
    expect(preview.candidates.map(card => card.cardRef)).toContain((answer.command.args.optionIds as string[])[0]);
  });

  it("retains activated-ability opportunity value after the action menu disappears", async () => {
    const s = fixture();
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    must(play(s.engine, HUMAN, "race:Narn"));
    const view = s.engine.project(HUMAN), decision = view.pending!.decision!, preview = decision.abilityPayment!;
    const [active, ordinary] = preview.candidates;
    preview.candidates = [active, ordinary];
    active.ability = 15; ordinary.ability = 16;
    decision.options = decision.options.filter(option => [active.cardRef, ordinary.cardRef].includes(option.id));
    const activeCard = view.cards.find(card => card.viewRef === active.cardRef)!;
    activeCard.definitionId = [...s.catalog.values()].find(card => card.behaviorRefsByRuleset["published-original-v1"] === "character.jeffrey-sinclair")!.id;
    activeCard.abilities = {diplomacy:15};
    const ordinaryCard = view.cards.find(card => card.viewRef === ordinary.cardRef)!;
    ordinaryCard.definitionId = "owner:826"; ordinaryCard.abilities = {diplomacy:16};
    expect((await s.agent.decide(input(view))).command.args.optionIds).toEqual([ordinary.cardRef]);
  });

  it("quotes current abilities and taxes, and exposes staged payment details only to the chooser", () => {
    const s = fixture(), candidate = Object.values(s.engine.state.instances).find(card => card.controllerSeat === HUMAN && !card.rotated && card.zone === "support")!;
    const tax = [...s.catalog.values()].find(card => card.behaviorRefsByRuleset["published-original-v1"] === "aftermath.personal-enemies")!;
    injectCard(s.engine, HUMAN, tax, "support").attachedTo = candidate.id;
    s.engine["promptAction"](false);
    const preview = s.engine.project(HUMAN).pending!.decision!.options.find(option => option.id === `activate:${s.subject.id}`)!.abilityPayment!;
    expect(preview.candidates.find(card => card.cardRef === candidate.id)?.influenceCost).toBe(1);
    expect(preview.candidates.reduce((sum, card) => sum + card.ability, 0)).toBe(22);
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    expect(s.engine.project(NARN).pending?.decision?.abilityPayment).toBeUndefined();
    must(play(s.engine, HUMAN, "race:Narn"));
    const before = s.engine.project(HUMAN).pending!.decision!.abilityPayment!;
    expect(before.selectedAbility).toBe(0);
    must(play(s.engine, HUMAN, candidate.id));
    const staged = s.engine.project(HUMAN).pending!.decision!.abilityPayment!;
    expect(staged.selectedRefs).toEqual([candidate.id]);
    expect(staged.selectedInfluenceCost).toBe(1);
    expect(snapshot(s).project(HUMAN)).toEqual(s.engine.project(HUMAN));
  });

  it("values an affordable lasting power gain and refuses a capped or non-highest increase", () => {
    const s = fixture();
    expect(rank(s).score).toBeGreaterThan(0);
    expect(rank(s).factors!.tensionPower).toBe(24);
    s.engine.state.tensions["Centauri->Narn"] = 5;
    s.engine["promptAction"](false);
    expect(rank(s).score).toBeLessThan(0);
    s.engine.state.tensions["Centauri->Narn"] = 2;
    s.engine.state.tensions["Centauri->Non-Aligned"] = 5;
    s.engine["promptAction"](false);
    expect(rank(s).score).toBeLessThan(0);
  });

  it("reserves live conflict participants unless the increase offers a plausible finish", () => {
    const s = fixture(), view = s.engine.project(HUMAN);
    view.conflicts = [{ id: "diplomacy", initiatorSeat: HUMAN, type: "diplomacy", faceDown: false, status: "initiated", resolveFirst: false,
      support: 0, opposition: 0, sides: {}, won: null, rewardThresholdMet: null, contested: null,
      currentStrength: {basis:"current-phase",support:0,opposition:0,requiredMargin:1} }];
    const score = () => s.agent.rank(input(view)).find(option => option.id === `activate:${s.subject.id}`)!;
    expect(score().score).toBeLessThan(0);
    view.factions.find(faction => faction.seatId === HUMAN)!.power = view.manifest.victoryPower - 1;
    view.factions.filter(faction => faction.seatId !== HUMAN).forEach(faction => { faction.power = view.manifest.victoryPower - 2; });
    expect(score().factors!.plausibleStandardFinish).toBe(260);
    expect(score().score).toBeGreaterThan(0);
    view.globals.shadowWar = true;
    expect(score().factors!.plausibleStandardFinish).toBe(0);
  });

  it("weighs rotation taxes against power rather than treating affordability as value", () => {
    const s = fixture(), view = s.engine.project(HUMAN);
    const option = view.pending!.decision!.options.find(option => option.id === `activate:${s.subject.id}`)!;
    const before = s.agent.rank(input(view)).find(entry => entry.id === option.id)!.score;
    option.abilityPayment!.candidates.forEach(card => { card.influenceCost = 4; });
    const taxed = s.agent.rank(input(view)).find(entry => entry.id === option.id)!;
    expect(taxed.score).toBeLessThan(before);
    expect(taxed.score).toBeLessThan(0);
  });

  it("selects the highest outgoing destination and completes real commands after snapshot", async () => {
    const s = fixture();
    // Keep an additional race destination so the engine does not auto-pick.
    s.engine.state.tensions["Centauri->Narn"] = 2;
    s.engine["promptAction"](false);
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    const destination = await s.agent.decide(input(s.engine.project(HUMAN)));
    expect(destination.command.args.optionIds).toEqual(["race:Non-Aligned"]);
    must(s.engine.apply(HUMAN, { ...destination.command, matchId: s.engine.state.matchId }));
    const restored = snapshot(s);
    for (const engine of [s.engine, restored]) {
      for (let i = 0; i < 3 && engine.state.pending?.resume.flow === "activate-ability-payment"; i++) {
        const answer = await s.agent.decide(input(engine.project(HUMAN)));
        must(engine.apply(HUMAN, { ...answer.command, matchId: engine.state.matchId }));
      }
      expect(engine.state.tensions["Centauri->Non-Aligned"]).toBe(4);
    }
    expect(restored.project(HUMAN)).toEqual(s.engine.project(HUMAN));
  });
});
