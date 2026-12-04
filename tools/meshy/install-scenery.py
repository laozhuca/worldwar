#!/usr/bin/env python3
"""Put the rendered scenery (render-scenery.py's <out>/<name>.webp + .json) among the props: assets/props/<name>.png and its
size and anchor in the manifest; and the variants made from those renders: the hedges' other leaf (t1 olive, t2 dark,
t3 turning) and the rocks of a dry, snowless country (_d: Gallipoli, sun-bleached and warmer).
Then: node scripts/pack-atlases.mjs props-bare props-snow
Usage: python3 tools/meshy/install-scenery.py <out dir>"""
import json, os, sys
import numpy as np
from PIL import Image
src = sys.argv[1]; man = json.load(open('assets/props/manifest.json')); n = 0
def arr(im): return np.asarray(im).astype(float) / 255
def img(a): return Image.fromarray((a * 255 + 0.5).clip(0, 255).astype(np.uint8), 'RGBA')
def mul(a, k): b = a.copy(); b[..., :3] = np.minimum(1, b[..., :3] * np.array(k)); return b
def hsv(rgb):
    mx, mn = rgb.max(-1), rgb.min(-1); d = mx - mn; s = np.where(mx > 0, d / np.maximum(mx, 1e-6), 0); m = d > 1e-6
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]; dd = np.where(m, d, 1)
    h = np.where(r == mx, (g - b) / dd, np.where(g == mx, 2 + (b - r) / dd, 4 + (r - g) / dd)); return (h / 6) % 1, s, mx
def rgbof(h, s, v):
    i = np.floor(h * 6).astype(int) % 6; f = h * 6 - np.floor(h * 6); p, q, t = v * (1 - s), v * (1 - s * f), v * (1 - s * (1 - f))
    return np.stack([np.choose(i, [v, q, p, p, t, v]), np.choose(i, [t, v, v, q, p, p]), np.choose(i, [p, p, t, v, v, q])], -1)
def leaves(a, dh=0.0, ks=1.0, kv=1.0):
    """The leaf-green pixels' hue moved by dh, saturation and value scaled (trunks, stone and shadow left alone)."""
    rgb = a[..., :3]; h, s, v = hsv(rgb)
    leaf = (h > 0.13) & (h < 0.45) & (s > 0.12) & (a[..., 3] > 0.5)
    out = np.where(leaf[..., None], rgbof((h + dh) % 1, np.minimum(1, s * ks), np.minimum(1, v * kv)), rgb)
    b = a.copy(); b[..., :3] = out; return b
def save(name, a, meta, px):
    im = img(a); im.save(f'assets/props/{name}.png'); man[name] = {'w': im.width, 'h': im.height, 'ax': meta['ax'], 'ay': meta['ay'], 'scale': px}
BUSH = ('hedge', 'scrub', 'reeds'); STONE = ('rock', 'boulder', 'round', 'uneven', 'knoll', 'scree', 'giant')
for f in sorted(os.listdir(src)):
    if not f.endswith('.webp') or f.startswith('_cal'): continue
    name = f[:-5]; meta = json.load(open(os.path.join(src, name + '.json'))); px = round(1 / meta['k'])
    a = arr(Image.open(os.path.join(src, f)).convert('RGBA')); snow = name.endswith('_s'); base = name[:-2] if snow else name
    # the render's light is cold and grey (as for the trees): warmed; stone lifted toward a pale limestone
    if base.startswith(STONE): a = mul(a, (1.22, 1.22, 1.18) if not snow else (1.08, 1.08, 1.06))
    else: a = mul(a, (1.08, 1.03, 0.9) if not snow else (1.04, 1.0, 0.94))
    if base.startswith(BUSH) and not snow: a = leaves(a, -0.015, 1.5, 1.25) # (fresh leaves, clear of the grass)
    save(name, a, meta, px); n += 1
    if snow: continue
    if base.startswith('hedge'): # the other leaf: olive, dark, turning with berries
        for t, (dh, ks, kv) in {1: (-0.03, 0.8, 1.0), 2: (0.03, 1.0, 0.72), 3: (-0.12, 1.2, 1.05)}.items(): save(f'{name}t{t}', leaves(a, dh, ks, kv), meta, px); n += 1
    if base.startswith(STONE): save(f'{name}_d', mul(a, (1.1, 1.03, 0.88)), meta, px); n += 1 # (a dry country: warmer, sun-bleached)
json.dump(dict(sorted(man.items())), open('assets/props/manifest.json', 'w'), indent=1); open('assets/props/manifest.json', 'a').write('\n')
print(n, 'scenery sprites installed')
