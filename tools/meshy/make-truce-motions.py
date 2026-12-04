#!/usr/bin/env python3
"""The Christmas Truce's motions (Text to Motion, put on the British rig; every Meshy-rigged man shares its skeleton): holding
out a present and waving, a football jog and a kick. Saves art-src/meshy/uk/truce_<name>.glb (each the rigged man with the
motion); export-clips.cjs then adds them to uk_clips.json. ~13 credits each. Task ids in art-src/meshy/uk/meshy-tasks.json."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from meshy import post, wait, get
TF = 'art-src/meshy/uk/meshy-tasks.json'; T = json.load(open(TF)); rig = T['rig']; S = T.setdefault('truce', {})
P = {
  'offer': ("A soldier stands relaxed holding a small parcel in both hands in front of his chest, then holds it out at arm's length towards someone in front of him, draws it back to his chest, and then waves cheerfully with his right hand.", 5),
  'jog': ("A soldier jogs forward chasing a football: a light, easy running stride, arms swinging loosely at his sides, touching the ball on with small kicks of his feet. A repeating cycle.", 4),
  'kick': ("A soldier takes two quick running steps and kicks a football hard with his right foot, swinging the leg through and following through, arms out for balance.", 3),
}
for k, (prompt, dur) in P.items():
    S.setdefault(k, {})
    if 'motion' not in S[k]: S[k]['motion'] = post('/v1/text-to-motion', {'prompt': prompt, 'mode': 'prime', 'duration': dur}); json.dump(T, open(TF, 'w'), indent=1)
for k in P:
    t = wait('/v1/text-to-motion', S[k]['motion'], 10)
    if t['status'] != 'SUCCEEDED': sys.exit(f'{k}: {t["status"]} {t.get("task_error")}')
    if 'anim' not in S[k]: S[k]['anim'] = post('/v1/animations', {'rig_task_id': rig, 'motion_task_id': S[k]['motion']}); json.dump(T, open(TF, 'w'), indent=1)
for k in P:
    a = wait('/v1/animations', S[k]['anim'], 10)
    r = a.get('result') or {}
    if a['status'] != 'SUCCEEDED' or not r.get('animation_glb_url'): sys.exit(f'{k}: {a["status"]} {a.get("task_error")}')
    get(r['animation_glb_url'], f'art-src/meshy/uk/truce_{k}.glb'); print('saved', k, flush=True)
