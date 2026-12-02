import { cloneMatchData } from "./clone-match-data";
import {monitoredControllerChoice,monitoredNegotiationReply} from "./monitored-controller";
import type { AgentDecision, DecisionAgent, DecisionBudget, LegalDecisionDescription, MatchCommand, PublicEvent, SeatObservation } from "@b5/rules-api";

export type AgentInput = Parameters<DecisionAgent["decide"]>[0];

function currentDecision(input: AgentInput): LegalDecisionDescription {
  const decision = input.observation.pending?.decision;
  if (!decision || decision.chooserSeat !== input.observation.recipient || decision.decisionId !== input.decision?.decisionId) {
    throw new Error("No current authorized decision for this controller.");
  }
  if (decision.min < 0 || decision.max < decision.min || decision.min > decision.options.length) {
    throw new Error("Unsupported decision cardinality.");
  }
  return decision;
}

/** Deterministic safe selection; empty selections are valid only when min permits them. */
function fallbackOptions(decision: LegalDecisionDescription): string[] {
  const decline = decision.options.find(option => ["pass", "decline", "none", "abstain", "sustain:none"].includes(option.id));
  if (decline && decision.min <= 1 && decision.max >= 1) return [decline.id];
  return decision.options.slice(0, decision.min).map(option => option.id);
}

export class ScriptedController implements DecisionAgent {
  agentType = "scripted";
  agentVersion = "1.1.0";
  private index = 0;

  constructor(private readonly steps: readonly (string | readonly string[])[]) {}

  async decide(input: { observation: SeatObservation; decision: LegalDecisionDescription | null; rememberedEvents: readonly PublicEvent[]; budget: DecisionBudget }): Promise<AgentDecision> {
    return this.choose(input);
  }

  choose(input: AgentInput): AgentDecision {
    const decision = currentDecision(input);
    const option = this.steps[this.index] ?? fallbackOptions(decision);
    this.index += 1;
    return decisionCommand(input.observation, option);
  }
}

/** Declines optional windows and passes ordinary actions. Mandatory choices take the first legal option. */
export class LegalPassAgent implements DecisionAgent {
  agentType = "legal-pass";
  agentVersion = "1.1.0";

  async decide(input: { observation: SeatObservation; decision: LegalDecisionDescription | null; rememberedEvents: readonly PublicEvent[]; budget: DecisionBudget }): Promise<AgentDecision> {
    return this.choose(input);
  }

  choose(input: AgentInput): AgentDecision {
    const monitored=monitoredControllerChoice(input.observation)??monitoredNegotiationReply(input.observation);
    return monitored?{command:monitored}:decisionCommand(input.observation, fallbackOptions(currentDecision(input)));
  }
}

/** Smoke-test policy, not a strategic opponent. Its RNG is independent of match randomness. */
export class LegalRandomAgent implements DecisionAgent {
  agentType = "legal-random";
  agentVersion = "1.0.0";
  private seed: number;

  constructor(seed = 1) { this.seed = seed >>> 0; }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  async decide(input: AgentInput): Promise<AgentDecision> {
    return this.choose(input);
  }

  choose(input: AgentInput): AgentDecision {
    const monitored=monitoredControllerChoice(input.observation)??monitoredNegotiationReply(input.observation);
    if(monitored)return {command:monitored};
    const decision = currentDecision(input);
    const options = decision.options.map(option => option.id);
    for (let i = options.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [options[i], options[j]] = [options[j], options[i]];
    }
    const max = Math.min(decision.max, options.length);
    const count = decision.min + Math.floor(this.random() * (max - decision.min + 1));
    return decisionCommand(input.observation, options.slice(0, count));
  }
}

export function decisionCommand(observation: SeatObservation, optionId: string | readonly string[]): AgentDecision {
  const command: MatchCommand = {
    matchId: observation.manifest.manifestHash,
    commandId: `agent-${observation.version}-${optionId}`,
    expectedVersion: observation.version,
    kind: "submitChoice",
    args: { decisionId: observation.pending?.decisionId, optionIds: typeof optionId === "string" ? [optionId] : [...optionId] },
  };
  return { command };
}

export interface AgentRunReport {
  reason: "finished" | "decision-limit" | "no-pending-decision" | "human-decision";
  decisions: number;
  decisionKinds: Record<string, number>;
}

export type SeatAgentEngine = { state: { matchId: string; status: string; pending: { chooserSeat: string } | null; monitoredDeals?:Pick<import("@b5/rules-api").MonitoredDealState,"drafts"> }; apply: (seat: string, command: MatchCommand) => { ok: boolean; error?: { message: string } }; project: (seat: string) => SeatObservation; observeWithPlanningState?: (seat:string)=>{observation:SeatObservation;planningState:import("@b5/rules-api").PublicStateReconstruction}; decisionStamp?: () => { version: number; decisionId: string | undefined }; projectEvents?: (seat: string) => PublicEvent[]; exportPublicReconstruction?: (seat: string) => import("@b5/rules-api").PublicStateReconstruction; exportPlanningState?: (seat: string) => import("@b5/rules-api").PublicHealingExport | undefined };

