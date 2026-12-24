import type { SeatObservation } from "@b5/rules-api";

export type MusicLevel = 0 | 1 | 2;
export const MUSIC_LEVEL_NAMES = ["Calm", "Contested", "Attack"] as const;

/** Scores a player can choose in settings; the first is the default. Each is three loops played in step: calm, contested and attack. */
export const MUSIC_SCORES = ["Long Watch", "Cold Horizon", "Night Transmission"] as const;
export type MusicScore = (typeof MUSIC_SCORES)[number];
const SCORE_FILES: Record<MusicScore, string> = { "Long Watch": "long-watch", "Cold Horizon": "cold-horizon", "Night Transmission": "night-transmission-quick-orbit" };
/** Every match plays this darker score from the start of the Shadow War, whichever score the player chose. It is not a choice in settings. */
const SHADOW_WAR_FILES = "shadowfall";
const MUSIC_SCORE_KEY = "b5.music.score.v1";

function loadScore(): MusicScore {
  try {
    const saved = localStorage.getItem(MUSIC_SCORE_KEY);
    return MUSIC_SCORES.find(value => value === saved) ?? MUSIC_SCORES[0];
  } catch { return MUSIC_SCORES[0]; }
}

const beatSeconds = 60 / 96;
const attackHoldMs = 8 * beatSeconds * 1000;

/** Briefly score an attack even if all its damage resolved between two snapshots. */
export class MatchMusicCue {
  private previousCount?: number;
  private tail?: ReturnType<typeof setTimeout>;
  private sustained: MusicLevel = 0;

  constructor(private readonly play: (level: MusicLevel | null) => void, private readonly shadowWar: (started: boolean) => void = () => {}) {}

  update(view: SeatObservation): void {
    if (view.status !== "playing") { this.stop(); return; }
    this.shadowWar(view.globals.shadowWar);
    const count = view.attacks?.count ?? 0;
    const newAttack = this.previousCount !== undefined && count > this.previousCount;
    this.previousCount = count;
    this.sustained = view.attacks?.active ? 2 : view.conflicts.some(conflict => {
      const standing = conflict.briefing?.standing;
      return conflict.status === "initiated" && !conflict.faceDown && standing && !standing.concealed && standing.contested;
    }) ? 1 : 0;
    if (newAttack) {
      clearTimeout(this.tail);
      this.tail = setTimeout(() => { this.tail = undefined; this.play(this.sustained); }, attackHoldMs);
    }
    this.play(this.tail ? 2 : this.sustained);
  }

  stop(): void {
    clearTimeout(this.tail);
    this.tail = undefined;
    this.previousCount = undefined;
    this.play(null);
    this.shadowWar(false);
  }
}

export class MatchMusic {
  private context?: AudioContext;
  private loading?: AbortController;
  private voices: { source: AudioBufferSourceNode; gain: GainNode }[] = [];
  private level: MusicLevel | null = null;
  private foreground = true;
  private loopStart = 0;
  private releaseAccent?: () => void;
  score = loadScore();
  private shadowWar = false;

  private get files(): string { return this.shadowWar ? SHADOW_WAR_FILES : SCORE_FILES[this.score]; }

  /** A match that is playing carries on in the score the change leads to. */
  private change(update: () => void): void {
    const level = this.level, before = this.files;
    update();
    if (level === null || this.files === before) return;
    this.setLevel(null);
    this.setLevel(level);
  }

  /** Changes to the next score and remembers it. */
  nextScore(): void {
    this.change(() => { this.score = MUSIC_SCORES[(MUSIC_SCORES.indexOf(this.score) + 1) % MUSIC_SCORES.length]; });
    try { localStorage.setItem(MUSIC_SCORE_KEY, this.score); } catch { /* The current visit still keeps the choice. */ }
  }

  setShadowWar(started: boolean): void { this.change(() => { this.shadowWar = started; }); }

  /** Resume in the original user gesture, even when the server opens the match later. */
  unlock(): void {
    if (!this.foreground || typeof AudioContext === "undefined") return;
    this.context ??= new AudioContext({ sampleRate: 24000 });
    if (this.context.state !== "running") void this.context.resume().catch(() => {});
    this.start();
  }

  setForeground(foreground: boolean): void {
    if (this.foreground === foreground) return;
    this.foreground = foreground;
    if (!foreground) this.releaseAccent?.();
    this.applyLevel();
    if (foreground && this.context && this.level !== null) this.unlock();
  }

