import type { ComputerProfile } from "./computer-profile";
import type { CardDefinition, DecisionAgent } from "@b5/rules-api";
import { HeuristicAgent } from "./heuristic-agent";
import { simulatePublicHealing } from "./public-action-sandbox";
import { decisionCommand } from "./agents";

/** Bounded native validation of supported first actions. Unknown transitions retain the heuristic. */
export class NativePlanningAgent implements DecisionAgent {
  agentType = "native-planning";
  agentVersion = "0.8.0";
  private readonly catalog: CardDefinition[];
  private readonly fallback: HeuristicAgent;
  constructor(definitions: Iterable<CardDefinition>, profile?:ComputerProfile) {
    this.catalog = structuredClone([...definitions]); this.fallback = new HeuristicAgent(this.catalog,profile);
  }
  async decide(input: Parameters<DecisionAgent["decide"]>[0]) {
    const packet = input.simulation, decision = input.observation.pending?.decision;
    if (!packet || !decision || input.budget.maxSteps < 1) return this.fallback.decide(input);
    const expected = { recipient: input.observation.recipient, version: input.observation.version,
      decisionId: decision.decisionId, manifestHash: input.observation.manifest.manifestHash };
    const start = performance.now(), cap = Math.min(8, input.budget.maxSteps);
    let expansions = 0;
    const ranked = this.fallback.rank(input);
    if (!ranked[0] || !packet.options.includes(ranked[0].id)) return this.fallback.decide(input);
    const candidates = ranked.filter(o => o.score > 0 && packet.options.includes(o.id)).slice(0, Math.max(1, Math.min(4, Math.floor(cap / 2))));
    const firstOutcomes = new Map<string, ReturnType<typeof simulatePublicHealing>>();
    let best: { first: string; score: number } | undefined;
    // Breadth first: each candidate gets a first-action check before conditional pairs.
    const plans = candidates.map(first => ({ first, second: undefined as { id: string; score: number } | undefined }));
    const followups = candidates.map(first => {
      const recruited = first.id.startsWith("sponsor:") || first.id.startsWith("lead:")
        ? (packet.conflicts ?? []).map(c => ({ id: `${c.initiator === input.observation.recipient ? "support" : "oppose"}:${first.id.startsWith("lead:") ? first.id.split(":")[2] : first.id.slice(8)}:${c.id}`, score: 0 }))
        : [];
      return [...recruited, ...candidates.filter(o => o.id !== first.id)];
    });
    // Round robin avoids spending the whole budget on the first candidate's continuations.
    for (let depth=0; depth<Math.max(0,...followups.map(options=>options.length)); depth++) {
      candidates.forEach((first,index) => { const second=followups[index][depth]; if(second) plans.push({first,second}); });
    }
    for (const { first, second } of plans) {
      if (expansions >= cap || performance.now() - start >= input.budget.deadlineMs / 2) break;
      expansions++;
      try {
        const outcome = simulatePublicHealing(packet, first.id, expected, this.catalog, second?.id);
        if (!second) firstOutcomes.set(first.id, outcome);
        // Current strengths are computed by the native rules, including both commitments.
        let thresholdGain = 0;
        for (const conflict of outcome.conflicts) {
          const before = firstOutcomes.get(first.id)?.conflicts.find(c => c.id === conflict.id)?.currentStrength;
          const after = conflict.currentStrength;
          if (!before || !after) continue;
          const wasReward = before.support - before.opposition >= before.requiredMargin;
          const isReward = after.support - after.opposition >= after.requiredMargin;
          if (conflict.initiatorSeat === input.observation.recipient && !wasReward && isReward) thresholdGain += 24;
          const rival = input.observation.factions.find(f => f.seatId === conflict.initiatorSeat);
          if (conflict.initiatorSeat !== input.observation.recipient && rival && rival.power >= input.observation.manifest.victoryPower - 2 && wasReward && !isReward) thresholdGain += 36;
        }
        const score = first.score + (second ? second.score * 0.5 - 3 + thresholdGain * 0.5 : 0);
        if (!best || score > best.score) best = { first: first.id, score };
      } catch { /* Invalid or unknown transitions cannot produce a plan. */ }
    }
    return best ? decisionCommand(input.observation, best.first) : this.fallback.decide(input);
  }
}
