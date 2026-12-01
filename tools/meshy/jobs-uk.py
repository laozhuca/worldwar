#!/usr/bin/env python3
"""The British soldier's sprite jobs: which Meshy animation (clip, time) each game sprite comes from.
Writes jobs.json for sprites.cjs; sizes and anchors are the existing sprites' (assets/soldiers/uk/manifest.json)."""
import json, sys
man = json.load(open('assets/soldiers/uk/manifest.json'))
man = {k: (dict(m, w=m['w'] * 4 // m['scale'], h=m['h'] * 4 // m['scale'], ax=m['ax'] * 4 // m['scale'], ay=m['ay'] * 4 // m['scale'], scale=4) if m['scale'] != 4 else m) for k, m in man.items()}  # (sizes at the old scale 4)
# clips in art-src/meshy/uk/uk_anim1.glb: (index, duration s)
CHARGE, WALK, WALKFIRE, CROUCH, VAULT, CRAWL, PRONE, KNEEL, FALLF, FALLB = range(10)
D = [0.5, 1.1667, 3.2667, 1.1333, 0.8, 6.9, 6.4, 6.8667, 2.1667, 3.5]
SCALE = 8  # render scale (sprite pixels per map pixel at zoom 1): twice the old sprites', for the detailed model
X = SCALE / 4
jobs = []
def add(name, clip, t, view='a', rifle='hands', inPlace=True, rot=0.0):
    m = man[name]; jobs.append(dict(name=name, clip=clip, t=t, view=view, rifle=rifle, inPlace=inPlace, rot=rot, scale=SCALE, w=round(m['w'] * X), h=round(m['h'] * X), ax=round(m['ax'] * X), ay=round(m['ay'] * X)))
for v in 'ab':
    for i in range(8):
        add(f'walk{i}_{v}', WALK, D[WALK] * i / 8, v, 'slung')
        add(f'walks{i}_{v}', WALKFIRE, 1.2 * i / 8, v)          # (one stride cycle of the walking fire)
        add(f'charge{i}_{v}', CHARGE, D[CHARGE] * i / 8, v)
    for i in range(6): add(f'crawl{i}_{v}', CRAWL, 1.6 * i / 6, v)
    for i in range(4): add(f'fire{i}_{v}', KNEEL, [0.4, 1.0, 1.6, 2.2][i], v)
    add(f'stand0_{v}', KNEEL, 0.4, v)
    add(f'prone0_{v}', PRONE, 0.5, v)
    add(f'dead0_{v}', FALLF, D[FALLF] * 0.999, v, 'none', False)
# shot down: v0 back, v1 face, v2 side, v3 knees, v4 stagger; 8 headings (d x 45 degrees); 6 frames to the ground
import math
FALL = {0: FALLB, 1: FALLF, 2: FALLF, 3: FALLF, 4: FALLB}
for v, clip in FALL.items():
    for d in range(8):
        for f in range(6): add(f'fall_v{v}_d{d}_f{f}', clip, D[clip] * (0.12 + 0.88 * f / 5) * 0.999, 'a', 'none', False, -d * math.pi / 4)
for v, clip in {0: FALLB, 1: FALLF, 2: FALLF}.items():
    for d in range(8): add(f'corpse_v{v}_d{d}', clip, D[clip] * 0.999, 'a', 'none', False, -d * math.pi / 4)
# the third walk: Meshy's basic walking (uk_walking.glb, clip 0, 1.067 s), a different gait, rifle slung
# (the Cautious Crouch Walk looked wrong for it); rendered in a second pass from that file: jobs with 'model'
for v in 'ab':
    for i in range(8): add(f'walkt{i}_{v}', 0, 1.0667 * i / 8, v, 'slung'); jobs[-1]['model'] = 'uk_walking.glb'
json.dump(jobs, open(sys.argv[1] if len(sys.argv) > 1 else 'jobs.json', 'w'))
print(len(jobs), 'sprites')
