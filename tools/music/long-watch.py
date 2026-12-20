"""Renders the "Long Watch" match score: three loops that play in step and are crossfaded by match-music.ts.

  python tools/music/long-watch.py [output directory, default apps/client/public/audio]

Needs numpy, scipy and ffmpeg. The piece is an original composition in D minor: a calm loop (pads, solo horn,
bells), a contested loop (the same harmony over a string pulse and a quiet march) and an attack loop (the theme
in the brass over driving strings and drums). All three share one chord progression and one foundation, so a
switch between them at any moment stays in key and in time.
"""
import functools
import pathlib
import subprocess
import sys

import numpy as np
from scipy import signal
from scipy.io import wavfile

SR = 24000        # match-music.ts plays at 24 kHz, so nothing above 12 kHz would be heard
BEAT = 60 / 96    # match-music.ts places its attack accent on this beat
TAIL = 8 * SR     # room for releases, echoes and reverb past the loop end; folded back onto the start
TABLE = 2048
rng = np.random.default_rng(5)       # performance: detune, timing, noise
score = np.random.default_rng(2026)  # which bell notes are played

# Loudness of each loop matches the first score, so changing score does not change the volume.
GAIN_DB = -7.5
TRIM_DB = {"": 0.0, "-contested": -0.7, "-attack": -4.7}  # level of everything above the shared foundation

# name: (bass note, pad voicing). "A4" is the suspended bar that resolves to "A".
CHORDS = {
    "Dm": (38, (50, 57, 62, 65)), "Bb": (34, (50, 58, 62, 65)), "C": (36, (48, 55, 60, 64)), "Gm": (31, (50, 55, 58, 62)),
    "F": (41, (48, 57, 60, 65)), "A4": (33, (50, 57, 62, 64)), "A": (33, (49, 57, 61, 64)),
}
# Six phrases of eight bars; each chord lasts two bars.
BARS = [bar for name in "Dm Bb C Dm  Dm Bb Gm A  F C Gm Dm  Bb F Gm A  Dm Bb C Dm  Bb C Dm A".split()
        for bar in (("A4", "A") if name == "A" else (name, name))]
SPANS = [(name, bar, 2 if BARS[bar + 1:bar + 2] == [name] else 1) for bar, name in enumerate(BARS) if bar == 0 or BARS[bar - 1] != name or bar % 2 == 0]
# The theme, one list per phrase: (MIDI note, beat within the phrase, beats held).
PHRASES = [
    [(69, 0, 4), (67, 4, 1), (65, 5, 1), (64, 6, 2), (65, 8, 5), (62, 13, 3), (64, 16, 3), (67, 19, 3), (72, 22, 2), (69, 24, 7)],
    [(69, 0, 4), (67, 4, 1), (65, 5, 1), (64, 6, 2), (65, 8, 4), (70, 12, 4), (69, 16, 2), (67, 18, 4), (62, 22, 2), (64, 24, 5), (61, 29, 3)],
    [(72, 0, 3), (69, 3, 1), (65, 4, 4), (67, 8, 2), (72, 10, 2), (76, 12, 4), (74, 16, 3), (70, 19, 1), (67, 20, 4), (69, 24, 2), (65, 26, 2), (62, 28, 4)],
    [(74, 0, 4), (70, 4, 2), (65, 6, 2), (72, 8, 3), (69, 11, 1), (65, 12, 4), (70, 16, 2), (69, 18, 2), (67, 20, 4), (69, 24, 4), (73, 28, 1), (76, 29, 3)],
    [(69, 0, 4), (67, 4, 1), (65, 5, 1), (64, 6, 2), (65, 8, 5), (62, 13, 3), (64, 16, 3), (67, 19, 3), (72, 22, 2), (74, 24, 7)],
    [(74, 0, 3), (77, 3, 1), (74, 4, 4), (76, 8, 3), (79, 11, 1), (76, 12, 4), (77, 16, 2), (76, 18, 2), (74, 20, 4), (76, 24, 4), (73, 28, 4)],
]


