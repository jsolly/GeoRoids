"""One ruler for how loud the game's sounds are against each other, in a recorded clip.

Give it clips' .wav files that have a .cues.json beside them (stepped.mjs writes both):

    python3 sound-levels.py OUT/wide-mine-damage/wide/clips/mine-damage.wav [more.wav ...]

For each hit, break, smash, hull blow and delivery it prints the RMS of its first 200 ms (whole,
under 120 Hz, over 1 kHz) and of 0.4-0.8 s later (its tail), beside the loudest 200 ms of the 1.2 s
before it and the 150 ms just before it. For each section of the score it prints loudness, bands,
the sides against the middle, and the notes that ring longest.
"""

import json
import sys

import numpy as np
from scipy import signal
from scipy.io import wavfile

EVENTS = {
    'smash-drop': 'SMASH',
    'break-boom': 'BREAK',
    'hull-hit': 'HULL',
    'furnace-swallow': 'DELIVERY',
    'chip-thump': 'own hit',
    'tow-latch': 'latch',
}
NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
BANDS = ((20, 60), (60, 120), (120, 500), (500, 2000), (2000, 8000))


def level(wave, rate, start, end):
    part = wave[max(0, int(start * rate)) : max(0, int(end * rate))]
    return 10 * np.log10(np.mean(part**2) + 1e-10) if len(part) else float('nan')


def weighted_loudness(stereo, rate):
    """Integrated loudness without gating, near enough to compare two parts of one clip."""
    high = signal.butter(2, 38, 'high', fs=rate, output='sos')
    spectrum = np.fft.rfft(signal.sosfilt(high, stereo, axis=0), axis=0)
    shelf = np.where(np.fft.rfftfreq(len(stereo), 1 / rate) > 1500, 1.58, 1.0)[:, None]
    wave = np.fft.irfft(spectrum * shelf, len(stereo), axis=0)
    return -0.691 + 10 * np.log10(np.mean(np.sum(wave**2, axis=1)) + 1e-12)


def notes(mono, rate):
    """Share of ringing time per note, from spectral peaks between 200 Hz and 1.8 kHz."""
    freqs, _, frames = signal.stft(mono, rate, nperseg=16384, noverlap=12288)
    keep = (freqs > 200) & (freqs < 1800)
    held = np.zeros(12)
    for frame in np.abs(frames[keep]).T:
        peaks, _ = signal.find_peaks(frame, prominence=frame.max() * 0.15)
        for peak in peaks:
            held[int(round(69 + 12 * np.log2(freqs[keep][peak] / 440))) % 12] += frame[peak]
    held /= held.max() + 1e-12
    return ' '.join(f'{NOTES[i]} {held[i]:.1f}' for i in np.argsort(-held)[:6])


def read(path):
    rate, wave = wavfile.read(path)
    scale = np.iinfo(wave.dtype).max if wave.dtype.kind == 'i' else 1
    return rate, wave.astype(np.float64) / scale


def report(path):
    rate, stereo = read(path)
    mono = stereo.mean(axis=1)
    side = (stereo[:, 0] - stereo[:, 1]) / 2
    low = signal.sosfilt(signal.butter(4, 120, 'low', fs=rate, output='sos'), mono)
    high = signal.sosfilt(signal.butter(4, 1000, 'high', fs=rate, output='sos'), mono)
    with open(path.replace('.wav', '.cues.json'), encoding='utf-8') as log:
        cues = [(cue['t'], cue['sound'] or '') for cue in json.load(log)['cues']]
    print(f'{path}\n  peak {20 * np.log10(np.abs(stereo).max()):.1f} dBFS')
    print('     t  event     0-0.2 s  <120 Hz  >1 kHz    tail | loudest before  just before')
    for t, sound in cues:
        name = next((label for asset, label in EVENTS.items() if sound.startswith(asset)), None)
        if name is None:
            continue
        before = max(level(mono, rate, t - 1.2 + i / 10, t - 1.0 + i / 10) for i in range(10))
        print(
            f'{t:6.2f}  {name:9}{level(mono, rate, t, t + 0.2):7.1f}  '
            f'{level(low, rate, t, t + 0.2):7.1f}  {level(high, rate, t, t + 0.2):7.1f}  '
            f'{level(mono, rate, t + 0.4, t + 0.8):6.1f} | {before:14.1f}  '
            f'{level(mono, rate, t - 0.15, t - 0.01):11.1f}'
        )
    phrases = [(t, sound[6:-6]) for t, sound in cues if sound.startswith('score-') and '-core-' in sound]
    for (start, name), (end, _) in zip(phrases, [*phrases[1:], (len(mono) / rate, '')]):
        a, b = int(max(0, start) * rate), int(end * rate)
        if b - a < 4 * rate:
            continue
        bands = ' '.join(
            f'{level(signal.sosfilt(signal.butter(4, band, "band", fs=rate, output="sos"), mono[a:b]), rate, 0, 1e6):6.1f}'
            for band in BANDS
        )
        width = level(side[a:b], rate, 0, 1e6) - level(mono[a:b], rate, 0, 1e6)
        print(
            f'  {start:6.1f}-{end:5.1f} s {name:12} {weighted_loudness(stereo[a:b], rate):6.1f} LUFS  '
            f'bands {bands}  side {width:5.1f}  {notes(mono[a:b], rate)}'
        )


for clip in sys.argv[1:]:
    report(clip)
