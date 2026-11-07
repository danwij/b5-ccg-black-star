import { describe, expect, it } from "vitest";
import { Engine, HeuristicAgent, LegalPassAgent } from "@b5/engine-kernel";
import { HUMAN, NARN, startAction, cards, must } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor, chooseAction } from "./passive-wave-fixtures";

function setup() {
  const engine = startAction(), catalog = engine["deps"].catalog;
  const target = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
  const seat = engine.state.factions.find(f => f.seatId === HUMAN)!;
  seat.influenceRating = 12; seat.appliedInfluence = 0;
  const agent = new HeuristicAgent(catalog.values());
  const request = (e = engine) => { const observation = e.project(HUMAN); return { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 100, deadlineMs: 1000 } }; };
  const input = (ids: string[]) => {
    engine.state.pending = { decisionId: `recovery-${engine.state.nextSerial++}`, chooserSeat: HUMAN, kind: "action", optional: false, visibility: "public", prompt: "Action", publicPrompt: "Action", min: 1, max: 1, resume: { flow: "action" }, options: engine["actionOptions"](HUMAN).filter(o => ids.includes(o.id)) };
    return request();
  };
  const fleet = () => injectCard(engine, HUMAN, [...catalog.values()].find(d => d.primaryType === "fleet" && d.id.startsWith("fixture."))!, "support");
  return { engine, catalog, target, seat, agent, request, input, fleet };
}

