import { expect } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { powerOf } from "../../engine-kernel/src/stats";
import type { CardDefinition, AbilityName } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
export const continuousSourceIds = ["owner:1141", "owner:178", "owner:1055", "owner:1492", "owner:1387"];
export const continuousSourceCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function continuousSourceSetup(id: string, counterpart?: CardDefinition) {
  const engine = startAction(), definition = continuousSourceCard(id), seat = factionOf(engine, HUMAN); seat.influenceRating = 50; seat.appliedInfluence = 0;
  if (definition.raceRestricted && definition.printedRace) seat.race = definition.printedRace;
  engine.state.preferences[HUMAN].autoDeclineOptional = false;
  const sponsor = engine.state.instances[seat.ambassadorInstanceId!]; sponsor.marks.shadow = 1;
  const sponsorDef = { ...catalogMap().get("fixture.human.diplomat")!, id: "fixture.source-seeress", identityKey: "fixture.source-seeress", boldTraits: ["Seeress."], printedRace: seat.race };
  engine["deps"].catalog.set(sponsorDef.id, sponsorDef); const seeress = injectCard(engine, HUMAN, sponsorDef, "innerCircle");
  const peerDef = counterpart?.primaryType === "character" ? counterpart : { ...catalogMap().get("fixture.human.diplomat")!, id: "fixture.source-senator", identityKey: "fixture.source-senator", name: "Senator Young", printedAbilities: { diplomacy: 4, intrigue: 4, leadership: 1, psi: 0 } };
  engine["deps"].catalog.set(peerDef.id, peerDef); const peer = injectCard(engine, id === "owner:1492" ? HUMAN : NARN, peerDef, "support");
  const subject = injectCard(engine, HUMAN, definition, "hand"); subject.marks = {};
  return { engine, definition, subject, sponsor, seeress, peer, peerDef };
}
export function beginContinuousSource(s: ReturnType<typeof continuousSourceSetup>, tied: AbilityName = "intrigue") {
  must(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id));
  for (let guard = 0; guard < 10; guard++) {
    const p = s.engine.state.pending;
    if (p?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.definition.id === "owner:1141" ? s.seeress.id : s.sponsor.id));
    else if (p?.resume.flow === "attach-enhancement") must(play(s.engine, HUMAN, s.peer.id));
    else if (p?.resume.flow === "enhance-faction") must(play(s.engine, HUMAN, NARN));
    else if (p?.resume.flow === "enhancement-highest-ability") must(play(s.engine, HUMAN, p.options.some(option => option.id === tied) ? tied : p.options[0].id));
    else break;
  }
}
export function sourceRating(s: ReturnType<typeof continuousSourceSetup>, ability: AbilityName) { return currentAbility(s.engine.state, s.engine.state.instances[s.peer.id], s.peerDef, ability, s.engine["deps"].catalog); }
export function probeContinuousSource(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = continuousSourceSetup(definition.id, counterpart);
  if (counterpart && definition.id === "owner:178") { s.sponsor.marks.shadow = 0; const marker = injectCard(s.engine, HUMAN, counterpart, counterpart.primaryType === "agenda" ? "agenda" : "support"); if(counterpart?.id==="owner:1510")injectCard(s.engine,HUMAN,s.engine["deps"].catalog.get("owner:144")!,"support");marker.marks.shadow = 1; }
  if(counterpart && definition.id==="owner:178" && getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.group?.discardIfControllerHasMark==="shadow") {
    const before=factionOf(s.engine,HUMAN).appliedInfluence;
    must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
    expect(s.engine.state.pending?.resume.flow).toBe("sponsor-pick");
    // The sampled source discards itself before the staged sponsor is chosen.
    expect(s.engine["factionMarkTotal"](factionOf(s.engine,HUMAN),"shadow")).toBe(0);
    expect(play(s.engine,HUMAN,s.sponsor.id).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(before);return s;
  }
  const before = { diplomacy: sourceRating(s, "diplomacy"), intrigue: sourceRating(s, "intrigue") }; beginContinuousSource(s);
  expect(s.subject.zone).toBe(definition.primaryType === "agenda" ? "agenda" : "support");
  if (definition.id === "owner:1141") { expect(s.subject.attachedTo).toBe(s.peer.id); expect(s.engine["markTotal"](s.peer, "destiny")).toBeGreaterThanOrEqual(1); expect(s.engine["markTotal"](s.peer, "doom")).toBeGreaterThanOrEqual(1); }
  else if (definition.id === "owner:178") { const seat = factionOf(s.engine, NARN); seat.appliedInfluence = 0; seat.influenceRating = 9; expect(s.subject.enhancedFactionSeat).toBe(NARN); expect(s.engine["canBuild"](seat)).toBe(false); }
  else if (definition.id === "owner:1492") { expect(sourceRating(s, "diplomacy")).toBe(before.diplomacy + 1); s.engine.state.babylon5Influence = 11;
    let b5 = 11;
    if (counterpart?.primaryType === "enhancement") { injectCard(s.engine, NARN, counterpart, "support"); b5 += getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.enhancement?.babylonInfluenceWhileInPlay ?? 0; }
    expect(powerOf(factionOf(s.engine, HUMAN), s.engine.state, s.engine["deps"].catalog)).toBe(50 + Math.floor(b5 / 4)); }
  else if (definition.id === "owner:1055") {
    const qualifies = /^Senator\b/i.test(s.peerDef.name) || s.peerDef.boldTraits.some(trait => /senator/i.test(trait));
    expect(sourceRating(s, "diplomacy")).toBe(before.diplomacy + (qualifies ? 2 : 0)); expect(sourceRating(s, "intrigue")).toBe(before.intrigue + (qualifies ? 1 : 0)); expect(s.engine["monkAttackDamageResist"](s.peer)).toBe(qualifies ? 1 : 0);
  } else { const choice = s.subject.hostAbilitySelection!; expect(choice).toBeDefined(); const base = s.peerDef.printedAbilities[choice.ability] ?? 0; expect(sourceRating(s, choice.ability)).toBe(base + 1); }
  return s;
}
