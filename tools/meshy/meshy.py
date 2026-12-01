#!/usr/bin/env python3
"""Small Meshy API client (the key is added by the session's network proxy)."""
import json, sys, time, base64, urllib.request
API = 'https://api.meshy.ai/openapi'
H = {'Authorization': 'Bearer proxy-injected', 'Content-Type': 'application/json'}
def req(method, path, body=None):
    r = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, headers=H, method=method)
    with urllib.request.urlopen(r, timeout=120) as f: return json.loads(f.read())
def post(path, body): return req('POST', path, body)['result']
def wait(path, tid, every=8):
    while True:
        t = req('GET', f'{path}/{tid}')
        print(f"  {path} {t.get('status')} {t.get('progress')}%", flush=True)
        if t['status'] in ('SUCCEEDED', 'FAILED', 'CANCELED', 'EXPIRED'): return t
        time.sleep(every)
def datauri(path, mime=None):
    mime = mime or ('image/png' if path.endswith('.png') else 'image/jpeg' if path.endswith(('.jpg', '.jpeg')) else 'image/webp' if path.endswith('.webp') else 'model/gltf-binary')
    return f'data:{mime};base64,' + base64.b64encode(open(path, 'rb').read()).decode()
def get(url, out):
    urllib.request.urlretrieve(url, out); return out
