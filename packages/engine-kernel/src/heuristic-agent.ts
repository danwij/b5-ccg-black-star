import { checkPlanningDeadline } from "./planning-deadline";
import {monitoredControllerChoice,monitoredNegotiationReply} from "./monitored-controller";
import {deckKnowledgeFor,drawPairProbabilities} from "./deck-knowledge";
import { resolveComputerProfile, weightOption, type ComputerProfile } from "./computer-profile";
import { activatedOf, getBehavior, type EffectOp } from "@b5/card-behaviors";
import type { ChoiceOption, RecoveryPreview, AbilityDevelopmentPreview, AbilityPaymentPreview, AbilityName, CardDefinition, DecisionAgent, PublicCard } from "@b5/rules-api";
import { planAbilityPayment } from "./ability-payment-plan";
import { decisionCommand, LegalPassAgent } from "./agents";

type Input = Parameters<DecisionAgent["decide"]>[0];
export interface ScoredAgentOption { id: string; score: number; reason: string; factors?: Record<string, number>; coverage?:"modeled"|"unmodeled" }

/** First deterministic baseline. Scores are preferences, not forecasts or simulated rules. */
export class HeuristicAgent implements DecisionAgent {
  agentType = "heuristic";
  agentVersion = "0.66.0";
  private readonly definitions: Map<string, Pick<CardDefinition, "behaviorRefsByRuleset" | "printedAbilities" | "printedCost" | "printedRace" | "primaryType" | "boldTraits" | "printedMarks">>;
  private readonly fallback = new LegalPassAgent();

  private readonly profile:ComputerProfile;
  constructor(definitions: Iterable<CardDefinition>, profile?:ComputerProfile) {
    this.profile=resolveComputerProfile(profile);
    // Only public card definitions; never accept an engine or match state here.
    // Retain only the public fields this policy reads; preserve caller isolation.
    this.definitions = new Map();
    for (const card of definitions) this.definitions.set(card.id, structuredClone({
      behaviorRefsByRuleset: card.behaviorRefsByRuleset, printedAbilities: card.printedAbilities,
      printedCost: card.printedCost, printedRace: card.printedRace, primaryType: card.primaryType, boldTraits: card.boldTraits, printedMarks: card.printedMarks,
    }));
  }

  private behavior(card: PublicCard | undefined) {
    const ref = card?.definitionId && this.definitions.get(card.definitionId)?.behaviorRefsByRuleset["published-original-v1"];
    return ref ? getBehavior(ref) : undefined;
  }

  /** Preserve finite income investments for growth beyond the ordinary ten-rating build limit. */
  private influenceInvestment(rule:ReturnType<typeof getBehavior>):boolean {
    if(rule?.agenda?.sponsorCorpsIncomeBelow!==undefined)return false;
    const income=(ops:readonly EffectOp[]|undefined)=>!!ops?.length&&ops.every(op=>op.op==="gainInfluence"||op.op==="drawCards"||op.op==="gainBabylonInfluence")&&ops.some(op=>op.op==="gainInfluence"&&op.amount>0);
    return !!((rule?.character?.directInfluenceRatingBonus??0)>0||(rule?.enhancement?.hostControllerInfluence??0)>0||(rule?.enhancement?.directSponsorRatingBonus??0)>0||(rule?.fleet?.gainInfluenceWhenRotated??0)>0||income(rule?.event?.ops)||income(rule?.conflict?.onWin)||income(activatedOf(rule)?.ops));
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
      (conflict.racialFleetSkirmish || conflict.verdict === "saber-rattling" ? 12 : 0) +
      (conflict.gunboatDiplomacy ? 24 : conflict.limitedStrike || conflict.knowledgePowerChoice ? 12 : 0);
  }

  private complexReplacementScore(input:Input,quote:NonNullable<ChoiceOption["replacement"]>,plan:NonNullable<NonNullable<ChoiceOption["replacement"]>["plans"]>[number]):number {
    const view=input.observation,own=view.factions.find(f=>f.seatId===view.recipient)!,ours=plan.controllerSeat===view.recipient;
    const sign=(seat:string)=>seat===view.recipient?1:-1;
    const cost=quote.influenceCost+(plan.additionalInfluenceCost??0);
    let value=(quote.targetRef?-8:0)-cost*3-8*cost/Math.max(1,own.availableInfluence);
    if(cost>own.availableInfluence)return -100;
    const assetValue=(definitionId:string)=>12+Math.min(16,Object.values(this.definitions.get(definitionId)?.printedAbilities??{}).reduce((n,v)=>n+(v??0),0));
    for(const card of plan.returnedCards??[])value+=sign(card.seatId)*assetValue(card.definitionId);
    for(const card of plan.removedCards??[])value-=sign(card.seatId)*assetValue(card.definitionId);
    for(const p of plan.power){value+=sign(p.seatId)*(p.after-p.before)*32;if(p.blockedBefore!==p.blockedAfter)value+=sign(p.seatId)*(p.blockedAfter?-1:1)*(50+(p.after>=view.manifest.victoryPower-2?120:0));}
    for(const p of plan.abilities)value+=sign(p.seatId)*(p.after-p.before)*3;
    for(const p of plan.marks)for(const mark of ["destiny","doom","strife","conspiracy","shadow","vorlon"] as const)value+=sign(p.seatId)*((p.after[mark]??0)-(p.before[mark]??0))*(mark==="doom"?-5:4);
    value+=(ours?-1:1)*(quote.lostLeadership*25+quote.lostCommitments*60);
    const incoming=view.hand.find(c=>c.viewRef===quote.incomingRef),old=view.cards.find(c=>c.viewRef===quote.targetRef);
    const next=activatedOf(this.behavior(incoming)),previous=activatedOf(this.behavior(old));
    value+=sign(plan.controllerSeat)*(Math.max(0,this.reward(next?.ops))-Math.max(0,this.reward(previous?.ops)))*1.5;
    return value;
  }

  private aftermathResolutionPlan(input:Input,quote:NonNullable<ChoiceOption["aftermathResolution"]>){
    const view=input.observation,cards=new Map(view.cards.filter(c=>!c.hidden).map(c=>[c.viewRef,c]));
    const payments=quote.payments.map(ref=>cards.get(ref)).filter((c):c is PublicCard=>Boolean(c)).sort((a,b)=>(this.value(a)/4+(quote.paymentInfluence[a.viewRef]??0)*4)-(this.value(b)/4+(quote.paymentInfluence[b.viewRef]??0)*4)||a.viewRef.localeCompare(b.viewRef));
    if(!quote.fullyModeled || quote.influenceCost>(view.factions.find(f=>f.seatId===view.recipient)?.availableInfluence??0))return {score:-100,count:1,payments};
    const effectValue=quote.effects.reduce((total,e)=>total+(e.seatId===view.recipient?1:-1)*e.amount*(e.kind==="damage"?-7:e.kind==="influence"?24:18),0);
    if(quote.kind==="alone")return {score:effectValue-8-quote.influenceCost*4,count:0,payments};
    if(quote.kind==="better-place"){
      const payer=payments[0],own=view.factions.find(f=>f.seatId===view.recipient);
      return {score:effectValue-8-quote.influenceCost*4-(payer?50+this.value(payer)*4+(own?.ambassadorViewRef===payer.viewRef?1000:0):1000),count:1,payments};
    }
    const plans=(quote.followups??[]).map(plan=>{
      const benefit=Math.max(0,...[...new Set(plan.definitionIds)].map(id=>{const ref=this.definitions.get(id)?.behaviorRefsByRuleset[view.manifest.rulesetId],effect=ref?getBehavior(ref)?.aftermath:undefined;return effect?.optionalFreeDrawCount && (view.deckCounts[view.recipient]??0)>2?55:this.reward(effect?.ops)*2;}));
      const cost=quote.influenceCost+payments.slice(0,plan.count).reduce((n,c)=>n+(quote.paymentInfluence[c.viewRef]??0),0);
      return {score:cost>(view.factions.find(f=>f.seatId===view.recipient)?.availableInfluence??0)?-100:benefit-8-cost*4-payments.slice(0,plan.count).reduce((n,c)=>n+5+this.value(c)/4,0),count:plan.count,payments};
    }).sort((a,b)=>b.score-a.score||a.count-b.count);
    return plans[0]??{score:-100,count:1,payments};
  }

  private recoveredEventScore(input:Input,quote:NonNullable<ChoiceOption["eventRetrieval"]>[number],sourceRef:string|undefined):number {
    const view=input.observation,card=view.cards.find(c=>c.viewRef===quote.targetRef);
    if(!card || card.hidden || !quote.followup || quote.followup.eventRetrieval)return -100;
    const recovered={...card,zone:"hand" as const,hidden:false},decision={...view.pending!.decision!,kind:"action" as const,sourceRef:undefined,options:[quote.followup],min:1,max:1};
    const observation={...view,cards:view.cards.map(c=>c.viewRef===sourceRef?{...c,zone:"discard" as const}:c.viewRef===recovered.viewRef?recovered:c),hand:[...view.hand.filter(c=>c.viewRef!==sourceRef),recovered],factions:view.factions.map(f=>f.seatId===view.recipient?{...f,availableInfluence:quote.availableInfluence,appliedInfluence:quote.appliedInfluence,temporaryInfluence:quote.temporaryInfluence}:f),pending:{...view.pending!,decision}};
    const score=this.rank({...input,observation,decision})[0]?.score??-100;
    return score-35-quote.influenceCost*3-8*quote.influenceCost/Math.max(1,view.factions.find(f=>f.seatId===view.recipient)!.availableInfluence)-12-(quote.heldAlternative?70:0);
  }

