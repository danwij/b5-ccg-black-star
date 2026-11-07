export type PhoneSheet = "hand" | "actions" | "more";
export interface PhoneAction { id: string; label: string; disabled: boolean }
/** Presentation groups only: every action still comes from the legal view. */
export function phoneActions(actions: readonly PhoneAction[], sheet: PhoneSheet, handRefs: ReadonlySet<string>): PhoneAction[] {
  const primary = (id: string) => id.startsWith("legal:") || id.startsWith("target:") || id.startsWith("choose-card:")
    || ["cancel-target", "cancel-selection", "draw", "play", "inspect"].includes(id);
  return actions.filter(action => {
    const id = action.id;
    if (["hand", "drawer", "more", "close", "inspect-play", "discard:close"].includes(id) || id.startsWith("select:")) return false;
    if (sheet === "actions") return primary(id) && !(id === "cancel-selection" && action.disabled);
    if (sheet === "hand") return false;
    if (id.startsWith("inspect:") && handRefs.has(id.slice(8))) return false;
    return !primary(id);
  }).sort((a,b) => Number(b.id.startsWith("target:") || b.id.startsWith("choose-card:")) - Number(a.id.startsWith("target:") || a.id.startsWith("choose-card:")));
}
export function phoneHandSize(viewportHeight: number) {
  const height = Math.min(208, Math.max(120, viewportHeight - 24));
  const artHeight = height - 44;
  return { height, artHeight, width: Math.max(88, Math.round(artHeight * 356 / 510) + 12) };
}
