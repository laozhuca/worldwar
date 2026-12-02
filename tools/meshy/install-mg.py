#!/usr/bin/env python3
"""The set-up machine gun prop (assets/props/mg_a|b.png, all armies): the Meshy Vickers on its tripod, rendered with
sprites.cjs at render scale 8 (jobs: name mg_a/mg_b, carry 'mgset', noman, w 600 h 480 ax 300 ay 300) and cropped
here; its sprite scale (4.8) draws it a little larger than life, like the old prop.  Usage: install-mg.py <out dir>"""
import json, sys
from PIL import Image
man = json.load(open('assets/props/manifest.json'))
for v in 'ab':
    Image.open(f'{sys.argv[1]}/mg_{v}.png').convert('RGBA').crop((210, 220, 410, 370)).save(f'assets/props/mg_{v}.png')
    man[f'mg_{v}'] = {'w': 200, 'h': 150, 'ax': 90, 'ay': 80, 'scale': 4.8}
json.dump(man, open('assets/props/manifest.json', 'w'), indent=1)