/** The scheduler: projects, yields each controller input, validates and applies the answer. */
function* seatAgentRun(engine: SeatAgentEngine, agents: Record<string, DecisionAgent>, budget: DecisionBudget, limit: number): Generator<{ seat: string; agent: DecisionAgent; input: AgentInput }, AgentRunReport, AgentDecision> {
  if (!Number.isInteger(limit) || limit < 0 || !Number.isFinite(budget.deadlineMs) || budget.deadlineMs <= 0) throw new Error("Invalid controller run budget.");
  const memory: Record<string, PublicEvent[]> = {};
  const report: AgentRunReport = { reason: "decision-limit", decisions: 0, decisionKinds: {} };
  for (let step = 0; step < limit && engine.state.status !== "finished"; step += 1) {
    // Trusted scheduling may inspect recipient IDs, never feed private state to
    // the policy. Ordinary games without drafts incur no extra projections.
    let negotiated=false;
    if(engine.state.monitoredDeals?.drafts.length)for(const seat of Object.keys(agents)) {
      if(!engine.state.monitoredDeals.drafts.some(draft=>draft.audience.includes(seat)&&!draft.acceptedBy.includes(seat)))continue;
      const observation=cloneMatchData(engine.project(seat));
      const reply=monitoredNegotiationReply(observation);
      if(!reply)continue;
      const result=engine.apply(seat,{...reply,matchId:engine.state.matchId,commandId:`agent-monitored-${seat}-${observation.version}-${step}`});
      if(!result.ok)throw new Error(result.error?.message??"Controller monitored response was rejected.");
      report.decisions++;
      report.decisionKinds["monitored-negotiation"]=(report.decisionKinds["monitored-negotiation"]??0)+1;
      memory[seat]=cloneMatchData(engine.projectEvents?engine.projectEvents(seat):engine.project(seat).log);
      negotiated=true;break;
    }
    if(negotiated)continue;
    const pending = engine.state.pending;
    if (!pending) break;
    const seat = pending.chooserSeat;
    const agent = agents[seat];
    if (!agent) {report.reason="human-decision";break;}
    const observed=agent.agentType==="turn-planning"?engine.observeWithPlanningState?.(seat):undefined;
    const observation = observed?.observation??engine.project(seat);
    // Clone the authorized projection so even a faulty policy cannot mutate engine-owned values.
    const input = cloneMatchData({ observation, planningState: observed?.planningState??(agent.agentType === "turn-planning" ? engine.exportPublicReconstruction?.(seat) : undefined), simulation: agent.agentType === "native-planning" ? engine.exportPlanningState?.(seat) : undefined, decision: observation.pending?.decision ?? null, rememberedEvents: memory[seat] ?? [], budget });
    const started = performance.now();
    const choice=agent.agentType==="scripted"?undefined:monitoredControllerChoice(input.observation);
    const decision: AgentDecision = choice?{command:choice}:yield { seat, agent, input };
    if (performance.now() - started > budget.deadlineMs) throw new Error(`Controller deadline exceeded for ${seat}.`);
    const current = engine.decisionStamp?.() ?? (() => { const view = engine.project(seat); return { version: view.version, decisionId: view.pending?.decisionId }; })();
    if (current.version !== observation.version || current.decisionId !== observation.pending?.decisionId) throw new Error("Stale controller decision discarded.");
    if (decision.command.expectedVersion !== observation.version || decision.command.args.decisionId !== observation.pending?.decisionId) throw new Error("Controller returned a command for a different decision.");
    const schema = observation.pending?.decision;
    const ids = decision.command.args.optionIds;
    const freeEntry = decision.command.kind === "freeCharacterEntry" && schema?.kind === "action" &&
      typeof decision.command.args.actionId === "string" && observation.legalActions.some(action =>
        action.id === decision.command.args.actionId && action.id.startsWith("anytime-free:sponsor:"));
    const menuChoice = decision.command.kind === "submitChoice" && schema && Array.isArray(ids) &&
      ids.length >= schema.min && ids.length <= schema.max && new Set(ids).size === ids.length && ids.every(id => schema.options.some(option => option.id === id));
    if (!schema || !freeEntry && !menuChoice) throw new Error("Controller returned an invalid selection.");
    const result = engine.apply(seat, { ...decision.command, matchId: engine.state.matchId, commandId: `agent-${seat}-${observation.version}-${step}` });
    if (!result.ok) throw new Error(`Controller rejected at step ${step}, seat ${seat}, ${schema.kind}, options ${JSON.stringify(ids)}: ${result.error?.message ?? "Agent command failed."}`);
    report.decisions++;
    const kind = observation.pending!.decision!.kind;
    report.decisionKinds[kind] = (report.decisionKinds[kind] ?? 0) + 1;
    memory[seat] = cloneMatchData(engine.projectEvents ? engine.projectEvents(seat) : engine.project(seat).log);
  }
  report.reason = engine.state.status === "finished" ? "finished" : !engine.state.pending ? "no-pending-decision" : report.reason==="human-decision"?"human-decision":"decision-limit";
  return report;
}

export async function runSeatAgents(engine: SeatAgentEngine, agents: Record<string, DecisionAgent>, budget: DecisionBudget, limit = 400): Promise<AgentRunReport> {
  const run = seatAgentRun(engine, agents, budget, limit);
  for (let next = run.next(); ; ) {
    if (next.done) return next.value;
    const { seat, agent, input } = next.value;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let decision: AgentDecision;
    try {
      decision = await Promise.race([
        Promise.resolve().then(() => agent.decide(input)),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`Controller deadline exceeded for ${seat}.`)), budget.deadlineMs); }),
      ]);
    } finally { clearTimeout(timer); }
    next = run.next(decision);
  }
}

/** A controller that can answer synchronously (every built-in one). */
export type SyncDecisionAgent = DecisionAgent & { choose(input: AgentInput): AgentDecision };

/** runSeatAgents for synchronous controllers (the case harness); the same scheduler, no timer. */
export function runSeatAgentsSync(engine: SeatAgentEngine, agents: Record<string, SyncDecisionAgent>, budget: DecisionBudget, limit = 400): AgentRunReport {
  const run = seatAgentRun(engine, agents, budget, limit);
  for (let next = run.next(); ; ) {
    if (next.done) return next.value;
    next = run.next(agents[next.value.seat].choose(next.value.input));
  }
}
