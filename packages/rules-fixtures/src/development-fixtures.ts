import type { CardDefinition, AbilityName } from "@b5/rules-api";
import { getBehavior } from "@b5/card-behaviors";
import { expect } from "vitest";
import { factionStatSetup, statPeer, statRating } from "./faction-stat-fixtures";
import { HUMAN, NARN, must, play } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
export const developmentIds = ["owner:124", "owner:170", "owner:976", "owner:990", "owner:1090"];
export function developmentSetup(id: string, counterpart?: CardDefinition) {
  const s = factionStatSetup(id);
  let host = ["owner:976", "owner:1090"].includes(id) ? s.sponsor : statPeer(s, "Human", "character", 8, HUMAN);
  if (counterpart?.primaryType === "character") {
    if (host !== s.sponsor) host.zone = "removed";
    host = injectCard(s.engine, HUMAN, counterpart, ["owner:976", "owner:1090"].includes(id) ? "innerCircle" : "support");
    if (["owner:976", "owner:1090"].includes(id)) s.seat.ambassadorInstanceId = host.id;
  } else {
    const def = s.engine["deps"].catalog.get(host.definitionId)!;
    s.engine["deps"].catalog.set(def.id, { ...def, printedAbilities: { diplomacy: 8, intrigue: 6, leadership: 5, psi: 0 }, boldTraits: id === "owner:170" ? ["Media"] : id === "owner:990" ? ["Crusade"] : [] });
  }
  host.marks = id === "owner:976" ? { destiny: 2 } : {};
  const enemy = statPeer(s), conflict = conflictFor(s.engine, enemy.id, id === "owner:124" ? "military" : "diplomacy");
  conflict.initiatingCardTraits = ["Crusade"];
  if (counterpart?.primaryType === "conflict") {
    const c = injectCard(s.engine, HUMAN, counterpart, "discard"), b = getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.conflict;
    conflict.cardInstanceId = c.id; conflict.behaviorId = counterpart.behaviorRefsByRuleset["published-original-v1"];
    conflict.type = b?.conflictType ?? "diplomacy"; conflict.multiSide = b?.multiSide ?? false; conflict.initiatingCardTraits = [...counterpart.boldTraits];
  }
  let fleet = counterpart?.primaryType === "fleet" ? injectCard(s.engine, HUMAN, counterpart, "support") : statPeer(s, "Human", "fleet", 5, HUMAN);
  if (id === "owner:124") {
    if (statRating(s,host,"leadership") > 0) must(chooseAction(s.engine, HUMAN, `lead:${host.id}:${fleet.id}`));
    conflict.commitments.push({ instanceId: fleet.id, entryGeneration: fleet.entryGeneration, seatId: HUMAN, sideSeat: HUMAN, role: "support", sourceAbility: "military", asAbility: "military" });
    s.engine["joinFleetLeaders"](conflict, fleet);
  } else conflict.commitments.push({ instanceId: host.id, entryGeneration: host.entryGeneration, seatId: HUMAN, sideSeat: HUMAN, role: "support", sourceAbility: "diplomacy", asAbility: "diplomacy" });
  conflict.status = "resolved"; conflict.won = id !== "owner:124";
  s.engine.state.phase = "resolution"; s.engine.state.substep = "aftermath"; s.engine.state.resolutionQueue = [conflict.id]; s.engine.state.cursor = 0;
  s.engine.state.preferences[HUMAN].autoDeclineOptional = false; s.engine.state.preferences[NARN].autoDeclineOptional = false;
  return { ...s, host, fleet, conflict };
}
export function playDevelopment(s: ReturnType<typeof developmentSetup>, target: string | null = s.host.id) {
  s.engine.state.pending = { decisionId: `development-${s.engine.state.nextSerial++}`, chooserSeat: HUMAN, kind: "aftermath", optional: false, visibility: "public", prompt: "Aftermath", publicPrompt: "Aftermath", options: [{ id: `aftermath:${s.subject.id}`, label: s.definition.name }], min: 1, max: 1, resume: { flow: "aftermath" } };
  const result = play(s.engine, HUMAN, `aftermath:${s.subject.id}`);
  return result.ok && target && s.engine.state.pending?.resume.flow === "aftermath-target" ? play(s.engine, HUMAN, target) : result;
}
export function probeDevelopment(id: string, counterpart?: CardDefinition) {
  const s = developmentSetup(id, counterpart), before = statRating(s, s.host, id === "owner:124" ? "leadership" : "diplomacy");
  if (!s.engine["aftermathLegal"](HUMAN, s.subject, s.conflict)) {
    expect(playDevelopment(s).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].zone).toBe("hand"); return s;
  }
  if (id === "owner:170") { s.host.normalDamage = 2; s.host.severeDamage = 3; }
  const commitment = {...s.conflict.commitments.find(c=>c.instanceId===s.host.id)!};
  must(playDevelopment(s));
  if (id === "owner:976") { must(play(s.engine, HUMAN, s.engine.state.pending!.options[0].id)); expect(s.subject.aftermathDevelopment!.amount).toBe(1); }
  if (["owner:170", "owner:990"].includes(id)) { expect(s.host.zone).toBe("innerCircle"); expect(s.subject.zone).toBe("discard"); if(id === "owner:170") expect([s.host.normalDamage,s.host.severeDamage]).toEqual([0,0]); }
  else {
    expect(s.subject.attachedTo).toBe(s.host.id);
    if (id === "owner:124") expect(statRating(s,s.host,"leadership")).toBe(before + 1);
    if (id === "owner:1090") { expect(statRating(s,s.host)).toBe(before); expect(s.engine["contribution"](commitment,s.conflict)).toBe(before+2); }
  }
  return s;
}
export { HUMAN, NARN, must, play, statPeer, statRating, chooseAction, injectCard };
