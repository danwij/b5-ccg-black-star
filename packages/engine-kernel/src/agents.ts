import type { AgentDecision, DecisionAgent, DecisionBudget, LegalDecisionDescription, MatchCommand, PublicEvent, SeatObservation } from "@b5/rules-api";

export class ScriptedController implements DecisionAgent {
  agentType = "scripted";
  agentVersion = "1.0.0";
  private index = 0;

  constructor(private readonly steps: readonly string[]) {}

  async decide(input: { observation: SeatObservation; decision: LegalDecisionDescription | null; rememberedEvents: readonly PublicEvent[]; budget: DecisionBudget }): Promise<AgentDecision> {
    const option = this.steps[this.index] ?? input.decision?.options[0]?.id ?? "pass";
    this.index += 1;
    return decisionCommand(input.observation, option);
  }
}

/** Declines optional windows and passes ordinary actions. Mandatory choices take the first legal option. */
export class LegalPassAgent implements DecisionAgent {
  agentType = "legal-pass";
  agentVersion = "1.0.0";

  async decide(input: { observation: SeatObservation; decision: LegalDecisionDescription | null; rememberedEvents: readonly PublicEvent[]; budget: DecisionBudget }): Promise<AgentDecision> {
    const decision = input.decision;
    const decline = decision?.options.find((option) => ["pass", "decline", "none", "abstain", "sustain:none"].includes(option.id));
    const option = decision?.optional && decline ? decline.id : decision?.options[0]?.id ?? "pass";
    return decisionCommand(input.observation, option);
  }
}

export function decisionCommand(observation: SeatObservation, optionId: string): AgentDecision {
  const command: MatchCommand = {
    matchId: observation.manifest.manifestHash,
    commandId: `agent-${observation.version}-${optionId}`,
    expectedVersion: observation.version,
    kind: "submitChoice",
    args: { decisionId: observation.pending?.decisionId, optionIds: [optionId] },
  };
  return { command };
}

export async function runSeatAgents(engine: { state: { status: string; pending: { chooserSeat: string } | null }; apply: (seat: string, command: MatchCommand) => { ok: boolean; error?: { message: string } }; project: (seat: string) => SeatObservation }, agents: Record<string, DecisionAgent>, budget: DecisionBudget, limit = 400): Promise<void> {
  const memory: Record<string, PublicEvent[]> = {};
  for (let step = 0; step < limit && engine.state.status !== "finished"; step += 1) {
    const pending = engine.state.pending;
    if (!pending) break;
    const seat = pending.chooserSeat;
    const agent = agents[seat];
    if (!agent) throw new Error(`No controller for ${seat}.`);
    const observation = engine.project(seat);
    const decision = await agent.decide({
      observation,
      decision: observation.pending?.decision ?? null,
      rememberedEvents: memory[seat] ?? [],
      budget,
    });
    const result = engine.apply(seat, { ...decision.command, commandId: `${decision.command.commandId}-${step}` });
    if (!result.ok) throw new Error(result.error?.message ?? "Agent command failed.");
    memory[seat] = observation.log;
  }
}