describe("weighted ordinary recovery", () => {
  it("heals meaningful damage through the native action", async () => {
    const s = setup(); s.target.normalDamage = 3;
    const input = s.input([`heal:${s.target.id}`, "pass"]), before = s.engine.snapshot();
    expect(input.decision.options.find(o => o.recoveryChoices)!.recoveryChoices![0].normalRemoved).toBe(3);
    const result = await s.agent.decide(input); expect(s.engine.snapshot()).toEqual(before);
    expect(result.command.args.optionIds).toEqual([`heal:${s.target.id}`]);
    must(s.engine.apply(HUMAN, result.command)); expect(s.target.normalDamage).toBe(0); expect(s.target.rotated).toBe(true);
  });
  it("preserves a ready character needed in a live conflict", async () => {
    const s = setup(); s.target.normalDamage = 1;
    const enemy = cards(s.engine.state, NARN, "fixture.narn.ambassador")[0];
    const conflict = conflictFor(s.engine, enemy.id); conflict.rewardMargin = 20;
    expect((await s.agent.decide(s.input([`heal:${s.target.id}`, "pass"]))).command.args.optionIds).toEqual(["pass"]);
  });
  it.each([0, 2])("distinguishes unneutralizing from severe damage progress: %s", async severe => {
    const s = setup(); s.target.neutralized = true; s.target.severeDamage = severe; s.target.normalDamage = 2;
    s.target.neutralizedAtTurn = s.engine.state.turn - 1;
    const input = s.input([`heal:${s.target.id}`, "pass"]), quote = input.decision.options.find(o => o.recoveryChoices)!.recoveryChoices![0];
    expect(quote.unneutralizes).toBe(severe === 0); expect(quote.severeRemoved).toBe(severe ? 1 : 0);
    must(s.engine.apply(HUMAN, (await s.agent.decide(input)).command));
    expect(s.target.neutralized).toBe(severe !== 0); expect(s.target.severeDamage).toBe(Math.max(0, severe - 1));
  });
  it("repairs a damaged fleet using the offered full cost", async () => {
    const s = setup(), fleet = s.fleet(); fleet.normalDamage = 4;
    const input = s.input([`repair:${fleet.id}`, "pass"]);
    expect(input.decision.options.find(o => o.recoveryChoices)!.recoveryChoices).toEqual([{ sourceRef: fleet.id, targetRef: fleet.id, normalRemoved: 4, severeRemoved: 0, unneutralizes: false, influenceCost: 4 }]);
    const chosen = await s.agent.decide(input); expect(chosen.command.args.optionIds).toEqual([`repair:${fleet.id}`]);
    must(s.engine.apply(HUMAN, chosen.command)); expect(fleet.normalDamage).toBe(0); expect(s.seat.appliedInfluence).toBe(4);
  });
  it("ranks affordable repair amounts consistently after snapshot restore", async () => {
    const s = setup(), fleet = s.fleet(); fleet.normalDamage = 5; s.seat.appliedInfluence = 9;
    const input = s.input([`repair:${fleet.id}`, "pass"]);
    expect(input.decision.options.find(o => o.recoveryChoices)!.recoveryChoices!.map(q => q.normalRemoved)).toEqual([1, 2, 3]);
    expect((await s.agent.decide(input)).command.args.optionIds).toEqual(["pass"]);
    must(chooseAction(s.engine, HUMAN, `repair:${fleet.id}`));
    expect(s.engine.state.pending!.resume.flow).toBe("repair-amount");
    const restored = new Engine(s.engine.state.matchId, s.engine.state.manifest, [], 1, { catalog: s.catalog }, JSON.parse(JSON.stringify(s.engine.snapshot())));
    expect(restored.project(NARN).pending?.decision?.options ?? []).toEqual([]);
    for (const engine of [s.engine, restored]) {
      const choice = await s.agent.decide(s.request(engine)); expect(choice.command.args.optionIds).toEqual(["3"]); must(engine.apply(HUMAN, choice.command));
    }
    expect(restored.project(HUMAN)).toEqual(s.engine.project(HUMAN)); expect(fleet.normalDamage).toBe(2);
  });
  it("uses native repair caps and does not offer unaffordable repairs", () => {
    const s = setup(), fleet = s.fleet(); fleet.normalDamage = 4;
    const cap = injectCard(s.engine, HUMAN, [...s.catalog.values()].find(d => d.name === "Catastrophic Damage")!, "support"); cap.attachedTo = fleet.id;
    expect(s.input([`repair:${fleet.id}`]).decision.options[0].recoveryChoices![0].normalRemoved).toBe(1);
    fleet.normalDamageRemovedThisTurn = 1;
    expect(s.input([`repair:${fleet.id}`]).decision.options).toEqual([]);
    fleet.normalDamageRemovedThisTurn = 0; s.seat.appliedInfluence = s.seat.influenceRating;
    expect(s.input([`repair:${fleet.id}`]).decision.options).toEqual([]);
  });
  it("quotes healing taxes and permanent wounds from native rules", async () => {
    const s = setup();
    const target = injectCard(s.engine, HUMAN, [...s.catalog.values()].find(d => d.name === "Shakat")!, "support");
    const wound = injectCard(s.engine, HUMAN, [...s.catalog.values()].find(d => d.name === "Permanent Wound")!, "support"); wound.attachedTo = target.id;
    target.normalDamage = 4;
    const input = s.input([`heal:${target.id}`, "pass"]), quote = input.decision.options.find(o => o.recoveryChoices)!.recoveryChoices![0];
    expect(quote.normalRemoved).toBe(3); expect(quote.influenceCost).toBe(3);
    must(chooseAction(s.engine, HUMAN, `heal:${target.id}`));
    expect(target.normalDamage).toBe(1); expect(s.seat.appliedInfluence).toBe(3);
  });
  it("chooses a doctor's useful healing mode and own injured target", async () => {
    const s = setup(), doctor = injectCard(s.engine, HUMAN, s.catalog.get("owner:400")!, "support");
    s.target.normalDamage = 4;
    const action = await s.agent.decide(s.input([`activate:${doctor.id}`, "pass"]));
    expect(action.command.args.optionIds).toEqual([`activate:${doctor.id}`]); must(s.engine.apply(HUMAN, action.command));
    for (let n = 0; n < 3 && s.engine.state.pending?.resume.flow !== "action"; n++) {
      const choice = await s.agent.decide(s.request());
      if (s.engine.state.pending!.resume.flow === "activate-choice") expect(choice.command.args.optionIds).toEqual(["normal"]);
      must(s.engine.apply(HUMAN, choice.command));
    }
    expect(s.target.normalDamage).toBe(0); expect(s.target.rotated).toBe(false); expect(doctor.rotated).toBe(true);
  });
  it("removes severe damage with a doctor without claiming unneutralization", async () => {
    const s = setup(), doctor = injectCard(s.engine, HUMAN, s.catalog.get("owner:400")!, "support");
    s.target.neutralized = true; s.target.severeDamage = 2; s.target.neutralizedAtTurn = s.engine.state.turn - 1;
    const action = await s.agent.decide(s.input([`activate:${doctor.id}`, "pass"]));
    expect(action.command.args.optionIds).toEqual([`activate:${doctor.id}`]); must(s.engine.apply(HUMAN, action.command));
    for (let n = 0; n < 3 && s.engine.state.pending?.resume.flow !== "action"; n++) must(s.engine.apply(HUMAN, (await s.agent.decide(s.request())).command));
    expect(s.target.severeDamage).toBe(1); expect(s.target.neutralized).toBe(true);
  });
  it("plays Rapid Recovery on a rotated character and chooses a useful payment", async () => {
    const s = setup(), event = injectCard(s.engine, HUMAN, s.catalog.get("owner:1205")!, "hand");
    s.target.normalDamage = 4; s.target.rotated = true;
    const action = await s.agent.decide(s.input([`play:${event.id}`, "pass"]));
    expect(action.command.args.optionIds).toEqual([`play:${event.id}`]); must(s.engine.apply(HUMAN, action.command));
    for (let n = 0; n < 3 && s.engine.state.pending?.resume.flow !== "action"; n++) {
      const choice = await s.agent.decide(s.request());
      if (s.engine.state.pending!.resume.flow === "variable-influence") expect(choice.command.args.optionIds).toEqual(["4"]);
      must(s.engine.apply(HUMAN, choice.command));
    }
    expect(s.target.normalDamage).toBe(0); expect(s.target.rotated).toBe(true); expect(s.seat.appliedInfluence).toBe(4); expect(event.zone).toBe("discard");
  });
  it("quotes Emergency Repairs but preserves influence when its price outweighs recovery", async () => {
    const s = setup(), fleet = s.fleet(), event = injectCard(s.engine, HUMAN, s.catalog.get("owner:443")!, "hand"); fleet.normalDamage = 3; fleet.rotated = true;
    const input = s.input([`play:${event.id}`, "pass"]), quotes = input.decision.options.find(o => o.recoveryChoices)!.recoveryChoices!;
    expect(quotes.map(q => [q.paymentAmount, q.normalRemoved])).toEqual([[0, 0], [2, 1], [4, 2], [6, 3]]);
    expect((await s.agent.decide(input)).command.args.optionIds).toEqual(["pass"]);
  });
  it("restores event payment previews without exposing choices to other seats", async () => {
    const s = setup(), event = injectCard(s.engine, HUMAN, s.catalog.get("owner:1205")!, "hand"); s.target.normalDamage = 4;
    must(chooseAction(s.engine, HUMAN, `play:${event.id}`));
    if (s.engine.state.pending!.resume.flow === "target") must(s.engine.apply(HUMAN, (await s.agent.decide(s.request())).command));
    expect(s.engine.state.pending!.resume.flow).toBe("variable-influence");
    const restored = new Engine(s.engine.state.matchId, s.engine.state.manifest, [], 1, { catalog: s.catalog }, JSON.parse(JSON.stringify(s.engine.snapshot())));
    expect(restored.project(NARN).pending?.decision?.options ?? []).toEqual([]);
    const hidden = Object.values(s.engine.state.instances).find(c => c.ownerSeat === NARN && c.zone === "hand")!; hidden.definitionId = "fixture.event.power";
    expect(s.agent.rank(s.request())).toEqual(s.agent.rank(s.request(restored)));
    for (const engine of [s.engine, restored]) {
      const choice = await s.agent.decide(s.request(engine)); expect(choice.command.args.optionIds).toEqual(["4"]); must(engine.apply(HUMAN, choice.command));
      expect(engine.state.instances[s.target.id].normalDamage).toBe(0);
    }
  });
  it("revives an undamaged neutralized character through Sarah's native mode", async () => {
    const s = setup(), doctor = injectCard(s.engine, HUMAN, s.catalog.get("owner:400")!, "support");
    s.target.neutralized = true; s.target.neutralizedAtTurn = s.engine.state.turn - 1;
    const action = await s.agent.decide(s.input([`activate:${doctor.id}`, "pass"]));
    expect(action.command.args.optionIds).toEqual([`activate:${doctor.id}`]); must(s.engine.apply(HUMAN, action.command));
    for (let n = 0; n < 3 && s.engine.state.pending?.resume.flow !== "action"; n++) {
      const choice = await s.agent.decide(s.request());
      if (s.engine.state.pending!.resume.flow === "activate-choice") expect(choice.command.args.optionIds).toEqual(["unneutralize"]);
      must(s.engine.apply(HUMAN, choice.command));
    }
    expect(s.target.neutralized).toBe(false); expect(doctor.rotated).toBe(true);
  });
  it("plans Stephen's severe healing and resumes its quantity choice from a snapshot", async () => {
    const s = setup(), doctor = injectCard(s.engine, HUMAN, s.catalog.get("owner:1401")!, "support");
    s.target.neutralized = true; s.target.severeDamage = 3; s.target.neutralizedAtTurn = s.engine.state.turn - 1;
    const action = await s.agent.decide(s.input([`activate:${doctor.id}`, "pass"]));
    expect(action.command.args.optionIds).toEqual([`activate:${doctor.id}`]); must(s.engine.apply(HUMAN, action.command));
    for (let n = 0; n < 3 && s.engine.state.pending?.resume.flow !== "activated-healing-amount" && s.engine.state.pending?.resume.flow !== "activated-paid-healing"; n++) must(s.engine.apply(HUMAN, (await s.agent.decide(s.request())).command));
    expect(["activated-healing-amount", "activated-paid-healing"]).toContain(s.engine.state.pending!.resume.flow);
    const restored = new Engine(s.engine.state.matchId, s.engine.state.manifest, [], 1, { catalog: s.catalog }, JSON.parse(JSON.stringify(s.engine.snapshot())));
    expect(restored.project(NARN).pending?.decision?.options ?? []).toEqual([]);
    for (const engine of [s.engine, restored]) {
      const choice = await s.agent.decide(s.request(engine)); expect(choice.command.args.optionIds).toEqual(["2"]); must(engine.apply(HUMAN, choice.command));
      expect(engine.state.instances[s.target.id].severeDamage).toBe(1); expect(engine.state.instances[s.target.id].neutralized).toBe(true);
    }
  });
  it.each([false, true])("pays for a committed fleet only as far as a reachable threshold, denial=%s", async denial => {
    const s = setup(), fleet = s.fleet(), event = injectCard(s.engine, HUMAN, s.catalog.get("owner:443")!, "hand");
    fleet.normalDamage = 3; fleet.rotated = true;
    const conflict = conflictFor(s.engine, fleet.id, "military"); conflict.commitments[0].role = denial ? "oppose" : "support";
    if (denial) {
      conflict.initiatorSeat = NARN;
      s.engine.state.factions.find(f => f.seatId === NARN)!.influenceRating = 19;
      const enemy = injectCard(s.engine, NARN, s.catalog.get(fleet.definitionId)!, "support"); enemy.printedDelta.military = 10;
      conflict.commitments.push({ instanceId: enemy.id, seatId: NARN, sideSeat: NARN, role: "support", sourceAbility: "military", asAbility: "military" });
    }
    const strength = s.engine.project(HUMAN).conflicts[0].currentStrength!;
    const margin = strength.support - strength.opposition;
    conflict.rewardMargin = denial ? margin : margin + 1;
    const input = s.input([`play:${event.id}`, "pass"]), before = s.engine.snapshot();
    const action = await s.agent.decide(input); expect(s.engine.snapshot()).toEqual(before);
    expect(action.command.args.optionIds).toEqual([`play:${event.id}`]); must(s.engine.apply(HUMAN, action.command));
    if (s.engine.state.pending!.resume.flow === "target") must(s.engine.apply(HUMAN, (await s.agent.decide(s.request())).command));
    const payment = await s.agent.decide(s.request()); expect(payment.command.args.optionIds).toEqual(["2"]); must(s.engine.apply(HUMAN, payment.command));
    expect(fleet.normalDamage).toBe(2); expect(s.seat.appliedInfluence).toBe(2);
    const nextEvent = injectCard(s.engine, HUMAN, s.catalog.get("owner:443")!, "hand");
    expect((await s.agent.decide(s.input([`play:${nextEvent.id}`, "pass"]))).command.args.optionIds).toEqual(["pass"]);
  });
  it.each(["normal", "severe", "revival"])("uses standard Doctor Franklin healing for %s recovery", async mode => {
    const s = setup(), doctor = injectCard(s.engine, HUMAN, [...s.catalog.values()].find(d => d.name === "Doctor Franklin")!, "support");
    s.target.normalDamage = mode === "severe" ? 0 : 4;
    s.target.neutralized = mode !== "normal"; s.target.severeDamage = mode === "severe" ? 2 : 0;
    s.target.neutralizedAtTurn = s.engine.state.turn - 1;
    const input = s.input([`activate:${doctor.id}`, "pass"]);
    const quote = input.decision.options.find(o => o.recoveryChoices)!.recoveryChoices!.find(q => q.targetRef === s.target.id)!;
    expect(quote.unneutralizes).toBe(mode === "revival");
    const action = await s.agent.decide(input); expect(action.command.args.optionIds).toEqual([`activate:${doctor.id}`]); must(s.engine.apply(HUMAN, action.command));
    for (let n = 0; n < 3 && s.engine.state.pending?.resume.flow !== "action"; n++) must(s.engine.apply(HUMAN, (await s.agent.decide(s.request())).command));
    expect(s.target.normalDamage).toBe(0); expect(s.target.severeDamage).toBe(mode === "severe" ? 1 : 0);
    expect(s.target.neutralized).toBe(mode === "severe"); expect(doctor.rotated).toBe(true);
  });
  it.each([false, true])("weighs free fortress repairs against a live conflict: %s", async live => {
    const s = setup(), fleet = s.fleet(), provider = injectCard(s.engine, HUMAN, s.catalog.get("owner:527")!, "support");
    s.catalog.get(fleet.definitionId)!.printedRace = "Drakh";
    fleet.normalDamage = 2; provider.rotated = true;
    const id = `free-repair:${fleet.id}:${provider.id}`;
    if (live) {
      const enemy = injectCard(s.engine, NARN, s.catalog.get(fleet.definitionId)!, "support");
      const conflict = conflictFor(s.engine, enemy.id, "military"); conflict.rewardMargin = 20;
    }
    const input = s.input([id, `repair:${fleet.id}`, "pass"]);
    const quote = input.decision.options.find(o => o.id === id)!.recoveryChoices![0];
    expect(quote.sourceRef).toBe(fleet.id); expect(quote.normalRemoved).toBe(2); expect(quote.influenceCost).toBe(0);
    const action = await s.agent.decide(input);
    expect(action.command.args.optionIds).toEqual([live ? "pass" : id]);
    if (!live) { must(s.engine.apply(HUMAN, action.command)); expect(fleet.normalDamage).toBe(0); expect(fleet.rotated).toBe(true); expect(s.seat.appliedInfluence).toBe(0); }
  });
  it("quotes the remaining shared repair cap for free fortress repairs", () => {
    const s = setup(), fleet = s.fleet(), provider = injectCard(s.engine, HUMAN, s.catalog.get("owner:527")!, "support");
    s.catalog.get(fleet.definitionId)!.printedRace = "Drakh"; fleet.normalDamage = 3;
    const cap = injectCard(s.engine, HUMAN, s.catalog.get("owner:208")!, "support"); cap.attachedTo = fleet.id;
    const id = `free-repair:${fleet.id}:${provider.id}`;
    expect(s.input([id]).decision.options[0].recoveryChoices![0].normalRemoved).toBe(1);
    fleet.normalDamageRemovedThisTurn = 1; expect(s.input([id]).decision.options).toEqual([]);
  });
  it("partially repairs a committed fleet to survive a visible ordinary attack", async () => {
    const s = setup(), fleet = s.fleet(), enemy = injectCard(s.engine, NARN, s.catalog.get(fleet.definitionId)!, "support"), event = injectCard(s.engine, HUMAN, s.catalog.get("owner:443")!, "hand");
    fleet.normalDamage = 2; fleet.rotated = true; enemy.normalDamage = 2;
    const conflict = conflictFor(s.engine, fleet.id, "military"); conflict.rewardMargin = 100;
    const input = s.input([`play:${event.id}`, "pass"]);
    expect(input.decision.options.find(o => o.recoveryChoices)!.recoveryChoices!.some(q => q.survivalThreatsAvoided)).toBe(true);
    const action = await s.agent.decide(input); expect(action.command.args.optionIds).toEqual([`play:${event.id}`]); must(s.engine.apply(HUMAN, action.command));
    if (s.engine.state.pending!.resume.flow === "target") must(s.engine.apply(HUMAN, (await s.agent.decide(s.request())).command));
    const payment = await s.agent.decide(s.request()); expect(payment.command.args.optionIds).toEqual(["2"]); must(s.engine.apply(HUMAN, payment.command));
    expect(fleet.normalDamage).toBe(1);
    must(chooseAction(s.engine, NARN, `attack:${enemy.id}:${fleet.id}:${conflict.id}`));
    for (let n = 0; n < 12 && s.engine.state.attackContext; n++) {
      const seat = s.engine.state.pending!.chooserSeat, observation = s.engine.project(seat);
      const choice = await new LegalPassAgent().decide({ observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } });
      must(s.engine.apply(seat, choice.command));
    }
    expect(s.engine.state.attackContext).toBeFalsy(); expect(fleet.neutralized).toBe(false); expect(fleet.zone).toBe("support");
  });
  it("heals a supporting character enough to survive a visible ordinary attack", async () => {
    const s = setup(), target = s.target, enemy = injectCard(s.engine, NARN, s.catalog.get(target.definitionId)!, "support"), event = injectCard(s.engine, HUMAN, s.catalog.get("owner:1205")!, "hand");
    target.printedDelta.diplomacy = 4; enemy.printedDelta.diplomacy = 4;
    target.zone = "support"; target.normalDamage = 2; target.rotated = true; enemy.normalDamage = 2;
    const conflict = conflictFor(s.engine, target.id); conflict.rewardMargin = 100;
    const input = s.input([`play:${event.id}`, "pass"]);
    expect(input.decision.options.find(o => o.recoveryChoices)!.recoveryChoices!.some(q => q.survivalThreatsAvoided)).toBe(true);
    must(s.engine.apply(HUMAN, (await s.agent.decide(input)).command));
    if (s.engine.state.pending!.resume.flow === "target") must(s.engine.apply(HUMAN, (await s.agent.decide(s.request())).command));
    must(s.engine.apply(HUMAN, (await s.agent.decide(s.request())).command));
    must(chooseAction(s.engine, NARN, `attack:${enemy.id}:${target.id}:${conflict.id}`));
    for (let n = 0; n < 12 && s.engine.state.attackContext; n++) {
      const seat = s.engine.state.pending!.chooserSeat, observation = s.engine.project(seat);
      must(s.engine.apply(seat, (await new LegalPassAgent().decide({ observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } })).command));
    }
    expect(s.engine.state.attackContext).toBeFalsy(); expect(target.neutralized).toBe(false); expect(target.zone).toBe("support");
  });
  it.each([false, true])("weighs sustaining a leader when the fleet depends on it: %s", async endangered => {
    const s = setup(), fleet = s.fleet(), leader = s.target;
    must(chooseAction(s.engine, HUMAN, `lead:${leader.id}:${fleet.id}`));
    fleet.normalDamage = endangered ? s.catalog.get(fleet.definitionId)!.printedAbilities.military! : 0;
    s.engine.state.phase = "ready"; s.engine.state.substep = "sustain";
    s.engine["promptSustainSources"]([leader.id], []);
    const input = s.request(), before = s.engine.snapshot();
    expect(input.decision.options.find(o => o.leadershipSustain)!.leadershipSustain!.fleets[0].atRiskWithoutLeadership).toBe(endangered);
    const action = await s.agent.decide(input); expect(s.engine.snapshot()).toEqual(before);
    expect(action.command.args.optionIds).toEqual([endangered ? `sustain:${leader.id}` : "sustain:none"]);
    if (endangered) {
      const released = new Engine(s.engine.state.matchId, s.engine.state.manifest, [], 1, { catalog: s.catalog }, JSON.parse(JSON.stringify(before)));
      must(released.apply(HUMAN, { ...action.command, args: { ...action.command.args, optionIds: ["sustain:none"] } }));
      expect(released.state.instances[fleet.id].neutralized || released.state.instances[fleet.id].zone === "discard").toBe(true);
    }
    const restored = new Engine(s.engine.state.matchId, s.engine.state.manifest, [], 1, { catalog: s.catalog }, JSON.parse(JSON.stringify(before)));
    for (const engine of [s.engine, restored]) {
      must(engine.apply(HUMAN, (await s.agent.decide(s.request(engine))).command));
      expect(engine.state.instances[fleet.id].neutralized).toBe(false); expect(engine.state.instances[fleet.id].zone).toBe("support");
      expect(engine.state.instances[leader.id].rotated).toBe(endangered);
    }
  });
  it("plans healing then native participation and re-evaluates the second action", async () => {
    const s = setup(), target = s.target, event = injectCard(s.engine, HUMAN, s.catalog.get("owner:1205")!, "hand");
    target.printedDelta.diplomacy = 4; target.normalDamage = 2;
    const conflict = conflictFor(s.engine, target.id); conflict.commitments = []; conflict.rewardMargin = 4;
    const input = s.input([`play:${event.id}`, "pass"]);
    expect(s.agent.rank(input)[0].factors!.reachableRecoveryReward).toBe(162);
    must(s.engine.apply(HUMAN, (await s.agent.decide(input)).command));
    if (s.engine.state.pending!.resume.flow === "target") must(s.engine.apply(HUMAN, (await s.agent.decide(s.request())).command));
    must(s.engine.apply(HUMAN, (await s.agent.decide(s.request())).command));
    const support = `support:${target.id}:${conflict.id}`;
    const next = await s.agent.decide(s.input([support, "pass"])); expect(next.command.args.optionIds).toEqual([support]);
    must(s.engine.apply(HUMAN, next.command));
    expect(s.engine.project(HUMAN).conflicts[0].currentStrength!.support).toBeGreaterThanOrEqual(4);
    expect((await s.agent.decide(s.input([support, "pass"]))).command.args.optionIds).toEqual(["pass"]);
  });
  it("does not begin doctor healing without recoverable damage", async () => {
    const s = setup(), doctor = injectCard(s.engine, HUMAN, s.catalog.get("owner:1401")!, "support");
    expect((await s.agent.decide(s.input([`activate:${doctor.id}`, "pass"]))).command.args.optionIds).toEqual(["pass"]);
  });
  it("keeps recovery decisions invariant under hidden opponent changes", async () => {
    const s = setup(); s.target.normalDamage = 3; const before = s.input([`heal:${s.target.id}`, "pass"]);
    const hidden = Object.values(s.engine.state.instances).find(c => c.ownerSeat === NARN && c.zone === "hand")!; hidden.definitionId = "fixture.event.power"; s.engine.state.deckOrder[NARN].reverse();
    const after = s.request(); expect(after.decision).toEqual(before.decision); expect(s.agent.rank(after)).toEqual(s.agent.rank(before));
  });
});
