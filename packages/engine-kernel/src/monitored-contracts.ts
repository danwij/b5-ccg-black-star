import {
  MONITORED_POLICY_VERSION,
  type MonitoredAction, type MonitoredActionAssessment, type MonitoredClause,
  type MonitoredClauseProgress, type MonitoredClock, type MonitoredConflictFact,
  type MonitoredConflictSelector, type MonitoredContext, type MonitoredContract,
  type MonitoredDealState, type MonitoredDraft, type MonitoredEffect,
  type MonitoredEntryRef, type MonitoredEvent, type MonitoredFacts,
  type MonitoredReduction, type MonitoredTerms,
} from "../../rules-api/src/monitored-deal";

const clone = <T>(value: T): T => structuredClone(value);
const integer = (value: unknown, min = 0): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= min;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const sameEntry = (a: MonitoredEntryRef, b: MonitoredEntryRef): boolean => a.id === b.id && a.generation === b.generation;
const types = new Set(["diplomacy", "intrigue", "military", "psi", "leadership", "untyped"]);
const prohibitions = new Set(["no-character-attack", "no-fleet-attack", "no-opposition", "no-war", "no-targeted-conflict"]);

export function monitoredFingerprint(value: unknown): string {
  const canonical = (input: unknown): unknown => Array.isArray(input) ? input.map(canonical) : object(input)
    ? Object.fromEntries(Object.keys(input).sort().map(key => [key, canonical(input[key])])) : input;
  return JSON.stringify(canonical(value));
}
export function emptyMonitoredState(): MonitoredDealState {
  return {contexts: [], drafts: [], contracts: [], processedEventIds: []};
}
function exact(value: object, keys: string[], errors: string[], path: string): void {
  for (const key of Object.keys(value)) if (!keys.includes(key)) errors.push(`${path}: unsupported field ${key}.`);
}
function entryValid(value: unknown): value is MonitoredEntryRef {
  return object(value) && Object.keys(value).every(key => ["id", "generation"].includes(key)) && text(value.id) && integer(value.generation);
}
function publicEntry(value: MonitoredEntryRef, facts: MonitoredFacts): boolean {
  return facts.entries.some(entry => sameEntry(entry, value) && entry.inPlay && entry.public);
}
function selectorValid(value: unknown, facts: MonitoredFacts, errors: string[], path: string): boolean {
  if (!object(value)) {errors.push(`${path}: conflict selector is required.`); return false;}
  if (value.kind === "exact") {
    exact(value, ["kind", "conflictId"], errors, path);
    if (!text(value.conflictId) || !facts.conflicts.some(c => c.id === value.conflictId && c.status === "initiated")) errors.push(`${path}: select an active public conflict.`);
  } else if (value.kind === "next") {
    exact(value, ["kind", "initiatorSeat", "types", "targetSeat"], errors, path);
    if (!facts.activeSeats.includes(String(value.initiatorSeat))) errors.push(`${path}: invalid initiator.`);
    if (value.types !== undefined && (!Array.isArray(value.types) || !value.types.length || value.types.some(type => !types.has(type)))) errors.push(`${path}: invalid conflict types.`);
    if (value.targetSeat !== undefined && !facts.activeSeats.includes(String(value.targetSeat))) errors.push(`${path}: invalid target faction.`);
  } else errors.push(`${path}: unsupported conflict selector.`);
  return true;
}
function selectorMatches(selector: MonitoredConflictSelector, conflict: MonitoredConflictFact): boolean {
  return selector.kind === "exact" ? selector.conflictId === conflict.id : selector.initiatorSeat === conflict.initiatorSeat &&
    (!selector.types || selector.types.includes(conflict.type)) && (!selector.targetSeat || conflict.targetSeats.includes(selector.targetSeat));
}
function positive(clause: MonitoredClause): boolean {return !prohibitions.has(clause.kind);}
function selectedConflict(clause: MonitoredClause, progress: MonitoredClauseProgress): string | undefined {
  return clause.kind === "support" || clause.kind === "commit" ? clause.conflict.kind === "exact" ? clause.conflict.conflictId : progress.selectedConflictId : undefined;
}
function periodAt(clause: MonitoredClause, turn: number): number {return clause.recurrence ? turn - clause.recurrence.firstTurn : 0;}
function withinPeriod(clause: MonitoredClause, turn: number): boolean {
  const period = periodAt(clause, turn); return period >= 0 && (!clause.recurrence || period < clause.recurrence.periods);
}
function endLive(clause: MonitoredClause, facts: MonitoredFacts): boolean {
  return (clause.until.kind !== "turn" || facts.clock.turn <= clause.until.turn) && (clause.until.kind !== "entry-leaves" || publicEntry(clause.until.entry, facts));
}

