import { chooseAction } from "./passive-wave-fixtures";
import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { aftermathStateIds, stateCard, aftermathStateSetup, playStateAftermath, probeAftermathState } from "./aftermath-state-fixtures";
describe("Aftermath ready locks, demotion, participant neutralization, promotion and retrieval", () => {
 it.each(aftermathStateIds)("%s complete legal outcome", id => { probeAftermathState(stateCard(id)); });
 it.each(aftermathStateIds)("%s rejects canceled conflicts", id => { const s = aftermathStateSetup(id); s.conflict.status = "canceled"; expect(playStateAftermath(s).ok).toBe(false); expect(s.engine.state.instances[s.subject.id].zone).toBe("hand"); });
 it.each(aftermathStateIds)("%s JSON replay preserves the next decision", id => {
  const s = aftermathStateSetup(id), snap = JSON.parse(JSON.stringify(s.engine.snapshot())); const run = () => { must(playStateAftermath(s)); if (id === "owner:523") must(play(s.engine, HUMAN, s.returned.id)); }; run(); const { receipts, ...first } = s.engine.snapshot(); s.engine.restore(snap); run(); const { receipts: ignored, ...second } = s.engine.snapshot(); expect(second).toEqual(first);
 });
 it.each(["owner:296", "owner:379"])("%s accepts participant leaders but protects actual ambassadors", id => {
  const s = aftermathStateSetup(id); s.conflict.commitments[0].role = "leader"; must(playStateAftermath(s)); expect(s.subject.zone).toBe(id === "owner:296" ? "support" : "discard");
  const t = aftermathStateSetup(id); factionOf(t.engine, HUMAN).ambassadorInstanceId = t.peer.id; expect(playStateAftermath(t).ok).toBe(false);
 });
 it.each(["owner:296", "owner:379"])("%s pending target rejects a new target or source entry", id => {
  for (const changed of ["target", "source"]) { const s = aftermathStateSetup(id); const second = injectCard(s.engine, HUMAN, s.peerDef, id === "owner:379" ? "innerCircle" : "support"); s.conflict.commitments.push({ ...s.conflict.commitments[0], instanceId: second.id });
   s.engine.state.pending = { decisionId: "target-test", chooserSeat: HUMAN, kind: "aftermath", optional: false, visibility: "public", prompt: "Aftermath", publicPrompt: "Aftermath", options: [{ id: "aftermath:" + s.subject.id, label: "Play" }], min: 1, max: 1, resume: { flow: "aftermath" } }; must(play(s.engine, HUMAN, "aftermath:" + s.subject.id)); expect(s.engine.state.pending?.resume.flow).toBe("aftermath-target"); const target = changed === "target" ? s.peer : s.subject; s.engine["enterPlay"](target, changed === "source" ? "support" : id === "owner:379" ? "innerCircle" : "support", HUMAN, "returnToPlay"); expect(play(s.engine, HUMAN, s.peer.id).ok).toBe(false);
  }
 });
 it("Crisis rotates a ready target and the Ready round applies twice printed cost once, then discards the aftermath", () => {
  const s = aftermathStateSetup("owner:296"); s.peer.rotated = false; must(playStateAftermath(s)); expect(s.peer.rotated).toBe(true); s.engine["finishReady"](new Set()); expect(s.peer.rotated).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(8); expect(s.subject.zone).toBe("discard"); s.engine["finishReady"](new Set()); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
 });
 it.each(["unaffordable", "undefined"])("Crisis does not ready, pay or discard when %s", condition => {
  const s = probeAftermathState(stateCard("owner:296")); if (condition === "unaffordable") factionOf(s.engine, HUMAN).influenceRating = 7; if (condition === "undefined") s.peerDef.printedCost = null; s.engine["finishReady"](new Set()); expect(s.peer.rotated).toBe(true); expect(s.subject.zone).toBe("support"); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
 });
 it("Crisis readies a neutralized target for the same cost (R1 p. 10)", () => {
  const s = probeAftermathState(stateCard("owner:296")); s.peer.neutralized = true; s.engine["finishReady"](new Set()); expect(s.peer.rotated).toBe(false); expect(s.peer.neutralized).toBe(true); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(8); expect(s.subject.zone).toBe("discard");
 });
 it("Crisis source blanking or removal removes the ready surcharge without retrospectively charging", () => {
  for (const condition of ["blank", "gone"]) { const s = probeAftermathState(stateCard("owner:296")); if (condition === "blank") s.subject.suppressed = true; else s.engine["removeInstance"](s.subject, "discard"); s.engine["finishReady"](new Set()); expect(s.peer.rotated).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); }
 });
 it("Crisis's cost is defined zero for a zero-cost target", () => {
  const s = aftermathStateSetup("owner:296"); s.peerDef.printedCost = 0; must(playStateAftermath(s)); s.engine["finishReady"](new Set()); expect(s.peer.rotated).toBe(false); expect(s.subject.zone).toBe("discard");
 });
 it("Disenchantment independently skips the next Ready, survives source discard, and expires after that round", () => {
  const s = probeAftermathState(stateCard("owner:379")); s.engine.state.turn++; s.engine["finishReady"](new Set()); expect(s.peer.rotated).toBe(true); expect(s.peer.readySkips).toEqual([]); s.engine.state.turn++; s.engine["finishReady"](new Set()); expect(s.peer.rotated).toBe(false);
 });
 it("Disenchantment's skipped Ready does not follow a later card entry", () => {
  const s = probeAftermathState(stateCard("owner:379")); s.engine["removeInstance"](s.peer, "discard"); s.engine["enterPlay"](s.peer, "support", HUMAN, "returnToPlay"); s.peer.rotated = true; s.engine.state.turn++; s.engine["finishReady"](new Set()); expect(s.peer.rotated).toBe(false);
 });
 it("First One Intervention requires the war, an unmarked actor, and actual support of a marked conflict", () => {
  for (const condition of ["noWar", "shadow", "vorlon", "oppose", "attack", "unmarkedConflict"]) { const s = aftermathStateSetup("owner:516"); if (condition === "noWar") s.engine.state.shadowWar = false; if (condition === "shadow" || condition === "vorlon") s.peer.marks[condition] = 1; if (condition === "oppose" || condition === "attack") s.conflict.commitments[0].role = condition; if (condition === "unmarkedConflict") s.conflict.behaviorId = "conflict.military"; expect(playStateAftermath(s).ok).toBe(false); expect(s.engine.state.instances[s.fleet.id].neutralized).toBe(false); }
 });
 it("First One Intervention neutralizes fleet leaders through the shared boundary", () => {
  const s = aftermathStateSetup("owner:516"); s.peer.leaderOf = s.fleet.id; must(playStateAftermath(s)); expect(s.fleet.neutralized).toBe(true); expect(s.peer.neutralized).toBe(true); expect(s.fleet.neutralizedAtTurn).toBe(s.engine.state.turn);
 });
 it("With A Sacrifice allows a rotated Lady and rejects a trait-only Lord or a neutralized target", () => {
  const s = aftermathStateSetup("owner:1697"); s.peerDef.name = "Lady Fixture"; must(playStateAftermath(s)); expect(s.peer.zone).toBe("innerCircle"); expect(s.peer.rotated).toBe(true); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  for (const condition of ["trait", "neutralized", "foreign"]) { const t = aftermathStateSetup("owner:1697"); if (condition === "trait") { t.peerDef.name = "Fixture"; t.peerDef.boldTraits = ["Lord"]; } if (condition === "neutralized") t.peer.neutralized = true; if (condition === "foreign") t.peer.controllerSeat = NARN; expect(playStateAftermath(t).ok).toBe(false); }
 });
 it("With A Sacrifice requires actual Multiple neutralization in this conflict, not same-turn old damage", () => {
  for (const condition of ["none", "limited", "foreign", "old"]) { const s = aftermathStateSetup("owner:1697"); s.conflict.neutralizedCharacterEntries = []; const victim = injectCard(s.engine, condition === "foreign" ? NARN : HUMAN, { ...s.peerDef, id: "fixture.sacrifice-" + condition, identityKey: "fixture.sacrifice-" + condition, identityClass: condition === "limited" ? "limited" : "multiple" }, "support"); s.engine["deps"].catalog.set(victim.definitionId, { ...s.peerDef, id: victim.definitionId, identityClass: condition === "limited" ? "limited" : "multiple" }); if (condition !== "old" && condition !== "none") s.conflict.commitments.push({ ...s.conflict.commitments[0], instanceId: victim.id }); s.engine["markNeutralized"](victim); expect(playStateAftermath(s).ok).toBe(false); }
 });
 it("With A Sacrifice's trigger survives the neutralized Multiple leaving play", () => { const s = aftermathStateSetup("owner:1697"); const id = s.conflict.neutralizedCharacterEntries![0].id; s.engine["removeInstance"](s.engine.state.instances[id], "discard"); must(playStateAftermath(s)); expect(s.peer.zone).toBe("innerCircle"); });
 it("Flashback belongs to the initiator's choice, returns to the owner, and consumes Unique even on decline", () => {
  const s = aftermathStateSetup("owner:523"); s.conflict.initiatorSeat = NARN; s.returned.ownerSeat = HUMAN; must(playStateAftermath(s)); expect(s.engine.state.pending?.chooserSeat).toBe(NARN); const snap = JSON.parse(JSON.stringify(s.engine.snapshot())); must(play(s.engine, NARN, s.returned.id)); expect(s.returned.zone).toBe("hand"); expect(s.returned.ownerSeat).toBe(HUMAN); expect(s.returned.controllerSeat).toBe(HUMAN); s.engine.restore(snap); must(play(s.engine, NARN, "decline")); expect(s.engine.state.instances[s.returned.id].zone).toBe("discard"); const copy = injectCard(s.engine, HUMAN, s.definition, "hand"); expect(s.engine["aftermathLegal"](HUMAN, copy, s.conflict)).toBe(false);
 });
 it("Flashback rejects ordinary conflicts and omits Unique discarded conflicts", () => {
  const s = aftermathStateSetup("owner:523"); s.conflict.behaviorId = "conflict.diplomacy"; expect(playStateAftermath(s).ok).toBe(false);
  const t = aftermathStateSetup("owner:523"); const unique = injectCard(t.engine, HUMAN, { ...t.returnedDef, id: "fixture.unique-conflict", identityKey: "fixture.unique-conflict", identityClass: "unique" }, "discard"); t.engine["deps"].catalog.set(unique.definitionId, { ...t.returnedDef, id: unique.definitionId, identityClass: "unique" }); must(playStateAftermath(t)); expect(t.engine.state.pending?.options.some(o => o.id === unique.id)).toBe(false);
 });
 it("Flashback's saved choice rejects a new discard entry and attaches retrieval to its aftermath ledger", () => {
  const s = aftermathStateSetup("owner:523"); must(playStateAftermath(s)); const snap = JSON.parse(JSON.stringify(s.engine.snapshot())); s.engine["removeInstance"](s.returned, "discard"); expect(play(s.engine, HUMAN, s.returned.id).ok).toBe(false); s.engine.restore(snap); must(play(s.engine, HUMAN, s.returned.id)); const record = s.engine.state.aftermathPlays.find(p => p.definitionId === s.definition.id)!; const operations = s.engine.state.operations.filter(op => record.operationIds.includes(op.id)); expect(operations.filter(op => op.kind === "discardRetrieval")).toHaveLength(1); expect(operations.some(op => op.kind === "uniqueUse" && !op.reversible)).toBe(true); const op = operations.find(op => op.kind === "discardRetrieval")!; s.engine["reverseBenefit"](op); expect(s.engine.state.instances[s.returned.id].zone).toBe("discard");
 });
 it.each(["owner:296", "owner:379"])("%s cannot target a different faction's participant", id => { const s = aftermathStateSetup(id); s.peer.controllerSeat = NARN; s.conflict.commitments[0].seatId = NARN; expect(playStateAftermath(s).ok).toBe(false); });
 it("First One Intervention's Participant condition permits an unmarked nonparticipant to target an eligible foreign fleet", () => {
  const s = aftermathStateSetup("owner:516"); s.fleet.controllerSeat = NARN; s.conflict.commitments[0].seatId = NARN; s.conflict.commitments[0].sideSeat = NARN; must(playStateAftermath(s)); expect(s.fleet.neutralized).toBe(true);
 });
 it("First One Intervention retains earlier supported-conflict history, but not after fleet re-entry", () => {
  const s = aftermathStateSetup("owner:516"); s.engine["applyParticipationEntry"](s.conflict, s.fleet, true); const prior = s.conflict; const current = { ...prior, id: "later-conflict", behaviorId: "conflict.military", fleetSupportEntries: [], commitments: [{ ...prior.commitments[0], role: "oppose" as const }] }; s.engine.state.conflicts.push(current); prior.commitments = []; s.conflict = current; s.engine.state.resolutionQueue = [current.id]; expect(s.engine["aftermathLegal"](HUMAN, s.subject, current)).toBe(true); s.engine["enterPlay"](s.fleet, "support", HUMAN, "returnToPlay"); expect(s.engine["aftermathLegal"](HUMAN, s.subject, current)).toBe(false);
 });
 it("Disenchantment skip reversal removes only its own entry-bound skip and cannot affect a later entry", () => {
  const s = probeAftermathState(stateCard("owner:379")); const op = s.engine.state.operations.find(op => op.kind === "readySkip")!; s.peer.readySkips!.push({ id: "other", turn: s.engine.state.turn + 1, generation: s.peer.entryGeneration }); s.engine["reverseBenefit"](op); expect(s.peer.readySkips?.map(skip => skip.id)).toEqual(["other"]); s.engine["reverseBenefit"](op); expect(s.peer.readySkips).toHaveLength(1);
 });

 it("Crisis rejects a second copy on the same host, even when the first is blanked", () => { const s = probeAftermathState(stateCard("owner:296")); s.subject.suppressed = true; const copy = injectCard(s.engine, HUMAN, s.definition, "hand"); expect(s.engine["aftermathLegal"](HUMAN, copy, s.conflict)).toBe(false); });
 it("An actual attack supplies With A Sacrifice's neutralization history", () => {
  const s = aftermathStateSetup("owner:1697"); s.conflict.neutralizedCharacterEntries = []; s.conflict.status = "initiated"; s.conflict.won = null; const victim = injectCard(s.engine, HUMAN, s.peerDef, "support"); s.conflict.commitments.push({ ...s.conflict.commitments[0], instanceId: victim.id, entryGeneration: victim.entryGeneration }); const attacker = s.engine.state.instances[factionOf(s.engine, NARN).ambassadorInstanceId!]; attacker.rotated = false; attacker.printedDelta.diplomacy = 10; s.engine.state.phase = "action"; must(chooseAction(s.engine, NARN, "attack:" + attacker.id + ":" + victim.id + ":" + s.conflict.id)); expect(victim.neutralized).toBe(true); expect(s.conflict.neutralizedCharacterEntries?.some(entry => entry.id === victim.id && entry.multiple)).toBe(true); s.conflict.won = true; s.conflict.status = "resolved"; s.engine.state.phase = "resolution"; s.engine.state.substep = "aftermath"; s.engine.state.cursor = 0; must(playStateAftermath(s)); expect(s.peer.zone).toBe("innerCircle");
 });
 it("A re-entered fleet cannot reuse an old actual support commitment for First One Intervention", () => { const s = aftermathStateSetup("owner:516"); s.engine["applyParticipationEntry"](s.conflict, s.fleet, true); s.engine["removeInstance"](s.fleet, "discard"); s.engine["enterPlay"](s.fleet, "support", HUMAN, "returnToPlay"); expect(playStateAftermath(s).ok).toBe(false); });
 it("Crisis follows its host's current controller without changing the printed cost", () => { const s = probeAftermathState(stateCard("owner:296")); s.peer.controllerSeat = NARN; factionOf(s.engine, NARN).influenceRating = 20; s.engine["finishReady"](new Set()); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(factionOf(s.engine, NARN).appliedInfluence).toBe(8); expect(s.peer.rotated).toBe(false); expect(s.subject.zone).toBe("discard"); });

 it("Disenchantment automatically sustains eligible leadership when its source cannot ready (R2 9 March 1999)", () => { const s = probeAftermathState(stateCard("owner:379")); s.peer.leaderOf = s.fleet.id; s.peer.sustainLeadership = true; s.engine.state.turn++; s.engine["beginReady"](); expect(s.peer.rotated).toBe(true); expect(s.peer.sustainLeadership).toBe(true); expect(s.engine.state.pending?.kind).not.toBe("sustain"); });
 it("Flashback retrieval reversal cannot reach a later hand entry or reverse twice", () => { const s = probeAftermathState(stateCard("owner:523")); const op = s.engine.state.operations.find(op => op.kind === "discardRetrieval")!; s.returned.secretKey = "new-hand-entry"; s.engine["reverseBenefit"](op); expect(s.returned.zone).toBe("hand"); expect(op.reversed).toBe(true); s.returned.secretKey = op.retrievalHandKey!; s.engine["reverseBenefit"](op); expect(s.returned.zone).toBe("hand"); });

});
