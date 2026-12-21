"""Renders the "Shadowfall" match score with the instruments of long-watch.py. A match changes to it when the Shadow War starts;
it is not a choice in settings.

  python tools/music/shadowfall.py [output directory, default apps/client/public/audio]

An original piece in D minor, darker than the other scores: low pads over chords a step outside the key, a slow
tune in the cellos and low horns, tolling bells and a low choir when calm; a low string pulse in threes with war
drums when contested; the tune in the low brass over fast strings, drums and metal under attack. The three loops
share one harmony and tempo.
"""
import importlib.util
import pathlib

import numpy as np

spec = importlib.util.spec_from_file_location("long_watch", pathlib.Path(__file__).with_name("long-watch.py"))
lw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lw)
tone, new, hit, render, SR, BEAT = lw.tone, lw.new, lw.hit, lw.render, lw.SR, lw.BEAT

# Loudness of each loop matches the other scores.
GAIN_DB = -7.3
TRIM_DB = {"": 0.0, "-contested": -2.5, "-attack": -4.5}  # level of everything above the shared foundation


def decay(seconds, tau): return np.exp(-np.arange(round(seconds * SR)) / SR / tau)


def anvil():  # a short ring of struck metal
    t = np.arange(round(.7 * SR)) / SR
    return sum(a * np.sin(2 * np.pi * f * t) * np.exp(-t / d) for f, a, d in ((587, 1, .16), (1361, .7, .12), (2213, .5, .09), (3389, .35, .06), (5120, .2, .04))) \
        + .6 * lw.noise(.7, 2000, 9000) * decay(.7, .01)


ANVIL = anvil()
GONG = lw.noise(6, 70, 2600) * (1 - decay(6, .12)) * decay(6, 1.7)                                   # blooms after the stroke
BREATH = lw.noise(16 * BEAT, 350, 2400) * np.sin(np.pi * np.arange(round(16 * BEAT * SR)) / round(16 * BEAT * SR)) ** 2  # four bars of rising and falling air

# name: (bass note, pad voicing, the high note that wavers a semitone above the chords).
CHORDS = {
    "Dm": (38, (50, 53, 57, 62), 81), "Bbm": (34, (49, 53, 58, 61), 82), "Eb/D": (38, (51, 55, 58, 63), 82), "Gm": (31, (50, 55, 58, 62), 82),
    "Fm": (41, (48, 53, 56, 60), 80), "Db": (37, (49, 53, 56, 61), 80), "Eb": (39, (51, 55, 58, 63), 82), "Em7b5": (40, (50, 55, 58, 62), 82),
    "A4": (33, (50, 57, 62, 64), 81), "A": (33, (49, 57, 61, 64), 81),
}
# Six phrases of eight bars; each chord lasts two bars, and "A" is a suspended bar that resolves.
BARS = [bar for name in "Dm Bbm Dm Eb/D  Dm Bbm Gm A  Fm Db Gm Dm  Bbm Gm Eb A  Dm Bbm Dm Eb/D  Gm Eb Em7b5 A".split()
        for bar in (("A4", "A") if name == "A" else (name, name))]
SPANS = []  # [chord, first bar, bars]
for bar, name in enumerate(BARS):
    if SPANS and SPANS[-1][0] == name and bar % 2: SPANS[-1][2] += 1
    else: SPANS.append([name, bar, 1])
# The tune, one list per phrase: (MIDI note, beat within the phrase, beats held). It climbs a minor third and
# then falls onto the darker chord; the third phrase answers from above and the fourth climbs to the top note.
PHRASES = [
    [(62, 0, 3), (64, 3, 1), (65, 4, 4), (61, 8, 3), (58, 11, 1), (61, 12, 4), (62, 16, 3), (64, 19, 1), (65, 20, 2), (69, 22, 2), (70, 24, 4), (67, 28, 2), (63, 30, 2)],
    [(62, 0, 3), (64, 3, 1), (65, 4, 4), (61, 8, 3), (58, 11, 1), (65, 12, 4), (67, 16, 3), (65, 19, 1), (62, 20, 2), (58, 22, 2), (62, 24, 4), (61, 28, 4)],
    [(72, 0, 4), (73, 4, 2), (72, 6, 2), (68, 8, 4), (65, 12, 2), (61, 14, 2), (70, 16, 3), (69, 19, 1), (67, 20, 4), (65, 24, 3), (64, 27, 1), (62, 28, 4)],
    [(65, 0, 2), (70, 2, 2), (73, 4, 4), (74, 8, 4), (70, 12, 2), (67, 14, 2), (75, 16, 4), (70, 20, 2), (67, 22, 2), (74, 24, 4), (73, 28, 4)],
    [(62, 0, 3), (64, 3, 1), (65, 4, 4), (61, 8, 3), (58, 11, 1), (61, 12, 4), (62, 16, 3), (64, 19, 1), (65, 20, 2), (69, 22, 2), (70, 24, 3), (67, 27, 1), (63, 28, 2), (62, 30, 2)],
    [(62, 0, 4), (67, 4, 2), (70, 6, 2), (67, 8, 4), (63, 12, 2), (58, 14, 2), (64, 16, 3), (62, 19, 1), (58, 20, 4), (57, 24, 6), (61, 30, 2)],
]
for bars in PHRASES:  # no note of the tune runs into the next one or past its phrase
    assert all(at + beats <= after for (_, at, beats), after in zip(bars, [at for _, at, _ in bars[1:]] + [32]))


