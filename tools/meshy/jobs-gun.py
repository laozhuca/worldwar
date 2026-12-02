#!/usr/bin/env python3
"""The field gun's sprites (assets/props/gun_*, all armies): the Meshy 18-pounder in 8 headings x 8 wheel frames, laid
for firing (gun_d{d}_f{f}) and on the march (gun_t_..., the carriage tipped, trail up). Render scale 6 (twice the old
props'): drawn at the same size as before.  Writes jobs.json for sprites.cjs (run with GUN=gun18.glb)."""
import json, sys
jobs = [dict(name=f'gun{t}_d{d}_f{f}', gun=True, dir=d, frame=f, travel=bool(t), w=570, h=378, ax=282, ay=220, scale=6)
        for t in ('', '_t') for d in range(8) for f in range(8)]
json.dump(jobs, open(sys.argv[1] if len(sys.argv) > 1 else 'jobs.json', 'w')); print(len(jobs), 'sprites')
