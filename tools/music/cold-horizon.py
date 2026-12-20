"""Renders the "Cold Horizon" match score with the instruments of long-watch.py.

  python tools/music/cold-horizon.py [output directory, default apps/client/public/audio]

An original piece in D, more electronic than Long Watch: glassy pads over a held low D, a soft synthesizer
melody and a slow note pattern when calm; a pulsing bass line and drums when contested; fast patterns, a
drum kit and the melody in synthesizer and brass under attack. The three loops share one harmony and tempo.
"""
import importlib.util
import pathlib

import numpy as np

spec = importlib.util.spec_from_file_location("long_watch", pathlib.Path(__file__).with_name("long-watch.py"))
lw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lw)
tone, new, hit, render, echo, SR = lw.tone, lw.new, lw.hit, lw.render, lw.echo, lw.SR
score = np.random.default_rng(7)  # which bell notes are played

# Loudness of each loop matches the other scores.
GAIN_DB = -8.5
TRIM_DB = {"": 0.0, "-contested": -0.5, "-attack": -4.0}  # level of everything above the shared foundation

lw.TIMBRES.update({
    "glass": (lambda n, f: (n % 2) / n ** 1.3, 500, 2500, 2),                  # hollow: odd harmonics only
    "lead": (lambda n, f: np.abs(np.sin(n * np.pi / 4)) / n, 600, 3500, 2),   # a narrow pulse
    "bass": (lambda n, f: 1 / n, 150, 1800, 2),
})
TICK = lw.noise(.08, 6000, 11000) * np.exp(-np.arange(round(.08 * SR)) / SR / .012)

# name: (bass note, pad voicing). The "/D" chords sit over a held low D.
CHORDS = {
    "Dm": (38, (53, 57, 62, 64)), "C/D": (38, (52, 55, 60, 64)), "Bb/D": (38, (53, 58, 62, 65)), "G/D": (38, (50, 55, 59, 62)),
    "F": (41, (53, 57, 60, 65)), "C": (36, (52, 55, 60, 64)), "Bb": (34, (53, 58, 62, 65)), "Gm": (31, (50, 55, 58, 62)),
    "Am": (33, (52, 57, 60, 64)), "A4": (33, (50, 57, 62, 64)), "A": (33, (49, 57, 61, 64)),
}
# Six phrases of eight bars; each chord lasts two bars, and the last "A" is a suspended bar that resolves.
BARS = [bar for name in "Dm C/D Bb/D G/D  Dm C/D Bb/D C/D  F C Gm Am  Bb C Dm Dm  Dm C/D Bb/D G/D  Bb F Gm A".split()
        for bar in (("A4", "A") if name == "A" else (name, name))]
SPANS = []  # [chord, first bar, bars]
for bar, name in enumerate(BARS):
    if SPANS and SPANS[-1][0] == name and bar % 2: SPANS[-1][2] += 1
    else: SPANS.append([name, bar, 1])
# The melody, one list per phrase: (MIDI note, beat within the phrase, beats held). Its main idea is a rising
# three-note call (long, short, held) that steps down chord by chord; the third phrase answers with falling lines.
def calls(*units):  # each unit is three rising notes, then a fourth that leads on (or None to hold the third)
    return [note for unit, (a, b, c, d) in enumerate(units)
            for note in ((a, unit * 8, 1.5), (b, unit * 8 + 1.5, .5), (c, unit * 8 + 2, 4 if d else 6)) + (((d, unit * 8 + 6, 2),) if d else ())]


def falls(*units):  # each unit is three falling notes: long, short, held
    return [note for unit, (a, b, c) in enumerate(units) for note in ((a, unit * 8, 3), (b, unit * 8 + 3, 1), (c, unit * 8 + 4, 4))]


PHRASES = [
    calls((69, 74, 77, 76), (67, 72, 76, 74), (65, 70, 74, 72), (67, 71, 74, None)),
    calls((69, 74, 77, 76), (67, 72, 76, 74), (65, 70, 74, 77), (72, 76, 79, None)),
    falls((81, 79, 77), (79, 77, 76), (77, 76, 74), (76, 74, 72)),
    calls((65, 70, 74, 77), (67, 72, 76, 79), (69, 74, 81, None)) + [(79, 24, 1), (77, 25, 1), (76, 26, 1), (74, 27, 5)],
    calls((69, 74, 77, 76), (67, 72, 76, 74), (65, 70, 74, 72), (67, 71, 74, 79)),
    falls((74, 72, 70), (72, 70, 69), (70, 69, 67)) + [(69, 24, 4), (73, 28, 2), (76, 30, 2)],
]


