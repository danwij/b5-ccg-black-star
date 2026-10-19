import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
export const raceMarkIds = ["owner:325", "owner:1450", "owner:813", "owner:1539", "owner:1122"];
export const raceCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function raceSetup(id: string, race = id === "owner:171" ? "Centauri" : id === "owner:1450" ? "Narn" : "Human", counterpart?: CardDefinition) {
 const engine = startAction(), definition = raceCard(id); factionOf(engine, HUMAN).influenceRating = 50; factionOf(engine, HUMAN).appliedInfluence = 0;
 factionOf(engine, HUMAN).drakh = id === "owner:1122";
 const targetDef: CardDefinition = counterpart?.primaryType === "character" ? counterpart : { ...catalogMap().get("fixture.human.diplomat")!, id: "fixture.race-mark-host", identityKey: "fixture.race-mark-host", printedRace: id === "owner:1122" ? "Drakh" : race, printedAbilities: { diplomacy: 8, intrigue: 0, leadership: 4, psi: 0 } }; engine["deps"].catalog.set(targetDef.id, targetDef);
 const target = injectCard(engine, id === "owner:1122" ? HUMAN : NARN, targetDef, "support"); target.marks = id === "owner:1122" ? { shadow: 2 } : id === "owner:1539" ? { destiny: 2, doom: 1 } : { destiny: 1 };
 const subject = injectCard(engine, HUMAN, definition, "hand"); subject.marks = {};
 if (id === "owner:325") {
   if (counterpart?.primaryType === "character") { target.controllerSeat = HUMAN; target.zone = "innerCircle"; factionOf(engine, HUMAN).ambassadorInstanceId = target.id; }
   engine.state.instances[factionOf(engine, HUMAN).ambassadorInstanceId!].marks.destiny = 2;
 }
 if (counterpart && counterpart.primaryType !== "character") { const markHost = injectCard(engine, target.controllerSeat, counterpart, counterpart.primaryType === "agenda" ? "agenda" : "support"); markHost.marks = {}; }
 return { engine, definition, subject, target, targetDef };
}
export function beginRace(s: ReturnType<typeof raceSetup>, conversion = "destiny") {
 must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id));
 if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, HUMAN, s.target.id));
 if (s.engine.state.pending?.resume.flow === "event-ambassador-conversion") must(play(s.engine, HUMAN, conversion.includes(":") ? conversion : s.engine.state.pending.options.some(option => option.id === "2:shadow") ? "2:shadow" : "2:vorlon"));
 if (s.engine.state.pending?.resume.flow === "event-mark-conversion") must(play(s.engine, HUMAN, conversion));
 expect(s.subject.zone).toBe("discard");
}
export function raceRating(s: ReturnType<typeof raceSetup>, ability: "diplomacy" | "intrigue" | "psi" | "leadership" = "diplomacy") { return currentAbility(s.engine.state, s.engine.state.instances[s.target.id], s.targetDef, ability, s.engine["deps"].catalog); }
export function probeRaceMark(definition: CardDefinition, counterpart?: CardDefinition) {
 const s = raceSetup(definition.id, undefined, counterpart);
 if (definition.id === "owner:1122" && s.targetDef.printedRace !== "Drakh") { expect(s.engine["eventPlayLegal"](HUMAN, s.subject)).toBe(false); return s; }
 const ambassador = s.engine.state.instances[factionOf(s.engine, HUMAN).ambassadorInstanceId!], ambassadorDestiny = s.engine["markTotal"](ambassador, "destiny"), ambassadorOther = s.engine["markTotal"](ambassador, "shadow") + s.engine["markTotal"](ambassador, "vorlon");
 const shadows = s.engine["markTotal"](s.target, "shadow");
 const before = raceRating(s), doom = s.engine["markTotal"](s.target, "doom"), destiny = s.engine["markTotal"](s.target, "destiny"), hand = Object.values(s.engine.state.instances).filter(card => card.controllerSeat === HUMAN && card.zone === "hand").length;
 beginRace(s);
 if (definition.id === "owner:325") { expect(s.engine["markTotal"](ambassador, "destiny")).toBe(ambassadorDestiny - 2); expect(s.engine["markTotal"](ambassador, "shadow") + s.engine["markTotal"](ambassador, "vorlon")).toBe(ambassadorOther + 2); }
 else if (definition.id === "owner:1539") { expect(s.engine["markTotal"](s.target, "doom")).toBe(doom - 1); expect(s.engine["markTotal"](s.target, "destiny")).toBe(destiny + 1); }
 else if (definition.id === "owner:813") expect(raceRating(s)).toBe(s.target.neutralized ? 0 : before + (s.engine["hostBlocksAbilityIncreases"](s.target) ? 0 : destiny === 1 ? 3 : 5));
 else if (definition.id === "owner:1122") { expect(s.target.chaos).toBe(shadows + 1); expect(Object.values(s.engine.state.instances).filter(card => card.controllerSeat === HUMAN && card.zone === "hand")).toHaveLength(hand); expect(s.engine.state.eventPlays.at(-1)?.irreversibleReason).toBeTruthy(); }
 else {
 const race = s.targetDef.printedRace;
 if (race === (definition.id === "owner:171" ? "Centauri" : "Narn")) expect(raceRating(s)).toBe(before + (s.engine["hostBlocksAbilityIncreases"](s.target) ? 0 : 1));
 if (race === "Human") expect(s.target.attackDamageResistUntilEot).toBe(1);
 if (race === "Minbari") expect(s.engine["markTotal"](s.target, "strife")).toBeGreaterThanOrEqual(1);
 }
 return s;
}
