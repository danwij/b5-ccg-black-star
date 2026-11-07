import { expect } from "vitest";
import type { CardDefinition } from "@b5/rules-api";
import { currentAbility, spendable } from "../../engine-kernel/src/stats";
import { factionStatSetup, statPeer } from "./faction-stat-fixtures";
import { HUMAN, NARN, must, play, factionOf } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";

export const sponsorActionBehaviors: Record<string, string> = {
  "owner:30": "character.acolyte",
  "owner:37": "event.affirm-alliance",
  "owner:294": "event.crawling-chaos",
  "owner:643": "event.hindsight",
  "owner:1311": "event.seductive-arguments",
};
export const sponsorActionIds = Object.keys(sponsorActionBehaviors);

export function actionSetup(id: string) {
  const s = factionStatSetup(id);
  const catalog = s.engine["deps"].catalog as Map<string, CardDefinition>;
  s.seat.race = id === "owner:30" ? "Minbari" : "Human";
  s.seat.influenceRating = 40;
  s.seat.appliedInfluence = 0;
  s.seat.drakh = id === "owner:294";
  catalog.set(id, { ...s.definition, behaviorRefsByRuleset: { "published-original-v1": sponsorActionBehaviors[id] } });
  for (const card of Object.values(s.engine.state.instances)) {
    if (card.controllerSeat === HUMAN && card.zone === "innerCircle" && card.id !== s.sponsor.id) card.rotated = true;
  }
  s.sponsor.rotated = false;
  s.sponsor.neutralized = false;
  s.sponsor.normalDamage = 0;
  return Object.assign(s, { catalog });
}
export type ActionSetup = ReturnType<typeof actionSetup>;

export function addCharacter(s: ActionSetup, race: string, zone: "hand" | "support" | "innerCircle" = "hand", cost = 6) {
  const def: CardDefinition = {
    ...s.catalog.get("fixture.human.diplomat")!,
    id: `fixture-sponsor-action-${s.engine.state.nextSerial}`,
    name: `${race} recruit`,
    identityKey: `fixture-sponsor-action-${s.engine.state.nextSerial}`,
    identityClass: "multiple",
    personalityKey: null,
    printedCost: cost,
    printedRace: race,
    raceRestricted: race !== "Neutral",
    printedMarks: {},
    boldTraits: [],
    behaviorRefsByRuleset: {},
    primaryType: "character",
    printedAbilities: { diplomacy: 2, intrigue: 2, leadership: 1, psi: 0 },
  };
  s.catalog.set(def.id, def);
  const card = injectCard(s.engine, HUMAN, def, zone);
  card.faceDown = zone === "hand";
  return card;
}

export function pending(s: ActionSetup) {
  const choice = s.engine.state.pending;
  if (!choice || choice.resume.flow === "action") return undefined;
  return choice;
}

export function answer(s: ActionSetup, option: string) {
  const choice = s.engine.state.pending;
  if (!choice) throw new Error("No pending choice.");
  const result = play(s.engine, choice.chooserSeat, option);
  if (!result.ok) throw new Error(`${choice.resume.flow}: ${option}: ${result.error?.message}`);
  return result;
}

export function sponsorThrough(s: ActionSetup, targetId: string, acolyte: "use" | "decline" = "decline", discardId?: string) {
  let result = chooseAction(s.engine, HUMAN, `sponsor:${targetId}`);
  if (!result.ok) return result;
  for (let step = 0; step < 6; step += 1) {
    const choice = pending(s);
    if (!choice) break;
    const flow = String(choice.resume.flow);
    const option = flow === "sponsor-pick" ? s.sponsor.id : flow === "acolyte-use" ? (acolyte === "use" ? s.subject.id : "decline") : flow === "acolyte-discard" ? discardId! : choice.options[0].id;
    result = play(s.engine, HUMAN, option);
    if (!result.ok) return result;
  }
  return result;
}

export function playEvent(s: ActionSetup) {
  return chooseAction(s.engine, HUMAN, `play:${s.subject.id}`);
}

export function diplomacyDiscount(s: ActionSetup) {
  return Math.ceil(currentAbility(s.engine.state, s.sponsor, s.catalog.get(s.sponsor.definitionId)!, "diplomacy", s.catalog) / 2);
}

export function probeSponsorAction(definition: CardDefinition, peer?: CardDefinition) {
  const s = actionSetup(definition.id);
  expect(s.catalog.get(definition.id)!.behaviorRefsByRuleset["published-original-v1"]).toBe(sponsorActionBehaviors[definition.id]);
  if (definition.id === "owner:30") {
    s.subject.zone = "support";
    s.subject.faceDown = false;
    const target = addCharacter(s, "Minbari", "hand", 4);
    const extra = addCharacter(s, "Human", "hand", 1);
    must(sponsorThrough(s, target.id, "use", extra.id));
    expect(target.zone).toBe("support");
    expect(s.subject.rotated).toBe(true);
    expect(extra.zone).toBe("discard");
  } else if (definition.id === "owner:37" || definition.id === "owner:1311") {
    const target = addCharacter(s, definition.id === "owner:1311" ? "Narn" : "Human", "hand", 4);
    must(playEvent(s));
    if (pending(s)?.resume.flow === "sponsor-action-target") answer(s, `sponsor:${target.id}`);
    while (pending(s)?.resume.flow === "acolyte-use") answer(s, "decline");
    expect(s.engine.state.instances[target.id].zone).toBe("support");
    expect(s.subject.zone).toBe("discard");
  } else if (definition.id === "owner:294") {
    const holder = statPeer(s, "Human", "character", 1, HUMAN);
    holder.chaos = 1;
    must(playEvent(s));
    if (pending(s)?.resume.flow === "chaos-count") answer(s, "1");
    if (pending(s)?.resume.flow === "chaos-draw") answer(s, "decline");
    expect(holder.chaos).toBe(0);
    expect(s.engine["nextSponsorDiscount"](HUMAN)).toBe(2);
  } else {
    s.sponsor.rotated = true;
    s.sponsor.rotationPurpose = { turn: s.engine.state.turn, action: "sponsor" };
    const support = addCharacter(s, "Human", "support", 3);
    must(playEvent(s));
    expect(s.sponsor.rotated).toBe(false);
    expect(s.engine["supportingSponsorsActive"](HUMAN)).toBe(true);
    expect(s.engine["legalSponsors"](s.seat, "build").some(card => card.id === support.id)).toBe(false);
    expect(s.engine["legalSponsors"](s.seat, "sponsor").some(card => card.id === support.id)).toBe(true);
  }
  if (peer?.primaryType === "character") {
    const card = injectCard(s.engine, NARN, peer, "support");
    expect(card.zone).toBe("support");
    expect(spendable(factionOf(s.engine, HUMAN))).toBeGreaterThanOrEqual(0);
  }
  return s;
}

export { HUMAN, NARN, must, play, chooseAction, factionOf, statPeer };