  rank(input: Input): ScoredAgentOption[] {
    checkPlanningDeadline();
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
      return { definitionId: entry.definitionId, count: entry.count, definition, effect: ref ? getBehavior(ref) : undefined };
    });
    const deckKnowledge=deckKnowledgeFor(view),remainingEntries=deckKnowledge?.compositionExact?deckEntries.flatMap(entry=>{const count=deckKnowledge.remaining?.find(c=>c.definitionId===entry.definitionId)?.count??0;return count?[{...entry,count}]:[];}):undefined;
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
    const hateValue=(quote:NonNullable<ChoiceOption["hateCrime"]>[number],outcome:NonNullable<ChoiceOption["hateCrime"]>[number]["outcomes"][number])=>{
      let value=outcome.power.reduce((n,p)=>n+(p.after-p.before)*(p.seatId===view.recipient?40:-14)+(p.seatId!==view.recipient&&p.before>=view.manifest.victoryPower&&p.after<view.manifest.victoryPower?120:0),0);
      const target=cardByRef.get(quote.targetRef);
      if(outcome.discardTarget && target&&!target.hidden)value+=(target.controllerSeat===view.recipient?-1:1)*(18+Math.min(24,this.value(target)*2));
      return value;
    };
    const hatePlan=(quote:NonNullable<ChoiceOption["hateCrime"]>[number],maximum=quote.supportCapacity-quote.oppositionCapacity)=>quote.outcomes.filter(o=>o.margin<=maximum).map(o=>({margin:o.margin,value:hateValue(quote,o)})).filter(o=>o.value>0).sort((a,b)=>(b.value-b.margin/4)-(a.value-a.margin/4))[0];
    const aftermathPlans=(decision.aftermathSetup??[]).filter(plan=>plan.extraFreeDraw>0 && view.hand.some(c=>c.viewRef===plan.sourceRef));
    const printedMargins=(conflict: typeof view.conflicts[number]) => conflict.hateCrime ? conflict.hateCrime.outcomes.filter(o=>hateValue(conflict.hateCrime!,o)>0).map(o=>o.margin) : conflict.currentStrength ?
      [conflict.currentStrength.requiredMargin,...(conflict.currentStrength.bonusMargin!==undefined?[conflict.currentStrength.bonusMargin]:[])] : [];
    const rewardMargins=(conflict: typeof view.conflicts[number]) => [...new Set([...printedMargins(conflict),
      ...aftermathPlans.filter(p=>p.conflictId===conflict.id).map(p=>p.requiredMargin)])];
    const marginReward=(conflict: typeof view.conflicts[number], threshold:number) => conflict.hateCrime?.outcomes.some(o=>o.margin===threshold) ? Math.min(170,Math.max(0,hateValue(conflict.hateCrime,conflict.hateCrime.outcomes.find(o=>o.margin===threshold)!))*3) : printedMargins(conflict).includes(threshold)?170:55;
    const availableSupport=(conflict: typeof view.conflicts[number]) => decision.options.filter(o=>o.id.startsWith("support:") && o.id.endsWith(`:${conflict.id}`))
      .reduce((sum,o)=>sum+(cardByRef.get(o.id.split(":")[1])?(o.participationStrength??participationStrength(cardByRef.get(o.id.split(":")[1])!,conflict)):0),0);
    const desiredMargin = (conflict: typeof view.conflicts[number], includeAftermath=true) => {
      const strength=conflict.currentStrength;if(!strength)return undefined;
      const achievable=strength.support+availableSupport(conflict)-strength.opposition;
      if(conflict.hateCrime)return hatePlan(conflict.hateCrime,achievable)?.margin??0;
      return Math.max(strength.requiredMargin,...(includeAftermath?rewardMargins(conflict):printedMargins(conflict)).filter(t=>t<=achievable));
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
        const margin = Math.max(current.requiredMargin,...rewardMargins(conflict).filter(t=>t<=current.support-current.opposition+base+gain));
        const deficit = margin - (current.support - current.opposition);
        if (base > 0 && deficit > base && base + gain >= deficit) value = Math.max(value, (printedMargins(conflict).includes(margin)?125:55) - (base + gain - deficit) / 10 - (event.influenceCost ?? 0));
      }
      return value;
    };
    const controlTargetValue = (effect: NonNullable<ReturnType<typeof getBehavior>>, targetRef: string): number => {
      const conflict = effect.conflict;
      if (!conflict) return 0;
      const rival = rivals.find(f => f.seatId === targetRef);
      if (conflict.inspectionReward === "first-psi-hand-discard")
        return rival ? Math.min(24, (view.opponentHandCounts[rival.seatId] ?? 0) * 4) : 0;
      const target = cardByRef.get(targetRef);
      if (!target || target.hidden || target.controllerSeat === view.recipient ||
          !rivals.some(f => f.seatId === target.controllerSeat) || !["support", "innerCircle", "agenda"].includes(target.zone)) return 0;
      const value = this.value(target);
      if (conflict.discardConflictTargetIfWonBy) return 18 + Math.min(24, value * 2);
      if (conflict.targetAnyInPlay && effect.enhancement?.blankHostWhileAttached) {
        // Blanking removes text, not printed abilities. Do not value a vanilla body as removal.
        const rule = this.behavior(target);
        const text = rule?.character ?? rule?.fleet ?? rule?.location ?? rule?.group ?? rule?.agenda ?? rule?.enhancement;
        const alreadyBlanked = view.cards.some(c => c.attachedTo === targetRef && !c.hidden && this.behavior(c)?.enhancement?.blankHostWhileAttached);
        return text && Object.keys(text).length && !alreadyBlanked ? 16 + Math.min(18, Object.keys(text).length * 3) : 0;
      }
      if (conflict.rebellionLocation) {
        const alreadyRebelling = view.cards.some(c => !c.hidden && c.attachedTo === targetRef && this.behavior(c)?.conflict?.rebellionLocation);
        return alreadyRebelling ? 0 : 16 + Math.min(18, this.ability(target, "military"));
      }
      if (conflict.psiAttackSustain) {
        const cheapest = Math.min(Infinity, ...ready.filter(c => c.primaryType === "character" && this.ability(c, "psi") > 0).map(c => this.value(c)));
        return target.neutralized ? 0 : Math.max(0, 12 + value * 2 - cheapest);
      }
      // The victim chooses Blackmail's consequence; do not assume that we gain control.
      if (conflict.verdict === "blackmail") return 12 + Math.min(12, value);
      return 0;
    };
    const isControl = (effect: ReturnType<typeof getBehavior>) => !!effect?.conflict &&
      (!!effect.conflict.discardConflictTargetIfWonBy && !effect.conflict.loseBabylonInfluencePerWinMargin || !!effect.conflict.rebellionLocation || !!effect.conflict.psiAttackSustain ||
       effect.conflict.verdict === "blackmail" || effect.conflict.inspectionReward === "first-psi-hand-discard" ||
       !!effect.conflict.targetAnyInPlay && !!effect.enhancement?.blankHostWhileAttached);
    const controlDeclaration = (effect: NonNullable<ReturnType<typeof getBehavior>>, targets: string[]) => {
      const conflict = effect.conflict!;
      const capacity = ready.filter(c => !c.hidden && ["character", "fleet"].includes(c.primaryType ?? ""))
        .reduce((n, c) => n + Math.max(...[conflict.conflictType, ...(conflict.allowAlternateParticipation ?? [])].map(a => this.ability(c, a))), 0);
      const required = Math.max(1, conflict.rewardMargin ?? 1, conflict.discardConflictTargetIfWonBy ?? 0);
      return Math.max(-10, ...targets.map(ref => {
        const value = controlTargetValue(effect, ref), target = cardByRef.get(ref);
        const seat = target?.controllerSeat ?? ref;
        const defense = view.cards.filter(c => !c.hidden && c.controllerSeat === seat && !c.rotated && !c.neutralized &&
          ["support", "innerCircle"].includes(c.zone) && ["character", "fleet"].includes(c.primaryType ?? ""))
          .reduce((n, c) => n + Math.max(...[conflict.conflictType, ...(conflict.allowAlternateOpposition ?? [])].map(a => this.ability(c, a))), 0);
        const automatic = conflict.automaticOpposition + (conflict.rebellionLocation && target ? Math.ceil(this.ability(target, "military") / 5) : 0);
        if (value <= 0 || capacity < automatic + defense + required) return -10;
        const bonus = conflict.bonusGainInfluenceIfWonBy && capacity >= automatic + defense + conflict.bonusGainInfluenceIfWonBy ? 12 : 0;
        // Initiating Attacking Pawns gives Doom; modest cost even when removal is useful.
        return 25 + value + bonus - (conflict.onInitiateAmbassadorMarks?.mark === "doom" ? 8 : 0);
      }));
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
    const traits = (card: PublicCard) => card.effectiveTraits ?? [...(card.definitionId ? this.definitions.get(card.definitionId)?.boldTraits ?? [] : []), ...(card.acquiredTraits ?? [])];
    const speciesAmbassador = (card: PublicCard) => card.race === "Non-Aligned" && traits(card).includes("Species Ambassador");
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
      // Explicitly reviewed deck engines. Values are conservative board estimates,
      // never assumed future draws or authoritative victory calculations.
      const id = this.behavior(card)?.id;
      const boardCharacters = mine.filter(c => c.primaryType === "character");
      const existing = agendas.some(c => c.viewRef === card.viewRef);
      let deckEngine = false;
      if (id === "agenda.servants-of-order" || id === "agenda.growth-in-chaos") {
        const plan = effect!.powerPerFactionMark!;
        const total = boardCharacters.reduce((n,c) => n + (c.marks[plan.mark] ?? 0), 0);
        const removedMarks = existing ? 0 : agendas.reduce((n,c) => n + (this.behavior(c)?.agenda?.ambassadorMarks?.[plan.mark] ?? 0), 0);
        power += Math.floor(Math.max(0, total - removedMarks + (existing ? 0 : 1)) / plan.per);
        development = deckEntries.some(e => e.effect?.event?.ops.some(op => op.op === "addMark" && op.mark === plan.mark)) ? 32 : 0;
        deckEngine = true;
      } else if (id === "agenda.disciple-of-light") {
        development = own.influenceRating >= 10 && deckEntries.some(e => e.effect?.agenda?.powerPerFactionMark?.mark === "vorlon") ? 24 : 4;
        deckEngine = true;
      } else if (effect?.safetyInNumbers) {
        power += Math.floor(boardCharacters.filter(c => c.zone === "innerCircle" && speciesAmbassador(c)).length / 2);
        defense = Math.min(12, boardCharacters.filter(c => c.race === "Non-Aligned").length * 2);
        deckEngine = true;
      } else if (id === "agenda.fulcrum-of-power") {
        development = 20 + Math.min(18, boardCharacters.filter(c => c.zone === "innerCircle" && speciesAmbassador(c)).length * 3);
        deckEngine = true;
      } else if (effect?.homeCouncil) {
        const member = effect.homeCouncil.member;
        support = boardCharacters.filter(c => (member.traits ?? []).some(t => traits(c).some(v => v.includes(t)))).length * member.amount * 4;
        development = 8;
        deckEngine = true;
      } else if (effect?.declarationConflict?.behaviorId === "conflict.knowledge-is-power") {
        const strength = ready.reduce((n,c) => n + this.ability(c,"intrigue"),0);
        development = own.influenceRating >= 10 && strength >= 10 ? 42 : 8;
        support = 8;
        deckEngine = true;
      } else if (effect?.sponsorCorpsIncomeBelow) {
        development = own.influenceRating < effect.sponsorCorpsIncomeBelow ? 50 : 0;
        deckEngine = true;
      } else if (effect?.oppositionLossPermanentPower) {
        defense = own.influenceRating >= 10 ? 40 : 8;
        deckEngine = true;
      }
      const modeled = new Set(["hidden", "major", "blocksStandardVictory", "powerPerReadyFleetUnmodifiedAbove", "powerPerReadyCharacterAbilityTotal", "activated", "fleetMilitaryWhenControllerTargeted"]);
      const understood = !!effect && !effect.hidden && !effect.major && !effect.blocksStandardVictory && Object.keys(effect).every(key => modeled.has(key)) &&
        (!effect.activated || !!effect.activated.fixedRewardSupport && !effect.activated.ops.length && Object.keys(effect.activated).every(key => ["rotate", "target", "conflictType", "requireFactionInfluenceReward", "fixedRewardSupport", "validateTargets", "ops"].includes(key)));
      return { power: power * 24, support, defense, development, markPlan, understood: understood || markPlan || deckEngine };
    };
    const fleetFactors = (card: PublicCard, price: number, planAgendas=agendas): Record<string, number> => {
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
        if (conflict.war) for (const agenda of planAgendas) {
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
      for (const agenda of planAgendas) {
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
    const rotationOpportunity = (ref: string, committedConflictId?: string): number => {
      const card = cardByRef.get(ref);
      if (!card) return 1000;
      let conflictValue = 0;
      for (const conflict of view.conflicts) {
        const current = conflict.currentStrength;
        if (!current || conflict.faceDown || conflict.status !== "initiated" || conflict.id === committedConflictId) continue;
        const ability = participationStrength(card, conflict);
        if (ability <= 0) continue;
        const margin = current.support - current.opposition;
        if (conflict.initiatorSeat === view.recipient && margin < (desiredMargin(conflict) ?? current.requiredMargin)) {
          const offered = decision.options.filter(o => o.id.startsWith("support:") && o.id.endsWith(`:${conflict.id}`));
          const contribution = offered.find(o => o.id === `support:${ref}:${conflict.id}`);
          // The ordinary action menu supplies native legal strength. At payment
          // prompts retain the public live-conflict readiness cost as well.
          const needed = (desiredMargin(conflict) ?? current.requiredMargin) - margin;
          const total = availableSupport(conflict);
          const amount = contribution?.participationStrength ?? ability;
          const breaksPlan = !!contribution && total >= needed && total - amount < needed;
          conflictValue = Math.max(conflictValue, breaksPlan ? 170 : 40 + Math.min(40, ability * 3));
        }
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
      const activated = activatedOf(this.behavior(card));
      const otherAction = activated && !activated.allowRotated ? 5 : 0;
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
      let reward = 0, participationActionCost = 0, followupOpportunity = 0;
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
          for (const threshold of rewardMargins(conflict)) {
            const needed = ownSupport ? threshold - margin : margin - threshold + 1;
            if (needed > base + Math.max(direct, target.alternativeAmount ?? 0) && needed <= base + target.amount) {
              const benefit = marginReward(conflict,threshold) - Math.max(0, base + target.amount - needed) / 10;
              const followup = contribution.committed ? 0 : 3;
              const extra = target.followupLeaderRef ? rotationOpportunity(target.followupLeaderRef) + 15 : 0;
              if (benefit - followup - extra > reward - participationActionCost - followupOpportunity) {
                reward = benefit; participationActionCost = followup; followupOpportunity = extra;
              }
            }
          }
        }
      }
      const factors = { reachableReward: reward, followupOpportunity: -followupOpportunity, participationActionCost: -participationActionCost, readinessOpportunity: preview.rotatesSource === false ? 0 : -rotationOpportunity(preview.sourceRef),
        cardOpportunity: preview.consumesSource ? -8 : 0,
        influenceOpportunity: -spendingCost(preview.influenceCost), actionCost: -5 };
      return { score: Object.values(factors).reduce((sum, value) => sum + value, 0), factors };
    };
    const supportAssetScore=(quote:NonNullable<ChoiceOption["supportAssets"]>[number])=>{
      const target=cardByRef.get(quote.targetRef),source=cardByRef.get(quote.development.sourceRef),total=quote.influenceCost+quote.development.influenceCost;
      if(!target || target.hidden || target.controllerSeat!==view.recipient || target.neutralized || total>own.availableInfluence)return -1000;
      const tactical=Math.max(0,developmentScore({...quote.development,rotatesSource:false,consumesSource:false,influenceCost:0}).score);
      const potential=Math.max(0,...quote.development.targets.map(t=>{const matching=deckEntries.reduce((n,e)=>n+(e.effect?.conflict?.conflictType===t.ability?e.count:0),0);return t.amount>0 && matching>0 ? (quote.recurring?20:8)+Math.min(8,matching)*2+t.amount*7 : 0;}));
      const key=activatedOf(this.behavior(source))?.sustainedBoost?.exclusiveTargetKey;
      const redundant=key?mine.filter(c=>activatedOf(this.behavior(c))?.sustainedBoost?.exclusiveTargetKey===key).length*35:0;
      return Math.max(tactical,potential)-redundant-spendingCost(total)-(quote.rotationRef?rotationOpportunity(quote.rotationRef):0)-13;
    };
    const weaponSuppressionScore=(quote:NonNullable<ChoiceOption["weaponSuppression"]>[number])=>{
      const conflict=view.conflicts.find(c=>c.id===quote.conflictId),strength=conflict?.currentStrength;if(!conflict||!strength||quote.influenceCost>own.availableInfluence)return -1000;
      const ownConflict=conflict.initiatorSeat===view.recipient,rival=rivals.find(f=>f.seatId===conflict.initiatorSeat);let reward=0;
      for(const threshold of rewardMargins(conflict))if(ownConflict&&quote.beforeMargin<threshold&&quote.afterMargin>=threshold || !ownConflict&&rival&&rival.power>=view.manifest.victoryPower-2&&quote.beforeMargin>=threshold&&quote.afterMargin<threshold)reward=Math.max(reward,marginReward(conflict,threshold));
      return reward+quote.ownDamageAvoided*14-quote.enemyDamageAvoided*14+quote.ownNeutralizationsAvoided*100-quote.enemyNeutralizationsAvoided*100+Math.max(0,quote.enemyLoss)*2-Math.max(0,quote.ownLoss)*6-spendingCost(quote.influenceCost)-(quote.rotationRef?rotationOpportunity(quote.rotationRef):0)-8;
    };
    const retrievalScore=(q:NonNullable<ChoiceOption["retrievalChoices"]>[number])=>{
      if(own.influenceRating<10&&this.influenceInvestment(this.behavior(cardByRef.get(q.targetRef)))||!q.requirementsMet || q.recruitCost===undefined || q.influenceCost+q.recruitCost>own.availableInfluence)return -100;
      const printed=Object.values(q.abilities).reduce((n,v)=>n+(v??0),0);
      const scarcity=mine.filter(c=>c.primaryType==="character"&&!c.neutralized).length<3?35:0;
      return Math.min(80,printed*4)+scarcity-spendingCost(q.influenceCost+q.recruitCost)-18-(q.heldAlternative?70:0);
    };
    const protectionScore = (quotes: NonNullable<ChoiceOption["protectionChoices"]>) => {
      return quotes.map(q => {
        const host=cardByRef.get(q.hostRef), target=cardByRef.get(q.protectedRef);
        const safe=host && target && !host.hidden && !target.hidden && !host.rotated && !host.neutralized && host.controllerSeat===view.recipient && target.controllerSeat===view.recipient && host.viewRef!==target.viewRef;
        const factors={protectedThreat: safe && q.threats>0 ? 65+Math.min(3,q.threats)*8+(target.viewRef===own.ambassadorViewRef?20:0) : 0,
          guardianCapacity:safe?Math.min(18,Math.max(-30,(q.hostCapacity-q.protectedCapacity)*3)):0,
          guardianOpportunity:safe?-Math.max(0,this.value(host)-this.value(target))*3:0,
          rotationOpportunity:q.rotationRef?-rotationOpportunity(q.rotationRef):0,influenceOpportunity:-spendingCost(q.influenceCost),cardOpportunity:-8,actionCost:-5};
        return {quote:q,score:safe && q.hostCapacity>0 ? Object.values(factors).reduce((n,v)=>n+v,0) : -1000,factors};
      }).sort((a,b)=>b.score-a.score)[0];
    };
    const psiInspectionValue = (targetSeat?: string, price=0) => {
      const capacity=ready.filter(c=>c.primaryType==="character").reduce((n,c)=>n+this.ability(c,"psi"),0);
      const defense=Math.max(0,...rivals.map(r=>view.cards.filter(c=>!c.hidden && c.controllerSeat===r.seatId && !c.rotated && !c.neutralized && c.primaryType==="character" && ["support","innerCircle"].includes(c.zone)).reduce((n,c)=>n+this.ability(c,"psi"),0)));
      const target=targetSeat?rivals.find(r=>r.seatId===targetSeat):undefined;
      const available=targetSeat?(view.deckCounts[targetSeat]??0):Math.max(0,...rivals.map(r=>view.deckCounts[r.seatId]??0));
      return capacity>=defense+2 && available>=2 ? 35+Math.min(12,capacity-defense)+(target && target.power>=view.manifest.victoryPower-2?10:0)-spendingCost(price) : -20;
    };
    const cancelValue = (id: string) => {
      const conflict=view.conflicts.find(c=>c.id===id), current=conflict?.currentStrength;
      if(!conflict || conflict.faceDown || conflict.initiatorSeat===view.recipient || !current || current.support<current.opposition+current.requiredMargin)return -20;
      const rival=rivals.find(r=>r.seatId===conflict.initiatorSeat);
      return (rival && rival.power>=view.manifest.victoryPower-3 ? 160 : 55) - spendingCost(1) - (!view.globals.shadowWar && view.globals.vorlonInfluence>=18 ? 40 : 0);
    };
    const markGate = (effect: ReturnType<typeof getBehavior>) => effect?.character?.entryFactionMarksRequired ?? effect?.character?.sponsorMarksRequired ??
      effect?.fleet?.sponsorMarksRequired ?? effect?.group?.sponsorMarksRequired ?? effect?.enhancement?.sponsorMarksRequired ??
      effect?.event?.requireFactionMarks ?? effect?.conflict?.requireFactionMarks;
    const usefulHandCount = (excludedRef?: string, payment?: {mark: import("@b5/rules-api").MarkName; remaining: number}): number => {
      const useful = new Set<string>();
      for (const c of view.hand) {
        const effect=this.behavior(c), gate=markGate(effect);
        if(c.viewRef===excludedRef || payment && gate?.mark===payment.mark && gate.amount>payment.remaining || cost(c)>own.availableInfluence || mine.some(m=>m.definitionId===c.definitionId))continue;
        const offered=decision.options.some(o=>o.id===`sponsor:${c.viewRef}` || o.id===`play:${c.viewRef}` || o.id===`aftermath:${c.viewRef}`);
        const recruit=["character","fleet","group","enhancement"].includes(c.primaryType??"") && offered;
        const conflict=effect?.conflict && this.conflictReward(effect.conflict)>0 && ready.some(r=>this.ability(r,effect.conflict!.conflictType)>0);
        const event=offered && effect?.event && (this.reward(effect.event.ops)>0 || effect.event.ops.some(op=>op.op==="addMark") || effect.id==="event.you-are-not-ready" && view.conflicts.some(c=>cancelValue(c.id)>0));
        if(recruit || conflict || event)useful.add(c.definitionId??c.viewRef);
      }
      return useful.size;
    };
    const stagedPlan = decision.abilityPayment ? paymentPlan(decision.abilityPayment) : undefined;
    const fixedSupportScore=(q:NonNullable<ChoiceOption["fixedSupport"]>[number])=>{
      if(q.rotationRisk||q.influenceCost>own.availableInfluence+own.temporaryInfluence)return -1000;
      let benefit=0;
      if(q.conflictId){
        const conflict=view.conflicts.find(c=>c.id===q.conflictId);
        if(conflict?.initiatorSeat===view.recipient && q.beforeMargin!==undefined && q.afterMargin!==undefined){
          for(const threshold of rewardMargins(conflict))if(q.beforeMargin<threshold&&q.afterMargin>=threshold)benefit=Math.max(benefit,marginReward(conflict,threshold));
          if(benefit && q.beneficiarySeats.some(id=>id!==view.recipient&&rivals.some(r=>r.seatId===id&&r.power>=view.manifest.victoryPower-2)))benefit-=300;
        }
      }else if(q.recurring && own.race==="Centauri" && own.influenceRating>=10){
        // A disclosed deck plan, not a promise of future draws or declarations.
        const matching=deckEntries.reduce((n,e)=>n+(e.effect?.conflict?.conflictType===q.ability && e.effect.conflict.onWin?.some(op=>op.op==="gainInfluence"&&op.amount>0)?e.count:0),0);
        if(matching && view.hand.some(c=>{const rule=this.behavior(c)?.conflict;return rule?.conflictType===q.ability&&rule.onWin?.some(op=>op.op==="gainInfluence"&&op.amount>0);}))benefit=25+Math.min(3,matching)*10+q.amount*3;
      }
      if(q.recurring && q.conflictId)benefit*=0.6;
      if(q.recurring)benefit-=mine.filter(c=>this.behavior(c)?.id==="group.influential-lords").length*35;
      return benefit-spendingCost(q.influenceCost)-(q.rotationRef?rotationOpportunity(q.rotationRef):0)-(q.recurring?13:rotationOpportunity(q.sourceRef)+3);
    };
    const aftermathDevelopmentScore=(q:NonNullable<ChoiceOption["aftermathDevelopment"]>[number])=>{
      const target=cardByRef.get(q.targetRef),mineDelta=q.outcome.abilities.find(f=>f.seatId===view.recipient);
      if(!target||target.hidden||q.recipientSeat!==view.recipient||q.influenceCost>own.availableInfluence+own.temporaryInfluence)return -1000;
      let benefit=(mineDelta?mineDelta.after-mineDelta.before:0)*8;
      for(const f of q.outcome.power){const delta=f.after-f.before;benefit+=delta*(f.seatId===view.recipient?24:-30);if(f.seatId===view.recipient&&!f.blockedBefore&&f.blockedAfter)benefit-=400;}
      if(q.promoted)benefit+=35+Math.min(12,q.promotionBefore??0)*3-Math.max(0,own.innerCircle-3)*8;
      else if(q.promotionBefore!==undefined && q.promotionAfter!==undefined && q.promotionAfter<=own.influenceRating && (own.innerCircle<3 || speciesAmbassador(target)&&deckEntries.some(e=>e.effect?.agenda?.safetyInNumbers||e.effect?.agenda?.speciesInnerCircleAllowance)) && this.value(target)>0)
        benefit+=Math.max(0,q.promotionBefore-q.promotionAfter)*7-10;
      return benefit-spendingCost(q.influenceCost)-8;
    };
    const threatDeltaValue=(threats:NonNullable<ChoiceOption["contextualControl"]>[number]["threats"])=>{let value=0;
      const attacks=threats.map(v=>{const card=cardByRef.get(v.targetRef),value=(v.damageBefore-v.damageAfter)*4+(Number(v.neutralizationBefore)-Number(v.neutralizationAfter))*(35+Math.min(40,(card?this.value(card):0)*3));return {...v,value:value*(v.seatId===view.recipient?1:-1)};}).sort((a,b)=>Math.abs(b.value)-Math.abs(a.value));
      const attackers=new Set<string>(),victims=new Set<string>();for(const v of attacks)if(!attackers.has(v.attackerRef)&&!victims.has(v.targetRef)){value+=v.value*0.65;attackers.add(v.attackerRef);victims.add(v.targetRef);}
      return value;
    };
    const controlScore=(q:NonNullable<ChoiceOption["contextualControl"]>[number])=>{
      if(q.influenceCost>own.availableInfluence+own.temporaryInfluence)return -1000;
      let benefit=q.kind==="ready"?opportunityValue(q.outcome.power,[])+(q.incomePlans?opportunityPlansValue(q.incomePlans.after)-opportunityPlansValue(q.incomePlans.before):0):0;
      for(const p of q.kind==="ready"?[]:q.outcome.power){const delta=p.after-p.before;benefit+=delta*(p.seatId===view.recipient?32:-28);if(p.seatId===view.recipient&&!p.blockedBefore&&p.blockedAfter)benefit-=500;}
      let potentialGain=0,potentialLoss=0;
      for(const c of q.conflicts){
        if(q.incomePlans&&[...q.incomePlans.before,...q.incomePlans.after].some(p=>p.id===c.conflictId))continue;
        const conflict=view.conflicts.find(f=>f.id===c.conflictId),ours=c.capacities.find(f=>f.seatId===view.recipient);if(!conflict||!ours)continue;
        const oursInitiates=conflict.initiatorSeat===view.recipient;
        if(!oursInitiates&&!rivals.some(f=>f.seatId===conflict.initiatorSeat&&f.power>=view.manifest.victoryPower-2))continue;
        const initiator=c.capacities.find(f=>f.seatId===conflict.initiatorSeat);if(!initiator)continue;
        const delta=(before:number,after:number)=>rewardMargins(conflict).reduce((n,threshold)=>n+(before<threshold&&after>=threshold?1:before>=threshold&&after<threshold?-1:0)*marginReward(conflict,threshold)*(oursInitiates?1:-1),0);
        const committed=delta(c.beforeMargin,c.afterMargin);benefit+=committed;
        const before=oursInitiates?c.beforeMargin+ours.supportBefore-c.capacities.filter(f=>f.seatId!==view.recipient).reduce((n,f)=>n+f.opposeBefore,0):c.beforeMargin+initiator.supportBefore-ours.opposeBefore;
        const after=oursInitiates?c.afterMargin+ours.supportAfter-c.capacities.filter(f=>f.seatId!==view.recipient).reduce((n,f)=>n+f.opposeAfter,0):c.afterMargin+initiator.supportAfter-ours.opposeAfter;
        const extra=delta(before,after)-committed;potentialGain=Math.max(potentialGain,extra);potentialLoss=Math.min(potentialLoss,extra);
      }
      // A ready character cannot supply its possible contribution to every conflict.
      benefit+=potentialGain+potentialLoss;
      benefit+=threatDeltaValue(q.threats);
      let recruitmentGain=0,recruitmentLoss=0;
      for(const r of q.recruits){const card=cardByRef.get(r.cardRef);if(!card||this.value(card)<=0||q.kind==="ready"&&own.influenceRating<10&&this.influenceInvestment(this.behavior(card)))continue;let value=0;if(r.afterCost===undefined&&r.beforeCost!==undefined)value=-Math.min(35,this.value(card)*4);else if(r.afterCost!==undefined&&r.beforeCost===undefined)value=Math.min(35,this.value(card)*4);else if(r.afterCost!==undefined&&r.beforeCost!==undefined)value=(r.beforeCost-r.afterCost)*5;recruitmentGain=Math.max(recruitmentGain,value);recruitmentLoss=Math.min(recruitmentLoss,value);}
      benefit+=recruitmentGain+recruitmentLoss;
      for(const loss of q.losses){const card=cardByRef.get(loss.ref),value=card?this.value(card):0;benefit-=loss.damage*5+(loss.neutralized?25+value*4:0)+(loss.removed?value*5:0);}
      if(q.recurring)benefit*=0.65;
      const chaos=mine.reduce((n,c)=>n+(c.chaos??0),0);
      return benefit-spendingCost(q.influenceCost)-q.rotationRefs.reduce((n,ref)=>n+rotationOpportunity(ref),0)-q.chaosCost*(chaos-q.chaosCost<2?14:7)-(q.kind==="chaos"?0:q.kind==="pain"&&actionSourceIsHand(q.sourceRef)?16:8);
    };
    const actionSourceIsHand=(ref:string)=>view.hand.some(c=>c.viewRef===ref);
    const nextConflictScore=(q:NonNullable<ChoiceOption["nextConflictPlan"]>):number=>{
      if(q.responses){if(!q.responses.options.length)return -100;const values=q.responses.options.map(o=>nextConflictScore(o.quote));return q.responses.chooserSeat===view.recipient?Math.max(...values):Math.min(...values);}
      let immediate=opportunityValue(q.power??[],q.rating??[]);
      for(const loss of q.losses??[]){const card=cardByRef.get(loss.ref);immediate-=loss.damage*5+(loss.neutralized?25+(card?this.value(card):0)*4:0)+(loss.removed?(card?this.value(card):0)*5:0);}
      if(q.influenceCost>own.availableInfluence+own.temporaryInfluence)return -1000;
      if(q.blocked||!q.additionalSlot||q.baselineSlots>2)return immediate-spendingCost(q.influenceCost)-8;
      const refs=[...new Set(q.candidates.flatMap(c=>c.participants.map(p=>p.ref)))].slice(0,24),variants:Array<{card:string;mask:number;cost:number;value:number}>=[];
      for(const c of q.candidates){const card=cardByRef.get(c.cardRef),rule=this.behavior(card)?.conflict;if(!card||!rule)continue;const value=this.conflictReward(rule)*6-spendingCost(c.influenceCost)-8;if(value<=0)continue;const people=c.participants.filter(p=>refs.includes(p.ref)).slice(0,10);const picks=people.flatMap((p,i)=>[[p],...people.slice(i+1).map(other=>[p,other])]).filter(ps=>ps.reduce((n,p)=>n+p.strength,0)>=c.automaticOpposition+c.requiredMargin+Math.ceil(c.rivalOpposition*0.5)).sort((a,b)=>a.length-b.length||a.reduce((n,p)=>n+p.strength,0)-b.reduce((n,p)=>n+p.strength,0)).slice(0,12);for(const ps of picks)variants.push({card:c.cardRef,mask:ps.reduce((n,p)=>n|(1<<refs.indexOf(p.ref)),0),cost:c.influenceCost,value});}
      const best=Array(4).fill(0) as number[];let visited=0;
      const walk=(index:number,mask:number,cards:Set<string>,cost:number,value:number)=>{if(++visited>4096)return;const n=cards.size;best[n]=Math.max(best[n],value);if(n>=Math.min(3,q.baselineSlots+1))return;for(let i=index;i<variants.length;i++){const v=variants[i];if((v.mask&mask)||cards.has(v.card)||cost+v.cost>own.influenceRating)continue;walk(i+1,mask|v.mask,new Set([...cards,v.card]),cost+v.cost,value+v.value);}};walk(0,0,new Set(),0,0);
      const baseline=Math.max(...best.slice(0,q.baselineSlots+1)),withExtra=Math.max(...best);
      return immediate+Math.max(0,withExtra-baseline)*0.65-spendingCost(q.influenceCost)-8;
    };
    const opportunityValue=(power:NonNullable<ChoiceOption["eventOpportunity"]>["cases"][number]["power"],rating:NonNullable<ChoiceOption["eventOpportunity"]>["cases"][number]["rating"])=>{
      let value=0;for(const p of power){const ours=p.seatId===view.recipient,sign=ours?1:-1;value+=sign*(p.after-p.before)*(ours?32:28);if(p.blockedBefore!==p.blockedAfter)value+=sign*(p.blockedAfter?-100:100);const winningBefore=!p.blockedBefore&&p.before>=view.manifest.victoryPower,winningAfter=!p.blockedAfter&&p.after>=view.manifest.victoryPower;if(winningBefore!==winningAfter)value+=sign*(winningAfter?220:-220);}
      for(const p of rating)value+=(p.seatId===view.recipient?1:-1)*(p.after-p.before)*24;
      return value;
    };
    const opportunityPlansValue=(plans:NonNullable<ChoiceOption["eventOpportunity"]>["before"])=>{
      let value=0;for(const seat of view.factions.filter(f=>!f.eliminated)){
        const feasible=plans.filter(p=>p.influenceCost<=seat.influenceRating&&p.seatId===seat.seatId&&(p.margin>=p.requiredMargin||p.contested&&p.contested.margin>=p.contested.requiredMargin));
        const actorGain=(p:{power:typeof plans[number]["power"];rating:typeof plans[number]["rating"]})=>p.power.reduce((n,d)=>n+(d.seatId===seat.seatId?1:-.5)*(d.after-d.before)*32,0)+p.rating.reduce((n,d)=>n+(d.seatId===seat.seatId?1:-.5)*(d.after-d.before)*24,0);
        // One best alternative per seat. A visible legal opponent is a conditional
        // contested scenario, never certain Total War income from automatic opposition.
        const choices=feasible.map(p=>{const chance=p.contested?.probability??0,base=p.margin>=p.requiredMargin,contested=p.contested&&p.contested.margin>=p.contested.requiredMargin?p.contested:undefined;
          return {plan:p,gain:(base?actorGain(p)*(1-chance):0)+(contested?actorGain(contested)*chance:0)-p.influenceCost*4,value:(base?opportunityValue(p.power,p.rating)*(1-chance):0)+(contested?opportunityValue(contested.power,contested.rating)*chance:0)-(seat.seatId===view.recipient?spendingCost(p.influenceCost):0)};
        }).filter(v=>v.gain>0).sort((a,b)=>b.gain-a.gain||a.plan.id.localeCompare(b.plan.id));
        if(choices[0])value+=choices[0].value*(choices[0].plan.future?.8:1);
      }return value;
    };
    const eventOpportunityScore=(q:NonNullable<ChoiceOption["eventOpportunity"]>):number=>{
      if(q.responses){if(!q.responses.options.length)return -100;const values=q.responses.options.map(o=>eventOpportunityScore(o.quote));return q.responses.chooserSeat===view.recipient?Math.max(...values):Math.min(...values);}
      if(q.influenceCost>own.availableInfluence+own.temporaryInfluence)return -1000;
      const before=opportunityPlansValue(q.before),alternatives=new Map<string,{weight:number;value:number}>();
      for(const c of q.cases){const value=opportunityValue(c.power,c.rating)+opportunityPlansValue(c.after)-before-(c.unrestAfter-c.unrestBefore)*3;const key=c.definitionId??"no-entry",old=alternatives.get(key);if(!old||value>old.value)alternatives.set(key,{weight:c.weight,value});}
      const total=[...alternatives.values()].reduce((n,c)=>n+c.weight,0);if(!total)return -100;
      return [...alternatives.values()].reduce((n,c)=>n+c.value*c.weight,0)/total-spendingCost(q.influenceCost)-8;
    };
    const councilVoteValue=(q:import("@b5/rules-api").CouncilVoteOutcome):number=>{
      if(q.responses){if(!q.responses.options.length)return -100;const values=q.responses.options.map(o=>councilVoteValue(o.quote));return q.responses.chooserSeat===view.recipient?Math.max(...values):Math.min(...values);}
      let value=opportunityValue(q.power,q.rating);
      for(const m of q.margins){const c=view.conflicts.find(c=>c.id===m.conflictId);if(!c)continue;const ours=c.initiatorSeat===view.recipient,rival=rivals.find(f=>f.seatId===c.initiatorSeat);if(!ours&&(!rival||rival.power<view.manifest.victoryPower-2))continue;
        for(const threshold of rewardMargins(c)){const change=(m.before<threshold&&m.after>=threshold?1:m.before>=threshold&&m.after<threshold?-1:0)*(ours?1:-1);value+=change*marginReward(c,threshold);}
      }
      return value;
    };
    // A conditional opportunity cost: preserve the best native ballot we could
    // lose under matching other ballots. No cooperation probability is assumed.
    const councilVoteLoss=(votes:import("@b5/rules-api").CouncilVoteComparison[])=>Math.max(0,...votes.flatMap(v=>v.scenarios.map(c=>Math.max(...c.before.map(councilVoteValue))-Math.max(...c.after.map(councilVoteValue)))));
    const boardOpportunityValue=(q:NonNullable<NonNullable<ChoiceOption["assetOpportunity"]>[number]["impact"]>,defenseReserveLost=false)=>{
      let value=threatDeltaValue(q.threats),lost=0;
      for(const c of q.conflicts){const conflict=view.conflicts.find(f=>f.id===c.conflictId),ours=c.capacities.find(f=>f.seatId===view.recipient),initiator=c.capacities.find(f=>f.seatId===conflict?.initiatorSeat);if(!conflict||!ours||!initiator)continue;
        const ownConflict=conflict.initiatorSeat===view.recipient,before=c.beforeMargin+(ownConflict?ours.supportBefore-c.capacities.filter(f=>f.seatId!==view.recipient).reduce((n,f)=>n+f.opposeBefore,0):initiator.supportBefore-ours.opposeBefore),after=c.afterMargin+(ownConflict?ours.supportAfter-c.capacities.filter(f=>f.seatId!==view.recipient).reduce((n,f)=>n+f.opposeAfter,0):initiator.supportAfter-ours.opposeAfter);
        for(const threshold of rewardMargins(conflict))if(ownConflict?before>=threshold&&after<threshold:before<threshold&&after>=threshold)lost=Math.max(lost,marginReward(conflict,threshold));
      }
      value-=Math.max(lost,defenseReserveLost?100:0);
      for(const loss of q.losses){const card=cardByRef.get(loss.ref);value-=loss.damage*5+(loss.neutralized?25+(card?this.value(card):0)*4:0)+(loss.removed?(card?this.value(card):0)*5:0);}
      return value;
    };
    const coordinatedFireScore=(q:import("@b5/rules-api").CoordinatedFireOutcome, plan: Pick<NonNullable<ChoiceOption["coordinatedFire"]>[number], "selectionRefs" | "conflictId">):number=>{
      if(q.responses){if(!q.responses.options.length)return -100;const values=q.responses.options.map(o=>coordinatedFireScore(o.quote,plan));return q.responses.chooserSeat===view.recipient?Math.max(...values):Math.min(...values);}
      // Attackers commit to this conflict; its native margin already includes
      // their contribution. Preserve readiness costs for other conflicts.
      let value=opportunityValue(q.power,q.rating)-spendingCost(q.influenceCost)-q.rotationRefs.reduce((n,ref)=>n+rotationOpportunity(ref,plan.selectionRefs.includes(ref)?plan.conflictId:undefined),0)-8;
      for(const loss of q.losses){const card=cardByRef.get(loss.ref),worth=card?this.value(card):0;value+=(loss.seatId===view.recipient?-1:1)*(loss.damage*3+(loss.neutralized?35+worth*4:0)+(loss.removed?worth*5:0));}
      // Damage is measured above. Also value native changes to already
      // committed conflict margins, while preserving lost reserve options.
      if(q.impact){
        value+=boardOpportunityValue({...q.impact,losses:[]});
        for(const m of q.impact.conflicts){const c=view.conflicts.find(c=>c.id===m.conflictId);if(!c)continue;const ours=c.initiatorSeat===view.recipient,rival=rivals.find(f=>f.seatId===c.initiatorSeat);if(!ours&&(!rival||rival.power<view.manifest.victoryPower-2))continue;
          for(const threshold of rewardMargins(c)){if(ours&&m.beforeMargin<threshold&&m.afterMargin>=threshold||!ours&&m.beforeMargin>=threshold&&m.afterMargin<threshold)value+=marginReward(c,threshold);}
        }
      }
      return value;
    };
    const economyProtectionScore=(q:NonNullable<ChoiceOption["economyProtection"]>[number])=>{
      if(q.influenceCost>own.availableInfluence+own.temporaryInfluence)return -1000;
      let value=opportunityValue(q.power,q.rating)+boardOpportunityValue(q,q.defenseReserveLost);
      if(q.kind==="construction"){
        const benefit=(r:typeof q.recruits[number],future:boolean)=>{
          const before=r.beforePrice,after=r.afterPrice;if(before===undefined||after===undefined||before<=after)return 0;
          if(future&&after>own.influenceRating)return 0;
          const price=future?0:r.afterCost;if(price===undefined)return 0;
          const useful=Math.max(0,Object.values(fleetFactors(r.card,price)).reduce((n,v)=>n+v,0)-(future?after*3:0));if(!useful)return 0;
          return Math.min(useful,(before-after)*8)+(future||r.beforeCost!==undefined?0:Math.min(35,useful*.4));
        };
        const held=q.recruits.filter(r=>!r.future),immediate=Math.max(0,...held.map(r=>benefit(r,false))),reserved=Math.max(0,...held.map(r=>benefit(r,true)*.5)),pool=new Map(q.recruits.filter(r=>r.future).map(r=>[r.card.definitionId!,benefit(r,true)]));
        let expected=0;if(q.knowledge?.compositionExact){const pairs=drawPairProbabilities(q.knowledge);if(pairs)for(const p of pairs)expected+=p.probability*Math.max(pool.get(p.first)??0,pool.get(p.second)??0)*.5;else if(q.knowledge.totalCards===1)expected=q.knowledge.remaining!.reduce((n,c)=>n+c.count*(pool.get(c.definitionId)??0),0)*.5;}
        value+=Math.max(immediate,reserved,expected);
      }
      return value-spendingCost(q.influenceCost)-q.rotationRefs.filter(ref=>ref!==q.sourceRef).reduce((n,ref)=>n+rotationOpportunity(ref),0)-(q.recurring?8:q.kind==="construction"?1:3);
    };
    // Current option utility, not a printed-card weight. Unsupported held cards
    // are protected; unsupported future draws contribute zero to the lower estimate.
    const filteringUtility=(entry:import("@b5/rules-api").FilteringCard,rotations:readonly string[]=[],available=own.availableInfluence):number|undefined=>{
      const card=entry.card,rule=this.behavior(card),usable=ready.filter(c=>!rotations.includes(c.viewRef));
      if(!entry.identityAvailable)return 0;
      if(Object.values(card.marks).some(n=>(n??0)>0)||Object.values(card.definitionId?this.definitions.get(card.definitionId)?.printedMarks??{}:{}).some(n=>(n??0)>0)||traits(card).some(t=>t==="Ambassador"||t==="Species Ambassador"))return;
      if(card.primaryType==="character"&&(!rule?.character||!Object.keys(rule.character).length)){
        if(this.ability(card,"military")>0||this.ability(card,"leadership")>0)return;
        if(!Object.values(card.abilities??{}).some(n=>(n??0)>0))return 0;
        if(entry.sponsorCost===undefined||entry.sponsorCost>available)return;
        let value=0;
        for(const ability of ["diplomacy","intrigue","psi"] as const){
          const amount=this.ability(card,ability);if(!amount)continue;
          const held=view.hand.filter(c=>this.behavior(c)?.conflict?.conflictType===ability&&this.conflictReward(this.behavior(c)?.conflict)>0).length;
          const pool=remainingEntries??[],matching=pool.reduce((n,c)=>n+(c.effect?.conflict?.conflictType===ability&&this.conflictReward(c.effect.conflict)>0?c.count:0),0),total=pool.reduce((n,c)=>n+c.count,0);
          const demand=Math.min(1,held+matching/Math.max(1,total)),capacity=usable.reduce((n,c)=>n+this.ability(c,ability),0);
          value+=demand*amount*5/(1+capacity/Math.max(1,amount));
          for(const conflict of view.conflicts){const strength=conflict.currentStrength,legal=entry.liveSupport.find(p=>p.conflictId===conflict.id);if(conflict.faceDown||conflict.status!=="initiated"||conflict.type!==ability||conflict.initiatorSeat!==view.recipient||!strength||!legal)continue;const before=strength.support-strength.opposition+legal.otherSupport;if(before<strength.requiredMargin&&before+legal.amount>=strength.requiredMargin)value=Math.max(value,55);}
        }
        return Math.max(0,value-spendingCost(entry.sponsorCost)-3);
      }
      if(card.primaryType==="fleet"&&(!rule?.fleet||!Object.keys(rule.fleet).length))return entry.sponsorCost===undefined||entry.sponsorCost>available?undefined:Math.max(0,Object.values(fleetFactors(card,entry.sponsorCost)).reduce((n,v)=>n+v,0));
      const conflict=rule?.conflict;
      if(conflict&&Object.keys(conflict).every(k=>["conflictType","resolveFirst","rewardMargin","multiSide","war","automaticOpposition","onWin"].includes(k))&&!conflict.multiSide&&!conflict.war&&conflict.onWin?.length&&conflict.onWin.every(op=>op.op==="gainInfluence"||op.op==="powerBonus")){
        if(!entry.declarationAllowed)return;
        const support=usable.reduce((n,c)=>n+this.ability(c,conflict.conflictType),0),opposition=Math.max(conflict.automaticOpposition,...rivals.map(f=>view.cards.filter(c=>!c.hidden&&c.controllerSeat===f.seatId&&!c.rotated&&!c.neutralized&&["support","innerCircle"].includes(c.zone)).reduce((n,c)=>n+this.ability(c,conflict.conflictType),0)));
        const reward=this.conflictReward(conflict)*2;
        return support>=opposition+Math.max(1,conflict.rewardMargin??1)?Math.max(0,reward-cost(card)*3):0;
      }
      const event=rule?.event;
      if(event?.target==="none"&&event.ops.length&&Object.keys(event).every(k=>["target","influenceCost","ops"].includes(k))&&event.ops.every(op=>op.op==="gainInfluence"||op.op==="powerBonus")){
        if(entry.eventCost===undefined||entry.eventCost>available)return;
        if(this.influenceInvestment(rule)&&own.influenceRating<10)return;
        const temporary=event.ops.every(op=>op.op==="powerBonus");if(temporary&&!event.ops.some(op=>op.op==="powerBonus"&&own.power+op.amount>=view.manifest.victoryPower))return 0;
        return Math.max(0,this.reward(event.ops)*2-spendingCost(entry.eventCost)-8);
      }
      return;
    };
    const filteringScore=(q:NonNullable<ChoiceOption["handFiltering"]>[number])=>{
      if(q.unsafeDraw||q.influenceCost>own.availableInfluence+own.temporaryInfluence||!q.knowledge)return -1000;
      const pairs=drawPairProbabilities(q.knowledge);if(!pairs?.length)return -100;
      const before=new Map(q.baseline.map(e=>[e.card.viewRef,filteringUtility(e)])),values=new Map(q.cards.map(e=>[e.card.viewRef,filteringUtility(e,q.rotationRefs,q.availableInfluence)]));
      const protectedRefs=new Set(q.heldRefs.filter(ref=>before.get(ref)===undefined||values.get(ref)===undefined));
      const capacity=q.heldRefs.length+q.draw-Math.min(q.bottom,q.heldRefs.length+q.draw)-protectedRefs.size;if(capacity<0)return -100;
      const held=q.cards.filter(e=>q.heldRefs.includes(e.card.viewRef)&&!protectedRefs.has(e.card.viewRef)),pool=new Map(q.cards.filter(e=>!q.heldRefs.includes(e.card.viewRef)).map(e=>[e.card.definitionId!,e]));
      const total=(entries:typeof q.cards,limit:number,utilities:Map<string,number|undefined>)=>{const distinct=new Map<string,number>();for(const e of entries){const key=e.card.definitionId??e.card.viewRef;distinct.set(key,Math.max(distinct.get(key)??0,utilities.get(e.card.viewRef)??0));}return [...distinct.values()].sort((a,b)=>b-a).slice(0,Math.max(0,limit)).reduce((n,v)=>n+v,0);};
      const baseline=total(q.baseline.filter(e=>!protectedRefs.has(e.card.viewRef)),q.baseline.length,before);let expected=0;
      for(const pair of pairs){const a=pool.get(pair.first),b=pool.get(pair.second);if(!a||!b)return -100;expected+=pair.probability*total([...held,a,b],capacity,values);}
      return expected-baseline+opportunityValue(q.power,q.rating)-spendingCost(q.influenceCost)-q.rotationRefs.filter(ref=>ref!==q.sourceRef).reduce((n,ref)=>n+rotationOpportunity(ref),0)-8;
    };
    const bottomPlan=(()=>{const quote=decision.handFilteringBottom;if(!quote)return;
      const entries=quote.cards.map(e=>{const value=filteringUtility(e);return {entry:e,value:value===undefined&&!quote.protectedRefs.includes(e.card.viewRef)?0:value,unmodeled:value===undefined};}),chosen:typeof entries=[];
      const key=(e:typeof entries[number])=>e.value===undefined?Infinity:e.value;
      for(let n=0;n<quote.remaining&&entries.length;n++){
        const loss=(e:typeof entries[number])=>e.value!==undefined&&entries.some(other=>other!==e&&other.entry.card.definitionId===e.entry.card.definitionId)?0:key(e);
        entries.sort((a,b)=>loss(a)-loss(b)||a.entry.card.viewRef.localeCompare(b.entry.card.viewRef));chosen.push(entries.shift()!);
      }
      return chosen.sort((a,b)=>key(b)-key(a)||a.entry.card.viewRef.localeCompare(b.entry.card.viewRef));
    })();
    const purchaseImprovements=new Map<string,Array<{cardRef:string;benefit:number}>>();
    const ranked = decision.options.map((option): ScoredAgentOption => {
      checkPlanningDeadline();
      const [action, ref, conflictId] = option.id.split(":");
      const card = cardByRef.get(ref), behavior = this.behavior(card);
      const result = (score: number, reason: string, factors?: Record<string, number>, coverage?:"modeled"|"unmodeled"): ScoredAgentOption => ({ id: option.id, score, reason, ...(factors ? { factors } : {}),...(coverage?{coverage}: {}) });
      if(option.deckPriority){
        const q=option.deckPriority;
        if(!q.modeled)return result(-100,"Unmodeled deck-priority action: preserve resources when a public native continuation cannot be completed",undefined,"unmodeled");
        const declarationValue=(d:typeof q.plans[number]["declarations"][number]["after"])=>d&&d.support>=d.opposition+d.margin?Math.max(0,65+d.support-spendingCost(d.cost)):0;
        const values=q.plans.map(plan=>{
          const p=plan.outcome;
          const factors:Record<string,number>={outcomes:opportunityValue(p.power,p.rating),conflicts:opportunityPlansValue(p.after)-opportunityPlansValue(q.before),board:boardOpportunityValue({...p.impact,conflicts:p.impact.conflicts.filter(c=>![...q.before,...p.after].some(v=>v.id===c.conflictId)),losses:p.impact.losses.filter(l=>l.ref!==q.sourceRef&&cardByRef.get(l.ref)?.controllerSeat===view.recipient)}),payment:-spendingCost(p.influenceCost),restored:plan.restored*3,draws:Array.from({length:Math.min(16,plan.draws)},(_,i)=>Math.max(2,14-(view.hand.length+i)*1.5)).reduce((n,v)=>n+v,0),development:0,abilities:0,declaration:Math.max(0,...plan.declarations.map(d=>declarationValue(d.after)-declarationValue(d.before)))+Math.min(0,...plan.declarations.map(d=>declarationValue(d.after)-declarationValue(d.before))),recovered:plan.recovered?12:0,action:-q.actionCost,card:card?.zone==="hand"||plan.consumed?-8:0};
          for(const a of plan.assets){const ours=a.before.controllerSeat===view.recipient,sign=ours?1:-1;
            if(a.before.primaryType!=="character"&&a.before.primaryType!=="fleet")continue;
            const beforeValue=this.value(a.before),afterValue=a.after?this.value(a.after):0;
            factors.abilities+=(afterValue-beforeValue)*sign*2;
            if(a.after?.zone==="innerCircle"&&a.before.zone==="support")factors.development+=sign*(20+Math.min(20,afterValue)*1.5-Math.max(0,own.innerCircle-3)*8);
            if(a.before.zone==="innerCircle"&&a.after?.zone!=="innerCircle")factors.development-=sign*(20+Math.min(20,beforeValue)*1.5);
          }
          // Removing Rule By the Masses sacrifices its repeatable native promotion route.
          if(this.behavior(cardByRef.get(q.sourceRef))?.agenda?.activatedChoices?.some(a=>a.deckService==="species-draw")&&plan.consumed&&plan.preservedPromotionOptions<q.promotionOptionsBefore){
            factors.development-=Math.min(2,q.promotionOptionsBefore-plan.preservedPromotionOptions)*18;
          }
          return {score:Object.values(factors).reduce((n,v)=>n+v,0),factors};
        }).sort((a,b)=>b.score-a.score);
        return result(values[0]?.score??-100,"Compare native deck-priority outcomes, actual payments, lost readiness, development and identity-free draws",values[0]?.factors,"modeled");
      }
      if(option.actionOpportunity){
        const q=option.actionOpportunity,committed=(plans:typeof q.before)=>plans.reduce((n,p)=>{const c=view.conflicts.find(c=>c.id===p.id);return n+(c&&p.currentMargin!==undefined&&p.currentMargin>=p.requiredMargin?Math.sign(opportunityValue(p.power,p.rating))*marginReward(c,p.requiredMargin)*.5:0);},0);
        const values=q.plans.map(plan=>{const p=plan.outcome;let value=opportunityValue(p.power,p.rating)+opportunityPlansValue(p.after)-opportunityPlansValue(q.before)+committed(p.after)-committed(q.before)+boardOpportunityValue({...p.impact,conflicts:p.impact.conflicts.filter(c=>![...q.before,...p.after].some(v=>v.id===c.conflictId))})-spendingCost(p.influenceCost)+(plan.additional?opportunityValue(plan.additional.power,plan.additional.rating)-spendingCost(plan.additional.influenceCost):0)+(plan.additionalCouncil?councilVoteValue(plan.additionalCouncil):0)+(plan.additionalLosses?boardOpportunityValue({conflicts:[],threats:[],losses:plan.additionalLosses}):0);
          for(const m of p.impact.conflicts){const c=view.conflicts.find(c=>c.id===m.conflictId),ours=m.capacities.find(f=>f.seatId===view.recipient),initiator=m.capacities.find(f=>f.seatId===c?.initiatorSeat);if(!c||!ours||!initiator)continue;const ownConflict=c.initiatorSeat===view.recipient,rival=rivals.find(f=>f.seatId===c.initiatorSeat);if(!ownConflict&&(!rival||rival.power<view.manifest.victoryPower-2))continue;
            const prior=m.beforeMargin+(ownConflict?ours.supportBefore-m.capacities.filter(f=>f.seatId!==view.recipient).reduce((n,f)=>n+f.opposeBefore,0):initiator.supportBefore-ours.opposeBefore),next=m.afterMargin+(ownConflict?ours.supportAfter-m.capacities.filter(f=>f.seatId!==view.recipient).reduce((n,f)=>n+f.opposeAfter,0):initiator.supportAfter-ours.opposeAfter);
            for(const threshold of rewardMargins(c)){const crosses=(a:number,b:number)=>ownConflict?a<threshold&&b>=threshold:a>=threshold&&b<threshold,crossed=crosses(m.beforeMargin,m.afterMargin)||crosses(prior,next),old=q.before.find(v=>v.id===c.id),after=p.after.find(v=>v.id===c.id),handled=old&&after&&(crosses(old.margin,after.margin)||old.currentMargin!==undefined&&after.currentMargin!==undefined&&crosses(old.currentMargin,after.currentMargin));if(crossed&&!handled)value+=marginReward(c,threshold);}
          }
          const useful=(card:PublicCard,price:number|undefined)=>price===undefined?0:Math.max(0,Object.values(card.primaryType==="fleet"?fleetFactors(card,price):recruitmentFactors(card,price)).reduce((n,v)=>n+v,0));
          const savings=plan.recruits.map(r=>useful(r.card,r.afterCost)-useful(r.card,r.beforeCost));value+=(Math.max(0,...savings)+Math.min(0,...savings))*.65;
          if(q.kind==="lead"&&plan.fleet?.after&&!view.conflicts.some(c=>c.status==="initiated"&&c.type==="military")){
            const sum=(c:PublicCard)=>Object.values(fleetFactors(c,0)).reduce((n,v)=>n+v,0),reserve=Math.max(0,sum(plan.fleet.after)-sum(plan.fleet.before))*.35;
            if(reserve>0)value+=reserve-rotationOpportunity(q.sourceRef);
          }
          if(q.kind==="repair-led-fleet"&&plan.fleet?.after){
            // Native effective military includes both repaired damage and the lost leader.
            // Preserve only contextual fleet demand, not a flat reward per damage removed.
            const sum=(c:PublicCard)=>Object.values(fleetFactors(c,0)).reduce((n,v)=>n+v,0);
            value+=(sum(plan.fleet.after)-sum(plan.fleet.before))*.65;
          }
          if(q.kind==="extra-conflict"){value-=5;if(!cardByRef.get(q.sourceRef)?.rotated&&!view.conflicts.some(c=>c.status==="initiated"))value-=rotationOpportunity(q.sourceRef);}
          return value-3;
        });
        return result(Math.max(...values),q.kind==="extra-conflict"?"Compare an additional native current-turn conflict, disjoint ready support, paid influence and lost readiness":q.kind==="repair-led-fleet"?"Compare native fleet repair against discarded leadership, current fleet demand and attack threats":q.kind==="lead"?"Compare native fleet leadership, useful recruitment discounts and lost character readiness":q.kind==="purge-mark"?"Compare native mark-removal benefits, actual held recruitment and both characters readiness":q.kind==="tension"?"Compare native directed tension choices against current power, legal opportunities and readiness":"Compare native Minbari rotation targets against lost readiness, conflict opportunities and attack threats",undefined,"modeled");
      }
      if(action==="lead"||action==="activate"&&["character.rotate-minbari-target","character.tension-signed-1","character.player-tension-signed-1","character.lord-valo","character.lennan","character.john-sheridan"].includes(behavior?.id??""))return result(-100,"Unmodeled leadership or character control: preserve resources without a complete native quote",undefined,"unmodeled");
      if(option.characterOpportunity){
        const q=option.characterOpportunity;
        if(q.kind==="no-war-tension")return result(-20,"No declared public Minbari-to-Human war tension increase for Jeffrey to prevent; preserve readiness",undefined,"modeled");
        const committed=(plans:typeof q.before)=>plans.reduce((n,p)=>{const c=view.conflicts.find(c=>c.id===p.id);return n+(c&&p.currentMargin!==undefined&&p.currentMargin>=p.requiredMargin?Math.sign(opportunityValue(p.power,p.rating))*marginReward(c,p.requiredMargin)*.5:0);},0),world=(p:import("@b5/rules-api").CharacterOpportunityOutcome)=>opportunityValue(p.power,p.rating)+opportunityPlansValue(p.after)-opportunityPlansValue(q.before)+committed(p.after)-committed(q.before)+boardOpportunityValue({...p.impact,conflicts:p.impact.conflicts.filter(c=>![...q.before,...p.after].some(v=>v.id===c.conflictId))})-spendingCost(p.influenceCost);
        if(q.kind==="tension-protection")return result((q.tensionProtection?world(q.tensionProtection.after)-world(q.tensionProtection.before):world(q.activation))-3,"Compare native protection against known public war tension increases and the readiness lost by rotating Jeffrey");
        const recruits=q.recruits.filter(r=>own.influenceRating>=10||!this.influenceInvestment(this.behavior(cardByRef.get(r.cardRef))));
        const bestBefore=Math.max(0,...recruits.flatMap(r=>r.before.map(p=>world(p)-3))),bestAfter=Math.max(world(q.activation),...recruits.flatMap(r=>r.after.map(p=>world(p)-3)));
        if(q.kind==="recruit-discount")purchaseImprovements.set(option.id,recruits.map(r=>({cardRef:r.cardRef,benefit:Math.max(...r.after.map(p=>world(p)-3))-bestBefore-3})).filter(r=>r.benefit>0));
        return result(bestAfter-bestBefore-3,q.kind==="agitator"?"Compare the native shared boost, rival gains and lost readiness using current legal outcomes":"Compare native discounted recruitment with buying the same useful characters without rotating Kha'Mak");
      }
      if(action==="activate"&&["character.narn-agitator","character.khamak","character.jeffrey-sinclair"].includes(behavior?.id??""))return result(-100,"Unmodeled character action: preserve readiness without a safe native quote",undefined,"unmodeled");
      if(option.coordinatedFire?.length)return result(Math.max(...option.coordinatedFire.map(q=>coordinatedFireScore(q.outcome,q))),"Price native joint attacks, paid rotations, collateral and the defender's worst public return choice");
      if(behavior?.event?.selection==="coordinated-fire"&&action==="play")return result(-100,"Unmodeled coordinated attack: preserve fleets without complete supported public outcomes",undefined,"unmodeled");
      if(option.economyProtection!==undefined&&!option.economyProtection.length)return result(-20,"No current legal protection or construction opportunity; preserve resources",undefined,"modeled");
      if(option.economyProtection?.length)return result(Math.max(...option.economyProtection.map(economyProtectionScore)),"Price native attack mitigation or one-use construction savings against costs and lost defensive options");
      if(["group.half-damage-chars-in-int-conflict","location.quadrant-14"].includes(behavior?.id??"")&&["sponsor","activate"].includes(action))return result(-100,"Unmodeled economy/protection opportunity: preserve resources without a safe native quote",undefined,"unmodeled");
      if(bottomPlan){const index=bottomPlan.findIndex(e=>e.entry.card.viewRef===option.id);return result(index<0?-1000:1000-index,"Bottom the weakest current options, ordering the chosen set with its more useful cards first",undefined,index>=0&&bottomPlan[index].unmodeled?"unmodeled":"modeled");}
      if(option.handFiltering?.length)return result(Math.max(...option.handFiltering.map(filteringScore)),"Compare probability-weighted retained hand options after native draw/bottom counts, payment and readiness");
      if(behavior?.id==="group.imperial-telepaths"&&["sponsor","activate"].includes(action))return result(-100,"Unmodeled filtering opportunity: preserve cards without a safe known-deck estimate",undefined,"unmodeled");
      if(option.assetOpportunity?.length){
        const values=option.assetOpportunity.map(q=>{
          if(q.influenceCost>own.availableInfluence+own.temporaryInfluence)return -1000;
          const recruitValue=(r:typeof q.recruits[number],side:"beforeCost"|"afterCost")=>{const card=(side==="afterCost"?r.afterCard:r.beforeCard)??cardByRef.get(r.cardRef),price=r[side],nextAgenda=cardByRef.get(q.sourceRef),plans=side==="afterCost"&&q.kind!=="saboteurs"&&nextAgenda?[nextAgenda]:agendas;return card&&price!==undefined?Math.max(0,Object.values(card.primaryType==="fleet"?fleetFactors(card,price,plans):recruitmentFactors(card,price)).reduce((n,v)=>n+v,0)):0;};
          const recruitmentChanges=q.recruits.map(r=>recruitValue(r,"afterCost")-recruitValue(r,"beforeCost")),recruitment=Math.max(0,...recruitmentChanges)+Math.min(0,...recruitmentChanges);
          const impact=q.impact?boardOpportunityValue({...q.impact,conflicts:q.impact.conflicts.filter(c=>![...q.before,...q.after].some(p=>p.id===c.conflictId))}):0;
          return opportunityValue(q.power,q.rating)+opportunityPlansValue(q.after)-opportunityPlansValue(q.before)+recruitment*0.65+impact-councilVoteLoss(q.councilVotes??[])-spendingCost(q.influenceCost)-(q.rotationRef?rotationOpportunity(q.rotationRef):0)-(q.recurring?8:rotationOpportunity(q.sourceRef)+3);
        });
        return result(Math.max(...values),option.assetOpportunity.some(q=>q.councilVotes?.length)?"Compare native war opportunities against conditional lost council-vote leverage, costs and readiness":"Compare native war income, legal fleet recruitment and conflict denial against lost agenda value, payment and readiness");
      }
      if(["agenda.war-footing","agenda.total-war","group.saboteurs"].includes(behavior?.id??"")&&["sponsor","activate"].includes(action))return result(-100,"Unmodeled asset opportunity: preserve resources without a supported native outcome",undefined,"unmodeled");
      if(option.eventOpportunity)return result(eventOpportunityScore(option.eventOpportunity),option.eventOpportunity.kind==="conscription"?"Weight native useful-entry outcomes by known remaining eligible copies, pricing power loss and unrest":"Compare known native opportunities prevented for every player against our own losses and event cost");
      if(option.contextualControl)return result(Math.max(-1000,...option.contextualControl.map(controlScore)),"Compare native current conflict, protection and recruitment consequences against payment, Chaos and lost readiness");
      if(option.nextConflictPlan)return result(nextConflictScore(option.nextConflictPlan),"Value only additional feasible held conflicts with disjoint current participants and no known next-turn ban");
      if(option.damageAllocation){const q=option.damageAllocation,target=cardByRef.get(q.targetRef),ours=q.seatId===view.recipient,neutralizes=q.damage+q.amount>=q.threshold;const cost=q.amount*(1+Math.min(5,(target?this.value(target):0)/4))+(neutralizes?40+(target?this.value(target):0)*5:0);return result((ours?-cost:cost)+(!neutralizes&&ours?q.amount/Math.max(1,q.remaining):0),"Allocate native remaining damage against each recipient's current damage, threshold, ownership and board value");}
      if(["character.shal-mayan","event.hour-of-the-wolf"].includes(behavior?.id??"")&&["activate","play"].includes(action))return result(-100,"Unmodeled ready action: preserve resources without a safe native current opportunity",undefined,"unmodeled");
      if(option.fixedSupport?.length)return result(Math.max(...option.fixedSupport.map(fixedSupportScore)),"Price native fixed support and a disclosed recurring conflict plan against payment and readiness");
      if(option.aftermathDevelopment?.length)return result(Math.max(...option.aftermathDevelopment.map(aftermathDevelopmentScore)),"Value native permanent ability gains, promotion savings and completed Inner Circle entry");
      const investment=action==="replace"?this.behavior(cardByRef.get(option.replacement?.incomingRef??"")):behavior;
      if(own.influenceRating<10&&(["play","sponsor","replace"].includes(action)&&this.influenceInvestment(investment)||action==="retrieve-card"&&behavior?.character?.retrievalAction?.name==="The Eye"))
        return result(-100,"Build to influence rating ten before committing another influence-development card");
      if (action === "play" && behavior?.id === "event.you-are-not-ready")
        return result(Math.max(-20,...(option.targetRefs??[]).map(cancelValue)), "Cancel a publicly winning rival conflict, pricing elder escalation");
      if (decision.sourceRef && this.behavior(cardByRef.get(decision.sourceRef))?.id === "event.you-are-not-ready")
        return result(cancelValue(option.id), "Select the threatening rival conflict for cancellation");
      if(option.hateCrime){const plan=option.hateCrime.map(q=>hatePlan(q)).filter((p):p is NonNullable<typeof p>=>!!p).sort((a,b)=>b.value-b.margin/4-(a.value-a.margin/4))[0];return result(plan?25+plan.value-plan.margin/4:-20,"Price reachable native Hate Crime outcomes, including own Babylon-dependent power");}
      if(decision.hateCrime){const quote=decision.hateCrime.find(q=>option.id===`char-target:${q.targetRef}`),plan=quote&&hatePlan(quote);return result(plan?25+plan.value-plan.margin/4:-20,"Select the legal Hate Crime target with a worthwhile reachable outcome");}
      if(action==="declare"&&behavior?.id==="conflict.hate-crime")return result(-100,"Withhold Hate Crime without a public native outcome quote");
      if (option.reversalChoices?.length) {
        const values = option.reversalChoices.map(quote => {
          if (!quote.fullyModeled || quote.influenceCost > own.availableInfluence) return -100;
          let benefit = 0;
          for (const effect of quote.effects) {
            const recipient = view.factions.find(f => f.seatId === effect.seatId);
            const ours = effect.seatId === view.recipient;
            const sign = ours ? 1 : -1;
            if (effect.kind === "influence" || effect.kind === "power") {
              benefit += sign * effect.amount * (effect.kind === "influence" ? 24 : 18);
              if (recipient && !ours && recipient.power >= view.manifest.victoryPower && effect.amount < 0 && recipient.power + effect.amount < view.manifest.victoryPower) benefit += 180;
            } else if (effect.kind === "mark" && effect.mark) {
              const mark = effect.mark;
              const factionCards = view.cards.filter(c => !c.hidden && c.controllerSeat === effect.seatId && ["support", "innerCircle", "agenda"].includes(c.zone));
              const total = factionCards.reduce((n, c) => n + (c.marks[mark] ?? 0), 0);
              const target = factionCards.find(c => c.viewRef === effect.targetRef);
              let powerDelta = 0;
              for (const agenda of factionCards.filter(c => c.zone === "agenda")) {
                const plan = this.behavior(agenda)?.agenda;
                if (plan?.powerPerFactionMark?.mark === mark) powerDelta += Math.floor(Math.max(0, total + effect.amount) / plan.powerPerFactionMark.per) - Math.floor(total / plan.powerPerFactionMark.per);
                if (plan?.powerPerCharacterWithMark === mark && target) powerDelta += Number((target.marks[mark] ?? 0) + effect.amount > 0) - Number((target.marks[mark] ?? 0) > 0);
              }
              benefit += sign * (powerDelta * 30 + effect.amount * 4);
              if (!ours && recipient && recipient.power >= view.manifest.victoryPower && powerDelta < 0 && recipient.power + powerDelta < view.manifest.victoryPower) benefit += 180;
            } else if (effect.kind === "elder") {
              // Elder influence is shared. Do not count its removal as damage to
              // the event's player, or erase the known cost to our own elder plan.
              const invested = agendas.some(c => this.behavior(c)?.agenda?.powerPerFactionMark?.mark === effect.mark);
              if (invested) benefit += effect.amount * 3;
            } else if (effect.kind === "damage") {
              const target = effect.targetRef ? cardByRef.get(effect.targetRef) : undefined;
              // Undoing damage does not itself undo neutralization. Do not promise a restored action.
              benefit -= sign * effect.amount * (target?.neutralized ? 3 : 12);
            }
          }
          return benefit - spendingCost(quote.influenceCost) - 12;
        });
        return result(Math.max(...values), "Reverse understood public effects when recovery or rival denial outweighs payment and card cost");
      }
      if (option.replacement) {
        const quote = option.replacement, old = cardByRef.get(quote.targetRef), incoming = cardByRef.get(quote.incomingRef);
        if(quote.plans?.length && quote.fullyModeled && quote.influenceCost<=own.availableInfluence)return result(Math.max(...quote.plans.map(plan=>this.complexReplacementScore(input,quote,plan))),"Value native public replacement plans, including transfer losses, foreign recipients and victory restrictions");
        if (!quote.fullyModeled || !old || !incoming || old.controllerSeat !== view.recipient || quote.influenceCost > own.availableInfluence)
          return result(-100, "Preserve an unmodeled replacement or an unaffordable upgrade",undefined,quote.fullyModeled?"modeled":"unmodeled");
        const oldDefinition = old.definitionId && this.definitions.get(old.definitionId), next = incoming.definitionId && this.definitions.get(incoming.definitionId);
        const rule = this.behavior(incoming)?.character;
        const printed = (d: typeof next) => d ? Object.values(d.printedAbilities).reduce((n,v) => n + (v ?? 0),0) : 0;
        const discounts = (view.ownDeckList?.cards ?? []).reduce((n,e) => n + (quote.discountedDefinitionIds.includes(e.definitionId) ? e.count : 0),0);
        const discountSize = rule?.sponsorDiscountWhileLeading?.normal ?? (rule?.traitCostDiscountPerMark ? (old.marks[rule.traitCostDiscountPerMark.mark] ?? 0) + (next && next.printedMarks[rule.traitCostDiscountPerMark.mark] || 0) + Number((old.marks[rule.traitCostDiscountPerMark.mark] ?? 0) > 0) : 0);
        const factors = { permanentAbilities: Math.max(-10, printed(next) - printed(oldDefinition)) * 6,
          recruitmentPlan: Math.min(4, discounts) * Math.min(3, discountSize) * 8,
          printedMarks: next ? Object.values(next.printedMarks).reduce((n,v) => n + (v ?? 0),0) * 7 : 0,
          influenceOpportunity: -spendingCost(quote.influenceCost), leadershipDisruption: -quote.lostLeadership * 35,
          participationDisruption: -quote.lostCommitments * 90, actionCost: -8 };
        return result(Object.values(factors).reduce((n,v) => n+v,0), "Upgrade retained assets for permanent abilities and submitted recruitment plans, pricing lost duties", factors);
      }
      if (option.markSearch) {
        const quote = option.markSearch, remaining = quote.factionTotal - quote.amount;
        const powerLoss = agendas.reduce((n,c) => { const plan = this.behavior(c)?.agenda?.powerPerFactionMark;
          return n + (plan?.mark === quote.mark ? Math.floor(quote.factionTotal / plan.per) - Math.floor(remaining / plan.per) : 0); }, 0);
        const broken = (effect: ReturnType<typeof getBehavior>) => { const gate = markGate(effect); return gate?.mark === quote.mark && gate.amount <= quote.factionTotal && gate.amount > remaining; };
        const heldGate = view.hand.some(c => broken(this.behavior(c)));
        const futureGate = (remainingEntries??deckEntries).some(e => broken(e.effect));
        // Estimate possibilities from submitted composition minus publicly visible copies,
        // never from the hidden draw pile or the result of a speculative search.
        const possible = remainingEntries?remainingEntries.some(e=>((e.definition?.printedMarks[quote.mark]??0)>0||markGate(e.effect)?.mark===quote.mark)):deckEntries.some(e => ((e.definition?.printedMarks[quote.mark] ?? 0) > 0 || markGate(e.effect)?.mark === quote.mark) &&
          e.count > [...cardByRef.values()].filter(c => !c.hidden && c.controllerSeat === view.recipient && c.zone !== "deck" && c.definitionId === e.definitionId).length);
        const useful = usefulHandCount(undefined,{mark:quote.mark,remaining});
        const holder = quote.holderRef ? cardByRef.get(quote.holderRef) : undefined;
        const factors = { expectedAcquisition: possible && (view.deckCounts[view.recipient] ?? 0) > 0 ? Math.max(0, 34 - useful * 6) : 0,
          agendaPowerLoss: -powerLoss * 40, entryGateLoss: heldGate ? -45 : futureGate ? -10 : 0, resourceReserve: remaining < 2 ? -40 : -8,
          hostMarkLoss: holder && (holder.marks[quote.mark] ?? 0) === 1 ? -4 : 0, actionCost: -5 };
        return result(Object.values(factors).reduce((n,v) => n+v,0), "Search with surplus marks when hand utility is low, pricing held prerequisites above possible future gates", factors);
      }
      if(option.currencyAftermath){
        const q=option.currencyAftermath,ownGain=q.rating.find(p=>p.seatId===view.recipient);
        let value=opportunityValue(q.power,q.rating)-spendingCost(q.influenceCost)-8;
        if(ownGain&&ownGain.after>ownGain.before&&ownGain.before<10&&!q.winners.includes(view.recipient))value-=70;
        for(const loss of q.losses){const card=cardByRef.get(loss.ref);value-=loss.damage*5+(loss.neutralized?25+(card?this.value(card):0)*4:0)+(loss.removed?(card?this.value(card):0)*5:0);}
        for(const seat of view.factions){const before=q.beforeWinners.includes(seat.seatId),after=q.winners.includes(seat.seatId);if(before!==after)value+=(seat.seatId===view.recipient?(after?700:-900):(after?-900:300));}
        return result(value,"Compare native aftermath influence, power and victory eligibility, preserving early income until ten");
      }
      if(["aftermath.loss-of-face","aftermath.what-were-you-thinking","aftermath.twisting-the-knife"].includes(behavior?.id??this.behavior(cardByRef.get(decision.sourceRef??""))?.id??""))return result(-100,"Unmodeled currency aftermath: preserve the card without a safe native outcome",undefined,"unmodeled");
      if(option.abilityAftermath){
        const q=option.abilityAftermath;
        let value=opportunityValue(q.power,q.rating)+opportunityPlansValue(q.after)-opportunityPlansValue(q.before)-spendingCost(q.influenceCost)-8;
        for(const loss of q.losses){const card=cardByRef.get(loss.ref);value-=loss.damage*5+(loss.neutralized?25+(card?this.value(card):0)*4:0)+(loss.removed?(card?this.value(card):0)*5:0);}
        for(const seat of view.factions){const before=q.beforeWinners.includes(seat.seatId),after=q.winners.includes(seat.seatId);if(before!==after)value+=(seat.seatId===view.recipient?(after?700:-900):(after?-900:300));}
        if(q.future){
          const best=(plans:import("@b5/rules-api").AbilityAftermathPlan[])=>Math.max(0,...plans.map(p=>opportunityPlansValue(p.opportunities)-spendingCost(p.influenceCost,false)-(p.fleetRef?3:0)));
          const before=best(q.future.before),after=best(q.future.after),held=after-before,pool=remainingEntries??[],top=deckKnowledge?.knownPositions.find(p=>p.position===0),fixed=new Map<string,number>();for(const p of deckKnowledge?.knownPositions??[])fixed.set(p.definitionId,(fixed.get(p.definitionId)??0)+1);
          const future=top?pool.filter(e=>e.definitionId===top.definitionId).map(e=>({...e,count:1})):pool.map(e=>({...e,count:Math.max(0,e.count-(fixed.get(e.definitionId)??0))})),total=future.reduce((n,e)=>n+e.count,0);
          const draws=new Map(q.future.draws.map(d=>[d.definitionId,Math.max(after,best(d.after))-Math.max(before,best(d.before))]));
          const expected=total?future.reduce((n,e)=>n+e.count*(draws.get(e.definitionId)??held),0)/total:held;
          value+=Math.min(120,Math.max(held,expected))*.5;
        }
        return result(value,"Compare native permanent-ability consequences, committed rewards and conditional known-resource plans without a static stat bonus");
      }
      if(["aftermath.part-lead-1","aftermath.part-int-1","aftermath.part-dip-1","aftermath.part-psi-2","aftermath.part-assistant-dip-2"].includes(behavior?.id??this.behavior(cardByRef.get(decision.sourceRef??""))?.id??""))return result(-100,"Unmodeled participant improvement: preserve the card without a supported native consequence",undefined,"unmodeled");
      if(option.elderDevelopment?.length){
        const values=option.elderDevelopment.map(q=>{
          const target=cardByRef.get(q.targetRef);if(!target||target.hidden||target.controllerSeat!==view.recipient||q.influenceCost>own.availableInfluence+own.temporaryInfluence)return -1000;
          let value=opportunityValue(q.power,q.rating)+opportunityPlansValue(q.after)-opportunityPlansValue(q.before)-spendingCost(q.influenceCost)-8;
          for(const loss of q.losses){const card=cardByRef.get(loss.ref);value-=loss.damage*5+(loss.neutralized?25+(card?this.value(card):0)*4:0)+(loss.removed?(card?this.value(card):0)*5:0);}
          for(const seat of view.factions){const before=q.beforeWinners.includes(seat.seatId),after=q.winners.includes(seat.seatId);if(before!==after)value+=(seat.seatId===view.recipient?(after?700:-900):(after?-900:300));}
          const progress=(effect:ReturnType<typeof getBehavior>)=>{const gate=markGate(effect);if(!gate||gate.mark!==q.mark||gate.amount<=0)return 0;return (Math.min(q.marksAfter,gate.amount)-Math.min(q.marksBefore,gate.amount))/gate.amount*24+(q.marksBefore<gate.amount&&q.marksAfter>=gate.amount?12:0);};
          value+=Math.max(0,...view.hand.filter(c=>c.viewRef!==decision.sourceRef&&c.viewRef!==ref).map(c=>progress(this.behavior(c))));
          const pool=remainingEntries??[],top=deckKnowledge?.knownPositions.find(p=>p.position===0),fixed=new Map<string,number>();for(const p of deckKnowledge?.knownPositions??[])fixed.set(p.definitionId,(fixed.get(p.definitionId)??0)+1);
          const future=top?pool.filter(e=>e.definitionId===top.definitionId).map(e=>({...e,count:1})):pool.map(e=>({...e,count:Math.max(0,e.count-(fixed.get(e.definitionId)??0))})),total=future.reduce((n,e)=>n+e.count,0);
          if(total)value+=future.reduce((n,e)=>n+e.count*progress(e.effect),0)/total*.5;
          return value;
        });
        return result(Math.max(...values),"Compare native mark-aftermath power, legal opportunities and victory eligibility using held gates and known remaining demand");
      }
      if(["aftermath.the-long-night","aftermath.vorlons-ascendent"].includes(behavior?.id??this.behavior(cardByRef.get(decision.sourceRef??""))?.id??""))return result(-100,"Unmodeled mark aftermath: preserve the card without a supported native target outcome",undefined,"unmodeled");
      if(option.ambassadorOffer){
        const q=option.ambassadorOffer,progress=(effect:ReturnType<typeof getBehavior>,before:number,after:number)=>{const gate=markGate(effect);if(!gate||gate.mark!==q.mark||gate.amount<=0)return 0;return (Math.min(after,gate.amount)-Math.min(before,gate.amount))/gate.amount*24+(before<gate.amount&&after>=gate.amount?12:0);};
        const pool=remainingEntries??[],top=deckKnowledge?.knownPositions.find(p=>p.position===0),fixed=new Map<string,number>();
        for(const p of deckKnowledge?.knownPositions??[])fixed.set(p.definitionId,(fixed.get(p.definitionId)??0)+1);
        const future=top?pool.filter(e=>e.definitionId===top.definitionId).map(e=>({...e,count:1})):pool.map(e=>({...e,count:Math.max(0,e.count-(fixed.get(e.definitionId)??0))})),total=future.reduce((n,e)=>n+e.count,0);
        const caseValue=(c:import("@b5/rules-api").AmbassadorOfferCase):number=>{if(c.responses){if(!c.responses.options.length)return -1000;const values=c.responses.options.map(o=>caseValue(o.quote));return c.responses.chooserSeat===view.recipient?Math.max(...values):Math.min(...values);}
          let value=opportunityValue(c.power,c.rating)-spendingCost(c.influenceCost)-(c.rotationRef?rotationOpportunity(c.rotationRef):0);
          for(const loss of c.losses){const card=cardByRef.get(loss.ref),valueLost=card?this.value(card):0;value-=loss.damage*5+(loss.neutralized?25+valueLost*4:0)+(loss.removed?valueLost*5:0);}
          for(const seat of view.factions){const before=q.beforeWinners.includes(seat.seatId),after=c.winners.includes(seat.seatId);if(before!==after)value+=(seat.seatId===view.recipient?(after?700:-900):(after?-900:300));}
          value+=Math.max(0,...view.hand.map(card=>progress(this.behavior(card),c.marksBefore,c.marksAfter)));
          if(total)value+=future.reduce((n,e)=>n+e.count*progress(e.effect,c.marksBefore,c.marksAfter),0)/total*.5;
          return value;};
        const values=q.cases.map(c=>({accept:c.accept,value:caseValue(c)}));
        const groups=[false,true].flatMap(accept=>{const cases=values.filter(c=>c.accept===accept);return cases.length?[Math.min(...cases.map(c=>c.value))]:[];});
        return result(Math.max(...groups)-(q.stage==="play"?8:0),"Compare native optional mark outcomes and victory eligibility across every modeled response, using held gates and known remaining demand");
      }
      if(behavior?.event?.ambassadorMarkOffer&&action==="play")return result(-100,"Unmodeled mark offers: preserve the event without complete public response scenarios",undefined,"unmodeled");
      if(option.id==="accept"&&option.markDevelopmentChoices?.some(q=>q.rotationRef===own.ambassadorViewRef&&["shadow","vorlon"].includes(q.mark)))return result(-100,"Unmodeled legacy ambassador offer: decline without native response scenarios",undefined,"unmodeled");
      if (option.markDevelopmentChoices?.length) {
        const values = option.markDevelopmentChoices.map(quote => {
          const target = cardByRef.get(quote.targetRef);
          if (!target || target.hidden || target.controllerSeat !== view.recipient || quote.amount <= 0 || quote.influenceCost > own.availableInfluence) return -100;
          const total = quote.factionTotal ?? mine.reduce((n, c) => n + (c.marks[quote.mark] ?? 0), 0);
          const activeMarkAgendas = agendas.map(c => this.behavior(c)?.agenda);
          const power = activeMarkAgendas.reduce((n, agenda) => {
            const plan = agenda?.powerPerFactionMark;
            return n + (plan?.mark === quote.mark ? Math.floor((total + quote.amount) / plan.per) - Math.floor(total / plan.per) : 0) +
              (agenda?.powerPerCharacterWithMark === quote.mark && !(target.marks[quote.mark] ?? 0) ? 1 : 0);
          }, 0);
          const gate = markGate;
          const unlocks = deckEntries.filter(entry => { const need = gate(entry.effect); return need?.mark === quote.mark && total < need.amount && total + quote.amount >= need.amount; })
            .reduce((n, entry) => n + entry.count, 0);
          const heldProgress = view.hand.some(c => { const need = gate(this.behavior(c)); return need?.mark === quote.mark && need.amount > total; });
          const futureProgress = deckEntries.some(e => { const need = gate(e.effect); return need?.mark === quote.mark && need.amount > total; });
          const futurePlan = deckEntries.some(entry => entry.effect?.agenda?.powerPerFactionMark?.mark === quote.mark || entry.effect?.agenda?.powerPerCharacterWithMark === quote.mark);
          const activePlan = activeMarkAgendas.some(agenda => agenda?.powerPerFactionMark?.mark === quote.mark || agenda?.powerPerCharacterWithMark === quote.mark);
          const elderRisk = ["shadow", "vorlon"].includes(quote.mark) && !view.globals.shadowWar && (quote.mark === "shadow" ? view.globals.shadowInfluence : view.globals.vorlonInfluence) >= 18 ? 35 : 0;
          return power * 30 + Math.min(4, unlocks) * 12 + (heldProgress ? 32 : futureProgress ? 20 : 0) + (activePlan ? 22 : futurePlan && total < 4 ? 14 : 0) -
            spendingCost(quote.influenceCost) - (quote.rotationRef ? rotationOpportunity(quote.rotationRef) : 0) - 8 - elderRisk + (power > 0 && own.power + power >= view.manifest.victoryPower && own.power + power > leader ? 180 : 0);
        });
        return result(Math.max(...values), "Develop the submitted deck's mark gates and agenda power, pricing the card and elder escalation");
      }
      const controlSource = decision.sourceRef ? this.behavior(cardByRef.get(decision.sourceRef)) : undefined;
      if (isControl(controlSource) && ["character-conflict-target", "location-conflict-target", "any-in-play-conflict-target", "faction-conflict-target"].includes(decision.kind))
        return result(controlTargetValue(controlSource!, ref ?? option.id), "Choose an offered rival target by its visible control value");
      const factionTarget = rivals.find(f => option.id === `faction-target:${f.seatId}` || option.id === `seat:${f.seatId}` || option.id === f.ambassadorViewRef);
      const targetSource = decision.sourceRef ? cardByRef.get(decision.sourceRef) : undefined;
      if (factionTarget && targetSource) {
        if (this.behavior(targetSource)?.agenda?.declarationConflict?.behaviorId === "conflict.knowledge-is-power") {
          const defense = view.cards.filter(c => !c.hidden && c.controllerSeat === factionTarget.seatId && !c.rotated && !c.neutralized && ["support","innerCircle"].includes(c.zone)).reduce((n,c) => n + this.ability(c,"intrigue"),0);
          return result(100 - defense + factionTarget.power / 10, "Choose a vulnerable public Intrigue target");
        }
        if (this.behavior(targetSource)?.conflict?.racialFleetSkirmish)
          return result(raidPressure(factionTarget), "Choose the fleet-backed target that advances our war plan");
        if (warEvent(targetSource)) return result(warPressure(factionTarget), "Declare war against the favorable pressure target");
      }
      if (decision.cardSearch?.stage === "offer" && option.id === "search") return result(25, "Use an optional authorized card search");
      const searched = decision.cardSearch?.candidates.find(candidate => candidate.optionId === option.id);
      if (searched) {
        const definition = this.definitions.get(searched.definitionId);
        const rule = definition && getBehavior(definition.behaviorRefsByRuleset["published-original-v1"]);
        if(own.influenceRating<10&&decision.cardSearch?.destination==="play"&&this.influenceInvestment(rule))return result(-100,"Build to influence rating ten before searching an income investment directly into play");
        const duplicate = visible.some(entry => entry.controllerSeat === view.recipient && entry.definitionId === searched.definitionId);
        const factors = { acquiredCard: 35, usefulAbilities: Object.values(definition?.printedAbilities ?? {}).reduce((sum, value) => sum + (value ?? 0), 0) * 2,
          agendaTransition: decision.cardSearch?.destination === "play" && rule?.agenda?.oppositionLossPermanentPower ? 75 : decision.cardSearch?.destination === "play" && rule?.agenda?.sponsorCorpsIncomeBelow && own.influenceRating >= rule.agenda.sponsorCorpsIncomeBelow ? -60 : 0,
          victoryDevelopment: rule?.agenda?.secretMasters && own.designations.includes("drakh") && !agendas.some(entry => this.behavior(entry)?.agenda?.secretMasters) ? 65 : 0,
          entryPrerequisites: decision.cardSearch?.destination !== "play" && searched.sponsorship?.requirementsMet === false
            ? -40 - Math.max(0, (searched.sponsorship.marks?.required ?? 0) - (searched.sponsorship.marks?.available ?? 0)) * 18 : 0,
          affordability: -Math.max(0, (definition?.printedCost ?? 0) - own.influenceRating) * 8,
          duplicateIdentity: duplicate ? -65 : 0 };
        return result(Object.values(factors).reduce((sum, value) => sum + value, 0), "Choose among authorized search candidates using current development, quoted entry prerequisites and affordability", factors);
      }
      if (option.pawnTarget) {
        const target=cardByRef.get(option.id);
        return result(option.pawnTarget.alreadyPawn ? -20 : 50 + (target ? this.value(target) : 0), "Prefer a new Pawn with useful visible abilities");
      }
      if (decision.kind === "list" && decision.sourceRef && /^(diplomacy|intrigue|psi|military|leadership):(diplomacy|intrigue|psi|military|leadership):(full|half)$/.test(option.id)) {
        const participant=cardByRef.get(decision.sourceRef),[,ability,portion]=option.id.split(":");
        return result(participant ? 20 + this.ability(participant,ability) / (portion === "half" ? 2 : 1) : -20, "Use the strongest offered participation ability");
      }
      if(option.sustainedSupport&&this.behavior(cardByRef.get(option.sustainedSupport.sourceRef))?.id==="character.narn-agitator"){
        const q=option.sustainedSupport,pool=remainingEntries??[],total=pool.reduce((n,e)=>n+e.count,0),affected=new Set(q.targets.map(t=>t.targetRef)),value=q.targets.reduce((n,t)=>{
          const target=cardByRef.get(t.targetRef);if(!target)return n;const ours=target.controllerSeat===view.recipient,held=view.hand.some(c=>this.behavior(c)?.conflict?.conflictType===t.ability&&this.conflictReward(this.behavior(c)?.conflict)>0),matching=pool.reduce((sum,e)=>sum+(e.effect?.conflict?.conflictType===t.ability&&this.conflictReward(e.effect.conflict)>0?e.count:0),0),publicRole=view.conflicts.some(c=>!c.faceDown&&c.initiatorSeat===target.controllerSeat&&c.type===t.ability),demand=ours?Math.min(1,Number(held)+matching/Math.max(1,total)):(publicRole?1:.5),other=view.cards.filter(c=>c.controllerSeat===target.controllerSeat&&c.primaryType==="character"&&!c.neutralized&&["support","innerCircle"].includes(c.zone)&&!affected.has(c.viewRef)).reduce((n,c)=>n+this.ability(c,t.ability),0),useful=t.amount*demand*(ours?7:5)/(1+other/Math.max(1,this.ability(target,t.ability)));
          return n+(ours?1:-1)*((t.atRisk?180:0)+(t.targetRef===q.sourceRef?0:useful));
        },0)-rotationOpportunity(q.sourceRef);
        return result(value,"Price the native shared sustained boost using known remaining role demand, rival gains and the source's lost readiness");
      }
      if(option.sustainedSupport?.targets.some(t=>t.incomingPsiPenalty!==undefined)){
        const q=option.sustainedSupport,demand=view.hand.some(c=>this.behavior(c)?.conflict?.conflictType==="psi")||deckEntries.some(e=>e.effect?.conflict?.conflictType==="psi");
        const value=q.targets.reduce((n,t)=>{const target=cardByRef.get(t.targetRef),threat=Math.max(0,...view.cards.filter(c=>!c.hidden&&c.controllerSeat!==view.recipient&&c.primaryType==="character"&&!c.neutralized).map(c=>this.ability(c,"psi"))),capacity=t.remainingCapacity??(target?Math.max(...Object.values(target.abilities??{})):0);
          return n+(demand?t.amount*7:0)-(threat>0?(t.incomingPsiPenalty??0)*5+(threat<capacity&&threat+(t.incomingPsiPenalty??0)>=capacity?60:0):0);
        },0)-rotationOpportunity(q.sourceRef);
        return result(value,"Sustain Psi contribution only for known Psi demand, pricing the paired incoming attack risk",undefined,"modeled");
      }
      if(option.sustainedSupport){const q=option.sustainedSupport;const value=q.targets.reduce((n,t)=>{const matching=deckEntries.reduce((sum,e)=>sum+(e.effect?.conflict?.conflictType===t.ability?e.count:0),0);return n+(t.atRisk?180:0)+t.amount*(matching?7:2);},0)-rotationOpportunity(q.sourceRef);return result(value,"Keep a useful native sustained boost while pricing the group's lost readiness");}
      if (option.leadershipSustain) {
        const quote = option.leadershipSustain;
        const factors = { fleetPreservation: quote.fleets.filter(f => f.atRiskWithoutLeadership && f.leadership > 0).length * 180,
          retainedLeadership: quote.fleets.reduce((sum, f) => sum + f.leadership * 2, 0),
          readinessOpportunity: -rotationOpportunity(quote.sourceRef), actionCost: -5 };
        return result(Object.values(factors).reduce((sum, n) => sum + n, 0), "Weigh keeping leadership against readying the character", factors);
      }
      if(option.participationTactics){
        const values=option.participationTactics.map(q=>{
          const c=view.conflicts.find(c=>c.id===q.conflictId),ours=q.capacities.find(f=>f.seatId===view.recipient);if(!c||!ours||q.influenceCost>own.availableInfluence)return -100;
          let benefit=0;
          if(c.initiatorSeat===view.recipient){
            const before=q.beforeMargin+ours.supportBefore-q.capacities.filter(f=>f.seatId!==view.recipient).reduce((n,f)=>n+f.opposeBefore,0),after=q.afterMargin+ours.supportAfter-q.capacities.filter(f=>f.seatId!==view.recipient).reduce((n,f)=>n+f.opposeAfter,0);
            for(const threshold of rewardMargins(c)){if(before<threshold&&after>=threshold)benefit=Math.max(benefit,marginReward(c,threshold));if(before>=threshold&&after<threshold)benefit-=marginReward(c,threshold);}
          }else{
            const rival=rivals.find(f=>f.seatId===c.initiatorSeat),initiator=q.capacities.find(f=>f.seatId===c.initiatorSeat);
            if(rival&&initiator&&rival.power>=view.manifest.victoryPower-2){const before=q.beforeMargin+initiator.supportBefore-ours.opposeBefore,after=q.afterMargin+initiator.supportAfter-ours.opposeAfter;for(const threshold of rewardMargins(c)){if(before>=threshold&&after<threshold)benefit=Math.max(benefit,marginReward(c,threshold));if(before<threshold&&after>=threshold)benefit-=marginReward(c,threshold);}}
          }
          return benefit-spendingCost(q.influenceCost)-(q.rotationRef?rotationOpportunity(q.rotationRef):0)-(q.rotationConsequences? q.rotationConsequences.damage*5+(q.rotationConsequences.neutralized?125:0)+(q.rotationConsequences.blocksVictory?200:0):0)-8;
        });const value=Math.max(-100,...values);return result(action==="play"?value:1000+value,"Price native participation opportunities for every seat, both sides' gains, payment and the selected teep's readiness");
      }
      if(option.eyeDevelopment){
        const values=option.eyeDevelopment.map(q=>{if(q.influenceCost>own.availableInfluence)return -100;const ours=q.recipientSeat===view.recipient,power=q.power.reduce((n,p)=>n+(p.after-p.before)*(p.seatId===view.recipient?32:-32),0),next=q.power.find(p=>p.seatId===view.recipient)?.after??own.power;return power+(ours?1:-1)*(q.ratingGain*14+q.destinyGain*3)+(ours&&next>own.power&&next>=view.manifest.victoryPower&&next>leader?180:0)-spendingCost(q.influenceCost)-(q.rotationRef?rotationOpportunity(q.rotationRef):0)-8;});
        const value=Math.max(-100,...values);return result(action==="sponsor"?value:1000+value,"Develop The Eye on a native legal host, valuing its controller's influence, Destiny and power against sponsorship cost and readiness");
      }
      if(option.eventRetrieval){const value=Math.max(-100,...option.eventRetrieval.map(q=>this.recoveredEventScore(input,q,action==="play"?ref:decision.sourceRef)));return result(action==="play"?value:1000+value,"Recover an event only when its native followup value exceeds recovery cost, another action and held alternatives");}
      if(option.shadowStrike){
        const values=option.shadowStrike.map(q=>{
          if(q.influenceCost>own.availableInfluence)return -100;
          let value=q.outcome.power.reduce((n,p)=>n+(p.after-p.before)*(p.seatId===view.recipient?32:-24),0)-spendingCost(q.influenceCost)-8;
          for(const ref of q.neutralizedRefs){const target=cardByRef.get(ref);if(target&&!target.hidden)value+=(target.controllerSeat===view.recipient?-1:1)*(35+Math.min(45,this.value(target)*4));}
          for(const m of q.conflicts){const c=view.conflicts.find(c=>c.id===m.conflictId);if(!c)continue;const rival=rivals.find(f=>f.seatId===c.initiatorSeat);for(const threshold of rewardMargins(c)){if(c.initiatorSeat===view.recipient){if(m.beforeMargin<threshold&&m.afterMargin>=threshold)value+=marginReward(c,threshold);if(m.beforeMargin>=threshold&&m.afterMargin<threshold)value-=marginReward(c,threshold);}else if(rival&&rival.power>=view.manifest.victoryPower-2&&m.beforeMargin>=threshold&&m.afterMargin<threshold)value+=marginReward(c,threshold);}}
          return value;
        });const value=Math.max(-100,...values);return result(action==="play"?value:1000+value,"Use native Shadow Strike neutralization, leader collateral, power and conflict outcomes against the actual influence payment");
      }
      if(option.retrievalChoices){const value=Math.max(-100,...option.retrievalChoices.map(retrievalScore));return result(action==="play"?value:1000+value,"Recover an eligible public character when its recruitment value exceeds both costs and held alternatives");}
      if(option.supportAssets){const value=Math.max(-100,...option.supportAssets.map(supportAssetScore));return result(action==="sponsor"?value:1000+value,"Develop native legal support or attachment gains, pricing sponsorship, readiness and redundancy");}
      if(option.weaponSuppression){const value=Math.max(-100,...option.weaponSuppression.map(weaponSuppressionScore));return result(decision.kind==="sponsor-pick"?1000+value:value-(action==="sponsor"?13:0),"Suppress participant Weapons only when native margins and opposing losses outweigh friendly collateral and cost");}
      if (option.recoveryChoices?.length) {
        const value = option.recoveryChoices.map(recoveryScore).sort((a, b) => b.score - a.score)[0];
        return result(value.score, "Weigh recovery against influence and current participation opportunities", value.factors);
      }
      if (decision.kind==="hand-inspection" && option.id==="done") return result(20,"Finish an authorized inspection and proceed to its actual card choice");
      if (decision.inspectedBottom) {
        const entry=decision.inspectedBottom.candidates.find(c=>c.optionId===option.id);
        if(entry) {
          const d=this.definitions.get(entry.definitionId), effect=d?.behaviorRefsByRuleset[view.manifest.rulesetId], rule=effect?getBehavior(effect):undefined;
          const abilities=Math.max(0,...Object.values(d?.printedAbilities??{}));
          const duplicate=mine.some(c=>c.definitionId===entry.definitionId) && ["character","group","agenda"].includes(d?.primaryType??"");
          const value=abilities*3+Object.values(d?.printedAbilities??{}).reduce((n,v)=>n+v,0)/2-(d?.printedCost??0)+(rule?.conflict && this.conflictReward(rule.conflict)>0?20:0)+(rule?.event && this.reward(rule.event.ops)>0?15:0)+(d?.primaryType==="character"?12:0)-(duplicate?30:0);
          return result(decision.inspectedBottom.deckSeat===view.recipient ? value<15?20-value:-10 : value>20?value-10:-10,
            decision.inspectedBottom.deckSeat===view.recipient?"Bottom an authorized low-value draw, preserving useful cards":"Bottom a valuable authorized rival draw");
        }
      }
      if (decision.freeDrawCount) return result(option.id===`free-draw:${decision.freeDrawCount.maximum}` && (view.deckCounts[view.recipient]??0)>=decision.freeDrawCount.maximum && view.hand.length<8 ? 50 : option.id===`free-draw:${decision.freeDrawCount.minimum}`?20:-10,"Choose extra free draws only with deck reserves and hand space");
      if (decision.inspectionConflict) return result(psiInspectionValue(option.id,decision.inspectionConflict.influenceCost),"Choose a public inspection target with cards remaining and credible Psi strength");
      if(option.aftermathResolution)return result(this.aftermathResolutionPlan(input,option.aftermathResolution).score,"Price native conflict reversal, collateral damage or newly legal held aftermaths against the actual sacrifice/rotations");
      if(behavior?.aftermath?.resolutionChange && action==="aftermath")return result(-100,"Preserve the card without a safe public aftermath quote");
      if (option.extraFreeDraw) {
        const q=option.extraFreeDraw, factors={repeatableDraw:q.gain>0 && q.deckCount>2 ? Math.max(15,65-view.hand.length*4) : 0,cardOpportunity:-8};
        return result(Object.values(factors).reduce((n,v)=>n+v,0),"Develop additional free draws without stacking duplicate or Bester replacements",factors);
      }
      if (option.protectionChoices?.length) {
        const value=protectionScore(option.protectionChoices)!;
        return result(decision.kind==="sponsor-pick"?1000+value.score:value.score,"Protect a threatened own character with a ready legal guardian, pricing the redirected risk",value.factors);
      }
      if (decision.protectionChoices?.length) {
        const value=protectionScore(decision.protectionChoices.filter(q=>q.protectedRef===option.id));
        return result(value?1000+value.score:1,"Choose the protected character from the legal guardian plan",value?.factors);
      }
      if (decision.kind==="declare" && action==="declare-inspection" && behavior?.group?.additionalPsiInspection)
        return result(psiInspectionValue(undefined,option.influenceCost??0),"Initiate an additional inspection only with credible public Psi strength");
      if (option.boardDevelopment) {
        const quote = option.boardDevelopment;
        let reachableReward = 0, lostReward = 0;
        for (const entry of quote.conflicts) {
          const conflict = view.conflicts.find(c => c.id === entry.conflictId);
          if (!conflict || conflict.faceDown || conflict.status !== "initiated") continue;
          const rival = view.factions.find(f => f.seatId === conflict.initiatorSeat);
          const ownConflict = conflict.initiatorSeat === view.recipient;
          const denial = rival && rival.seatId !== view.recipient && rival.power >= view.manifest.victoryPower - 2;
          for (const threshold of rewardMargins(conflict)) {
            if (ownConflict) {
              if (entry.beforeMargin < threshold && entry.afterMargin >= threshold) reachableReward = Math.max(reachableReward, marginReward(conflict,threshold));
              if (entry.beforeMargin >= threshold && entry.afterMargin < threshold) lostReward += marginReward(conflict,threshold)+20;
            } else if (denial) {
              if (entry.beforeMargin >= threshold && entry.afterMargin < threshold) reachableReward = Math.max(reachableReward, marginReward(conflict,threshold));
              if (entry.beforeMargin < threshold && entry.afterMargin >= threshold) lostReward += marginReward(conflict,threshold)+20;
            }
          }
        }
        // Temporary boosts need an actual committed margin; permanent auras can develop the board.
        const factors = { reachableReward, lostReward: -lostReward,
          permanentAbilities: quote.permanent ? quote.abilityChanges.reduce((sum, c) => sum + c.amount * (c.ability === "leadership" ? 8 : 10), 0) : 0,
          temporaryPenalties: quote.permanent ? 0 : quote.abilityChanges.reduce((sum, c) => sum + Math.min(0, c.amount) * 3, 0),
          readyCollateral: -(quote.readyDamage??[]).reduce((n,e)=>n+e.amount*10+(cardByRef.get(e.targetRef)?.viewRef===own.ambassadorViewRef?35:0),0),
          neutralizationRisk: -quote.neutralizationRisk * 300, unrestCost: -quote.unrest * (18 + own.unrest * 4),
          sponsorReadiness: quote.permanent && option.sponsorshipQuotes?.length ? -Math.min(...option.sponsorshipQuotes.map(q => q.sponsorRef === "faction" ? 0 : rotationOpportunity(q.sponsorRef))) : 0,
          influenceOpportunity: -spendingCost(quote.influenceCost), cardOpportunity: -8, actionCost: -5 };
        if (quote.neutralizationRisk || quote.influenceCost > own.availableInfluence) return result(-1000, "Preserve damaged characters and unaffordable resources", factors);
        return result(Object.values(factors).reduce((n, v) => n + v, 0), "Weigh native faction-wide ability gains against penalties, unrest and current conflict margins", factors);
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
          // Each quote names its actual recipient, including a Non-Aligned species ambassador.
          if (!ambassador || ambassador.controllerSeat !== view.recipient || ambassador.neutralized || ambassador.rotated) return result(-10, "Preserve assistant when the recipient is unavailable");
          if (conflictId === "abilities") {
            for (const conflict of view.conflicts) {
              const current = conflict.currentStrength;
              if (!current || conflict.faceDown || conflict.status !== "initiated" || conflict.initiatorSeat !== view.recipient ||
                  !decision.options.some(entry => entry.id === `support:${ambassador.viewRef}:${conflict.id}`)) continue;
              const gain = preview.abilityBonuses[conflict.type as AbilityName] ?? 0;
              const direct = decision.options.some(entry => entry.id === `support:${card.viewRef}:${conflict.id}`) ? this.ability(card, conflict.type) : 0;
              const base = this.ability(ambassador, conflict.type);
              const margin = Math.max(current.requiredMargin,...rewardMargins(conflict).filter(t=>t<=current.support-current.opposition+base+gain));
              const deficit = margin - (current.support - current.opposition);
              if (gain > direct && base > 0 && deficit > base && deficit <= base + gain) return result(printedMargins(conflict).includes(margin)?120:55, "Assist when the ambassador bonus beats direct participation and reaches a reward margin");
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
        if (action === "activate" && behavior?.group?.additionalPsiInspection) {
          const useful=usefulHandCount(card?.viewRef), usable=(view.deckCounts[view.recipient]??0)>=2;
          const factors={filteringOptions:usable?Math.max(0,22-useful*3):0,influenceOpportunity:-spendingCost(option.influenceCost??0),actionCost:-5};
          return result(Object.values(factors).reduce((n,v)=>n+v,0),"Inspect future draws according to usable hand options, not raw hand size",factors);
        }
        if (action === "activate" && activatedOf(behavior)?.corpsFatherSearch) {
          const host = card?.attachedTo ? cardByRef.get(card.attachedTo) : undefined;
          return result(host?.controllerSeat === view.recipient && own.influenceRating >= 10 ? 85 : -20,
            "Keep Mother's early income, then search the transition agenda and recruits");
        }
        if((action==="sponsor"||action==="activate") && (behavior?.group?.activated?.sustainedBoost?.targetHalfPsi || behavior?.group?.activated?.blankParticipantWeapons || behavior?.enhancement?.initiativeAbilitySnapshot || behavior?.group?.psiPerMarkAura))return result(-100,"Preserve resources without a public native support estimate");
        if (action === "sponsor" && behavior?.enhancement?.personalProtection) return result(-20,"Preserve resources without a demonstrated legal protection benefit");
        if (action === "sponsor" && card) {
          if (behavior?.enhancement?.hostGrantsPrintedMarks && behavior.enhancement.requireHostAmbassadorRace === own.race) {
            const definition = card.definitionId ? this.definitions.get(card.definitionId) : undefined;
            const useful = Object.keys(definition?.printedMarks ?? {}).some(mark => deckEntries.some(e => e.effect?.agenda?.powerPerFactionMark?.mark === mark));
            const duplicate = mine.some(c => c.definitionId === card.definitionId);
            const price = Math.min(...(option.sponsorshipQuotes?.map(q=>q.cost) ?? [cost(card)]));
            return result(useful && !duplicate ? 75 - spendingCost(price) : -20, "Recruit a unique ambassador mark engine with a submitted-deck payoff");
          }
          if (card.primaryType === "group") {
            const group=behavior?.group, price=Math.min(...(option.sponsorshipQuotes?.map(q=>q.cost)??[cost(card)]));
            if(group?.additionalPsiInspection) {
              const duplicate=mine.some(c=>this.behavior(c)?.group?.additionalPsiInspection);
              const useful=usefulHandCount(card.viewRef);
              const factors={repeatableFiltering:(view.deckCounts[view.recipient]??0)>6?Math.max(0,45-useful*5):0,inspectionPlan:Math.max(0,psiInspectionValue()),redundancy:duplicate?-100:0,influenceOpportunity:-spendingCost(price),cardOpportunity:-8};
              return result(Object.values(factors).reduce((n,v)=>n+v,0),"Recruit reusable inspection using the offered sponsorship cost and public deck reserves",factors);
            }
            if(group?.abilityAura) {
              const aura=group.abilityAura;
              const recipients=mine.filter(c=>c.primaryType==="character" && c.definitionId && this.definitions.get(c.definitionId)?.printedRace===aura.printedRace && (this.definitions.get(c.definitionId)?.printedAbilities[aura.ability]??0)>=(aura.minPrintedAbility??0)).length;
              return result(recipients ? 20+recipients*aura.amount*12-spendingCost(price) : -20,"Recruit an ability aura for qualifying public characters");
            }
            if(group?.activated?.ops.some(op=>op.op==="grantParticipantHalfDamage"))
              return result(ready.filter(c=>this.ability(c,"intrigue")>0).length>=3 ? 50-spendingCost(price) : -20,"Protect a developed Intrigue board");

            const activated = activatedOf(behavior), boost = activated?.ops[0];
            if (activated?.rotate && activated.target === "character" && activated.ops.length === 1 &&
                boost?.op === "continuousAbility" && boost.amount > 0 && boost.until === "whileSourceRotated") {
              const matching = deckEntries.reduce((n, entry) => n + (entry.effect?.conflict?.conflictType === boost.ability ? entry.count : 0), 0);
              const recipients = mine.filter(c => c.primaryType === "character" && !c.neutralized && this.ability(c, boost.ability) > 0);
              const price = option.sponsorshipQuotes?.length ? Math.min(...option.sponsorshipQuotes.map(q => q.cost)) : cost(card);
              const factors = { repeatableSupport: recipients.length && matching >= 4 ? 35 + Math.min(10, matching) * 3 + boost.amount * 5 : 0,
                redundantSupport: -mine.filter(c => this.behavior(c)?.group?.activated?.ops.some(op => op.op === "continuousAbility" && op.ability === boost.ability)).length * 30,
                influenceOpportunity: -spendingCost(price), cardOpportunity: -8 };
              return result(Object.values(factors).reduce((n, v) => n + v, 0), "Recruit reusable support for the deck's conflict plan while preserving influence and avoiding redundancy", factors);
            }
          }
          if (card.primaryType === "character") {
            // Price each complete sponsor route; the cheapest payment can rotate
            // the only character needed for the conflict we just declared.
            const route = option.sponsorshipQuotes?.map(q => ({ cost: q.cost, readiness: q.sponsorRef === "faction" ? 0 : rotationOpportunity(q.sponsorRef) }))
              .sort((a,b) => spendingCost(a.cost) + a.readiness - spendingCost(b.cost) - b.readiness)[0];
            const factors = { ...recruitmentFactors(card, route?.cost ?? cost(card)), sponsorReadiness: -(route?.readiness ?? 0) };
            return result(Object.values(factors).reduce((sum, value) => sum + value, 0), "Weigh useful abilities and agenda preparation against offered sponsorship costs", factors);
          }
          if (card.primaryType === "agenda") {
            const candidate = agendaEstimate(card), incumbents = agendas.map(agendaEstimate);
            if (!behavior?.agenda || (behavior.agenda.major || behavior.agenda.blocksStandardVictory) && !candidate.markPlan || behavior.agenda.hidden ||
                agendas.length && (!candidate.understood || incumbents.some(entry => !entry.understood))) return result(-50, "Unmodeled agenda comparison: preserve effects or victory conditions",undefined,"unmodeled");
            const price = option.sponsorshipQuotes?.length ? Math.min(...option.sponsorshipQuotes.map(quote => quote.cost)) : cost(card);
            const projectedPower = own.power + candidate.power / 24 - incumbents.reduce((sum, entry) => sum + entry.power / 24, 0);
            const plausibleFinish = candidate.markPlan && projectedPower >= view.manifest.victoryPower && projectedPower >= leader + view.manifest.majorMargin;
            const factors = {
              establishAgenda: agendas.length || candidate.markPlan ? 0 : 25,
              ongoingDevelopment: candidate.development,
              plausibleMajorFinish: plausibleFinish ? 260 : 0,
              plausibleStandardFinish: candidate.understood && !behavior.agenda.major && !behavior.agenda.blocksStandardVictory && standardEligible && projectedPower > own.power && projectedPower >= view.manifest.victoryPower && projectedPower > leader ? 200 : 0,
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
        if (action === "promote" && card) {
          const coalition = speciesAmbassador(card) && deckEntries.some(e => e.effect?.agenda?.safetyInNumbers || e.effect?.agenda?.speciesInnerCircleAllowance);
          return result(coalition ? 45 - cost(card) : own.innerCircle < 3 ? 40 - cost(card) : -5,
            coalition ? "Promote species ambassadors for the submitted coalition engine" : "Expand the Inner Circle conservatively");
        }
        if (action === "heal" && card) return result(card.neutralized ? 70 : 20, "Restore a damaged character");
        if ((action === "support" || action === "oppose") && card) {
          const conflict = view.conflicts.find(entry => entry.id === conflictId);
          if (!conflict || conflict.faceDown) return result(-20, "Unknown conflict outcome");
          const current = conflict.currentStrength;
          if (!current) return result(-20, "No public current-strength estimate; do not use resolved totals");
          const strength = option.participationStrength ?? participationStrength(card, conflict, action === "oppose");
          const deficit = (desiredMargin(conflict) ?? 1) - (current.support - current.opposition);
          if(conflict.hateCrime){
            const quote=conflict.hateCrime,margin=current.support-current.opposition;
            if(action==="support"&&conflict.initiatorSeat===view.recipient){const plan=hatePlan(quote,margin+availableSupport(conflict));return result(plan&&margin<plan.margin?90+Math.min(50,plan.value)-Math.abs(strength-(plan.margin-margin))/10:-20,"Commit only toward a reachable worthwhile Hate Crime outcome");}
            if(action==="oppose"){
              const available=decision.options.filter(o=>o.id.startsWith("oppose:")&&o.id.endsWith(`:${conflict.id}`)).reduce((n,o)=>n+(o.participationStrength??0),0);
              const at=(m:number)=>{const out=quote.outcomes.filter(o=>o.margin<=m).at(-1);return out?hateValue(quote,out):0;};
              const recovered=at(margin-available)-at(margin);
              return result(recovered>0?60+Math.min(80,recovered)-Math.max(0,strength-available)/10:-20,"Oppose Hate Crime when the currently legal roster can prevent harm to us");
            }
          }
          if (conflict.deckInspectionReward && (view.deckCounts[conflict.deckInspectionReward.deckSeat]??0)<2) return result(-10,"Preserve participants when the inspection target has no useful deck reserve");
          if (action === "support" && conflict.initiatorSeat === view.recipient && deficit > 0) {
            const setup=current.support-current.opposition >= (desiredMargin(conflict,false)??current.requiredMargin);
            return result((setup?55:110)-Math.abs(strength-deficit)/10,setup?"Commit toward a reachable held aftermath margin without paying for excess strength":"Commit toward the current reward margin, limiting excess strength");
          }
          const rival = view.factions.find(faction => faction.seatId === conflict.initiatorSeat);
          if (action === "oppose" && conflict.status === "initiated" && conflict.initiatorSeat !== view.recipient && rival && !rival.eliminated &&
              current.oppositionPowerSeats?.includes(view.recipient) && current.oppositionBySeat && strength > 0) {
            const supplied = current.oppositionBySeat[view.recipient] ?? 0;
            // A loss requires support <= opposition, not merely missing a printed reward margin.
            // We must also supply at least half of all opposition, including automatic opposition.
            const needed = Math.max(current.support - current.opposition, current.opposition - 2 * supplied, supplied > 0 ? 0 : 1);
            const available = decision.options.filter(o => o.id.startsWith("oppose:") && o.id.endsWith(`:${conflict.id}`)).reduce((sum, o) => {
              const c = cardByRef.get(o.id.split(":")[1]);
              return sum + (c ? o.participationStrength ?? participationStrength(c, conflict, true) : 0);
            }, 0);
            if (needed > 0 && available >= needed) {
              const factors = { agendaPower: 75 * Math.min(1, strength / needed),
                excessCommitment: -Math.max(0, strength - needed) / 5,
                ownConflictOpportunity: usefulSupport(card.viewRef) ? -40 : 0, readinessCost: -8 };
              return result(Object.values(factors).reduce((n, v) => n + v, 0), "Supply a reachable loss and half the opposition for the active agenda", factors);
            }
          }
          if (action === "oppose" && conflict.status === "initiated" && conflict.initiatorSeat !== view.recipient && rival && !rival.eliminated && rival.power >= view.manifest.victoryPower - 2) {
            const margin = current.support - current.opposition;
            const offered = decision.options.filter(entry => entry.id.startsWith("oppose:") && entry.id.endsWith(`:${conflict.id}`));
            const available = offered.reduce((sum, entry) => {
              const participant = cardByRef.get(entry.id.split(":")[1]);
              return sum + (participant ? (entry.participationStrength ?? participationStrength(participant, conflict, true)) : 0);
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
          const price=option.influenceCost??behavior.event.influenceCost??0;
          const draws=behavior.event.ops.reduce((n,op)=>n+(op.op==="drawCards"?op.amount:0),0);
          if(draws && behavior.event.ops.every(op=>op.op==="drawCards"))
            return result(view.hand.length<=8 && (view.deckCounts[view.recipient]??0)>0 ? 35+draws*8-spendingCost(price) : -10,"Draw useful options while hand and deck reserves permit");
          if(!behavior.event.ops.length||!behavior.event.ops.every(op=>op.op==="gainInfluence"||op.op==="powerBonus"||op.op==="councilVote"))return result(-20,"Unmodeled event effect: no public contextual plan",undefined,"unmodeled");
          const benefit = this.reward(behavior.event.ops);
          const powerOnly = behavior.event.ops.some(op => op.op === "powerBonus") && !behavior.event.ops.some(op => op.op === "gainInfluence");
          const powerGain = behavior.event.ops.reduce((sum, op) => sum + (op.op === "powerBonus" && op.who !== "target" ? op.amount : 0), 0);
          const enoughMargin = standardEligible ? own.power + powerGain > leader : own.power + powerGain >= leader + view.manifest.majorMargin;
          if (powerOnly && (own.power + powerGain < view.manifest.victoryPower || !enoughMargin)) return result(-10, "Save temporary power for a plausible finish");
          return result(benefit > 0 && price <= own.availableInfluence ? 45 + benefit - spendingCost(price) : -10, "Prefer understood influence or power events");
        }
        if(["agenda.war-footing","group.saboteurs","event.carpe-diem","event.shadow-strike","event.ability-as-int-on-dip","event.obey","event.level-the-playing-field","enhancement.the-eye","group.influential-lords","event.pain","event.gestalt","event.concentrated-effort","group.drakh-entire"].includes(behavior?.id??""))return result(-100,"Preserve resources without a supported public event plan");
        return result(-20, "Unmodeled action: prefer passing");
      }
      if (decision.kind === "declare" && action === "declare-table-agenda" && behavior?.agenda?.declarationConflict?.behaviorId === "conflict.knowledge-is-power") {
        const spec = behavior.agenda.declarationConflict;
        const strength = ready.reduce((n,c) => n + this.ability(c,spec.type),0);
        const weakest = Math.min(Infinity, ...rivals.map(r => view.cards.filter(c => !c.hidden && c.controllerSeat === r.seatId && !c.rotated && !c.neutralized && ["support","innerCircle"].includes(c.zone)).reduce((n,c)=>n+this.ability(c,spec.type),0)));
        const price=option.influenceCost??spec.cost;
        return result(own.influenceRating >= 10 && own.availableInfluence >= price && strength >= weakest + 5 ? 65 + strength - spendingCost(price) : -20,
          "Budget the repeatable Intrigue conflict only with a credible public winning margin");
      }
      if (decision.kind === "declare" && action === "declare" && isControl(behavior))
        return result(controlDeclaration(behavior!, option.targetRefs ?? []), "Weigh legal control targets against public defense, outcome margins and costs");
      if (decision.kind === "declare" && action === "declare" && behavior?.conflict) {
        const capacity = Math.max(...[behavior.conflict.conflictType, ...(behavior.conflict.allowAlternateParticipation ?? [])]
          .map(ability => ready.filter(entry => entry.primaryType === "character" || entry.primaryType === "fleet")
            .reduce((sum, entry) => sum + this.ability(entry, ability), 0)));
        const benefit = this.conflictReward(behavior.conflict);
        const conflict = behavior.conflict;
        const income = (conflict.onWin ?? []).reduce((sum, op) => sum + (op.op === "gainInfluence" ? op.amount : 0), 0);
        const incomeConflict = income > 0 || !!conflict.racialTreaty || !!conflict.exchangeOutcomeInfluence ||
          !!conflict.rewardUniqueLeadingSideInfluence || !!conflict.rewardSupportExtremes || !!conflict.racialFleetSkirmish || !!conflict.limitedStrike || !!conflict.gunboatDiplomacy || conflict.verdict === "saber-rattling" ||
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
        // Ten influence is an economy preference, not a plan to earn the reward.
        const required = conflict.automaticOpposition + Math.max(1, conflict.rewardMargin ?? 1);
        const base = capacity >= required && benefit > 0 ? 30 + benefit + capacity : -10;
        const earlyIncome = own.influenceRating < 10 && incomeConflict && !plausibleFinish && !agendaProgress;
        if(earlyIncome&&this.influenceInvestment(behavior))return result(-100,"Build to influence rating ten before spending an ordinary income-development conflict",{earlyIncomeConservation:-100});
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
        return result(1000 - spendingCost(option.influenceCost) - (sponsor ? rotationOpportunity(sponsor.viewRef) : 0), "Compare offered sponsor payments with live conflict readiness");
      }
      if (decision.kind === "sponsor-pick" && option.id === "faction") return result(100, "Preserve character readiness with faction sponsorship");
      const selected = cardByRef.get(option.id);
      if (selected && ["target", "attach-enhancement"].includes(decision.kind) && decision.sourceRef) {
        const source=cardByRef.get(decision.sourceRef);
        if(activatedOf(this.behavior(source))?.corpsFatherSearch)
          return result(selected.controllerSeat===view.recipient ? 100 : -100,"Attach Father to our own Mother");
        const value = boostValue(cardByRef.get(decision.sourceRef), selected, false);
        if (value > 0) return result(value, "Target our ready character that can close the conflict deficit");
      }
      if (selected && decision.kind === "sponsor-pick") return result(30 - this.value(selected), "Rotate the least versatile available sponsor");
      if (selected && decision.kind === "list") return result(-this.value(selected), "Conservative mandatory card selection");
      // Target decisions can identify public conflicts directly (for agenda support).
      const targetConflict = view.conflicts.find(conflict => conflict.id === option.id);
      if (targetConflict) return result(targetConflict.initiatorSeat === view.recipient ? 50 : -10, "Prefer our own conflict for unresolved targeting");
      if(["aftermath.amb-int-dip-1","aftermath.amb-int-2","aftermath.debt-of-gratitude","aftermath.approval-of-the-grey","group.influential-lords","event.pain","event.gestalt","event.concentrated-effort","group.drakh-entire"].includes(behavior?.id??this.behavior(cardByRef.get(decision.sourceRef??""))?.id??""))return result(-100,"Preserve the card without a safe public development plan");
      return result(-20, "Unmodeled choice: deterministic legal fallback");
    });
    const weighted=ranked.map(option=>weightOption(option,this.profile));
    // Native route gains are marginal. Compare an improving coupon sequence on
    // the same scale as its immediate purchase, including profile weights.
    for(const option of weighted)for(const route of purchaseImprovements.get(option.id)??[]){const direct=weighted.find(o=>o.id===`sponsor:${route.cardRef}`);if(direct&&direct.score>0){const gain=weightOption({id:option.id,score:route.benefit},this.profile).score;option.score=Math.max(option.score,direct.score+gain);}}
    return weighted.sort((a, b) => b.score - a.score || decision.options.findIndex(option => option.id === a.id) - decision.options.findIndex(option => option.id === b.id));
  }

  async decide(input: Input) { return this.choose(input); }

  choose(input: Input, ranked?: ScoredAgentOption[]) {
    const monitored=monitoredControllerChoice(input.observation)??monitoredNegotiationReply(input.observation);
    if(monitored)return {command:monitored};
    ranked??=this.rank(input);
    const decision = input.observation.pending!.decision!;
    if(decision.min===2&&decision.max===2&&decision.options.some(o=>o.coordinatedFire?.length)){
      const plans=[...new Map(decision.options.flatMap(o=>o.coordinatedFire??[]).map(p=>[JSON.stringify([p.selectionRefs,p.targetRef,p.conflictId]),p])).values()];
      const options=plans.map((plan,index)=>({id:String(index),label:"Joint attack plan",coordinatedFire:[plan]})),synthetic={...decision,min:1,max:1,options};
      const observation={...input.observation,pending:{...input.observation.pending!,decision:synthetic}},best=this.rank({...input,observation})[0];
      if(best)return decisionCommand(input.observation,plans[Number(best.id)].selectionRefs);
    }
    if(decision.replacementFollowup?.plans?.length){
      const quote=decision.replacementFollowup,plan=[...quote.plans!].sort((a,b)=>this.complexReplacementScore(input,quote,b)-this.complexReplacementScore(input,quote,a))[0];
      const option=plan.followups?.[0]?.optionId;
      if(option && decision.options.some(o=>o.id===option))return decisionCommand(input.observation,[option]);
    }
    if(decision.replacement?.plans?.length){
      // On equal value keep fewer aftermaths: some drawbacks have no price.
      const quote=decision.replacement,plan=[...quote.plans!].sort((a,b)=>this.complexReplacementScore(input,quote,b)-this.complexReplacementScore(input,quote,a)||(a.aftermaths?.length??0)-(b.aftermaths?.length??0))[0];
      const selected=(plan.selection??plan.aftermaths??[]).filter(id=>decision.options.some(o=>o.id===id));
      return decisionCommand(input.observation,selected.slice(0,decision.max));
    }
    if(decision.aftermathResolution){
      const plan=this.aftermathResolutionPlan(input,decision.aftermathResolution);
      return decisionCommand(input.observation,plan.payments.filter(c=>decision.options.some(o=>o.id===c.viewRef)).slice(0,Math.max(decision.min,Math.min(decision.max,plan.count))).map(c=>c.viewRef));
    }
    if(decision.kind === "action") {
      const view=input.observation;
      const mother=view.cards.find(c=>c.controllerSeat===view.recipient && c.zone==="agenda" && this.behavior(c)?.agenda?.sponsorCorpsIncomeBelow);
      const entry=mother && view.legalActions.find(a=>{
        if(!a.id.startsWith("anytime-free:sponsor:"))return false;
        const card=view.hand.find(c=>c.viewRef===a.id.split(":")[2]);
        return card && activatedOf(this.behavior(card))?.corpsFatherSearch;
      });
      if(entry) return {command:{...decisionCommand(view,[]).command,kind:"freeCharacterEntry",args:{decisionId:view.pending?.decisionId,actionId:entry.id}}};
    }
    const positive = ranked.filter(option => option.score > 0);
    if (!positive.length) {
      // Mandatory development and search decisions still have opportunity costs. Do not
      // discard their ranking merely because every legal alternative is bad.
      if (decision.min > 0 && (decision.handFilteringBottom || decision.cardSearch?.stage === "select" || decision.options.some(option => option.deckPriority||option.actionOpportunity||option.coordinatedFire?.length||option.currencyAftermath||option.abilityAftermath||option.elderDevelopment?.length||option.ambassadorOffer||option.characterOpportunity||option.economyProtection?.length||option.handFiltering?.length||option.assetOpportunity?.length||option.eventOpportunity||option.contextualControl?.length || option.damageAllocation || option.nextConflictPlan || option.fixedSupport?.length || option.aftermathDevelopment?.length || option.development || option.developmentChoices?.length || option.recoveryChoices?.length || option.retrievalChoices?.length || option.eventRetrieval?.length || option.participationTactics?.length || option.eyeDevelopment?.length || option.shadowStrike?.length || option.markDevelopmentChoices?.length || option.markSearch)) &&
          !decision.options.some(option => ["pass", "decline", "none", "abstain"].includes(option.id)))
        return decisionCommand(input.observation, ranked.slice(0, decision.min).map(option => option.id));
      return this.fallback.choose(input);
    }
    const count = Math.max(decision.min, Math.min(decision.max, positive.length));
    return decisionCommand(input.observation, ranked.slice(0, count).map(option => option.id));
  }
}
