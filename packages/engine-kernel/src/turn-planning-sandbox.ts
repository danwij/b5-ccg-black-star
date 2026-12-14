import { effectiveCatalogDefinition, effectiveInstanceDefinition } from "./copied-definition";
import { withPlanningDeadline, isPlanningDeadline } from "./planning-deadline";
import { getBehavior } from "@b5/card-behaviors";
import { canonicalString, type CardDefinition, type DecisionAgent, type SeatObservation, type PublicStateReconstruction } from "@b5/rules-api";
import { Engine } from "./engine";
import { conflictResolutionOrder } from "./conflict-order";
import { withProjectionStatCache } from "./stats";
import { HeuristicAgent } from "./heuristic-agent";
import { capturePublicState, reconstructPlanningState } from "./public-state-reconstruction";

type Input = Parameters<DecisionAgent["decide"]>[0];
export interface TurnPlanStep {
  kind: string;
  optionIds: string[];
  /** Conflicts created after this decision can receive different authority IDs. */
  conflicts: Array<{ id: string; sourceRef?: string; initiator: string; type: string }>;
  expectedBoard: string;
  expectedRules: string;
}
export interface TurnPlan {
  turn: number;
  recipient: string;
  manifestHash: string;
  createdVersion: number;
  declaration?: string;
  steps: TurnPlanStep[];
  supporters: Array<{ cardRef: string; conflictSourceRef?: string; strength: number }>;
  sponsorships: Array<{ cardRef: string; sponsorRef: string; influenceCost: number }>;
  score: number;
  /** Native victory eligibility after supported public conflict outcomes; opponents still assumed to pass. */
  winning?: boolean;
  complete: boolean;
  /** Verified native support prefix; later development was not predicted. */
  certifiedPrefix?: boolean;
  continuationBoundary?: string;
  expansions: number;
  assumptions: string[];
}

export interface TurnSearchDiagnostics {
  version: number; turn: number; recipient: string; decisionId?: string;
  status: string; elapsedMs: number; expansions: number;
  budget: { maxSteps: number; deadlineMs: number };
  candidates: Array<{ id: string; score: number; reason: string; eligible: boolean; shortlisted:boolean; skipReason?:string }>;
  attempts: Array<{ declaration?: string; mode: string; status: string; expansions: number; elapsedMs: number; score?: number; error?: string; certifiedPrefix?: boolean }>;
  selected?: { declaration?: string; score: number; complete: boolean; certifiedPrefix: boolean };
}
export function turnSearchDiagnostics(input: Input): TurnSearchDiagnostics {
  return {version:input.observation.version,turn:input.observation.turn,recipient:input.observation.recipient,decisionId:input.decision?.decisionId,
    status:"not-started",elapsedMs:0,expansions:0,budget:{...input.budget},candidates:[],attempts:[]};
}

/** Stable across passes, log entries, decision IDs, and speculative conflict numbering. */
export function turnBoardKey(view: SeatObservation, generations: Array<[string, number]> = []): string {
  const conflictKey = (id: string) => {
    const c = view.conflicts.find(c => c.id === id);
    return c ? c.cardViewRef ?? `${c.initiatorSeat}/${c.type}/${id}` : id;
  };
  return canonicalString({ turn: view.turn, phase: view.phase, manifest: view.manifest.manifestHash, recipient: view.recipient,
    factions: view.factions, cards: [...view.cards, ...view.hand].map(c => ({ ...c })).sort((a,b) => a.viewRef.localeCompare(b.viewRef)),
    conflicts: view.conflicts.map(c => ({ ...c, id: conflictKey(c.id), targetConflictId: c.targetConflictId ? conflictKey(c.targetConflictId) : undefined })).sort((a,b) => a.id.localeCompare(b.id)),
    generations: [...generations].sort(([a],[b]) => a.localeCompare(b)), globals: view.globals, tensions: view.tensions, states: view.states,
    deckCounts: view.deckCounts, opponentHandCounts: view.opponentHandCounts, discardCounts: view.discardCounts,
    politicalEffects: view.politicalEffects, diplomaticRules: view.diplomaticRules });
}
export function packetGenerations(packet: PublicStateReconstruction): Array<[string, number]> {
  return packet.cards.map(c => [String(c.id), Number(c.entryGeneration)]);
}

