import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
export const handPressureIds = ["owner:634", "owner:834", "owner:1592", "owner:1217", "owner:1415"];
export const handPressureCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export const pressureTypes: Record<string, string> = { "owner:634": "group", "owner:834": "fleet", "owner:1592": "character", "owner:1217": "event", "owner:1415": "enhancement" };
export function handPressureSetup(id: string, counterpart?: CardDefinition) {
  const engine = startAction(); const definition = handPressureCard(id); const actor = factionOf(engine, HUMAN); actor.influenceRating = 40; actor.appliedInfluence = 0;
  const ambassador = engine.state.instances[actor.ambassadorInstanceId!]; ambassador.marks = { shadow: 1, vorlon: 1 };
  const subject = injectCard(engine, HUMAN, definition, "hand");
  for (const card of Object.values(engine.state.instances)) if (card.ownerSeat === NARN && card.zone === "hand") card.zone = "deck";
  const type = pressureTypes[id]; const peerDef = counterpart ?? OWNER_POOL.find(card => card.primaryType === type && card.id !== id)!;
  const peer = injectCard(engine, NARN, peerDef, "hand"); const peer2 = injectCard(engine, NARN, peerDef, "hand");
  const otherDef = OWNER_POOL.find(card => card.primaryType === "location")!; const other = injectCard(engine, NARN, otherDef, "hand");
  return { engine, definition, subject, peer, peer2, peerDef, other, otherDef };
}
export function beginPressure(s: ReturnType<typeof handPressureSetup>, paid = s.definition.id === "owner:1217" ? 3 : 5, targetSeat = NARN) {
  must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id));
  if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, HUMAN, factionOf(s.engine, targetSeat).ambassadorInstanceId!));
  if (s.engine.state.pending?.resume.flow === "variable-influence") must(play(s.engine, HUMAN, String(paid)));
}
export function finishPressure(s: ReturnType<typeof handPressureSetup>) {
  for (let guard = 0; guard < 20 && s.engine.state.pending; guard++) {
    const pending = s.engine.state.pending;
    if (pending.resume.flow === "typed-hand-discard") must(play(s.engine, pending.chooserSeat, pending.options[0].id));
    else if (pending.resume.flow === "hand-inspection") must(play(s.engine, pending.chooserSeat, "done"));
    else break;
  }
}
export function probeHandPressure(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = handPressureSetup(definition.id, counterpart); const matches = s.peerDef.primaryType === pressureTypes[definition.id]; beginPressure(s);
  if (matches) {
    expect(s.engine.state.pending?.chooserSeat).toBe(NARN); expect(s.engine.state.pending?.resume.flow).toBe("typed-hand-discard");
    must(play(s.engine, NARN, s.peer2.id)); expect(s.peer2.zone).toBe("discard"); expect(s.peer.zone).toBe("hand");
    expect(s.engine.state.eventPlays.at(-1)?.irreversibleReason).toBeUndefined();
  } else { expect(s.engine.state.pending?.resume.flow).toBe("hand-inspection"); expect(s.engine.project(HUMAN).cards.some(card => card.viewRef === s.peer.id && !card.hidden)).toBe(true); finishPressure(s); }
  expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(definition.id === "owner:1217" ? 3 : definition.id === "owner:1415" ? 5 : definition.printedCost!);
  return s;
}