def melody(buf, phrase, timbre, octave=0, hold=1.0, **how):
    for midi, at, beats in PHRASES[phrase % 6]: tone(buf, timbre, midi + octave, phrase * 32 + at, beats * hold, **how)


def glass(buf, phrase, octave=-12, gain=1.0):  # the soft solo voice
    melody(buf, phrase, "glass", octave, gain=gain, voices=2, detune=6, spread=.2, attack=.12, release=.5, bright=.35, bright_peak=.8, bright_tau=.4, vib=9, vib_rate=5, vib_delay=.6)


def violins(buf, phrase, octave=0):
    melody(buf, phrase, "strings", octave, voices=6, detune=14, spread=.8, attack=.25, release=.45, bright=.45, vib=12, vib_rate=5.8, jitter=.01)


def pattern(buf, beat, step, voicing, peak, gain=1.0, octave=12, tau=.12):
    """One note of the repeating pattern that runs through the chord."""
    midi = voicing[(0, 2, 1, 3, 2, 1, 3, 0)[step % 8]] + octave + (12 if step % 8 in (5, 7) else 0)
    tone(buf, "seq", midi, beat, .15, gain, voices=2, detune=5, spread=.6, attack=.004, release=.08, tau=tau, bright=peak * .3, bright_peak=peak, bright_tau=.05)


def kettle(bass): return 36 + (bass - 36) % 12  # the chord's root within reach of the low drums and the bass line


def foundation():
    pad, shimmer, drone = new(192), new(192), new(192)
    for name, bar, bars in SPANS:
        bass, voicing = CHORDS[name]
        for midi in voicing:
            tone(pad, "pad", midi, bar * 4, bars * 4, voices=4, detune=14, spread=.8, attack=1.1, release=2.0, bright=.22)
            tone(shimmer, "glass", midi + 12, bar * 4, bars * 4, voices=2, detune=6, spread=.9, attack=1.6, release=2.2, bright=.4, vib=8, vib_rate=4.5)
        tone(drone, "bass", bass, bar * 4, bars * 4, voices=2, detune=5, spread=.2, attack=.5, release=1.4, bright=.15)
        tone(drone, "bass", bass + 12, bar * 4, bars * 4, .4, voices=2, detune=5, spread=.2, attack=.5, release=1.4, bright=.1)
    return render([(pad, -24, .4), (shimmer, -31, .6), (drone, -27, .1)], 192)


def calm():
    leads, strings, seq, bells, booms = (new(384) for _ in range(5))
    for phrase in range(12):
        beat = phrase * 32
        if phrase % 3 == 0: hit(booms, lw.BOOM, beat)
        if phrase in (1, 3, 4, 5, 6, 10, 11): glass(leads, phrase)
        if phrase in (5, 11): glass(leads, phrase, 0, .5)
        if phrase in (2, 8): violins(strings, phrase, -12)
        for bar in range(8):
            voicing = CHORDS[BARS[(phrase * 8 + bar) % 48]][1]
            if phrase not in (0, 6):
                for step in range(8): pattern(seq, beat + bar * 4 + step / 2, step, voicing, .18, 1 if step % 2 == 0 else .6, tau=.3)
            if phrase in (0, 3, 6, 9) and score.random() < .8:
                lw.bell(bells, score.choice(voicing) + 24, beat + bar * 4 + score.choice((1, 2.5)), score.uniform(.5, 1), score.uniform(-.7, .7))
    return render([(leads, -21, .6), (strings, -25, .5), (echo(seq), -31, .45), (echo(bells), -30, .5), (booms, -27, .7)], 384)


def contested():
    leads, strings, bass, seq, toms, ticks, booms = (new(192) for _ in range(7))
    for phrase in range(6):
        hit(booms, lw.BOOM, phrase * 32)
        if phrase in (0, 1, 3, 5):
            melody(leads, phrase, "lead", -12, voices=2, detune=7, spread=.2, attack=.03, release=.25, bright=.35, bright_peak=.7, bright_tau=.3, vib=7, vib_delay=.4)
        if phrase in (2, 4): violins(strings, phrase, -12)
    for bar, name in enumerate(BARS):
        root, voicing = CHORDS[name]
        for step in range(8):  # eighths, felt 3 + 3 + 2
            accent = step in (0, 3, 6)
            tone(bass, "bass", kettle(root) + (0, 0, 12, 0, 0, 12, 0, 7)[step], bar * 4 + step / 2, .4, 1 if accent else .6, voices=2, detune=6, spread=.2,
                 attack=.006, release=.08, tau=.35, bright=.1, bright_peak=.8 if accent else .45, bright_tau=.09)
        for step in range(16): pattern(seq, bar * 4 + step / 4, step, voicing, .3 + .2 * np.sin(2 * np.pi * bar / 16), 1 if step % 4 == 0 else .7)
        for at, gain in (((0, 1), (1.5, .6), (2.5, .7)) if bar % 2 == 0 else ((0, .9), (1.5, .6), (3, .7), (3.5, .8))):
            hit(toms, lw.timpani(kettle(root) if at < 3 else kettle(root + 7)), bar * 4 + at, gain, .2)
        if bar >= 8:
            for step in range(16): hit(ticks, TICK, bar * 4 + step / 4, 1 if step % 4 == 2 else .35, .4)
    return render([(leads, -20, .5), (strings, -24, .5), (bass, -22, .15), (echo(seq), -28, .3), (toms, -23, .35), (ticks, -33, .2), (booms, -26, .7)], 192)


