#!/usr/bin/env python3
"""A nation's rigged soldier from its reference art (art-src/soldier-<nation>.webp), the way the British one was made:
an A-pose image of the same man (Image to Image), a textured model of it (Image to 3D), remeshed, then rigged.
The British animation clips (uk_clips.json) fit any Meshy-rigged man, so no animation is bought again.
Resumable: task ids are kept in art-src/meshy/<nation>/meshy-tasks.json.
Usage: python3 tools/meshy/make-nation.py <nation>     ->  art-src/meshy/<nation>/<nation>_rigged.glb"""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from meshy import post, wait, datauri, get
nation = sys.argv[1]
D = f'art-src/meshy/{nation}'; os.makedirs(D, exist_ok=True)
TF = f'{D}/meshy-tasks.json'
T = json.load(open(TF)) if os.path.exists(TF) else {}
def save(): json.dump(T, open(TF, 'w'), indent=1)
DESC = {
  'germany': 'German WWI infantryman: the same spiked leather Pickelhaube helmet, field-grey tunic and trousers, brown leather belt and Y-straps with ammunition pouches, pack with rolled greatcoat, bread bag, canteen, field-grey puttees and ankle boots',
  'france': 'French WWI infantryman (poilu): the same horizon-blue Adrian steel helmet, horizon-blue greatcoat with its front skirts, brown leather belt and straps with cartridge pouches, pack, haversack and canteen, blue puttees and ankle boots',
  'usa': 'American WWI doughboy: the same M1917 steel helmet, olive-drab wool tunic and breeches, khaki web cartridge belt and suspenders, pack, canteen, wrapped puttees and boots',
  'russia': 'Russian Imperial Army WWI infantryman: the same peaked cap, long khaki greatcoat, leather belt with pouches, rolled blanket over the shoulder, canteen, puttees and boots',
  'austria': 'Austro-Hungarian WWI infantryman: the same field cap (kepi) with badge, pike-grey tunic and trousers, brown leather belt and straps with pouches, pack with rolled greatcoat, canteen, grey puttees and ankle boots',
  'italy': 'Italian WWI infantryman: the same Adrian steel helmet, grey-green (grigio-verde) tunic and trousers, leather belt and straps with pouches, pack, canteen, grey-green puttees and ankle boots',
  'ottoman': 'Ottoman WWI infantryman: the same red fez, khaki tunic and breeches with red collar patches, leather belt and straps with pouches, pack with rolled blanket, canteen, khaki puttees and boots',
  'marins': 'French WWI fusilier marin (naval infantryman): a dark navy-blue sailor\'s cap with a red pompom on top, a dark navy-blue wool jacket and trousers, brown leather belt and straps with cartridge pouches, pack, haversack and canteen, dark blue puttees and ankle boots',
}[nation]
REF = f'art-src/soldier-{"france" if nation == "marins" else nation}.webp'
same = 'A' if nation == 'marins' else 'The same'
if 'apose' not in T:
    prompt = (f"{same} {DESC}, same face{' as this French soldier but in the navy uniform described' if nation == 'marins' else ''}. "
              "Full body, standing straight and facing the camera directly (front view), in an A-pose: arms held straight down and slightly "
              "away from the body at about 30 degrees, open empty hands with separated fingers, feet slightly apart. No rifle, no weapon, "
              "nothing in his hands, no rifle sling. Plain light grey studio background, even soft lighting, no shadows.")
    T['apose_prompt'] = prompt
    T['apose'] = post('/v1/image-to-image', {'ai_model': 'nano-banana-2', 'prompt': prompt, 'reference_image_urls': [datauri(REF, 'image/webp')], 'aspect_ratio': '1:1'}); save()
img = f'{D}/reference-apose.png'
if not os.path.exists(img):
    t = wait('/v1/image-to-image', T['apose'], 5); get(t['image_urls'][0], img)
if 'model3d' not in T:
    T['model3d'] = post('/v1/image-to-3d', {'image_url': datauri(img), 'ai_model': 'meshy-7.1', 'pose_mode': 'a-pose', 'should_texture': True, 'enable_pbr': False}); save()
t = wait('/v1/image-to-3d', T['model3d'], 15)
if t['status'] != 'SUCCEEDED': sys.exit(f'image-to-3d {t["status"]} {t.get("task_error")}')
if 'remesh' not in T:
    T['remesh'] = post('/v1/remesh', {'input_task_id': T['model3d'], 'target_formats': ['glb'], 'topology': 'triangle', 'target_polycount': 60000}); save()
t = wait('/v1/remesh', T['remesh'], 10)
if 'rig' not in T:
    T['rig'] = post('/v1/rigging', {'input_task_id': T['remesh'], 'height_meters': 1.75}); save()
t = wait('/v1/rigging', T['rig'], 10)
if t['status'] != 'SUCCEEDED': sys.exit(f'rigging {t["status"]} {t.get("task_error")}')
r = t['result']; url = r.get('rigged_character_glb_url') or next(v for k, v in r.items() if 'glb' in k and isinstance(v, str))
get(url, f'{D}/{nation}_rigged.glb'); print(nation, 'done', os.path.getsize(f'{D}/{nation}_rigged.glb'))
