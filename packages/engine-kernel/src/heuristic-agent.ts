import { resolveComputerProfile, weightOption, type ComputerProfile } from "./computer-profile";
import { activatedOf, getBehavior, type EffectOp } from "@b5/card-behaviors";
import type { RecoveryPreview, AbilityDevelopmentPreview, AbilityPaymentPreview, AbilityName, CardDefinition, DecisionAgent, PublicCard } from "@b5/rules-api";
import { planAbilityPayment } from "./ability-payment-plan";
import { decisionCommand, LegalPassAgent } from "./agents";

type Input = Parameters<DecisionAgent["decide"]>[0];
export interface ScoredAgentOption { id: string; score: number; reason: string; factors?: Record<string, number> }

/** First deterministic baseline. Scores are preferences, not forecasts or simulated rules. */
export class HeuristicAgent implements DecisionAgent {
  agentType = "heuristic";
  agentVersion = "0.26.0";
  private readonly definitions: Map<string, Pick<CardDefinition, "behaviorRefsByRuleset" | "printedAbilities" | "printedCost" | "printedRace" | "primaryType">>;
  private readonly fallback = new LegalPassAgent();

  private readonly profile:ComputerProfile;
  constructor(definitions: Iterable<CardDefinition>, profile?:ComputerProfile) {
    this.profile=resolveComputerProfile(profile);
    // Only public card definitions; never accept an engine or match state here.
    // Retain only the public fields this policy reads; preserve caller isolation.
    this.definitions = new Map();
    for (const card of definitions) this.definitions.set(card.id, structuredClone({
      behaviorRefsByRuleset: card.behaviorRefsByRuleset, printedAbilities: card.printedAbilities,
      printedCost: card.printedCost, printedRace: card.printedRace, primaryType: card.primaryType,
    }));
  }

  private behavior(card: PublicCard | undefined) {
    const ref = card?.definitionId && this.definitions.get(card.definitionId)?.behaviorRefsByRuleset["published-original-v1"];
    return ref ? getBehavior(ref) : undefined;
  }

  private markedMajorPlan(card: PublicCard): boolean {
    const effect = this.behavior(card)?.agenda;
    return !!effect?.major && effect.blocksStandardVictory && !effect.hidden && !!effect.powerPerCharacterWithMark &&
      effect.initiatedWinAmbassadorMark === effect.powerPerCharacterWithMark &&
      Object.keys(effect).every(key => ["hidden", "major", "blocksStandardVictory", "powerPerCharacterWithMark", "initiatedWinAmbassadorMark"].includes(key));
  }

  private ability(card: PublicCard, ability: string): number {
    return card.abilities?.[ability as AbilityName] ?? 0;
  }

  private value(card: PublicCard): number {
    const definition = card.definitionId ? this.definitions.get(card.definitionId) : undefined;
    const abilities = card.abilities ?? definition?.printedAbilities ?? {};
    return Object.values(abilities).reduce((sum, amount) => sum + (amount ?? 0), 0);
  }

  private reward(ops: readonly EffectOp[] = []): number {
    return ops.reduce((score, op) => score + (op.op === "gainInfluence" ? 12 * op.amount : op.op === "powerBonus" && op.who !== "target" ? 8 * op.amount : op.op === "councilVote" ? op.spec.pass.reduce((value, effect) => value + (effect.kind === "actorInfluence" ? 6 * effect.amount : 0), 0) : 0), 0);
  }

  private conflictReward(conflict: NonNullable<ReturnType<typeof getBehavior>>["conflict"]): number {
    if (!conflict) return 0;
    return this.reward(conflict.onWin) + (conflict.racialTreaty ? 18 : 0) + (conflict.exchangeOutcomeInfluence ? 12 : 0) +
      (conflict.rewardUniqueLeadingSideInfluence ?? 0) * 12 +
      (conflict.rewardSupportExtremes?.gain ?? 0) * 12 +
      (conflict.racialFleetSkirmish || conflict.verdict === "saber-rattling" ? 12 : 0);
  }