def hz(midi): return 440 * 2 ** ((midi - 69) / 12)
def new(beats): return np.zeros((2, round(beats * BEAT * SR) + TAIL))


def add(buf, mono, seconds, pan=0.0):
    start = max(round(seconds * SR), 0)
    mono = mono[:buf.shape[1] - start]
    angle = (np.clip(pan, -1, 1) + 1) * np.pi / 4
    buf[0, start:start + len(mono)] += mono * np.cos(angle)
    buf[1, start:start + len(mono)] += mono * np.sin(angle)


def formants(f):  # a sung "ah"
    return .08 + np.exp(-((f - 700) / 160) ** 2) + .6 * np.exp(-((f - 1150) / 180) ** 2) + .25 * np.exp(-((f - 2700) / 300) ** 2)


# name: (strength of harmonic n at frequency f, dark cutoff, bright cutoff, filter slope)
TIMBRES = {
    "pad": (lambda n, f: (1 + .5 * (n % 2)) / n, 300, 1500, 2),
    "horn": (lambda n, f: 1 / n, 420, 1500, 2.5),
    "brass": (lambda n, f: 1 / n, 650, 4200, 2),
    "strings": (lambda n, f: 1 / n, 1100, 5000, 1.5),
    "seq": (lambda n, f: (n % 2 + .25) / n, 350, 6000, 2),
    "choir": (lambda n, f: formants(f) / np.sqrt(n), 2500, 4000, 2),
}


