import type { ReplayFrame } from "@b5/protocol";

const VISIBLE_ZONES = new Set(["hand", "innerCircle", "support", "agenda"]);

/** First frame that already shows the dealt table. Setup stays on the timeline. */
export function openingSequence(frames: readonly ReplayFrame[]): number {
  const playing = frames.find(frame => frame.observation?.status === "playing");
  if (playing) return playing.sequence;
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const frame = frames[index];
    if (frame && visibleBoard(frame)) return frame.sequence;
  }
  return frames[0]?.sequence ?? 0;
}

function visibleBoard(frame: ReplayFrame): boolean {
  const observation = frame.observation;
  if (!observation) return false;
  return [...(observation.hand ?? []), ...(observation.cards ?? [])].some(card => VISIBLE_ZONES.has(card.zone));
}

/** Small window of fetched frames. Playback never downloads a whole match. */
export class ReplayFrameCache {
  private readonly frames = new Map<number, ReplayFrame>();
  constructor(private readonly limit = 48) {}
  get(sequence: number): ReplayFrame | undefined {
    const frame = this.frames.get(sequence);
    if (!frame) return undefined;
    this.frames.delete(sequence);
    this.frames.set(sequence, frame);
    return frame;
  }
  put(frame: ReplayFrame): void {
    this.frames.delete(frame.sequence);
    this.frames.set(frame.sequence, frame);
    while (this.frames.size > this.limit) {
      const oldest = this.frames.keys().next().value;
      if (oldest === undefined) break;
      this.frames.delete(oldest);
    }
  }
  clear(): void { this.frames.clear(); }
}

/** Playback has no command sender or mutable engine. Automatic play waits; scrubbing does not. */
export class ReplayPlayback {
  paused = true;
  busy = false;
  private nextAt = 0;
  private generation = 0;
  constructor(public frame: ReplayFrame, readonly lastSequence: number,
    private readonly load: (after: number) => Promise<ReplayFrame | undefined>,
    private readonly present: (frame: ReplayFrame) => Promise<void>,
    private readonly now = () => performance.now()) {
    this.nextAt = now() + 2000;
  }
  get ended(): boolean { return this.frame.sequence >= this.lastSequence; }
  pause(): void { this.paused = true; this.generation += 1; this.busy = false; }
  play(): void { if (!this.ended) { this.paused = false; this.nextAt = this.now() + 2000; } }
  async advance(manual = false): Promise<void> {
    if (this.busy || this.ended || (!manual && (this.paused || this.now() < this.nextAt))) return;
    this.busy = true;
    const generation = this.generation;
    try {
      const next = await this.load(this.frame.sequence);
      if (generation !== this.generation || !next) return;
      if (next.sequence !== this.frame.sequence + 1) throw new Error("Replay contains a missing action.");
      this.frame = next;
      if (this.ended) this.paused = true;
      await this.present(next);
      if (generation === this.generation) this.nextAt = this.now() + 2000;
    } finally { if (generation === this.generation) this.busy = false; }
  }
  /** Jump to one recorded action. Does not wait out the play timer, and a newer scrub wins. */
  async seek(sequence: number): Promise<void> {
    const target = Math.max(0, Math.min(this.lastSequence, Math.trunc(sequence)));
    this.pause();
    const generation = this.generation;
    this.busy = true;
    try {
      if (target === this.frame.sequence) {
        if (generation !== this.generation) return;
        await this.present(this.frame);
        return;
      }
      const next = await this.load(target - 1);
      if (generation !== this.generation || !next) return;
      if (next.sequence !== target) throw new Error("Replay contains a missing action.");
      this.frame = next;
      if (this.ended) this.paused = true;
      await this.present(next);
    } finally { if (generation === this.generation) this.busy = false; }
  }
}
