#!/usr/bin/env python3
"""Copy the rendered field-gun sprites into assets/props and record their size, anchor and scale.  Usage: install-gun.py <out dir> <jobs.json>"""
import json, sys, shutil
jobs = json.load(open(sys.argv[2])); man = json.load(open('assets/props/manifest.json'))
for j in jobs:
    shutil.copy(f"{sys.argv[1]}/{j['name']}.png", f"assets/props/{j['name']}.png")
    man[j['name']] = {'w': j['w'], 'h': j['h'], 'ax': j['ax'], 'ay': j['ay'], 'scale': j['scale']}
json.dump(man, open('assets/props/manifest.json', 'w'), indent=1); print(len(jobs), 'gun sprites installed')