@functools.lru_cache(None)
def tables(timbre, midi):
    """One band-limited cycle of the note, dark and bright; a note fades between the two like a filter opening."""
    shape, dark, bright, slope = TIMBRES[timbre]
    n = np.arange(1, int(10500 / hz(midi)) + 1)
    f = n * hz(midi)

    def table(cutoff):
        spectrum = np.zeros(TABLE // 2 + 1, complex)
        spectrum[1:len(n) + 1] = -1j * shape(n, f) / np.sqrt(1 + (f / cutoff) ** (2 * slope))
        wave = np.fft.irfft(spectrum, TABLE)
        return np.append(wave, wave[0])
    low, high = table(dark), table(bright)
    scale = 1 / np.sqrt(np.mean(high ** 2))
    return low * scale, high * scale


def tone(buf, timbre, midi, beat, beats, gain=1.0, *, pan=0.0, spread=.5, voices=1, detune=0.0, attack=.02, release=.15,
         tau=None, bright=.5, bright_peak=None, bright_tau=.15, vib=0.0, vib_rate=5.5, vib_delay=.35, jitter=0.0):
    low, high = tables(timbre, midi)
    held, fade = max(round(beats * BEAT * SR), 1), round(release * SR)
    rise = min(round(attack * SR), held)
    t = np.arange(held + fade) / SR
    envelope = np.ones(held + fade)
    envelope[:rise] = np.linspace(0, 1, rise, endpoint=False)
    envelope[held:] = np.linspace(1, 0, fade, endpoint=False) ** 2
    if tau: envelope *= np.exp(-t / tau)
    b = bright if bright_peak is None else bright + (bright_peak - bright) * np.exp(-t / bright_tau)
    for voice in range(voices):
        side = 2 * voice / (voices - 1) - 1 if voices > 1 else 0.0
        cents = detune * side
        if vib:
            cents = cents + vib * np.sin(2 * np.pi * vib_rate * (1 + .06 * rng.standard_normal()) * t + rng.uniform(0, 2 * np.pi)) * np.minimum(1, t / vib_delay)
        f = hz(midi) * 2 ** (cents / 1200)
        phase = (np.cumsum(f) / SR if vib else f * t) + rng.random()
        x = (phase % 1) * TABLE
        i = x.astype(np.intp)
        dark = low[i] + (low[i + 1] - low[i]) * (x - i)
        wave = dark + (high[i] + (high[i + 1] - high[i]) * (x - i) - dark) * b
        add(buf, wave * envelope * (gain / np.sqrt(voices)), beat * BEAT + (rng.uniform(-jitter, jitter) if jitter else 0), pan + spread * side)


def melody(buf, phrase, beat, timbre, octave=0, hold=1.0, **how):
    for midi, at, beats in PHRASES[phrase % 6]: tone(buf, timbre, midi + octave, beat + at, beats * hold, **how)


def horn(buf, phrase, beat, octave=0, gain=1.0):
    melody(buf, phrase, beat, "horn", octave, gain=gain, voices=2, detune=5, spread=.15, attack=.07, release=.3, bright=.4, bright_peak=.75, bright_tau=.25, vib=6, vib_delay=.5)


def violins(buf, phrase, beat, octave=0, gain=1.0):
    melody(buf, phrase, beat, "strings", octave, gain=gain, voices=6, detune=14, spread=.8, attack=.25, release=.45, bright=.45, vib=12, vib_rate=5.8, jitter=.01)


def noise(seconds, low, high):
    return signal.sosfilt(signal.butter(2, [low, high], "band", fs=SR, output="sos"), rng.standard_normal(round(seconds * SR)))


@functools.lru_cache(None)
def timpani(midi):
    t = np.arange(round(2.5 * SR)) / SR
    phase = 2 * np.pi * np.cumsum(hz(midi) * (1 + .04 * np.exp(-t / .025))) / SR
    ring = sum(a * np.sin(r * phase) * np.exp(-t / d) for r, a, d in ((1, 1, .9), (1.5, .55, .6), (1.99, .3, .4), (2.44, .18, .3), (2.9, .1, .2)))
    return ring + .5 * noise(2.5, 60, 900) * np.exp(-t / .03)


def drum(decay):
    t = np.arange(round(6 * decay * SR)) / SR
    phase = 2 * np.pi * np.cumsum(45 + 60 * np.exp(-t / .04)) / SR
    return (np.sin(phase) + .3 * np.sin(2 * phase)) * np.exp(-t / decay) + .4 * noise(6 * decay, 40, 2000) * np.exp(-t / .012)


def snare():
    t = np.arange(round(.5 * SR)) / SR
    return noise(.5, 700, 7000) * np.exp(-t / .07) + .5 * (np.sin(2 * np.pi * 185 * t) + .6 * np.sin(2 * np.pi * 330 * t)) * np.exp(-t / .04)


def bell(buf, midi, beat, gain, pan):
    t = np.arange(round(4 * SR)) / SR
    partials = ((1, 1, 1.8), (2.76, .4, .9), (5.4, .2, .5), (8.93, .1, .3))
    add(buf, gain * sum(a * np.sin(2 * np.pi * r * hz(midi) * t) * np.exp(-t / d) for r, a, d in partials if r * hz(midi) < 11000), beat * BEAT, pan)


BASS_DRUM, BOOM, SNARES = drum(.28), drum(.6), [snare() for _ in range(4)]
CRASH = noise(3.5, 3000, 11000) * np.exp(-np.arange(round(3.5 * SR)) / SR / .9)
SWELL = noise(2 * BEAT + .4, 2500, 11000) * np.concatenate([np.linspace(0, 1, round(2 * BEAT * SR)) ** 2, np.exp(-np.arange(round(.4 * SR)) / SR / .08)])


def hit(buf, sound, beat, gain=1.0, pan=0.0):
    add(buf, sound * gain * rng.uniform(.9, 1.1), beat * BEAT + rng.uniform(-.003, .003), pan)


def snare_hit(buf, beat, gain):  # two players, never quite together
    for pan in (-.3, .3): hit(buf, SNARES[rng.integers(4)], beat + rng.uniform(0, .012), gain, pan)


def echo(buf, beats=.75, feedback=.45, taps=5):
    """Repeats that bounce from side to side."""
    delay, out = round(beats * BEAT * SR), buf.copy()
    for tap in range(1, taps + 1):
        out[:, tap * delay:] += feedback ** tap * (buf[::-1] if tap % 2 else buf)[:, :-tap * delay]
    return out


def hall():
    n = round(3.2 * SR)
    t = np.arange(n) / SR
    bands = ((signal.butter(2, 900, "low", fs=SR, output="sos"), .46), (signal.butter(2, [900, 3500], "band", fs=SR, output="sos"), .38),
             (signal.butter(2, 3500, "high", fs=SR, output="sos"), .22))
    ir = np.stack([sum(signal.sosfilt(band, white) * np.exp(-t / decay) for band, decay in bands) for white in rng.standard_normal((2, n))])
    ir *= np.clip((t - .012) / .02, 0, 1)
    return ir / np.sqrt((ir ** 2).sum(axis=1, keepdims=True))


HALL = hall()


def loudest(x):
    """Level in dB of the loudest 0.4 seconds."""
    window = round(.4 * SR)
    power = (x[:, :x.shape[1] // window * window] ** 2).reshape(2, -1, window).mean(axis=(0, 2))
    return 10 * np.log10(power.max() + 1e-12)


def wrap(x, n):
    out = np.zeros((2, n))
    for start in range(0, x.shape[1], n):
        part = x[:, start:start + n]
        out[:, :part.shape[1]] += part
    return out


def render(parts, beats):
    """Mixes (buffer, level in dB, share sent to the hall) into one loop of the given length."""
    n = round(beats * BEAT * SR)
    dry, send = np.zeros((2, n + TAIL)), np.zeros((2, n + TAIL))
    for buf, level, wet in parts:
        buf = buf * 10 ** ((level - loudest(buf)) / 20)
        dry += buf
        send += buf * wet
    return wrap(dry, n) + wrap(np.stack([signal.fftconvolve(.75 * send[c] + .25 * send[1 - c], HALL[c]) for c in (0, 1)]), n)


def foundation():
    pad, drone = new(192), new(192)
    for name, bar, bars in SPANS:
        bass, voicing = CHORDS[name]
        for midi in voicing: tone(pad, "pad", midi, bar * 4, bars * 4, voices=3, detune=9, spread=.7, attack=.9, release=1.8, bright=.3)
        tone(drone, "pad", bass, bar * 4, bars * 4, voices=2, detune=4, spread=.2, attack=.4, release=1.4, bright=.05)
        tone(drone, "pad", bass + 12, bar * 4, bars * 4, .5, voices=2, detune=4, spread=.2, attack=.4, release=1.4, bright=.1)
    return render([(pad, -24, .35), (drone, -27, .1)], 192)


def choir(buf, phrase):
    for name, bar, bars in SPANS:
        if bar // 8 == phrase % 6:
            for midi in CHORDS[name][1][1:]:
                tone(buf, "choir", midi, phrase * 32 + bar % 8 * 4, bars * 4, voices=4, detune=12, spread=.9, attack=1.2, release=1.8, bright=.3, vib=15, vib_rate=5)


def calm():
    horns, strings, voices, bells, booms = (new(384) for _ in range(5))
    for phrase in range(12):
        beat = phrase * 32
        hit(booms, BOOM, beat)
        if phrase in (1, 4, 6, 8): horn(horns, phrase, beat)
        if phrase in (5, 11): horn(horns, phrase, beat, -12, .8)
        if phrase in (2, 5, 9): violins(strings, phrase, beat)
        if phrase in (0, 3, 6, 10): choir(voices, phrase)
        for bar in range(8):
            for at in ((.5, 2, 3.5) if phrase in (0, 3, 7, 10) else (2,)):
                if score.random() < .7:
                    bell(bells, score.choice(CHORDS[BARS[(phrase * 8 + bar) % 48]][1]) + score.choice((12, 24, 24)), beat + bar * 4 + at, score.uniform(.5, 1), score.uniform(-.7, .7))
    return render([(horns, -21, .55), (strings, -25, .5), (voices, -29, .6), (echo(bells), -30, .5), (booms, -27, .7)], 384)


def sequence(buf, bar, step, voicing, peak, gain=1.0):
    midi = (voicing[0] + 12, voicing[2] + 12, voicing[1] + 12, voicing[3] + 12, voicing[2] + 12, voicing[0] + 24, voicing[3] + 12, voicing[1] + 24)[step % 8]
    tone(buf, "seq", midi, bar * 4 + step / 4, .15, gain, voices=2, detune=5, spread=.6, attack=.004, release=.08, tau=.12, bright=peak * .3, bright_peak=peak, bright_tau=.05)


def contested():
    horns, strings, celli, seq, timp, snares, booms = (new(192) for _ in range(7))
    for phrase in range(6):
        hit(booms, BOOM, phrase * 32)
        if phrase in (0, 1, 3, 5): horn(horns, phrase, phrase * 32)
        if phrase in (2, 3): violins(strings, phrase, phrase * 32)
    for bar, name in enumerate(BARS):
        bass, voicing = CHORDS[name]
        phrase = bar // 8
        for step in range(8):  # eighths, felt 3 + 3 + 2
            accent = step in (0, 3, 6)
            for octave in (12, 24) if phrase == 4 else (12,):
                tone(celli, "strings", bass + octave, bar * 4 + step / 2, .32, 1 if accent else .5, voices=4, detune=12, spread=.5, attack=.012, release=.09,
                     bright=.6 if accent else .35, jitter=.004)
        for step in range(16): sequence(seq, bar, step, voicing, .25 + .2 * np.sin(2 * np.pi * bar / 16), 1 if step % 4 == 0 else .7)
        hit(timp, timpani(36 + (bass - 36) % 12), bar * 4, .9 if bar % 2 == 0 else .6)
        if bar % 2: hit(timp, timpani(36 + (bass - 36) % 12), bar * 4 + 3.5, .5)
        if phrase in (1, 2, 3, 5):
            for at in (0, .75, 1, 1.5, 2, 2.75, 3, 3.5): snare_hit(snares, bar * 4 + at, 1 if at in (0, 2) else .55)
            if bar % 8 == 7:
                for roll in range(8): snare_hit(snares, bar * 4 + 3 + roll / 8, .3 + .1 * roll)
    return render([(horns, -20, .55), (strings, -24, .5), (celli, -23, .25), (echo(seq), -29, .3), (timp, -22, .35), (snares, -30, .3), (booms, -26, .7)], 192)


def attack():
    low, high, trumpets, horns, strings, trombones, stabs, timp, drums, snares, cymbals, seq = (new(192) for _ in range(12))
    for phrase in range(6):
        beat = phrase * 32
        if phrase != 2:
            melody(trumpets, phrase, beat, "brass", hold=.92, voices=3, detune=7, spread=.4, attack=.035, release=.12, bright=.6, bright_peak=1, bright_tau=.18, vib=5, vib_delay=.4)
        melody(horns, phrase, beat, "horn", -12, hold=.95, voices=4, detune=7, spread=.5, attack=.05, release=.2, bright=.6, bright_peak=.95, bright_tau=.25)
        if phrase in (2, 4): violins(strings, phrase, beat, 12)
        hit(cymbals, CRASH, beat, 1, -.2)
        hit(cymbals, SWELL, (beat - 2) % 192, .8, .2)
        hit(cymbals, SWELL, beat + 14, .4, .2)
    for bar, name in enumerate(BARS):
        bass, voicing = CHORDS[name]
        accents = (0, 3, 6, 8, 11, 14)  # sixteenths, felt 3 + 3 + 2 twice
        for step in range(16):
            at, accent = bar * 4 + step / 4, step in accents
            tone(low, "strings", bass + 12, at, .2, 1 if accent else .55, voices=4, detune=12, spread=.5, attack=.008, release=.07, bright=.9 if accent else .55, jitter=.004)
            if accent: tone(low, "strings", bass, at, .22, .8, voices=2, detune=6, spread=.2, attack=.01, release=.08, bright=.6)
            tone(high, "strings", voicing[(3, 2, 1, 2)[step % 4]] + 12, at, .18, 1 if step % 4 == 0 else .6, voices=4, detune=14, spread=.8, attack=.008, release=.06, bright=.8, jitter=.004)
            sequence(seq, bar, step, voicing, .6 + .35 * np.sin(2 * np.pi * bar / 16), 1 if step % 4 == 0 else .7)
            if bar % 8 == 7 and accent or step == 0 and bar % 8 == 0:
                for midi in voicing + tuple(note + 12 for note in voicing[2:]):
                    tone(stabs, "brass", midi, at, .28, voices=2, detune=6, spread=.6, attack=.01, release=.08, bright=1)
        for midi, gain in ((bass + 12, 1), (bass + 19, .7)):
            tone(trombones, "brass", midi, bar * 4, 3.7, gain, voices=3, detune=6, spread=.4, attack=.05, release=.3, bright=.3, bright_peak=.85, bright_tau=.3)
        tone(trombones, "horn", bass, bar * 4, 3.7, .6, voices=2, detune=4, spread=.1, attack=.05, release=.3, bright=.5)
        kettle, fifth = 36 + (bass - 36) % 12, 36 + (bass - 29) % 12
        for at, gain, midi in ((0, 1, kettle), (1.5, .7, kettle), (3, .85, fifth), (3.5, .7, kettle)): hit(timp, timpani(midi), bar * 4 + at, gain, .15)
        for at, gain in ((0, 1), (2, .8), (3.75, .5)): hit(drums, BASS_DRUM, bar * 4 + at, gain)
        roll = bar % 4 == 3
        for step in (0, 2, 3, 4, 6, 7, 8, 10, 11) + (() if roll else (12, 13, 14, 15)): snare_hit(snares, bar * 4 + step / 4, 1 if step % 4 == 0 else .5)
        if roll:
            for stroke in range(8): snare_hit(snares, bar * 4 + 3 + stroke / 8, .35 + .09 * stroke)
    return render([(low, -20, .25), (high, -23, .25), (trumpets, -17, .4), (horns, -20, .4), (strings, -23, .45), (trombones, -21, .35), (stabs, -19, .4),
                   (timp, -18, .35), (drums, -18, .25), (snares, -23, .3), (cymbals, -25, .4), (echo(seq), -27, .3)], 192)


def write(name, base, calm, contested, attack, gain_db, trim_db):
    """Writes the three loops of a score; cold-horizon.py uses this too."""
    out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "apps/client/public/audio")
    stems = {"": (np.tile(base, (1, 2)), calm), "-contested": (base, contested), "-attack": (base, attack)}
    for suffix, (shared, layers) in stems.items():
        stem = (shared + layers * 10 ** (trim_db[suffix] / 20)) * 10 ** (gain_db / 20)
        peak, seam = np.abs(stem).max(), np.abs(stem[:, 0] - stem[:, -1]).max()
        step = np.abs(np.diff(stem)).max()  # the largest jump between neighbouring samples inside the loop
        assert stem.shape[1] == (240 if suffix == "" else 120) * SR, "each loop must keep its length, or the three drift apart"
        assert peak < .9, f"{name}{suffix} would clip ({peak:.2f})"
        assert seam <= step, f"{name}{suffix} would click where it loops ({seam:.3f} against {step:.3f})"
        wav = out / f"{name}{suffix}.wav"
        wavfile.write(wav, SR, (stem.T * 32767).astype(np.int16))
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(wav), "-c:a", "libvorbis", "-q:a", "5", str(wav.with_suffix(".ogg"))], check=True)
        wav.unlink()
        print(f"{name}{suffix}.ogg  peak {20 * np.log10(peak):.1f} dBFS")


if __name__ == "__main__":
    write("long-watch", foundation(), calm(), contested(), attack(), GAIN_DB, TRIM_DB)
