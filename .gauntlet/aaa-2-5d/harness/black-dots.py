"""Fail when frames carry lone near-black pixels on smooth, brighter ground.

    python3 black-dots.py FRAME.png [FRAME.png ...]

Macs drew such dots along the rims of floor lights until round 10 (a light too faint for the graphics
card to hold was divided by zero); no Linux machine here ever does, so give it full-resolution frames
from a Mac: stills of a play, or the bench. A frame holds up to three by chance (a rivet, a star's edge); more than
MOST is the fault. Compressed video blurs the dots away: PNG or high-quality JPEG only.
"""

import sys

import numpy as np
from PIL import Image
from scipy import ndimage

MOST = 8


def lone_dots(path):
    grey = np.asarray(Image.open(path).convert("L")).astype(np.float32)
    ring = np.ones((7, 7), bool)
    ring[1:6, 1:6] = False
    low = ndimage.percentile_filter(grey, 12, footprint=ring)
    high = ndimage.percentile_filter(grey, 88, footprint=ring)
    dark = (grey < low - 9) & (high - low < 14) & (grey < low * 0.8)
    labels, _ = ndimage.label(dark, np.ones((3, 3)))
    spots = ndimage.find_objects(labels)
    return [
        (s[1].start, s[0].start)
        for s in spots
        if s[0].stop - s[0].start <= 4 and s[1].stop - s[1].start <= 4
    ]


if len(sys.argv) < 2:
    sys.exit(__doc__)
failed = 0
for frame in sys.argv[1:]:
    dots = lone_dots(frame)
    failed += len(dots) > MOST
    print(f"{'FAIL' if len(dots) > MOST else 'ok'} {len(dots):4d} {frame} {dots[:4]}")
sys.exit(1 if failed else 0)
