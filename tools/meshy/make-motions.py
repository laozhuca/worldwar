# The Text to Motion clips for the British soldier, put on his rig (run from a folder holding task_rig.txt). ~13 credits each.
import sys, json, time; sys.path.insert(0, '.'); from meshy import *
P = {
 'crawl': ("A soldier crawls forward flat on his belly on the ground, a rifle held in both hands in front of him, pulling with his elbows and pushing with his knees, head kept low. Steady repeating crawl cycle.", 4),
 'fire': ("A soldier standing raises a bolt-action rifle to his right shoulder, aims along it, fires with a sharp recoil, pulls the bolt back and pushes it forward again, and aims again.", 4),
 'dig': ("A man digs a trench with a spade held in both hands: he pushes the spade into the ground with his foot, levers it, lifts the earth and throws it to his left, then repeats.", 4),
 'smoke': ("A soldier stands at ease, raises his right hand to his mouth to draw on a cigarette, lowers it and breathes out smoke, relaxed, weight on one leg.", 5),
 'clean': ("A soldier stands holding a rifle upright in front of him with his left hand and rubs it down with a cloth in his right hand, looking at it.", 5),
 'helmet': ("A tired soldier standing takes his steel helmet off with both hands, wipes his forehead with his sleeve, and puts the helmet back on his head.", 4),
 'climb': ("A soldier climbs out of a deep trench: he puts both hands on the edge above his chest, pulls himself up, gets one knee onto the edge, then the other foot, and stands up on top.", 4),
}
ids = {}
for k, (prompt, dur) in P.items():
    ids[k] = post('/v1/text-to-motion', {'prompt': prompt, 'mode': 'prime', 'duration': dur}); print(k, ids[k], flush=True)
json.dump(ids, open('motion_tasks.json', 'w'))
rig = open('task_rig.txt').read()
anim = {}
for k, tid in ids.items():
    t = wait('/v1/text-to-motion', tid, 10)
    print(k, t['status'], t.get('consumed_credits'), json.dumps(t.get('task_error')), flush=True)
    if t['status'] != 'SUCCEEDED': continue
    anim[k] = post('/v1/animations', {'rig_task_id': rig, 'motion_task_id': tid}); print('anim', k, anim[k], flush=True)
json.dump(anim, open('motion_anims.json', 'w'))
for k, aid in anim.items():
    a = wait('/v1/animations', aid, 10)
    print(k, a['status'], a.get('consumed_credits'), json.dumps(a.get('task_error')), flush=True)
    r = a.get('result') or {}
    if r.get('animation_glb_url'): get(r['animation_glb_url'], f'r3/uk_m_{k}.glb'); print('saved', k, flush=True)
print('MOTIONSDONE')
