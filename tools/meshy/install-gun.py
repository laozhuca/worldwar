#!/usr/bin/env python3
"""Copy the rendered field-gun sprites into assets/props and record their size, anchor and scale.  Usage: install-gun.py <out dir> <jobs.json>"""
import json, sys
from PIL import Image
# a balance toward olive drab: the sky light leaves the render's paint a little blue-grey
GRADE = (1.03, 1.05, 0.86)
def grade(im):
    r, g, b, a = im.split()
    r, g, b = (ch.point(lambda v, k=k: min(255, int(v * k + 0.5))) for ch, k in zip((r, g, b), GRADE))
    return Image.merge('RGBA', (r, g, b, a))
jobs = json.load(open(sys.argv[2])); man = json.load(open('assets/props/manifest.json'))
for j in jobs:
    grade(Image.open(f"{sys.argv[1]}/{j['name']}.png").convert('RGBA')).save(f"assets/props/{j['name']}.png")
    man[j['name']] = {'w': j['w'], 'h': j['h'], 'ax': j['ax'], 'ay': j['ay'], 'scale': j['scale']}
json.dump(man, open('assets/props/manifest.json', 'w'), indent=1); print(len(jobs), 'gun sprites installed')
