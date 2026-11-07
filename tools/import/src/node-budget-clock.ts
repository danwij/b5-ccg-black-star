/** Offline, single-controller worker only. CPU profiling keeps its native clock;
 * outer phase timers run before/after this scope. The planner's logical node cap
 * is unchanged, while a faster implementation cannot buy a larger time frontier.
 * Live matches never use this clock override. */
export async function withNodeBudgetClock<T>(read:()=>Promise<T>):Promise<T> {
  const previous=Object.getOwnPropertyDescriptor(performance,"now");
  Object.defineProperty(performance,"now",{configurable:true,value:()=>0});
  try { return await read(); }
  finally {
    if(previous)Object.defineProperty(performance,"now",previous);
    else Reflect.deleteProperty(performance,"now");
  }
}