/** Public rule dependencies that can change costs/permissions without moving a card. */
export function turnRuleKey(packet: PublicStateReconstruction): string {
  const bookkeeping = new Set(["matchId","version","status","phase","substep","initiative","sequence","readyRounds","activeSeat","passMarks","cursor","lastChanceSequence","actionOrdinal","actionChances","changeLog","resumeStack","revealedThisTrigger",
    // Bug 12: the conflict naming its target is turn progress, like the cursor; its id is not stable across a reconstructed world.
    "initiatingConflictId"]);
  const { world } = packet;
  return canonicalString({world:Object.fromEntries(Object.entries(world).filter(([key])=>!bookkeeping.has(key))),
    factions:packet.factions.map(f=>Object.fromEntries(Object.entries(f).filter(([key])=>!["lastPassSequence","lastSubstantiveSequence"].includes(key))))});
}

/** No private hands/deck order enter this runtime. Effects and costs run in the native rules. */
export async function planTurn(input: Input, definitions: readonly CardDefinition[], policy: HeuristicAgent, failures: string[] = [], initialRanking?: ReturnType<HeuristicAgent["rank"]>, diagnostics = turnSearchDiagnostics(input), deadlineAt?:number): Promise<TurnPlan | undefined> {
  const packet = input.planningState, view = input.observation, decision = input.decision;
  const started = performance.now();
  const stop = (status: string) => { diagnostics.status=status; diagnostics.elapsedMs=performance.now()-started; return undefined; };
  if (!packet) return stop("missing-planning-state");
  if (!decision || !["declare", "action"].includes(decision.kind)) return stop("unsupported-decision");
  if (input.budget.maxSteps < 1 || input.budget.deadlineMs <= 0) return stop("no-budget");
  diagnostics.status="searching";
  const expected = { recipient: view.recipient, version: view.version, decisionId: decision.decisionId, manifestHash: view.manifest.manifestHash };
  // Unknown references can be mandatory rule dependencies. Do not certify a plan by dropping them.
  if (packet.unknown.references) return stop("unknown-references");
  const limit = Math.min(256, Math.floor(input.budget.maxSteps));
  const deadline = Math.max(0,Math.min(750,input.budget.deadlineMs*.65,(deadlineAt??Infinity)-started));
  let branchStepLimit=limit, branchDeadline=deadline,seekingSupport=false;
  const timeBoundary=()=>seekingSupport?deadline:Math.min(deadline,branchDeadline);
  const work=<T>(read:()=>T):T=>withPlanningDeadline(started+timeBoundary(),read);
  const catalog = new Map(definitions.map(d => [d.id,d]));
  let initial: Engine;
  try {
    const rebuilt = work(()=>reconstructPlanningState(packet,expected,catalog));
    initial = work(()=>new Engine("turn-planning",packet.manifest,[],1,{catalog},rebuilt));
  } catch(error) { return stop(isPlanningDeadline(error)?"deadline":"reconstruction-failed"); }
  initial["replacementPlanningActor"] = view.recipient;
  initial.state.turn = view.turn; initial.state.phase = view.phase; initial.state.substep = view.substep;
  initial.state.initiative = [...view.initiative]; initial.state.status = "playing";
  initial.state.cursor = initial["turnOrder"]().indexOf(view.recipient);
  initial.state.activeSeat = view.recipient;
  const boundBoard=work(()=>turnBoardKey(view,packetGenerations(packet))),boundRules=work(()=>turnRuleKey(packet));
  let expansions = 0;
  const remaining = () => expansions < Math.min(limit,branchStepLimit) && performance.now() - started < timeBoundary();
  const exhausted = () => expansions >= limit ? "step-budget" : performance.now()-started >= deadline ? "deadline" : "branch-budget";
  // One entry per isolated simulated world. Never retain stat scopes across
  // mutations; only detached read results can survive until the next command.
  type Reads = {state:Engine["state"];version:number;pending:Engine["state"]["pending"];view?:SeatObservation;ranking?:ReturnType<HeuristicAgent["rank"]>;board?:string;rules?:string};
  const readViews = new WeakMap<Engine,Reads>();
  const reads = (world:Engine):Reads => {
    let entry=readViews.get(world);
    if(!entry || entry.state!==world.state || entry.version!==world.state.version || entry.pending!==world.state.pending){
      entry={state:world.state,version:world.state.version,pending:world.state.pending};readViews.set(world,entry);
    }
    return entry;
  };
  const invalidate = (world:Engine) => readViews.delete(world);
  const participationOnly=new WeakSet<Engine>();
  const fork = (world: Engine, sponsorships: TurnPlan["sponsorships"], supportOnly=false) => {
    const copy = work(()=>new Engine("turn-planning", packet.manifest, [], 1, { catalog }, world.snapshot()));
    copy["replacementPlanningActor"] = view.recipient;
    // An explicit rollout assumption, not knowledge of an opponent's hand.
    // Native foreign menus may offer public actions; speculative opponents only
    // pass/decline. Any own hidden-deck transition still throws in the kernel.
    const ownHand = copy["hand"].bind(copy);
    copy["hand"] = seat => seat === view.recipient ? ownHand(seat) : [];
    if(supportOnly)participationOnly.add(copy);
    const fullActions=copy["actionOptions"].bind(copy);
    copy["actionOptions"]=(seat,mercenary=false)=>{
      if(mercenary)return fullActions(seat,mercenary);
      const foreign=seat!==view.recipient;
      if(!foreign&&!participationOnly.has(copy))return fullActions(seat,false);
      // This branch explores native participation only. It does not need draws,
      // recruitment previews or opponents' unchosen activated abilities.
      // Keep mandatory duties explicit; never invent a foreign pass through one.
      const duty=copy["hasTensionOppositionDuty"](seat)||copy["hasMarkedFleetDuty"](seat);
      if(foreign&&duty)throw new Error("Opponent mandatory participation boundary.");
      const options:import("@b5/rules-api").ChoiceOption[]=duty?[]:[{id:"pass",label:"Pass"}];
      if(!foreign&&!copy["boggedDown"](seat))for(const c of copy.state.conflicts.filter(c=>c.status==="initiated"))
        options.push(...copy["participationOptions"](seat,c,false));
      return options.filter(o=>!copy["actionOptionBanned"](o.id));
    };
    // Observe the sponsor the native routine actually uses, including automatic
    // faction/single-sponsor routes that do not open a sponsor-pick prompt.
    const finishSponsor = copy["finishSponsor"].bind(copy);
    copy["finishSponsor"] = (actor,ref,sponsorRef,destination=actor,phase="ask") => {
      const beforeZone = copy.state.instances[ref]?.zone;
      const before = copy.state.factions.find(f=>f.seatId === actor)!.appliedInfluence;
      finishSponsor(actor,ref,sponsorRef,destination,phase);
      if (actor === view.recipient && beforeZone === "hand" && copy.state.instances[ref]?.zone !== "hand") {
        const paid = copy.state.factions.find(f=>f.seatId === actor)!.appliedInfluence-before;
        sponsorships.push({cardRef:ref,sponsorRef,influenceCost:Math.max(0,paid)});
      }
    };
    return copy;
  };
  const project = (world: Engine) => {
    const cached=reads(world);if(cached.view)return cached.view;
    // The normal projection reads deck/hand counts. Use its read-only public
    // view with decision enrichment disabled, then attach already-native menu
    // offers. The reconstructed world contains no private piles to inspect.
    const planningActor = world["replacementPlanningActor"];
    world["replacementPlanningActor"] = undefined;
    let projected: SeatObservation;
    try { projected = work(()=>withProjectionStatCache(world.state,catalog,()=>world["projectView"](view.recipient,false,false,false))); }
    finally { world["replacementPlanningActor"] = planningActor; }
    const pending = world.state.pending;
    if (pending) projected.pending = { decisionId:pending.decisionId,chooserSeat:pending.chooserSeat,youAreChooser:pending.chooserSeat === view.recipient,publicPrompt:pending.publicPrompt,
      decision:{decisionId:pending.decisionId,chooserSeat:pending.chooserSeat,kind:pending.kind,optional:pending.optional,prompt:pending.prompt,min:pending.min,max:pending.max,
        options:pending.options as import("@b5/rules-api").ChoiceOption[],sourceRef:[pending.resume.instanceId,pending.resume.sourceId,
          (pending.resume.partial as {cardInstanceId?:string}|undefined)?.cardInstanceId,
          (pending.resume.conflictPartial as {cardInstanceId?:string}|undefined)?.cardInstanceId].find((id):id is string=>typeof id==="string")} };
    projected.legalActions = pending?.options.map(o=>({id:o.id,label:o.label,explanation:o.label})) ?? [];
    // Draw piles are intentionally absent from the public reconstruction. Retain
    // counts/composition as observations, never infer an empty real draw pile.
    projected.deckCounts = view.deckCounts; projected.opponentHandCounts = {...view.opponentHandCounts,[view.recipient]:projected.hand.length};
    projected.ownDeckList = view.ownDeckList; projected.deckKnowledge = view.deckKnowledge;
    return cached.view=projected;
  };
  const ranking = (world: Engine) => {
    const cached=reads(world);if(cached.ranking)return cached.ranking;
    const observation = project(world);
    return cached.ranking=work(()=>policy.rank({ ...input, observation, decision: observation.pending?.decision ?? null }));
  };
  const boardKey = (world: Engine) => reads(world).board ??= turnBoardKey(project(world), Object.values(world.state.instances).map(c => [c.id,c.entryGeneration]));
  const ruleKey = (world: Engine) => {
    const cached=reads(world);if(cached.rules!==undefined)return cached.rules;
    const pending = world.state.pending, planningActor = world["replacementPlanningActor"];
    world.state.pending = null; world["replacementPlanningActor"] = undefined;
    try { return cached.rules=work(()=>withProjectionStatCache(world.state,catalog,()=>turnRuleKey(capturePublicState(world,view.recipient,catalog)))); }
    finally { world.state.pending = pending; world["replacementPlanningActor"] = planningActor; }
  };
  const recordStep = (world: Engine, ids: string[], steps: TurnPlanStep[]) => work(()=>withProjectionStatCache(world.state,catalog,()=>{
    const pending = world.state.pending!;
    if(pending.chooserSeat!==view.recipient)return;
    // Every branch's first own command starts at the exact authorized input.
    // No reconstructed projection can improve that fingerprint. After any
    // native mutation, version mismatch restores the ordinary fresh reads.
    const bound=steps.length===0&&world.state.version===initial.state.version&&pending.kind===decision.kind;
    const before = bound?view:project(world);
    steps.push({kind: pending.kind, optionIds: ids, expectedBoard: bound?boundBoard:boardKey(world),expectedRules:bound?boundRules:ruleKey(world),
      conflicts: before.conflicts.map(c => ({id:c.id,sourceRef:c.cardViewRef,initiator:c.initiatorSeat,type:c.type}))});
  }));
  let observeCommand:(()=>void)|undefined;
  const execute = (world: Engine, ids: string[], steps: TurnPlanStep[]) => {
    const pending = world.state.pending;
    if (!pending || !remaining()) throw new Error("Planning budget or choice boundary.");
    recordStep(world,ids,steps);
    expansions++;
    invalidate(world);
    const result = work(()=>world.apply(pending.chooserSeat, {kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:[...ids]},matchId: world.state.matchId,
      expectedVersion: world.state.version, commandId: `turn-plan-${world.state.version}-${expansions}` }));
    if (!result.ok) throw new Error(result.error?.message ?? "Native plan rejected.");
    // Random effects are outside a deterministic visible-resource plan.
    if (world.state.randomLog.length) throw new Error("Unknown random transition.");
    observeCommand?.();
  };
  const actionMenu = (world: Engine) => {
    if (world.state.pending) return;
    if (world.state.phase !== "action" || world.state.turn !== view.turn || world.state.resumeStack.length) throw new Error("Unsettled action boundary.");
    invalidate(world);
    world.state.cursor = world["turnOrder"]().indexOf(view.recipient);
    world.state.activeSeat = view.recipient;
    work(()=>world["promptAction"](false));
  };
  // A source that reads a hidden pile needs a new observation before continuing.
  const unknownEffect = (value: unknown): boolean => {
    if (!value || typeof value !== "object") return false;
    return Object.entries(value).some(([key,v]) => /draw|search|shuffle|random|deck|crusade|hand|reveal|inspect|vote|bid/i.test(key) && v !== false && v !== undefined && v !== 0 ||
      key === "op" && typeof v === "string" && /draw|search|shuffle|random|deck|hand|reveal|inspect|vote|bid/i.test(v) || unknownEffect(v));
  };
  const supported = (world: Engine, id: string) => {
    if (id === "pass" || id === "build") return true;
    // Participating does not activate a character's separate printed ability.
    // Actual unknown draws/random effects still stop native execution below.
    if (/^(support|oppose):/.test(id)) return true;
    if (!/^(sponsor|support|oppose|heal|repair|promote|lead|assist|play|activate):/.test(id)) return false;
    const ref = id.slice(id.indexOf(":")+1).split(":")[0], card = world.state.instances[ref];
    const rule = card && getBehavior(effectiveCatalogDefinition(catalog, card, world.state)?.behaviorRefsByRuleset[view.manifest.rulesetId]);
    return !unknownEffect(rule);
  };
  const sponsorChoice = (world: Engine): string | undefined => {
    const pending = project(world).pending?.decision;
    if (!pending) return;
    const cost = (id: string, influence: number) => {
      let readiness = 0;
      for (const c of world.state.conflicts.filter(c => c.status === "initiated" && c.initiatorSeat === view.recipient)) {
        const current = world["publicConflictStrength"](c); if (!current) continue;
        const roster = world["participationOptions"](view.recipient,c,false).filter(o => o.id.startsWith("support:"));
        const ours = roster.find(o => o.id === `support:${id}:${c.id}`)?.participationStrength ?? 0;
        const needed = current.requiredMargin - current.support + current.opposition;
        const total = roster.reduce((n,o) => n+(o.participationStrength??0),0);
        if (needed > 0 && ours > 0) readiness = Math.max(readiness, total >= needed && total-ours < needed ? 200 : 12);
      }
      return influence*4+readiness+(id === "faction" ? 0 : .1);
    };
    // Promotion menus offer native sponsor references without a numeric quote.
    // Use their legal ranking rather than treating the complete menu as unknown.
    return [...pending.options].filter(o => o.influenceCost !== undefined)
      .sort((a,b) => cost(a.id,a.influenceCost!)-cost(b.id,b.influenceCost!))[0]?.id
      ?? ranking(world).find(o=>world.state.instances[o.id]&&o.coverage!=="unmodeled")?.id;
  };
  const settle = (world: Engine, steps: TurnPlanStep[]) => work(()=>{
    for (let guard=0; guard<16 && world.state.pending; guard++) {
      const p = world.state.pending;
      if (p.kind === "action") {
        if (p.chooserSeat === view.recipient) return;
        if (!p.options.some(o => o.id === "pass")) throw new Error("Unknown opponent action.");
        execute(world,["pass"],steps); continue;
      }
      if (p.kind === "declare") {
        if (!p.options.some(o => o.id === "decline")) throw new Error("Unknown declaration.");
        execute(world,["decline"],steps); continue;
      }
      if (p.resume.flow === "response") {
        if (!p.options.some(o => o.id === "decline")) throw new Error("Unknown response.");
        execute(world,["decline"],steps); continue;
      }
      if (p.chooserSeat !== view.recipient) {
        if(p.optional && p.options.some(o=>o.id==="decline")){execute(world,["decline"],steps);continue;}
        throw new Error(`Opponent choice boundary: ${p.kind}, ${p.resume.flow}.`);
      }
      if (p.kind === "sponsor-pick") {
        const id = sponsorChoice(world); if (!id) throw new Error("Unknown sponsorship route.");
        execute(world,[id],steps); continue;
      }
      if(p.resume.flow==="drakh-declaration" && p.min===1 && p.max===5 && p.options.every(o=>["diplomacy","intrigue","leadership","military","psi"].includes(o.id))){
        // These are public ability permissions, not private-card selections.
        // Native participation still chooses and pays for each contribution.
        execute(world,p.options.map(o=>o.id),steps);continue;
      }
      // Choose only native public targets/payments. Never plan searches, random
      // reveals, private draws, combat response trees, or optional foreign offers.
      const publicConflictTarget=p.visibility==="public" && /^(faction|fleet|location|character|agenda|discard-character|any-in-play|faction-pair)-conflict-target$|^war-target$/.test(p.kind);
      if ((!publicConflictTarget && !/^(target|list|sponsor-destination|participation-ability)$/.test(p.kind)) || p.min !== 1 || p.max !== 1)
        throw new Error(`Unsupported choice boundary: ${p.kind}, ${p.min}..${p.max}, ${p.resume.flow}.`);
      // The offered targets and their effects are authoritative. A target with
      // no heuristic ranking can still be simulated and its resulting support
      // checked; it does not require predicting a hidden choice or draw.
      const ranked = ranking(world), id = ranked.find(r => r.coverage !== "unmodeled")?.id ?? (publicConflictTarget?p.options[0]?.id:undefined);
      if (!id) throw new Error("Unknown public choice.");
      execute(world,[id],steps);
    }
    if (world.state.pending && world.state.pending.kind !== "action") throw new Error("Unsettled continuation.");
  });
  const rewardValue = (world: Engine) => {
    let value = 0;
    for (const c of world.state.conflicts.filter(c=>c.status === "initiated" && c.initiatorSeat === view.recipient)) {
      const strength = world["publicConflictStrength"](c);
      if (!strength || strength.support-strength.opposition < strength.requiredMargin) continue;
      const rule = getBehavior(c.behaviorId)?.conflict;
      // Utility estimates, not a second implementation of conflict effects.
      const income = (rule?.onWin ?? []).reduce((n,op)=>n+(op.op === "gainInfluence" ? op.amount : 0),0);
      const power = (rule?.onWin ?? []).reduce((n,op)=>n+(op.op === "powerBonus" ? op.amount : 0),0);
      // 0.69.1: 80 (was 45), so a won conflict outweighs a typical one-rating build (~76).
      value += 80+income*32+power*40+(rule?.racialTreaty || rule?.racialFleetSkirmish ? 32 : 0);
    }
    return value;
  };
  const victoryForecast = (world: Engine): boolean | undefined => {
    if (!remaining()) return;
    const future = fork(world,[]);
    future.state.pending = null;
    future.state.phase = "resolution";
    const random = future.state.randomState, randomCount = future.state.randomLog.length;
    try {
      future["applyInterventionPolicies"]();
      future["reconcileResolutionPsiDeparture"]();
      const conflicts = conflictResolutionOrder(future.state.conflicts,future["turnOrder"](),future.state.turn,future.state.conflictOrderEffects);
      for (const conflict of conflicts) {
        if (!remaining()) return;
        expansions++;
        future.state.resolvingConflictId = conflict.id;
        // Native optional/hidden resolution choices are not presumed accepted.
        if (future["offerFleetResolutionSupport"](conflict) || future["promptResolutionCharacterOpposition"](conflict) || future["promptIncomeVeto"](conflict)) return;
        future["scoreConflict"](conflict);
        if (future.state.pending || future.state.randomState !== random || future.state.randomLog.length !== randomCount) return;
        conflict.status = "resolved";
        future["applyScheduledConflictMarks"](conflict);
        future["cleanupConflict"](conflict);
        if (future.state.pending) return;
      }
      future["checkShadowWarThreshold"]();
      if (future.state.pending || future.state.randomState !== random || future.state.randomLog.length !== randomCount) return;
      return future["currentVictoryCandidates"]().some(w=>w.seatId === view.recipient);
    } catch { return; } // A genuine unknown transition cannot certify a win.
  };
  const ownBefore = view.factions.find(f=>f.seatId === view.recipient)!;
  const assets = (observation: SeatObservation) => observation.cards.filter(c=>c.controllerSeat === view.recipient && ["support","innerCircle","agenda"].includes(c.zone));
  // A body is future flexibility, not an earned conflict reward. The former
  // flat 55-point grant made low-impact recruitment outweigh current progress.
  const assetValue = (card: SeatObservation["cards"][number]) => card.primaryType === "conflict" ? 0 : (card.primaryType === "character" || card.primaryType === "fleet" ? 25 : 20)+Object.values(card.abilities??{}).reduce((n,v)=>n+(v??0),0)*2+(card.zone === "innerCircle" ? 20 : 0)-(card.normalDamage??0)*5-(card.severeDamage??0)*7-(card.neutralized ? 40 : 0);
  const beforeAssets = assets(view).reduce((n,c)=>n+assetValue(c),0);
  const score = (world: Engine) => {
    const after = project(world), own = after.factions.find(f=>f.seatId === view.recipient)!;
    return (own.power-ownBefore.power)*50+(own.influenceRating-ownBefore.influenceRating)*32+(own.availableInfluence-ownBefore.availableInfluence)*3+
      assets(after).reduce((n,c)=>n+assetValue(c),0)-beforeAssets+rewardValue(world);
  };
  let best: TurnPlan | undefined;
  const consider=(candidate:TurnPlan)=>{
    if(!best || candidate.winning&&!best.winning || !!candidate.winning===!!best.winning &&
      (candidate.score>best.score || candidate.score===best.score&&candidate.complete&&!best.complete))best=candidate;
  };
  const makePlan=(world:Engine,steps:TurnPlanStep[],sponsorships:TurnPlan["sponsorships"],declared:boolean,complete:boolean,certifiedPrefix:boolean,continuationBoundary:string|undefined,securedWin:boolean):TurnPlan=>{
    const value=score(world)+(continuationBoundary?Math.max(0,ranking(world).find(r=>r.id===continuationBoundary)?.score??0)*.25:0);
    const winning=complete&&(securedWin||victoryForecast(world)===true);
    const supporters=world.state.conflicts.filter(c=>c.initiatorSeat===view.recipient).flatMap(c=>c.commitments.filter(p=>p.role==="support"&&p.seatId===view.recipient).map(p=>({cardRef:p.instanceId,conflictSourceRef:c.cardInstanceId??undefined,strength:world["eligiblePublicParticipationStrength"](world.state.instances[p.instanceId],c,"support")})));
    return {turn:view.turn,recipient:view.recipient,manifestHash:view.manifest.manifestHash,createdVersion:view.version,declaration:declared?steps.find(s=>s.kind==="declare")?.optionIds[0]:decision.kind==="declare"?"decline":undefined,
      steps:structuredClone(steps),supporters,sponsorships:structuredClone(sponsorships),score:value,winning,complete,certifiedPrefix,continuationBoundary,expansions,
      assumptions:["Other players pass and decline optional responses; recheck every live opportunity.","No unknown draws, hidden choices, or random outcomes are predicted."]};
  };
  const initialRanks = initialRanking ?? work(()=>policy.rank(input));
  const eligible = (o: typeof initialRanks[number]) => o.id !== "decline" && (o.score > 0 || o.factors?.declarationValue !== undefined && (o.factors.earlyIncomeConservation ?? 0) >= 0) && o.coverage !== "unmodeled" && o.id.startsWith("declare");
  const seen=new Set<string>(), shortlist:string[]=[];
  diagnostics.candidates=initialRanks.filter(o=>o.id==="decline"||o.id.startsWith("declare")).map(o=>{
    const allowed=eligible(o)||o.id==="decline";
    // Identical held copies do not need the same schedule simulated repeatedly.
    // Compare the entire authorized card state, not just its printed identity.
    const card=o.id.startsWith("declare:")?packet.cards.find(c=>c.id===o.id.slice(8)):undefined;
    const key=card?canonicalString({card:Object.fromEntries(Object.entries(card).filter(([k])=>k!=="id")),score:o.score}):o.id;
    const skipReason=!allowed?"heuristic-ineligible":seen.has(key)?"equivalent-copy":shortlist.length>=4&&o.id!=="decline"?"candidate-limit":undefined;
    const shortlisted=!skipReason;
    if(shortlisted){seen.add(key);if(o.id!=="decline")shortlist.push(o.id);}
    return {id:o.id,score:o.score,reason:o.reason,eligible:allowed,shortlisted,skipReason};
  });
  const declarations = decision.kind === "declare" ? [...shortlist,"decline"] : [undefined];
  // Explore useful declarations before development-only schedules. Reserve work
  // for every first-pass candidate, then spend the rest on alternate allocations.
  for (const mode of ["support-first","development-first"] as const) for (const [index,declaration] of declarations.entries()) {
    branchStepLimit=limit; branchDeadline=deadline;seekingSupport=false;
    if (!remaining()) break;
    await new Promise<void>(resolve=>setTimeout(resolve,0));
    if (!remaining()) break;
    const phaseShare=1;
    const jobs=declarations.length-index;
    branchStepLimit=expansions+Math.max(1,Math.floor((limit*phaseShare-expansions)/jobs));
    const elapsed=performance.now()-started,available=Math.max(0,deadline-elapsed);
    // Repeated tiny slices rebuilt the same world without ever reaching its
    // support boundary. Give a first-pass candidate a useful minimum quantum;
    // alternate development uses only work left after those first passes.
    branchDeadline=elapsed+Math.min(available,Math.max(available/jobs,mode==="support-first"?Math.min(220,deadline*.4):0));
    // A local slice is not a useful unit until a native support boundary is
    // reached. Do not repeatedly rebuild an almost-supported declaration.
    // Global time and the branch's reserved command count remain hard limits.
    seekingSupport=mode==="support-first"&&!!declaration&&declaration!=="decline";
    const branchStarted=performance.now(), branchExpansions=expansions;
    const attempt:TurnSearchDiagnostics["attempts"][number]={declaration,mode,status:"searching",expansions:0,elapsedMs:0};
    diagnostics.attempts.push(attempt);
    let steps: TurnPlanStep[] = [], sponsorships: TurnPlan["sponsorships"] = [];
    let world:Engine;
    try {world=fork(initial,sponsorships,mode==="support-first"&&!!declaration&&declaration!=="decline");}catch(error){attempt.status=exhausted();attempt.error=String(error);continue;}
    let certifiedPrefix=false;
    let checkpoint:TurnPlan|undefined;
    const securedDeclaration = () => work(()=>{
      const created=world.state.conflicts.filter(c=>!initial.state.conflicts.some(old=>old.id===c.id)&&c.initiatorSeat===view.recipient);
      return created.length>0 && created.every(c=>{const s=world["publicConflictStrength"](c);return !!s && s.support-s.opposition>=s.requiredMargin;});
    });
    const rememberSupport = () => {
      if (!checkpoint && declaration && declaration!=="decline" && world.state.phase==="action" && (!world.state.pending || world.state.pending.kind==="action") && !world.state.resumeStack.length && securedDeclaration()) {
        checkpoint=work(()=>makePlan(world,steps,sponsorships,true,false,true,undefined,false));
        consider(checkpoint);
        participationOnly.delete(world);
        seekingSupport=false;
        // Save the prefix before any further work. A native winning forecast is
        // optional enrichment and may never erase it when the branch expires.
        if(work(()=>victoryForecast(world))===true){
          checkpoint={...checkpoint,winning:true,complete:true};consider(checkpoint);
        }
      }
    };
    observeCommand=rememberSupport;
    let complete = false, valid = true, securedWin = false, continuationBoundary: string | undefined;
    try {
      if (declaration !== undefined) {
        invalidate(world);
        // This fork has the exact bound initial public state. Reuse its already
        // authorized menu instead of rebuilding every target/ability preview
        // once for every branch. The command still runs native declaration
        // validation, costs, targets and continuations through Engine.apply.
        world.state.pending = null;
        work(()=>world["prompt"](world["choice"]({chooserSeat:view.recipient,kind:decision.kind,optional:decision.optional,
          visibility:"chooser",prompt:decision.prompt,publicPrompt:decision.prompt,options:structuredClone(decision.options),
          min:decision.min,max:decision.max,resume:{flow:"declare"}})));
        if (!(world.state.pending as import("./model").PendingChoice | null)?.options.some(o=>o.id === declaration)) throw new Error("Declaration is unavailable in the reconstructed menu.");
        execute(world,[declaration],steps); settle(world,steps);
      }
      for (let depth=0; depth<24 && remaining(); depth++) {
        if (depth > 0 && depth % 4 === 0) await new Promise<void>(resolve=>setTimeout(resolve,0));
        if (!remaining()) break;
        actionMenu(world);
        rememberSupport();
        if (world.state.phase !== "action" || world.state.pending?.chooserSeat !== view.recipient) break;
        // Secure a native winning outcome before spending readiness on further
        // development or opening an unnecessary unknown-information endpoint.
        if (world.state.pending?.options.some(o=>o.id === "pass") && work(()=>victoryForecast(world))) {
          const beforeBoard = boardKey(world), beforeRules = ruleKey(world);
          execute(world,["pass"],steps); settle(world,steps);
          complete = !world.state.pending || world.state.pending.kind === "action";
          // Reuse a verified outcome when passing changed only bookkeeping,
          // even if that last command exhausts the remaining search budget.
          securedWin = complete && boardKey(world) === beforeBoard && ruleKey(world) === beforeRules;
          break;
        }
        const offers = ranking(world).filter(o=>o.score > 0 && o.coverage !== "unmodeled");
        const ranked = offers.filter(o=>supported(world,o.id));
        const weight = (id:string) => mode === "support-first" && id.startsWith("support:") ? 150 : mode === "development-first" && id.startsWith("sponsor:") ? 100 : 0;
        ranked.sort((a,b)=>b.score+weight(b.id)-a.score-weight(a.id));
        // Allocate offered native participation before an unrelated draw/search
        // endpoint can terminate the support-first declaration schedule.
        const immediateSupport=mode==="support-first" && declaration && declaration!=="decline" && !securedDeclaration()
          ? ranked.find(o=>o.id.startsWith("support:")&&world.state.conflicts.some(c=>c.initiatorSeat===view.recipient&&!initial.state.conflicts.some(old=>old.id===c.id)&&o.id.endsWith(`:${c.id}`))) : undefined;
        const boundary = !immediateSupport && offers.find(o=>!supported(world,o.id));
        if (boundary && boundary.score > (ranked[0]?.score ?? 0)) {
          // A draw/search or other unsupported action is a conditional endpoint,
          // not a pretend empty-deck result. Execute it live, observe, then replan.
          continuationBoundary = boundary.id;
          recordStep(world,[boundary.id],steps);
          break;
        }
        const id = immediateSupport?.id ?? ranked[0]?.id ?? "pass";
        if (!world.state.pending?.options.some(o=>o.id === id)) break;
        execute(world,[id],steps);
        if (id === "pass") { settle(world,steps); complete = !world.state.pending || world.state.pending.kind === "action"; break; }
        settle(world,steps);
      }
      // Do not spend a conflict whose complete schedule never reaches its reward.
      if (declaration && declaration !== "decline") {
        valid = securedDeclaration();
      }
    } catch (error) { attempt.error=String(error); failures.push(`${declaration ?? "action"}/${mode}: ${String(error)}`); valid = false; }
    attempt.status=!remaining()?exhausted():!valid?"unsupported-or-unreachable":!complete&&!continuationBoundary?"incomplete":"evaluated";
    if ((!valid || !complete && !continuationBoundary) && checkpoint) {
      certifiedPrefix=true;attempt.score=checkpoint.score;
    }
    attempt.expansions=expansions-branchExpansions;attempt.elapsedMs=performance.now()-branchStarted;attempt.certifiedPrefix=certifiedPrefix;
    if (!valid || !complete && !continuationBoundary || !remaining()) continue;
    try {
      const candidate=work(()=>makePlan(world,steps,sponsorships,!!declaration&&declaration!=="decline",complete,false,continuationBoundary,securedWin));
      attempt.score=candidate.score;consider(candidate);
    }catch(error){attempt.status=exhausted();attempt.error=String(error);}

  }
  branchStepLimit=limit;branchDeadline=deadline;seekingSupport=false;
  diagnostics.expansions=expansions;diagnostics.elapsedMs=performance.now()-started;
  diagnostics.status=!remaining()?exhausted():best?"evaluated":"no-verified-plan";
  if (best) {best.expansions = expansions;diagnostics.selected={declaration:best.declaration,score:best.score,complete:best.complete,certifiedPrefix:!!best.certifiedPrefix};}
  return best;
}
