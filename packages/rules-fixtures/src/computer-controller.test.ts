import { describe, expect, it } from "vitest";
import { LegalPassAgent, LegalRandomAgent, ScriptedController, decisionCommand, runSeatAgents } from "@b5/engine-kernel";
import type { DecisionAgent, LegalDecisionDescription } from "@b5/rules-api";
import { HUMAN, NARN, command, must, startAction } from "./helpers";

const budget = { maxSteps: 1, deadlineMs: 1000 };

function input(min: number, max: number, options = ["a", "b", "c"]) {
  const observation = startAction().project(HUMAN);
  const decision: LegalDecisionDescription = { decisionId: "test", chooserSeat: HUMAN, kind: "list", optional: min === 0, prompt: "Choose", min, max, options: options.map(id => ({ id, label: id })) };
  observation.pending = { ...observation.pending!, decisionId: "test", decision };
  return { observation, decision, rememberedEvents: [], budget };
}

describe("computer controller foundation", () => {
  it("answers mandatory multi-card choices without inventing pass", async () => {
    const result = await new LegalPassAgent().decide(input(2, 3));
    expect(result.command.args.optionIds).toEqual(["a", "b"]);
  });

  it("permits an empty optional subset and an empty mandatory zero-choice", async () => {
    expect((await new LegalPassAgent().decide(input(0, 3))).command.args.optionIds).toEqual([]);
    const request = input(0, 0, []);
    request.decision.optional = false;
    expect((await new LegalPassAgent().decide(request)).command.args.optionIds).toEqual([]);
  });

  it("passes ordinary actions even when the decision is mandatory", async () => {
    expect((await new LegalPassAgent().decide(input(1, 1, ["a", "pass"]))).command.args.optionIds).toEqual(["pass"]);
  });

  it("supports explicit ordered scripted selections", async () => {
    expect((await new ScriptedController([["c", "a"]]).decide(input(2, 2))).command.args.optionIds).toEqual(["c", "a"]);
  });

  it("reproduces random choices and never repeats an option in a subset", async () => {
    const request = input(2, 3), a = new LegalRandomAgent(42), b = new LegalRandomAgent(42);
    for (let i = 0; i < 20; i++) {
      const result = await a.decide(request);
      expect(result).toEqual(await b.decide(request));
      const ids = result.command.args.optionIds as string[];
      expect(ids.length).toBeGreaterThanOrEqual(2);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("rejects decisions belonging to another seat", async () => {
    const request = input(1, 1);
    request.decision.chooserSeat = NARN;
    await expect(new LegalRandomAgent().decide(request)).rejects.toThrow("authorized");
  });

  it("reports no pending decision separately from game completion", async () => {
    const engine = startAction();
    engine.state.pending = null;
    expect(await runSeatAgents(engine, {}, budget)).toMatchObject({ reason: "no-pending-decision", decisions: 0 });
  });

  it("rejects duplicate selections before they reach the engine", async () => {
    const engine = startAction();
    const before = engine.snapshot();
    const agent: DecisionAgent = { agentType: "bad", agentVersion: "1", async decide({ observation }) { return decisionCommand(observation, ["pass", "pass"]); } };
    await expect(runSeatAgents(engine, { [HUMAN]: agent }, budget, 1)).rejects.toThrow("invalid selection");
    expect(engine.snapshot()).toEqual(before);
  });

  it("discards stale answers without applying them to a new decision", async () => {
    const engine = startAction();
    const agent: DecisionAgent = { agentType: "late", agentVersion: "1", async decide({ observation }) {
      must(command(engine, HUMAN, "submitChoice", { decisionId: observation.pending!.decisionId, optionIds: ["pass"] }));
      return decisionCommand(observation, "pass");
    } };
    await expect(runSeatAgents(engine, { [HUMAN]: agent }, budget, 1)).rejects.toThrow("Stale");
    expect(engine.state.pending?.chooserSeat).toBe(NARN);
  });

  it("bounds a hanging asynchronous policy without changing the match", async () => {
    const engine = startAction(), before = engine.snapshot();
    const agent: DecisionAgent = { agentType: "hung", agentVersion: "1", decide: () => new Promise(() => {}) };
    await expect(runSeatAgents(engine, { [HUMAN]: agent }, { ...budget, deadlineMs: 10 }, 1)).rejects.toThrow("deadline");
    expect(engine.snapshot()).toEqual(before);
  });

  it("isolates the projection from a policy mutating its input", async () => {
    const engine = startAction();
    const influence = engine.project(HUMAN).factions[0].influenceRating;
    const agent: DecisionAgent = { agentType: "mutating", agentVersion: "1", async decide({ observation }) {
      observation.factions[0].influenceRating = 999;
      observation.hand.length = 0;
      return decisionCommand(observation, "pass");
    } };
    expect(await runSeatAgents(engine, { [HUMAN]: agent }, budget, 1)).toMatchObject({ decisions: 1 });
    expect(engine.project(HUMAN).factions[0].influenceRating).toBe(influence);
    expect(engine.project(HUMAN).hand.length).toBeGreaterThan(0);
  });

  it("makes the same decision when unavailable opponent cards change", async () => {
    const a = startAction(), b = startAction();
    const hidden = Object.values(b.state.instances).find(card => card.ownerSeat === NARN && card.zone === "hand")!;
    hidden.definitionId = "fixture.event.power";
    const av = a.project(HUMAN), bv = b.project(HUMAN);
    expect(bv).toEqual(av);
    const request = (observation: typeof av) => ({ observation, decision: observation.pending!.decision, rememberedEvents: [], budget });
    expect(await new LegalRandomAgent(9).decide(request(av))).toEqual(await new LegalRandomAgent(9).decide(request(bv)));
  });

  it("keeps complete controller inputs and settled state identical with the fast transport", async () => {
    const slow = startAction(), fast = startAction();
    fast.restore(slow.snapshot());
    const capture = async (engine: typeof slow, optimized: boolean) => {
      const inputs: unknown[] = []; let projections = 0;
      const policy = new LegalPassAgent();
      const agent: DecisionAgent = { agentType: "capture", agentVersion: "1", async decide(input) {
        inputs.push(structuredClone(input)); return policy.decide(input);
      } };
      const port = { get state() { return engine.state; }, apply: engine.apply.bind(engine),
        project: (seat: string) => { projections++; return engine.project(seat); },
        ...(optimized ? { decisionStamp: engine.decisionStamp.bind(engine), projectEvents: engine.projectEvents.bind(engine) } : {}),
      };
      const report = await runSeatAgents(port, { [HUMAN]: agent, [NARN]: agent }, budget, 24);
      return { inputs, projections, report, snapshot: engine.snapshot() };
    };
    const baseline = await capture(slow, false), optimized = await capture(fast, true);
    expect(optimized.inputs).toEqual(baseline.inputs);
    expect(optimized.snapshot).toEqual(baseline.snapshot);
    expect(optimized.report).toEqual(baseline.report);
    expect(baseline.projections).toBe(72);
    expect(optimized.projections).toBe(24);
  });

  it("filters the fast event history exactly like each recipient's full view", () => {
    const engine = startAction();
    for (const seatId of [HUMAN, NARN]) engine.state.events.push({ ...engine.state.events[0], seatId, data: { visibility: "chooser", message: "private" } });
    for (const seat of [HUMAN, NARN, "spectator"]) {
      expect(engine.projectEvents(seat)).toEqual(engine.project(seat).log);
      expect(engine.projectEvents(seat).filter(event => event.data?.visibility === "chooser").every(event => event.seatId === seat)).toBe(true);
    }
  });

  it("drives the mandatory victory checkpoint and reports actual completion", async () => {
    const engine = startAction();
    engine.state.factions.find(faction => faction.seatId === HUMAN)!.influenceRating = 20;
    const agents = { [HUMAN]: new LegalPassAgent(), [NARN]: new LegalPassAgent() };
    const report = await runSeatAgents(engine, agents, budget, 30);
    expect(report.reason).toBe("finished");
    expect(engine.state.status).toBe("finished");
  });
});
