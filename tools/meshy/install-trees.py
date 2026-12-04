#!/usr/bin/env python3
"""Put the rendered trees and stumps (render-trees.sh's <out>/<name>.webp + .json) among the props: assets/props/<name>.png
and their size and ground anchor in the props' manifest (render scale 6). Then: node scripts/pack-atlases.mjs props-bare props-snow
Usage: python3 tools/meshy/install-trees.py <out dir>"""
import json, os, sys
from PIL import Image
src = sys.argv[1]; man = json.load(open('assets/props/manifest.json')); n = 0
for f in sorted(os.listdir(src)):
    if not f.endswith('.webp'): continue
    name = f[:-5]; meta = json.load(open(os.path.join(src, name + '.json')))
    im = Image.open(os.path.join(src, f)).convert('RGBA')
    # warmed: the house renderer's light is cold and grey, and wood and leaves came out blue-grey (the references' browns
    # and greens back); a little less under snow
    k = (1.04, 1.0, 0.93) if name.endswith('_s') else (1.1, 1.03, 0.86)
    r, g, b, a = im.split(); r, g, b = (ch.point(lambda v, q=q: min(255, int(v * q + 0.5))) for ch, q in zip((r, g, b), k))
    im = Image.merge('RGBA', (r, g, b, a)); im.save(f'assets/props/{name}.png')
    man[name] = {'w': im.width, 'h': im.height, 'ax': meta['ax'], 'ay': meta['ay'], 'scale': 6}; n += 1
json.dump(dict(sorted(man.items())), open('assets/props/manifest.json', 'w'), indent=1); open('assets/props/manifest.json', 'a').write('\n')
print(n, 'trees and stumps installed')
