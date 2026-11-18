import type { CardActionRecord, CardInstance, ContinuousMod, MatchState } from "./model";

/** A new entry of the same printing is a different source. */
export function latestCardAction(state: MatchState, card: CardInstance): CardActionRecord | undefined {
  return [...(state.sourceActions ?? [])].reverse().find(action =>
    action.sourceId === card.id && action.generation === card.entryGeneration);
}

export function beginCardAction(state: MatchState, source: CardInstance, key: string): CardActionRecord {
  const action: CardActionRecord = {
    id: `card-action-${state.nextSerial++}`, sourceId: source.id,
    generation: source.entryGeneration, turn: state.turn,
    rotationSequence: source.rotated ? source.rotationSequence : undefined,
    key, canceled: false, preserved: false,
  };
  const theo = source.leadersWorldTheo;
  if (theo && !theo.used && theo.generation === source.entryGeneration && theo.turn === state.turn &&
      source.neutralized && source.neutralizedAtTurn != null && source.neutralizedAtTurn < state.turn &&
      !["rotation", "activate-cost"].includes(key)) action.theoNeutralizedAction = {
    turn: state.turn, neutralizationSequence: source.neutralizedAtSequence ?? null,
  };
  (state.sourceActions ??= []).push(action);
  return action;
}

/** Theo permits this performed action, while the physical body still has zero abilities. */
export function theoActionNeutralizationAllowed(state: MatchState, source: CardInstance, actionId?: string): boolean {
  const action = actionId && state.sourceActions?.find(entry => entry.id === actionId);
  const permission = action && action.theoNeutralizedAction;
  return !!action && !!permission && action.sourceId === source.id && action.generation === source.entryGeneration &&
    permission.turn === state.turn && permission.neutralizationSequence === (source.neutralizedAtSequence ?? null);
}

/** Completed results and permanent changes are outside this lifetime. */
export function ongoingActionActive(state: MatchState, mod: ContinuousMod): boolean {
  if (!mod.cardActionId || mod.until === "permanent") return true;
  const action = state.sourceActions?.find(entry => entry.id === mod.cardActionId);
  // A dangling dependency must not accidentally grant a bonus.
  if (!action || action.sourceId !== mod.sourceId || action.canceled || action.stopped) return false;
  if (mod.until === "endOfTurn") return true;
  const source = state.instances[action.sourceId];
  if (!source || source.entryGeneration !== action.generation || (source.neutralized && !action.boost?.spec.worksWhileNeutralized && !theoActionNeutralizationAllowed(state,source,action.id))) return false;
  if (mod.until === "whileSourceInPlay") return ["support", "innerCircle", "agenda"].includes(source.zone);
  return (source.zone === "support" || source.zone === "innerCircle") &&
    (action.preserved || (source.rotated && source.rotationSequence === action.rotationSequence));
}

export interface ActionDispositionReceipt {
  actionId: string;
  sourceId: string;
  generation: number;
  revision: number;
  before: { canceled: boolean; preserved: boolean };
  after: { canceled: boolean; preserved: boolean };
}

/** Changes only ongoing dependencies, never the match's prior snapshot. */
export function setActionDisposition(state: MatchState, source: CardInstance, preserve: boolean): ActionDispositionReceipt | undefined {
  const action = latestCardAction(state, source);
  if (!action) return undefined;
  const before = { canceled: action.canceled, preserved: action.preserved };
  action.dispositionRevision = (action.dispositionRevision ?? 0) + 1;
  action.canceled = !preserve;
  action.preserved = preserve;
  return { actionId: action.id, sourceId: source.id, generation: source.entryGeneration, revision: action.dispositionRevision,
    before, after: { canceled: action.canceled, preserved: action.preserved } };
}

/** A reversal cannot overwrite a later disposition or affect a new entry. */
export function reverseActionDisposition(state: MatchState, receipt: ActionDispositionReceipt): boolean {
  const source = state.instances[receipt.sourceId];
  const action = state.sourceActions?.find(entry => entry.id === receipt.actionId);
  if (!source || source.entryGeneration !== receipt.generation || !action ||
      action.sourceId !== receipt.sourceId || action.generation !== receipt.generation ||
      action.dispositionRevision !== receipt.revision ||
      action.canceled !== receipt.after.canceled || action.preserved !== receipt.after.preserved) return false;
  action.dispositionRevision = (action.dispositionRevision ?? 0) + 1;
  action.canceled = receipt.before.canceled;
  action.preserved = receipt.before.preserved;
  return true;
}

/** Current leadership can survive a readying effect and include more than one fleet (R2 Hour of the Wolf). */
export function ledFleetIds(state: MatchState, leader: CardInstance): string[] {
  if (!["support", "innerCircle"].includes(leader.zone)) return [];
  return [...new Set([...(leader.leaderOf ? [leader.leaderOf] : []), ...(leader.additionalLeaderOf ?? [])])]
        .filter(id => {
      const fleet = state.instances[id];
      const action = [...(state.sourceActions ?? [])].reverse().find(action=>action.sourceId===leader.id && action.generation===leader.entryGeneration && action.leadingFleetId===id);
      return fleet && ["support", "innerCircle"].includes(fleet.zone) && (!action || (!action.canceled && !action.stopped && (action.leadingFleetGeneration === undefined || action.leadingFleetGeneration === fleet.entryGeneration)));
    });
}
export function actionActive(state: MatchState, id: string | undefined): boolean {
  return !id || Boolean(state.sourceActions?.some(action => action.id === id && !action.canceled && !action.stopped));
}
export function actionGrantAmount(state: MatchState, target: CardInstance, kind: import("./model").ActionGrant["kind"], ability?: import("@b5/rules-api").AbilityName): number {
  return (state.actionGrants ?? []).filter(grant => grant.kind === kind && grant.targetId === target.id && grant.generation === target.entryGeneration && (grant.turn === state.turn || (grant.kind==="suppressStrife" && grant.turn>=state.turn)) && (!grant.ability || !ability || grant.ability === ability) && actionActive(state, grant.actionId)).reduce((sum, grant) => sum + (grant.amount ?? 1), 0);
}

export function ignoresNormalDamage(state: MatchState, card: CardInstance): boolean {
  return Boolean(card.ignoreNormalDamageUntilEot || actionGrantAmount(state, card, "ignoreDamage") > 0);
}
