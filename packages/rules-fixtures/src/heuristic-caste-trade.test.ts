import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HeuristicAgent, currentAbility, type Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, startAction, factionOf, must } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor } from "./passive-wave-fixtures";

const definition = (name: string) => [...catalogMap().values()].find(c => c.name === name)!;
function setup(name: string) {
  const engine = startAction(), seat = factionOf(engine, HUMAN);
  seat.influenceRating = 30; seat.appliedInfluence = 0; factionOf(engine, NARN).influenceRating = 40;
  const subject = injectCard(engine, HUMAN, definition(name), "hand");
  const host = engine.state.instances[seat.ambassadorInstanceId!];
  return { engine, seat, subject, host };
}
function request(engine: Engine) {
  engine.state.phase = "action"; engine.state.passMarks = [];
  engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN); engine["promptAction"](false);
  const observation = engine.project(HUMAN);
  return { observation, decision: observation.pending!.decision!, rememberedEvents: [], budget: { maxSteps: 1, deadlineMs: 1000 } };
}
const agent = (engine: Engine) => new HeuristicAgent(engine["deps"].catalog.values());
function score(engine: Engine, id: string) { return agent(engine).rank(request(engine)).find(o => o.id === id)!; }
function quote(engine: Engine, id: string) { return request(engine).decision.options.find(o => o.id === id)!.boardDevelopment!; }
function stat(engine: Engine, id: string, ability: "diplomacy" | "intrigue" | "leadership") {
  const card = engine.state.instances[id]; return currentAbility(engine.state, card, engine["def"](card), ability, engine["deps"].catalog);
}

