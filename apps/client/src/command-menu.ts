export const COMMAND_MENU_KEY = "b5.table.commandMenu.v1";

export function loadCommandMenu(): boolean {
  try { return localStorage.getItem(COMMAND_MENU_KEY) === "on"; } catch { return false; }
}

export function saveCommandMenu(enabled: boolean): void {
  try { localStorage.setItem(COMMAND_MENU_KEY, enabled ? "on" : "off"); } catch { /* Keep the session preference. */ }
}

export function commandMenuAllowed(role: "admin" | "user", enabled: boolean): boolean {
  return role === "admin" && enabled;
}
