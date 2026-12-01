# Meshy soldiers (experiment)

Rigged, animated characters from the Meshy API, rendered to WorldWar's soldier sprites through the game's
isometric camera with three.js in headless Chromium.

Sources (models, references, Meshy task ids) are in `art-src/meshy/<nation>/`.

    cd tools/meshy && npm install            # three.js
    cd tools/meshy && python3 -m http.server 8765 &   # serves index.html + render.js
    python3 tools/meshy/jobs-uk.py /tmp/jobs.json      # which animation frame makes each sprite
    # (copy art-src/meshy/uk/uk_anim1.glb and rifle.glb next to index.html first)
    node tools/meshy/sprites.cjs uk_anim1.glb /tmp/jobs.json /tmp/out
    python3 tools/meshy/install.py /tmp/out uk && node scripts/pack-atlases.mjs soldiers-uk

`meshy.py` is a small API client (the key comes from the environment's network proxy, never from code).