describe("caste aura and faction ability trade policy", () => {
  it("quotes Warrior Caste's native benefits, costs and penalties without mutating state", async () => {
    const { engine, subject, host, seat } = setup("Warrior Caste");
    host.definitionId = definition("Neroon").id; seat.race = "Minbari";
    const religious = injectCard(engine, HUMAN, definition("Delenn"), "support");
    const id = `sponsor:${subject.id}`, input = request(engine), before = JSON.stringify(engine.snapshot());
    const q = input.decision.options.find(o => o.id === id)!.boardDevelopment!;
    expect(q.unrest).toBe(1); expect(q.influenceCost).toBeGreaterThan(0);
    expect(q.abilityChanges.some(c => c.targetRef === host.id && c.ability === "intrigue" && c.amount === 1)).toBe(true);
    expect(q.abilityChanges.some(c => c.targetRef === religious.id && c.amount < 0)).toBe(true);
    engine.project(HUMAN); expect(JSON.stringify(engine.snapshot())).toBe(before);
    const old = stat(engine, host.id, "intrigue"), unrest = seat.unrest;
    const prior = q.abilityChanges.map(change => currentAbility(engine.state, engine.state.instances[change.targetRef], engine["def"](engine.state.instances[change.targetRef]), change.ability, engine["deps"].catalog));
    // Execute through the normal action and sponsorship prompts, then compare native deltas.
    must(engine.apply(HUMAN, { matchId: engine.state.matchId, commandId: "caste", expectedVersion: engine.state.version, kind: "submitChoice", args: { decisionId: engine.state.pending!.decisionId, optionIds: [id] } }));
    for (let n = 0; n < 10 && subject.zone === "hand"; n++) {
      const obs = engine.project(HUMAN);
      must(engine.apply(HUMAN, (await agent(engine).decide({ ...input, observation: obs, decision: obs.pending!.decision! })).command));
    }
    expect(subject.zone).toBe("support"); expect(seat.unrest - unrest).toBe(q.unrest);
    q.abilityChanges.forEach((change, i) => expect(currentAbility(engine.state, engine.state.instances[change.targetRef], engine["def"](engine.state.instances[change.targetRef]), change.ability, engine["deps"].catalog) - prior[i]).toBe(change.amount));
    expect(stat(engine, host.id, "intrigue") - old).toBe(q.abilityChanges.find(c => c.targetRef === host.id && c.ability === "intrigue")!.amount);
  });
  it("prefers a developed Warrior board but declines a Religious board or no recipients", () => {
    const { engine, subject, host, seat } = setup("Warrior Caste"); seat.race = "Minbari";
    host.definitionId = definition("Neroon").id;
    for (const name of ["Coplann", "Deeron", "Hedronn"]) injectCard(engine, HUMAN, definition(name), "support");
    const id = `sponsor:${subject.id}`;
    expect(score(engine, id).score).toBeGreaterThan(0);
    host.definitionId = definition("Delenn").id;
    for (const c of Object.values(engine.state.instances)) if (c.controllerSeat === HUMAN && c.id !== host.id && c.id !== subject.id && c.zone === "support") c.zone = "discard";
    expect(score(engine, id).score).toBeLessThan(0);
    host.definitionId = definition("Jeffrey Sinclair").id;
    expect(score(engine, id).score).toBeLessThan(0);
  });
  it("plays Silver Tongue only to cross a committed reward margin and pays for every qualifying character", async () => {
    const { engine, subject, host, seat } = setup("Silver Tongue");
    const c = conflictFor(engine, host.id); c.commitments[0].role = "support"; c.rewardMargin = 1;
    c.automaticOpposition = stat(engine, host.id, "diplomacy");
    host.rotated = true;
    const id = `play:${subject.id}`, q = quote(engine, id);
    expect(q.conflicts[0]).toMatchObject({ beforeMargin: 0, afterMargin: 1 });
    expect(q.influenceCost).toBe(engine["eventInfluenceCost"](HUMAN, subject, null));
    const before = new Map(q.abilityChanges.map(change => [`${change.targetRef}:${change.ability}`, currentAbility(engine.state, engine.state.instances[change.targetRef], engine["def"](engine.state.instances[change.targetRef]), change.ability, engine["deps"].catalog)]));
    const input = request(engine); input.decision.options = input.decision.options.filter(o => o.id === id || o.id === "pass");
    expect((await agent(engine).decide(input)).command.args.optionIds).toEqual([id]);
    const applied = seat.appliedInfluence; must(engine.apply(HUMAN, (await agent(engine).decide(input)).command));
    expect(seat.appliedInfluence - applied).toBe(q.influenceCost);
    for (const change of q.abilityChanges) expect(currentAbility(engine.state, engine.state.instances[change.targetRef], engine["def"](engine.state.instances[change.targetRef]), change.ability, engine["deps"].catalog) - before.get(`${change.targetRef}:${change.ability}`)!).toBe(change.amount);
    c.automaticOpposition = 0;
    const next = injectCard(engine, HUMAN, definition("Silver Tongue"), "hand");
    expect(score(engine, `play:${next.id}`).score).toBeLessThan(0);
  });
  it("counts lost Intrigue rewards, blocked increases and neutralization risk", () => {
    const { engine, subject, host } = setup("Silver Tongue");
    const c = conflictFor(engine, host.id, "intrigue"); c.commitments[0].role = "support"; c.rewardMargin = 1;
    c.automaticOpposition = stat(engine, host.id, "intrigue") - 1;
    expect(score(engine, `play:${subject.id}`).factors!.lostReward).toBeLessThan(0);
    const block = injectCard(engine, HUMAN, definition("Nowhere But Down"), "support"); block.attachedTo = host.id;
    expect(quote(engine, `play:${subject.id}`).abilityChanges.some(c => c.targetRef === host.id && c.ability === "diplomacy" && c.amount > 0)).toBe(false);
    const ownDefinition = engine["def"](host);
    engine["deps"].catalog = new Map(engine["deps"].catalog);
    engine["deps"].catalog.set(ownDefinition.id, { ...ownDefinition, printedAbilities: { diplomacy: 0, intrigue: 4, leadership: 0, psi: 0 } });
    host.normalDamage = 3;
    expect(quote(engine, `play:${subject.id}`).neutralizationRisk).toBeGreaterThan(0);
    expect(score(engine, `play:${subject.id}`).score).toBe(-1000);
  });
  it("withholds quotes on concealed boards and never consults hidden deck order", () => {
    const { engine, subject } = setup("Silver Tongue"), id = `play:${subject.id}`;
    const q = quote(engine, id); engine.state.deckOrder[HUMAN].reverse(); expect(quote(engine, id)).toEqual(q);
    injectCard(engine, NARN, definition("Warrior Caste"), "support").faceDown = true;
    expect(quote(engine, id)).toBeUndefined();
  });
});