  setLevel(level: MusicLevel | null): void {
    if (level !== 2) this.releaseAccent?.();
    if (level === null) {
      this.level = null;
      this.loading?.abort();
      this.loading = undefined;
      for (const { source, gain } of this.voices) {
        const now = gain.context.currentTime;
        gain.gain.setTargetAtTime(0, now, .035);
        source.stop(now + .20);
        source.onended = () => { source.disconnect(); gain.disconnect(); };
      }
      this.voices = [];
      return;
    }
    if (level !== this.level) {
      const fromContested = this.level === 1;
      this.level = level;
      this.applyLevel();
      const attack = this.voices[2];
      if (this.foreground && fromContested && level === 2 && attack && this.context?.state === "running") {
        this.playAttackAccent(this.context, attack.gain);
      }
    }
    this.start();
  }

  private playAttackAccent(context: AudioContext, attackGain: GainNode): void {
    const now = context.currentTime;
    const voice = context.createOscillator(), envelope = context.createGain();
    // A rounded low D with upper harmonics that also carry on small speakers.
    const harmonics = new Float32Array([0, .62, .30, .32, .15, .08]);
    voice.setPeriodicWave(context.createPeriodicWave(new Float32Array(harmonics.length), harmonics, { disableNormalization: true }));
    voice.frequency.setValueAtTime(88, now);
    voice.frequency.exponentialRampToValueAtTime(73.42, now + .115);
    envelope.gain.setValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(.23, now + .05);
    envelope.gain.exponentialRampToValueAtTime(.14, now + .19);
    // The kick lands immediately. Its quieter replies join the loop's beat, even on a mid-bar entry.
    const firstBeat = this.loopStart + Math.ceil((now + .48 - this.loopStart) / beatSeconds) * beatSeconds;
    envelope.gain.exponentialRampToValueAtTime(.0001, Math.min(now + .72, firstBeat));
    const peaks = [.15, .11, .14, .10, .115, .075, .045];
    for (const [index, peak] of peaks.entries()) {
      const at = firstBeat + index * beatSeconds;
      envelope.gain.setValueAtTime(.0001, at);
      envelope.gain.linearRampToValueAtTime(peak, at + .055);
      envelope.gain.exponentialRampToValueAtTime(peak * .48, at + .21);
      envelope.gain.exponentialRampToValueAtTime(.0001, at + .45);
    }
    const release = context.createGain();
    voice.connect(envelope).connect(release).connect(attackGain);
    const releaseAccent = () => {
      release.gain.setTargetAtTime(0, context.currentTime, .035);
      voice.stop(context.currentTime + .20);
      this.releaseAccent = undefined;
    };
    this.releaseAccent = releaseAccent;
    voice.onended = () => {
      if (this.releaseAccent === releaseAccent) this.releaseAccent = undefined;
      voice.disconnect(); envelope.disconnect(); release.disconnect();
    };
    voice.start(now);
    voice.stop(firstBeat + (peaks.length - 1) * beatSeconds + .46);
  }

  private applyLevel(): void {
    this.voices.forEach(({ gain }, index) => {
      // All mixes share the same foundation. Complementary gains preserve its level,
      // and a new target starts from the current gain even halfway through a switch.
      gain.gain.setTargetAtTime(this.foreground && index === this.level ? 1 : 0, gain.context.currentTime, .065);
    });
  }

  private start(): void {
    if (!this.foreground || !this.context || this.level === null || this.loading || this.voices.length) return;
    const request = new AbortController();
    this.loading = request;
    void this.load(this.context, request).catch(error => {
      if (!request.signal.aborted) console.warn("Match music could not load", error);
    }).finally(() => { if (this.loading === request) this.loading = undefined; });
  }

  private async load(context: AudioContext, request: AbortController): Promise<void> {
    const buffers = await Promise.all(["", "-contested", "-attack"].map(async suffix => {
      const response = await fetch(`/audio/${this.files}${suffix}.ogg`, { signal: request.signal });
      if (!response.ok) throw new Error(`Music download failed (${response.status})`);
      return context.decodeAudioData(await response.arrayBuffer());
    }));
    if (request.signal.aborted || this.level === null) return;
    const start = context.currentTime + .03;
    this.loopStart = start;
    this.voices = buffers.map(buffer => {
      const source = context.createBufferSource(), gain = context.createGain();
      source.buffer = buffer;
      source.loop = true;
      source.loopEnd = buffer.duration;
      gain.gain.value = 0;
      source.connect(gain).connect(context.destination);
      source.start(start);
      return { source, gain };
    });
    this.applyLevel();
  }
}
