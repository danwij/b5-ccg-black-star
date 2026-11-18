import { effectiveCatalogDefinition, effectiveInstanceDefinition } from "./copied-definition";
import {effectiveRace,cardLoyalTo,effectivePrintedAbility,preDamageAbility} from "./stats";
import {actionActive} from "./action-lifetime";
import type { CardDefinition, MarkName } from "@b5/rules-api";
import type { CardInstance, MatchState } from "./model";

export interface MarkEntryRef { id: string; generation: number }

/** Serialized grant identity and depletion; deriving a value never creates a mark. */
export interface ContextualMarkGrant {
  id: string;
  originId?: string;
  gainPending?:boolean;
  gainWasActive?:boolean;
  recipientGeneration: number;
  mark: MarkName;
  amount: number;
  purged: number;
  source?: MarkEntryRef;
  sharedController?: boolean;
  thomas?:boolean;
  untilTurn?: number;
  participatingIn?: string;
  maxPrintedMilitary?:number;
  attacking?: ({ kind: "seat"; seatId: string } | { kind: "card"; entry: MarkEntryRef }) & {characterOnly?:boolean;fleetOnly?:boolean};
}

const inPlay = (card: CardInstance) => ["support", "innerCircle", "agenda"].includes(card.zone);

export function contextualMarkActive(
  state: MatchState, recipient: CardInstance, grant: ContextualMarkGrant,
  sourceActive: (source: CardInstance) => boolean, catalog?: Map<string,CardDefinition>,
): boolean {
  if (!inPlay(recipient) || recipient.entryGeneration !== grant.recipientGeneration) return false;
  if (grant.untilTurn !== undefined && state.turn > grant.untilTurn) return false;
  if (grant.source) {
    const source = state.instances[grant.source.id];
    if(grant.thomas){const definition=effectiveCatalogDefinition(catalog, recipient, state);if(source?.controllerSeat!==recipient.controllerSeat||!definition||definition.primaryType!=="character"||!catalog||!cardLoyalTo(recipient,definition,"Neutral",state,catalog)||effectivePrintedAbility(recipient,definition,"psi",state,catalog)>8||preDamageAbility(state,{...recipient,neutralized:false},definition,"psi",catalog)<=0)return false;}
    if (grant.sharedController) {
      const host = source?.attachedTo ? state.instances[source.attachedTo] : undefined;
      if (!source || source.controllerSeat !== recipient.controllerSeat || !host || !inPlay(host) || source.aftermathControl?.hostGeneration !== host.entryGeneration) return false;
    }
    if (!source || source.entryGeneration !== grant.source.generation || !inPlay(source) || !sourceActive(source)) return false;
  }
  if (grant.participatingIn) {
    const conflict = state.conflicts.find(conflict => conflict.id === grant.participatingIn);
    if (!conflict || !["initiated", "resolved"].includes(conflict.status) || !conflict.commitments.some(entry =>
      entry.instanceId === recipient.id && (entry.entryGeneration === undefined || entry.entryGeneration === recipient.entryGeneration))) return false;
  }
  if(grant.maxPrintedMilitary!==undefined){const definition=effectiveCatalogDefinition(catalog, recipient, state);if(!definition || Math.max(0,(definition.printedAbilities.military??0)+(recipient.printedDelta.military??0))>grant.maxPrintedMilitary || !state.conflicts.find(c=>c.id===grant.participatingIn)?.commitments.some(e=>e.instanceId===recipient.id && (e.entryGeneration===undefined || e.entryGeneration===recipient.entryGeneration) && actionActive(state,e.cardActionId)))return false;}
  if (grant.attacking) {
    const attack = state.attackContext;
    const target = attack && state.instances[attack.targetId];
    if (!attack || attack.attackerId !== recipient.id || !target || !inPlay(target)) return false;
    if (attack.attackerGeneration !== undefined && attack.attackerGeneration !== recipient.entryGeneration) return false;
    if (attack.targetGeneration !== undefined && attack.targetGeneration !== target.entryGeneration) return false;
    if (grant.attacking.fleetOnly && effectiveCatalogDefinition(catalog, target, state)?.primaryType !== "fleet") return false;
    if (grant.attacking.characterOnly && effectiveCatalogDefinition(catalog, target, state)?.primaryType !== "character") return false;
    if (grant.attacking.kind === "seat") {
      if (target.controllerSeat !== grant.attacking.seatId) return false;
    } else if (target.id !== grant.attacking.entry.id || target.entryGeneration !== grant.attacking.entry.generation) return false;
  }
  return true;
}

export function contextualMarkTotal(state: MatchState, recipient: CardInstance, mark: MarkName,
  sourceActive: (source: CardInstance) => boolean, catalog?: Map<string,CardDefinition>): number {
  return (recipient.contextualMarkGrants ?? []).reduce((total, grant) => total +
    (grant.mark === mark && contextualMarkActive(state, recipient, grant, sourceActive, catalog) ? Math.max(0, grant.amount - grant.purged) : 0), 0);
}

/** Re-evaluating entry hooks must not refresh a depleted grant. */
export function addContextualMark(recipient: CardInstance, grant: Omit<ContextualMarkGrant, "recipientGeneration" | "purged">): boolean {
  if (!Number.isSafeInteger(grant.amount) || grant.amount <= 0) throw new Error("A mark grant requires a positive integer amount.");
  const grants = recipient.contextualMarkGrants ??= [];
  if (grants.some(existing => existing.id === grant.id && existing.recipientGeneration === recipient.entryGeneration)) return false;
  grants.push({ ...structuredClone(grant), recipientGeneration: recipient.entryGeneration, purged: 0 });
  return true;
}

/** Return exact deltas so reversal can restore only these grants on this entry. */
export function purgeContextualMarks(state: MatchState, recipient: CardInstance, mark: MarkName, amount: number,
  sourceActive: (source: CardInstance) => boolean, catalog?: Map<string,CardDefinition>): Array<{ id: string; amount: number }> {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("A mark purge requires a nonnegative integer amount.");
  const deltas: Array<{ id: string; amount: number }> = [];
  for (const grant of recipient.contextualMarkGrants ?? []) {
    if (!amount) break;
    if (grant.mark !== mark || !contextualMarkActive(state, recipient, grant, sourceActive, catalog)) continue;
    const removed = Math.min(amount, Math.max(0, grant.amount - grant.purged));
    if (!removed) continue;
    grant.purged += removed;
    amount -= removed;
    deltas.push({ id: grant.id, amount: removed });
  }
  return deltas;
}
