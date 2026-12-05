#!/usr/bin/env python3
"""The shell bursts from Unity Labs' free (CC0) explosion flipbooks (art-src/fx/unity/Explosion0N_5x5.tga, 5 x 5 frames of
205 px, from https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks): each graded a little toward the
battlefield (fire less saturated), packed as assets/fx/impact.webp (Explosion01) and impact2.webp (Explosion02) with their
frame times (the fireball fast, the smoke slow) and where the ground is in the frame. The game mixes the two at random.
Usage: python3 tools/pack-unity-blast.py"""
import json
import numpy as np
from PIL import Image
D = 3.6  # (seconds: the 25 frames spread over it, eased - the blast quick, the smoke drifting)
for src, out, ay in (('Explosion01', 'impact', 0.93), ('Explosion02', 'impact2', 0.8)):
    a = np.asarray(Image.open(f'art-src/fx/unity/{src}_5x5.tga').convert('RGBA')).astype(np.float32) / 255
    rgb = a[..., :3]; g = rgb.mean(-1, keepdims=True)
    rgb = g + (rgb - g) * 0.82  # (less saturated: the battlefield's muted palette)
    rgb = rgb * np.array([1.0, 0.97, 0.92])  # (a touch warmer, as earth smoke)
    a[..., :3] = rgb.clip(0, 1)
    Image.fromarray((a * 255 + 0.5).astype(np.uint8), 'RGBA').save(f'assets/fx/{out}.webp', quality=88, method=6)
    N = 25; T = [round(D * (i / (N - 1)) ** 1.5, 4) for i in range(N)]
    meta = {'columns': 5, 'frameSize': a.shape[0] // 5, 'frameCount': N, 'frameTimes': T, 'duration': D, 'anchor': {'x': 0.5, 'y': ay}, 'scale': 1.25,
            'source': f'Unity Labs free VFX flipbooks, {src} (CC0)'}
    json.dump(meta, open(f'assets/fx/{out}.json', 'w'), indent=2); print(out, src)
