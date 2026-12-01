#!/usr/bin/env python3
"""The British soldier's sprite jobs: which animation clip (and time) makes each game sprite.
The clips (art-src/meshy/uk/uk_clips.json) are applied to the rigged model (uk_rigged.glb).
Sizes and anchors follow the existing sprites, at render scale SCALE.  Writes jobs.json for sprites.cjs."""
import json, sys, math
man = json.load(open('assets/soldiers/uk/manifest.json'))
man = {k: (dict(m, w=m['w'] * 4 // m['scale'], h=m['h'] * 4 // m['scale'], ax=m['ax'] * 4 // m['scale'], ay=m['ay'] * 4 // m['scale'], scale=4) if m['scale'] != 4 else m) for k, m in man.items()}  # (the sizes at the old scale 4)
SCALE = 8  # render scale (sprite pixels per map pixel at zoom 1): twice the old sprites', for the detailed model
X = SCALE / 4
D = {c['name']: c['duration'] for c in json.load(open('art-src/meshy/uk/uk_clips.json'))}
jobs = []
def add(name, clip, t, view='a', rifle='hands', inPlace=True, rot=0.0, **extra):
    m = man[name]
    jobs.append(dict(name=name, clip=clip, t=min(t, D[clip] * 0.999), view=view, rifle=rifle, inPlace=inPlace, rot=rot, scale=SCALE,
                     w=round(m['w'] * X), h=round(m['h'] * X), ax=round(m['ax'] * X), ay=round(m['ay'] * X), **extra))
PIT, TWALK = 1.12, 1.22   # in a trench: the parapet this far above his feet (the old renderer's figures)
for v in 'ab':
    for i in range(8):
        add(f'walk{i}_{v}', 'walk', D['walk'] * i / 8, v, 'slung')
        add(f'walks{i}_{v}', 'walkfire', 1.2 * i / 8, v, 'forward', bayonet=True)     # (one stride of the walking fire, rifle levelled, bayonet fixed)
        add(f'walkt{i}_{v}', 'walk_basic', D['walk_basic'] * i / 8, v, 'slung')       # (a third gait)
        add(f'charge{i}_{v}', 'charge', D['charge'] * i / 8, v, 'forward', bayonet=True)
        add(f'twalk{i}_{v}', 'walk', D['walk'] * i / 8, v, 'slung', pit=TWALK)        # along the trench floor
        # climbing out (and, played backwards, in): Meshy's Climbing Up Wall, from the trench floor (feet 1.27 m down)
        # to standing on top at the edge; his shadow once he is up on the ground
        t = 1.6 * i / 7   # (ending as he stands up on top, before the clip's last gesture)
        # the clip climbs a wall 0.3 m ahead of him and stays there; the parapet is ~0.5 m ahead of where the climb
        # starts (as in the old climb): his hands meet it, and as he comes over the top he moves on onto the ground
        u = min(1.0, max(0.0, (t - 1.0) / 0.6)); u = u * u * (3 - 2 * u)
        add(f'tclimb{i}_{v}', 'climb_wall', t, v, 'slung', False, pit=1.27, ground=t >= 1.5, fwd=0.2 + 0.55 * u)
    for i in range(6): add(f'crawl{i}_{v}', 'crawl', 3.9 * i / 6, v, 'hands', snap=True)
    for i, t in enumerate([1.0, 1.45, 2.3, 2.8]): add(f'fire{i}_{v}', 'fire', t, v)    # 0 aiming, 1 the kick, 2-3 the bolt
    add(f'stand0_{v}', 'smoke', 2.94, v, 'orderL')                                    # at ease, the rifle grounded by his left foot, his left hand on it
    add(f'trench0_{v}', 'fire', 1.0, v, pit=PIT)                                        # aiming over the parapet
    add(f'prone0_{v}', 'crawl', 0.0, v, snap=True)
    for i, t in enumerate([1.0, 2.2]): add(f'dig{i}_{v}', 'dig', t, v, 'spade')
    for idle, rifle in (('smoke', 'slung'), ('clean', 'upright'), ('helmet', 'slung')):
        for i in range(4):
            t = D[idle] * (0.1 + 0.8 * i / 3)
            add(f'{idle}{i}_{v}', idle, t, v, rifle)
            add(f't{idle}{i}_{v}', idle, t, v, rifle, pit=PIT)
    add(f'dead0_{v}', 'fall_forward', D['fall_forward'], v, 'none', False)
# shot down: v0 back, v1 face, v2 side, v3 knees, v4 stagger; 8 headings (d x 45 degrees); 6 frames to the ground
FALL = {0: 'fall_backward', 1: 'fall_forward', 2: 'fall_forward', 3: 'fall_forward', 4: 'fall_backward'}
for v, clip in FALL.items():
    for d in range(8):
        for f in range(6): add(f'fall_v{v}_d{d}_f{f}', clip, D[clip] * (0.12 + 0.88 * f / 5), 'a', 'none', False, -d * math.pi / 4)
for v, clip in {0: 'fall_backward', 1: 'fall_forward', 2: 'fall_forward'}.items():
    for d in range(8): add(f'corpse_v{v}_d{d}', clip, D[clip], 'a', 'none', False, -d * math.pi / 4)
json.dump(jobs, open(sys.argv[1] if len(sys.argv) > 1 else 'jobs.json', 'w'))
print(len(jobs), 'sprites')
