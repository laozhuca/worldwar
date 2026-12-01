#!/usr/bin/env python3
"""Copy rendered sprites (out dir) into assets/soldiers/<nation>, and make the worn (_v1) and faded (_v2)
colour variants the game uses for the poses seen most.  Usage: python3 tools/meshy/install.py <out dir> uk"""
import os, sys
from PIL import Image, ImageEnhance
src, nation = sys.argv[1], sys.argv[2]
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
print(n, 'files written to', dst)
