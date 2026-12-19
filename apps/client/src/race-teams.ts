import type { SeatObservation } from "@b5/rules-api";

/** Race against race. All numbers come from the engine; this file only looks them up. */
export type RaceStanding = NonNullable<SeatObservation["raceTeams"]>[number];

export const raceOf = (o: SeatObservation, seat: string): RaceStanding | undefined =>
  o.raceTeams?.find(race => race.seatIds.includes(seat));

export const partnerOf = (o: SeatObservation, seat = o.recipient): string | undefined =>
  raceOf(o, seat)?.seatIds.find(id => id !== seat);

export const raceTotal = (race: RaceStanding) => `${race.power} / ${race.target}`;

/** Seats grouped by race, in the engine's race order; order inside a race is kept. */
export function byRace<T extends { seatId: string }>(o: SeatObservation, seats: readonly T[]): T[] {
  const rank = (seat: string) => o.raceTeams?.findIndex(race => race.seatIds.includes(seat)) ?? -1;
  return [...seats].sort((a, b) => rank(a.seatId) - rank(b.seatId));
}

/** Adds "your partner's" to a choice whose target is the partner or one of the partner's cards. */
export function markPartnerTargets(o: SeatObservation): SeatObservation {
  const partner = partnerOf(o), decision = o.pending?.decision;
  if (!partner) return o;
  const owned = new Set(o.cards.filter(card => card.controllerSeat === partner).map(card => card.viewRef));
  const theirs = (id: string) => {
    const option = decision?.options.find(entry => entry.id === id);
    const raid = decision?.borderRaidTargets?.[id.replace(/^local:selection:toggle:/, "")];
    return id.split(":").includes(partner) || raid?.targetSeat === partner
      || Boolean(option?.targetRefs?.some(ref => owned.has(ref)));
  };
  const mark = <T extends { id: string; label: string }>(entry: T): T =>
    theirs(entry.id) ? { ...entry, label: `${entry.label} · your partner's` } : entry;
  return {
    ...o,
    legalActions: o.legalActions.map(mark),
    pending: o.pending && decision ? { ...o.pending, decision: { ...decision, options: decision.options.map(mark) } } : o.pending,
  };
}
