import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { powerOf } from "../../engine-kernel/src/stats";
import { HUMAN, factionOf, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
export const agendaEconomyIds = ["owner:176", "owner:861", "owner:902", "owner:951", "owner:1430"];
export const agendaCard = (id: string) => OWNER_POOL.find(card => card.id === id)!;
export function agendaSetup(id: string) {
  const engine = startAction(), seat = factionOf(engine, HUMAN); seat.influenceRating = 50; seat.appliedInfluence = 0;
  for (const card of Object.values(engine.state.instances)) if (card.controllerSeat === HUMAN && card.zone === "agenda") engine["removeInstance"](card, "discard");
  const sponsor = engine.state.instances[seat.ambassadorInstanceId!]; sponsor.rotated = false;
  const definition = agendaCard(id), subject = injectCard(engine, HUMAN, definition, "hand"); subject.marks = {};
  return { engine, seat, sponsor, definition, subject };
}
export function sponsorAgenda(s: ReturnType<typeof agendaSetup>) {
  must(chooseAction(s.engine, HUMAN, "sponsor:" + s.subject.id));
  if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
  expect(s.engine.state.instances[s.subject.id].zone).toBe("agenda");
}
export function agendaPeer(s: ReturnType<typeof agendaSetup>, ability = 6, cost = 6) {
  const def: CardDefinition = { ...catalogMap().get("fixture.human.diplomat")!, id: "fixture.agenda-peer-" + s.engine.state.nextSerial, identityKey: "fixture.agenda-peer-" + s.engine.state.nextSerial, personalityKey: "fixture.agenda-peer-" + s.engine.state.nextSerial, printedCost: cost, printedAbilities: { diplomacy: ability, intrigue: 0, psi: 0, leadership: 0 } };
  s.engine["deps"].catalog.set(def.id, def); return injectCard(s.engine, HUMAN, def, "support");
}
export function agendaPower(s: ReturnType<typeof agendaSetup>) { return powerOf(factionOf(s.engine, HUMAN), s.engine.state, s.engine["deps"].catalog); }
export function probeAgendaEconomy(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = agendaSetup(definition.id); sponsorAgenda(s);
  const peer = agendaPeer(s), peerDef = s.engine["deps"].catalog.get(peer.definitionId)!;
  if (definition.id === "owner:176") { s.sponsor.rotated = true; peer.zone = "hand"; must(chooseAction(s.engine, HUMAN, "sponsor:" + peer.id)); expect(peer.zone).toBe("support"); expect(s.sponsor.rotated).toBe(true); }
  else if (definition.id === "owner:861") {
    const hand = counterpart ? injectCard(s.engine, HUMAN, counterpart, "hand") : peer; hand.zone = "hand";
    const top = injectCard(s.engine, HUMAN, catalogMap().get("fixture.event.gain-one")!, "deck"); s.engine.state.deckOrder[HUMAN] = [top.id];
    must(chooseAction(s.engine, HUMAN, "activate:" + s.subject.id)); expect(s.engine.state.pending?.visibility).toBe("chooser"); must(play(s.engine, HUMAN, hand.id)); expect(hand.zone).toBe("deck"); expect(top.zone).toBe("hand"); expect(s.engine.state.deckOrder[HUMAN]).toEqual([hand.id]); expect(s.subject.rotated).toBe(true);
  } else if (definition.id === "owner:902") {
    const fleet = counterpart?.primaryType === "fleet" ? counterpart : [...catalogMap().values()].find(card => card.primaryType === "fleet" && card.printedRace === "Human" && card.printedCost !== null)!;
    s.subject.suppressed = true; const baseline = s.engine["sponsorCost"](s.seat, fleet); s.subject.suppressed = false;
    const cost = s.engine["sponsorCost"](s.seat, fleet); expect(cost).toEqual(typeof baseline === "number" ? Math.max(0, baseline - 4) : baseline);
    const existing = injectCard(s.engine, HUMAN, fleet, "support"); expect(s.engine["sponsorCost"](s.seat, fleet)).toEqual(baseline); existing.zone = "discard";
  } else if (definition.id === "owner:951") {
    s.subject.suppressed = true; const baseline = s.engine["promotionCost"](s.seat, peer); s.subject.suppressed = false; expect(s.engine["promotionCost"](s.seat, peer)).toBe(Math.max(0, baseline - 2));
  } else { const before = agendaPower(s); peer.rotated = true; expect(agendaPower(s)).toBe(before - 1); peer.rotated = false; expect(s.engine["sponsorCost"](s.seat, peerDef)).toBe(4); }
  // Every sampled character/fleet is evaluated by the same live economy hooks; wrong types get no discount.
  if (counterpart && definition.id !== "owner:861") {
    s.subject.suppressed = true; const baseline = s.engine["sponsorCost"](s.seat, counterpart); s.subject.suppressed = false;
    const cost = s.engine["sponsorCost"](s.seat, counterpart);
    const discount = definition.id === "owner:902" && counterpart.primaryType === "fleet" ? 4 : definition.id === "owner:951" && counterpart.primaryType === "character" ? 2 : definition.id === "owner:1430" && counterpart.primaryType === "character" && Object.values(counterpart.printedAbilities).some(value => value >= 6) ? 2 : 0;
    expect(cost).toEqual(typeof baseline === "number" ? Math.max(0, baseline - discount) : baseline);
  }
  return s;
}
