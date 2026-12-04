#!/bin/bash
# The battlefield's trees and stumps from the Meshy models (art-src/meshy/trees/*.glb, from make-tree.py), rendered as the
# houses are (tools/render-glb: the game's camera and sun, the shadow on the ground; snow lying on what faces up with
# --snow) at the props' scale (6 sprite px per world px), the earth patch at each model's foot cut away. Writes
# <out>/<name>.webp and <out>/<name>.json (the anchor); install-trees.py puts them among the props.
#   tools/meshy/render-trees.sh <out dir>
set -e
OUT=$1; mkdir -p "$OUT"; M=art-src/meshy/trees; R=tools/render-glb/render.cjs
cut() { echo "[[[-9,$1,-9],[9,$2,9]]]"; }   # (the bottom slice of the model: y from its foot up to there)
run() { local name=$1 glb=$2 yaw=$3 S=$4 c=$5; shift 5
  node $R "$M/$glb.glb" "$OUT/$name.webp" --yaw $yaw --scale $S --px 6 --sat 0.92 --cut "$c" "$@" > "$OUT/$name.json"; echo "$name"; }
BA=$(cut -9 -0.895); BB=$(cut -9 -0.893); BW=$(cut -9 -0.893); DT=$(cut -9 -0.876); ST=$(cut -9 -0.772)
# birches in leaf (two trees, each from three sides) and bare under snow; the shattered dead trees; the stumps
run birch0 birch_leaf_a 0 0.68 "$BA"; run birch1 birch_leaf_b 0 0.79 "$BB"; run birch2 birch_leaf_a 2.1 0.68 "$BA"
run birch3 birch_leaf_b 2.1 0.79 "$BB"; run birch4 birch_leaf_a 4.2 0.68 "$BA"; run birch5 birch_leaf_b 4.2 0.79 "$BB"
for i in 0 1 2 3 4 5; do run birch${i}_s birch_bare $(python3 -c "print($i*1.05)") 0.74 "$BW" --snow; done
run tree0 dead_tree 0 0.7 "$DT"; run tree1 dead_tree 2.6 0.7 "$DT"
run tree0_s dead_tree 0 0.7 "$DT" --snow; run tree1_s dead_tree 2.6 0.7 "$DT" --snow
for i in 0 1 2 3; do y=$(python3 -c "print($i*1.57)"); run stump$i stump $y 0.35 "$ST"; run stump${i}_s stump $y 0.35 "$ST" --snow; done
