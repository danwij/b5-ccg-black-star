import { expect,it } from "vitest";
import { withNodeBudgetClock } from "./node-budget-clock";
it("restores native phase timing after a deterministic search",async()=>{
  const descriptor=Object.getOwnPropertyDescriptor(performance,"now");
  expect(await withNodeBudgetClock(async()=>{await Promise.resolve();return performance.now();})).toBe(0);
  expect(Object.getOwnPropertyDescriptor(performance,"now")).toEqual(descriptor);
  expect(performance.now()).toBeGreaterThan(0);
});
it("restores the exact prior clock after throws and nested scopes",async()=>{
  const descriptor=Object.getOwnPropertyDescriptor(performance,"now");
  await expect(withNodeBudgetClock(async()=>{await withNodeBudgetClock(async()=>{expect(performance.now()).toBe(0);});expect(performance.now()).toBe(0);throw new Error("test failure");})).rejects.toThrow("test failure");
  expect(Object.getOwnPropertyDescriptor(performance,"now")).toEqual(descriptor);
});
