"""librosa onset times for one WAV, as JSON on stdout. onsets.mjs runs this through
scripts/asset-tools/run.sh sound, the sound-analysis venv scripts/setup-asset-tools.sh installs.

Spectral-flux onsets with hop 256 and backtracking: in the tool audit this found 30 of 34 known
impacts under the score, where the harness's 50 ms RMS detector found 1.
"""

import json
import sys

import librosa
import soundfile

HOP = 256

samples, rate = soundfile.read(sys.argv[1], dtype='float32', always_2d=True)
mono = samples.mean(axis=1)
times = librosa.onset.onset_detect(y=mono, sr=rate, hop_length=HOP, backtrack=True, units='time')
print(json.dumps({
    'librosa': librosa.__version__,
    'sampleRate': rate,
    'hopLength': HOP,
    'onsets': [round(float(time), 3) for time in times],
}))
