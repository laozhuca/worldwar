# Meshy soldiers (experiment)

Rigged, animated characters from the Meshy API, rendered to WorldWar's soldier sprites through the game's
isometric camera with three.js in headless Chromium.

Sources (models, references, Meshy task ids) are in `art-src/meshy/<nation>/`.

    cd tools/meshy && npm install            # three.js
    cd tools/meshy && python3 -m http.server 8765 &   # serves index.html + render.js
    python3 tools/meshy/jobs-uk.py /tmp/jobs.json      # which clip and moment makes each sprite
    cp art-src/meshy/uk/{uk_rigged.glb,rifle.glb,uk_clips.json} art-src/meshy/props/{vickers,tripod}.glb tools/meshy/   # (served from here; not committed twice)
    node tools/meshy/sprites.cjs uk_rigged.glb /tmp/jobs.json /tmp/out uk_clips.json
    python3 tools/meshy/install.py /tmp/out uk /tmp/jobs.json && node scripts/pack-atlases.mjs soldiers-uk

The clips are the Meshy animations (presets and Text to Motion), taken out of Meshy's animation files (each a
full copy of the model) by `export-clips.cjs` and applied to the one rigged model.

`meshy.py` is a small API client (the key comes from the environment's network proxy, never from code).
