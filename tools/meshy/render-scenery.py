#!/usr/bin/env python3
"""The battlefield's scenery from the Meshy models (art-src/meshy/scenery/*.glb, from make-scenery.py), rendered as the houses
are (tools/render-glb: the game's camera and sun, the shadow on the ground; --snow for the winter sets; --ruin for the
wrecked bunker), each sized to the old sprite it replaces (so the tiles it covers, and the battlefields, are unchanged):
a quick render measures the model's width, its scale is set from that. The earth patch at a model's foot is cut away.
Writes <out>/<name>.webp + .json; install-scenery.py puts them among the props (and makes the tinted variants).
Usage: python3 tools/meshy/render-scenery.py <out dir> [name prefix ...]"""
import json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
OUT = sys.argv[1]; ONLY = sys.argv[2:]; os.makedirs(OUT, exist_ok=True)
M, R = 'art-src/meshy/scenery', 'tools/render-glb/render.cjs'
man = json.load(open('assets/props/manifest.json'))
# each model: its height range (model units, glTF y) and how much of its foot to cut (the earth patch)
LO = {'hedge_a': -0.95, 'hedge_b': -0.496, 'scrub': -0.737, 'reeds': -0.952, 'rock': -0.634, 'crag': -0.765, 'round': -0.699, 'round_b': -0.533, 'round_c': -0.366, 'knoll': -0.639, 'scree': None, 'uneven_a': -0.747, 'uneven_b': -0.523, 'uneven_c': -0.649, 'log_a': -0.247, 'log_b': -0.313, 'hq': -0.485, 'bunker': -0.457}
HI = {'uneven_a': 0.746, 'uneven_b': 0.528, 'uneven_c': 0.647, 'log_a': 0.236, 'log_b': 0.314, 'hedge_a': 0.95, 'hedge_b': 0.471, 'scrub': 0.743, 'reeds': 0.951, 'rock': 0.632, 'crag': 0.761, 'round': 0.699, 'round_b': 0.531, 'round_c': 0.364, 'knoll': 0.631, 'hq': 0.476, 'bunker': 0.456}
CUTF = {'uneven_b': 0.12, 'log_a': 0.1, 'log_b': 0.14} # (more of the foot cut: a thicker earth patch)
WK = {'uneven_c': 0.72} # (a taller model: a little narrower than the sprite it takes the place of)
SFIX = {'log_a': 0.5, 'log_b': 0.5} # (the trunks: one length, whichever way they lie)
def cut(m, f=0.03):
    f = CUTF.get(m, f)
    if LO.get(m) is None: return None
    return json.dumps([[[-9, -9, -9], [9, LO[m] + (HI[m] - LO[m]) * f, 9]]])
def opaque_w(path):
    a = Image.open(path).getchannel('A').point(lambda v: 255 if v > 40 else 0).getbbox(); return a[2] - a[0]
def render(glb, out, yaw, S, px, snow=False, ruin=None, c=None):
    cmd = ['node', R, f'{M}/{glb}.glb', out, '--yaw', str(yaw), '--scale', str(S), '--px', str(px), '--sat', '0.92']
    if c: cmd += ['--cut', c]
    if snow: cmd += ['--snow']
    if ruin is not None: cmd += ['--ruin', str(ruin)]
    r = subprocess.run(cmd, capture_output=True, text=True); open(out[:-5] + '.json', 'w').write(r.stdout)
    if r.returncode: raise RuntimeError(f'{out}: {r.stderr[-400:]}')
