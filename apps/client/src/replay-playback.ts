import type { ReplayFrame } from "@b5/protocol";

/** Playback has no command sender or mutable engine. Even manual steps respect the dwell time. */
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
  pause(): void { this.paused = true; this.generation++; }
  play(): void { if (!this.ended) { this.paused = false; this.nextAt = this.now() + 2000; } }
  async advance(manual = false): Promise<void> {
    if (this.busy || this.ended || (!manual && this.paused) || this.now() < this.nextAt) return;
    this.busy = true;
    const generation = this.generation;
    try {
      const next = await this.load(this.frame.sequence);
      if (generation !== this.generation || !next) return;
      if (next.sequence !== this.frame.sequence + 1) throw new Error("Replay contains a missing action.");
      this.frame = next;
      if (this.ended) this.pause();
      await this.present(next);
      this.nextAt = this.now() + 2000;
    } finally { this.busy = false; }
  }
}
