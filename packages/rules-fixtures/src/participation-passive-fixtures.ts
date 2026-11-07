import { expect } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import { catalogMap, OWNER_POOL, starterDeck } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { powerOf } from "../../engine-kernel/src/stats";
import type { CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play, newEngine, command, cards } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { characterCountSetup } from "./character-count-fixtures";

export const participationPassiveIds = ["owner:128", "owner:1526", "owner:1460", "owner:923", "owner:1608"];
export const participationCard = (id: string) => OWNER_POOL.find((card) => card.id === id)!;
export function participationSetup(id: string) {
  if (id !== "owner:128") return characterCountSetup(participationCard(id));
  const engine = newEngine();
  for (const seat of [HUMAN, NARN]) {
    must(command(engine, seat, "acknowledge"));
    const deck = starterDeck(seat === HUMAN ? "Human" : "Narn");
    if (seat === HUMAN) deck.cards = deck.cards.map((entry) => ({ ...entry, definitionId: entry.definitionId === "fixture.human.ambassador" ? id : entry.definitionId }));
    must(command(engine, seat, "submitDeck", { deck }));
  }
  for (const seat of [HUMAN, NARN]) {
    const prefix = seat === HUMAN ? "human" : "narn";
    const ambassador = cards(engine.state, seat, seat === HUMAN ? id : "fixture.narn.ambassador")[0];
    const otherIds = [`fixture.${prefix}.diplomat`, `fixture.${prefix}.cruiser`, "fixture.event.gain-one"].map((name) => cards(engine.state, seat, name)[0].id);
    must(command(engine, seat, "selectOpening", { ambassadorId: ambassador.id, otherIds }));
    must(command(engine, seat, "setPreference", { autoDeclineOptional: true }));
  }
  while (engine.state.pending?.kind === "declare") must(play(engine, engine.state.pending.chooserSeat, "decline"));
  factionOf(engine, HUMAN).influenceRating = 50;
  const subject = cards(engine.state, HUMAN, id)[0];
  return { engine, subject, sponsor: subject, definition: participationCard(id) };
}
export function initiatePsi(s: ReturnType<typeof participationSetup>, actor = HUMAN) {
  const card = injectCard(s.engine, actor, catalogMap().get("fixture.conflict.psi")!, "hand");
  for (const seat of s.engine.state.factions) seat.conflictDeclared = false;
  s.engine.state.phase = "conflict"; s.engine.state.cursor = s.engine.state.initiative.indexOf(actor);
  s.engine.state.pending = { decisionId: `declare-test-${s.engine.state.nextSerial++}`, chooserSeat: actor, kind: "declare", optional: false,
    visibility: "public", prompt: "Declare", publicPrompt: "Declare", options: [{ id: `declare:${card.id}`, label: "Declare Psi" }], min: 1, max: 1, resume: { flow: "declare" } };
  must(play(s.engine, actor, `declare:${card.id}`));
  for (let i = 0; i < 10 && s.engine.state.pending?.kind === "declare"; i++) must(play(s.engine, s.engine.state.pending.chooserSeat, "decline"));
  return s.engine.state.conflicts.find((entry) => entry.cardInstanceId === card.id)!;
}
export function probeParticipationPassive(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = participationSetup(definition.id);
  if (definition.id === "owner:128" || definition.id === "owner:1526") {
    const fleet = definition.id === "owner:1526";
    if (counterpart?.id === definition.id) {
      const conflict = conflictFor(s.engine, s.subject.id, "diplomacy");
      expect(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`).ok).toBe(false);
      return s;
    }
    const peer = injectCard(s.engine, NARN, counterpart ?? catalogMap().get(fleet ? "fixture.narn.cruiser" : "fixture.narn.diplomat")!, "support");
    const conflict = conflictFor(s.engine, peer.id, fleet ? "military" : "diplomacy"); conflict.initiatorSeat = HUMAN;
    conflict.commitments[0].role = "support";
    must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`));
    expect(s.subject.rotated).toBe(true);
  } else if (definition.id === "owner:1460") {
    if (counterpart?.primaryType === "conflict") {
      const card = injectCard(s.engine, HUMAN, counterpart, "support");
      const behavior = getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"]);
      const conflict = conflictFor(s.engine, s.subject.id);
      conflict.type = behavior?.conflict?.conflictType ?? "diplomacy";
      conflict.cardInstanceId = card.id; conflict.behaviorId = behavior!.id; conflict.commitments = [];
      (s.engine as unknown as { applyInitiationSupport(entry: typeof conflict): void }).applyInitiationSupport(conflict);
      expect(conflict.initiationAutomaticSupport).toBe(conflict.type === "psi" ? 1 : 0);
      return s;
    }
    if (counterpart) injectCard(s.engine, HUMAN, counterpart, "support");
    const conflict = initiatePsi(s);
    expect(conflict.initiationAutomaticSupport).toBe(counterpart?.id === definition.id ? 2 : 1);
    (s.engine as unknown as { scoreConflict(entry: typeof conflict): void }).scoreConflict(conflict);
    expect(conflict.support).toBe(counterpart?.id === definition.id ? 2 : 1); expect(conflict.commitments).toHaveLength(0);
  } else if (definition.id === "owner:923") {
    const peerDef = counterpart ?? catalogMap().get("fixture.centauri.diplomat")!;
    const peer = injectCard(s.engine, NARN, peerDef, "support");
    peer.printedDelta.intrigue = 3;
    const base = (peerDef.printedAbilities.intrigue ?? 0) + 3;
    expect(currentAbility(s.engine.state, peer, peerDef, "intrigue", catalogMap())).toBe(base - (peerDef.printedRace === "Centauri" ? 1 : 0));
    s.subject.rotated = true;
    expect(currentAbility(s.engine.state, peer, peerDef, "intrigue", catalogMap())).toBe(base);
  } else {
    const seat = factionOf(s.engine, HUMAN); seat.race = "Centauri";
    const peer = counterpart?.id === definition.id ? s.subject : injectCard(s.engine, HUMAN, counterpart ?? catalogMap().get("fixture.human.diplomat")!, "support"); peer.marks.shadow = 6;
    expect(powerOf(seat, s.engine.state, catalogMap())).toBe(48);
    peer.zone = "discard"; expect(powerOf(seat, s.engine.state, catalogMap())).toBe(50);
  }
  return s;
}