def melody(buf, phrase, timbre, octave=0, hold=1.0, **how):
    for midi, at, beats in PHRASES[phrase % 6]: tone(buf, timbre, midi + octave, phrase * 32 + at, beats * hold, **how)


def celli(buf, phrase, octave=-12):
    melody(buf, phrase, "strings", octave, voices=4, detune=10, spread=.4, attack=.3, release=.5, bright=.22, vib=10, vib_rate=5.2, jitter=.01)


def horns(buf, phrase, gain=1.0):
    melody(buf, phrase, "horn", -12, gain=gain, voices=3, detune=6, spread=.3, attack=.09, release=.35, bright=.3, bright_peak=.65, bright_tau=.3, vib=5, vib_delay=.6)


def choir(buf, phrase, bright=.2):  # low voices holding the chords
    for name, bar, bars in SPANS:
        if bar // 8 == phrase % 6:
            for midi in CHORDS[name][1][:3]:
                tone(buf, "choir", midi, phrase * 32 + bar % 8 * 4, bars * 4, voices=4, detune=12, spread=.9, attack=1.2, release=1.8, bright=bright, vib=12, vib_rate=4.8)


def wavering(buf, phrase):  # one thin high line that moves by semitones
    for name, bar, bars in SPANS:
        if bar // 8 == phrase % 6:
            tone(buf, "strings", CHORDS[name][2], phrase * 32 + bar % 8 * 4, bars * 4, voices=6, detune=22, spread=.9, attack=1.6, release=2.2, bright=.3, vib=14, vib_rate=4.3)


def kettle(bass): return 36 + (bass - 36) % 12  # the chord's root within reach of the low drums


def foundation():
    pad, drone = new(192), new(192)
    for name, bar, bars in SPANS:
        bass, voicing, _ = CHORDS[name]
        for midi in voicing: tone(pad, "pad", midi, bar * 4, bars * 4, voices=4, detune=12, spread=.7, attack=1.1, release=2.0, bright=.14)
        tone(drone, "pad", bass, bar * 4, bars * 4, voices=2, detune=5, spread=.2, attack=.5, release=1.4, bright=.05)
        tone(drone, "pad", bass + 12, bar * 4, bars * 4, .6, voices=2, detune=5, spread=.2, attack=.5, release=1.4, bright=.08)
    return render([(pad, -25, .4), (drone, -26, .1)], 192)


def calm():
    low, brass, voices, high, bells, booms, air = (new(384) for _ in range(7))
    for phrase in range(12):
        beat = phrase * 32
        if phrase in (1, 4, 7, 10): celli(low, phrase)
        if phrase in (3, 5, 9, 11): horns(brass, phrase)
        if phrase == 5: celli(low, phrase)
        if phrase in (0, 2, 6, 8): choir(voices, phrase)
        if phrase in (2, 4, 8, 10): wavering(high, phrase)
        for bar in (0, 4):
            hit(booms, lw.BOOM, beat + bar * 4)  # a slow heartbeat
            hit(booms, lw.BOOM, beat + bar * 4 + 2 / 3, .55)
            if phrase in (0, 2, 3, 6, 8, 9): lw.bell(bells, kettle(CHORDS[BARS[(phrase * 8 + bar) % 48]][0]) + 12, beat + bar * 4 + 2, 1, .3 if bar else -.3)
        if phrase % 2 == 0: hit(air, BREATH, beat + 16, 1, -.4)
        if phrase % 3 == 1: hit(air, BREATH, beat, 1, .4)
    return render([(low, -22, .55), (brass, -22, .55), (voices, -27, .6), (high, -34, .7), (bells, -27, .6), (booms, -28, .45), (air, -38, .5)], 384)


