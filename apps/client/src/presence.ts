/** Other signed-in players and invitations to their private tables (`POST /presence`). */
export type Activity = "menu" | "setup" | "computer" | "human";
export interface ActiveUser { name: string; activity: Activity }
export interface TableInvite { from: string; code: string }
export interface PresenceView { users: ActiveUser[]; invites: TableInvite[] }

const ACTIVITY_LABELS: Record<Activity, string> = {
  menu: "in the menu",
  setup: "setting up a table",
  computer: "playing the computer",
  human: "playing another player",
};

export function activityLabel(user: ActiveUser): string {
  return `${user.name} · ${ACTIVITY_LABELS[user.activity] ?? "online"}`;
}

/** Players who can be invited now: only those in the menu. */
export function invitable(view: PresenceView): string[] {
  return view.users.filter(user => user.activity === "menu").map(user => user.name);
}

/** Marks this player active and reads who else is; null when the server cannot answer. */
export async function pollPresence(): Promise<PresenceView | null> {
  try {
    const response = await fetch("/presence", { method: "POST" });
    if (!response.ok) return null;
    const body = await response.json() as Partial<PresenceView>;
    return { users: body.users ?? [], invites: body.invites ?? [] };
  } catch { return null; }
}

/** Invites a player in the menu to this player's open private table; answers the refusal, if any. */
export async function invitePlayer(name: string): Promise<string | null> {
  try {
    const response = await fetch("/presence/invite", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to: name }) });
    if (response.ok) return null;
    const body = await response.json().catch(() => ({})) as { error?: string };
    return body.error ?? "The invitation could not be sent.";
  } catch { return "The invitation could not be sent."; }
}
