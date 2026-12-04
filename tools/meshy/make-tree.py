#!/usr/bin/env python3
"""A tree or stump for the battlefield from a description: a reference image (Text to Image), then a textured model of it
(Image to 3D), as the houses were made. Resumable (task ids in art-src/meshy/trees/meshy-tasks.json).
Usage: python3 tools/meshy/make-tree.py <name>   ->  art-src/meshy/trees/<name>.glb"""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from meshy import post, wait, datauri, get
name = sys.argv[1]
D = 'art-src/meshy/trees'; os.makedirs(D, exist_ok=True)
TF = f'{D}/meshy-tasks.json'
def load(): return json.load(open(TF)) if os.path.exists(TF) else {}
def save(k, v):
    T = load(); T.setdefault(name, {})[k] = v; json.dump(T, open(TF, 'w'), indent=1)
PHOTO = ' The whole of it in frame, seen from the side at eye level, standing alone on a small patch of bare earth. Product photo on a plain light grey background, even soft light, no shadows.'
PROMPTS = {
  'birch_leaf_a': 'A single young silver birch tree in summer leaf, about 6 metres tall: a slender white trunk with black bark markings, thin branches rising and drooping at their tips, a light, open, airy crown of small bright green leaves with sky showing through.',
  'birch_leaf_b': 'A single mature silver birch tree in summer leaf, about 9 metres tall: a white trunk with black fissured bark near its foot, dividing into two stems, an open crown of small green leaves hanging in loose layers on drooping twigs.',
  'birch_bare': 'A single silver birch tree in winter without any leaves, about 8 metres tall: a white trunk with black markings, a fine delicate tracery of bare thin branches and fine drooping twigs.',
  'dead_tree': 'A dead tree on a First World War battlefield, shattered by shellfire: a tall bare trunk about 5 metres high, its top snapped off in jagged splinters, a few broken leafless branches sticking out, bark stripped off in places showing pale splintered wood, scorched black in patches.',
  'stump': 'A tree stump on a First World War battlefield, about 1 metre tall, its top shattered by a shell into long jagged splinters of pale wood, torn bark hanging off, a little scorched.',
}
T = load().get(name, {})
if 'image' not in T:
    T['image'] = post('/v1/text-to-image', {'ai_model': 'nano-banana-2', 'prompt': PROMPTS[name] + PHOTO, 'aspect_ratio': '1:1'}); save('image', T['image'])
img = f'{D}/{name}-reference.png'
if not os.path.exists(img):
    t = wait('/v1/text-to-image', T['image'], 5); get(t['image_urls'][0], img)
if 'model' not in T:
    T['model'] = post('/v1/image-to-3d', {'image_url': datauri(img), 'ai_model': 'meshy-7.1', 'should_texture': True, 'enable_pbr': False}); save('model', T['model'])
t = wait('/v1/image-to-3d', T['model'], 15)
if t['status'] != 'SUCCEEDED': sys.exit(f'{name}: image-to-3d {t["status"]} {t.get("task_error")}')
get(t['model_urls']['glb'], f'{D}/{name}.glb'); print(name, 'done', os.path.getsize(f'{D}/{name}.glb'))
