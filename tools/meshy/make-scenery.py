#!/usr/bin/env python3
"""A piece of the battlefield's scenery (bushes, rocks, the HQ dugout, a bunker) from a description: a reference image (Text to Image), then a textured model of it
(Image to 3D), as the houses were made. Resumable (task ids in art-src/meshy/scenery/meshy-tasks.json).
Usage: python3 tools/meshy/make-scenery.py <name>   ->  art-src/meshy/scenery/<name>.glb"""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from meshy import post, wait, datauri, get
name = sys.argv[1]
D = 'art-src/meshy/scenery'; os.makedirs(D, exist_ok=True)
TF = f'{D}/meshy-tasks.json'
def load(): return json.load(open(TF)) if os.path.exists(TF) else {}
def save(k, v):
    T = load(); T.setdefault(name, {})[k] = v; json.dump(T, open(TF, 'w'), indent=1)
PHOTO = ' The whole of it in frame, seen from the side at eye level, standing alone on a small patch of bare earth. Product photo on a plain light grey background, even soft light, no shadows.'
PROMPTS = {
  'hedge_a': 'A dense rounded clump of hawthorn hedge bushes, about 3 metres wide and 2 metres tall, thick tangled twigs and branches packed with small dark green leaves, irregular and wild, a few gaps showing branches.',
  'hedge_b': 'A wide low wild hedgerow bush of mixed blackthorn and hazel, about 4 metres long and 1.8 metres tall, untidy and dense, small green leaves, twiggy outline.',
  'scrub': 'A low scrubby bush on dry open ground, about 1.5 metres tall and 2 metres wide, sparse wiry branches with small grey-green leaves, partly dry and dead, ragged.',
  'reeds': 'A clump of tall common reeds and bulrushes growing at the edge of a marsh, about 2 metres tall, many thin green and straw-coloured stems and long narrow leaves, several brown bulrush heads.',
  'rock': 'A single weathered grey limestone boulder about 1 metre across, rough cracked surface with patches of lichen and moss.',
  'crag': 'A large jagged grey limestone rock outcrop, angular and fractured with sharp edges and deep cracks, weathered, some lichen, about 3 metres high.',
  'round': 'A large rounded grey granite boulder, smoothly weathered, with a few cracks, patches of lichen and moss, about 2 metres high.',
  'round_b': 'A cluster of two or three rounded grey granite boulders of different sizes lying together, the largest about 1.5 metres high, smoothly weathered, cracked, with patches of moss and lichen, the small ones half sunk in the ground.',
  'round_c': 'A low broad flat-topped grey granite boulder, half buried in the ground, about 2.5 metres wide and 1 metre high, weathered and rounded at the edges, split by a deep crack, with moss and lichen and a few small stones beside it.',
  'uneven_a': 'A large irregular grey limestone boulder, lumpy and uneven with flat broken faces and blunt angular edges, wider than it is tall, about 2 metres across and 1.3 metres high, weathered and cracked, patches of moss and lichen, a few small broken stones at its foot.',
  'uneven_b': 'A low uneven grey rock, broken and blocky with a sloping top and one steep fractured face, irregular in outline, about 2.5 metres long and 1 metre high, weathered, cracked, moss in the cracks, half sunk in the ground.',
  'uneven_c': 'Two irregular angular grey boulders leaning against each other, uneven lumpy shapes with broken faces, the larger about 1.6 metres high, weathered limestone with lichen and moss, a few small stones around them.',
  'log_a': 'A fallen tree trunk lying flat on the ground, about 5 metres long and 40 centimetres thick, rough dark grey-brown oak bark partly peeling, one end snapped off and splintered into pale jagged wood, the other end sawn, two short broken-off branch stubs.',
  'log_b': 'A shell-shattered tree trunk lying on the ground, about 4 metres long, thick rough dark bark, both ends torn and splintered with long pale wood splinters, a broken branch sticking up from its side, a few strips of bark lying beside it.',
  'knoll': 'A small rocky outcrop of grey limestone grown over with grass and moss, with three or four small dwarf mountain pine and spruce trees growing on and around it.',
  'scree': 'A scatter of loose broken grey stones and angular rock fragments lying flat on the ground, a low spread of rubble about 3 metres across, small and large pieces.',
  'hq': 'A First World War front-line battalion headquarters dugout: a low earth-covered bunker revetted with rows of sandbags, a timber-framed doorway with steps going down, a roof of earth and corrugated iron covered with camouflage netting, a small stovepipe.',
  'bunker': 'A First World War German concrete machine-gun pillbox: a squat low blockhouse of weathered, stained grey concrete with a thick slab roof and a narrow horizontal firing slit, earth banked against its lower walls, a few sandbags.',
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