/** User-entered quantities are safe integers, never a menu of preset amounts. */
export function validateMonitoredTerms(terms: MonitoredTerms, facts: MonitoredFacts, state = emptyMonitoredState()): string[] {
  const errors: string[] = [];
  if (!object(terms)) return ["Terms must be a structured object."];
  exact(terms, ["parties", "clauses"], errors, "terms");
  if (!Array.isArray(terms.parties) || terms.parties.length !== 2 || terms.parties[0] === terms.parties[1] ||
      terms.parties.some(seat => !text(seat) || !facts.activeSeats.includes(seat))) return [...errors, "Two distinct active parties are required."];
  if (!Array.isArray(terms.clauses) || !terms.clauses.length) return [...errors, "At least one supported clause is required."];
  const ids = new Set<string>();
  for (const clause of terms.clauses) {
    if (!object(clause)) {errors.push("Every clause must be an object."); continue;}
    const path = `clause ${clause.id ?? "?"}`;
    const fields: Record<string, string[]> = {support: ["conflict", "minimum", "existingContributions"], commit: ["conflict", "entry"],
      vote: ["ballotId", "entitlementIds", "optionId", "votes"], "no-targeted-conflict": ["types"]};
    exact(clause, ["id", "obligatedSeat", "beneficiarySeat", "kind", "until", "condition", "recurrence", ...(fields[clause.kind] ?? [])], errors, path);
    if (!text(clause.id) || ids.has(clause.id)) errors.push(`${path}: a unique nonempty ID is required.`);
    ids.add(clause.id);
    if (!terms.parties.includes(clause.obligatedSeat) || !terms.parties.includes(clause.beneficiarySeat) || clause.obligatedSeat === clause.beneficiarySeat) errors.push(`${path}: obligation and beneficiary must be the two parties.`);
    if (!prohibitions.has(clause.kind) && !["support", "commit", "vote"].includes(clause.kind)) errors.push(`${path}: unsupported clause kind.`);
    const end = clause.until;
    if (!object(end)) errors.push(`${path}: an explicit end is required.`);
    else if (end.kind === "turn") {exact(end, ["kind", "turn"], errors, path); if (!integer(end.turn, facts.clock.turn)) errors.push(`${path}: invalid inclusive final turn.`);}
    else if (end.kind === "entry-leaves") {exact(end, ["kind", "entry"], errors, path); if (!entryValid(end.entry) || !publicEntry(end.entry, facts)) errors.push(`${path}: expiry must bind a current public entry.`);}
    else if (end.kind === "match") exact(end, ["kind"], errors, path);
    else errors.push(`${path}: unsupported end condition.`);
    if (clause.recurrence !== undefined) {
      const r = clause.recurrence;
      if (!object(r) || !integer(r.firstTurn, facts.clock.turn) || !integer(r.periods, 1) || !Number.isSafeInteger(r.firstTurn + r.periods - 1)) errors.push(`${path}: invalid recurrence.`);
      else {
        exact(r, ["firstTurn", "periods"], errors, path);
        if (end?.kind === "turn" && r.firstTurn + r.periods - 1 > end.turn) errors.push(`${path}: recurrence extends past its declared final turn.`);
      }
    }
    if (clause.condition !== undefined) {
      const condition = clause.condition;
      if (!object(condition)) errors.push(`${path}: invalid activation condition.`);
      else if (condition.kind === "clause-fulfilled") {exact(condition, ["kind", "clauseId"], errors, path); if (!text(condition.clauseId) || condition.clauseId === clause.id) errors.push(`${path}: invalid dependency.`);}
      else if (condition.kind === "public-event") {
        exact(condition, ["kind", "event"], errors, path); const event = condition.event;
        if (!object(event)) errors.push(`${path}: a supported public event is required.`);
        else if (event.kind === "entry-left") {exact(event, ["kind", "entry"], errors, path); if (!entryValid(event.entry) || !publicEntry(event.entry, facts)) errors.push(`${path}: invalid public entry condition.`);}
        else if (event.kind === "war-started") {exact(event, ["kind", "parties"], errors, path); if (!Array.isArray(event.parties) || event.parties.length !== 2 || event.parties[0] === event.parties[1] || event.parties.some(seat => !facts.activeSeats.includes(seat))) errors.push(`${path}: invalid war endpoints.`);}
        else if (event.kind === "turn-started") {exact(event, ["kind", "turn"], errors, path); if (!integer(event.turn, facts.clock.turn)) errors.push(`${path}: invalid activation turn.`);}
        else if (event.kind === "conflict-initiated") {exact(event, ["kind", "selector"], errors, path); if (selectorValid(event.selector, facts, errors, path) && event.selector.kind !== "next") errors.push(`${path}: public condition needs a next-conflict selector.`);}
        else errors.push(`${path}: unsupported public condition.`);
      } else errors.push(`${path}: unsupported activation condition.`);
    }
    if (clause.kind === "support" || clause.kind === "commit") selectorValid(clause.conflict, facts, errors, path);
    if (clause.recurrence && integer(clause.recurrence.periods) && clause.recurrence.periods > 1) {
      if (clause.kind === "vote") errors.push(`${path}: a fixed current ballot is one occurrence; recurring ballot selectors are unsupported.`);
      if ((clause.kind === "support" || clause.kind === "commit") && clause.conflict?.kind !== "next") errors.push(`${path}: multi-period cooperation requires a per-period next-conflict selector.`);
    }
    if (clause.kind === "support" && (!integer(clause.minimum) || typeof clause.existingContributions !== "boolean")) errors.push(`${path}: minimum and existing-contribution policy are required.`);
    if (clause.kind === "commit") {
      const entry = entryValid(clause.entry) && facts.entries.find(entry => sameEntry(entry, clause.entry) && entry.inPlay && entry.public);
      if (!entry || entry.controllerSeat !== clause.obligatedSeat || !["character", "fleet"].includes(entry.type)) errors.push(`${path}: select a public character/fleet entry controlled by the promisor.`);
    }
    if (clause.kind === "no-targeted-conflict" && clause.types !== undefined && (!Array.isArray(clause.types) || !clause.types.length || clause.types.some(type => !types.has(type)))) errors.push(`${path}: invalid conflict categories.`);
    if (clause.kind === "vote") {
      const ballot = facts.ballots.find(ballot => ballot.id === clause.ballotId && ballot.open);
      if (!ballot || !ballot.optionIds.includes(clause.optionId) || !Array.isArray(clause.entitlementIds) || !clause.entitlementIds.length || new Set(clause.entitlementIds).size !== clause.entitlementIds.length ||
          clause.entitlementIds.some(id => !ballot.entitlements.some(e => e.id === id && e.controllerSeat === clause.obligatedSeat && e.remainingVotes > 0 && (e.optionIds ?? ballot.optionIds).includes(clause.optionId))) || clause.votes !== "all" && !integer(clause.votes)) errors.push(`${path}: select a current legal ballot, controlled entitlement, option and vote quantity.`);
      else if (clause.votes !== "all" && clause.votes > ballot.entitlements.filter(e => clause.entitlementIds.includes(e.id)).reduce((n, e) => n + e.remainingVotes, 0)) errors.push(`${path}: promised quantity exceeds these remaining entitlements.`);
    }
  }
  if (errors.length) return [...new Set(errors)];
  for (const clause of terms.clauses) if (clause.condition?.kind === "clause-fulfilled") {
    const visited = new Set([clause.id]); let current: MonitoredClause | undefined = clause;
    while (current?.condition?.kind === "clause-fulfilled") {
      const parentId: string = current.condition.clauseId;
      const parent: MonitoredClause | undefined = terms.clauses.find(candidate => candidate.id === parentId);
      if (!parent || !positive(parent) || visited.has(parent.id)) {errors.push(`clause ${clause.id}: dependency must be acyclic and name a positive duty.`); break;}
      visited.add(parent.id); current = parent;
    }
  }
  const all = [...state.contracts.filter(c => c.status === "active" && !c.reversed).flatMap(c => c.terms.clauses), ...terms.clauses];
  const interval = (c: MonitoredClause): [number, number] => [c.recurrence?.firstTurn ?? facts.clock.turn,
    Math.min(c.until.kind === "turn" ? c.until.turn : Infinity, c.recurrence ? c.recurrence.firstTurn + c.recurrence.periods - 1 : Infinity)];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j], [as, ae] = interval(a), [bs, be] = interval(b);
    if (a.obligatedSeat !== b.obligatedSeat || ae < bs || be < as) continue;
    // These promise completed actions, not maintained simultaneous participation.
    // A later legal ready/Multiple permission can permit the same entry to act again.
    if (a.kind === "vote" && b.kind === "vote" && a.ballotId === b.ballotId && a.optionId !== b.optionId && a.entitlementIds.some(id => b.entitlementIds.includes(id))) errors.push("The same voting entitlement cannot be promised to conflicting options.");
  }
  return [...new Set(errors)];
}
function reduction(state: MonitoredDealState): MonitoredReduction {return {state: clone(state), effects: []};}
function contextFor(state: MonitoredDealState, id: string): MonitoredContext {
  const context = state.contexts.find(c => c.id === id);
  if (!context) throw new Error("Unknown Monitored Deal authorization.");
  return context;
}
function contextLive(context: MonitoredContext, facts: MonitoredFacts): boolean {
  return ["available", "drafting"].includes(context.status) && context.expiresTurn === facts.clock.turn && facts.activeSeats.includes(context.proposerSeat);
}
export function createMonitoredContext(state: MonitoredDealState, context: MonitoredContext): MonitoredReduction {
  if (state.contexts.some(c => c.id === context.id || c.source.sourcePlayId === context.source.sourcePlayId)) throw new Error("This event play already has a monitored context.");
  if (!text(context.id) || !text(context.proposerSeat) || !text(context.source.sourceId) || !text(context.source.sourcePlayId) || !entryValid(context.source.monitor) ||
      !integer(context.source.sourceGeneration) || !integer(context.source.rotationSequence, 1) || context.status !== "available" || context.expiresTurn !== context.createdAt.turn)
    throw new Error("Invalid Monitored Deal source provenance.");
  const result = reduction(state); result.state.contexts.push(clone(context)); return result;
}
function closeContext(result: MonitoredReduction, context: MonitoredContext, reason: string): void {
  if (!["available", "drafting", "reversed"].includes(context.status)) return;
  context.status = "closed"; context.closeReason = reason; delete context.reversedFrom;
  result.state.drafts = result.state.drafts.filter(d => d.contextId !== context.id);
  result.effects.push({id: `${context.id}:closed`, kind: "context-closed", contextId: context.id, reason});
}
export function closeMonitoredContext(state: MonitoredDealState, actor: string, contextId: string, reason: string): MonitoredReduction {
  const original = contextFor(state, contextId), draft = state.drafts.find(d => d.contextId === contextId);
  if (actor !== original.proposerSeat && !draft?.audience.includes(actor)) throw new Error("Only a monitored party may close this draft.");
  if (!["available", "drafting", "reversed"].includes(original.status)) throw new Error("This monitored negotiation is already closed.");
  const result = reduction(state); closeContext(result, contextFor(result.state, contextId), reason); return result;
}
export function reviseMonitoredDraft(state: MonitoredDealState, actor: string, contextId: string, terms: MonitoredTerms, facts: MonitoredFacts, expectedRevision?: number): MonitoredReduction {
  const context = contextFor(state, contextId), old = state.drafts.find(d => d.contextId === contextId);
  if (!contextLive(context, facts)) throw new Error("This Monitored Deal authorization has expired.");
  if (old ? !old.audience.includes(actor) || expectedRevision !== old.revision : actor !== context.proposerSeat || expectedRevision !== undefined && expectedRevision !== 0)
    throw new Error("The monitored revision is stale or unauthorized.");
  const errors = validateMonitoredTerms(terms, facts, state); if (errors.length) throw new Error(errors.join(" "));
  if (!terms.parties.includes(actor) || !terms.parties.includes(context.proposerSeat) || old && monitoredFingerprint([...old.audience].sort()) !== monitoredFingerprint([...terms.parties].sort())) throw new Error("Counteroffers must retain the same two parties.");
  const result = reduction(state), revision = (old?.revision ?? 0) + 1;
  if (!Number.isSafeInteger(revision)) throw new Error("Monitored revision overflow.");
  const draft: MonitoredDraft = {id: `${contextId}:draft`, contextId, revision, fingerprint: monitoredFingerprint(terms), authorSeat: actor,
    terms: clone(terms), acceptedBy: [], audience: [...terms.parties]};
  result.state.drafts = result.state.drafts.filter(d => d.contextId !== contextId); result.state.drafts.push(draft);
  contextFor(result.state, contextId).status = "drafting"; return result;
}
function initialProgress(clause: MonitoredClause, facts: MonitoredFacts): MonitoredClauseProgress {
  const active = !clause.condition && withinPeriod(clause, facts.clock.turn);
  const progress: MonitoredClauseProgress = {clauseId: clause.id, period: Math.max(0, periodAt(clause, facts.clock.turn)), status: active ? "due" : "waiting",
    ...(active ? {activatedAt: clone(facts.clock)} : {})};
  if (clause.kind === "vote") progress.requiredVotes = clause.votes === "all" ? facts.ballots.find(b => b.id === clause.ballotId)!.entitlements.filter(e => clause.entitlementIds.includes(e.id)).reduce((sum, e) => sum + e.remainingVotes, 0) : clause.votes;
  return progress;
}
export function acceptMonitoredDraft(state: MonitoredDealState, actor: string, contextId: string, revision: number, fingerprint: string, facts: MonitoredFacts): MonitoredReduction {
  const context = contextFor(state, contextId), draft = state.drafts.find(d => d.contextId === contextId);
  if (!contextLive(context, facts) || !draft || draft.revision !== revision || draft.fingerprint !== fingerprint || !draft.audience.includes(actor)) throw new Error("The monitored acceptance is stale or unauthorized.");
  const errors = validateMonitoredTerms(draft.terms, facts, state); if (errors.length) throw new Error(errors.join(" "));
  const result = reduction(state), updated = result.state.drafts.find(d => d.contextId === contextId)!;
  if (!updated.acceptedBy.includes(actor)) updated.acceptedBy.push(actor);
  if (updated.audience.every(seat => updated.acceptedBy.includes(seat))) {
    result.state.contracts.push({id: `${contextId}:contract`, contextId, policyVersion: MONITORED_POLICY_VERSION, source: clone(context.source),
      revision, fingerprint, terms: clone(updated.terms), acceptedAt: clone(facts.clock), audience: "public", status: "active", reversed: false,
      progress: updated.terms.clauses.map(c => initialProgress(c, facts)), fulfillments: [], penalties: []});
    contextFor(result.state, contextId).status = "accepted"; result.state.drafts = result.state.drafts.filter(d => d.contextId !== contextId);
  }
  return result;
}
function penalty(result: MonitoredReduction, contract: MonitoredContract, seat: string, kind: "breach" | "inability", clauseIds: string[], at: MonitoredClock): void {
  // ONE shared per-player budget across both reasons, not one budget per reason.
  if (contract.penalties.some(p => p.seat === seat)) return;
  const id = `${contract.id}:penalty:${seat}`;
  contract.penalties.push({id, seat, kind, clauseIds: [...clauseIds], at: clone(at), reversed: false});
  result.effects.push({id, kind: "influence-loss", seat, amount: 2, contractId: contract.id, sourcePlayId: contract.source.sourcePlayId, reason: kind, clauseIds: [...clauseIds]});
}
function endContract(result: MonitoredReduction, contract: MonitoredContract, reason: string): void {
  if (contract.status !== "active") return;
  contract.status = "ended"; contract.endedReason = reason;
  for (const p of contract.progress) if (["due", "waiting"].includes(p.status)) {p.status = "ended"; p.reason = reason;}
  result.effects.push({id: `${contract.id}:ended`, kind: "contract-ended", contractId: contract.id, reason});
}
function fulfill(contract: MonitoredContract, progress: MonitoredClauseProgress, event: MonitoredEvent): void {
  progress.status = "fulfilled"; progress.fulfilledAt = clone(event.at);
  const id = `${contract.id}:${progress.clauseId}:${progress.period}:fulfilled`;
  if (!contract.fulfillments.some(r => r.id === id)) contract.fulfillments.push({id, clauseId: progress.clauseId, period: progress.period, at: clone(event.at), eventId: event.id});
}
function fail(result: MonitoredReduction, contract: MonitoredContract, clause: MonitoredClause, progress: MonitoredClauseProgress, event: MonitoredEvent, reason: string): void {
  progress.status = prohibitions.has(clause.kind) ? "due" : "impossible"; progress.reason = reason;
  penalty(result, contract, clause.obligatedSeat, "inability", [clause.id], event.at);
}
function conditionMatches(clause: MonitoredClause, contract: MonitoredContract, event: MonitoredEvent): boolean {
  const condition = clause.condition;
  if (!condition) return true;
  if (condition.kind === "clause-fulfilled") return contract.fulfillments.some(r => r.clauseId === condition.clauseId);
  const trigger = condition.event;
  if (trigger.kind !== event.kind) return false;
  if (trigger.kind === "entry-left" && event.kind === "entry-left") return sameEntry(trigger.entry, event.entry);
  if (trigger.kind === "war-started" && event.kind === "war-started") return trigger.parties.every(seat => event.parties.includes(seat));
  if (trigger.kind === "conflict-initiated" && event.kind === "conflict-initiated") return selectorMatches(trigger.selector, event.conflict);
  return trigger.kind === "turn-started" && event.at.turn >= trigger.turn;
}
function due(contract: MonitoredContract, clause: MonitoredClause, p: MonitoredClauseProgress, facts: MonitoredFacts): boolean {
  return contract.status === "active" && !contract.reversed && p.status === "due" && withinPeriod(clause, facts.clock.turn) && endLive(clause, facts);
}
export function activeMonitoredClauses(state: MonitoredDealState, actor: string, facts: MonitoredFacts): Array<{contract: MonitoredContract; clause: MonitoredClause; progress: MonitoredClauseProgress}> {
  return state.contracts.flatMap(contract => contract.terms.clauses.flatMap(clause => {
    const progress = contract.progress.find(p => p.clauseId === clause.id)!;
    return clause.obligatedSeat === actor && due(contract, clause, progress, facts) ? [{contract, clause, progress}] : [];
  }));
}
export function observeMonitoredEvent(state: MonitoredDealState, event: MonitoredEvent, facts: MonitoredFacts): MonitoredReduction {
  if (!text(event.id) || !integer(event.at.turn, 1) || !integer(event.at.sequence)) throw new Error("Invalid monitored observation identity.");
  if (state.processedEventIds.includes(event.id)) return reduction(state);
  const result = reduction(state); result.state.processedEventIds.push(event.id);
  if (["action-round-closed", "turn-ended", "match-ended"].includes(event.kind)) {
    for (const context of result.state.contexts) if (context.expiresTurn <= event.at.turn) closeContext(result, context, "unused-authorization-expired");
  }
  if (event.kind === "eliminated") for (const context of result.state.contexts) {
    const draft = result.state.drafts.find(draft => draft.contextId === context.id);
    if (context.proposerSeat === event.seat || draft?.audience.includes(event.seat)) closeContext(result, context, "party-eliminated");
  }
  for (const contract of result.state.contracts) {
    if (contract.status !== "active" || event.at.sequence < contract.acceptedAt.sequence) continue;
    if (event.kind === "eliminated" && contract.terms.parties.includes(event.seat) || event.kind === "match-ended") {
      endContract(result, contract, event.kind === "eliminated" ? "party-eliminated" : "match-ended"); continue;
    }
    const priorFulfilled = new Set(contract.fulfillments.map(r => r.clauseId));
    for (const clause of contract.terms.clauses) {
      const p = contract.progress.find(p => p.clauseId === clause.id)!;
      if (event.kind === "entry-left" && clause.until.kind === "entry-leaves" && sameEntry(clause.until.entry, event.entry)) {
        if (["due", "waiting"].includes(p.status)) {p.status = "ended"; p.reason = "public-entry-expiry";} continue;
      }
      if (clause.until.kind === "turn" && event.at.turn > clause.until.turn) {
        if (["due", "waiting"].includes(p.status)) {p.status = "ended"; p.reason = "turn-expired";} continue;
      }
      if (contract.reversed) {
        if (event.kind === "turn-ended" && clause.until.kind === "turn" && clause.until.turn === event.at.turn && ["due", "waiting"].includes(p.status)) p.status = "ended";
        continue;
      }
      if (event.kind === "turn-started" && clause.recurrence) {
        const period = periodAt(clause, event.at.turn);
        if (period >= clause.recurrence.periods) {if (["due", "waiting"].includes(p.status)) p.status = "ended"; continue;}
        if (period >= 0 && period !== p.period) {
          p.period = period;
          p.status = p.activatedAt || !clause.condition ? "due" : "waiting";
          delete p.reason;
          delete p.selectedConflictId;
          delete p.selectedAtSequence;
          delete p.fulfilledAt;
          delete p.voteUnits;
        }
      }
      if (p.status === "waiting") {
        const eligible = clause.condition?.kind !== "clause-fulfilled" || priorFulfilled.has(clause.condition.clauseId);
        if (!p.activatedAt && eligible && conditionMatches(clause, contract, event)) p.activatedAt = clone(event.at);
        if (p.activatedAt && withinPeriod(clause, event.at.turn)) p.status = "due";
      }
      if (p.status !== "due" || !withinPeriod(clause, event.at.turn)) continue;
      if (event.kind === "objective-inability" && event.contractId === contract.id && event.seat === clause.obligatedSeat && event.clauseIds.includes(clause.id)) {
        fail(result, contract, clause, p, event, event.reason); continue;
      }
      if (event.kind === "conflict-initiated" && (clause.kind === "support" || clause.kind === "commit") && clause.conflict.kind === "next" && !p.selectedConflictId && selectorMatches(clause.conflict, event.conflict)) {
        p.selectedConflictId = event.conflict.id; p.selectedAtSequence = event.at.sequence;
      }
      const conflictId = selectedConflict(clause, p);
      if (event.kind === "conflict-canceled" && conflictId === event.conflictId) {p.status = "ended"; p.reason = "selected-conflict-canceled";}
      else if (event.kind === "support-evaluated" && clause.kind === "support" && conflictId === event.conflictId) {
        const amount = event.contributions.filter(c => c.seat === clause.obligatedSeat && (clause.existingContributions || c.committedAtSequence > contract.acceptedAt.sequence)).reduce((sum, c) => sum + Math.max(0, c.amount), 0);
        if (amount >= clause.minimum) fulfill(contract, p, event); else fail(result, contract, clause, p, event, "resolution-support-shortfall");
      } else if (event.kind === "committed" && clause.kind === "commit" && conflictId === event.conflictId && event.actor === clause.obligatedSeat && event.role === "support" && sameEntry(clause.entry, event.entry) && event.at.sequence > contract.acceptedAt.sequence) fulfill(contract, p, event);
      else if (event.kind === "vote-cast" && clause.kind === "vote" && clause.ballotId === event.ballotId && clause.obligatedSeat === event.actor && clause.optionId === event.optionId && clause.entitlementIds.includes(event.entitlementId)) {
        (p.voteUnits ??= []).push({eventId: event.id, entitlementId: event.entitlementId, votes: event.votes});
        const complete = clause.votes === "all"
          ? clause.entitlementIds.every(id => p.voteUnits!.some(unit => unit.entitlementId === id))
          : p.voteUnits.reduce((sum, unit) => sum + unit.votes, 0) >= (p.requiredVotes ?? 0);
        if (complete) fulfill(contract, p, event);
      } else if (event.kind === "ballot-closed" && clause.kind === "vote" && clause.ballotId === event.ballotId) {
        if (clause.votes === 0) fulfill(contract, p, event);
        else fail(result, contract, clause, p, event, "ballot-closed-unfulfilled");
      }
      else if (event.kind === "entry-left" && clause.kind === "commit" && sameEntry(clause.entry, event.entry)) fail(result, contract, clause, p, event, "promised-entry-left");
      else if (event.kind === "action-round-closed" && clause.kind === "commit" && conflictId) fail(result, contract, clause, p, event, "commitment-deadline-missed");
      if (event.kind === "turn-ended" && (clause.recurrence || clause.until.kind === "turn" && clause.until.turn === event.at.turn) && ["due", "waiting"].includes(p.status)) {
        p.status = "ended"; p.reason = conflictId ? "no-evaluation-before-expiry" : "no-qualifying-match";
      }
    }
    // Newly fulfilled dependencies activate after this observation, irrespective
    // of authored clause ordering; no retroactive credit for its checkpoint.
    for (const clause of contract.terms.clauses) {
      const p = contract.progress.find(p => p.clauseId === clause.id)!;
      if (!contract.reversed && p.status === "waiting" && clause.condition?.kind === "clause-fulfilled" && conditionMatches(clause, contract, event)) {
        p.activatedAt = clone(event.at); if (withinPeriod(clause, event.at.turn)) p.status = "due";
      }
    }
    if (contract.progress.every(p => ["fulfilled", "impossible", "ended"].includes(p.status)) && !contract.terms.clauses.some(c => {
      const p = contract.progress.find(p => p.clauseId === c.id)!;
      return c.recurrence && event.at.turn < Math.min(c.recurrence.firstTurn + c.recurrence.periods - 1, c.until.kind === "turn" ? c.until.turn : Infinity) &&
        p.reason !== "public-entry-expiry" && (c.until.kind !== "entry-leaves" || publicEntry(c.until.entry, facts));
    })) endContract(result, contract, "all-obligations-settled");
  }
  return result;
}
function breaches(contractId:string, clause: MonitoredClause, p: MonitoredClauseProgress, action: MonitoredAction, facts: MonitoredFacts): boolean {
  if (clause.kind === "no-character-attack" || clause.kind === "no-fleet-attack") return action.kind === "attack" && action.targetController === clause.beneficiarySeat && action.targetType === (clause.kind === "no-character-attack" ? "character" : "fleet");
  if (clause.kind === "no-opposition") return action.kind === "oppose" && action.initiatorSeat === clause.beneficiarySeat;
  if (clause.kind === "no-war") return action.kind === "war" && action.affectedSeats.includes(clause.beneficiarySeat);
  if (clause.kind === "no-targeted-conflict") return action.kind === "initiate-conflict" && action.targetSeats.includes(clause.beneficiarySeat) && (!clause.types || clause.types.includes(action.type));
  if (clause.kind === "commit") {
    const expiresOnThisDeparture=action.kind==="abandon-entry-duty"&&clause.until.kind==="entry-leaves"&&sameEntry(clause.until.entry,action.entry);
    return action.kind === "abandon-entry-duty" && sameEntry(clause.entry, action.entry) && !expiresOnThisDeparture || action.kind === "close-action-round" && action.unfulfilledDuties.some(duty=>duty.contractId===contractId&&duty.clauseId===clause.id);
  }
  if (clause.kind === "support") return action.kind === "close-action-round" && action.unfulfilledDuties.some(duty=>duty.contractId===contractId&&duty.clauseId===clause.id);
  if (clause.kind === "vote" && action.kind === "cast-vote" && clause.ballotId === action.ballotId && clause.entitlementIds.includes(action.entitlementId) && action.optionId !== clause.optionId) {
    const supplied = p.voteUnits?.reduce((sum, unit) => sum + unit.votes, 0) ?? 0;
    const ballot=facts.ballots.find(ballot=>ballot.id===clause.ballotId);
    const remaining=ballot?ballot.entitlements.filter(unit=>unit.id!==action.entitlementId&&clause.entitlementIds.includes(unit.id)&&
      unit.controllerSeat===clause.obligatedSeat&&(unit.optionIds??ballot.optionIds).includes(clause.optionId))
      .reduce((sum,unit)=>sum+unit.remainingVotes,0):0;
    return clause.votes === "all" || supplied + remaining < (p.requiredVotes ?? 0);
  }
  return false;
}
export function assessMonitoredAction(state: MonitoredDealState, action: MonitoredAction, facts: MonitoredFacts): MonitoredActionAssessment {
  if (action.origin !== "voluntary") return {kind: "allow"};
  const matches = new Map<string, string[]>();
  for (const {contract, clause, progress} of activeMonitoredClauses(state, action.actor, facts)) if (breaches(contract.id, clause, progress, action, facts)) {
    const ids = matches.get(contract.id) ?? []; ids.push(clause.id); matches.set(contract.id, ids);
  }
  if (!matches.size) return {kind: "allow"};
  const affected = [...matches].sort(([a], [b]) => a.localeCompare(b)).map(([contractId, clauseIds]) => ({contractId, clauseIds: clauseIds.sort()}));
  const key = monitoredFingerprint({policy: MONITORED_POLICY_VERSION, action, at: {turn: facts.clock.turn, phase: facts.clock.phase}, matches: affected,
    contracts: affected.map(match => {const c = state.contracts.find(c => c.id === match.contractId)!; return {id: c.id, fingerprint: c.fingerprint, penalties: c.penalties.map(p => p.id)};})});
  return {kind: "requires-confirmation", key, actor: action.actor, matches: affected,
    warning: "Confirming ends both parties' future obligations and loses 2 influence per affected deal, at most once per player per deal including earlier inability losses."};
}
export function confirmMonitoredBreach(state: MonitoredDealState, action: MonitoredAction, key: string, facts: MonitoredFacts): MonitoredReduction {
  const assessment = assessMonitoredAction(state, action, facts);
  if (assessment.kind !== "requires-confirmation" || assessment.key !== key) throw new Error("The monitored breach warning is stale; reassess this exact native action.");
  const result = reduction(state);
  for (const match of assessment.matches) {
    const c = result.state.contracts.find(c => c.id === match.contractId)!;
    penalty(result, c, action.actor, "breach", match.clauseIds, facts.clock); endContract(result, c, "confirmed-voluntary-breach");
  }
  return result;
}
export function setMonitoredSourceReversed(state: MonitoredDealState, sourcePlayId: string, reversed: boolean, facts: MonitoredFacts): MonitoredReduction {
  const result = reduction(state);
  for (const context of result.state.contexts.filter(c => c.source.sourcePlayId === sourcePlayId)) {
    if (reversed && (context.status === "available" || context.status === "drafting")) {
      context.reversedFrom = context.status;
      context.status = "reversed";
      context.closeReason = "source-reversed";
    } else if (!reversed && context.status === "reversed" && context.reversedFrom) {
      if (context.expiresTurn === facts.clock.turn && facts.clock.phase === "action" && facts.activeSeats.includes(context.proposerSeat)) {
        context.status = context.reversedFrom;
        delete context.reversedFrom;
        delete context.closeReason;
      } else closeContext(result, context, "unused-authorization-expired");
    }
  }
  for (const c of result.state.contracts.filter(c => c.source.sourcePlayId === sourcePlayId)) {
    if (c.reversed === reversed) continue;
    c.reversed = reversed;
    if (!reversed && c.status === "active") for (const clause of c.terms.clauses) {
      const p = c.progress.find(p => p.clauseId === clause.id)!;
      if (!endLive(clause, facts)) {
        if (["due", "waiting"].includes(p.status)) {p.status = "ended"; p.reason = "expired-during-reversal";}
        continue;
      }
      if (clause.recurrence) {
        const current=periodAt(clause,facts.clock.turn);
        if(current>=clause.recurrence.periods){p.status="ended";p.reason="recurrence-expired-during-reversal";continue;}
        if(current>=0&&current!==p.period){
          p.period=current;
          p.status=p.activatedAt||!clause.condition?"due":"waiting";
          delete p.selectedConflictId;
          delete p.selectedAtSequence;
          delete p.fulfilledAt;
          delete p.voteUnits;
          delete p.reason;
        }
      }
      if(!["due","waiting"].includes(p.status))continue;
      const selected=selectedConflict(clause,p);
      if(selected&&facts.conflicts.some(conflict=>conflict.id===selected&&conflict.status!=="initiated")){
        p.status="ended";p.reason="selected-conflict-ended-during-reversal";
      }
      if(clause.kind==="vote"&&!facts.ballots.some(ballot=>ballot.id===clause.ballotId&&ballot.open)){
        p.status="ended";p.reason="ballot-closed-during-reversal";
      }
    }
    if(!reversed&&c.status==="active"&&c.progress.every(p=>["fulfilled","impossible","ended"].includes(p.status))&&
        !c.terms.clauses.some(clause=>clause.recurrence&&facts.clock.turn<Math.min(clause.recurrence.firstTurn+clause.recurrence.periods-1,clause.until.kind==="turn"?clause.until.turn:Infinity)&&endLive(clause,facts)))
      endContract(result,c,"all-obligations-settled");
    for (const receipt of c.penalties) {
      receipt.reversed = reversed;
      result.effects.push({id: `${receipt.id}:${reversed ? "reverse" : "restore"}:${facts.clock.sequence}`, kind: reversed ? "reverse-penalty" : "restore-penalty", penaltyId: receipt.id, contractId: c.id, sourcePlayId});
    }
  }
  return result;
}
