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
# (the same for every nation: it corrects the render's lighting, which is the same for all - matching each nation to its
# old sprites instead was tried, and their colours, a red fez and all, pulled the uniforms off)
GRADE = (1.0, 1.07, 0.95)
def grade(im):
    r, g, b, a = im.split()
    r, g, b = (ch.point(lambda v, k=k: min(255, int(v * k + 0.5))) for ch, k in zip((r, g, b), GRADE))
    return Image.merge('RGBA', (r, g, b, a))
# brightness and saturation: each nation's own (its old sprites' - their uniforms' look), moved as the British were by
# the new renders (1.17x as bright, 0.88x as saturated as the old British); measured on a few poses before they are
# overwritten (or, with OLD=<git revision>, as they were at that revision)
import numpy as np, subprocess, io
from PIL import ImageEnhance as IE
def stats(im):
    a = np.asarray(im.convert('RGBA')).astype(float) / 255; px = a[a[..., 3] > 0.8][:, :3]; px = px[px.sum(1) > 0.25]
    mx, mn = px.max(1), px.min(1); return px.mean(), ((mx - mn) / np.maximum(mx, 1e-3)).mean()
def old(q):
    if os.environ.get('OLD'): return Image.open(io.BytesIO(subprocess.run(['git', 'show', f"{os.environ['OLD']}:{dst}/{q}.png"], capture_output=True, check=True).stdout))
    return Image.open(f'{dst}/{q}.png')
BRIGHT = SAT = 1.0
# (as measured when each was first installed: kept, so re-rendered poses match the rest)
TONE = {'germany': (0.84, 1.05), 'france': (1.07, 1.27), 'usa': (0.94, 0.90), 'russia': (0.96, 0.86), 'austria': (0.96, 1.15),
        'italy': (0.75, 0.97), 'ottoman': (0.80, 1.23), 'marins': (0.75, 1.53)}
if nation in TONE: BRIGHT, SAT = TONE[nation]
elif nation != 'uk':
    poses = [q for q in ('stand0_a', 'walk2_a', 'fire0_b', 'walk5_b', 'charge3_a') if os.path.exists(f'{src}/{q}.png')]
    o = np.array([stats(old(q)) for q in poses]).mean(0); m = np.array([stats(grade(Image.open(f'{src}/{q}.png'))) for q in poses]).mean(0)
    BRIGHT = float(np.clip(o[0] * 1.17 / m[0], 0.75, 1.2)); SAT = float(np.clip(o[1] * 0.88 / m[1], 0.8, 1.6))
    print(nation, 'brightness x%.2f, saturation x%.2f' % (BRIGHT, SAT))
def tone(im):
    if BRIGHT == SAT == 1.0: return im
    rgb, a = im.convert('RGB'), im.getchannel('A'); rgb = IE.Color(IE.Brightness(rgb).enhance(BRIGHT)).enhance(SAT)
    out = rgb.convert('RGBA'); out.putalpha(a); return out
n = 0
for f in sorted(os.listdir(src)):
    if not f.endswith('.png'): continue
    im = tone(grade(Image.open(os.path.join(src, f)).convert('RGBA'))); im.save(os.path.join(dst, f)); n += 1
    base = f[:-4]
    for v, (bright, sat) in {1: (0.88, 0.9), 2: (1.08, 0.72)}.items():
        vf = f'{dst}/{base}_v{v}.png'
        # (a new diagonal view of a pose that has the variants in its a view gets them too)
        if os.path.exists(vf) or (base[-2:] in ('_c', '_d', '_e') and os.path.exists(f'{dst}/{base[:-2]}_a_v{v}.png')):
            rgb, a = im.convert('RGB'), im.getchannel('A')
            rgb = ImageEnhance.Color(ImageEnhance.Brightness(rgb).enhance(bright)).enhance(sat)
            out = rgb.convert('RGBA'); out.putalpha(a); out.save(vf); n += 1
# record each new sprite's size, anchor and render scale in the nation's manifest (the variants share their pose's)
mf = f'{dst}/manifest.json'; man = json.load(open(mf))
for k in [j for j in jobs if j not in man and os.path.exists(f'{src}/{j}.png')]: man[k] = {}   # (new poses: added - those rendered here)
for k in [f'{j}_v{v}' for j in jobs for v in (1, 2)]:
    if k not in man and os.path.exists(f'{dst}/{k}.png'): man[k] = {}   # (and their colour variants, made above)
for k in list(man):
    base = k[:-3] if k[-3:] in ('_v1', '_v2') else k
    if base in jobs: j = jobs[base]; man[k] = {'w': j['w'], 'h': j['h'], 'ax': j['ax'], 'ay': j['ay'], 'scale': j['scale']}
json.dump(man, open(mf, 'w'), indent=1)
print(n, 'files written to', dst)
