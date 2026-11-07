/** R1 Resolution; R2:p31:e13, p32:e1 and p117:e7. IDs name conflicts, not physical cards. */
export interface OrderedConflict {
  id: string;
  initiatorSeat: string;
  declarationOrder: number;
  status: string;
  resolveFirst: boolean;
  resolveLast?: boolean;
}

export interface ConflictOrderEffect {
  id: string;
  turn: number;
  conflictIds: string[];
}

/** An explicit sequence cannot move mandatory first/last conflicts. */
export function reorderableConflicts<T extends OrderedConflict>(conflicts: readonly T[]): T[] {
  return conflicts.filter(c => c.status === "initiated" && !c.resolveFirst && !c.resolveLast);
}

export function validateConflictOrder(conflicts: readonly OrderedConflict[], ids: readonly string[]): void {
  const expected = new Set(reorderableConflicts(conflicts).map(c => c.id));
  if (ids.length !== expected.size || new Set(ids).size !== ids.length || ids.some(id => !expected.has(id))) {
    throw new Error("Choose every movable conflict exactly once.");
  }
}

/** Latest active ordering wins. A reversal removes its layer, exposing an earlier ordering. */
export function conflictResolutionOrder<T extends OrderedConflict>(
  conflicts: readonly T[], initiative: readonly string[], turn: number,
  effects: readonly ConflictOrderEffect[] = [],
): T[] {
  const rank = (seat: string) => { const i = initiative.indexOf(seat); return i < 0 ? initiative.length : i; };
  const ordinary = conflicts.filter(c => c.status === "initiated").sort((a, b) =>
    rank(a.initiatorSeat) - rank(b.initiatorSeat) || a.declarationOrder - b.declarationOrder);
  const first = ordinary.filter(c => c.resolveFirst);
  const last = ordinary.filter(c => !c.resolveFirst && c.resolveLast);
  const movable = reorderableConflicts(ordinary);
  const effect = [...effects].reverse().find(e => e.turn === turn);
  const byId = new Map(movable.map(c => [c.id, c]));
  const selected: T[] = [];
  for (const id of effect?.conflictIds ?? []) {
    const c = byId.get(id);
    if (c) { selected.push(c); byId.delete(id); }
  }
  // R2 Secret Strike: later declarations follow the whole designated sequence.
  return [...first, ...selected, ...movable.filter(c => byId.has(c.id)), ...last];
}
