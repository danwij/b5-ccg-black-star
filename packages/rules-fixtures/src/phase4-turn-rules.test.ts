import { describe, expect, it } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { reverseScoped } from "./scoped-event-fixtures";
import { turnRuleIds, turnRuleCard, turnRuleSetup, beginTurnRule, ruleConflict, probeTurnRule, mercenaryWindow } from "./turn-rule-fixtures";
describe("Timed rule events / R1 duration and R2 scoped prohibitions", () => {
  it.each(turnRuleIds)("%s full paid behavior", id => { probeTurnRule(turnRuleCard(id)); });
  it.each(turnRuleIds)("%s rejects unaffordable play before changing a rule", id => { const s = turnRuleSetup(id); factionOf(s.engine, HUMAN).influenceRating = 0; expect(chooseAction(s.engine, HUMAN, "play:" + s.subject.id).ok).toBe(false); expect(s.engine.state.turnRules ?? []).toEqual([]); expect(s.subject.zone).toBe("hand"); });
  it.each(turnRuleIds)("%s JSON snapshot reproduces effects and the next action", id => { const s = turnRuleSetup(id); beginTurnRule(s); const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); const run = () => must(chooseAction(s.engine, NARN, "pass")); run(); const { receipts, ...first } = s.engine.snapshot(); s.engine.restore(snapshot); run(); const { receipts: ignored, ...second } = s.engine.snapshot(); expect(second).toEqual(first); });
  it.each(turnRuleIds)("%s persists after the source event leaves discard", id => { const s = turnRuleSetup(id); beginTurnRule(s); const before = JSON.parse(JSON.stringify(s.engine.state.turnRules)); s.subject.zone = "removed"; expect(s.engine.state.turnRules).toEqual(before); });
  it.each(turnRuleIds)("%s reversal removes only that event's timed rule", id => { const s = turnRuleSetup(id); beginTurnRule(s); const copy = injectCard(s.engine, HUMAN, s.definition, "hand"); must(chooseAction(s.engine, HUMAN, "play:" + copy.id)); expect(s.engine.state.turnRules).toHaveLength(2); reverseScoped(s); expect(s.engine.state.turnRules).toHaveLength(1); expect(s.engine.state.turnRules![0].sourceId).toBe(copy.id); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(s.definition.printedCost! * 2); expect(factionOf(s.engine, NARN).appliedInfluence).toBe(s.definition.printedCost! + (id === "owner:684" ? 4 : 0)); });
  it.each(turnRuleIds)("%s expires in its stated turn without resetting other rule effects", id => { const s = turnRuleSetup(id); beginTurnRule(s); const start = s.engine.state.turn; s.engine["expireEndOfTurn"](); expect(s.engine.state.turnRules).toHaveLength(id === "owner:993" ? 1 : 0); s.engine.state.turn = start + 1; s.engine["expireEndOfTurn"](); expect(s.engine.state.turnRules).toHaveLength(0); });
  it("Avert Incident permits reductions and protects only tension toward its snapshotted race", () => {
    const s = turnRuleSetup("owner:112"); beginTurnRule(s); s.engine["setTension"]("Narn->Human", 5); expect(s.engine.state.tensions["Narn->Human"]).toBe(2);
    s.engine["setTension"]("Narn->Human", 1); expect(s.engine.state.tensions["Narn->Human"]).toBe(1); s.engine["setTension"]("Human->Narn", 5); expect(s.engine.state.tensions["Human->Narn"]).toBe(5);
    factionOf(s.engine, HUMAN).race = "Minbari"; s.engine["setTension"]("Narn->Human", 4); expect(s.engine.state.tensions["Narn->Human"]).toBe(1); s.engine["setTension"]("Narn->Minbari", 4); expect(s.engine.state.tensions["Narn->Minbari"]).toBe(4);
  });
  it("Avert Incident blocks war-driven tension and records no fictitious increase", () => {
    const s = turnRuleSetup("owner:112"); beginTurnRule(s); const c = conflictFor(s.engine, s.ambassador.id); c.initiatorSeat = HUMAN; c.targetFactionSeat = NARN; // R1 p24: target toward initiator.
    const before = s.engine.state.changeLog.length; s.engine["bumpWarTension"](c); expect(s.engine.state.tensions["Narn->Human"]).toBe(2); expect(s.engine.state.changeLog.length).toBe(before);
  });
  it("Avert Incident does not prevent its own race resenting a foreign war initiator", () => {
    const s=turnRuleSetup("owner:112");beginTurnRule(s);const c=conflictFor(s.engine,s.ambassador.id);c.initiatorSeat=NARN;c.targetFactionSeat=HUMAN;
    const before=s.engine.state.changeLog.length;s.engine["bumpWarTension"](c);expect(s.engine.state.tensions["Human->Narn"]).toBe(3);expect(s.engine.state.tensions["Narn->Human"]).toBe(2);expect(s.engine.state.changeLog.length).toBe(before+1);
  });
  it("Block Progress suppresses transfers in both directions while retaining independent mark effects", () => {
    const s = turnRuleSetup("owner:147"); beginTurnRule(s); const target = s.engine.state.instances[factionOf(s.engine, NARN).ambassadorInstanceId!]; target.marks.shadow = 2;
    const own = factionOf(s.engine, HUMAN).influenceRating, other = factionOf(s.engine, NARN).influenceRating;
    s.engine["applyOps"](HUMAN, s.subject, [{ op: "transferInfluenceFromTarget", amount: 1 }, { op: "purgeMark", mark: "shadow", amount: 1 }], [target.id]);
    expect(factionOf(s.engine, HUMAN).influenceRating).toBe(own); expect(factionOf(s.engine, NARN).influenceRating).toBe(other); expect(target.marks.shadow).toBe(1);
    s.engine["applyOps"](HUMAN, s.subject, [{ op: "transferInfluence", amount: 1 }], [target.id]); expect(factionOf(s.engine, HUMAN).influenceRating).toBe(own);
  });
  it("Bogged Down does not count passes before play; a later action does not release a passed seat", () => {
    const s = turnRuleSetup("owner:157"); must(chooseAction(s.engine, NARN, "pass")); beginTurnRule(s); expect(s.engine["boggedDown"](NARN)).toBe(false);
    must(chooseAction(s.engine, HUMAN, "pass")); const other = injectCard(s.engine, NARN, turnRuleCard("owner:112"), "hand"); factionOf(s.engine, NARN).influenceRating = 30; must(chooseAction(s.engine, NARN, "play:" + other.id));
    expect(s.engine["boggedDown"](HUMAN)).toBe(true); expect(chooseAction(s.engine, HUMAN, "play:" + injectCard(s.engine, HUMAN, turnRuleCard("owner:112"), "hand").id).ok).toBe(false);
  });
  it("Bogged Down permits the exceptional mercenary action for a passed player", () => {
    const s = turnRuleSetup("owner:157"); beginTurnRule(s); must(chooseAction(s.engine, HUMAN, "pass")); const hireling = mercenaryWindow(s.engine);
    const option = s.engine["mercenaryOptions"](HUMAN)[1].id;
    s.engine.state.pending = { decisionId: "mercenary-last", chooserSeat: HUMAN, kind: "mercenary-action", optional: false, visibility: "public", prompt: "Mercenary action", publicPrompt: "Mercenary action", options: [{ id: "pass", label: "Pass" }, { id: option, label: "Mercenary" }], min: 1, max: 1, resume: { flow: "mercenary-action" } }; expect(hireling.rotated).toBe(false); must(play(s.engine, HUMAN, option)); expect(s.engine.state.instances[hireling.id].rotated).toBe(true);
  });
  it("In Chaos Uncertainty ignores only outcome eligibility, without changing the result or participant requirements", () => {
    const s = turnRuleSetup("owner:684"); beginTurnRule(s); s.engine.state.phase = "resolution"; const c = conflictFor(s.engine, s.ambassador.id); c.status = "resolved"; c.won = false; c.commitments = [];
    const won = injectCard(s.engine, HUMAN, catalogMap().get("fixture.aftermath.won")!, "hand"), participant = injectCard(s.engine, HUMAN, catalogMap().get("fixture.aftermath.supported")!, "hand");
    expect(s.engine["aftermathLegal"](HUMAN, won, c)).toBe(true); expect(s.engine["aftermathLegal"](HUMAN, participant, c)).toBe(false); expect(c.won).toBe(false);
    s.engine.state.resolutionQueue = [c.id]; s.engine.state.cursor = 0; s.engine["openAftermath"](); must(play(s.engine, HUMAN, "aftermath:" + won.id)); expect(factionOf(s.engine, HUMAN).influenceRating).toBe(51); expect(c.won).toBe(false);
  });
  it("In Chaos Uncertainty requires two Shadow Marks and affects other players", () => { const s = turnRuleSetup("owner:684"); s.ambassador.marks.shadow = 1; expect(chooseAction(s.engine, HUMAN, "play:" + s.subject.id).ok).toBe(false); const fresh = turnRuleSetup("owner:684"); beginTurnRule(fresh); fresh.engine.state.phase = "resolution"; const c = conflictFor(fresh.engine, fresh.ambassador.id); c.status = "resolved"; c.won = false; c.initiatorSeat = NARN; const won = injectCard(fresh.engine, NARN, catalogMap().get("fixture.aftermath.won")!, "hand"); expect(fresh.engine["aftermathLegal"](NARN, won, c)).toBe(true); });
  it("News blocks declarations, generated conflicts and itself next turn, then releases them", () => {
    const s = turnRuleSetup("owner:993"); beginTurnRule(s); s.engine.state.turn++; const news = injectCard(s.engine, HUMAN, s.definition, "hand"); expect(chooseAction(s.engine, HUMAN, "play:" + news.id).ok).toBe(false);
    expect(() => s.engine["resolveDeclare"](HUMAN, "declare-war")).toThrow("No conflicts"); expect(() => s.engine["applyOps"](HUMAN, s.subject, [{ op: "generateConflict", conflictType: "intrigue" }], [])).toThrow("No conflicts");
    s.engine.state.turn++; expect(() => s.engine["addConflict"](ruleConflict(s))).not.toThrow();
  });
  it("Block Progress / Attack the Underlings retains the mark purge on a won conflict", () => {
    const s = turnRuleSetup("owner:147"); beginTurnRule(s); const definition = OWNER_POOL.find(card => card.id === "owner:109")!, source = injectCard(s.engine, HUMAN, definition, "support"), target = s.engine.state.instances[factionOf(s.engine, NARN).ambassadorInstanceId!]; target.marks.shadow = 1;
    const before = factionOf(s.engine, HUMAN).influenceRating; s.engine["applyOps"](HUMAN, source, getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.conflict!.onWin!, [target.id]);
    expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before); expect(target.marks.shadow).toBe(0);
  });
  it("Avert Incident does not reverse an increase from before it was played", () => { const s = turnRuleSetup("owner:112"); s.engine.state.tensions["Narn->Human"] = 4; beginTurnRule(s); expect(s.engine.state.tensions["Narn->Human"]).toBe(4); s.engine["setTension"]("Narn->Human", 5); expect(s.engine.state.tensions["Narn->Human"]).toBe(4); });
  it("In Chaos Uncertainty retains selected conflict type and participant side restrictions", () => {
    const s = turnRuleSetup("owner:684"); beginTurnRule(s); s.engine.state.phase = "resolution"; const c = conflictFor(s.engine, s.ambassador.id); c.status = "resolved"; c.won = false; c.selectedFilter = { type: "military", won: true };
    const card = injectCard(s.engine, HUMAN, catalogMap().get("fixture.aftermath.destined")!, "hand"); expect(s.engine["aftermathLegal"](HUMAN, card, c)).toBe(false); c.selectedFilter.type = "diplomacy"; expect(s.engine["aftermathLegal"](HUMAN, card, c)).toBe(true); c.status = "canceled"; expect(s.engine["aftermathLegal"](HUMAN, card, c)).toBe(false);
  });
  it("News keeps declaration menus and generated-ability menus legal next turn", () => {
    const s = turnRuleSetup("owner:993"); beginTurnRule(s); s.engine.state.turn++; s.engine.state.phase = "conflict"; s.engine.state.cursor = 0; s.engine["promptConflict"]();
    expect(s.engine.state.pending?.options.some(option => option.id.startsWith("declare:"))).toBe(false);
  });

  it("In Chaos Uncertainty preserves faction-target scope while enabling an otherwise legal foreign participant aftermath", () => {
    const s = turnRuleSetup("owner:684"); beginTurnRule(s); s.engine.state.phase = "resolution"; const c = conflictFor(s.engine, s.ambassador.id); c.status = "resolved"; c.won = false;
    const factionOnly = injectCard(s.engine, NARN, catalogMap().get("fixture.aftermath.won")!, "hand"); expect(s.engine["aftermathLegal"](NARN, factionOnly, c)).toBe(false);
    const card = injectCard(s.engine, NARN, catalogMap().get("fixture.aftermath.supported")!, "hand"), target = s.engine.state.instances[factionOf(s.engine, NARN).ambassadorInstanceId!];
    c.commitments.push({ instanceId: target.id, seatId: NARN, sideSeat: HUMAN, role: "support", sourceAbility: "diplomacy", asAbility: "diplomacy" }); expect(s.engine["aftermathLegal"](NARN, card, c)).toBe(true);
  });

});
