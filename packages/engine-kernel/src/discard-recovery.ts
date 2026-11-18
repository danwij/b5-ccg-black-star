import { effectiveCatalogDefinition, effectiveInstanceDefinition } from "./copied-definition";
import type {CardDefinition, CardType} from "@b5/rules-api";
import type {CardInstance, MatchState} from "./model";
import {orderedDiscard} from "./discard-order";

/** Trusted predicates for recovery; card text is never interpreted at runtime. */
export interface DiscardRecoveryQuery {
  selection: "top" | "first-matching";
  types?: readonly CardType[];
  names?: readonly string[];
}

/** A serializable selection receipt, not a permission to skip an action's costs. */
export interface DiscardRecoveryPlan {
  ownerSeat: string;
  instanceId: string;
  definitionId: string;
  generation: number;
  query: DiscardRecoveryQuery;
}

type RecoveryState = Pick<MatchState,"instances" | "discardOrder" | "discardUnknown">;
type RecoveryCatalog = ReadonlyMap<string,CardDefinition>;

function validateQuery(query: DiscardRecoveryQuery): void {
  if (query.selection !== "top" && query.selection !== "first-matching") throw new Error("Invalid discard recovery selection.");
  if (query.types?.length === 0 || query.names?.length === 0) throw new Error("Discard recovery filters cannot be empty.");
}

function matches(card: CardInstance, query: DiscardRecoveryQuery, catalog: RecoveryCatalog): boolean {
  const definition=effectiveCatalogDefinition(catalog, card);
  if (!definition) throw new Error("Discard recovery card definition is unavailable.");
  return (!query.types || query.types.includes(definition.primaryType)) &&
    (!query.names || query.names.includes(definition.name));
}

/** R1 Discarding/Owner: inspect exact original-owner chronology. A top-card
 * predicate is tested after selecting the actual top; it cannot search deeper.
 */
export function prepareDiscardRecovery(state: RecoveryState, ownerSeat: string, query: DiscardRecoveryQuery, catalog: RecoveryCatalog): DiscardRecoveryPlan | undefined {
  validateQuery(query);
  const pile=orderedDiscard(state,ownerSeat).map(id=>state.instances[id]);
  const selected=query.selection === "top" ? pile[0] : pile.find(card=>matches(card,query,catalog));
  if (!selected || !matches(selected,query,catalog)) return undefined;
  return {
    ownerSeat,instanceId:selected.id,definitionId:selected.definitionId,generation:selected.entryGeneration,
    query:{selection:query.selection,...(query.types?{types:[...query.types]}:{}),...(query.names?{names:[...query.names]}:{})},
  };
}

/** Re-evaluate the same edge and predicates immediately before committing the
 * separately validated costs and the engine's normal discard-to-hand zone move.
 * Unrelated cards below the edge need not invalidate a still-legal selection.
 */
export function validateDiscardRecovery(state: RecoveryState, plan: DiscardRecoveryPlan, catalog: RecoveryCatalog): CardInstance {
  const current=prepareDiscardRecovery(state,plan.ownerSeat,plan.query,catalog);
  if (!current || current.instanceId!==plan.instanceId || current.definitionId!==plan.definitionId || current.generation!==plan.generation) {
    throw new Error("The selected discard recovery card changed.");
  }
  return state.instances[current.instanceId];
}
