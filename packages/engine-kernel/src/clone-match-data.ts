import { checkPlanningDeadline } from "./planning-deadline";
/** Deep isolation for plain match/observation DTOs, preserving aliases, holes and undefined.
 * Exotic values fall back to the platform clone for the entire graph. No state is shared.
 * Match DTOs contain enumerable data properties, never accessor-backed application objects.
 */
export function cloneMatchData<T>(value: T): T {
  const seen = new WeakMap<object, object>();
  const unsupported = {};
  const copy = (input: any): any => {
    checkPlanningDeadline();
    if (typeof input === "function" || typeof input === "symbol") throw unsupported;
    if (input === null || typeof input !== "object") return input;
    const previous = seen.get(input);
    if (previous) return previous;
    const array = Array.isArray(input), prototype = Object.getPrototypeOf(input);
    if (!array && prototype !== Object.prototype && prototype !== null) throw unsupported;
    const output: any = array ? new Array(input.length) : {};
    seen.set(input, output);
    for (const key in input) {
      if (!Object.hasOwn(input, key)) continue;
      const item = copy(input[key]);
      if (key === "__proto__") Object.defineProperty(output, key, {value: item, enumerable: true, configurable: true, writable: true});
      else output[key] = item;
    }
    return output;
  };
  try { return copy(value); }
  catch (error) {
    if (error !== unsupported && !(error instanceof RangeError)) throw error;
    return structuredClone(value);
  }
}
