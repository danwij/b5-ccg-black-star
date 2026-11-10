import type { CardDefinition, DecisionAgent } from "@b5/rules-api";
import { HeuristicAgent } from "../../heuristic-agent";
import { decisionCommand } from "../../agents";
import { packetGenerations, planTurn, turnBoardKey, turnRuleKey, type TurnPlan, type TurnPlanStep } from "./turn-planning-sandbox";

type Input = Parameters<DecisionAgent["decide"]>[0];

/** A revisable visible-resource turn plan, with a cheap priority check at every decision. */
export class TurnPlanningAgent implements DecisionAgent {
  agentType = "turn-planning";
  agentVersion = "0.67.2";
  private readonly definitions: CardDefinition[];
  private readonly fallback: HeuristicAgent;
  private plan?: TurnPlan;
  private lastVersion = -1;
  private revisions = 0;
  private priorityChecks = 0;
  private failures: string[] = [];
  constructor(definitions: Iterable<CardDefinition>) {
    this.definitions = structuredClone([...definitions]);
    this.fallback = new HeuristicAgent(this.definitions);
  }
  inspectPlan() { return { plan: structuredClone(this.plan), revisions: this.revisions, priorityChecks: this.priorityChecks, failures: [...this.failures] }; }
  private resolve(step: TurnPlanStep, input: Input): string[] | undefined {
    const options = input.decision?.options ?? [], conflicts = input.observation.conflicts;
    const ids = step.optionIds.map(id => {
      if (options.some(o=>o.id === id)) return id;
      for (const old of step.conflicts) {
        const actual = conflicts.find(c=>old.sourceRef ? c.cardViewRef === old.sourceRef : c.id === old.id && c.initiatorSeat === old.initiator && c.type === old.type);
        if (actual && (id === old.id || id.endsWith(`:${old.id}`))) return id === old.id ? actual.id : id.slice(0,-old.id.length)+actual.id;
      }
      return id;
    });
    return ids.every(id=>options.some(o=>o.id === id)) ? ids : undefined;
  }
  async decide(input: Input) {
    const view = input.observation, decision = input.decision;
    // Ranking validates the current authorized decision and catches newly urgent
    // opportunities even when no visible card has moved since the last round.
    const ranked = this.fallback.rank(input);
    this.priorityChecks++;
    if (view.version <= this.lastVersion || this.plan && (this.plan.turn !== view.turn || this.plan.recipient !== view.recipient || this.plan.manifestHash !== view.manifest.manifestHash)) this.plan = undefined;
    this.lastVersion = view.version;
    if (!decision) return this.fallback.decide(input);
    if (decision.kind === "action" && view.legalActions.some(a=>a.id.startsWith("anytime-free:sponsor:"))) {
      const free = await this.fallback.decide(input);
      if (free.command.kind !== "submitChoice") { this.plan = undefined; return free; }
    }
    const packet = input.planningState;
    const bound = packet && packet.binding.recipient === view.recipient && packet.binding.version === view.version && packet.binding.decisionId === decision.decisionId && packet.binding.manifestHash === view.manifest.manifestHash;
    const key = bound && turnBoardKey(view,packetGenerations(packet));
    const rules = bound && turnRuleKey(packet);
    let step = this.plan?.steps[0], ids = step && this.resolve(step,input);
    const urgent = ranked.find(option => {
      if (option.score <= 0) return false;
      if (option.id.startsWith("oppose:")) {
        const c = view.conflicts.find(c=>option.id.endsWith(`:${c.id}`)), strength=c?.currentStrength;
        const rival = c && view.factions.find(f=>f.seatId === c.initiatorSeat);
        if (c && strength && rival && rival.seatId !== view.recipient && rival.power >= view.manifest.victoryPower-1 && strength.support-strength.opposition >= strength.requiredMargin) return true;
      }
      return /^(play:|activate:|attack:)/.test(option.id) && option.score >= 180;
    });
    const plannedScore = ranked.find(r=>r.id === ids?.[0])?.score ?? -Infinity;
    // Reconsider decisive denial / immediate victory rather than rigidly execute
    // a stale schedule. Ordinary recruitment must still pass the shared plan.
    if (decision.kind === "action" && urgent && urgent.id !== ids?.[0] && (urgent.id.startsWith("oppose:") || urgent.score >= Math.max(180,plannedScore+35))) {
      this.plan = undefined;
      return decisionCommand(view,urgent.id);
    }
    if (!step || step.kind !== decision.kind || !ids || !key || key !== step.expectedBoard || rules !== step.expectedRules) {
      this.plan = undefined;
      if (["declare","action"].includes(decision.kind)) {
        this.revisions++;
        this.failures = [];
        this.plan = await planTurn(input,this.definitions,this.fallback,this.failures,ranked);
      }
      step = this.plan?.steps[0]; ids = step && this.resolve(step,input);
    }
    if (step && step.kind === decision.kind && ids) {
      this.plan!.steps.shift();
      return decisionCommand(view,ids);
    }
    // An incomplete declaration search must preserve the card. Mandatory and
    // unmodeled choices retain the existing complete legal-choice controller.
    if (decision.kind === "declare" && decision.options.some(o=>o.id === "decline")) return decisionCommand(view,"decline");
    return this.fallback.decide(input);
  }
}
