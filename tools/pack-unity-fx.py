#!/usr/bin/env python3
"""Effects from Unity Labs' free (CC0) VFX flipbooks (art-src/fx/unity/*.tga, from
https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks), graded a little toward the battlefield (fire less
saturated) and packed for the game:
  the shell bursts: assets/fx/impact.webp (Explosion01) and impact2.webp (Explosion02), mixed at random; a tank blowing up:
  impact3.webp (Explosion00) - each with its frame times (the fireball fast, the smoke slow) and the ground's place in the frame;
  a knocked-out tank burning: flame.webp and flame2.webp (looping flames), wisp, wisp1, wisp3.webp (billows of smoke: its column, rising and drifting downwind).
Usage: python3 tools/pack-unity-fx.py"""
import json
import numpy as np
from PIL import Image
D = 3.6  # (seconds: the 25 frames spread over it, eased - the blast quick, the smoke drifting)
for src, out, ay in (('Explosion01', 'impact', 0.93), ('Explosion02', 'impact2', 0.8), ('Explosion00', 'impact3', 0.82)):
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
# the loops: flames (their foot near the bottom of the frame) and smoke billows; size halved (they are drawn small)
for src, out, grid, sat in (('Flame02_16x4', 'flame', (16, 4), 0.85), ('Flame03_16x4', 'flame2', (16, 4), 0.85), ('WispySmoke02_8x8', 'wisp', (8, 8), 0.6), ('WispySmoke01_8x8', 'wisp1', (8, 8), 0.6), ('WispySmoke03_8x8', 'wisp3', (8, 8), 0.6)):
    im = Image.open(f'art-src/fx/unity/{src}.tga').convert('RGBA')
    if im.width > 1024: im = im.resize((im.width // 2, im.height // 2), Image.LANCZOS)
    a = np.asarray(im).astype(np.float32) / 255; rgb = a[..., :3]; g = rgb.mean(-1, keepdims=True); a[..., :3] = (g + (rgb - g) * sat).clip(0, 1)
    Image.fromarray((a * 255 + 0.5).astype(np.uint8), 'RGBA').save(f'assets/fx/{out}.webp', quality=88, method=6)
    json.dump({'columns': grid[0], 'rows': grid[1], 'frameW': im.width // grid[0], 'frameH': im.height // grid[1], 'frames': grid[0] * grid[1], 'fps': 30,
               'source': f'Unity Labs free VFX flipbooks, {src.split("_")[0]} (CC0)'}, open(f'assets/fx/{out}.json', 'w'), indent=2); print(out, src)
