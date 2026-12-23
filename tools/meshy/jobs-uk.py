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
def add(name, clip, t, view='a', rifle='hands', inPlace=True, rot=0.0, like=None, **extra):
    m = man.get(name) or man[like or 'walk0_' + view]   # (a pose the old sprites did not have: the size of a like one)
    size = extra.pop('size', None) or dict(w=round(m['w'] * X), h=round(m['h'] * X), ax=round(m['ax'] * X), ay=round(m['ay'] * X))
    jobs.append(dict(name=name, clip=clip, t=min(t, D[clip] * 0.999), view=view, rifle=rifle, inPlace=inPlace, rot=rot, scale=SCALE, **size, **extra))
AIM = math.radians(67.6)   # (the firing clip's rifle, measured off his facing)
PIT, TWALK = 1.12, 1.22   # in a trench: the parapet this far above his feet (the old renderer's figures)
for v in 'ab':
    for i in range(8):
        add(f'walk{i}_{v}', 'walkhip', 1.0 + 1.3 * i / 8, v, 'hands', bayonet=True)       # rifle carried low in both hands (one stride: 1.3 s)
        add(f'walks{i}_{v}', 'walkfire', 1.2 * i / 8, v, 'forward', bayonet=True)     # (one stride of the walking fire, rifle levelled, bayonet fixed)
        add(f'walkt{i}_{v}', 'walkport', 1.0 + 1.2667 * i / 8, v, 'hands', bayonet=True)  # (a third gait: the rifle up at the ready; stride 1.27 s)
        add(f'charge{i}_{v}', 'charge', D['charge'] * i / 8, v, 'forward', bayonet=True)
        add(f'twalk{i}_{v}', 'walkhip', 1.0 + 1.3 * i / 8, v, 'hands', bayonet=True, pit=TWALK)   # along the trench floor
        # climbing out (and, played backwards, in), in two parts: up the wall face - hands flat on the parapet at chest
        # height, pushing himself up - then over the edge - a knee on top, up onto his feet on the ground. A Text to
        # Motion clip ('mantle'): his feet rise 1.42 m and he moves 0.5 m on, the parapet a step ahead of where he starts
        t = 0.4 + 3.2 * i / 7   # (from when his hands are on the edge: the clip opens reaching up)
        add(f'tclimb{i}_{v}', 'mantle', t, v, 'slung', False, pit=1.42, ground=t >= 2.8)
    # through the wire: picking his way, stooped, high-stepping, the rifle held up (one two-step cycle, 1.67 s), and
    # stopping to free a leg caught on the barbs (Text to Motion; his feet drift upward over the clips: snapped down)
    for i in range(8): add(f'wire{i}_{v}', 'wirecross', 0.5 + 1.667 * i / 8, v, 'hands', snap=True)
    for i, t in enumerate([0.8, 1.3, 1.8, 2.4]): add(f'wiresnag{i}_{v}', 'wiresnag', t, v, 'hands', snap=True)
    for i in range(6): add(f'crawl{i}_{v}', 'crawl', 3.9 * i / 6, v, 'hands', snap=True)
    # aiming (Text to Motion: he stands side-on, his rifle 67.6 degrees off the way the clip faces him): turned so the
    # rifle points the way he faces in the game
    for i, t in enumerate([1.0, 1.45, 2.3, 2.8]): add(f'fire{i}_{v}', 'fire', t, v, rot=AIM)    # 0 aiming, 1 the kick, 2-3 the bolt
    add(f'stand0_{v}', 'clean', 0.05, v, 'orderL')                                    # standing up straight at ease, the rifle grounded by his left foot, his left hand on it (the smoking clip stoops)
    add(f'trench0_{v}', 'fire', 1.0, v, pit=PIT, rot=AIM)                                        # aiming over the parapet
    add(f'prone0_{v}', 'crawl', 0.0, v, snap=True)
    for i, t in enumerate([1.0, 2.2]): add(f'dig{i}_{v}', 'dig', t, v, 'spade')
    for idle, rifle in (('smoke', 'slung'), ('clean', 'upright'), ('helmet', 'slung')):
        for i in range(4):
            t = D[idle] * (0.1 + 0.8 * i / 3)
            add(f'{idle}{i}_{v}', idle, t, v, rifle)
            add(f't{idle}{i}_{v}', idle, t, v, rifle, pit=PIT)
    add(f'dead0_{v}', 'fall_forward', D['fall_forward'], v, 'none', False)
