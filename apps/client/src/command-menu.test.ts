import { afterEach, expect, it, vi } from "vitest";
import { COMMAND_MENU_KEY, commandMenuAllowed, loadCommandMenu, saveCommandMenu } from "./command-menu";

afterEach(() => vi.unstubAllGlobals());
it("defaults off, persists the preference, and restricts it to admins", () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key), setItem: (key: string, value: string) => values.set(key, value) });
  expect(loadCommandMenu()).toBe(false);
  saveCommandMenu(true);
  expect(loadCommandMenu()).toBe(true);
  expect(commandMenuAllowed("admin", loadCommandMenu())).toBe(true);
  expect(commandMenuAllowed("user", loadCommandMenu())).toBe(false);
  saveCommandMenu(false);
  expect(loadCommandMenu()).toBe(false);
  values.set(COMMAND_MENU_KEY, "invalid");
  expect(loadCommandMenu()).toBe(false);
});
it("handles blocked storage", () => {
  vi.stubGlobal("localStorage", { getItem() { throw Error("blocked"); }, setItem() { throw Error("blocked"); } });
  expect(loadCommandMenu()).toBe(false);
  expect(() => saveCommandMenu(true)).not.toThrow();
});