# the jobs: name, model, yaw, the old sprite whose width it takes, its px (render scale), snow, ruin seed
J = []
for v in range(4): J += [(f'hedge{v}', ('hedge_a', 'hedge_b')[v % 2], v * 1.6, f'hedge{v}', 6, False, None), (f'hedge{v}_s', ('hedge_a', 'hedge_b')[v % 2], v * 1.6, f'hedge{v}_s', 6, True, None)]
for v in range(4): J += [(f'scrub{v}', 'scrub', v * 1.57, f'scrub{v}', 6, False, None), (f'scrub{v}_s', 'scrub', v * 1.57, f'scrub{v}_s', 6, True, None)]
for v in range(3): J += [(f'reeds{v}', 'reeds', v * 2.1, f'reeds{v}', 6, False, None), (f'reeds{v}_s', 'reeds', v * 2.1, f'reeds{v}_s', 6, True, None)]
for v in range(4): J += [(f'rock{v}', 'rock', v * 1.57, f'rock{v}', 6, False, None), (f'rock{v}_s', 'rock', v * 1.57, f'rock{v}_s', 6, True, None)]
for kind, model in (('boulder', 'crag'), ('round', 'round'), ('knoll', 'knoll')):
    for size in (1, 2, 3):
        for v in range(3):
            # (three different shapes for each kind: one model repeated looked like a pattern - rounded boulders alone, a
            # cluster, a low broad one; crags, and a lichened boulder among them)
            m = ('round', 'round_b', 'round_c')[v] if kind == 'round' else ('crag', 'crag', 'rock')[v] if kind == 'boulder' else model
            yaw = (0, 2.4, 5.6)[size - 1] if m == 'round_b' else v * 2.1 + size # (the cluster from a side where its smaller stones show)
            J += [(f'{kind}{size}_{v}', m, yaw, f'{kind}{size}_{v}', 6, False, None), (f'{kind}{size}_{v}_s', m, yaw, f'{kind}{size}_{v}_s', 6, True, None)]
# uneven boulders (most of the field's boulders: the round ones repeated looked like a pattern), as wide as the round ones
for size in (1, 2, 3):
    for v in range(3):
        m, yaw = ('uneven_a', 'uneven_b', 'uneven_c')[v], v * 2.1 + size * 1.3
        J += [(f'uneven{size}_{v}', m, yaw, f'round{size}_{v}', 6, False, None), (f'uneven{size}_{v}_s', m, yaw, f'round{size}_{v}_s', 6, True, None)]
# fallen trunks, lying across the ground at different angles
for v in range(3): J += [(f'log{v}', ('log_a', 'log_b', 'log_a')[v], (0.6, 2.3, 4.4)[v], f'log{v}', 6, False, None), (f'log{v}_s', ('log_a', 'log_b', 'log_a')[v], (0.6, 2.3, 4.4)[v], f'log{v}_s', 6, True, None)]
for v in range(4): J += [(f'scree{v}', 'scree', v * 1.57, f'scree{v}', 6, False, None), (f'scree{v}_s', 'scree', v * 1.57, f'scree{v}_s', 6, True, None)]
for v in range(3): J += [(f'giant{v}', 'round', v * 2.1, f'giant{v}', 2, False, None), (f'giant{v}_s', 'round', v * 2.1, f'giant{v}_s', 2, True, None)]  # (the great boulders: massive and broad)
J += [('hq', 'hq', 3.1416, 'hq', 6, False, None), ('hq_s', 'hq', 3.1416, 'hq_s', 6, True, None)]
J += [('bunker', 'bunker', 3.1416, 'bunker', 6, False, None), ('bunker_s', 'bunker', 3.1416, 'bunker_s', 6, True, None),
      ('bunker_x', 'bunker', 3.1416, 'bunker_x', 6, False, 7), ('bunker_x_s', 'bunker', 3.1416, 'bunker_x_s', 6, True, 7)]
if ONLY: J = [j for j in J if any(j[0].startswith(o) for o in ONLY)]
# calibration: each model's opaque width at scale 1, px 2 (from the same side as its job; one per model and yaw)
cal = {}
def calib(model, yaw):
    k = (model, round(yaw, 3))
    if k not in cal:
        p = f'{OUT}/_cal_{model}_{k[1]}.webp'; render(model, p, yaw, 1, 2, c=cut(model)); cal[k] = opaque_w(p)
    return cal[k]
def job(j):
    name, model, yaw, old, px, snow, ruin = j
    w1 = calib(model, yaw)  # (px 2, scale 1)
    om = man[old]; ow = opaque_w(f'assets/props/{old}.png') * (px / om['scale'])  # the old sprite's width at this px
    S = SFIX.get(model) or round(ow * WK.get(model, 1) / (w1 * px / 2), 4)
    render(model, f'{OUT}/{name}.webp', yaw, S, px, snow, ruin, cut(model)); return f'{name} S={S}'
# the calibrations first (one at a time per model), then the renders three at a time
for j in J: calib(j[1], j[2])
with ThreadPoolExecutor(3) as ex:
    for r in ex.map(job, J): print(r, flush=True)
