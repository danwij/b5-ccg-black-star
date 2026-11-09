import type { PublicCard, SeatObservation } from "@b5/rules-api";

export interface MoveCue {
  summary: string;
  actor: string;
  actorSeatId?: string;
  cards: PublicCard[];
}

/** Derive cues exclusively from recipient-authorized events and visible board cards. */
export function moveCues(before: SeatObservation, after: SeatObservation): MoveCue[] {
  const last = before.log.at(-1)?.sequence ?? 0;
  const cards = new Map([...before.cards, ...after.cards].filter(card => !card.hidden && card.name).map(card => [card.viewRef, card]));
  return after.log.filter(event => event.sequence > last).flatMap(event => {
    const chunks: string[] = []; let chunk = "";
    for (const word of event.summary.split(/\s+/)) {
      if (chunk && chunk.length + word.length + 1 > 180) { chunks.push(chunk); chunk = word; }
      else chunk += `${chunk ? " " : ""}${word}`;
    }
    if (chunk) chunks.push(chunk);
    return chunks.map(summary => ({
      summary,
      actorSeatId: event.seatId ?? (typeof event.data?.commandActorSeatId === "string" ? event.data.commandActorSeatId : undefined),
      actor: after.factions.find(seat => seat.seatId === (event.seatId ?? event.data?.commandActorSeatId))?.displayName ?? "Table",
      // Names are a presentation hint, never interpreted as authoritative targeting.
      cards: [...cards.values()].filter(card => event.summary.includes(card.name!))
        .sort((a, b) => event.summary.indexOf(a.name!) - event.summary.indexOf(b.name!)),
    }));
  });
}

export class MovePlayback {
  private latest: SeatObservation | null = null;
  private queue: { observation: SeatObservation; cue: MoveCue }[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  paused = false;
  active = false;
  constructor(private readonly show: (observation: SeatObservation, cue: MoveCue | null) => void) {}

  receive(observation: SeatObservation): void {
    if (!this.latest || this.latest.recipient !== observation.recipient) {
      this.reset(); this.latest = observation; this.show(observation, null); return;
    }
    if (observation.version <= this.latest.version) return;
    // A completed match must be announced even while earlier moves are paused or queued.
    if (observation.status === "finished") {
      this.reset(); this.latest = observation; this.show(observation, null); return;
    }
    const cues = moveCues(this.latest, observation);
    this.latest = observation;
    for (const cue of cues) this.queue.push({ observation, cue });
    if (!this.active) {
      if (this.queue.length) this.next();
      else this.show(observation, null);
    }
  }

  next(): void {
    clearTimeout(this.timer);
    const next = this.queue.shift();
    this.active = Boolean(next);
    if (!next) { this.paused = false; if (this.latest) this.show(this.latest, null); return; }
    this.show(next.observation, next.cue);
    if (!this.paused) this.timer = setTimeout(() => this.next(), Math.max(2800, Math.min(10000, next.cue.summary.length * 55)));
  }

  jumpToLive():void {clearTimeout(this.timer);this.queue=[];this.active=false;this.paused=false;if(this.latest)this.show(this.latest,null);}

  togglePause(): void {
    this.paused = !this.paused;
    clearTimeout(this.timer);
    if (!this.paused && this.active) this.timer = setTimeout(() => this.next(), 2800);
  }

  reset(): void {
    clearTimeout(this.timer); this.queue = []; this.latest = null; this.active = false; this.paused = false;
  }
}
