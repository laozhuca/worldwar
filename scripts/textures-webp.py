#!/usr/bin/env python3
"""The game's textures as WebP (art-src/textures/*.png, from scripts/make-textures.mjs -> assets/textures/*.webp)."""
import os
from PIL import Image
src, dst = 'art-src/textures', 'assets/textures'
for f in sorted(os.listdir(src)):
    if f.endswith('.png'):
        out = os.path.join(dst, f[:-4] + '.webp'); Image.open(os.path.join(src, f)).convert('RGB').save(out, quality=92, method=6)
        print(out, os.path.getsize(out) // 1024, 'KB')
