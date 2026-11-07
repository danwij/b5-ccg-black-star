import { describe, expect, it } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { reverseScoped } from "./scoped-event-fixtures";
import { variableIds, variableCard, variableSetup, variableRating, beginVariable, useVariable, probeVariable } from "./variable-influence-fixtures";
describe("Variable influence payments / R1 costs, healing and R2 Miagi", () => {
  it.each(variableIds)("%s paid legal outcome", id => { probeVariable(variableCard(id)); });
  it.each(variableIds)("%s unpaid payment continuation survives JSON restore", id => {
    const s = variableSetup(id); beginVariable(s); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(s.subject.rotated).toBe(false);
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); const cost = id === "owner:390" ? "7" : "2";
    must(play(s.engine, HUMAN, cost)); const { receipts, ...first } = s.engine.snapshot(); s.engine.restore(snapshot); must(play(s.engine, HUMAN, cost)); const { receipts: ignored, ...second } = s.engine.snapshot(); expect(second).toEqual(first);
  });
  it.each(variableIds)("%s rejects reduced affordability before effects", id => {
    const s = variableSetup(id); beginVariable(s); factionOf(s.engine, HUMAN).appliedInfluence = 40;
    expect(play(s.engine, HUMAN, "2").ok).toBe(false); expect(s.engine.state.instances[s.subject.id].rotated).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(40);
  });
  it.each(variableIds)("%s saved source/recipient generation is checked", id => {
    const s = variableSetup(id); beginVariable(s); s.target.entryGeneration++;
    expect(play(s.engine, HUMAN, "2").ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it.each(variableIds)("%s zero payment is a real legal choice", id => { const s = variableSetup(id); beginVariable(s); must(play(s.engine, HUMAN, "0")); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); });
  it("Emergency Repairs targets only your fleets, permits rotated fleets, and repairs without rotating them", () => {
    const s = variableSetup("owner:443"); const other = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support"); injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.cruiser")!, "support");
    must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id)); expect(s.engine.state.pending?.options.some(option => option.id === other.id)).toBe(false); must(play(s.engine, HUMAN, s.target.id));
    must(play(s.engine, HUMAN, "2")); expect(s.target.rotated).toBe(false); expect(s.target.normalDamage).toBe(2);
    const next = variableSetup("owner:443"); next.target.rotated = true; useVariable(next); expect(next.target.normalDamage).toBe(1); expect(next.target.rotated).toBe(true);
  });
  it("Emergency Repairs restricts payments to whole repairs and currently available damage", () => {
    const s = variableSetup("owner:443"); beginVariable(s); expect(s.engine.state.pending?.options.map(option => option.id)).toEqual(["0", "2", "4", "6"]);
    s.target.normalDamage = 1; expect(play(s.engine, HUMAN, "4").ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("Rapid Recovery heals normal damage only and cannot target neutralized or healing-blocked characters", () => {
    const s = variableSetup("owner:1205"); s.target.neutralized = true; must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id)); expect(s.engine.state.pending?.options.some(option => option.id === s.target.id)).toBe(false);
    const next = variableSetup("owner:1205"); next.target.cannotHealUntilTurn = next.engine.state.turn; must(chooseAction(next.engine, HUMAN, "play:" + next.subject.id)); expect(next.engine.state.pending?.options.some(option => option.id === next.target.id)).toBe(false);
  });
  it("Rapid Recovery heals rotated characters without readying them", () => { const s = variableSetup("owner:1205"); s.target.rotated = true; useVariable(s); expect(s.target.normalDamage).toBe(1); expect(s.target.rotated).toBe(true); });
  it("Lilian removes severe damage in completed groups of three without unneutralizing", () => {
    const s = variableSetup("owner:390"); useVariable(s, 8); expect(s.target.severeDamage).toBe(1); expect(s.target.neutralized).toBe(true); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(8);
  });
  it.each(["rotated", "neutralized", "blanked", "departed"])("Lilian rejects %s source", state => {
    const s = variableSetup("owner:390"); if (state === "rotated") s.subject.rotated = true; if (state === "neutralized") s.subject.neutralized = true; if (state === "blanked") s.subject.suppressed = true; if (state === "departed") s.subject.zone = "discard";
    expect(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id).ok).toBe(false);
  });
  it("Miagi may boost while rotated and boost again after a later penalty", () => {
    const s = variableSetup("owner:899"); s.subject.rotated = true; const before = variableRating(s, "diplomacy"); useVariable(s, (10 - before) * 2); expect(variableRating(s, "diplomacy")).toBe(10);
    s.subject.continuous.push({ sourceId: s.subject.id, ability: "diplomacy", amount: -3, until: "endOfTurn", createsPsi: false }); useVariable(s, 6); expect(variableRating(s, "diplomacy")).toBe(10); expect(s.subject.rotated).toBe(true);
  });
  it("Miagi offers only complete payments up to current Diplomacy ten", () => { const s = variableSetup("owner:899"); beginVariable(s); const options = s.engine.state.pending!.options.map(option => Number(option.id)); expect(options.every(value => value % 2 === 0)).toBe(true); expect(Math.max(...options)).toBe((10 - variableRating(s, "diplomacy")) * 2); });
  it("Seduction stops at one, does not create Intrigue from zero, and later bonuses add normally", () => {
    const s = variableSetup("owner:1310"); useVariable(s, 20); expect(variableRating(s, "intrigue")).toBe(1); s.target.continuous.push({ sourceId: s.target.id, ability: "intrigue", amount: 2, until: "endOfTurn", createsPsi: false }); expect(variableRating(s, "intrigue")).toBe(3);
    const next = variableSetup("owner:1310"); next.target.printedDelta.intrigue = -30; useVariable(next, 5); expect(variableRating(next, "intrigue")).toBe(0);
  });
  it.each(["owner:443", "owner:1205", "owner:1310"])("%s reversal restores direct effects and refunds effect-text payment", id => {
    const s = variableSetup(id); const before = variableRating(s, "intrigue"); useVariable(s); const cost = factionOf(s.engine, HUMAN).appliedInfluence; reverseScoped(s);
    expect(cost).toBeGreaterThan(0); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); if (id === "owner:1310") expect(variableRating(s, "intrigue")).toBe(before); else expect(s.target.normalDamage).toBe(3);
  });
  it.each(["owner:443", "owner:1205", "owner:1310"])("%s reversal cannot affect a new recipient entry", id => {
    const s = variableSetup(id); useVariable(s); s.target.entryGeneration++; s.target.normalDamage = 0; s.target.continuous = []; reverseScoped(s); expect(s.target.normalDamage).toBe(0);
  });
  it.each(["owner:1310", "owner:899"])("%s EOT grant survives source blanking and then expires", id => {
    const s = variableSetup(id); const before = variableRating(s, id === "owner:899" ? "diplomacy" : "intrigue"); useVariable(s); s.subject.suppressed = true;
    (s.engine as unknown as { expireEndOfTurn(): void }).expireEndOfTurn(); expect(variableRating(s, id === "owner:899" ? "diplomacy" : "intrigue")).toBe(before);
  });
  it("Sandra's event-on-self discount applies to chosen effect cost and reversal sees actual cost", () => {
    const s = variableSetup("owner:1205", OWNER_POOL.find(card => card.name === "Sandra Hiroshi")!); s.target.controllerSeat = HUMAN; useVariable(s, 3); expect(s.target.normalDamage).toBe(0); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(s.engine.state.eventPlays.at(-1)?.influencePaid).toBe(0);
  });
  it("Catastrophic Damage caps Emergency Repairs, shares the turn allowance, and reversal restores it", () => {
    const aftermath = OWNER_POOL.find(card => card.name === "Catastrophic Damage")!;
    const s = variableSetup("owner:443", aftermath); beginVariable(s); expect(s.engine.state.pending?.options.map(option => option.id)).toEqual(["0", "2"]);
    must(play(s.engine, HUMAN, "2")); expect(s.target.normalDamageRemovedThisTurn).toBe(1); reverseScoped(s); expect(s.target.normalDamageRemovedThisTurn).toBe(0); expect(s.target.normalDamage).toBe(3);
  });
  it("Nowhere But Down blocks Miagi's increase while healing still removes damage", () => {
    const aftermath = OWNER_POOL.find(card => card.name === "Nowhere But Down")!;
    const s = variableSetup("owner:899", aftermath); const before = variableRating(s, "diplomacy"); useVariable(s); expect(variableRating(s, "diplomacy")).toBe(before); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(4);
    const next = variableSetup("owner:1205", aftermath); useVariable(next); expect(next.target.normalDamage).toBe(1);
  });
  it("Lilian can remove every severe token without unneutralizing the recipient", () => { const s = variableSetup("owner:390"); useVariable(s, 9); expect(s.target.severeDamage).toBe(0); expect(s.target.neutralized).toBe(true); });
  it.each(["owner:443", "owner:1205", "owner:1310", "owner:390", "owner:899"])("%s rejects departure during saved payment", id => {
    const s = variableSetup(id); beginVariable(s); s.target.zone = "discard"; expect(play(s.engine, HUMAN, "2").ok).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("A variable payment can consume both ordinary and temporary allowance", () => {
    const s = variableSetup("owner:390"); factionOf(s.engine, HUMAN).appliedInfluence = 39; factionOf(s.engine, HUMAN).temporaryInfluence = 5; useVariable(s, 6);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(40); expect(factionOf(s.engine, HUMAN).temporaryInfluence).toBe(0); expect(s.target.severeDamage).toBe(1);
  });
  it("Reversal refunds the actual mix of ordinary and temporary effect-text payment", () => {
    const s = variableSetup("owner:443"); factionOf(s.engine, HUMAN).appliedInfluence = 39; factionOf(s.engine, HUMAN).temporaryInfluence = 3;
    useVariable(s, 4); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(40); expect(factionOf(s.engine, HUMAN).temporaryInfluence).toBe(0);
    reverseScoped(s); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(39); expect(factionOf(s.engine, HUMAN).temporaryInfluence).toBe(3);
    expect(factionOf(s.engine, NARN).appliedInfluence).toBe(4);
  });
  it("Refund is independent of a recipient's new entry", () => {
    const s = variableSetup("owner:1205"); useVariable(s, 2); s.target.entryGeneration++; s.target.normalDamage = 0; reverseScoped(s);
    expect(s.target.normalDamage).toBe(0); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("Refund is independent of a departed recipient", () => {
    const s = variableSetup("owner:1205"); useVariable(s, 2); s.target.zone = "discard"; reverseScoped(s);
    expect(s.target.zone).toBe("discard"); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("Sandra's discount never creates a refund larger than the actual payment", () => {
    const s = variableSetup("owner:1205", OWNER_POOL.find(card => card.name === "Sandra Hiroshi")!); s.target.controllerSeat = HUMAN;
    factionOf(s.engine, HUMAN).appliedInfluence = 5; useVariable(s, 3); reverseScoped(s);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(5); expect(factionOf(s.engine, HUMAN).temporaryInfluence).toBe(0);
  });
  it("An expired turn's payment cannot recreate temporary influence", () => {
    const s = variableSetup("owner:1205"); factionOf(s.engine, HUMAN).appliedInfluence = 40; factionOf(s.engine, HUMAN).temporaryInfluence = 2;
    useVariable(s, 2); const op = s.engine.state.operations.find(entry => entry.kind === "effectTextApplication")!;
    s.engine.state.turn++; factionOf(s.engine, HUMAN).appliedInfluence = 0; s.engine["reverseBenefit"](op);
    expect(factionOf(s.engine, HUMAN).temporaryInfluence).toBe(0); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("Orange-bubble event payment remains spent when its direct effects reverse", () => {
    const s = variableSetup("owner:1205"); const event = OWNER_POOL.find(card => card.id === "owner:333")!;
    const source = injectCard(s.engine, HUMAN, event, "hand"); factionOf(s.engine, NARN).ambassadorInstanceId = s.target.id;
    must(chooseAction(s.engine, HUMAN, "play:" + source.id)); must(play(s.engine, HUMAN, s.target.id)); reverseScoped({ engine: s.engine, definition: event });
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(1);
  });
});