def pulse(buf, bar, bass, steps, bright, hold):
    """One bar of the low string pulse: the root in threes, with a step up a semitone before the next bar."""
    for step in range(steps):
        beat, accent = step * 4 / steps, step % (steps // 4) == 0
        midi = bass + 12 + (1 if step == steps * 11 // 12 else 0)
        tone(buf, "strings", midi, bar * 4 + beat, hold, 1 if accent else .5, voices=4, detune=12, spread=.5, attack=.01, release=.08, bright=bright if accent else bright * .6, jitter=.004)
        if accent: tone(buf, "strings", bass, bar * 4 + beat, hold, .8, voices=2, detune=6, spread=.2, attack=.012, release=.09, bright=bright * .7)


def contested():
    brass, low, voices, strings, swells, timp, drums, gongs = (new(192) for _ in range(8))
    for phrase in range(6):
        if phrase in (0, 1, 3, 5): horns(brass, phrase)
        if phrase in (2, 4): celli(low, phrase)
        if phrase in (2, 3, 4): choir(voices, phrase, .3)
        hit(gongs, GONG, phrase * 32, 1, -.2)
    for name, bar, bars in SPANS:  # low brass that swells through each chord
        for midi in CHORDS[name][1][:2]:
            tone(swells, "brass", midi - 12, bar * 4, bars * 4, voices=3, detune=7, spread=.5, attack=bars * 1.6, release=.5, bright=.12, bright_peak=.0, bright_tau=bars * 1.2)
    for bar, name in enumerate(BARS):
        bass = CHORDS[name][0]
        pulse(strings, bar, bass, 12, .5, .22)
        for at, gain in ((0, 1), (2, .7), (3 + 2 / 3, .6)): hit(drums, lw.BOOM if at == 0 else lw.BASS_DRUM, bar * 4 + at, gain)
        hit(timp, lw.timpani(kettle(bass)), bar * 4, .9)
        if bar % 2:
            for stroke in range(3): hit(timp, lw.timpani(kettle(bass)), bar * 4 + 3 + stroke / 3, .45 + .15 * stroke, .2)
    return render([(brass, -20, .55), (low, -22, .5), (voices, -25, .6), (strings, -22, .25), (swells, -25, .4), (timp, -22, .35), (drums, -23, .35), (gongs, -27, .6)], 192)


def attack():
    trumpets, brass, violins, voices, strings, tremolo, stabs, timp, drums, snares, metal, gongs, cymbals = (new(192) for _ in range(13))
    for phrase in range(6):
        beat = phrase * 32
        melody(brass, phrase, "brass", -12, hold=.94, voices=4, detune=7, spread=.4, attack=.04, release=.15, bright=.5, bright_peak=.95, bright_tau=.2)
        melody(brass, phrase, "horn", -12, hold=.95, gain=.8, voices=4, detune=7, spread=.6, attack=.05, release=.2, bright=.6, bright_peak=.95, bright_tau=.25)
        if phrase >= 3:
            melody(trumpets, phrase, "brass", hold=.92, voices=3, detune=7, spread=.4, attack=.035, release=.12, bright=.5, bright_peak=.95, bright_tau=.18, vib=5, vib_delay=.4)
        if phrase in (2, 5):
            melody(violins, phrase, "strings", 12, voices=6, detune=14, spread=.8, attack=.2, release=.4, bright=.5, vib=12, vib_rate=5.8, jitter=.01)
        choir(voices, phrase, .55)
        hit(gongs, GONG, beat, 1, -.2)
        hit(cymbals, lw.CRASH, beat + 16, .7, .2)
        hit(cymbals, lw.SWELL, (beat - 2) % 192, .8, .2)
    for bar, name in enumerate(BARS):
        bass, voicing, _ = CHORDS[name]
        pulse(strings, bar, bass, 24, .85, .13)
        for step in range(24):  # high strings shaking between two notes of the chord
            tone(tremolo, "strings", voicing[3 - step % 2] + 12, bar * 4 + step / 6, .12, 1 if step % 6 == 0 else .65, voices=4, detune=14, spread=.8, attack=.008, release=.05, bright=.7, jitter=.003)
        if bar % 8 in (0, 7):  # the whole brass on the chord: once to open a phrase, in threes to close it
            for at in ((0,) if bar % 8 == 0 else (2, 2 + 1 / 3, 2 + 2 / 3, 3)):
                for midi in voicing + (bass + 12,): tone(stabs, "brass", midi, bar * 4 + at, .22 if at < 3 else .9, voices=2, detune=6, spread=.6, attack=.01, release=.1, bright=1)
        for at, gain in ((0, 1), (1 + 2 / 3, .6), (2, .85), (3 + 2 / 3, .6)): hit(drums, lw.BASS_DRUM, bar * 4 + at, gain)
        for at, gain, midi in ((0, 1, kettle(bass)), (1, .6, kettle(bass)), (2 + 2 / 3, .7, kettle(bass + 7)), (3, .85, kettle(bass))): hit(timp, lw.timpani(midi), bar * 4 + at, gain, .15)
        for at in (1, 3): hit(metal, ANVIL, bar * 4 + at, 1 if at == 3 else .7, .5)
        if bar % 4 == 3:  # a roll into the next four bars
            for stroke in range(12): lw.snare_hit(snares, bar * 4 + 2 + stroke / 6, .3 + .06 * stroke)
    return render([(trumpets, -19, .4), (brass, -17, .4), (violins, -23, .45), (voices, -22, .6), (strings, -19, .25), (tremolo, -25, .3), (stabs, -19, .4),
                   (timp, -18, .35), (drums, -18, .25), (snares, -25, .3), (metal, -27, .35), (gongs, -23, .6), (cymbals, -26, .4)], 192)


if __name__ == "__main__":
    lw.write("shadowfall", foundation(), calm(), contested(), attack(), GAIN_DB, TRIM_DB)
