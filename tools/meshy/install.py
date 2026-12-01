#!/usr/bin/env python3
"""Copy rendered sprites (out dir, with the jobs.json that made them) into assets/soldiers/<nation>, and make the worn (_v1) and faded (_v2)
colour variants the game uses for the poses seen most.  Usage: python3 tools/meshy/install.py <out dir> uk"""
import os, sys
from PIL import Image, ImageEnhance
src, nation = sys.argv[1], sys.argv[2]
import json
jobs = {j['name']: j for j in json.load(open(sys.argv[3]))} if len(sys.argv) > 3 else {}
dst = f'assets/soldiers/{nation}'
n = 0
for f in sorted(os.listdir(src)):
    if not f.endswith('.png'): continue
    im = Image.open(os.path.join(src, f)).convert('RGBA'); im.save(os.path.join(dst, f)); n += 1
    base = f[:-4]
    for v, (bright, sat) in {1: (0.88, 0.9), 2: (1.08, 0.72)}.items():
        vf = f'{dst}/{base}_v{v}.png'
        if os.path.exists(vf):
            rgb, a = im.convert('RGB'), im.getchannel('A')
            rgb = ImageEnhance.Color(ImageEnhance.Brightness(rgb).enhance(bright)).enhance(sat)
            out = rgb.convert('RGBA'); out.putalpha(a); out.save(vf); n += 1
# record each new sprite's size, anchor and render scale in the nation's manifest (the variants share their pose's)
mf = f'{dst}/manifest.json'; man = json.load(open(mf))
for k in list(man):
    base = k[:-3] if k[-3:] in ('_v1', '_v2') else k
    if base in jobs: j = jobs[base]; man[k] = {'w': j['w'], 'h': j['h'], 'ax': j['ax'], 'ay': j['ay'], 'scale': j['scale']}
json.dump(man, open(mf, 'w'), indent=1)
print(n, 'files written to', dst)
