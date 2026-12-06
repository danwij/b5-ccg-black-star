import { appendFileSync } from "node:fs";
import { catalogMap } from "@b5/card-catalog";
import { TurnPlanningAgent, type Engine } from "@b5/engine-kernel";
import { expect, it, vi } from "vitest";
import { loadRustMatchAuthority } from "./rust-match-authority";
import { createPracticeEngine } from "./practice-decks";

const addon = process.env.B5_RUST_KERNEL_ADDON;
const DECISIONS = Number(process.env.B5_PLANNER_DECISIONS ?? 60);

const ms = (since: bigint) => Number(process.hrtime.bigint() - since) / 1e6;
// TypeScript's canonical string keeps keys whose value is undefined; Rust JSON has none to keep.
const defined = (key: string) => key.replace(/"[A-Za-z0-9_]+":undefined,?/g, "").replace(/,([}]])/g, "$1");
const comparable = (plan: any) => !plan ? null : {
  declaration: plan.declaration ?? null, score: plan.score, winning: !!plan.winning, complete: plan.complete,
  certifiedPrefix: !!plan.certifiedPrefix, boundary: plan.continuationBoundary ?? null, expansions: plan.expansions,
  steps: plan.steps.map((step: any) => ({ ...step, expectedBoard: defined(step.expectedBoard), expectedRules: defined(step.expectedRules) })), supporters: plan.supporters, sponsorships: plan.sponsorships,
};

const others = ["narn-war", "centauri-shadows", "non-aligned-coalition", "psi-corps-control", "drakh-pawns", "human-home-politics", "centauri-home-intrigue", "narn-home-peace"];
const games = others.flatMap(other => [11, 12, 13].map(seed => ["minbari-fleets", other, seed] as [string, string, number]));

it.skipIf(!addon).each(games)(
  "decides like the TypeScript turn planner (%s v %s, seed %i)", async (a, b, seed) => {
    const authority = loadRustMatchAuthority(addon!);
    const engine = createPracticeEngine(a, b, "A", seed).engine as Engine;
    const agents = new Map<string, TurnPlanningAgent>();
    const timings: Array<{ ts: number; rust: number; searched: boolean }> = [];
    const paths: Record<string, number> = {}, unsupported: Record<string, number> = {};
    let decided = 0, plans = 0, compared = 0, excluded = 0, stopped = "";
    for (; decided < DECISIONS && engine.state.pending && engine.state.status === "playing"; decided++) {
      const seat = engine.state.pending.chooserSeat;
      let agent = agents.get(seat);
      if (!agent) agents.set(seat, agent = new TurnPlanningAgent(catalogMap().values()));
      const observation = engine.project(seat);
      let planningState: ReturnType<typeof authority.capture>;
      try { planningState = authority.capture(engine.state, seat); } catch (error) { stopped = String(error); break; }
      const budget = { maxSteps: 192, deadlineMs: 1000 };
      const revisions = agent.inspectPlan().revisions;
      const clock = vi.spyOn(performance, "now").mockReturnValue(0);
      let started = process.hrtime.bigint();
      const expected = await agent.decide(structuredClone({ observation, planningState,
        decision: observation.pending?.decision ?? null, rememberedEvents: observation.log, budget }));
      const tsMs = ms(started);
      clock.mockRestore();
      started = process.hrtime.bigint();
      const actual = await authority.decide(engine, seat, { ...budget, untimed: true });
      const rustMs = ms(started);
      const inspected = agent.inspectPlan();
      const where = `decision ${decided} turn ${observation.turn} ${observation.pending?.decision?.kind} ${seat}`;
      for (const [name, count] of Object.entries((actual.diagnostics as any)?.unsupported ?? {}))
        if (inspected.revisions > revisions) unsupported[name] = (unsupported[name] ?? 0) + (count as number);
      // A branch Rust pruned at an untranslated engine path makes a different search. It is
      // counted, not compared, and both planners start over so later steps stay comparable.
      const pruned = inspected.revisions > revisions && Object.keys((actual.diagnostics as any)?.unsupported ?? {}).length > 0;
      if (pruned) {
        excluded++;
        agents.clear();
        authority.release(engine);
      } else {
        expect({ where, kind: actual.command.kind, args: actual.command.args, path: actual.path })
          .toEqual({ where, kind: expected.command.kind, args: expected.command.args, path: inspected.lastDecision!.path });
        expect({ where, plan: comparable(actual.plan) }).toEqual({ where, plan: comparable(inspected.plan) });
        compared++;
      }
      paths[actual.path] = (paths[actual.path] ?? 0) + 1;
      if (inspected.plan) plans++;
      timings.push({ ts: tsMs, rust: rustMs, searched: inspected.revisions > revisions });
      const result = authority(engine, seat, { ...expected.command, commandId: `parity-${decided}`, matchId: engine.state.matchId });
      if (!result.ok) { stopped = result.error?.message ?? "rejected"; break; }
    }
    const summary = (rows: typeof timings) => {
      const sorted = (key: "ts" | "rust") => rows.map(r => r[key]).sort((x, y) => x - y);
      const of = (v: number[]) => v.length ? { p50: +v[v.length >> 1].toFixed(1), mean: +(v.reduce((x, y) => x + y) / v.length).toFixed(1), max: +v[v.length - 1].toFixed(1) } : null;
      return { count: rows.length, ts: of(sorted("ts")), rust: of(sorted("rust")) };
    };
    const report = { pair: `${a}-${b}-${seed}`, decided, compared, excluded, plans, stopped, paths, unsupported,
      searched: summary(timings.filter(t => t.searched)), other: summary(timings.filter(t => !t.searched)) };
    console.log(JSON.stringify(report));
    if (process.env.B5_PLANNER_OUT) appendFileSync(process.env.B5_PLANNER_OUT, JSON.stringify(report) + "\n");
  }, 900_000);
