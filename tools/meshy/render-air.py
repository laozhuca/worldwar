#!/usr/bin/env python3
"""The bombers and their bomb (art-src/meshy/air/*.glb, Meshy models) rendered for the air raids through the game's
camera (tools/render-glb): each bomber in the 8 headings d (as the tank: yaw pi/4 + (5 - d) pi/4), drawn without a
shadow under it (it flies) - and, apart, the shadow it casts (laid on the ground below it by the game); the bomb in
the 8 headings at two moments of its fall (p0 its nose just tipping down, p1 nearly straight down).
Writes assets/props/<name>.png and their entries in assets/props/manifest.json (packed into the units atlas).
Usage: python3 tools/meshy/render-air.py   then   node scripts/pack-atlases.mjs units"""
import json, math, os, subprocess, tempfile
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
M, R, OUT = 'art-src/meshy/air', 'tools/render-glb/render.cjs', 'assets/props'
TMP = tempfile.mkdtemp()
# model, side (c: the Central Powers, e: the Entente), scale (tiles per model unit: a wingspan of about 4.5 tiles), px per tile
PLANES = [('german', 'c', 2.4, 2), ('ally', 'e', 2.4, 2)]
# each bomber's two propellers (the model's coordinates: x forward is -x, y up, z across): their blades left out of the
# picture (rings) and the discs they sweep located in it (props), so the game draws them spinning
PROPS = {
    'german': {'hubs': [(-0.5, 0.04, -0.22), (-0.5, 0.04, 0.216)], 'x': [-0.62, -0.47], 'r': [0.03, 0.155], 'disc': 0.14},
    'ally': {'hubs': [(-0.5, 0.02, -0.19), (-0.5, 0.02, 0.2)], 'x': [-0.6, -0.47], 'r': [0, 0.165], 'disc': 0.16},
}
J = []
for d in range(8):
    yaw = math.pi / 4 + (5 - d) * math.pi / 4
    for glb, side, S, px in PLANES:
        J.append((f'plane_{side}_d{d}', glb, yaw, S, px, 'model', 0))
        J.append((f'plane_{side}_sh{d}', glb, yaw, S, px, 'shadow', 0))
    for k, pitch in enumerate((0.45, 1.2)):
        J.append((f'bomb_d{d}_p{k}', 'bomb', yaw, 0.33, 4, 'model', pitch))
def run(j):
    name, glb, yaw, S, px, air, pitch = j
    tmp = os.path.join(TMP, name + '.webp')
    cmd = ['node', R, f'{M}/{glb}.glb', tmp, '--yaw', str(yaw), '--scale', str(S), '--px', str(px), '--sat', '0.88', '--air', air]
    if pitch: cmd += ['--pitch', str(pitch)]
    P = PROPS.get(glb)
    if P:
        cmd += ['--rings', json.dumps([{'x': P['x'], 'y': h[1], 'z': h[2], 'r': P['r']} for h in P['hubs']])]
        cmd += ['--marks', json.dumps([{'p': list(h), 'r': P['disc']} for h in P['hubs']])]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode: raise RuntimeError(f'{name}: {r.stderr[-400:]}')
    info = json.loads(r.stdout.strip().splitlines()[-1])
    Image.open(tmp).save(os.path.join(OUT, name + '.png'), optimize=True)
    e = {'w': info['w'], 'h': info['h'], 'ax': info['ax'], 'ay': info['ay'], 'scale': px}
    if air == 'model' and info.get('at'): e['props'] = info['at'] # (each: its centre from the anchor, its ellipse's half-axes; px)
    return name, e
with ThreadPoolExecutor(4) as ex: res = list(ex.map(run, J))
man = json.load(open(f'{OUT}/manifest.json'))
for name, e in res: man[name] = e
json.dump(man, open(f'{OUT}/manifest.json', 'w'), indent=1)
print(len(res), 'sprites')
