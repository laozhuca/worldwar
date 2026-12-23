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

The diagonal views (8 directions with the mirrored ones) of the poses seen facing every way in the open: `DIAG=1 python3
tools/meshy/jobs-uk.py /tmp/diag.json`, rendered and installed the same way for each nation, then
`python3 tools/strip-shadows.py "assets/soldiers/*/*_[cde]*.png"` (the game casts the men's shadows itself).

The clips are the Meshy animations (presets and Text to Motion), taken out of Meshy's animation files (each a
full copy of the model) by `export-clips.cjs` and applied to the one rigged model.

`meshy.py` is a small API client (the key comes from the environment's network proxy, never from code).

## The other nations

Each nation's man is made from its reference art (`art-src/soldier-<nation>.webp`) the same way, and animated with
the British clips (every Meshy rig has the same skeleton, so `uk_clips.json` fits them all, and no motion is bought
again). The sprite jobs are the British ones (`jobs-uk.py`).

    python3 tools/meshy/make-nation.py germany        # A-pose image, model, remesh, rig -> art-src/meshy/germany/germany_rigged.glb
    cp art-src/meshy/germany/germany_rigged.glb tools/meshy/
    node tools/meshy/sprites.cjs germany_rigged.glb /tmp/jobs.json /tmp/out_germany uk_clips.json
    python3 tools/meshy/install.py /tmp/out_germany germany /tmp/jobs.json && node scripts/pack-atlases.mjs soldiers-germany

`install.py` gives every nation the British colour balance (it corrects the render's lighting), and each its old
sprites' brightness and saturation, moved as the British ones were (measured before they are overwritten).
The fusiliers marins (`marins`) have no reference art of their own: they are made from the French one, in navy blue.