CORPSE = dict(w=388, h=324, ax=194, ay=222)  # a body's frame: the falls' (sizes at SCALE 8)
# shot down: v0 back, v1 face, v2 side, v3 knees, v4 stagger; 8 headings (d x 45 degrees); 6 frames to the ground
FALL = {0: 'fall_backward', 1: 'fall_forward', 2: 'fall_forward', 3: 'fall_forward', 4: 'fall_backward'}
for v, clip in FALL.items():
    for d in range(8):
        for f in range(6): add(f'fall_v{v}_d{d}_f{f}', clip, D[clip] * (0.12 + 0.88 * f / 5), 'a', 'none', False, -d * math.pi / 4)
for v, clip in {0: 'fall_backward', 1: 'fall_forward', 2: 'fall_forward'}.items():
    for d in range(8): add(f'corpse_v{v}_d{d}', clip, D[clip], 'a', 'none', False, -d * math.pi / 4, size=CORPSE)  # (the frame of the falls: a man falling back ends a metre from where he stood)
# torn by a shell (v3 a leg gone, v4 an arm, v5 both legs): the dead man's lying pose with the limb's bone shrunk to nothing
TORN = {3: ('fall_backward', ['RightUpLeg']), 4: ('fall_forward', ['LeftArm']), 5: ('fall_backward', ['LeftUpLeg', 'RightUpLeg'])}
for v, (clip, gone) in TORN.items():
    for d in range(8): add(f'corpse_v{v}_d{d}', clip, D[clip], 'a', 'none', False, -d * math.pi / 4, size=CORPSE, hide=gone)
# the pieces a shell throws (4 headings): a leg, an arm - the man shrunk to nothing but that limb, lying - and his rifle
for d in range(4):
    add(f'part_leg_d{d}', 'fall_backward', D['fall_backward'], 'a', 'none', True, -d * math.pi / 2, only=['RightUpLeg'], center=['RightUpLeg', 'RightFoot'])
    add(f'part_arm_d{d}', 'fall_forward', D['fall_forward'], 'a', 'none', True, -d * math.pi / 2, only=['LeftArm'], center=['LeftArm', 'LeftHand'])
    add(f'part_rifle_d{d}', 'fall_forward', D['fall_forward'], 'a', 'lying', True, -d * math.pi / 2, only=['-'])
# the dead in the sea (Gallipoli; the British only - FLOAT=1): lying as on land, sunk to the waterline
import os
if os.environ.get('FLOAT'):
    for v, clip in {0: 'fall_backward', 1: 'fall_forward', 2: 'fall_forward'}.items():
        for d in (0, 2, 5): add(f'float_v{v}_d{d}', clip, D[clip], 'a', 'none', False, -d * math.pi / 4, size=CORPSE, pit=0.12, ground=True, waterline=True)
# shot down in the wire: he slumps forward over it and hangs there, facing the way he was going (Text to Motion: the
# blow at 1.2 s, folded over by 3.0 s, his feet off the ground, his weight on the wire); lowered 0.35 m to the height
# of an entanglement; his rifle dropped
for d in range(8):
    for f in range(6): add(f'fallw_d{d}_f{f}', 'hangfold', 1.2 + 1.8 * f / 5, 'a', 'none', True, -d * math.pi / 4, like='fall_v1_d0_f0', pit=0.35, ground=True)
    add(f'corpsew_d{d}', 'hangfold', 3.9, 'a', 'none', True, -d * math.pi / 4, like='fall_v1_d0_f0', pit=0.35, ground=True)
