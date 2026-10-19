import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
export const inspectionIds = ["owner:1577", "owner:1498", "owner:1525", "owner:269", "owner:184"];
export const inspectionCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function inspectionSetup(id: string, counterpart?: CardDefinition) {
  const engine = startAction(), definition = inspectionCard(id), seat = factionOf(engine, HUMAN); seat.influenceRating = 40; seat.appliedInfluence = 0;
  engine.state.preferences[HUMAN].autoDeclineOptional = false;
  const subject = injectCard(engine, HUMAN, definition, "hand");
  const base = catalogMap().get("fixture.human.diplomat")!;
  const payerDef = { ...base, id: "fixture.inspection-payer", identityKey: "inspection-payer", boldTraits: ["Seeress."], printedAbilities: { ...base.printedAbilities, psi: 4 } };
  engine["deps"].catalog.set(payerDef.id, payerDef);
  const payer = injectCard(engine, HUMAN, payerDef, "support"), payer2 = injectCard(engine, HUMAN, payerDef, "support");
  engine.state.instances[seat.ambassadorInstanceId!].marks.vorlon = 1;
  for (const card of Object.values(engine.state.instances)) if (card.ownerSeat === NARN && card.zone === "hand") card.zone = "deck";
  const peerDef = counterpart ?? OWNER_POOL.find(card => card.primaryType === "aftermath")!;
  const peer = injectCard(engine, NARN, peerDef, "hand"), peer2 = injectCard(engine, NARN, peerDef, "hand");
  const deck = Array.from({ length: 12 }, () => injectCard(engine, HUMAN, counterpart ?? base, "deck"));
  engine.state.deckOrder[HUMAN] = deck.map(card => card.id);
  return { engine, definition, subject, payer, payer2, peer, peer2, deck, peerDef };
}
export function beginInspection(s: ReturnType<typeof inspectionSetup>, amount = 4) {
  must(chooseAction(s.engine, HUMAN, "play:" + s.subject.id));
  for (let guard = 0; guard < 5; guard++) {
    const p = s.engine.state.pending;
    if (p?.resume.flow === "target") must(play(s.engine, HUMAN, s.definition.id === "owner:269" ? s.payer.id : factionOf(s.engine, NARN).ambassadorInstanceId!));
    else if (p?.resume.flow === "event-rotation-cost") must(play(s.engine, HUMAN, s.payer.id));
    else if (p?.resume.flow === "variable-influence") must(play(s.engine, HUMAN, String(amount)));
    else break;
  }
}
export function probeInspection(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = inspectionSetup(definition.id, counterpart); beginInspection(s);
  if (definition.id === "owner:1577") {
    if (s.peerDef.primaryType === "aftermath") { expect(s.engine.state.pending?.chooserSeat).toBe(NARN); must(play(s.engine, NARN, s.peer2.id)); expect(s.peer2.zone).toBe("discard"); }
    else expect(s.engine.state.pending?.resume.flow).toBe("hand-inspection");
  } else if (definition.id === "owner:269") {
    expect(s.payer.marks.conspiracy).toBe(1); must(play(s.engine, HUMAN, NARN));
    expect(s.engine.state.pending?.resume.cards).toHaveLength(1);
  } else if (definition.id === "owner:184") {
    expect(s.engine.state.pending?.resume.flow).toBe("drawn-discard"); expect(s.engine.state.deckOrder[HUMAN]).toHaveLength(7);
    must(play(s.engine, HUMAN, s.deck[3].id)); must(play(s.engine, HUMAN, s.deck[1].id)); expect(s.deck[3].zone).toBe("discard"); expect(s.deck[0].zone).toBe("hand");
  } else {
    expect(s.payer.rotated).toBe(true); expect(s.payer2.rotated).toBe(false);
    expect(s.engine.state.pending?.resume.flow).toBe("hand-inspection"); expect(s.engine.state.pending?.resume.cards).toHaveLength(definition.id === "owner:1525" ? 10 : 2);
    const card = definition.id === "owner:1525" ? s.deck[0] : s.peer;
    expect(s.engine.project(HUMAN).cards.some(shown => shown.viewRef === card.id && !shown.hidden)).toBe(true);
  }
  return s;
}
