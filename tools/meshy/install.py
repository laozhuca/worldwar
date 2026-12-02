#!/usr/bin/env python3
"""Copy rendered sprites (out dir, with the jobs.json that made them) into assets/soldiers/<nation>, and make the worn (_v1) and faded (_v2)
colour variants the game uses for the poses seen most.  Usage: python3 tools/meshy/install.py <out dir> uk"""
import os, sys
from PIL import Image, ImageEnhance
src, nation = sys.argv[1], sys.argv[2]
import json
jobs = {j['name']: j for j in json.load(open(sys.argv[3]))} if len(sys.argv) > 3 else {}
dst = f'assets/soldiers/{nation}'
# a colour balance toward the old sprites' khaki: the render comes out a little short of green and long on blue
# (old uniforms: G/R 0.90, B/R 0.66; the render 0.84, 0.69).  Measured with tools/meshy - see README.
GRADE = {'uk': (1.0, 1.07, 0.95)}.get(nation)
if GRADE is None:
    # the other nations: a balance (only - brightness is kept) toward the colours of the sprites they replace, measured
    # on a few poses before those are overwritten
    import numpy as np
    def ratios(p):
        a = np.asarray(Image.open(p).convert('RGBA')).astype(float); px = a[a[..., 3] > 200][:, :3]; px = px[px.sum(1) > 60]; m = px.mean(0); return m / m[0]
    poses = [q for q in ('stand0_a', 'walk2_a', 'fire0_b', 'walk5_b') if os.path.exists(f'{dst}/{q}.png') and os.path.exists(f'{src}/{q}.png')]
    k = sum(ratios(f'{dst}/{q}.png') / ratios(f'{src}/{q}.png') for q in poses) / max(1, len(poses)) if poses else np.ones(3)
    GRADE = tuple(float(min(1.1, max(0.9, v))) for v in k)
    print(nation, 'colour balance', [round(v, 3) for v in GRADE])
def grade(im):
    r, g, b, a = im.split()
    r, g, b = (ch.point(lambda v, k=k: min(255, int(v * k + 0.5))) for ch, k in zip((r, g, b), GRADE))
    return Image.merge('RGBA', (r, g, b, a))
n = 0
for f in sorted(os.listdir(src)):
    if not f.endswith('.png'): continue
    im = grade(Image.open(os.path.join(src, f)).convert('RGBA')); im.save(os.path.join(dst, f)); n += 1
    base = f[:-4]
    for v, (bright, sat) in {1: (0.88, 0.9), 2: (1.08, 0.72)}.items():
        vf = f'{dst}/{base}_v{v}.png'
        if os.path.exists(vf):
            rgb, a = im.convert('RGB'), im.getchannel('A')
            rgb = ImageEnhance.Color(ImageEnhance.Brightness(rgb).enhance(bright)).enhance(sat)
            out = rgb.convert('RGBA'); out.putalpha(a); out.save(vf); n += 1
# record each new sprite's size, anchor and render scale in the nation's manifest (the variants share their pose's)
mf = f'{dst}/manifest.json'; man = json.load(open(mf))
for k in [j for j in jobs if j not in man]: man[k] = {}   # (new poses: added)
for k in list(man):
    base = k[:-3] if k[-3:] in ('_v1', '_v2') else k
    if base in jobs: j = jobs[base]; man[k] = {'w': j['w'], 'h': j['h'], 'ax': j['ax'], 'ay': j['ay'], 'scale': j['scale']}
json.dump(man, open(mf, 'w'), indent=1)
print(n, 'files written to', dst)
