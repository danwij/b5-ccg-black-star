import { getBehavior } from "@b5/card-behaviors";
import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { conflictFor } from "./passive-wave-fixtures";
export const aftermathStateIds = ["owner:296", "owner:379", "owner:516", "owner:1697", "owner:523"];
export const stateCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function aftermathStateSetup(id: string, counterpart?: CardDefinition) {
 const engine = startAction(); factionOf(engine, HUMAN).influenceRating = 40; factionOf(engine, HUMAN).appliedInfluence = 0;
 const definition = stateCard(id), subject = injectCard(engine, HUMAN, definition, "hand"); subject.marks = {};
 const defaultDef: CardDefinition = { ...catalogMap().get("fixture.human.diplomat")!, id: "fixture.aftermath-lord", identityKey: "fixture.aftermath-lord", name: "Lord Fixture", printedCost: 4, identityClass: "multiple" };
 const peerDef = counterpart?.primaryType === "character" ? counterpart : defaultDef; engine["deps"].catalog.set(peerDef.id, peerDef); const peer = injectCard(engine, HUMAN, peerDef, id === "owner:379" ? "innerCircle" : "support"); peer.marks = {}; peer.rotated = true;
 const fleetDef = counterpart?.primaryType === "fleet" ? counterpart : catalogMap().get("fixture.human.cruiser")!; const fleet = injectCard(engine, HUMAN, fleetDef, "support"); fleet.marks = {};
 const conflict = conflictFor(engine, id === "owner:516" ? fleet.id : peer.id, id === "owner:516" ? "military" : "diplomacy"); conflict.commitments[0].role = "support";
 if (id === "owner:516") { engine.state.shadowWar = true; conflict.initiatorSeat = NARN; engine.state.instances[factionOf(engine, NARN).ambassadorInstanceId!].marks.shadow = 3; conflict.behaviorId = "conflict.shadow-assault"; }
 if (id === "owner:523") conflict.behaviorId = "conflict.babylon-4";
 if (id === "owner:1697") { const victim = injectCard(engine, HUMAN, defaultDef, "support"); engine["deps"].catalog.set(defaultDef.id, defaultDef); conflict.commitments.push({ ...conflict.commitments[0], instanceId: victim.id }); engine["markNeutralized"](victim); }
 conflict.won = id === "owner:1697" || id === "owner:523"; conflict.status = "resolved";
 const returnedDef = counterpart?.primaryType === "conflict" && id === "owner:523" ? counterpart : stateCard("owner:1036"); const returned = injectCard(engine, NARN, returnedDef, "discard");
 engine.state.preferences[HUMAN].autoDeclineOptional = false; engine.state.preferences[NARN].autoDeclineOptional = false;
 engine.state.phase = "resolution"; engine.state.substep = "aftermath"; engine.state.resolutionQueue = [conflict.id]; engine.state.cursor = 0;
 return { engine, definition, subject, peer, peerDef, fleet, fleetDef, conflict, returned, returnedDef };
}
export function playStateAftermath(s: ReturnType<typeof aftermathStateSetup>, target = s.definition.id === "owner:516" ? s.fleet.id : s.peer.id) {
 s.engine.state.pending = { decisionId: "state-after-" + s.engine.state.nextSerial++, chooserSeat: HUMAN, kind: "aftermath", optional: false, visibility: "public", prompt: "Play aftermath", publicPrompt: "Aftermath", options: [{ id: "aftermath:" + s.subject.id, label: s.definition.name }], min: 1, max: 1, resume: { flow: "aftermath" } };
 const result = play(s.engine, HUMAN, "aftermath:" + s.subject.id); if (result.ok && s.engine.state.pending?.resume.flow === "aftermath-target") return play(s.engine, HUMAN, target); return result;
}
export function probeAftermathState(definition: CardDefinition, counterpart?: CardDefinition) {
 const s = aftermathStateSetup(definition.id, counterpart);
 if (counterpart?.primaryType === "conflict" && definition.id !== "owner:523") { const sampled = injectCard(s.engine, NARN, counterpart, "support"); s.conflict.cardInstanceId = sampled.id; s.conflict.behaviorId = counterpart.behaviorRefsByRuleset["published-original-v1"]; }
 if (definition.id === "owner:516" && counterpart && ["enhancement", "agenda", "group", "character"].includes(counterpart.primaryType)) { const sampled = counterpart.primaryType === "character" ? s.peer : injectCard(s.engine, HUMAN, counterpart, counterpart.primaryType === "agenda" ? "agenda" : "support"); sampled.marks = {}; if (counterpart.primaryType === "enhancement") { const attachment = getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.attachTo; sampled.attachedTo = attachment === "location" ? injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.outpost")!, "support").id : attachment === "fleet" ? s.fleet.id : s.peer.id; } }
 if (definition.id === "owner:516" && !s.engine["aftermathLegal"](HUMAN, s.subject, s.conflict)) { expect(playStateAftermath(s).ok).toBe(false); expect(s.engine.state.instances[s.fleet.id].neutralized).toBe(false); return s; }
 if (definition.id === "owner:1697" && (!s.peerDef.name.split(/[^a-z]+/i).some(word => ["lord", "lady"].includes(word.toLowerCase())))) { expect(s.engine["aftermathTargets"](HUMAN, s.conflict, "character", undefined, s.engine["behavior"](s.subject)!.aftermath)).not.toContain(s.peer.id); return s; }
 must(playStateAftermath(s));
 if (definition.id === "owner:296") { expect(s.subject.attachedTo).toBe(s.peer.id); expect(s.peer.rotated).toBe(true); expect(s.engine["hostReadyInfluenceCost"](s.peer)).toBe(s.peerDef.printedCost === null ? Infinity : s.peerDef.printedCost * 2); }
 else if (definition.id === "owner:379") { expect(s.peer.zone).toBe("support"); expect(s.peer.readySkips?.[0].turn).toBe(s.engine.state.turn + 1); expect(s.subject.zone).toBe("discard"); }
 else if (definition.id === "owner:516") expect(s.fleet.neutralized).toBe(true);
 else if (definition.id === "owner:1697") expect(s.peer.zone).toBe("innerCircle");
 else { expect(s.engine.state.pending?.resume.flow).toBe("discarded-conflict"); must(play(s.engine, HUMAN, s.returnedDef.identityClass === "unique" ? "decline" : s.returned.id)); expect(s.returned.zone).toBe(s.returnedDef.identityClass === "unique" ? "discard" : "hand"); }
 return s;
}
