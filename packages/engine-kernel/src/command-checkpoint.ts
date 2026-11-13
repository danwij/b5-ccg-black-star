import type { MatchState } from "./model";
import { checkPlanningDeadline } from "./planning-deadline";

/** Full rollback isolation, including historical operations and continuation frames.
 * Enumerate own keys once and inline scalar leaves rather than recursively
 * visiting every scalar and probing ownership for every property.
 * Receipts retain the existing append-only transport-history ownership contract.
 */
export function cloneCommandCheckpoint(state: MatchState): MatchState {
  const input = {...state, receipts: {}};
  const seen = new WeakMap<object, object>(), unsupported = {};
  const copy = (value: any): any => {
    const previous = seen.get(value);
    if (previous) return previous;
    const array = Array.isArray(value);
    if (!array) {
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) throw unsupported;
    }
    const result: any = array ? new Array(value.length) : {};
    seen.set(value, result);
    for (const key of Object.keys(value)) {
      checkPlanningDeadline();
      const item = value[key], type = typeof item;
      if (type === "function" || type === "symbol") throw unsupported;
      const cloned = item !== null && type === "object" ? copy(item) : item;
      if (key === "__proto__") Object.defineProperty(result, key, {value: cloned, enumerable: true, configurable: true, writable: true});
      else result[key] = cloned;
    }
    return result;
  };
  checkPlanningDeadline();
  let checkpoint: MatchState;
  try { checkpoint = copy(input); }
  catch (error) {
    if (error !== unsupported && !(error instanceof RangeError)) throw error;
    checkpoint = structuredClone(input);
  }
  checkpoint.receipts = {...state.receipts};
  return checkpoint;
}
