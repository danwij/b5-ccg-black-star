import { withPlanningDeadline, isPlanningDeadline } from "./planning-deadline";
import { senateSponsorship } from "./senate-sponsorship";
import { LegalPassAgent } from "./agents";
import type { CardDefinition, DecisionAgent } from "@b5/rules-api";
import { HeuristicAgent } from "./heuristic-agent";
import { decisionCommand } from "./agents";
import { packetGenerations, planTurn, turnBoardKey, turnRuleKey, type TurnPlan, type TurnPlanStep, turnSearchDiagnostics, type TurnSearchDiagnostics } from "./turn-planning-sandbox";

type Input = Parameters<DecisionAgent["decide"]>[0];

/** A revisable visible-resource turn plan, with a cheap priority check at every decision. */
export class TurnPlanningAgent implements DecisionAgent {
  agentType = "turn-planning";
  private readonly definitions: CardDefinition[];
  private readonly fallback: HeuristicAgent;
  private plan?: TurnPlan;
  private senatePayment?: {seat:string;turn:number;card:string;sponsor:string};
  private lastVersion = -1;
  private revisions = 0;
  private priorityChecks = 0;
  private failures: string[] = [];
  private diagnostics?: TurnSearchDiagnostics;
  private lastDecision?: {version:number;kind?:string;selected:unknown;path:string;elapsedMs:number;budgetMs:number};
  constructor(definitions: Iterable<CardDefinition>, readonly agentVersion: "0.68.2" | "0.68.3" | "0.68.4" | "0.68.5" = "0.68.5") {
    this.definitions = structuredClone([...definitions]);
    this.fallback = new HeuristicAgent(this.definitions);
  }
  inspectPlan() { return { plan: structuredClone(this.plan), revisions: this.revisions, priorityChecks: this.priorityChecks, failures: [...this.failures], diagnostics:structuredClone(this.diagnostics), lastDecision:structuredClone(this.lastDecision) }; }
  /** Bounded telemetry: omit the full board/rule fingerprints on cached steps. */
  inspectDiagnostics() {
    const p=this.plan;
    return {revisions:this.revisions,priorityChecks:this.priorityChecks,failures:[...this.failures],diagnostics:structuredClone(this.diagnostics),lastDecision:structuredClone(this.lastDecision),
      plan:p&&{createdVersion:p.createdVersion,declaration:p.declaration,score:p.score,winning:p.winning,complete:p.complete,certifiedPrefix:p.certifiedPrefix,
        continuationBoundary:p.continuationBoundary,expansions:p.expansions,supporters:structuredClone(p.supporters),sponsorships:structuredClone(p.sponsorships),
        nextSteps:p.steps.map(s=>({kind:s.kind,optionIds:[...s.optionIds]}))}};
  }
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
    const started=performance.now(), budgetMs=Math.max(0,input.budget.deadlineMs);
    const returnDeadline=started+Math.max(0,budgetMs-Math.min(50,budgetMs*.1));
    const searchDeadline=Math.min(returnDeadline,started+Math.min(750,budgetMs*.65));
    const work=<T>(read:()=>T):T=>withPlanningDeadline(returnDeadline,read);
    const view = input.observation, decision = input.decision;
    const report = <T extends Awaited<ReturnType<DecisionAgent["decide"]>>>(answer:T,path:string):T => {
      this.lastDecision={version:view.version,kind:decision?.kind,selected:structuredClone(answer.command.args.optionIds),path,elapsedMs:performance.now()-started,budgetMs};return answer;
    };
    // Ranking validates the current authorized decision and catches newly urgent
    // opportunities even when no visible card has moved since the last round.
    try {
    if (this.agentVersion !== "0.68.2" && decision?.kind === "list" && decision.chooserSeat === view.recipient &&
        decision.sourceCard?.definitionId === "owner:47" && decision.options.some(option => option.id === "gain")) {
      const ambassador = view.factions.find(faction => faction.seatId === view.recipient)?.ambassadorViewRef;
      if (view.cards.some(card => card.viewRef === ambassador && card.definitionId === "owner:1692")) {
        this.plan = undefined;
        return report(decisionCommand(view, "gain"), "conflict-reward");
      }
    }
    const ranked = work(()=>this.fallback.rank(input));
    this.priorityChecks++;
    if (view.version <= this.lastVersion || this.plan && (this.plan.turn !== view.turn || this.plan.recipient !== view.recipient || this.plan.manifestHash !== view.manifest.manifestHash)) this.plan = undefined;
    this.lastVersion = view.version;
    if (!decision) return report(work(()=>this.fallback.choose(input,ranked)),"fallback");
    if (decision.kind === "action" && view.legalActions.some(a=>a.id.startsWith("anytime-free:sponsor:"))) {
      const free = work(()=>this.fallback.choose(input,ranked));
      if (free.command.kind !== "submitChoice") { this.plan = undefined; return report(free,"free-entry"); }
    }
    const faction = view.factions.find(seat => seat.seatId === view.recipient);
    const ambassador = view.cards.find(card => card.viewRef === faction?.ambassadorViewRef);
    const neroon = (this.agentVersion === "0.68.4" || this.agentVersion === "0.68.5") && decision.chooserSeat === view.recipient &&
      ["owner:982", "owner:67", "owner:1344"].includes(ambassador?.definitionId ?? "");
    const quartermaster = view.hand.find(card => card.definitionId === "owner:1181");
    if (neroon && ["target", "attach-enhancement"].includes(decision.kind) &&
        (decision.sourceCard?.definitionId === "owner:1181" || (quartermaster && decision.sourceRef === quartermaster.viewRef))) {
      const deeron = decision.options.find(option => view.cards.some(card => card.viewRef === option.id && card.definitionId === "owner:332"));
      if (deeron) return report(decisionCommand(view, deeron.id), "quartermaster-host");
    }
    const packet = input.planningState;
    const bound = packet && packet.binding.recipient === view.recipient && packet.binding.version === view.version && packet.binding.decisionId === decision.decisionId && packet.binding.manifestHash === view.manifest.manifestHash;
    const key = bound && work(()=>turnBoardKey(view,packetGenerations(packet)));
    const rules = bound && work(()=>turnRuleKey(packet));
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
      return report(decisionCommand(view,urgent.id),"priority");
    }
    if (this.agentVersion === "0.68.5" && decision.chooserSeat === view.recipient) {
      const payment = this.senatePayment;
      if (decision.kind === "sponsor-pick" && payment?.seat === view.recipient && payment.turn === view.turn &&
          payment.card === decision.sourceRef && decision.options.some(option => option.id === payment.sponsor)) {
        this.senatePayment = undefined;
        return report(decisionCommand(view, payment.sponsor), "senate-sponsor");
      }
      if (decision.kind === "action") {
        this.senatePayment = undefined;
        const participants = new Set(ranked.filter(r => r.score > 0 && /^(support|oppose):/.test(r.id)).map(r => r.id.split(":")[1]));
        const route = work(() => senateSponsorship(input, this.definitions, participants));
        if (route) {
          this.plan = undefined;
          this.senatePayment = { seat: view.recipient, turn: view.turn, card: route.card, sponsor: route.sponsor };
          return report(decisionCommand(view, route.action), "senate-power");
        }
      }
    }
    if (neroon && decision.kind === "action") {
      const deploy = decision.options.find(option => option.discountedFleetSponsor === ambassador!.viewRef);
      const assist = decision.options.find(option => option.id.split(":")[2] === "discount" &&
        option.assistant?.ambassadorRef === ambassador!.viewRef && option.assistant.unlockedFleetRefs?.length);
      if (deploy || assist) {
        this.plan = undefined;
        return report(decisionCommand(view, (deploy ?? assist)!.id), deploy ? "discounted-fleet" : "unlock-fleet");
      }
    }
    // Use an otherwise idle action to prepare for the next fleet draw.
    const prepareQuartermaster = (selection: unknown) => {
      if (!neroon || !quartermaster || faction!.influenceRating < 10 || decision.kind !== "action" ||
          !Array.isArray(selection) || selection[0] !== "pass") return;
      // A pass may be followed by another action. Keep the sponsor and influence for a fleet already in reach.
      if (view.hand.some(card => card.primaryType === "fleet" && decision.options.some(option =>
        option.id === `sponsor:${card.viewRef}` || option.id === `united-fleet:${card.viewRef}`))) return;
      if (view.cards.some(card => card.controllerSeat === view.recipient && card.definitionId === "owner:1181" && card.attachedTo)) return;
      return decision.options.find(option => option.id === `sponsor:${quartermaster.viewRef}`);
    };
    if (!step || step.kind !== decision.kind || !ids || !key || key !== step.expectedBoard || rules !== step.expectedRules) {
      this.plan = undefined;
      if (["declare","action"].includes(decision.kind)) {
        this.revisions++;
        this.failures = [];
        this.diagnostics=turnSearchDiagnostics(input);
        this.plan = await planTurn(input,this.definitions,this.fallback,this.failures,ranked,this.diagnostics,searchDeadline);
      }
      step = this.plan?.steps[0]; ids = step && this.resolve(step,input);
    }
    if (step && step.kind === decision.kind && ids) {
      const setup = prepareQuartermaster(ids);
      if (setup) { this.plan = undefined; return report(decisionCommand(view, setup.id), "prepare-quartermaster"); }
      this.plan!.steps.shift();
      return report(decisionCommand(view,ids),"plan");
    }
    // An incomplete declaration search must preserve the card. Mandatory and
    // unmodeled choices retain the existing complete legal-choice controller.
    if (decision.kind === "declare" && decision.options.some(o=>o.id === "decline")) return report(decisionCommand(view,"decline"),"unverified-declaration");
    const fallback = work(()=>this.fallback.choose(input,ranked));
    const setup = prepareQuartermaster(fallback.command.args.optionIds);
    return setup ? report(decisionCommand(view, setup.id), "prepare-quartermaster") : report(fallback,"fallback");
    } catch(error) {
      if(!isPlanningDeadline(error))throw error;
      this.plan=undefined;this.failures=[String(error)];
      this.diagnostics=turnSearchDiagnostics(input);this.diagnostics.status="decision-deadline";this.diagnostics.elapsedMs=performance.now()-started;
      return report(new LegalPassAgent().choose(input),"deadline-fallback");
    }
  }
}
