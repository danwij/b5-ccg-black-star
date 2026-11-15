import type { PublicEvent } from "@b5/rules-api";

// Compare the complete DTO, including private audience data and absent/undefined
// properties. Unknown prototypes or deep/cyclic payloads conservatively stay separate.
function sameData(a: unknown,b: unknown,depth=0): boolean {
  if(Object.is(a,b))return true;
  if(depth>=32 || a===null || b===null || typeof a!=="object" || typeof b!=="object")return false;
  const array=Array.isArray(a);
  if(array!==Array.isArray(b))return false;
  const prototype=Object.getPrototypeOf(a);
  if(prototype!==Object.getPrototypeOf(b) || (!array && prototype!==Object.prototype && prototype!==null))return false;
  if(array && (a as unknown[]).length!==(b as unknown[]).length)return false;
  const left=a as Record<string,unknown>,right=b as Record<string,unknown>,keys=Object.keys(left);
  if(keys.length!==Object.keys(right).length)return false;
  for(const key of keys)if(!Object.hasOwn(right,key) || !sameData(left[key],right[key],depth+1))return false;
  return true;
}

/** Receipts are append-only. Reuse equal records from the preceding receipt after
 * rollback/replay cloned the live log. Never share mutable checkpoints or cache views.
 * Only the latest eight records are consulted; no growing intern table is retained.
 */
export function receiptEvents(log: PublicEvent[],previous?: PublicEvent[]): PublicEvent[] {
  const events=log.slice(-8);
  if(!previous)return events;
  let cursor=0;
  for(let i=0;i<events.length;i++){
    const event=events[i];
    while(cursor<previous.length && previous[cursor].sequence<event.sequence)cursor++;
    const prior=previous[cursor];
    if(prior && prior!==event && prior.sequence===event.sequence && sameData(prior,event))events[i]=prior;
  }
  return events;
}
