#!/usr/bin/env python3
"""Put the rendered trees and stumps (render-trees.sh's <out>/<name>.webp + .json) among the props: assets/props/<name>.png
and their size and ground anchor in the props' manifest (render scale 6). Then: node scripts/pack-atlases.mjs props-bare props-snow
Usage: python3 tools/meshy/install-trees.py <out dir>"""
import json, os, sys
from PIL import Image
import numpy as np, colorsys
def fresh_leaves(im):
    """A birch's leaves light and fresh (as they are), not the murky green of summer grass they vanished against: the
    leaf-green pixels lifted and cleared (brighter, more saturated), the white trunk and the shadow left alone."""
    A = np.asarray(im).astype(float) / 255; rgb = A[..., :3]
    mx, mn = rgb.max(-1), rgb.min(-1); s = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
    leaf = (rgb[..., 1] >= rgb[..., 0]) & (rgb[..., 1] > rgb[..., 2]) & (s > 0.12) & (A[..., 3] > 0.5)
    out = rgb.copy()
    # in HSV: saturation x1.7, value x1.3, the hue nudged a little toward yellow-green
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    v = mx; d = mx - mn
    h = np.zeros_like(v)
    m = d > 1e-6
    rc = np.where(m, (mx - r) / np.where(m, d, 1), 0); gc = np.where(m, (mx - g) / np.where(m, d, 1), 0); bc = np.where(m, (mx - b) / np.where(m, d, 1), 0)
    h = np.where(r == mx, bc - gc, np.where(g == mx, 2 + rc - bc, 4 + gc - rc)); h = (h / 6) % 1
    h2 = np.where(leaf, h - 0.02, h) % 1; s2 = np.where(leaf, np.minimum(1, s * 1.7), s); v2 = np.where(leaf, np.minimum(1, v * 1.3), v)
    i = np.floor(h2 * 6).astype(int) % 6; f = h2 * 6 - np.floor(h2 * 6)
    p_, q_, t_ = v2 * (1 - s2), v2 * (1 - s2 * f), v2 * (1 - s2 * (1 - f))
    R = np.choose(i, [v2, q_, p_, p_, t_, v2]); G = np.choose(i, [t_, v2, v2, q_, p_, p_]); B = np.choose(i, [p_, p_, t_, v2, v2, q_])
    out = np.where(leaf[..., None], np.stack([R, G, B], -1), rgb)
    return Image.fromarray((np.dstack([out, A[..., 3]]) * 255 + 0.5).clip(0, 255).astype(np.uint8), 'RGBA')
src = sys.argv[1]; man = json.load(open('assets/props/manifest.json')); n = 0
for f in sorted(os.listdir(src)):
    if not f.endswith('.webp'): continue
    name = f[:-5]; meta = json.load(open(os.path.join(src, name + '.json')))
    im = Image.open(os.path.join(src, f)).convert('RGBA')
    # warmed: the house renderer's light is cold and grey, and wood and leaves came out blue-grey (the references' browns
    # and greens back); a little less under snow
    k = (1.04, 1.0, 0.93) if name.endswith('_s') else (1.1, 1.03, 0.86)
    r, g, b, a = im.split(); r, g, b = (ch.point(lambda v, q=q: min(255, int(v * q + 0.5))) for ch, q in zip((r, g, b), k))
    im = Image.merge('RGBA', (r, g, b, a))
    if name.startswith('birch') and not name.endswith('_s'): im = fresh_leaves(im)
    im.save(f'assets/props/{name}.png')
    man[name] = {'w': im.width, 'h': im.height, 'ax': meta['ax'], 'ay': meta['ay'], 'scale': 6}; n += 1
json.dump(dict(sorted(man.items())), open('assets/props/manifest.json', 'w'), indent=1); open('assets/props/manifest.json', 'a').write('\n')
print(n, 'trees and stumps installed')
