import { afterEach, expect, it, vi } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { MatchMusic, MatchMusicCue } from "./match-music";

function board(contested = false, count = 0, active = false): SeatObservation {
  return { status: "playing", attacks: { count, active }, conflicts: [
    { status: "initiated", briefing: { standing: { contested, concealed: false } } },
  ] } as SeatObservation;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mockAudio() {
  const node = () => ({
    connect: vi.fn((next: unknown) => next), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(),
  });
  const param = () => ({
    setValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(),
  });
  const gains = vi.fn(() => ({ ...node(), gain: param(), context: { currentTime: 10 } }));
  const oscillators = vi.fn(() => ({ ...node(), frequency: param(), setPeriodicWave: vi.fn() }));
  const sources = vi.fn(node);
  const durations = [240, 120, 120];
  vi.stubGlobal("AudioContext", class {
    state = "running";
    currentTime = 10;
    createGain = gains;
    createOscillator = oscillators;
    createBufferSource = sources;
    createPeriodicWave = vi.fn();
    decodeAudioData = async () => ({ duration: durations.shift() });
  });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })));
  return { gains, oscillators, sources };
}

it("accents each contested-to-attack edge once through the crossfaded attack gain", async () => {
  const { gains, oscillators, sources } = mockAudio();
  const music = new MatchMusic();
  music.unlock();
  music.setLevel(0);
  await vi.waitFor(() => expect(sources).toHaveBeenCalledTimes(3));
  expect(sources.mock.results.map(({ value }) => Reflect.get(value, "loopEnd"))).toEqual([240, 120, 120]);
  music.setLevel(2);
  expect(oscillators).not.toHaveBeenCalled();
  music.setLevel(1);
  music.setLevel(2);
  music.setLevel(2);
  expect(oscillators).toHaveBeenCalledTimes(1);
  const attackGain = gains.mock.results[2].value, envelope = gains.mock.results[3].value;
  const release = gains.mock.results[4].value, voice = oscillators.mock.results[0].value;
  expect(envelope.connect).toHaveBeenCalledWith(release);
  expect(release.connect).toHaveBeenCalledWith(attackGain);
  expect(voice.start).toHaveBeenCalledWith(10);
  const rises = envelope.gain.linearRampToValueAtTime.mock.calls;
  expect(rises).toHaveLength(8);
  expect(rises[1][1]).toBeCloseTo(10.03 + .625 + .055);
  expect(rises[7][1] - rises[1][1]).toBeCloseTo(6 * .625);
  expect(rises[7][0]).toBeLessThan(rises[1][0]);
  music.setLevel(1);
  expect(release.gain.setTargetAtTime).toHaveBeenCalledWith(0, 10, .035);
  expect(voice.stop).toHaveBeenLastCalledWith(10.20);
  music.setLevel(2);
  expect(oscillators).toHaveBeenCalledTimes(2);
  music.setLevel(null);
});

it("silences background playback and restores the current cue when the game regains focus", async () => {
  const { gains, oscillators, sources } = mockAudio();
  const music = new MatchMusic();
  music.unlock();
  music.setForeground(false);
  music.setLevel(0);
  expect(fetch).not.toHaveBeenCalled();
  music.setForeground(true);
  await vi.waitFor(() => expect(sources).toHaveBeenCalledTimes(3));
  const trackTargets = () => gains.mock.results.slice(0, 3).map(({ value }) =>
    value.gain.setTargetAtTime.mock.lastCall?.[0]);
  expect(trackTargets()).toEqual([1, 0, 0]);

  music.setForeground(false);
  music.setLevel(1);
  music.setLevel(2);
  expect(trackTargets()).toEqual([0, 0, 0]);
  music.setForeground(true);
  expect(trackTargets()).toEqual([0, 0, 1]);
  expect(oscillators).not.toHaveBeenCalled();
  expect(sources).toHaveBeenCalledTimes(3);

  music.setForeground(false);
  music.setLevel(null);
  music.setForeground(true);
  expect(trackTargets()).toEqual([0, 0, 0]);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("follows the displayed fight and returns to the latest standing after a fast attack", () => {
  vi.useFakeTimers();
  const play = vi.fn(), cue = new MatchMusicCue(play);
  cue.update(board(false, 8)); // Reconnection after historic attacks.
  expect(play).toHaveBeenLastCalledWith(0);
  cue.update(board(true, 8));
  expect(play).toHaveBeenLastCalledWith(1);
  cue.update(board(true, 9));
  expect(play).toHaveBeenLastCalledWith(2);
  vi.advanceTimersByTime(2000);
  cue.update(board(false, 10));
  vi.advanceTimersByTime(1000);
  expect(play).toHaveBeenLastCalledWith(2);
  vi.advanceTimersByTime(3999);
  expect(play).toHaveBeenLastCalledWith(2);
  vi.advanceTimersByTime(1);
  expect(play).toHaveBeenLastCalledWith(0);
});

it("holds for an unresolved attack and cancels all cues on leaving or finishing", () => {
  vi.useFakeTimers();
  const play = vi.fn(), cue = new MatchMusicCue(play);
  cue.update(board(true, 3, true));
  vi.advanceTimersByTime(9000);
  expect(play).toHaveBeenLastCalledWith(2);
  cue.update(board(true, 3));
  expect(play).toHaveBeenLastCalledWith(1);
  cue.update(board(false, 4, true));
  cue.update({ ...board(), status: "finished" });
  vi.runAllTimers();
  expect(play).toHaveBeenLastCalledWith(null);
  cue.update(board(false, 4));
  expect(play).toHaveBeenLastCalledWith(0);
});
