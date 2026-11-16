import { expect } from "vitest";
import { OWNER_POOL } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import type { CardDefinition } from "@b5/rules-api";
import { factionStatSetup, statPeer, statRating } from "./faction-stat-fixtures";
import { HUMAN, NARN, must } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";

export const eventSelectionIds = ["owner:106", "owner:1052", "owner:1194", "owner:1301", "owner:1417"];
export const selectionCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function selectionSetup(id: string) {
  const s = factionStatSetup(id); s.seat.race = "Human";
  const fleet = id === "owner:106";
  let first = statPeer(s, "Human", fleet ? "fleet" : "character", 20, HUMAN);
  let second = statPeer(s, "Human", fleet ? "fleet" : "character", 20, HUMAN);
  const conflict = conflictFor(s.engine, first.id, fleet ? "military" : "diplomacy");
  conflict.commitments.push({ ...conflict.commitments[0], instanceId: second.id, role: "support", sideSeat: HUMAN });
  if (id === "owner:1052") { first.sponsoredAtTurn = s.engine.state.turn; second.sponsoredAtTurn = s.engine.state.turn; }
  if (id === "owner:1194") { first.severeDamage = 2; second.severeDamage = 3; }
  if (id === "owner:1301") {
    const host = first;
    first = injectCard(s.engine, NARN, selectionCard("owner:258"), "support"); first.attachedTo = host.id;
    second = injectCard(s.engine, HUMAN, selectionCard("owner:1059"), "support"); second.attachedTo = host.id;
  }
  return { ...s, first, second, conflict };
}
export type SelectionSetup = ReturnType<typeof selectionSetup>;
export function select(s: SelectionSetup, ids: string[]) {
  const pending = s.engine.state.pending!;
  return s.engine.apply(pending.chooserSeat, { matchId: s.engine.state.matchId,
    commandId: `selection-${pending.decisionId}-${ids.join("|")}`, expectedVersion: s.engine.state.version,
    kind: "submitChoice", args: { decisionId: pending.decisionId, optionIds: ids } });
}
export function beginSelection(s: SelectionSetup) { return chooseAction(s.engine, HUMAN, `play:${s.subject.id}`); }
export function completeSelection(s: SelectionSetup) {
  must(beginSelection(s));
  if (s.definition.id === "owner:1417") {
    for (let i = 0; i < 32 && s.engine.state.pending?.resume.flow === "event-selection"; i++) must(select(s, ["1"]));
  } else {
    if (s.definition.id === "owner:1194") { must(select(s, ["3"])); must(select(s, [`${s.first.id}#1`, `${s.second.id}#1`, `${s.second.id}#2`])); }
    else must(select(s, [s.first.id, s.second.id]));
  }
  expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");
}
export function probeEventSelection(id: string, counterpart?: CardDefinition) {
  const s = selectionSetup(id);
  if (counterpart && id === "owner:106" && counterpart.primaryType === "fleet") {
    s.first.zone = "removed"; s.first = injectCard(s.engine, HUMAN, counterpart, "support"); s.first.marks = {};
    s.conflict.commitments[0].instanceId = s.first.id;
  }
  if (counterpart && id === "owner:106" && counterpart.primaryType === "conflict") {
    const peer = injectCard(s.engine, HUMAN, counterpart, "support");
    s.conflict.cardInstanceId = peer.id;
    s.conflict.behaviorId = counterpart.behaviorRefsByRuleset["published-original-v1"];
    s.conflict.type = getBehavior(s.conflict.behaviorId)?.conflict?.conflictType ?? "military";
  }
  if (counterpart && ["owner:1052", "owner:1194", "owner:1301"].includes(id)) {
    const peer = injectCard(s.engine, id === "owner:1301" ? NARN : HUMAN, counterpart, counterpart.primaryType === "agenda" ? "agenda" : "support");
    if(counterpart?.id==="owner:1510")injectCard(s.engine,id === "owner:1301" ? NARN : HUMAN,s.engine["deps"].catalog.get("owner:1454")!,"support");peer.marks = {}; peer.sponsoredAtTurn = s.engine.state.turn; peer.severeDamage = 1;
    if (id === "owner:1301") {
      const eligible = counterpart.primaryType === "enhancement" && counterpart.boldTraits.some(trait => /\bweapon\b/i.test(trait)) && counterpart.printedCost !== null && !counterpart.undefinedInfluenceCost;
      expect(s.engine["eventSelectionCards"](HUMAN, s.subject).some(card => card.id === peer.id)).toBe(eligible);
      if (eligible) s.first = peer; else peer.zone = "discard";
    } else s.first = peer;
  }
  const firstBefore = statRating(s, s.first, "military"), secondBefore = statRating(s, s.second, "military");
  const paid = s.seat.appliedInfluence;
  completeSelection(s);
  if (id === "owner:106") { expect(statRating(s, s.first, "military")).toBe(firstBefore + 2); expect(statRating(s, s.second, "military")).toBe(secondBefore + 2); expect(s.seat.appliedInfluence - paid).toBe(2); }
  if (id === "owner:1052") { expect(s.first.rotated).toBe(true); expect(s.second.rotated).toBe(true); expect(s.seat.appliedInfluence - paid).toBe(8); }
  if (id === "owner:1194") { expect(s.first.severeDamage).toBe(counterpart ? 0 : 1); expect(s.second.severeDamage).toBe(1); expect(s.seat.appliedInfluence - paid).toBe(3); }
  if (id === "owner:1301") { expect(s.first.zone).toBe("discard"); expect(s.second.zone).toBe("discard"); expect(s.seat.appliedInfluence - paid).toBe(s.engine["deps"].catalog.get(s.first.definitionId)!.printedCost! + 4); }
  if (id === "owner:1417") expect(s.seat.unrest).toBe(2);
  return s;
}