# the MG team and the gun crews: the Vickers and its tripod carried on the shoulder (a walk with a load on the right
# shoulder, stride 1.1 s), kneeling at a mounting (setting up, packing up, laying planks), the loader (0 stooping for
# the shell, 1 lifting it, 2 carrying it, 3 ramming it home), hands over ears as the gun fires, and the MG gunner
# lying at the gun's grips (Text to Motion clips; the gun, the tripod and the shell are props)
for v in 'ab':
    for i in range(8):
        add(f'carrymg{i}_{v}', 'carry', 1.0 + 1.1 * i / 8, v, 'slung', carry='vickers')
        add(f'carrytri{i}_{v}', 'carry', 1.0 + 1.1 * i / 8, v, 'slung', carry='tripod')
    for i, t in enumerate([0.8, 1.6, 2.4, 3.2]): add(f'mgwork{i}_{v}', 'mgwork', t, v, 'none')
    for i, t in enumerate([2.8, 3.6, 1.2, 1.8]): add(f'gunload{i}_{v}', 'gunload', t, v, 'none', carry='shell')
    add(f'ears0_{v}', 'ears', 1.2, v, 'none')
    add(f'mgprone0_{v}', 'mgprone', 1.0, v, 'none', like='prone0_' + v)
    # the MG's No. 1: sat on the ground behind the gun, legs out either side of it, leaning forward with his hands on its
    # grips (a Text to Motion clip sat on a chair: his knees straightened and lowered 0.55 m to the ground), placed at a
    # gun drawn 1.235x the men's scale, as the game draws it, then the gun hidden; the sprite's anchor is the gun's own
    for i, t in enumerate([0.8, 1.6, 2.4, 3.2]): add(f'mggun{i}_{v}', 'mgground', t, v, 'none', carry='mgguide', gunner=True, gunScale=1.2346, legsOut=True, pit=0.55, ground=True, size=dict(w=500, h=420, ax=250, ay=300))
# the Christmas Truce (TRUCE=1; the British and the Germans): no rifle - a gift in both hands (r a parcel in red paper, g in green,
# t a little fir tree, o a string of baubles; n bare-handed), walking (the walk with the hands before the chest; bare-handed,
# the plain walk) and standing (holding it: Text to Motion 'offer'), in the open and along a trench; and the football:
# a jog after the ball, and the kick (run-up, the leg swung through, the follow-through)
if os.environ.get('TRUCE'):
    for v in 'ab':
        for g in 'rgton':
            for tr, pit in (('', 0), ('t', TWALK)):
                for i in range(8):
                    if g == 'n': add(f'{tr}xw{g}{i}_{v}', 'walk_basic', D['walk_basic'] * i / 8, v, 'none', pit=pit)
                    else: add(f'{tr}xw{g}{i}_{v}', 'walkport', 1.0 + 1.2667 * i / 8, v, 'none', carry='gift-' + g, pit=pit)
            for tr, pit in (('', 0), ('t', PIT)):
                for i, t in enumerate([0.3, 1.6, 2.8, 4.0]): add(f'{tr}xs{g}{i}_{v}', 'offer', t, v, 'none', carry=None if g == 'n' else 'gift-' + g, pit=pit)
        for i in range(8): add(f'xrun{i}_{v}', 'jog', 1.0 + 0.25 * i, v, 'none')
        for i, t in enumerate([0.8, 1.2, 1.5, 1.8]): add(f'xkick{i}_{v}', 'kick', t, v, 'none')
# the diagonal views (DIAG=1, alone): c (+x-y, side on to the right; mirrored in the game for the left), d (+x+y, toward the
# camera), e (-x-y, away) - with the mirrored a and b, eight ways - for the poses a man is seen in facing any way in the open
if os.environ.get('DIAG'):
    base = {j['name']: j for j in jobs}
    jobs = []
    DIAG = [('stand', 1), ('walk', 8), ('walks', 8), ('walkt', 8), ('charge', 8), ('crawl', 6), ('fire', 4), ('prone', 1), ('carrymg', 8), ('carrytri', 8)]
    DIAG += [(f'{t}{idle}', 4) for idle in ('smoke', 'clean', 'helmet') for t in ('', 't')]  # (the idle animations, in the open and in a trench)
    for v in 'cde':
        for pose, frames in DIAG:
            for i in range(frames):
                j = dict(base[f'{pose}{i}_a'], name=f'{pose}{i}_{v}', view=v)
                j['w'] = round(j['w'] * 1.15); j['ax'] = round(j['ax'] * 1.15)  # (a little wider: side on, his rifle runs across the frame)
                jobs.append(j)
json.dump(jobs, open(sys.argv[1] if len(sys.argv) > 1 else 'jobs.json', 'w'))
print(len(jobs), 'sprites')
