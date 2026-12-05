#!/usr/bin/env python3
"""Pack the rendered HE shell burst (he-burst.py's <dir>/fNN.png, 36 frames) into the game's impact sheet: each frame halved
to 256 px (smoothly, in premultiplied alpha), its edges feathered, 6 x 6 in assets/fx/impact.webp; impact.json keeps its
frame times (the frames were rendered at those times) and anchor. A copy of the full-size sheet goes to art-src/fx/.
Usage: python3 tools/blender/pack-he-burst.py <dir>"""
import json, os, sys
import numpy as np
from PIL import Image
SRC = sys.argv[1]; N, CELL, COLS = 36, 256, 6
def premul_resize(im, size):
    a = np.asarray(im.convert('RGBA')).astype(np.float32) / 255
    a[..., :3] *= a[..., 3:]
    ch = [Image.fromarray(a[..., i]).resize(size, Image.LANCZOS) for i in range(4)]
    b = np.stack([np.asarray(c) for c in ch], -1).clip(0, 1)
    b[..., :3] /= np.maximum(b[..., 3:], 1e-4); return b
ramp = np.clip(np.minimum(np.arange(CELL), CELL - 1 - np.arange(CELL)) / (CELL * 0.06), 0, 1)
feather = np.minimum(ramp[None, :], ramp[:, None])
sheet = np.zeros((CELL * COLS, CELL * COLS, 4), np.float32); big = Image.new('RGBA', (512 * COLS, 512 * COLS))
for i in range(N):
    im = Image.open(f'{SRC}/f{i:02d}.png').convert('RGBA'); big.paste(im, ((i % COLS) * 512, (i // COLS) * 512))
    f = premul_resize(im, (CELL, CELL)); f[..., 3] *= feather
    sheet[(i // COLS) * CELL:(i // COLS + 1) * CELL, (i % COLS) * CELL:(i % COLS + 1) * CELL] = f
Image.fromarray((sheet * 255 + 0.5).astype(np.uint8), 'RGBA').save('assets/fx/impact.webp', quality=90, method=6)
os.makedirs('art-src/fx', exist_ok=True); big.save('art-src/fx/he-burst.png', optimize=True)
meta = json.load(open('assets/fx/impact.json')); meta['source'] = 'tools/blender/he-burst.py (Blender: Mantaflow smoke and fire, earth clods)'
json.dump(meta, open('assets/fx/impact.json', 'w'), indent=2)
print('packed', N, 'frames', os.path.getsize('assets/fx/impact.webp') // 1024, 'KB')