def attack():
    leads, brass, strings, chords, voices, bass, seq, high, toms, kicks, snares, ticks, cymbals = (new(192) for _ in range(13))
    for phrase in range(6):
        beat = phrase * 32
        if phrase == 2:
            violins(strings, phrase)
            melody(brass, phrase, "horn", -12, hold=.95, voices=4, detune=7, spread=.5, attack=.05, release=.2, bright=.6, bright_peak=.95, bright_tau=.25)
        else:
            melody(leads, phrase, "lead", hold=.95, voices=3, detune=9, spread=.4, attack=.02, release=.15, bright=.5, bright_peak=1, bright_tau=.2, vib=6, vib_delay=.4)
            melody(brass, phrase, "brass", -12, hold=.92, voices=3, detune=7, spread=.4, attack=.035, release=.12, bright=.6, bright_peak=1, bright_tau=.18)
        hit(cymbals, lw.CRASH, beat, 1, -.2)
        hit(cymbals, lw.SWELL, (beat - 2) % 192, .8, .2)
        hit(cymbals, lw.SWELL, beat + 14, .4, .2)
    for name, bar, bars in SPANS:
        if bar >= 24:  # a choir joins for the second half
            for midi in CHORDS[name][1][1:]: tone(voices, "choir", midi, bar * 4, bars * 4, voices=4, detune=12, spread=.9, attack=.6, release=1.2, bright=.5, vib=15, vib_rate=5)
    for bar, name in enumerate(BARS):
        root, voicing = CHORDS[name]
        for step in range(16):
            at, accent = bar * 4 + step / 4, step in (0, 3, 6, 10, 12)
            tone(bass, "bass", kettle(root) + (0, 0, 12, 0, 0, 12, 0, 0, 12, 0, 0, 12, 0, 7, 12, 7)[step], at, .2, 1 if accent else .65, voices=2, detune=7, spread=.25,
                 attack=.004, release=.05, tau=.2, bright=.15, bright_peak=1 if accent else .6, bright_tau=.07)
            pattern(seq, at, step, voicing, .6 + .35 * np.sin(2 * np.pi * bar / 16), 1 if step % 4 == 0 else .7)
            pattern(high, at, step + 3, voicing, .5, .8, octave=24)  # a second line, three steps ahead of the first
            hit(ticks, TICK, at, 1 if step % 4 == 2 else .45, .4)
        for midi in voicing: tone(chords, "brass", midi, bar * 4, 3.8, voices=2, detune=8, spread=.7, attack=.03, release=.3, bright=.25, bright_peak=.8, bright_tau=.35)
        for at, gain in ((0, 1), (1.5, .7), (2, .9), (3.5, .6)): hit(kicks, lw.BASS_DRUM, bar * 4 + at, gain)
        for at, gain in ((1, 1), (2.75, .35), (3, 1)): lw.snare_hit(snares, bar * 4 + at, gain)
        hit(toms, lw.timpani(kettle(root)), bar * 4, .8, .2)
        if bar % 4 == 3:  # a run down the drums into the next four bars
            for stroke, midi in enumerate((50, 48, 45, 43)): hit(toms, lw.timpani(midi), bar * 4 + 3 + stroke / 4, .8 + .06 * stroke, .6 - .4 * stroke)
    return render([(leads, -18, .4), (brass, -20, .4), (strings, -22, .45), (chords, -22, .4), (voices, -25, .6), (bass, -19, .15), (echo(seq), -26, .3),
                   (echo(high), -29, .35), (toms, -20, .35), (kicks, -18, .2), (snares, -20, .35), (ticks, -30, .2), (cymbals, -25, .4)], 192)


if __name__ == "__main__":
    lw.write("cold-horizon", foundation(), calm(), contested(), attack(), GAIN_DB, TRIM_DB)
