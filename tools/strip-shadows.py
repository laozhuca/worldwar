#!/usr/bin/env python3
"""Take the baked-in ground shadow out of the sprites that cast their shadows live (the game projects each one from the sun's
place in the sky, so they move through the day: src/render.js castShadows). A rendered shadow is black, part-transparent
(the renderers' shadow catchers: rgb 0, alpha ~0.38 or ~0.6) - pixels that dark and that transparent are cleared; the object
itself (lit, and opaque but for its very edge) is left alone. Bodies lying on the ground keep theirs (a few pixels, no
height to cast). Idempotent: a stripped sprite has nothing left to strip.
Usage: python3 tools/strip-shadows.py [paths or globs ...]   (default: every caster)"""
import glob, sys
import numpy as np
from PIL import Image
KEEP = ('corpse_', 'part_', 'float_', 'fallw_', 'corpsew_', 'portrait')
DEFAULT = ['assets/soldiers/*/*.png'] + [f'assets/props/{p}*.png' for p in ('birch', 'tree', 'stump', 'hedge', 'scrub', 'reeds', 'rock', 'boulder', 'round', 'uneven', 'log', 'knoll', 'giant', 'hq', 'bunker', 'palm', 'pole', 'tower', 'gun_', 'mg_', 'tank_')] + ['assets/art/bld-*.webp', 'assets/art/town-*.webp', 'assets/art/church-galicia.webp']
def strip(path):
    im = Image.open(path).convert('RGBA'); a = np.asarray(im).copy()
    rgb, al = a[..., :3].astype(int), a[..., 3].astype(int)
    shadow = (rgb.max(-1) <= 14) & (al > 0) & (al < 235)
    n = int(shadow.sum())
    if not n: return 0
    a[shadow, 3] = 0
    out = Image.fromarray(a, 'RGBA')
    if path.endswith('.webp'): out.save(path, quality=90, method=6)
    else: out.save(path)
    return n
paths = sorted({p for g in (sys.argv[1:] or DEFAULT) for p in glob.glob(g)})
paths = [p for p in paths if not p.split('/')[-1].startswith(KEEP)]
tot = files = 0
for p in paths:
    n = strip(p); tot += n; files += n > 0
print(f'{files} of {len(paths)} sprites had a shadow; {tot} shadow pixels cleared')