  rank(input: Input): ScoredAgentOption[] {
    const view = input.observation, decision = view.pending?.decision;
    if (view.manifest.rulesetId !== "published-original-v1") throw new Error("Heuristic player supports published-original-v1 only.");
    if (!decision || decision.chooserSeat !== view.recipient || decision.decisionId !== input.decision?.decisionId) throw new Error("No current authorized heuristic decision.");
    const own = view.factions.find(faction => faction.seatId === view.recipient);
    if (!own) throw new Error("Heuristic player requires a seated observation.");
    const visible = [...view.cards, ...view.hand];
    const cardByRef = new Map(visible.map(card => [card.viewRef, card]));
    const mine = view.cards.filter(card => card.controllerSeat === view.recipient && ["support", "innerCircle", "agenda"].includes(card.zone));
    const ready = mine.filter(card => !card.rotated && !card.neutralized);
    const agendas = mine.filter(card => card.zone === "agenda");
    const leader = Math.max(...view.factions.filter(faction => faction.seatId !== view.recipient && !faction.eliminated).map(faction => faction.power), -Infinity);
    // A conservative preference to preserve a visible lead, not an authoritative victory predicate.
    const standardEligible = !own.designations.includes("drakh") && !view.globals.shadowWar && !agendas.some(card => this.behavior(card)?.agenda?.blocksStandardVictory);
    const preserveLead = !own.designations.includes("drakh") && own.power >= view.manifest.victoryPower && (standardEligible ? own.power > leader : own.power >= leader + view.manifest.majorMargin);
    const cost = (card: PublicCard) => card.printedCost ?? (card.definitionId ? this.definitions.get(card.definitionId)?.printedCost : 0) ?? 0;
    const rivals = view.factions.filter(f => f.seatId !== view.recipient && !f.eliminated);
    const atWar = (rival: typeof own) => view.states.some(state => state.kind === "war" && state.active !== false &&
      state.parties.some(p => p === own.race || p === own.factionId) &&
      state.parties.some(p => p === rival.race || p === rival.factionId));
    const outgoingTension = (rival: typeof own) => view.tensions.find(t =>
      (t.from === own.race || t.from === own.factionId) && (t.to === rival.race || t.to === rival.factionId))?.value ?? 0;
    const fleetStrength = (seat: string) => view.cards.filter(c => !c.hidden && c.controllerSeat === seat &&
      ["support", "innerCircle"].includes(c.zone) && c.primaryType === "fleet" && !c.neutralized && !c.rotated)
      .reduce((sum, c) => sum + this.ability(c, "military"), 0);
    const ourMilitary = fleetStrength(view.recipient);
    const deckEntries = (view.ownDeckList?.cards ?? []).map(entry => {
      const definition = this.definitions.get(entry.definitionId);
      const ref = definition?.behaviorRefsByRuleset[view.manifest.rulesetId];
      return { count: entry.count, definition, effect: ref ? getBehavior(ref) : undefined };
    });
    const deckSize = deckEntries.reduce((sum, entry) => sum + entry.count, 0);
    const deckFleets = deckEntries.reduce((sum, entry) => sum + (entry.definition?.primaryType === "fleet" ? entry.count : 0), 0);
    const deckWarPlan = deckFleets >= 6 && deckEntries.some(entry => entry.effect?.agenda?.totalWar || entry.effect?.agenda?.warWinMarginInfluence) &&
      deckEntries.some(entry => entry.effect?.event?.ops.some(op => op.op === "declareWarState"));
    const deckIncomeCount = deckEntries.reduce((sum, entry) => sum +
      (entry.effect?.conflict && this.conflictReward(entry.effect.conflict) > 0 ? entry.count : 0), 0);
    // Composition describes the plan, not a guaranteed next draw. Board strength
    // and an actionable war declaration are evaluated separately below.
    const incomeRichDeck = deckSize > 0 && deckIncomeCount >= 10 && deckIncomeCount / deckSize >= 1 / 6;
    const warIncomeAgenda = agendas.some(c => {
      const effect = this.behavior(c)?.agenda;
      return !!effect?.totalWar || !!effect?.warWinMarginInfluence;
    });
    // Public posture, not a promise that war will stop a rival. Require a usable
    // fleet advantage and either our war plan or an advancing rival to contain.
    const warPressure = (rival: typeof own) => {
      if (rival.seatId === own.seatId || rival.eliminated || rival.race === own.race || atWar(rival) || preserveLead) return 0;
      const opposing = fleetStrength(rival.seatId);
      if (ourMilitary < 8 || ourMilitary < opposing + 5 || (!warIncomeAgenda && !deckWarPlan && rival.power < own.power + 3)) return 0;
      return 45 + Math.min(15, ourMilitary - opposing) + (warIncomeAgenda || deckWarPlan ? 15 : 0);
    };
    const warEvent = (entry: PublicCard) => {
      const event = this.behavior(entry)?.event;
      return event?.target === "faction" && event.ops.some(op => op.op === "declareWarState") ? event : undefined;
    };
    const canFollowRaidWithWar = view.hand.some(entry => {
      const event = warEvent(entry);
      return event && (event.influenceCost ?? 0) <= own.availableInfluence;
    });
    const raidPressure = (rival: typeof own) => canFollowRaidWithWar && outgoingTension(rival) === 4 ? warPressure(rival) : 0;
    const participationStrength = (card: PublicCard, conflict: typeof view.conflicts[number], oppose = false) =>
      Math.max(0, ...(oppose ? conflict.oppositionAbilities ?? [conflict.type] : conflict.participationAbilities ?? [conflict.type]).map(ability => this.ability(card, ability)));
    const desiredMargin = (conflict: typeof view.conflicts[number]) => {
      const strength = conflict.currentStrength;
      if (!strength) return undefined;
      const available = decision.options.filter(option => option.id.startsWith("support:") && option.id.endsWith(`:${conflict.id}`))
        .reduce((sum, option) => sum + (cardByRef.get(option.id.split(":")[1]) ? participationStrength(cardByRef.get(option.id.split(":")[1])!, conflict) : 0), 0);
      const bonus = strength.bonusMargin;
      return bonus && strength.support + available - strength.opposition >= bonus ? Math.max(strength.requiredMargin, bonus) : strength.requiredMargin;
    };
    // Estimates only simple positive temporary boosts; the engine supplies legal targets.
    const boostValue = (source: PublicCard | undefined, target: PublicCard, requireSupportOption: boolean): number => {
      const event = this.behavior(source)?.event;
      if (!event || !["character", "controlled-character"].includes(event.target) ||
          !Object.keys(event).every(key => ["target", "influenceCost", "ops"].includes(key)) ||
          (event.influenceCost ?? 0) > own.availableInfluence || !event.ops.length ||
          target.controllerSeat !== view.recipient || target.rotated || target.neutralized || target.primaryType !== "character" ||
          !event.ops.every(op => op.op === "continuousAbility" && op.until === "endOfTurn" && op.amount > 0 &&
            Object.keys(op).every(key => ["op", "ability", "amount", "until", "perMark", "perMarkAmount"].includes(key)))) return 0;
      let value = 0;
      for (const conflict of view.conflicts) {
        const current = conflict.currentStrength;
        if (!current || conflict.faceDown || conflict.status !== "initiated" || conflict.initiatorSeat !== view.recipient ||
            (requireSupportOption && !decision.options.some(option => option.id === `support:${target.viewRef}:${conflict.id}`))) continue;
        const base = this.ability(target, conflict.type);
        const gain = event.ops.reduce((sum, op) => sum + (op.op === "continuousAbility" && op.ability === conflict.type
          ? op.amount + (op.perMark ? (target.marks[op.perMark] ?? 0) * (op.perMarkAmount ?? 0) : 0) : 0), 0);
        const margin = current.bonusMargin && current.support - current.opposition + base + gain >= current.bonusMargin
          ? Math.max(current.requiredMargin, current.bonusMargin) : current.requiredMargin;
        const deficit = margin - (current.support - current.opposition);
        if (base > 0 && deficit > base && base + gain >= deficit) value = Math.max(value, 125 - (base + gain - deficit) / 10 - (event.influenceCost ?? 0));
      }
      return value;
    };
    const canBuild = decision.options.some(option => option.id === "build");
    // Influence is a shared budget: spending it can crowd out this turn's build.
    const spendingCost = (price: number, reserveBuild = true) => price * 3 +
      8 * price / Math.max(1, own.availableInfluence) +
      (reserveBuild && canBuild ? 10 * Math.max(0, 3 - Math.max(0, own.availableInfluence - price)) : 0);
    const recruitmentFactors = (card: PublicCard, price: number): Record<string, number> => {
      // A held agenda is an option, not active power. Do not stack duplicates or
      // incompatible plans, and do not look through unrevealed opponent cards.
      const agendaPreparation = Math.max(0, ...[...agendas, ...view.hand.filter(entry => entry.primaryType === "agenda")].map(agenda => {
        if (!this.markedMajorPlan(agenda)) return 0;
        const mark = this.behavior(agenda)!.agenda!.powerPerCharacterWithMark!;
        if ((card.marks[mark] ?? 0) <= 0) return 0;
        const active = agendas.some(entry => entry.viewRef === agenda.viewRef);
        // A known, unmodeled incumbent can prevent the held plan from being used.
        if (!active && agendas.some(entry => !agendaEstimate(entry).understood)) return 0;
        return active ? 24 : 12;
      }));
      return { usefulRecruit: 65, abilities: this.value(card) * 2, agendaPreparation, influenceOpportunity: -spendingCost(price) };
    };
    const recruitmentValue = (card: PublicCard, price: number) => Object.values(recruitmentFactors(card, price)).reduce((sum, value) => sum + value, 0);
    // Public-position estimates, not hypothetical engine power or victory results.
    const agendaEstimate = (card: PublicCard) => {
      const effect = this.behavior(card)?.agenda;
      let power = 0, support = 0, defense = 0;
      const markPlan = this.markedMajorPlan(card);
      let development = 0;
      if (markPlan) {
        power += mine.filter(entry => entry.primaryType === "character" && (entry.marks[effect!.powerPerCharacterWithMark!] ?? 0) > 0).length;
        // Holding this agenda forfeits its future win-triggered mark grants.
        const opportunities = view.hand.filter(entry => {
          const conflict = this.behavior(entry)?.conflict;
          return conflict && this.conflictReward(conflict) > 0 && ready.some(participant =>
            ["character", "fleet"].includes(participant.primaryType ?? "") && this.ability(participant, conflict.conflictType) > conflict.automaticOpposition);
        }).length;
        development = Math.min(2, opportunities) * 12;
      }
      if (effect?.powerFromHighestOwnTension) power += Math.max(0,...view.tensions.filter(tension=>tension.from===own.race || tension.from===own.factionId).map(tension=>tension.value));
      if (effect?.controlledFleetMilitary) defense += mine.filter(entry=>entry.primaryType==="fleet" && !entry.neutralized).length * effect.controlledFleetMilitary * 4;
      if (effect?.powerPerReadyFleetUnmodifiedAbove !== undefined) power += ready.filter(entry => entry.primaryType === "fleet" &&
        (entry.definitionId ? this.definitions.get(entry.definitionId)?.printedAbilities.military ?? 0 : 0) > effect.powerPerReadyFleetUnmodifiedAbove!).length;
      if (effect?.powerPerReadyCharacterAbilityTotal) {
        const total = effect.powerPerReadyCharacterAbilityTotal;
        power += Math.floor(ready.filter(entry => entry.primaryType === "character").reduce((sum, entry) => sum + this.ability(entry, total.ability), 0) / Math.max(1, total.per));
      }
      if (effect?.activated?.fixedRewardSupport) {
        const ability = effect.activated.conflictType;
        const opportunities = view.hand.filter(entry => {
          const conflict = this.behavior(entry)?.conflict;
          return conflict?.conflictType === ability && this.conflictReward(conflict) > 0;
        }).length;
        support = Math.min(2, opportunities) * effect.activated.fixedRewardSupport * 3;
      }
      if (effect?.fleetMilitaryWhenControllerTargeted) defense = mine.filter(entry => entry.primaryType === "fleet" && !entry.neutralized).length * effect.fleetMilitaryWhenControllerTargeted.amount;
      const modeled = new Set(["hidden", "major", "blocksStandardVictory", "powerPerReadyFleetUnmodifiedAbove", "powerPerReadyCharacterAbilityTotal", "activated", "fleetMilitaryWhenControllerTargeted"]);
      const understood = !!effect && !effect.hidden && !effect.major && !effect.blocksStandardVictory && Object.keys(effect).every(key => modeled.has(key)) &&
        (!effect.activated || !!effect.activated.fixedRewardSupport && !effect.activated.ops.length && Object.keys(effect.activated).every(key => ["rotate", "target", "conflictType", "requireFactionInfluenceReward", "fixedRewardSupport", "validateTargets", "ops"].includes(key)));
      return { power: power * 24, support, defense, development, markPlan, understood: understood || markPlan };
    };
    const fleetFactors = (card: PublicCard, price: number): Record<string, number> => {
      const military = Math.max(0, this.ability(card, "military"));
      const ownStrength = mine.filter(entry => entry.primaryType === "fleet" && !entry.neutralized)
        .reduce((sum, entry) => sum + this.ability(entry, "military"), 0);
      // Compare to the strongest visible rival force, not an assumed coalition of everyone.
      const rivalStrength = Math.max(0, ...view.factions.filter(faction => faction.seatId !== view.recipient && !faction.eliminated)
        .map(faction => view.cards.filter(entry => entry.controllerSeat === faction.seatId && entry.primaryType === "fleet" &&
          !entry.hidden && !entry.neutralized && ["support", "innerCircle"].includes(entry.zone))
          .reduce((sum, entry) => sum + this.ability(entry, "military"), 0)));
      const marginal = (before: number, goal: number, value: number) => {
        const gap = Math.max(0, goal - before);
        if (!gap || !military) return 0;
        return value * Math.min(1, military / gap) * (military >= gap ? 1 : 0.5);
      };
      let plannedRewards = 0, currentRewards = 0, agendaPower = 0, militaryDemand = rivalStrength;
      for (const held of view.hand) {
        const conflict = this.behavior(held)?.conflict;
        if (!conflict || conflict.conflictType !== "military" && !conflict.allowAlternateParticipation?.includes("military")) continue;
        const opposition = Math.max(rivalStrength, conflict.automaticOpposition);
        const winMargin = conflict.racialFleetSkirmish ? 5 : Math.max(1, conflict.rewardMargin ?? 1);
        const win = marginal(ownStrength, opposition + winMargin, this.conflictReward(conflict) * 3);
        const bonus = conflict.winMarginOps ? marginal(ownStrength, opposition + conflict.winMarginOps.atLeast, this.reward(conflict.winMarginOps.ops) * 3) : 0;
        let warAgendaReward = 0;
        if (conflict.war) for (const agenda of agendas) {
          const effect = this.behavior(agenda)?.agenda;
          if (effect?.warWinMarginInfluence) warAgendaReward += marginal(ownStrength,
            opposition + effect.warWinMarginInfluence.minimum, effect.warWinMarginInfluence.amount * 36);
          if (effect?.totalWar) warAgendaReward += marginal(ownStrength, opposition + winMargin, 18);
        }
        militaryDemand = Math.max(militaryDemand, opposition + Math.max(winMargin, conflict.winMarginOps?.atLeast ?? 0));
        // One new fleet cannot be spent on every held conflict at once.
        plannedRewards = Math.max(plannedRewards, win + bonus + warAgendaReward);
      }
      for (const conflict of view.conflicts) {
        const current = conflict.currentStrength;
        if (conflict.initiatorSeat !== view.recipient || conflict.type !== "military" || conflict.faceDown ||
            conflict.status !== "initiated" || !current) continue;
        // Count existing offered support first, so a new fleet does not get credit for an already reachable reward.
        const offered = decision.options.filter(option => option.id.startsWith("support:") && option.id.endsWith(`:${conflict.id}`))
          .reduce((sum, option) => sum + (cardByRef.get(option.id.split(":")[1]) ? this.ability(cardByRef.get(option.id.split(":")[1])!, "military") : 0), 0);
        const margin = current.support + offered - current.opposition;
        currentRewards = Math.max(currentRewards, marginal(margin, current.requiredMargin, 70) +
          (current.bonusMargin !== undefined ? marginal(margin, current.bonusMargin, 50) : 0));
      }
      for (const agenda of agendas) {
        const threshold = this.behavior(agenda)?.agenda?.powerPerReadyFleetUnmodifiedAbove;
        const printed = card.definitionId ? this.definitions.get(card.definitionId)?.printedAbilities.military ?? 0 : 0;
        if (threshold !== undefined && printed > threshold) agendaPower += 24;
      }
      return {
        militaryOptions: military * 4 / (1 + ownStrength / Math.max(1, militaryDemand)),
        opponentPressure: 5 * Math.min(military, Math.max(0, rivalStrength - ownStrength)),
        plannedConflictRewards: plannedRewards,
        currentConflictRewards: currentRewards,
        agendaPower,
        influenceCostAndOpportunity: -spendingCost(price),
        actionCost: -8,
      };
    };
    const usefulSupport = (ref: string) => view.conflicts.some(conflict => conflict.initiatorSeat === view.recipient && conflict.status === "initiated" && conflict.currentStrength &&
      conflict.currentStrength.support - conflict.currentStrength.opposition < (desiredMargin(conflict) ?? 1) && decision.options.some(option => option.id === `support:${ref}:${conflict.id}`));
    const rotationOpportunity = (ref: string): number => {
      const card = cardByRef.get(ref);
      if (!card) return 1000;
      let conflictValue = 0;
      for (const conflict of view.conflicts) {
        const current = conflict.currentStrength;
        if (!current || conflict.faceDown || conflict.status !== "initiated") continue;
        const ability = this.ability(card, conflict.type);
        if (ability <= 0) continue;
        const margin = current.support - current.opposition;
        if (conflict.initiatorSeat === view.recipient && margin < (current.bonusMargin ?? current.requiredMargin))
          conflictValue = Math.max(conflictValue, 40 + Math.min(40, ability * 3));
        const rival = view.factions.find(faction => faction.seatId === conflict.initiatorSeat);
        if (rival && rival.seatId !== view.recipient && rival.power >= view.manifest.victoryPower - 2 && margin >= current.requiredMargin)
          conflictValue = Math.max(conflictValue, 45 + Math.min(40, ability * 3));
      }
      // Held conflicts are a weaker future option than a live conflict this turn.
      const heldValue = Math.max(0, ...view.hand.map(held => {
        const conflict = this.behavior(held)?.conflict;
        return conflict && this.conflictReward(conflict) > 0 ? Math.min(8, this.ability(card, conflict.conflictType)) : 0;
      }));
      const readyPower = agendas.reduce((sum, agenda) => {
        const total = this.behavior(agenda)?.agenda?.powerPerReadyCharacterAbilityTotal;
        return sum + (total ? 24 * this.ability(card, total.ability) / Math.max(1, total.per) : 0);
      }, 0);
      // Use the visible ability descriptor at every payment stage: the original
      // action menu is no longer present after choosing a tension destination.
      const otherAction = activatedOf(this.behavior(card)) ? 5 : 0;
      return 2 + this.value(card) * 0.15 + Math.max(conflictValue, heldValue) + readyPower + otherAction;
    };
    const paymentPlan = (preview: AbilityPaymentPreview) => planAbilityPayment(preview, rotationOpportunity, spendingCost);
    const tensionBenefits = (preview: AbilityPaymentPreview) => {
      const source = cardByRef.get(preview.sourceRef), effect = this.behavior(source)?.agenda;
      const activated = effect?.activated;
      // Recognize shared effect fields, not a card ID or a deck name. Extra costs
      // and side effects require their own model before starting this action.
      if (!effect?.powerFromHighestOwnTension || !activated?.rotateAbilityCost || activated.rotate ||
          !Object.keys(activated).every(key => ["rotate", "allowRotated", "oncePerTurn", "target", "validateTargets", "pickOwnTensionRace", "rotateAbilityCost", "ops"].includes(key)) ||
          activated.ops.length !== 1 || activated.ops[0].op !== "adjustTensionFromTargetRace") return [];
      const highest = Math.max(0, ...view.tensions.filter(entry => entry.from === own.race || entry.from === own.factionId).map(entry => entry.value));
      return (preview.tensionChanges ?? []).map(change => {
        const gain = Math.max(highest, change.after) - Math.max(highest, change.before);
        // This remains a public-position estimate, not an authoritative victory check.
        const plausibleFinish = gain > 0 && standardEligible && !preserveLead &&
          own.power + gain >= view.manifest.victoryPower && own.power + gain > leader;
        return { id: change.optionId, gain, finish: plausibleFinish ? 260 : 0 };
      });
    };
    const recoveryScore = (preview: RecoveryPreview) => {
      const source = cardByRef.get(preview.sourceRef), target = cardByRef.get(preview.targetRef);
      if (!source || !target || source.hidden || target.hidden || (source.rotated && preview.rotatesSource !== false) || target.controllerSeat !== view.recipient || preview.influenceCost > own.availableInfluence)
        return { score: -1000, factors: { recovery: 0 } };
      // Recovery preserves a permanent asset. Severe damage needs another action
      // before a neutralized character returns, so value progress separately.
      const definition = target.definitionId ? this.definitions.get(target.definitionId) : undefined;
      const asset = Math.min(20, Object.values(definition?.printedAbilities ?? {}).reduce((sum, value) => sum + (value ?? 0), 0));
      const conflictReward = Math.max(0, ...(preview.conflictGains ?? []).map(gain => {
        const conflict = view.conflicts.find(c => c.id === gain.conflictId), strength = conflict?.currentStrength;
        if (!conflict || conflict.faceDown || conflict.status !== "initiated" || !strength) return 0;
        const rival = view.factions.find(f => f.seatId === conflict.initiatorSeat);
        const support = gain.role === "support" && conflict.initiatorSeat === view.recipient;
        const denial = gain.role === "oppose" && rival && rival.seatId !== view.recipient && !rival.eliminated && rival.power >= view.manifest.victoryPower - 2;
        if (!support && !denial) return 0;
        const margin = strength.support - strength.opposition;
        return [strength.requiredMargin, ...(strength.bonusMargin !== undefined ? [strength.bonusMargin] : [])].some(threshold => {
          const needed = support ? threshold - margin : margin - threshold + 1;
          const base = gain.committed === false ? gain.currentAbility ?? 0 : 0;
          return needed > base + (gain.sourceContribution ?? 0) && needed <= base + gain.amount;
        }) ? 170 - (gain.committed === false ? 8 : 0) : 0;
      }));
      const factors = {
        reachableRecoveryReward: conflictReward,
        survival: (preview.survivalThreatsAvoided ?? 0) > 0 ? 110 : 0,
        recovery: preview.normalRemoved * 7 + preview.severeRemoved * 18,
        restoredAsset: preview.unneutralizes ? 35 + asset : 0,
        readinessOpportunity: source.neutralized || preview.rotatesSource === false ? 0 : -rotationOpportunity(preview.sourceRef),
        cardOpportunity: preview.consumesSource ? -8 : 0,
        influenceOpportunity: -spendingCost(preview.influenceCost), actionCost: -5,
      };
      return { score: Object.values(factors).reduce((sum, value) => sum + value, 0), factors };
    };
    const developmentScore = (preview: AbilityDevelopmentPreview): { score: number; factors: Record<string, number> } => {
      const source = cardByRef.get(preview.sourceRef);
      let reward = 0, participationActionCost = 0;
      if (source && preview.influenceCost <= own.availableInfluence && !source.hidden && (preview.rotatesSource === false || !source.rotated) && !source.neutralized) for (const target of preview.targets) {
        const recipient = cardByRef.get(target.targetRef);
        if (!recipient || recipient.hidden || recipient.controllerSeat !== view.recipient || recipient.neutralized) continue;
        for (const contribution of target.conflicts) {
          const conflict = view.conflicts.find(entry => entry.id === contribution.conflictId), current = conflict?.currentStrength;
          if (!conflict || conflict.faceDown || conflict.status !== "initiated" || !current) continue;
          const rival = view.factions.find(entry => entry.seatId === conflict.initiatorSeat);
          const ownSupport = contribution.role === "support" && conflict.initiatorSeat === view.recipient;
          const denial = contribution.role === "oppose" && rival && rival.seatId !== view.recipient && !rival.eliminated && rival.power >= view.manifest.victoryPower - 2;
          if (!ownSupport && !denial) continue;
          const margin = current.support - current.opposition;
          const base = contribution.committed ? 0 : contribution.currentAbility;
          // Preserve the source when its direct contribution already achieves the same result.
          const direct = contribution.sourceContribution;
          for (const threshold of [current.requiredMargin, ...(current.bonusMargin !== undefined ? [current.bonusMargin] : [])]) {
            const needed = ownSupport ? threshold - margin : margin - threshold + 1;
            if (needed > base + direct && needed <= base + target.amount) {
              const benefit = 170 - Math.max(0, base + target.amount - needed) / 10;
              const followup = contribution.committed ? 0 : 3;
              if (benefit - followup > reward - participationActionCost) { reward = benefit; participationActionCost = followup; }
            }
          }
        }
      }
      const factors = { reachableReward: reward, participationActionCost: -participationActionCost, readinessOpportunity: preview.rotatesSource === false ? 0 : -rotationOpportunity(preview.sourceRef),
        cardOpportunity: preview.consumesSource ? -8 : 0,
        influenceOpportunity: -spendingCost(preview.influenceCost), actionCost: -5 };
      return { score: Object.values(factors).reduce((sum, value) => sum + value, 0), factors };
    };
    const stagedPlan = decision.abilityPayment ? paymentPlan(decision.abilityPayment) : undefined;
    const ranked = decision.options.map((option): ScoredAgentOption => {
      const [action, ref, conflictId] = option.id.split(":");
      const card = cardByRef.get(ref), behavior = this.behavior(card);
      const result = (score: number, reason: string, factors?: Record<string, number>) => ({ id: option.id, score, reason, ...(factors ? { factors } : {}) });
      const factionTarget = rivals.find(f => option.id === `faction-target:${f.seatId}` || option.id === `seat:${f.seatId}` || option.id === f.ambassadorViewRef);
      const targetSource = decision.sourceRef ? cardByRef.get(decision.sourceRef) : undefined;
      if (factionTarget && targetSource) {
        if (this.behavior(targetSource)?.conflict?.racialFleetSkirmish)
          return result(raidPressure(factionTarget), "Choose the fleet-backed target that advances our war plan");
        if (warEvent(targetSource)) return result(warPressure(factionTarget), "Declare war against the favorable pressure target");
      }
      if (decision.cardSearch?.stage === "offer" && option.id === "search") return result(25, "Use an optional authorized card search");
      const searched = decision.cardSearch?.candidates.find(candidate => candidate.optionId === option.id);
      if (searched) {
        const definition = this.definitions.get(searched.definitionId);
        const rule = definition && getBehavior(definition.behaviorRefsByRuleset["published-original-v1"]);
        const duplicate = visible.some(entry => entry.controllerSeat === view.recipient && entry.definitionId === searched.definitionId);
        const factors = { acquiredCard: 35, usefulAbilities: Object.values(definition?.printedAbilities ?? {}).reduce((sum, value) => sum + (value ?? 0), 0) * 2,
          victoryDevelopment: rule?.agenda?.secretMasters && own.designations.includes("drakh") && !agendas.some(entry => this.behavior(entry)?.agenda?.secretMasters) ? 65 : 0,
          affordability: -Math.max(0, (definition?.printedCost ?? 0) - own.influenceRating) * 8,
          duplicateIdentity: duplicate ? -65 : 0 };
        return result(Object.values(factors).reduce((sum, value) => sum + value, 0), "Choose among authorized search candidates using current development and affordability", factors);
      }
      if (option.pawnTarget) {
        const target=cardByRef.get(option.id);
        return result(option.pawnTarget.alreadyPawn ? -20 : 50 + (target ? this.value(target) : 0), "Prefer a new Pawn with useful visible abilities");
      }
      if (decision.kind === "list" && decision.sourceRef && /^(diplomacy|intrigue|psi|military|leadership):(diplomacy|intrigue|psi|military|leadership):(full|half)$/.test(option.id)) {
        const participant=cardByRef.get(decision.sourceRef),[,ability,portion]=option.id.split(":");
        return result(participant ? 20 + this.ability(participant,ability) / (portion === "half" ? 2 : 1) : -20, "Use the strongest offered participation ability");
      }
      if (option.leadershipSustain) {
        const quote = option.leadershipSustain;
        const factors = { fleetPreservation: quote.fleets.filter(f => f.atRiskWithoutLeadership && f.leadership > 0).length * 180,
          retainedLeadership: quote.fleets.reduce((sum, f) => sum + f.leadership * 2, 0),
          readinessOpportunity: -rotationOpportunity(quote.sourceRef), actionCost: -5 };
        return result(Object.values(factors).reduce((sum, n) => sum + n, 0), "Weigh keeping leadership against readying the character", factors);
      }
      if (option.recoveryChoices?.length) {
        const value = option.recoveryChoices.map(recoveryScore).sort((a, b) => b.score - a.score)[0];
        return result(value.score, "Weigh recovery against influence and current participation opportunities", value.factors);
      }
      if (option.development || option.developmentChoices?.length) {
        const value = (option.development ? [option.development] : option.developmentChoices!).map(developmentScore).sort((a, b) => b.score - a.score)[0];
        // A zero-payment escape is useful inside an existing payment prompt,
        // but initiating it repeatedly must not evade a mandatory participation action.
        if (action === "activate" && option.developmentChoices?.some(plan => plan.paymentAmount !== undefined) && value.factors.reachableReward <= 0)
          return result(-1000, "Do not initiate a paid boost without a reachable benefit", value.factors);
        return result(value.score, "Weigh a reachable conflict reward against rotation, direct participation and influence costs", value.factors);
      }
      if (decision.abilityPayment) {
        const destination = tensionBenefits(decision.abilityPayment).find(entry => entry.id === option.id);
        if (destination) return result(1 + destination.gain * 24 + destination.finish, "Choose the largest quoted outgoing-tension power gain");
        if (stagedPlan?.refs.includes(option.id)) return result(100, "Select a contributor from the least-cost complete ability payment");
        if (decision.abilityPayment.candidates.some(entry => entry.cardRef === option.id)) return result(-100, "Preserve characters outside the preferred payment group");
      }
      if (["pass", "decline", "none", "abstain", "sustain:none"].includes(option.id)) return result(preserveLead && decision.kind === "action" ? 200 : 0, "Preserve resources and readiness");
      if (decision.kind === "action" || decision.kind === "mercenary-action") {
        if (action === "play" && card && warEvent(card)) {
          const event = warEvent(card)!;
          const pressure = Math.max(0, ...rivals.filter(r => outgoingTension(r) >= (event.requireTensionTowardTarget ?? 0)).map(warPressure));
          return result(pressure > 0 ? 60 + pressure - spendingCost(event.influenceCost ?? 0) : -10,
            "Use a held war declaration when fleet strength and strategic pressure justify it");
        }
        if (action === "assist" && card && option.assistant) {
          const preview = option.assistant, ambassador = cardByRef.get(preview.ambassadorRef);
          if (!ambassador || ambassador.neutralized || ambassador.rotated) return result(-10, "Preserve assistant when the ambassador is unavailable");
          if (conflictId === "abilities") {
            for (const conflict of view.conflicts) {
              const current = conflict.currentStrength;
              if (!current || conflict.faceDown || conflict.status !== "initiated" || conflict.initiatorSeat !== view.recipient ||
                  !decision.options.some(entry => entry.id === `support:${ambassador.viewRef}:${conflict.id}`)) continue;
              const gain = preview.abilityBonuses[conflict.type as AbilityName] ?? 0;
              const direct = decision.options.some(entry => entry.id === `support:${card.viewRef}:${conflict.id}`) ? this.ability(card, conflict.type) : 0;
              const base = this.ability(ambassador, conflict.type);
              const margin = current.bonusMargin && current.support - current.opposition + base + gain >= current.bonusMargin ? Math.max(current.requiredMargin, current.bonusMargin) : current.requiredMargin;
              const deficit = margin - (current.support - current.opposition);
              if (gain > direct && base > 0 && deficit > base && deficit <= base + gain) return result(120, "Assist when the ambassador bonus beats direct participation and reaches a reward margin");
            }
          }
          if (conflictId === "discount" && !usefulSupport(card.viewRef) && !usefulSupport(ambassador.viewRef)) {
            let best = 0;
            for (const recruit of preview.discountedRecruitment) {
              const candidate = cardByRef.get(recruit.cardRef);
              const quotes = decision.options.find(entry => entry.id === `sponsor:${recruit.cardRef}`)?.sponsorshipQuotes;
              if (!candidate || !quotes?.length || candidate.primaryType !== "character") continue;
              const currentCost = Math.min(...quotes.map(quote => quote.cost));
              if (recruit.cost < currentCost && recruitmentValue(candidate, currentCost) > 0) best = Math.max(best, Math.min(100, recruitmentValue(candidate, recruit.cost) + 5));
            }
            if (best > 0) return result(best, "Discount an offered useful recruit while preserving needed conflict participants");
          }
          return result(-10, "Keep assistant ready when assistance offers no demonstrated benefit");
        }
        if (option.id === "build") {
          const factors = { permanentIncome: 80 + Math.max(0, 10 - own.influenceRating) * 3, influenceCost: -spendingCost(3, false) };
          return result(Object.values(factors).reduce((sum, value) => sum + value, 0), "Weigh permanent income against spending three influence now", factors);
        }
        if (action === "drakh" && card && option.sponsorshipQuotes?.length) {
          const price = Math.min(...option.sponsorshipQuotes.map(quote => quote.cost));
          const factors = { ...recruitmentFactors(card, price),
            conversionDevelopment: view.hand.filter(entry => entry.race === "Drakh" || entry.definitionId && this.definitions.get(entry.definitionId)?.printedRace === "Drakh").length * 8,
            lostStandardRoute: standardEligible && own.power >= view.manifest.victoryPower - 2 ? -100 : -15 };
          return result(Object.values(factors).reduce((sum, value) => sum + value, 0), "Weigh Drakh development against costs and the lost standard victory route", factors);
        }
        if (action === "sponsor" && card && behavior?.agenda?.secretMasters && own.designations.includes("drakh")) {
          const price = option.sponsorshipQuotes?.length ? Math.min(...option.sponsorshipQuotes.map(quote => quote.cost)) : cost(card);
          const factors = { victoryDevelopment: 70, participantReadiness: ready.reduce((sum, entry) => sum + Math.max(this.ability(entry, "intrigue"), this.ability(entry, "psi")), 0) * 2,
            majorCommitment: -12, replacementOpportunity: agendas.length ? -50 : 0, influenceOpportunity: -spendingCost(price) };
          return result(Object.values(factors).reduce((sum, value) => sum + value, 0), "Develop the Drakh Pawn victory route while pricing irreversible major-agenda commitment", factors);
        }
        if (action === "drakh-pawn-conflict") {
          if (!option.targetRefs?.length) return result(-10, "Preserve the agenda when every legal target is already our Pawn");
          const capacity = ready.reduce((sum, entry) => sum + Math.max(this.ability(entry, "intrigue"), this.ability(entry, "psi")), 0);
          return result(capacity > 0 ? 45 + capacity : -10, "Initiate a legal Pawn conflict when ready participants can support it");
        }
        if (action === "sponsor" && card) {
          if (card.primaryType === "character") {
            const factors = recruitmentFactors(card, option.sponsorshipQuotes?.length ? Math.min(...option.sponsorshipQuotes.map(quote => quote.cost)) : cost(card));
            return result(Object.values(factors).reduce((sum, value) => sum + value, 0), "Weigh useful abilities and agenda preparation against offered sponsorship costs", factors);
          }
          if (card.primaryType === "agenda") {
            const candidate = agendaEstimate(card), incumbents = agendas.map(agendaEstimate);
            if (!behavior?.agenda || (behavior.agenda.major || behavior.agenda.blocksStandardVictory) && !candidate.markPlan || behavior.agenda.hidden ||
                agendas.length && (!candidate.understood || incumbents.some(entry => !entry.understood))) return result(-50, "Preserve agendas with unmodeled effects or victory conditions");
            const price = option.sponsorshipQuotes?.length ? Math.min(...option.sponsorshipQuotes.map(quote => quote.cost)) : cost(card);
            const projectedPower = own.power + candidate.power / 24 - incumbents.reduce((sum, entry) => sum + entry.power / 24, 0);
            const plausibleFinish = candidate.markPlan && projectedPower >= view.manifest.victoryPower && projectedPower >= leader + view.manifest.majorMargin;
            const factors = {
              establishAgenda: agendas.length || candidate.markPlan ? 0 : 25,
              ongoingDevelopment: candidate.development,
              plausibleMajorFinish: plausibleFinish ? 260 : 0,
              concealmentOption: candidate.markPlan && !plausibleFinish ? -18 : 0,
              // Major agendas cannot normally be discarded or replaced by ordinary
              // agendas. Price the newly lost flexibility, not just this turn's power.
              majorCommitment: candidate.markPlan && !agendas.some(entry => this.behavior(entry)?.agenda?.major)
                ? -12 - Math.min(36, Math.max(0, ...view.hand.filter(entry => entry.primaryType === "agenda" && entry.viewRef !== card.viewRef &&
                    this.behavior(entry)?.agenda && !this.behavior(entry)!.agenda!.major).map(entry => {
                    const alternative = agendaEstimate(entry);
                    return (alternative.power + alternative.support + alternative.defense) / 4;
                  }))) : 0,
              lostStandardRoute: candidate.markPlan && standardEligible && own.power >= view.manifest.victoryPower - 2 && !plausibleFinish ? -65 : 0,
              readyPower: candidate.power,
              heldConflictSupport: candidate.support,
              fleetDefense: candidate.defense,
              lostAgendaValue: -incumbents.reduce((sum, entry) => sum + entry.power + entry.support + entry.defense + entry.development, 0),
              influenceOpportunity: -spendingCost(price),
              replacementFriction: agendas.length ? -20 : 0,
            };
            return result(Object.values(factors).reduce((sum, value) => sum + value, 0), "Weigh visible agenda benefits against the current agenda, influence and replacement cost", factors);
          }
          if (card.primaryType === "location") return result(35 - cost(card), "Develop a permanent location");
          if (card.primaryType === "fleet") {
            const price = option.sponsorshipQuotes?.length ? Math.min(...option.sponsorshipQuotes.map(quote => quote.cost)) : cost(card);
            const factors = fleetFactors(card, price);
            return result(Object.values(factors).reduce((sum, value) => sum + value, 0),
              "Weigh marginal military strength, estimated conflict rewards, agenda power and influence opportunity cost", factors);
          }
        }
        if (action === "attack" && card) {
          const target = cardByRef.get(conflictId), context = option.id.split(":")[3];
          const conflict = view.conflicts.find(entry => entry.id === context);
          const rival = conflict && view.factions.find(entry => entry.seatId === conflict.initiatorSeat);
          const relevant = conflict?.currentStrength && !conflict.faceDown && conflict.status === "initiated" &&
            (conflict.initiatorSeat === view.recipient
              ? conflict.currentStrength.support - conflict.currentStrength.opposition < conflict.currentStrength.requiredMargin
              : rival && rival.power >= view.manifest.victoryPower - 2);
          // Public strength is a conservative preference, not a combat-resolution prediction.
          // Skip special/outside attacks, unknown targets and character combat.
          const attack = this.ability(card, "military"), defense = target ? this.ability(target, "military") : 0;
          const favorable = relevant && card.primaryType === "fleet" && !card.hidden && !card.neutralized &&
            target?.primaryType === "fleet" && !target.hidden && !target.neutralized &&
            target.controllerSeat !== view.recipient && attack > 0 && attack >= 2 * Math.max(1, defense) &&
            !usefulSupport(card.viewRef);
          return result(favorable ? 90 + attack - defense : -10,
            "Consider clearly stronger fleet attacks in relevant conflicts; preserve useful support");
        }
        if (action === "promote" && card) return result(own.innerCircle < 3 ? 40 - cost(card) : -5, "Expand the Inner Circle conservatively");
        if (action === "heal" && card) return result(card.neutralized ? 70 : 20, "Restore a damaged character");
        if ((action === "support" || action === "oppose") && card) {
          const conflict = view.conflicts.find(entry => entry.id === conflictId);
          if (!conflict || conflict.faceDown) return result(-20, "Unknown conflict outcome");
          const current = conflict.currentStrength;
          if (!current) return result(-20, "No public current-strength estimate; do not use resolved totals");
          const strength = participationStrength(card, conflict, action === "oppose");
          const deficit = (desiredMargin(conflict) ?? 1) - (current.support - current.opposition);
          if (action === "support" && conflict.initiatorSeat === view.recipient && deficit > 0) return result(110 - Math.abs(strength - deficit) / 10, "Commit toward the current reward margin, limiting excess strength");
          const rival = view.factions.find(faction => faction.seatId === conflict.initiatorSeat);
          if (action === "oppose" && conflict.status === "initiated" && conflict.initiatorSeat !== view.recipient && rival && !rival.eliminated && rival.power >= view.manifest.victoryPower - 2) {
            const margin = current.support - current.opposition;
            const offered = decision.options.filter(entry => entry.id.startsWith("oppose:") && entry.id.endsWith(`:${conflict.id}`));
            const available = offered.reduce((sum, entry) => {
              const participant = cardByRef.get(entry.id.split(":")[1]);
              return sum + (participant ? participationStrength(participant, conflict, true) : 0);
            }, 0);
            // Integer strength must move strictly below the reward threshold. Prefer
            // denying the win; if that is unreachable, deny an exposed bonus.
            const goals = [{ threshold: current.requiredMargin, value: 135 },
              ...(current.bonusMargin !== undefined ? [{ threshold: current.bonusMargin, value: 120 }] : [])];
            const goal = goals.find(entry => margin >= entry.threshold && available >= margin - entry.threshold + 1);
            if (goal && strength > 0) {
              const needed = margin - goal.threshold + 1;
              const factors = {
                rewardDenial: goal.value * Math.min(1, strength / needed),
                excessCommitment: -Math.max(0, strength - needed) / 10,
                ownConflictOpportunity: usefulSupport(card.viewRef) ? -30 : 0,
              };
              return result(Object.values(factors).reduce((sum, value) => sum + value, 0), "Weigh reachable rival reward denial against excess commitment and own conflict support", factors);
            }
          }
          return result(-10, "Keep unused participants ready");
        }
        if (action === "activate" && option.abilityPayment) {
          const plan = paymentPlan(option.abilityPayment);
          const benefit = tensionBenefits(option.abilityPayment).sort((a, b) => b.gain * 24 + b.finish - a.gain * 24 - a.finish)[0];
          if (!plan || !benefit || benefit.gain <= 0) return result(-20, "Preserve readiness when this payment has no modeled power gain");
          const factors = { tensionPower: benefit.gain * 24, plausibleStandardFinish: benefit.finish,
            readinessOpportunity: -plan.readinessCost, influenceOpportunity: -spendingCost(plan.influenceCost), actionCost: -3 };
          return result(Object.values(factors).reduce((sum, value) => sum + value, 0), "Weigh the tension power gain against the cheapest complete rotation payment", factors);
        }
        if (action === "activate" && behavior?.agenda?.activated?.fixedRewardSupport) {
          const useful = view.conflicts.some(conflict => !conflict.faceDown && conflict.initiatorSeat === view.recipient && conflict.status === "initiated" && conflict.currentStrength && conflict.currentStrength.support - conflict.currentStrength.opposition < (desiredMargin(conflict) ?? 1) && conflict.type === behavior.agenda!.activated!.conflictType);
          return result(useful ? 130 : -10, "Use agenda support before rotating a character");
        }
        if (action === "play" && card && option.targetRefs) {
          const value = Math.max(0, ...option.targetRefs.map(ref => cardByRef.has(ref) ? boostValue(card, cardByRef.get(ref)!, true) : 0));
          if (value > 0) return result(value, "Boost a legal ready participant to close the visible winning deficit");
        }
        if (action === "play" && behavior?.event?.target === "none") {
          const benefit = this.reward(behavior.event.ops);
          const powerOnly = behavior.event.ops.some(op => op.op === "powerBonus") && !behavior.event.ops.some(op => op.op === "gainInfluence");
          const powerGain = behavior.event.ops.reduce((sum, op) => sum + (op.op === "powerBonus" && op.who !== "target" ? op.amount : 0), 0);
          const enoughMargin = standardEligible ? own.power + powerGain > leader : own.power + powerGain >= leader + view.manifest.majorMargin;
          if (powerOnly && (own.power + powerGain < view.manifest.victoryPower || !enoughMargin)) return result(-10, "Save temporary power for a plausible finish");
          return result(benefit > 0 && (behavior.event.influenceCost ?? 0) <= own.availableInfluence ? 45 + benefit : -10, "Prefer understood influence or power events");
        }
        return result(-20, "Unmodeled action: prefer passing");
      }
      if (decision.kind === "declare" && action === "declare" && behavior?.conflict) {
        const capacity = Math.max(...[behavior.conflict.conflictType, ...(behavior.conflict.allowAlternateParticipation ?? [])]
          .map(ability => ready.filter(entry => entry.primaryType === "character" || entry.primaryType === "fleet")
            .reduce((sum, entry) => sum + this.ability(entry, ability), 0)));
        const benefit = this.conflictReward(behavior.conflict);
        const conflict = behavior.conflict;
        const income = (conflict.onWin ?? []).reduce((sum, op) => sum + (op.op === "gainInfluence" ? op.amount : 0), 0);
        const incomeConflict = income > 0 || !!conflict.racialTreaty || !!conflict.exchangeOutcomeInfluence ||
          !!conflict.rewardUniqueLeadingSideInfluence || !!conflict.rewardSupportExtremes || !!conflict.racialFleetSkirmish || conflict.verdict === "saber-rattling" ||
          (conflict.onWin ?? []).some(op => op.op === "councilVote" && op.spec.pass.some(effect => effect.kind === "actorInfluence"));
        // Declaration precedes the action-round build menu. Do not infer that
        // building is unavailable just because this decision does not offer it.
        // Save cards while ordinary building can still grow the economy to ten.
        const plausibleFinish = income > 0 && standardEligible && own.power < view.manifest.victoryPower &&
          own.power + income >= view.manifest.victoryPower && own.power + income > leader;
        const ambassador = own.ambassadorViewRef ? cardByRef.get(own.ambassadorViewRef) : undefined;
        const agendaProgress = !!ambassador && agendas.some(entry => {
          const mark = this.behavior(entry)?.agenda?.initiatedWinAmbassadorMark;
          return this.markedMajorPlan(entry) && !!mark && !(ambassador.marks[mark] ?? 0);
        });
        const base = capacity > conflict.automaticOpposition && benefit > 0 ? 30 + benefit + capacity : -10;
        const earlyIncome = own.influenceRating < 10 && incomeConflict && !plausibleFinish && !agendaProgress;
        // Hand reserves complement the submitted deck's long-term income plan.
        // Never inspect the current hidden deck or assume its draw order.
        const reserveConflicts = view.hand.filter(entry => entry.viewRef !== ref && entry.primaryType === "conflict").filter(entry => {
          const effect = this.behavior(entry)?.conflict;
          if (!effect || this.conflictReward(effect) <= 0) return false;
          const strength = Math.max(...[effect.conflictType, ...(effect.allowAlternateParticipation ?? [])].map(ability =>
            ready.filter(c => !c.hidden && ["character", "fleet"].includes(c.primaryType ?? "")).reduce((sum, c) => sum + this.ability(c, ability), 0)));
          return strength > effect.automaticOpposition;
        }).length;
        const repeatableWarIncome = warIncomeAgenda && rivals.some(r => atWar(r) && ourMilitary >= 10 && ourMilitary >= fleetStrength(r.seatId) + 10);
        const opposition = Math.max(0, ...rivals.map(r => view.cards.filter(c => !c.hidden && c.controllerSeat === r.seatId &&
          !c.rotated && !c.neutralized && ["support", "innerCircle"].includes(c.zone) && ["character", "fleet"].includes(c.primaryType ?? ""))
          .reduce((sum, c) => sum + this.ability(c, conflict.conflictType), 0)));
        const factors = { declarationValue: base,
          earlyIncomeConservation: earlyIncome ? -Math.max(0, base + 10) : 0,
          warPreparation: base > 0 && conflict.racialFleetSkirmish ? Math.max(0, ...rivals.map(raidPressure)) : 0,
          sustainableIncomeTempo: earlyIncome && base > 0 && own.influenceRating >= 8 && capacity >= opposition + 10 &&
            (incomeRichDeck || reserveConflicts >= 3 || repeatableWarIncome) ? 20 : 0 };
        return result(Object.values(factors).reduce((sum, value) => sum + value, 0),
          factors.warPreparation > 0 ? "Spend a conflict to prepare a favorable war and pressure a rival" :
            factors.sustainableIncomeTempo > 0 ? "Accelerate near ten with a strong contest and income reserves for later" :
            factors.earlyIncomeConservation < 0 ? "Save the income conflict while building toward ten influence" :
            plausibleFinish ? "Spend the conflict for a plausible immediate victory" :
            agendaProgress ? "Advance the active victory agenda rather than only collecting influence" :
            "Declare an understood rewarding conflict with available strength", factors);
      }
      if (decision.kind === "buy" && option.id === "buy") return result(view.hand.length < 8 && (view.deckCounts[view.recipient] ?? 0) > 5 ? 20 : -5, "Buy cards while hand and deck reserves permit");
      if (decision.kind === "discard" && action === "discard" && card) {
        const duplicate = view.hand.filter(entry => entry.definitionId === card.definitionId).length > 1;
        return result(duplicate && card.primaryType !== "event" ? 10 - this.value(card) : -10, "Cycle redundant cards, retaining unique options");
      }
      if (decision.kind === "sponsor-destination") return result(option.id === view.recipient ? 100 : -10, "Keep recruitment in our faction");
      if (decision.kind === "vote" && option.id === "yes" && view.conflicts.some(conflict => conflict.initiatorSeat === view.recipient && conflict.won)) return result(15, "Support a vote following our successful conflict");
      if (decision.kind === "sponsor-pick" && option.influenceCost !== undefined) {
        const sponsor = cardByRef.get(option.id);
        return result(1000 - option.influenceCost * 4 - (sponsor ? 0.1 + this.value(sponsor) / 100 : 0), "Use the cheapest offered sponsor, preserving readiness on ties");
      }
      if (decision.kind === "sponsor-pick" && option.id === "faction") return result(100, "Preserve character readiness with faction sponsorship");
      const selected = cardByRef.get(option.id);
      if (selected && decision.kind === "target" && decision.sourceRef) {
        const value = boostValue(cardByRef.get(decision.sourceRef), selected, false);
        if (value > 0) return result(value, "Target our ready character that can close the conflict deficit");
      }
      if (selected && decision.kind === "sponsor-pick") return result(30 - this.value(selected), "Rotate the least versatile available sponsor");
      if (selected && decision.kind === "list") return result(-this.value(selected), "Conservative mandatory card selection");
      // Target decisions can identify public conflicts directly (for agenda support).
      const targetConflict = view.conflicts.find(conflict => conflict.id === option.id);
      if (targetConflict) return result(targetConflict.initiatorSeat === view.recipient ? 50 : -10, "Prefer our own conflict for unresolved targeting");
      return result(-20, "Unmodeled choice: deterministic legal fallback");
    });
    return ranked.map(option=>weightOption(option,this.profile)).sort((a, b) => b.score - a.score || decision.options.findIndex(option => option.id === a.id) - decision.options.findIndex(option => option.id === b.id));
  }

  async decide(input: Input) {
    const ranked = this.rank(input), decision = input.observation.pending!.decision!;
    const positive = ranked.filter(option => option.score > 0);
    if (!positive.length) {
      // Mandatory development decisions still have opportunity costs. Do not
      // discard their ranking merely because every legal alternative is bad.
      if (decision.min > 0 && decision.options.some(option => option.development || option.developmentChoices?.length || option.recoveryChoices?.length) &&
          !decision.options.some(option => ["pass", "decline", "none", "abstain"].includes(option.id)))
        return decisionCommand(input.observation, ranked.slice(0, decision.min).map(option => option.id));
      return this.fallback.decide(input);
    }
    const count = Math.max(decision.min, Math.min(decision.max, positive.length));
    return decisionCommand(input.observation, ranked.slice(0, count).map(option => option.id));
  }
}
