// SDF models for WorldWar props. Each factory returns a scene for core.render().
import { sdBox2, sdRoundBox, sdCapsule, smin, vnoise, fbm, hash, clamp, mix, mix3 } from './core.mjs';
import { figureOf, K as MAN_K } from './soldier.mjs';

const TAU = Math.PI * 2;
const C = {
  bark: [0.2, 0.18, 0.16], barkDark: [0.08, 0.07, 0.065], lichen: [0.42, 0.44, 0.4],
  wood: [0.76, 0.66, 0.5], woodDark: [0.5, 0.42, 0.32],
  plank: [0.4, 0.34, 0.27], post: [0.2, 0.17, 0.14],
  burlap: [0.56, 0.52, 0.44], burlapDark: [0.36, 0.33, 0.28],
  rust: [0.36, 0.2, 0.12], rustLight: [0.55, 0.33, 0.2],
  concrete: [0.5, 0.5, 0.48], mud: [0.11, 0.1, 0.095], duck: [0.34, 0.28, 0.21],
  snow: [0.88, 0.91, 0.96], ice: [0.68, 0.74, 0.82], water: [0.05, 0.06, 0.075],
};
const snowAt = (x, y, z, nz, on, th = 0.5) => on && nz > th && fbm(x * 30, y * 30, z * 30, 2) > 0.32 - (nz - th) * 0.8;

// ===================================================================== trench tile
/**
 * One trench tile. mask bits: 1 = north (-y), 2 = east (+x), 4 = south (+y), 8 = west (-x).
 * level 1 hasty (sparse bags, flooded floor), 2 revetted + double sandbags + duckboards, 3 concrete.
 */
/**
 * dmg: shell damage. 0 intact; 1 damaged (walls slumped in, bags burst, boards gone, wreckage on the
 * floor); 2 wrecked (half filled in, a crater blown into the parapet, most of the revetment gone).
 */
export function trenchScene(mask, level, snow, v = 0, dmg = 0) {
  const seed = mask * 7 + level * 31 + v * 101 + 13 + dmg * 577;
  const R = (k, j = 0) => hash(seed, k, j);
  const W2 = 0.22, D = 0.25, CELL = 0.125;
  // randomness fades out toward the tile border so neighbouring tiles always join cleanly
  const fade = (x, y) => clamp((0.47 - Math.max(Math.abs(x), Math.abs(y))) / 0.13, 0, 1);
  const open0 = (x, y) => {
    let d = sdBox2(x, y, W2, W2);
    if (mask & 1) d = Math.min(d, sdBox2(x, y + 0.28, W2, 0.28));
    if (mask & 2) d = Math.min(d, sdBox2(x - 0.28, y, 0.28, W2));
    if (mask & 4) d = Math.min(d, sdBox2(x, y - 0.28, W2, 0.28));
    if (mask & 8) d = Math.min(d, sdBox2(x + 0.28, y, 0.28, W2));
    return d;
  };
  const wobAmp = level === 1 ? 0.11 : level === 2 ? 0.05 : 0.02;
  const open2 = (x, y) => open0(x, y) + (fbm(x * 6 + seed * 0.37, y * 6, 3.3, 3) - 0.5) * wobAmp * fade(x, y);
  const widen = level === 1 ? 0.08 : level === 2 ? 0.015 : 0;
  const openAt = (x, y, z) => open2(x, y) - widen * clamp(1 + z / D, 0, 1); // sloped, slumping walls
  const fill = dmg === 2 ? 0.07 : dmg === 1 ? 0.02 : 0; // earth blown back into the trench
  const floorZ = (x, y) => (level === 1
    ? -D + 0.04 + (fbm(x * 12 + seed, y * 12, 5.1, 3) - 0.4) * 0.14
    : -D + 0.012 + (vnoise(x * 25 + seed, y * 25, 2) - 0.5) * 0.012) + fill * (0.6 + 0.8 * fbm(x * 9 + seed, y * 9, 3.7, 2)) * fade(x, y);
  const WATER = -D + 0.065;
  const spoil = (x, y) => {
    const e = open2(x, y) - widen;
    if (e < 0 || e > 0.32) return 0;
    const prof = Math.sin(Math.PI * clamp((e - 0.01) / 0.3, 0, 1));
    const lump = (fbm(x * 10 + seed, y * 10, 7.7, 3) - 0.5) * 0.09 * fade(x, y);
    return Math.max(0, prof * ((level === 3 ? 0.02 : 0.045) + lump));
  };
  const along = (x, y) => {
    const h = 0.002;
    const gx = open0(x + h, y) - open0(x - h, y), gy = open0(x, y + h) - open0(x, y - h);
    return Math.abs(gy) > Math.abs(gx) ? [x, Math.sign(y) || 1] : [y, (Math.sign(x) || 1) + 2];
  };

  // -------- wall-foot slumps (earth that has fallen in) and clutter on the floor
  const arms = [[0, 0, 0]];
  if (mask & 1) arms.push([0, -0.21, 1]);
  if (mask & 2) arms.push([0.21, 0, 0]);
  if (mask & 4) arms.push([0, 0.21, 1]);
  if (mask & 8) arms.push([-0.21, 0, 0]);
  const pick = (k) => arms[Math.floor(R(k, 1) * arms.length)];
  const slumps = [];
  const nSlump = (level === 1 ? 2 + Math.floor(R(2) * 3) : level === 2 ? 1 + Math.floor(R(2) * 2) : Math.floor(R(2) * 2)) + dmg * 3;
  for (let k = 0; k < nSlump; k++) {
    const [ax, ay, vert] = pick(10 + k);
    const side = R(11 + k) < 0.5 ? -1 : 1, run = (R(12 + k) - 0.5) * (dmg ? 0.3 : 0.14), across = side * (W2 - 0.02);
    const px = ax + (vert ? across : run), py = ay + (vert ? run : across);
    // shell damage: big falls of earth from the walls, up to the parapet
    const big = dmg && k >= nSlump - dmg * 3;
    slumps.push([px, py, floorZ(px, py) + (big ? 0.05 + R(14 + k) * 0.06 : 0.01), big ? 0.08 + R(13 + k) * (dmg === 2 ? 0.08 : 0.05) : 0.05 + R(13 + k) * 0.05]);
  }
  // ground height of a crater blown into one wall top (wrecked works): a bowl with a raised lip
  const crater = dmg === 2 ? (() => { const [ax, ay, vert] = pick(60); const side = R(61) < 0.5 ? -1 : 1; const run = (R(62) - 0.5) * 0.2, across = side * (W2 + 0.06);
    return [ax + (vert ? across : run), ay + (vert ? run : across), 0.17 + R(63) * 0.05]; })() : null;
  const craterH = (x, y) => {
    if (!crater) return 0;
    const q = Math.hypot(x - crater[0], y - crater[1]) / crater[2];
    const n = (fbm(x * 14, y * 14, 8.1, 2) - 0.5) * 0.025;
    const bowl = q < 1 ? -0.11 * (1 - q * q) : 0;
    const lip = 0.045 * Math.exp(-(((q - 1.05) / 0.28) ** 2));
    return (bowl + lip + n * Math.min(1, q)) * fade(x, y);
  };
  const items = [];
  const nItems = (level === 1 ? 1 + Math.floor(R(3) * 3) : level === 2 ? 1 + Math.floor(R(3) * 3) : Math.floor(R(3) * 3)) + dmg * 3;
  const types = dmg ? ['plank', 'plank', 'bag', 'post', 'bag', 'crate'] : ['crate', 'ammo', 'casings', 'plank', 'bag', 'post'];
  for (let k = 0; k < nItems; k++) {
    const [ax, ay, vert] = pick(20 + k);
    const run = (R(21 + k) - 0.5) * 0.12, across = (R(22 + k) - 0.5) * 0.12;
    const px = ax + (vert ? across : run), py = ay + (vert ? run : across);
    items.push({ type: types[Math.floor(R(23 + k) * types.length)], x: px, y: py, a: R(24 + k) * Math.PI, fz: floorZ(px, py), vert });
  }
  const rot = (it, x, y) => { const dx = x - it.x, dy = y - it.y, c = Math.cos(it.a), s = Math.sin(it.a); return [dx * c + dy * s, -dx * s + dy * c]; };
  const itemD = (it, x, y, z) => {
    const [u, w] = rot(it, x, y), fz = Math.max(it.fz, level === 1 ? WATER - 0.02 : it.fz);
    switch (it.type) {
      case 'crate': return sdRoundBox(u, w, z - fz - 0.03, 0.05, 0.034, 0.03, 0.005);
      case 'ammo': return Math.min(sdRoundBox(u, w, z - fz - 0.012, 0.032, 0.018, 0.012, 0.003), sdRoundBox(u + 0.006, w - 0.004, z - fz - 0.036, 0.03, 0.017, 0.012, 0.003));
      case 'casings': { let d = 1; for (let i = 0; i < 4; i++) { const o = (i - 1.5) * 0.02; d = Math.min(d, sdCapsule(u, w, z, o, -0.015 + i * 0.006, fz + 0.007, o + 0.006, 0.015 + i * 0.004, fz + 0.007, 0.0065)); } return d; }
      case 'plank': return sdCapsule(u, w, z, -0.1, 0, fz + 0.01, 0.1, 0, fz + 0.03 + R(30) * 0.12, 0.009);
      case 'bag': return sdRoundBox(u, w, z - fz - 0.02, 0.055, 0.033, 0.02, 0.018);
      default: return sdCapsule(u, w, z, -0.08, 0, fz + 0.012, 0.08, 0.01, fz + 0.03, 0.013);
    }
  };
  const itemsD = (x, y, z) => {
    if (z > 0.2) return [z - 0.18, -1];
    let d = 1, id = -1;
    for (let k = 0; k < items.length; k++) { const q = itemD(items[k], x, y, z); if (q < d) { d = q; id = k; } }
    return [d, id];
  };

  // -------- earth: ground with spoil heaps, cut down to the floor, plus slumped earth
  const earth = (x, y, z) => {
    const top = (z - spoil(x, y) - craterH(x, y)) * 0.75;
    const hole = Math.max(openAt(x, y, z), floorZ(x, y) - z);
    let d = Math.max(top, -hole);
    // fallen earth: flattened, lumpy heaps against the walls
    for (const s of slumps) {
      const lump = (fbm(x * 22 + s[0] * 9, y * 22, z * 22, 3) - 0.5) * 0.05;
      d = smin(d, Math.hypot(x - s[0], y - s[1], (z - s[2]) * 2.2) - s[3] + lump, 0.04);
    }
    return d;
  };
  const water = (x, y, z) => (level === 1 ? Math.max(Math.abs(z - WATER) - 0.002, openAt(x, y, WATER) + 0.01) : 1);

  // -------- sandbags: jittered, slumped, burst or missing
  const bag = (s, q, z, zc, offset, row, side) => {
    const sc = s + offset, idx = Math.floor(sc / CELL);
    const cen = (idx + 0.5) * CELL - offset;
    const border = Math.abs(cen) + 0.07 > 0.5; // bags crossing the tile edge stay regular
    const hk = (j) => hash(idx, row * 7 + side, j, seed);
    if (!border) {
      const miss = (level === 1 ? 0.55 : 0.14) + dmg * 0.28;
      if (hk(1) < miss) return 0.05 + Math.abs(q) * 0.3;
    }
    let s1 = sc - (idx + 0.5) * CELL, qq = q, zz = z - zc;
    let hx = 0.058, hy = 0.034, hz = 0.024;
    if (!border) {
      qq += (hk(2) - 0.5) * 0.03; zz += (hk(3) - 0.5) * 0.012; s1 += (hk(4) - 0.5) * 0.02;
      const a = (hk(5) - 0.5) * 0.5, c = Math.cos(a), sn = Math.sin(a);
      [s1, qq] = [s1 * c + qq * sn, -s1 * sn + qq * c];
      const sc2 = 0.85 + hk(6) * 0.25; hx *= sc2; hy *= sc2;
      if (hk(7) < 0.18 + dmg * 0.25) { hz *= 0.55; hy *= 1.25; zz += 0.008; } // slumped / burst
    }
    const lump = (vnoise(s * 70 + idx * 3.1, q * 70, z * 70) - 0.5) * 0.009;
    return sdRoundBox(s1, qq, zz, hx, hy, hz, Math.min(hz, 0.021) * 0.9) + lump;
  };
  const bags = (x, y, z) => {
    if (z > 0.2) return z - 0.17;
    const e = open2(x, y) - widen;
    if (e < -0.03) return -e - 0.02;
    if (e > 0.22) return e - 0.17;
    const [s, side] = along(x, y);
    const base = spoil(x, y) * 0.6;
    if (level >= 3) {
      let d = sdRoundBox(0, e - 0.05, z - 0.035 - base, 1, 0.04, 0.035, 0.012) + (vnoise(x * 40, y * 40, z * 40) - 0.5) * 0.006;
      // chunks blown out of the parapet
      for (let k = 0; k < 3 + dmg * 3; k++) { const cx = (R(40 + k) - 0.5) * 0.6; d = Math.max(d, -(Math.hypot(s - cx, e - 0.05, z - 0.07) - (0.03 + dmg * 0.02) * fade(x, y) - 0.001)); }
      return d;
    }
    let d = bag(s, e - 0.05, z, 0.024 + base, 0, 0, side);
    if (level === 2) {
      d = Math.min(d, bag(s, e - 0.055, z, 0.07 + base, CELL / 2, 1, side));
      d = Math.min(d, bag(s, e - 0.115, z, 0.024 + base, CELL * 0.25, 2, side));
    }
    return d;
  };

  const sdf = (x, y, z) => Math.min(earth(x, y, z), bags(x, y, z), itemsD(x, y, z)[0], water(x, y, z));

  const shade = (x, y, z, nx, ny, nz) => {
    if (Math.abs(x) > 0.5 || Math.abs(y) > 0.5) return { kind: 'none' };
    // shellfire churns the snow into the mud: damaged works keep snow only in patches
    const snowy = snow && !(dmg && fbm(x * 6 + seed * 0.31, y * 6, 2.2, 2) < (dmg === 2 ? 0.85 : 0.6));
    const dE = earth(x, y, z), dB = bags(x, y, z), [dI, id] = itemsD(x, y, z), dW = water(x, y, z);
    const m = Math.min(dE, dB, dI, dW);
    const mudStain = fbm(x * 24 + 3, y * 24, z * 24, 3);
    if (m === dW) return snowy ? { kind: 'solid', col: mix3(C.ice, [0.9, 0.93, 0.97], fbm(x * 40, y * 40, 1) * 0.6), spec: 0.6, shin: 60 } : { kind: 'water', col: C.water, spec: 0 };
    if (m === dI) {
      if (snowAt(x, y, z, nz, snowy, 0.7)) return { kind: 'solid', col: C.snow };
      const it = items[id], n = fbm(x * 80, y * 80, z * 80, 3);
      let col;
      if (it.type === 'crate') col = (((rot(it, x, y)[0] + 0.05) / 0.025) % 1) < 0.12 ? [0.12, 0.1, 0.08] : mix3([0.3, 0.25, 0.19], [0.5, 0.42, 0.32], n);
      else if (it.type === 'ammo') col = mix3([0.18, 0.2, 0.13], [0.3, 0.32, 0.22], n);
      else if (it.type === 'casings') return { kind: 'solid', col: mix3([0.45, 0.33, 0.14], [0.72, 0.58, 0.3], n), spec: 0.9, shin: 50 };
      else if (it.type === 'bag') col = mix3(C.burlapDark, C.burlap, 0.3 + n * 0.6);
      else if (it.type === 'plank') col = mix3(C.post, C.plank, n);
      else col = mix3(C.barkDark, C.post, n);
      return { kind: 'solid', col: mix3(col, C.mud, clamp(mudStain * 1.6 - 0.7, 0, 0.8)), spec: 0.05 };
    }
    if (m === dB) {
      if (snowAt(x, y, z, nz, snowy, 0.45)) return { kind: 'solid', col: C.snow, spec: 0.15, shin: 20 };
      if (level >= 3) {
        const n = fbm(x * 30, y * 30, z * 30);
        let col = mix3(C.concrete, [0.3, 0.3, 0.29], n * 0.7);
        if (Math.abs(fbm(x * 18 + 9, y * 18, z * 18, 3) - 0.5) < 0.012) col = [0.12, 0.12, 0.12]; // cracks
        return { kind: 'solid', col: mix3(col, C.mud, clamp(mudStain * 1.5 - 0.6, 0, 0.7)), spec: 0.05 };
      }
      const n = fbm(x * 120, y * 120, z * 120, 3), tone = vnoise(x * 14, y * 14, z * 14);
      let col = mix3(C.burlapDark, C.burlap, 0.25 + n * 0.7);
      col = mix3(col, [0.42, 0.42, 0.36], tone * 0.5);
      if (vnoise(x * 400, y * 400, z * 400) > 0.72) col = mix3(col, C.burlapDark, 0.5);
      return { kind: 'solid', col: mix3(col, [0.13, 0.11, 0.09], clamp(mudStain * 1.8 - 0.7, 0, 0.85)), spec: 0.04 };
    }
    // earth surfaces
    if (z > -0.03) {
      const a = clamp((z - 0.002) / 0.02, 0, 1);
      if (a <= 0.02) return { kind: 'catcher' };
      if (snowAt(x, y, z, nz, snowy, 0.55)) return { kind: 'solid', col: C.snow, spec: 0.1, alpha: a };
      const n = fbm(x * 50, y * 50, z * 50, 4);
      return { kind: 'solid', col: mix3([0.06, 0.055, 0.05], [0.2, 0.18, 0.16], n), spec: 0.12, shin: 20, alpha: a };
    }
    const fz = floorZ(x, y);
    const onFloor = z < fz + 0.012 || nz > 0.75;
    if (onFloor) {
      if (snowy && nz > 0.7 && fbm(x * 18, y * 18, 4) > 0.55) return { kind: 'solid', col: C.snow };
      if (level === 1) return { kind: 'solid', col: mix3([0.05, 0.045, 0.04], [0.16, 0.14, 0.12], fbm(x * 40, y * 40, 2, 3)), spec: 0.12, shin: 80 };
      const [s] = along(x, y);
      const slat = Math.floor(s / 0.05), gap = ((s / 0.05) % 1 + 1) % 1 < 0.28;
      const missing = hash(slat, seed, 9) < 0.12 && fade(x, y) > 0.5;
      const muddy = fbm(x * 14 + seed, y * 14, 3, 3) > 0.58;
      if (missing || muddy) return { kind: 'solid', col: mix3([0.04, 0.035, 0.03], [0.12, 0.1, 0.09], fbm(x * 50, y * 50, 6)), spec: 0.15, shin: 80 };
      if (gap) return { kind: 'solid', col: [0.04, 0.035, 0.03] };
      const tone = hash(slat, seed, 3);
      return { kind: 'solid', col: mix3(mix3([0.22, 0.18, 0.14], C.duck, tone), C.mud, clamp(mudStain * 1.4 - 0.5, 0, 0.7)), spec: 0.08, shin: 40 };
    }
    // walls
    const runAlongY = Math.abs(nx) > Math.abs(ny);
    const a = runAlongY ? y : x, zz = z + D;
    if (level === 1) {
      // raw clay with roots, stones, and the odd stake or hurdle panel
      const n = fbm(a * 30, zz * 30, seed, 4);
      let col = mix3([0.07, 0.06, 0.05], [0.24, 0.21, 0.17], n);
      if (Math.abs(fbm(a * 12 + 5, zz * 40, seed, 2) - 0.5) < 0.01) col = [0.04, 0.03, 0.025];
      if (vnoise(a * 60, zz * 60, 1) > 0.86) col = [0.32, 0.31, 0.29];
      const stake = ((((a + 0.5) / 0.16) % 1) + 1) % 1 < 0.07 && hash(Math.floor((a + 0.5) / 0.16), seed, 5) < 0.4;
      if (stake) col = mix3(C.post, C.plank, n * 0.4);
      return { kind: 'solid', col, spec: 0.15, shin: 25 };
    }
    if (level >= 3) {
      const n = fbm(a * 20, zz * 20, 5);
      let col = mix3([0.3, 0.3, 0.29], C.concrete, n);
      if (Math.abs(fbm(a * 10 + 2, zz * 10, seed, 3) - 0.5) < 0.012) col = [0.1, 0.1, 0.1];
      return { kind: 'solid', col: mix3(col, C.mud, clamp((0.12 - zz) / 0.12, 0, 1) * 0.7), spec: 0.04 };
    }
    const board = Math.floor(zz / 0.048), bay = Math.floor((a + 0.5) / 0.25);
    const groove = ((zz / 0.048) % 1) < 0.1;
    const post = ((((a + 0.5) / 0.25) % 1) + 1) % 1 < 0.09;
    const gone = !post && hash(board, bay, seed, runAlongY ? 1 : 2) < 0.16 + dmg * 0.3 && fade(x, y) > 0.3;
    const grain = fbm(a * 8, zz * 60, 2, 3), tone = hash(board, bay, seed);
    let col = post ? mix3(C.post, C.plank, grain * 0.4) : mix3(mix3([0.2, 0.17, 0.14], [0.3, 0.26, 0.21], tone), C.plank, grain * 0.7);
    if (groove && !post) col = [0.05, 0.045, 0.04];
    if (gone) col = mix3([0.06, 0.05, 0.045], [0.18, 0.16, 0.13], fbm(a * 40, zz * 40, 7)); // earth behind a missing board
    col = mix3(col, C.mud, clamp((0.1 - zz) / 0.1, 0, 1) * 0.85 + clamp(mudStain * 1.3 - 0.75, 0, 0.5));
    return { kind: 'solid', col, spec: 0.05 };
  };
  return { bounds: [-0.56, -0.56, -D - 0.02, 0.56, 0.56, 0.22], sdf, shade, supersample: 2 };
}

// ===================================================================== barbed wire
/**
 * A tile of barbed-wire entanglement, as the armies strung it on the Western Front: a double-apron fence - a centre
 * row of posts (1.2 m, every half tile, ~2.5 m) strung with strands at three heights and laced corner to corner
 * between them, and on each side an apron of wire sloping from the post tops to short anchor pickets - with a
 * concertina coil along the front. Every strand carries its barbs. All of it repeats every half tile, so a belt of
 * tiles runs on unbroken (the variants differ only in their posts - wood or iron screw pickets - and in the coil's
 * bends inside the tile). Damaged: posts leaning, snapped or down, strands slack, cut and trailing on the ground,
 * the coil crushed and torn open.
 * Units: tiles (1 tile ~ 5 m); a along the belt, b across it, z up.
 */
export function wireScene(dir, variant, damaged, snow) {
  const seed = variant * 17 + (damaged ? 101 : 0);
  const A = (x, y) => (dir === 'x' ? x : y), B = (x, y) => (dir === 'x' ? y : x);
  const P = 0.5, H = 0.24, AB = 0.34, AZ = 0.045; // post spacing, post height, apron reach and anchor height
  const COIL_B = 0.2, COIL_Z = 0.07, COIL_R = 0.068, PITCH = 0.05; // the concertina (20 loops a tile)
  const WIRE = 0.0019, BARB = 0.0045, BARB_R = 0.0013, BARB_SP = 0.045;
  const iron = variant === 1 && !damaged; // (screw pickets: thinner, iron)
  const R = (k, j) => hash(seed, k * 13.7 + 3, j);
  // the elements of one span (from the post at p0 = 0.25 + 0.5k to the next): segments [ax,az,bx,bz... in (a,b,z)], typed
  const spans = new Map();
  const topOf = (k) => { // a post's top (damaged: down, snapped or leaning, each post its own way)
    const p0 = 0.25 + P * k;
    if (!damaged) return [p0, 0, H + 0.01];
    const f = R(k, 1);
    if (f < 0.3) return [p0 + (R(k, 2) - 0.5) * 0.2, (R(k, 3) - 0.5) * 0.35, 0.025]; // down
    if (f < 0.55) return [p0, 0, H * (0.35 + R(k, 4) * 0.3)]; // snapped
    return [p0 + (R(k, 5) - 0.5) * 0.08, (R(k, 6) - 0.5) * 0.18, H * 0.92]; // leaning
  };
  const spanOf = (k) => {
    if (spans.has(k)) return spans.get(k);
    const p0 = 0.25 + P * k, p1 = p0 + P, segs = [];
    const add = (type, a0, b0, z0, a1, b1, z1, r = WIRE) => segs.push({ type, a0, b0, z0, a1, b1, z1, r });
    // the post at p0 (the next span draws the one at p1)
    const top = topOf(k), T1 = top;
    add('post', p0, 0, -0.01, top[0], top[1], top[2], iron ? 0.0075 : 0.011);
    for (const sd of [-1, 1]) add('anchor', p0, sd * AB, -0.01, p0, sd * AB, AZ, 0.0055);
    // a strand from (a0,b0,z0) to (a1,b1,z1) sagging by s in the middle (two segments); damaged: slack to the ground,
    // and sometimes cut
    const strand = (a0, b0, z0, a1, b1, z1, sag, j) => {
      if (damaged) {
        if (R(k, 20 + j) < 0.3) return; // cut
        // slack: dragged down and aside, kinked, trailing on the ground in places
        const pts = [[a0, b0, z0]];
        for (let i = 1; i < 4; i++) { const f = i / 4; pts.push([a0 + (a1 - a0) * f + (R(k, 80 + j * 5 + i) - 0.5) * 0.06, b0 + (b1 - b0) * f + (R(k, 60 + j * 5 + i) - 0.5) * 0.2, Math.max(0.005, z0 + (z1 - z0) * f - (0.05 + R(k, 40 + j * 5 + i) * 0.15) * Math.sin(Math.PI * f))]); }
        if (R(k, 70 + j) < 0.4) pts.push([a1 + (R(k, 71 + j) - 0.5) * 0.1, b1 + (R(k, 72 + j) - 0.5) * 0.25, 0.006]); // snapped: its end on the ground
        else pts.push([a1, b1, z1]);
        for (let i = 0; i + 1 < pts.length; i++) add('wire', ...pts[i], ...pts[i + 1]);
        return;
      }
      const am = (a0 + a1) / 2, bm = (b0 + b1) / 2, zm = Math.max(0.006, (z0 + z1) / 2 - sag);
      add('wire', a0, b0, z0, am, bm, zm); add('wire', am, bm, zm, a1, b1, z1);
    };
    const h1 = topOf(k + 1)[2], hz = (t) => (damaged ? Math.min(t, T1[2] * t / H) : t), hz1 = (t) => (damaged ? Math.min(t, h1 * t / H) : t); // (a strand's height on a snapped post)
    // the centre fence: three strands, and the lacing corner to corner
    [0.05, 0.13, 0.21].forEach((z, j) => strand(p0, 0, hz(z), p1, 0, hz1(z), 0.01, j));
    strand(p0, 0, hz(0.03), p1, 0, hz1(0.22), 0.006, 3); strand(p0, 0, hz(0.22), p1, 0, hz1(0.03), 0.006, 4);
    // the aprons: a wire from the post top down to each anchor, and strands along each apron
    for (const sd of [-1, 1]) {
      if (!(damaged && R(k, 7 + sd) < 0.35)) add('wire', T1[0], T1[1], T1[2] - 0.006, p0, sd * AB, AZ - 0.004);
      [0.35, 0.7].forEach((t, j) => strand(p0, sd * AB * t, hz(H + (AZ - H) * t), p1, sd * AB * t, hz1(H + (AZ - H) * t), 0.008, 10 + j * 2 + (sd > 0 ? 1 : 0)));
    }
    const out = { segs, p0 };
    spans.set(k, out); return out;
  };
  // distance to a segment, with its barbs (a twisted pair of short spikes every BARB_SP along it)
  const segD = (g, a, b, z) => {
    const da = g.a1 - g.a0, db = g.b1 - g.b0, dz = g.z1 - g.z0, L2 = da * da + db * db + dz * dz, L = Math.sqrt(L2);
    const t = clamp(((a - g.a0) * da + (b - g.b0) * db + (z - g.z0) * dz) / L2, 0, 1);
    const qa = a - g.a0 - da * t, qb = b - g.b0 - db * t, qz = z - g.z0 - dz * t, d = Math.hypot(qa, qb, qz);
    if (g.type !== 'wire') return d - g.r;
    let dd = d - g.r;
    if (d < 0.02) { // the barbs nearest: two spikes across the wire, at right angles to it and to each other
      const s0 = Math.round((t * L) / BARB_SP) * BARB_SP / L;
      const ca = a - (g.a0 + da * s0), cb = b - (g.b0 + db * s0), cz = z - (g.z0 + dz * s0);
      const ua = da / L, ub = db / L, uz = dz / L;
      // n1: across the wire, level; n2: across both
      let n1a = -ub, n1b = ua, n1z = 0; const n1l = Math.hypot(n1a, n1b) || 1; n1a /= n1l; n1b /= n1l; if (Math.hypot(ua, ub) < 0.2) { n1a = 1; n1b = 0; }
      const n2a = ub * n1z - uz * n1b, n2b = uz * n1a - ua * n1z, n2z = ua * n1b - ub * n1a;
      const spike = (na, nb, nz) => { const along = ca * ua + cb * ub + cz * uz, s = clamp(ca * na + cb * nb + cz * nz, -BARB, BARB);
        return Math.hypot(ca - na * s - ua * along * 0.6, cb - nb * s - ub * along * 0.6, cz - nz * s - uz * along * 0.6) - BARB_R; };
      dd = Math.min(dd, spike(n1a, n1b, n1z), spike(n2a, n2b, n2z));
    }
    return dd;
  };
  const spanNear = (a) => { const k = Math.floor((a - 0.25) / P); return [spanOf(k - 1), spanOf(k), spanOf(k + 1)]; };
  const parts = (a, b, z) => { // nearest wire, post (wood or iron) and anchor
    let w = 1, p = 1;
    if (Math.abs(b) > AB + 0.06 || z > H + 0.05) return { w, p };
    for (const S of spanNear(a)) for (const g of S.segs) {
      if (g.type === 'wire') { const lo = Math.min(g.a0, g.a1) - 0.03, hi = Math.max(g.a0, g.a1) + 0.03; if (a < lo || a > hi) continue; w = Math.min(w, segD(g, a, b, z)); }
      else p = Math.min(p, segD(g, a, b, z));
    }
    return { w, p };
  };
  // the concertina: loops of wire round an axis along the belt; their bends vary inside the tile only (so it joins on)
  const coil = (a, b, z) => {
    const squash = damaged ? 0.45 + R(9, 1) * 0.2 : 1;
    const c = (z - COIL_Z * squash) / squash, bb = b - COIL_B;
    const rho = Math.hypot(bb, c);
    const win = Math.cos(Math.PI * clamp(a, -0.5, 0.5)) ** 2; // 0 at the tile's edges
    const s = ((a % P) + P) % P;
    const Rr = COIL_R * (1 + 0.3 * (vnoise(s * 40, Math.atan2(c, bb) * 1.3, 0) - 0.5) + 0.2 * win * (vnoise(a * 30 + seed * 3.1, 5, 1) - 0.5));
    if (Math.abs(rho - Rr) > 0.04) return Math.abs(rho - Rr) - 0.03;
    if (damaged && vnoise(a * 9 + seed, 3, 0) > 0.62) return 0.02; // torn open
    const phi = Math.atan2(c, bb) / TAU, kk = Math.round(a / PITCH - phi), da = a - PITCH * (phi + kk);
    const wob = (vnoise((((kk % 10) + 10) % 10) * 1.7, phi * 5, 1) - 0.5) * PITCH * 1.6 + win * (vnoise(kk * 2.3 + seed, phi * 4, 2) - 0.5) * PITCH * 0.9; // (the loops bent and crossing, as a concertina's are)
    return (Math.hypot(rho - Rr, da - wob) - WIRE) * 0.8 * Math.min(1, squash * 1.2);
  };
  const sdf = (x, y, z) => { const a = A(x, y), b = B(x, y), q = parts(a, b, z); return Math.min(z, q.w, q.p, coil(a, b, z)); };
  const shade = (x, y, z, nx, ny, nz) => {
    const a = A(x, y), b = B(x, y);
    if (Math.abs(a) > 0.5) return { kind: 'none' };
    const q = parts(a, b, z), cw = coil(a, b, z), wire = Math.min(q.w, cw);
    if (z <= wire && z <= q.p) return { kind: 'catcher' };
    if (q.p < wire) { // posts and pickets
      if (snowAt(x, y, z, nz, snow, 0.5)) return { kind: 'solid', col: C.snow, spec: 0.1 };
      if (iron || Math.abs(b) > AB - 0.02) return { kind: 'solid', col: mix3([0.16, 0.12, 0.1], C.rust, fbm(x * 80, y * 80, z * 80, 2)), spec: 0.25, shin: 20 };
      return { kind: 'solid', col: mix3(C.post, C.woodDark, fbm(x * 60, y * 60, z * 60) * 0.7), spec: 0.03 }; // (weathered timber)
    }
    if (snow && nz > 0.75 && vnoise(x * 220, y * 220, z * 220) > 0.62) return { kind: 'solid', col: C.snow };
    const n = fbm(x * 90, y * 90, z * 90, 2); // (old iron: dark oxide, rust breaking through)
    return { kind: 'solid', col: n < 0.5 ? mix3([0.13, 0.09, 0.07], C.rust, n * 2) : mix3(C.rust, C.rustLight, (n - 0.5) * 1.4), spec: 0.35, shin: 30, alpha: 0.9 };
  };
  const ext = dir === 'x' ? [-0.52, -0.42, 0.52, 0.42] : [-0.42, -0.52, 0.42, 0.52];
  return { bounds: [ext[0], ext[1], -0.01, ext[2], ext[3], H + 0.04], sdf, shade, supersample: 4 };
}

// ===================================================================== stumps & dead trees
export function trunkScene(variant, tree, snow) {
  const seed = variant * 31 + (tree ? 7 : 0);
  const h = tree ? 0.95 + hash(seed, 1) * 0.35 : 0.22 + hash(seed, 1) * 0.35;
  const r0 = tree ? 0.075 : 0.065 + hash(seed, 2) * 0.02;
  const spikes = Array.from({ length: 6 }, (_, k) => ({ th: hash(seed, k, 3) * TAU, w: 0.25 + hash(seed, k, 4) * 0.5, hgt: 0.04 + hash(seed, k, 5) * (tree ? 0.12 : 0.16) }));
  const top = (th) => {
    let t = h - 0.05;
    for (const s of spikes) {
      let d = Math.abs(((th - s.th + Math.PI) % TAU + TAU) % TAU - Math.PI);
      t = Math.max(t, h - 0.05 + s.hgt * Math.max(0, 1 - d / s.w) ** 1.5);
    }
    return t;
  };
  const rad = (z) => r0 * (1 - (0.3 * z) / h) + 0.045 * Math.exp(-z * 28);
  const branches = [];
  if (tree) {
    const n = 4 + variant;
    for (let k = 0; k < n; k++) {
      const z0 = h * (0.4 + 0.5 * hash(seed, k, 8)), th = hash(seed, k, 9) * TAU, len = 0.18 + hash(seed, k, 10) * 0.22;
      const ex = Math.cos(th) * len, ey = Math.sin(th) * len, ez = z0 + len * (0.4 + hash(seed, k, 11) * 0.6);
      branches.push([Math.cos(th) * 0.04, Math.sin(th) * 0.04, z0, ex, ey, ez, 0.018, 0.005]);
      const t2 = th + (hash(seed, k, 12) - 0.5) * 1.5, l2 = len * 0.45;
      branches.push([ex * 0.6, ey * 0.6, z0 + (ez - z0) * 0.6, ex * 0.6 + Math.cos(t2) * l2, ey * 0.6 + Math.sin(t2) * l2, z0 + (ez - z0) * 0.6 + l2 * 0.6, 0.008, 0.003]);
    }
  }
  const trunk = (x, y, z) => {
    const th = Math.atan2(y, x), rr = Math.hypot(x, y);
    const ridge = 0.005 * Math.abs(Math.sin(th * 13 + vnoise(z * 14, seed, 0) * 5));
    const d = (rr - rad(Math.max(0, z)) - ridge) * 0.75;
    return Math.max(d, (z - top(th)) * 0.45, -z - 0.03);
  };
  const branchD = (x, y, z) => { let d = 1; for (const b of branches) d = Math.min(d, sdCapsule(x, y, z, b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7])); return d; };
  const sdf = (x, y, z) => Math.min(z, trunk(x, y, z), tree ? branchD(x, y, z) : 1);
  const shade = (x, y, z, nx, ny, nz) => {
    const dz = z, dt = trunk(x, y, z), db = tree ? branchD(x, y, z) : 1;
    if (dz < dt && dz < db) return { kind: 'catcher' };
    if (snowAt(x, y, z, nz, snow, 0.55)) return { kind: 'solid', col: C.snow, spec: 0.1 };
    const th = Math.atan2(y, x);
    if (dt <= db && z > top(th) - 0.05 - (nz > 0.3 ? 0.03 : 0)) {
      const n = fbm(th * 4, z * 80, seed, 3);
      return { kind: 'solid', col: mix3(C.woodDark, C.wood, n), spec: 0.08 };
    }
    const n = fbm(th * 3, z * 25, seed, 4);
    let col = mix3(C.barkDark, C.bark, n * 1.2);
    if (fbm(th * 2 + 5, z * 6, seed) > 0.62) col = mix3(col, C.lichen, 0.45);
    if (vnoise(th * 6, z * 9, seed + 2) > 0.8 && z > 0.05) col = mix3(col, C.woodDark, 0.7); // blasted bark
    return { kind: 'solid', col, spec: 0.03 };
  };
  const reach = tree ? 0.45 : 0.12, shadow = (h + 0.15) * 1.05;
  return { bounds: [-reach, -reach, -0.01, reach + shadow * 0.85, reach + shadow * 0.55, h + 0.25], sdf, shade, supersample: 2 };
}

// ===================================================================== fallen logs
export function logScene(variant, snow) {
  const seed = variant * 13 + 3;
  const ang = (hash(seed, 1) - 0.5) * 2.2 + (variant % 2 ? Math.PI / 2 : 0);
  const L = 0.32 + hash(seed, 2) * 0.15, r0 = 0.05 + hash(seed, 3) * 0.015;
  const dx = Math.cos(ang), dy = Math.sin(ang);
  const spikes = Array.from({ length: 5 }, (_, k) => ({ ph: hash(seed, k, 4) * TAU, w: 0.4 + hash(seed, k, 5) * 0.6, hgt: 0.03 + hash(seed, k, 6) * 0.09 }));
  const log = (x, y, z) => {
    const s = x * dx + y * dy, q = -x * dy + y * dx, zz = z - r0 * 0.85;
    const ph = Math.atan2(zz, q), rr = Math.hypot(q, zz);
    const rad = r0 * (1 - 0.15 * (s / L)) + 0.004 * Math.abs(Math.sin(ph * 11 + vnoise(s * 12, seed, 0) * 4));
    let end = L;
    for (const sp of spikes) { const d = Math.abs(((ph - sp.ph + Math.PI) % TAU + TAU) % TAU - Math.PI); end = Math.max(end, L + sp.hgt * Math.max(0, 1 - d / sp.w)); }
    const body = (rr - rad) * 0.8;
    return Math.max(body, (s - end) * 0.45, -s - L - 0.005 * Math.cos(ph * 3));
  };
  const sdf = (x, y, z) => Math.min(z, log(x, y, z));
  const shade = (x, y, z, nx, ny, nz) => {
    if (z < log(x, y, z)) return { kind: 'catcher' };
    if (snowAt(x, y, z, nz, snow, 0.82)) return { kind: 'solid', col: C.snow, spec: 0.1 };
    const s = x * dx + y * dy;
    const ndir = Math.abs(nx * dx + ny * dy);
    if (s > L - 0.02 || (s < -L + 0.01 && ndir > 0.6)) return { kind: 'solid', col: mix3(C.woodDark, C.wood, fbm(s * 80, z * 80, seed, 3)), spec: 0.06 };
    const n = fbm(s * 25, z * 60, seed, 4);
    let col = mix3(C.barkDark, C.bark, n * 1.2);
    if (fbm(s * 8, z * 8, seed + 4) > 0.62) col = mix3(col, C.lichen, 0.4);
    return { kind: 'solid', col, spec: 0.03 };
  };
  const ext = L + 0.15;
  return { bounds: [-ext, -ext, -0.01, ext + 0.2, ext + 0.15, 0.2], sdf, shade, supersample: 2 };
}

// ===================================================================== debris: planks, branches, a ration tin
export function debrisScene(variant, snow) {
  const seed = variant * 19 + 5;
  const items = Array.from({ length: 6 }, (_, k) => {
    const a = hash(seed, k, 1) * Math.PI, cx = (hash(seed, k, 2) - 0.5) * 0.4, cy = (hash(seed, k, 3) - 0.5) * 0.4;
    return { plank: hash(seed, k, 4) < 0.45, a, cx, cy, len: 0.06 + hash(seed, k, 5) * 0.1 };
  });
  const item = (it, x, y, z) => {
    const s = (x - it.cx) * Math.cos(it.a) + (y - it.cy) * Math.sin(it.a), q = -(x - it.cx) * Math.sin(it.a) + (y - it.cy) * Math.cos(it.a);
    if (it.plank) return sdRoundBox(s, q, z - 0.008, it.len, 0.016, 0.006, 0.003);
    return sdCapsule(s, q, z, -it.len, 0, 0.006, it.len, 0.01 * Math.sin(it.a * 5), 0.009, 0.007, 0.004);
  };
  const things = (x, y, z) => { let d = 1; for (const it of items) d = Math.min(d, item(it, x, y, z)); return d; };
  const sdf = (x, y, z) => Math.min(z, things(x, y, z));
  const shade = (x, y, z, nx, ny, nz) => {
    if (z < things(x, y, z)) return { kind: 'catcher' };
    if (snowAt(x, y, z, nz, snow, 0.9) && vnoise(x * 70, y * 70, 2) > 0.55) return { kind: 'solid', col: C.snow };
    let best = null, bd = 1;
    for (const it of items) { const d = item(it, x, y, z); if (d < bd) { bd = d; best = it; } }
    if (best && best.plank) return { kind: 'solid', col: mix3(C.post, C.plank, fbm(x * 90, y * 20, z * 90, 3)), spec: 0.04 };
    return { kind: 'solid', col: mix3(C.barkDark, C.bark, fbm(x * 90, y * 90, z * 90, 3)) };
  };
  return { bounds: [-0.32, -0.32, -0.01, 0.38, 0.38, 0.05], sdf, shade, supersample: 2 };
}

// ===================================================================== machine gun on tripod
export function mgScene(view) {
  const th = view === 'a' ? 0 : -Math.PI / 2, c = Math.cos(th), s = Math.sin(th);
  const L = (x, y) => [x * c + y * s, -x * s + y * c];
  const parts = (x, y, z) => {
    const [f, q] = L(x, y);
    const jacket = sdCapsule(f, q, z, -0.02, 0, 0.1, 0.17, 0, 0.105, 0.022, 0.022);
    const muzzle = sdCapsule(f, q, z, 0.17, 0, 0.105, 0.22, 0, 0.105, 0.008, 0.008);
    const body = sdRoundBox(f + 0.06, q, z - 0.1, 0.05, 0.018, 0.02, 0.005);
    const grips = sdCapsule(f, q, z, -0.11, -0.012, 0.1, -0.13, 0.012, 0.1, 0.006, 0.006);
    const box = sdRoundBox(f + 0.03, q - 0.04, z - 0.09, 0.025, 0.018, 0.018, 0.003);
    const legs = Math.min(
      sdCapsule(f, q, z, 0.0, 0, 0.085, 0.12, 0.02, 0, 0.007, 0.006),
      sdCapsule(f, q, z, 0.0, 0, 0.085, -0.1, 0.08, 0, 0.007, 0.006),
      sdCapsule(f, q, z, 0.0, 0, 0.085, -0.1, -0.08, 0, 0.007, 0.006));
    const metal = Math.min(jacket, muzzle, body, grips, legs);
    return [Math.min(metal, box), box < metal ? 'box' : 'metal'];
  };
  const sdf = (x, y, z) => Math.min(z, parts(x, y, z)[0]);
  const shade = (x, y, z) => {
    const [d, m] = parts(x, y, z);
    if (z < d) return { kind: 'catcher' };
    if (m === 'box') return { kind: 'solid', col: [0.24, 0.26, 0.17], spec: 0.05 };
    return { kind: 'solid', col: mix3([0.12, 0.12, 0.12], [0.24, 0.24, 0.23], fbm(x * 90, y * 90, z * 90, 2)), spec: 0.6, shin: 40 };
  };
  return { bounds: [-0.3, -0.3, -0.01, 0.4, 0.4, 0.16], sdf, shade, supersample: 3 };
}

// ===================================================================== HQ command bunker
/**
 * Dug-in command post: earth mound with a log-and-earth roof, sandbag walls, timber-framed entrance with
 * steps on the +x side (towards the camera), a firing slit on +y, stovepipe, crates and a telephone pole.
 * Footprint ~1.6 tiles. The flag and telephone wires are drawn live by the game.
 */
export function hqScene(snow) {
  const HX = 0.36, HY = 0.3, WALL = 0.19; // bunker half-sizes and wall height
  const mound = (x, y, z) => {
    const r = Math.hypot(x / 0.8, y / 0.68);
    const h = 0.13 * Math.max(0, 1 - r * r) + 0.05 * Math.max(0, 1 - Math.max(0, sdBox2(x, y, HX, HY)) / 0.12) + (fbm(x * 9, y * 9, 1.3, 3) - 0.5) * 0.04 * Math.max(0, 1 - r);
    return (z - h) * 0.7;
  };
  // entrance cut: ramp descending along +x into the doorway
  const rampD = (x, y, z) => {
    const inside = Math.max(Math.abs(y - 0.02) - 0.085, -(x - HX + 0.02), x - 0.78);
    const floor = -0.06 + (x - HX) * -0.05;
    return Math.max(inside, -(z - floor) + 0.0);
  };
  const ground = (x, y, z) => Math.max(Math.min(z, mound(x, y, z)), -rampD(x, y, z) - 0.002);
  // sandbag walls around the bunker body
  const bagWall = (x, y, z) => {
    const e = sdBox2(x, y, HX, HY);
    if (e > 0.1 || e < -0.1 || z > WALL + 0.03) return Math.max(Math.abs(e) - 0.06, z - WALL - 0.02, 0.01);
    const onX = Math.abs(Math.abs(x) - HX) < Math.abs(Math.abs(y) - HY);
    const s = onX ? y : x, q = e;
    let d = 1;
    for (let row = 0; row < 4; row++) {
      const zc = 0.024 + row * 0.044, off = row % 2 ? 0.055 : 0;
      const idx = Math.floor((s + off) / 0.11);
      const s1 = s + off - (idx + 0.5) * 0.11;
      const j = hash(idx, row, onX ? 1 : 2);
      d = Math.min(d, sdRoundBox(s1 + (j - 0.5) * 0.012, q - 0.005, z - zc, 0.05, 0.036, 0.021, 0.019) + (vnoise(x * 70, y * 70, z * 70) - 0.5) * 0.008);
    }
    // doorway and firing slit openings
    if (onX && x > 0) d = Math.max(d, -(Math.max(Math.abs(y - 0.02) - 0.075, z - 0.17)));
    if (!onX && y > 0) d = Math.max(d, -(Math.max(Math.abs(x + 0.08) - 0.12, Math.abs(z - 0.13) - 0.022)));
    return d;
  };
  // log roof (logs across y) with earth and sandbags piled on top
  const logs = (x, y, z) => {
    const idx = Math.round(x / 0.052), xc = idx * 0.052;
    if (Math.abs(xc) > HX + 0.02) return Math.max(Math.abs(x) - HX - 0.09, Math.abs(z - WALL - 0.03) - 0.04, Math.abs(y) - HY - 0.12, 0.01);
    const len = HY + 0.015 + hash(idx, 7) * 0.03;
    return Math.max(Math.hypot(x - xc, z - WALL - 0.028) - 0.025, Math.abs(y + (hash(idx, 3) - 0.5) * 0.03) - len);
  };
  const roofEarth = (x, y, z) => {
    const r = Math.hypot(x / (HX + 0.02), y / (HY + 0.01));
    const top = WALL + 0.065 + 0.08 * Math.max(0, 1 - r * r) + (fbm(x * 12, y * 12, 4.2, 3) - 0.5) * 0.03;
    return Math.max((z - top) * 0.7, sdBox2(x, y, HX + 0.01, HY - 0.005) - 0.01, WALL + 0.03 - z);
  };
  const roofBags = (x, y, z) => {
    let d = 1;
    for (let k = 0; k < 5; k++) {
      const cx = -0.2 + k * 0.1 + (hash(k, 11) - 0.5) * 0.03, cy = 0.12 + (hash(k, 12) - 0.5) * 0.05;
      d = Math.min(d, sdRoundBox(x - cx, y - cy, z - (WALL + 0.115 - Math.abs(cx) * 0.18), 0.036, 0.05, 0.021, 0.019));
    }
    return d;
  };
  // timber door frame, steps, stovepipe, crates, telephone pole
  const timber = (x, y, z) => Math.min(
    sdRoundBox(x - HX - 0.02, y - 0.105, z - 0.09, 0.016, 0.016, 0.1, 0.004),
    sdRoundBox(x - HX - 0.02, y + 0.065, z - 0.09, 0.016, 0.016, 0.1, 0.004),
    sdRoundBox(x - HX - 0.02, y - 0.02, z - 0.19, 0.018, 0.11, 0.016, 0.004),
    sdRoundBox(x + 0.08, y - HY - 0.03, z - 0.155, 0.15, 0.014, 0.012, 0.003)); // lintel over the slit
  const steps = (x, y, z) => {
    let d = 1;
    for (let k = 0; k < 4; k++) d = Math.min(d, sdRoundBox(x - (HX + 0.06 + k * 0.085), y - 0.02, z - (-0.05 + k * 0.012), 0.03, 0.08, 0.01, 0.003));
    return d;
  };
  const pipe = (x, y, z) => Math.min(sdCapsule(x, y, z, -0.18, -0.12, WALL + 0.1, -0.18, -0.12, WALL + 0.22, 0.018), sdCapsule(x, y, z, -0.18, -0.12, WALL + 0.22, -0.15, -0.12, WALL + 0.25, 0.02));
  const crates = (x, y, z) => Math.min(
    sdRoundBox(x - 0.5, y - 0.26, z - 0.035, 0.05, 0.035, 0.035, 0.004),
    sdRoundBox(x - 0.505, y - 0.255, z - 0.105, 0.045, 0.032, 0.033, 0.004),
    sdRoundBox(x - 0.43, y - 0.33, z - 0.03, 0.035, 0.05, 0.03, 0.004),
    sdCapsule(x, y, z, 0.6, -0.2, 0.02, 0.6, -0.2, 0.07, 0.03)); // water drum
  const pole = (x, y, z) => Math.min(
    sdCapsule(x, y, z, -0.62, -0.52, 0, -0.62, -0.52, 0.74, 0.016, 0.012),
    sdRoundBox(x + 0.62, y + 0.52, z - 0.7, 0.012, 0.09, 0.008, 0.003),
    sdRoundBox(x + 0.62, y + 0.52, z - 0.64, 0.012, 0.07, 0.008, 0.003));
  const parts = (x, y, z) => {
    const list = [['ground', ground(x, y, z)], ['bags', bagWall(x, y, z)], ['logs', logs(x, y, z)], ['roof', roofEarth(x, y, z)],
      ['bags', roofBags(x, y, z)], ['timber', timber(x, y, z)], ['steps', steps(x, y, z)], ['pipe', pipe(x, y, z)], ['crate', crates(x, y, z)], ['pole', pole(x, y, z)]];
    let best = list[0];
    for (const p of list) if (p[1] < best[1]) best = p;
    return best;
  };
  // interior void behind the doorway and slit (so the openings read as dark holes)
  const interior = (x, y, z) => sdRoundBox(x, y, z - 0.08, HX - 0.05, HY - 0.05, 0.11, 0.01);
  const sdf = (x, y, z) => Math.max(parts(x, y, z)[1], -interior(x, y, z));
  const shade = (x, y, z, nx, ny, nz) => {
    if (interior(x, y, z) < 0.012) return { kind: 'solid', col: [0.025, 0.022, 0.02] };
    const [m] = parts(x, y, z);
    const n = fbm(x * 60, y * 60, z * 60, 3);
    const snowy = snowAt(x, y, z, nz, snow, 0.55);
    switch (m) {
      case 'ground': {
        const r = Math.hypot(x / 0.8, y / 0.68);
        const inRamp = rampD(x, y, z) < 0.01;
        if (z < -0.004 && !inRamp) return { kind: 'none' }; // side of the render volume
        if (r > 0.97 && !inRamp) return { kind: 'catcher' };
        if (snowy && rampD(x, y, z) > 0.01) return { kind: 'solid', col: mix3(C.snow, [0.66, 0.7, 0.77], 0.35), spec: 0.05, alpha: clamp((0.97 - r) * 2.6, 0.05, 1) };
        return { kind: 'solid', col: mix3([0.07, 0.065, 0.06], [0.22, 0.2, 0.18], n), spec: 0.08, alpha: clamp((0.97 - r) * 2.6, 0.05, 1) };
      }
      case 'roof': return snowy ? { kind: 'solid', col: C.snow, spec: 0.1 } : { kind: 'solid', col: mix3([0.08, 0.07, 0.06], [0.24, 0.21, 0.18], n), spec: 0.06 };
      case 'bags': {
        if (snowy) return { kind: 'solid', col: C.snow, spec: 0.12 };
        let col = mix3(C.burlapDark, C.burlap, 0.25 + fbm(x * 120, y * 120, z * 120, 3) * 0.7);
        col = mix3(col, [0.13, 0.11, 0.09], clamp(fbm(x * 20 + 3, y * 20, z * 20, 2) * 1.6 - 0.7, 0, 0.8) + clamp((0.06 - z) * 8, 0, 0.5));
        return { kind: 'solid', col, spec: 0.04 };
      }
      case 'logs': {
        if (snowy) return { kind: 'solid', col: C.snow };
        const endGrain = Math.abs(ny) > 0.75;
        return { kind: 'solid', col: endGrain ? mix3(C.woodDark, C.wood, n) : mix3(C.barkDark, C.bark, n * 1.2), spec: 0.04 };
      }
      case 'timber': case 'steps': return { kind: 'solid', col: mix3(C.post, C.plank, fbm(x * 10, y * 10, z * 80, 3)), spec: 0.05 };
      case 'pipe': return { kind: 'solid', col: mix3([0.1, 0.09, 0.09], [0.28, 0.18, 0.12], n), spec: 0.4, shin: 30 };
      case 'crate': {
        if (snowy) return { kind: 'solid', col: C.snow };
        const slat = ((z * 60) % 1) < 0.12;
        return { kind: 'solid', col: slat ? [0.12, 0.1, 0.08] : mix3([0.27, 0.27, 0.19], [0.4, 0.38, 0.27], n), spec: 0.05 };
      }
      case 'pole': return { kind: 'solid', col: mix3(C.barkDark, C.post, n), spec: 0.03 };
    }
    return { kind: 'none' };
  };
  return { bounds: [-0.85, -0.75, -0.1, 0.9, 0.75, 0.78], sdf, shade, supersample: 2 };
}

// ===================================================================== planks over a trench
/**
 * Planks a gun crew lays over a trench: seven boards spanning it along the crossing (axis 'x' or 'y'),
 * each a little askew, resting on two bearers on the ground either side; weathered, muddy, snowy in winter.
 * Only the ground beyond the trench's edges catches their shadow (the trench itself is drawn by the game).
 */
export function bridgeScene(axis, snow) {
  const L = 0.5, Wd = 0.31, T = 0.022, Z = 0.03; // half-length along the crossing, half-width, board thickness, height
  const loc = (x, y) => (axis === 'x' ? [x, y] : [y, x]); // a = along the crossing, c = across it
  const boards = [];
  for (let i = 0; i < 7; i++) {
    const c = -Wd + 0.045 + (i * (2 * Wd - 0.09)) / 6;
    boards.push({ c: c + (hash(i, 3) - 0.5) * 0.012, a0: -L + (hash(i, 1) - 0.5) * 0.06, a1: L + (hash(i, 2) - 0.5) * 0.06, w: 0.036 + hash(i, 4) * 0.008, rot: (hash(i, 5) - 0.5) * 0.05, z: Z + T + (hash(i, 6) - 0.5) * 0.006 });
  }
  const board = (q, a, c, z) => {
    const ca = (q.a0 + q.a1) / 2, ha = (q.a1 - q.a0) / 2, cr = Math.cos(q.rot), sr = Math.sin(q.rot);
    const u = (a - ca) * cr + (c - q.c) * sr, v = -(a - ca) * sr + (c - q.c) * cr;
    return sdRoundBox(u, v, z - q.z, ha, q.w, T * 0.5, 0.004) + (vnoise(a * 60, c * 220, z * 60) - 0.5) * 0.003;
  };
  const planks = (a, c, z) => { let d = 1; for (const q of boards) d = Math.min(d, board(q, a, c, z)); return d; };
  const bearers = (a, c, z) => Math.min(
    sdRoundBox(a + L - 0.07, c, z - Z * 0.5, 0.035, Wd + 0.05, Z * 0.5, 0.006),
    sdRoundBox(a - L + 0.07, c, z - Z * 0.5, 0.035, Wd + 0.05, Z * 0.5, 0.006));
  const sdf = (x, y, z) => { const [a, c] = loc(x, y); return Math.min(planks(a, c, z), bearers(a, c, z), z); };
  const shade = (x, y, z, nx, ny, nz) => {
    const [a, c] = loc(x, y);
    const p = planks(a, c, z), br = bearers(a, c, z);
    if (z < Math.min(p, br)) return Math.abs(a) > 0.27 && Math.max(Math.abs(x), Math.abs(y)) < 0.58 ? { kind: 'catcher' } : { kind: 'none' }; // the trench under it (and the render's edge): no ground
    const isBoard = p <= br;
    if (snow && nz > 0.6 && fbm(x * 18, y * 18, z * 30, 3) > 0.56) return { kind: 'solid', col: C.snow, spec: 0.1 }; // snow in patches, trodden off the middle
    const grain = fbm(a * (isBoard ? 6 : 30), c * (isBoard ? 90 : 12), z * 40, 3);
    let col = mix3([0.25, 0.2, 0.15], [0.42, 0.34, 0.25], grain);
    col = mix3(col, [0.14, 0.12, 0.1], clamp(fbm(x * 14 + 3, y * 14, 1.1, 2) * 1.6 - 0.7, 0, 0.55)); // mud
    if (isBoard) {
      const q = boards.reduce((m, b) => (board(b, a, c, z) < board(m, a, c, z) ? b : m), boards[0]);
      col = mul3(col, 0.82 + hash(Math.round(q.c * 100), 9) * 0.3); // each board its own tone
      if (Math.abs(a - q.a0) < 0.02 || Math.abs(a - q.a1) < 0.02) col = mul3(col, 0.7); // end grain
    } else col = mul3(col, 0.75);
    return { kind: 'solid', col, spec: 0.05 };
  };
  return { bounds: [-0.62, -0.62, -0.02, 0.62, 0.62, 0.12], sdf, shade, supersample: 2 };
}
const mul3 = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

// ===================================================================== white birch
/**
 * A silver birch of the Galician woods: a slender white trunk, leaning a little, marked with black
 * lenticels and dark scars, thin branches, and light, airy clumps of fresh green leaves. snow: bare and
 * snow-dusted (winter).
 */
export function birchScene(variant, snow) {
  const H = (k, j = 0) => hash(variant * 19 + 5, j, k);
  const h = 1.05 + H(1) * 0.45, lean = [(H(2) - 0.5) * 0.18, (H(3) - 0.5) * 0.18], r0 = 0.035 + H(4) * 0.012;
  const axis = (z) => [lean[0] * z * z, lean[1] * z * z];
  const trunk = (x, y, z) => { const [ax, ay] = axis(z); return Math.max(Math.hypot(x - ax, y - ay) - r0 * (1 - 0.55 * z / h), -z, z - h); };
  // branches: thin capsules up the upper trunk
  const br = Array.from({ length: 6 }, (_, k) => { const z = h * (0.45 + 0.5 * k / 6), a = H(10 + k) * TAU, l = 0.18 + H(20 + k) * 0.18; const [ax, ay] = axis(z); return [ax, ay, z, ax + Math.cos(a) * l, ay + Math.sin(a) * l, z + 0.12 + H(30 + k) * 0.1]; });
  const branches = (x, y, z) => { let d = 1; for (const b of br) d = Math.min(d, sdCapsule(x, y, z, ...b, 0.012, 0.006)); return d; };
  // leaves: many small loose clusters hanging along the branches and round the upper trunk, light showing
  // through between them
  const clumps = [];
  if (!snow) {
    for (const [x0, y0, z0, x1, y1, z1] of br) for (let k = 0; k < 5; k++) { const t = 0.3 + k * 0.17; clumps.push({ x: x0 + (x1 - x0) * t + (H(80 + clumps.length) - 0.5) * 0.08, y: y0 + (y1 - y0) * t + (H(90 + clumps.length) - 0.5) * 0.08, z: z0 + (z1 - z0) * t - 0.03 - H(100 + clumps.length) * 0.07, r: 0.035 + H(110 + clumps.length) * 0.035 }); }
    for (let k = 0; k < 10; k++) { const z = h * (0.62 + H(120 + k) * 0.42), a = H(130 + k) * TAU, rr = 0.03 + H(140 + k) * 0.12; const [ax, ay] = axis(z); clumps.push({ x: ax + Math.cos(a) * rr, y: ay + Math.sin(a) * rr, z, r: 0.04 + H(150 + k) * 0.035 }); }
  }
  const leaves = (x, y, z) => {
    let d = 1;
    for (const c of clumps) d = Math.min(d, Math.hypot(x - c.x, y - c.y, (z - c.z) * 0.8) - c.r);
    return d + (fbm(x * 60, y * 60, z * 60, 3) - 0.42) * 0.05;
  };
  const wood = (x, y, z) => Math.min(trunk(x, y, z), branches(x, y, z));
  const sdf = (x, y, z) => Math.min(wood(x, y, z), leaves(x, y, z), z * 0.7 + (Math.hypot(x, y) < 0.5 ? 0 : 1));
  const shade = (x, y, z, nx, ny, nz) => {
    const dl = leaves(x, y, z), dw = wood(x, y, z);
    if (dl < dw && dl < 0.02) {
      const n = fbm(x * 40, y * 40, z * 40, 3);
      return { kind: 'solid', col: mix3([0.3, 0.38, 0.16], [0.58, 0.64, 0.3], n * 0.8 + fbm(x * 9, y * 9, z * 9, 2) * 0.4), spec: 0.03, aoMin: 0.45, fill: 1.15 };
    }
    if (dw < 0.02) {
      if (branches(x, y, z) < trunk(x, y, z)) return { kind: 'solid', col: [0.3, 0.26, 0.22], spec: 0.02 };
      if (snow && nz > 0.4) return { kind: 'solid', col: C.snow, spec: 0.1 };
      // white bark: black lenticels (short horizontal dashes) and dark scars, darker at the foot
      const [ax, ay] = axis(z), a = Math.atan2(y - ay, x - ax);
      const dash = vnoise(a * 3, z * 26, variant) > 0.72 && vnoise(a * 9, z * 4, 2) > 0.4;
      const scar = fbm(a * 2, z * 6, variant + 3, 2) > 0.68;
      let col = mix3([0.78, 0.77, 0.72], [0.92, 0.91, 0.87], fbm(a * 4, z * 12, 1, 2));
      if (dash || scar) col = [0.12, 0.11, 0.1];
      col = mix3(col, [0.2, 0.18, 0.16], clamp(0.18 - z, 0, 0.18) * 4);
      return { kind: 'solid', col, spec: 0.08 };
    }
    return z < -0.004 ? { kind: 'none' } : { kind: 'catcher' };
  };
  return { bounds: [-0.55, -0.55, -0.05, 0.55, 0.55, h + 0.3], sdf, shade, supersample: 2 };
}

// ===================================================================== Alpine rock outcrop
/**
 * A craggy limestone outcrop (the Karst above the Isonzo): a few fractured blocks leaning together, bedded
 * in scree, snow lying in every ledge and on the tops. Impassable in the game. Footprint ~1.2 tiles.
 * heavy: deep winter snow (the snow sheet); otherwise snow only on the upper ledges.
 */
export function rockScene(variant, heavy, dry = false) {
  const blocks = [];
  const n = 3 + (variant % 3);
  for (let k = 0; k < n; k++) {
    const a = hash(variant, k, 1) * TAU, r = k ? 0.12 + hash(variant, k, 2) * 0.22 : 0;
    const h = (k ? 0.22 + hash(variant, k, 3) * 0.3 : 0.5 + hash(variant, 0, 4) * 0.25);
    blocks.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, hx: 0.16 + hash(variant, k, 5) * 0.14, hy: 0.14 + hash(variant, k, 6) * 0.13, h,
      rot: hash(variant, k, 7) * TAU, tilt: (hash(variant, k, 8) - 0.5) * 0.5 });
  }
  const block = (b, x, y, z) => {
    const c = Math.cos(b.rot), s = Math.sin(b.rot);
    let lx = (x - b.x) * c + (y - b.y) * s, ly = -(x - b.x) * s + (y - b.y) * c;
    lx -= z * b.tilt; // leaning
    const taper = 1 - (z / (b.h + 0.01)) * 0.45; // narrowing towards the top
    const d = sdRoundBox(lx, ly, z - b.h / 2, b.hx * taper, b.hy * taper, b.h / 2, 0.03);
    // fractured faces: bedding planes and joints
    const strata = Math.abs(((z + hash(variant, 9) * 0.1) * 11) % 1 - 0.5) < 0.06 ? 0.008 : 0;
    return d + (fbm(x * 9 + variant, y * 9, z * 9, 3) - 0.5) * 0.06 + (vnoise(x * 34, y * 34, z * 34) - 0.5) * 0.015 + strata;
  };
  const rock = (x, y, z) => { let d = 1; for (const b of blocks) d = smin(d, block(b, x, y, z), 0.035); return d; };
  const scree = (x, y, z) => {
    const r = Math.hypot(x / 0.62, y / 0.58);
    return (z - (0.07 * Math.max(0, 1 - r * r) + (fbm(x * 16, y * 16, variant, 3) - 0.5) * 0.04 * Math.max(0, 1.1 - r))) * 0.7;
  };
  const sdf = (x, y, z) => Math.min(rock(x, y, z), scree(x, y, z));
  const shade = (x, y, z, nx, ny, nz) => {
    const isRock = rock(x, y, z) < scree(x, y, z);
    const r = Math.hypot(x / 0.62, y / 0.58);
    if (!isRock && (z < -0.004 || Math.max(Math.abs(x), Math.abs(y)) > 0.69)) return { kind: 'none' }; // the edge of the render volume
    if (!isRock && r > 0.98) return { kind: 'catcher' };
    // snow lies on every upward-facing ledge, more of it higher up and in the heavy-snow version
    const lie = nz - (heavy ? 0.3 : 0.5) - (isRock ? 0 : heavy ? 0.25 : 0.6) + z * (heavy ? 0.5 : 0.4) + (fbm(x * 26, y * 26, z * 26, 3) - 0.5) * 0.4;
    if (!dry && lie > 0.25) return { kind: 'solid', col: mix3(C.snow, [0.7, 0.74, 0.8], clamp(0.6 - lie, 0, 0.5)), spec: 0.12, alpha: isRock ? 1 : clamp((0.98 - r) * 3, 0.05, 1) };
    const n = fbm(x * 30, y * 30, z * 30, 4);
    if (!isRock) return { kind: 'solid', col: mix3([0.16, 0.155, 0.15], [0.36, 0.35, 0.33], n), spec: 0.05, alpha: clamp((0.98 - r) * 3, 0.05, 1) };
    let col = mix3([0.34, 0.33, 0.31], [0.62, 0.61, 0.58], n); // pale karst limestone
    col = mix3(col, [0.2, 0.2, 0.18], clamp(fbm(x * 8, y * 8, z * 40, 2) * 1.5 - 0.6, 0, 0.5)); // dark weathering streaks
    col = mix3(col, [0.3, 0.33, 0.24], clamp(fbm(x * 50 + 7, y * 50, z * 50, 2) * 2 - 1.2, 0, 0.4)); // lichen
    return { kind: 'solid', col, spec: 0.08 };
  };
  return { bounds: [-0.72, -0.72, -0.1, 0.72, 0.72, 0.95], sdf, shade, supersample: 2 };
}

// ===================================================================== Alpine boulder
/**
 * A massive Alpine boulder (or two or three leaning together) on a skirt of scree: rounded, cracked
 * blocks of pale limestone fallen from the cliffs above, snow on their tops and in the cracks.
 * size: the footprint in tiles (1, 2 or 3; the sprite is drawn centred on an size x size block of
 * rock tiles). heavy: deep winter snow.
 */
export function boulderScene(variant, size, heavy, dry = false) {
  const R = size * 0.5; // half the footprint
  const H = (key, k = 0) => hash(variant * 7 + size * 31, k, key);
  // the boulders: one big one, and smaller ones fallen against it
  const parts = [];
  const nb = size === 1 ? 1 + Math.floor(H(1) * 2) : 2 + Math.floor(H(1) * 2);
  for (let k = 0; k < nb; k++) {
    const big = k === 0, a = H(2, k) * TAU;
    const off = big ? 0.08 * size : (0.3 + H(3, k) * 0.12) * size;
    const rx = (big ? 0.36 : 0.18 + H(4, k) * 0.1) * size, ry = rx * (0.75 + H(5, k) * 0.3);
    const rz = (big ? 0.55 + H(6) * 0.2 : 0.28 + H(6, k) * 0.14) * size * (size === 1 ? 1 : 0.85);
    parts.push({ x: Math.cos(a) * off, y: Math.sin(a) * off, rx, ry, rz, rot: H(7, k) * TAU, z0: -rz * 0.25,
      cuts: Array.from({ length: 4 }, (_, c) => { const th = H(8 + c, k) * TAU, ph = 0.25 + H(12 + c, k) * 0.9; return [Math.cos(th) * Math.sin(ph), Math.sin(th) * Math.sin(ph), Math.cos(ph), 0.72 + H(16 + c, k) * 0.18]; }),
      crack: [H(20, k) - 0.5, H(21, k) - 0.5, (H(22, k) - 0.5) * 0.4], cracked: size <= 3 && H(23, k) < 0.45 });
  }
  const one = (b, x, y, z) => {
    const c = Math.cos(b.rot), s = Math.sin(b.rot);
    const lx = (x - b.x) * c + (y - b.y) * s, ly = -(x - b.x) * s + (y - b.y) * c, lz = z - b.z0;
    const m = Math.min(b.rx, b.ry, b.rz);
    let d = (Math.hypot(lx / b.rx, ly / b.ry, lz / b.rz) - 1) * m; // a rounded mass
    for (const [nx, ny, nz, k] of b.cuts) d = Math.max(d, (lx / b.rx * nx + ly / b.ry * ny + lz / b.rz * nz - k) * m); // broken faces
    // a deep crack or two, and the weathered surface
    const cn = Math.hypot(...b.crack) || 1, cd = Math.abs((lx * b.crack[0] + ly * b.crack[1] + lz * b.crack[2]) / cn);
    if (b.cracked && lz > -b.rz * 0.1) d = Math.max(d, 0.007 * size - cd);
    const big = size > 3 ? (fbm(x * 1.7 + variant, y * 1.7, z * 1.7, 4) - 0.5) * 0.32 + (fbm(x * 5, y * 5, z * 5, 3) - 0.5) * 0.08 : 0; // the craggy faces of a great one
    return d + (fbm(x * 5 / size + variant, y * 5 / size, z * 5 / size, 3) - 0.5) * 0.09 * size + big + (vnoise(x * 30, y * 30, z * 30) - 0.5) * 0.012;
  };
  const rock = (x, y, z) => { let d = 1; for (const b of parts) d = smin(d, one(b, x, y, z), 0.02 * size); return d; };
  const RS = R * 1.05; // the scree skirt
  const stones = (x, y, z) => { // loose stones round the foot
    const q = 0.11, gx = Math.floor(x / q), gy = Math.floor(y / q);
    let d = 1;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const cx = gx + i, cy = gy + j, h = hash(cx, cy, variant + size);
      if (h > 0.22) continue;
      const px = (cx + 0.5) * q, py = (cy + 0.5) * q, rr = 0.025 + hash(cy, cx, 3) * 0.03;
      if (Math.hypot(px / RS, py / RS) > 0.95) continue;
      d = Math.min(d, Math.hypot(x - px, y - py, (z - rr * 0.3) * 1.4) - rr);
    }
    return d;
  };
  const scree = (x, y, z) => {
    const r = Math.hypot(x / RS, y / RS);
    return (z - (0.05 * size * Math.max(0, 1 - r * r) + (fbm(x * 12, y * 12, variant, 3) - 0.5) * 0.03 * Math.max(0, 1.1 - r))) * 0.7;
  };
  const sdf = (x, y, z) => Math.min(rock(x, y, z), scree(x, y, z), stones(x, y, z));
  const shade = (x, y, z, nx, ny, nz) => {
    const dr = rock(x, y, z), ds = scree(x, y, z), dt = stones(x, y, z);
    const isRock = dr <= ds && dr <= dt + 0.004, isStone = !isRock && dt < ds;
    const r = Math.hypot(x / RS, y / RS);
    if (!isRock && !isStone && (z < -0.004 || Math.max(Math.abs(x), Math.abs(y)) > RS * 1.15)) return { kind: 'none' };
    if (!isRock && !isStone && r > 0.98) return { kind: 'catcher' };
    const edge = isRock ? 1 : clamp((0.9 - r) * 4, 0, 1);
    // snow on the tops and every upward face, deeper in heavy snow
    const lie = nz - (heavy ? 0.42 : 0.55) - (isRock || isStone ? 0 : heavy ? 0.35 : 0.6) + (z / size) * 0.15 + (fbm(x * 14, y * 14, z * 14, 3) - 0.5) * 0.35;
    if (!dry && lie > 0.3) return { kind: 'solid', col: mix3(C.snow, [0.7, 0.74, 0.8], clamp(0.6 - lie, 0, 0.5)), spec: 0.12, alpha: edge };
    const n = fbm(x * 9, y * 9, z * 9, 4), n2 = fbm(x * 40, y * 40, z * 40, 2);
    if (!isRock && !isStone) return { kind: 'solid', col: mix3([0.12, 0.115, 0.11], [0.28, 0.27, 0.25], n2), spec: 0.04, alpha: edge * 0.85 };
    let col = mix3([0.4, 0.39, 0.37], [0.66, 0.65, 0.62], n * 0.7 + n2 * 0.3); // pale weathered limestone
    col = mix3(col, [0.22, 0.21, 0.2], clamp(fbm(x * 4, y * 4, z * 18, 2) * 1.6 - 0.75, 0, 0.45)); // dark rain streaks down the faces
    col = mix3(col, [0.33, 0.36, 0.26], clamp(fbm(x * 22 + 7, y * 22, z * 22, 2) * 2 - 1.15, 0, 0.45)); // lichen
    col = mix3(col, [0.13, 0.12, 0.12], clamp(0.45 - z / (0.12 * size), 0, 0.35) * (isRock ? 1 : 0)); // damp and shadowed at the foot
    return { kind: 'solid', col, spec: 0.07 };
  };
  const top = Math.max(...parts.map((b) => b.z0 + b.rz)) + 0.05 * size;
  const E = Math.max(RS * 1.18, ...parts.map((b) => Math.hypot(b.x, b.y) + Math.max(b.rx, b.ry) * 1.25 + 0.05));
  return { bounds: [-E, -E, -0.1, E, E, top], sdf, shade, supersample: 2 };
}

// ===================================================================== Alpine crag
/**
 * A crag of fractured Alpine limestone, in the manner of the panorama behind the Isonzo valley: angular
 * blocks and leaning slabs broken along sharp faces, tilted bedding and dark joints, pale grey-buff rock,
 * olive grass and brown turf on the ledges and in the scree at the foot, snow lying in patches in the
 * hollows. size: the footprint in tiles (1, 2, 3, or 9 for the great ridges at the back of a valley).
 * heavy: deep snow.
 */
export function cragScene(variant, size, heavy, wooded = false, dry = false) {
  const R = size * 0.5;
  const H = (key, k = 0) => hash(variant * 13 + size * 37, k, key);
  const giant = size > 3;
  const dip = (H(90) - 0.5) * 0.9, dipDir = H(91) * TAU; // the tilt of the bedding, the same through the whole crag
  const blocks = [];
  const nb = giant ? 7 + Math.floor(H(1) * 3) : size === 1 ? 2 + Math.floor(H(1) * 2) : 3 + size + Math.floor(H(1) * 2);
  for (let k = 0; k < nb; k++) {
    const main = k === 0;
    // a giant is a jagged ridge: its blocks strung along a line, tallest in the middle
    const along = giant ? (k / (nb - 1) - 0.5) * 2 * 0.62 * size + (H(2, k) - 0.5) * 0.5 : 0;
    const a = H(3, k) * TAU, off = giant ? (H(4, k) - 0.5) * 0.35 * size : main ? 0.05 * size : (0.18 + H(4, k) * 0.2) * size;
    const ra = H(5) * TAU;
    const x = giant ? Math.cos(ra) * along - Math.sin(ra) * off : Math.cos(a) * off, y = giant ? Math.sin(ra) * along + Math.cos(ra) * off : Math.sin(a) * off;
    const hx = (giant ? 0.14 + H(6, k) * 0.09 : main ? (size === 1 ? 0.3 : 0.25) : 0.12 + H(6, k) * 0.12) * size;
    const hy = hx * (0.65 + H(7, k) * 0.45);
    const crest = (H(31) - 0.5) * 0.6 * size; // the ridge's high point, off-centre
    const peak = giant ? Math.max(0.25, 1 - Math.abs(along - crest) / (0.8 * size) + (H(32, k) - 0.5) * 0.5) : 1;
    const h = (giant ? ((0.13 + H(8, k) * 0.16) * peak + 0.06) * (0.7 + H(30) * 0.5) : main ? (size === 1 ? 0.36 : 0.4) + H(8) * 0.18 : 0.16 + H(8, k) * 0.2) * size;
    blocks.push({ x, y, hx, hy, h, rot: H(9, k) * TAU, tilt: (H(10, k) - 0.5) * 0.6, lean: (H(33, k) - 0.5) * 0.5, sx: 0.4 + H(34, k) * 0.9, slope: [(H(35, k) - 0.5) * 0.9, (H(36, k) - 0.5) * 0.9], taper: (giant ? 0.45 : 0.15) + H(11, k) * (giant ? 0.4 : 0.35),
      cuts: Array.from({ length: 5 }, (_, c) => { const th = H(12 + c, k) * TAU, ph = 0.35 + H(18 + c, k) * 1.0; return [Math.cos(th) * Math.sin(ph), Math.sin(th) * Math.sin(ph), Math.cos(ph), 0.55 + H(24 + c, k) * 0.3]; }) });
  }
  if (wooded) for (const b of blocks) b.h *= 0.75; // a lower, broken outcrop under the trees
  let top = Math.max(...blocks.map((b) => b.h));
  const block = (b, x, y, z) => {
    const c = Math.cos(b.rot), s = Math.sin(b.rot);
    let lx = (x - b.x) * c + (y - b.y) * s, ly = -(x - b.x) * s + (y - b.y) * c;
    lx -= z * b.tilt; ly -= z * b.lean; // leaning, both ways
    const t = clamp(z / b.h, 0, 1) * b.taper; // narrowing unevenly to a ridge or point
    const top = b.h + lx * b.slope[0] + ly * b.slope[1]; // a slanting, broken top
    let d = Math.max(Math.abs(lx) - b.hx * Math.max(0.05, 1 - t * b.sx), Math.abs(ly) - b.hy * Math.max(0.05, 1 - t * (1.3 - b.sx * 0.6)), z - top, -z - 0.2);
    // keep the ray-marcher's steps short where the faces are steep (else it steps through a thin edge)
    if (b.k === undefined) { const g = Math.max(b.hx * b.sx, b.hy * (1.3 - b.sx * 0.6)) * b.taper / b.h + Math.abs(b.tilt) + Math.abs(b.lean); b.k = 0.85 / Math.sqrt(1 + g * g + b.slope[0] ** 2 + b.slope[1] ** 2); }
    d *= b.k;
    const nx = lx / b.hx, ny = ly / b.hy, nzz = z / b.h - 0.5;
    for (const [cx, cy, cz, k] of b.cuts) d = Math.max(d, (nx * cx + ny * cy + nzz * cz * 2 - k) * Math.min(b.hx, b.hy) * 0.6); // broken faces
    return d;
  };
  const strataU = (x, y, z) => z * Math.cos(dip) + (x * Math.cos(dipDir) + y * Math.sin(dipDir)) * Math.sin(dip);
  const rockRaw = (x, y, z) => { let d = 1; for (const b of blocks) d = Math.min(d, block(b, x, y, z)); return d; };
  const rock = (x, y, z) => {
    let d = rockRaw(x, y, z);
    if (d > 0.3 * size) return d;
    // joints and bedding cut into the faces, and a rough, chipped surface
    const sp = giant ? 0.32 : 0.09 * size + 0.05, f = strataU(x, y, z) / sp;
    const fw = f + (fbm(x * 2.1, y * 2.1, z * 2.1, 2) - 0.5) * 1.6; // the bedding wavers
    const groove = Math.max(0, 0.06 - Math.abs(fw - Math.round(fw))) * sp * 0.3 * (fbm(x * 3, y * 3, z * 3, 2) > 0.45 ? 1 : 0);
    const joint = Math.max(0, 0.05 - Math.abs(((x * 0.8 - y * 0.6) / (sp * 2.3)) % 1)) * sp * 0.4;
    return d + groove + joint + (fbm(x * 7 / Math.sqrt(size), y * 7 / Math.sqrt(size), z * 7 / Math.sqrt(size), 3) - 0.5) * 0.05 * Math.sqrt(size) + (vnoise(x * 26, y * 26, z * 26) - 0.5) * 0.014;
  };
  const RS = R * 1.08;
  const stones = (x, y, z) => {
    const q = giant ? 0.3 : 0.12, gx = Math.floor(x / q), gy = Math.floor(y / q);
    let d = 1;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const cx = gx + i, cy = gy + j, hh = hash(cx, cy, variant + size * 3);
      if (hh > 0.3) continue;
      const px = (cx + 0.5) * q, py = (cy + 0.5) * q, rr = q * (0.18 + hash(cy, cx, 5) * 0.25);
      if (Math.hypot(px / RS, py / RS) > 0.95) continue;
      d = Math.min(d, Math.max(Math.abs(x - px) - rr, Math.abs(y - py) - rr * 0.8, Math.abs(z - rr * 0.4) - rr * 0.6, (Math.abs(x - px) + Math.abs(y - py)) * 0.75 - rr) * 0.9);
    }
    return d;
  };
  const scree = (x, y, z) => {
    const r = Math.hypot(x / RS, y / RS);
    return (z - (0.09 * size * Math.max(0, 1 - r * r) + (fbm(x * 9, y * 9, variant, 3) - 0.5) * 0.04 * Math.max(0, 1.1 - r))) * 0.7;
  };
  // wooded: spruces and larches growing out of the rock and the turf on its ledges
  const trees = [];
  if (wooded) {
    const surf = (x, y) => { // the height of the rock (or ground) at (x, y)
      let lo = 0, hi = top + 0.1;
      if (rockRaw(x, y, 0.001) > 0) return 0;
      for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; if (rockRaw(x, y, m) > 0) hi = m; else lo = m; }
      return lo;
    };
    const nt = 3 + size * 4;
    for (let k = 0; k < nt * 3 && trees.length < nt; k++) {
      const a = H(40, k) * TAU, d = Math.sqrt(H(41, k)) * R * 0.95, x = Math.cos(a) * d, y = Math.sin(a) * d;
      if (trees.some((t) => Math.hypot(t.x - x, t.y - y) < 0.16 * Math.sqrt(size))) continue;
      const larch = H(42, k) < 0.3, ht = (0.32 + H(43, k) * 0.38) * (0.8 + 0.2 * Math.sqrt(size));
      trees.push({ x, y, z: surf(x, y) - 0.02, ht, rb: ht * (larch ? 0.26 : 0.3), larch, tiers: 4 + Math.floor(H(44, k) * 3), lean: (H(45, k) - 0.5) * 0.12 });
    }
    top = Math.max(top, ...trees.map((t) => t.z + t.ht));
  }
  const tree = (x, y, z) => {
    let d = 1;
    for (const t of trees) {
      const lz = z - t.z;
      if (lz < -0.05 || lz > t.ht + 0.05) { d = Math.min(d, Math.abs(lz - t.ht / 2) - t.ht / 2 + 0.01); continue; }
      const lx = x - t.x - lz * t.lean, ly = y - t.y, r = Math.hypot(lx, ly);
      let e = Math.hypot(lx, ly) - 0.012 * Math.sqrt(size); // the trunk
      e = Math.max(e, -lz, lz - t.ht);
      for (let k = 0; k < t.tiers; k++) { // the tiers of branches, each a drooping cone
        const z0 = t.ht * (0.12 + 0.8 * k / t.tiers), z1 = Math.min(t.ht, z0 + t.ht * 0.42), rb = t.rb * (1 - k / (t.tiers + 0.6));
        const c = Math.max((r - rb * (1 - (lz - z0) / (z1 - z0))) * 0.8, z0 - lz, lz - z1);
        e = Math.min(e, c);
      }
      d = Math.min(d, e + (fbm(x * 40, y * 40, z * 40, 2) - 0.5) * 0.025);
    }
    return d;
  };
  const sdf = (x, y, z) => Math.min(rock(x, y, z), scree(x, y, z), stones(x, y, z), wooded ? tree(x, y, z) : 1);
  const GRASS = [0.23, 0.29, 0.18], TURF = [0.26, 0.27, 0.19], LIME = [0.6, 0.57, 0.5], GREY = [0.38, 0.37, 0.35];
  const shade = (x, y, z, nx, ny, nz) => {
    if (wooded) {
      const dw = tree(x, y, z);
      if (dw < Math.min(rock(x, y, z), scree(x, y, z), stones(x, y, z)) && dw < 0.01) {
        const t = trees.reduce((a, q) => (Math.hypot(q.x - x, q.y - y) < Math.hypot(a.x - x, a.y - y) ? q : a));
        const lz = z - t.z, n = fbm(x * 30, y * 30, z * 30, 3);
        if (Math.hypot(x - t.x, y - t.y) < 0.02 * Math.sqrt(size) && lz < t.ht * 0.2) return { kind: 'solid', col: [0.22, 0.16, 0.11], spec: 0.02 };
        if (!dry && nz > (heavy ? 0.35 : 0.55) && fbm(x * 20 + 3, y * 20, z * 20, 2) > (heavy ? 0.42 : 0.55)) return { kind: 'solid', col: C.snow, spec: 0.1, aoMin: 0.45 };
        const base = t.larch ? mix3([0.2, 0.24, 0.12], [0.36, 0.38, 0.18], n) : mix3([0.06, 0.11, 0.08], [0.14, 0.2, 0.12], n);
        return { kind: 'solid', col: base, spec: 0.03, aoMin: 0.4, fill: 1.25 };
      }
    }
    const dr = rock(x, y, z), ds = scree(x, y, z), dt = stones(x, y, z);
    const isRock = dr <= ds && dr <= dt + 0.004, isStone = !isRock && dt < ds;
    const r = Math.hypot(x / RS, y / RS);
    if (!isRock && !isStone && (z < -0.004 || Math.max(Math.abs(x), Math.abs(y)) > RS * 1.15)) return { kind: 'none' };
    if (!isRock && !isStone && r > 0.98) return wooded ? { kind: 'none' } : { kind: 'catcher' }; // (no square shadow box round the wider wooded sprite)
    const edge = isRock || isStone ? 1 : clamp((0.8 - r) * 2.5, 0, 0.9);
    const n1 = fbm(x * 6, y * 6, z * 6, 4), n2 = fbm(x * 31, y * 31, z * 31, 2), hz = z / top;
    // snow in patches on the gentler upward faces and ledges, more of it higher up and in deep winter
    const patch = fbm(x * 2.6 / Math.sqrt(size) + 3, y * 2.6 / Math.sqrt(size), z * 2.6, 3) - 0.5; // snow lies in broad patches, not specks
    const snowy = isRock ? nz - (heavy ? 0.55 : 0.72) - (wooded ? 0.12 : 0) + hz * 0.2 + patch * 1.1 : patch * 1.4 - (heavy ? 0.05 : 0.3) + (isStone ? -0.2 : 0);
    if (!dry && snowy > 0.18) return { kind: 'solid', col: mix3(C.snow, [0.7, 0.75, 0.84], clamp(0.5 - snowy, 0, 0.45)), spec: 0.12, alpha: edge, aoMin: 0.5, fill: 1.2 };
    // grass and turf on the ledges low down and over the scree
    const grassy = (isRock ? nz - (wooded ? 0.28 : 0.6) - hz * (wooded ? 0.15 : 0.55) : 0.45 - (isStone ? 0.7 : 0)) + (n1 - 0.5) * 0.8;
    if (grassy > 0.05) return { kind: 'solid', col: mix3(mix3(GRASS, TURF, clamp(n2 * 1.4 - 0.2, 0, 1)), [0.2, 0.2, 0.13], clamp(0.3 - grassy, 0, 0.3)), spec: 0.03, alpha: edge, aoMin: wooded ? 0.6 : 0, fill: wooded ? 1.3 : 1 };
    if (!isRock && !isStone) return { kind: 'solid', col: mix3([0.24, 0.22, 0.18], [0.4, 0.38, 0.33], n2), spec: 0.04, alpha: edge };
    // pale limestone, greyer on the vertical faces, dark in the joints and bedding, rain streaks and lichen
    let col = mix3(GREY, LIME, clamp(n1 * 1.2 - 0.1 + nz * 0.25, 0, 1));
    const sp = giant ? 0.32 : 0.09 * size + 0.05, f = strataU(x, y, z) / sp;
    const fw = f + (fbm(x * 2.1, y * 2.1, z * 2.1, 2) - 0.5) * 1.6;
    col = mix3(col, [0.24, 0.24, 0.23], clamp(0.08 - Math.abs(fw - Math.round(fw)), 0, 0.08) * 5 * (fbm(x * 3, y * 3, z * 3, 2) > 0.45 ? 1 : 0.3));
    col = mix3(col, [0.27, 0.27, 0.26], clamp(fbm(x * 3, y * 3, z * 16, 2) * 1.8 - 0.95, 0, 0.5) * (1 - Math.max(0, nz))); // streaks down the faces
    col = mix3(col, [0.5, 0.5, 0.36], clamp(fbm(x * 18 + 7, y * 18, z * 18, 2) * 2 - 1.15, 0, 0.4)); // lichen
    return { kind: 'solid', col, spec: 0.06, aoMin: 0.5, fill: 1.35 };
  };
  const E = Math.max(RS * 1.18, ...blocks.map((b) => Math.hypot(b.x, b.y) + Math.hypot(b.hx, b.hy) + b.h * Math.abs(b.tilt) + 0.05));
  return { bounds: [-E - (wooded ? 0.15 : 0), -E - (wooded ? 0.15 : 0), -0.1, E + (wooded ? 0.15 : 0), E + (wooded ? 0.15 : 0), top + 0.05], sdf, shade, supersample: 2 };
}

// ===================================================================== Alpine knoll
/**
 * A steep grassy knoll grown over with dwarf mountain pine (krummholz): a hummock of turf, thick dark-green
 * pine cushions on it, a grey rock showing through here and there, snow in patches. Impassable in the game,
 * like rock. size: footprint in tiles (1, 2 or 3).
 */
export function knollScene(variant, size, heavy) {
  const H = (key, k = 0) => hash(variant * 17 + size * 41, k, key);
  const R = size * 0.5, RS = R * 1.05;
  const hm = (0.28 + H(1) * 0.12) * size; // the mound's height
  const cx = (H(2) - 0.5) * 0.2 * size, cy = (H(3) - 0.5) * 0.2 * size;
  const mound = (x, y, z) => {
    const r = Math.hypot((x - cx) / (R * (0.82 + H(4) * 0.1)), (y - cy) / (R * (0.74 + H(5) * 0.12)));
    const top = hm * Math.max(0, 1 - r * r) ** 0.8 + (fbm(x * 3 / size + variant, y * 3 / size, 1, 3) - 0.5) * 0.12 * size * Math.max(0, 1 - r);
    return (z - top) * 0.6;
  };
  // the pine cushions: squat lumpy domes scattered over the mound
  const pines = [];
  const np = 8 + size * 9;
  for (let k = 0; k < np; k++) {
    const a = H(10, k) * TAU, d = Math.sqrt(H(11, k)) * R * 0.9;
    const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * 0.9;
    const rr = (0.12 + H(12, k) * 0.13) * Math.sqrt(size) * (1 - d / R * 0.35);
    pines.push({ x, y, r: rr, h: rr * (0.7 + H(13, k) * 0.5) });
  }
  const groundAt = (x, y) => -mound(x, y, 0) / 0.6;
  for (const p of pines) p.z = groundAt(p.x, p.y);
  const pine = (x, y, z) => {
    let d = 1;
    for (const p of pines) {
      const dz = z - p.z;
      const e = Math.hypot((x - p.x) / p.r, (y - p.y) / p.r, (dz - p.h * 0.25) / p.h) - 1;
      d = smin(d, e * Math.min(p.r, p.h) * 0.8, 0.04 * Math.sqrt(size));
    }
    return d + (fbm(x * 18, y * 18, z * 18, 3) - 0.5) * 0.05 + (vnoise(x * 60, y * 60, z * 60) - 0.5) * 0.02;
  };
  const outcrop = H(20) < 0.7; // a rock breaking through on one flank
  const oa = H(21) * TAU, ox = cx + Math.cos(oa) * R * 0.45, oy = cy + Math.sin(oa) * R * 0.45, orr = 0.12 * size;
  const rock = (x, y, z) => outcrop ? sdRoundBox(x - ox, y - oy, z - groundAt(ox, oy) * 0.8, orr, orr * 0.7, orr * 0.9, 0.02) + (fbm(x * 9, y * 9, z * 9, 3) - 0.5) * 0.05 : 1;
  const sdf = (x, y, z) => Math.min(mound(x, y, z), pine(x, y, z), rock(x, y, z));
  const GRASS = [0.23, 0.29, 0.18], TURF = [0.26, 0.27, 0.19];
  const shade = (x, y, z, nx, ny, nz) => {
    const dm = mound(x, y, z), dp = pine(x, y, z), dr = rock(x, y, z);
    const isPine = dp <= dm && dp <= dr, isRock = !isPine && dr <= dm;
    const r = Math.hypot((x - cx) / RS, (y - cy) / RS);
    if (!isPine && !isRock && (z < -0.004 || Math.max(Math.abs(x), Math.abs(y)) > RS * 1.2)) return { kind: 'none' };
    if (!isPine && !isRock && r > 1.0) return { kind: 'none' }; // nothing round the foot (no shadow box)
    const edge = isPine || isRock ? 1 : clamp((1.0 - r) * 6, 0, 1);
    const n = fbm(x * 9, y * 9, z * 9, 3), n2 = fbm(x * 40, y * 40, z * 40, 2);
    const patch = fbm(x * 2.4 / Math.sqrt(size) + 5, y * 2.4 / Math.sqrt(size), z * 2.4, 3) - 0.5;
    const snowy = nz - (heavy ? 0.4 : 0.6) + patch * 1.2 - (isPine ? 0.15 : 0) - (!isPine && !isRock && r > 0.75 ? 1 : 0); // no snow on the skirt
    if (snowy > 0.2) return { kind: 'solid', col: mix3(C.snow, [0.7, 0.75, 0.84], clamp(0.5 - snowy, 0, 0.45)), spec: 0.12, alpha: edge, aoMin: 0.45 };
    if (isPine) return { kind: 'solid', col: mix3([0.07, 0.12, 0.08], [0.16, 0.24, 0.13], n * 0.7 + n2 * 0.5), spec: 0.04, aoMin: 0.35, fill: 1.2 };
    if (isRock) return { kind: 'solid', col: mix3([0.38, 0.37, 0.35], [0.6, 0.57, 0.5], n), spec: 0.06, aoMin: 0.5 };
    return { kind: 'solid', col: mix3(mix3(GRASS, TURF, clamp(n2 * 1.4 - 0.2, 0, 1)), [0.2, 0.2, 0.13], clamp(0.5 - n, 0, 0.3)), spec: 0.03, alpha: edge, aoMin: 0.5 };
  };
  const E = RS * 1.25;
  return { bounds: [-E, -E, -0.1, E, E, hm + 0.5 * Math.sqrt(size)], sdf, shade, supersample: 2 };
}

// ===================================================================== scree
/**
 * Loose stones and flat slabs lying on the ground: scree fallen from the crags. Passable (it slows men
 * down). Footprint one tile; low.
 */
export function screeScene(variant, heavy, dry = false) {
  const stones = [];
  const n = 12 + Math.floor(hash(variant, 1) * 8);
  for (let k = 0; k < n; k++) {
    const a = hash(variant, k, 2) * TAU, d = Math.sqrt(hash(variant, k, 3)) * 0.42;
    const r = 0.06 + hash(variant, k, 4) ** 2 * 0.14;
    stones.push({ x: Math.cos(a) * d, y: Math.sin(a) * d, r, h: r * (0.35 + hash(variant, k, 5) * 0.5), rot: hash(variant, k, 6) * TAU, e: 0.6 + hash(variant, k, 7) * 0.6 });
  }
  const stone = (x, y, z) => {
    let d = 1;
    for (const s of stones) {
      const c = Math.cos(s.rot), si = Math.sin(s.rot), lx = (x - s.x) * c + (y - s.y) * si, ly = -(x - s.x) * si + (y - s.y) * c;
      const b = Math.max(Math.abs(lx) - s.r, Math.abs(ly) - s.r * s.e, Math.abs(z - s.h * 0.35) - s.h * 0.65, (Math.abs(lx) + Math.abs(ly)) * 0.72 - s.r);
      d = Math.min(d, b * 0.8 + (vnoise(x * 50, y * 50, z * 50) - 0.5) * 0.008);
    }
    return d;
  };
  const sdf = (x, y, z) => Math.min(stone(x, y, z), z * 0.7);
  const shade = (x, y, z, nx, ny, nz) => {
    const isStone = stone(x, y, z) < z * 0.7 + 0.002;
    if (!isStone) return z < -0.004 || Math.hypot(x, y) > 0.5 ? { kind: 'none' } : { kind: 'catcher' };
    const n = fbm(x * 25, y * 25, z * 25, 3);
    if (!dry && nz > (heavy ? 0.7 : 0.85) && fbm(x * 12 + 3, y * 12, 1, 2) > (heavy ? 0.55 : 0.68)) return { kind: 'solid', col: C.snow, spec: 0.12, aoMin: 0.5 };
    let col = mix3([0.36, 0.35, 0.33], [0.62, 0.6, 0.55], n);
    col = mix3(col, [0.33, 0.36, 0.26], clamp(fbm(x * 30 + 7, y * 30, z * 30, 2) * 2 - 1.2, 0, 0.4));
    return { kind: 'solid', col, spec: 0.06, aoMin: 0.5 };
  };
  return { bounds: [-0.62, -0.62, -0.05, 0.62, 0.62, 0.2], sdf, shade, supersample: 2 };
}

// ===================================================================== landing boat
/**
 * A ship's cutter of the 1915 landings, rowed in towards the beach, bow towards -x: a clinker-built
 * wooden hull, oars out, the men packed in on the thwarts in khaki with their packs. Drawn on the water.
 * full: crowded with men (false: drifting empty, the crew shot down, an oar trailing).
 */
export function boatScene(variant, full = true, frame = -1, one = false, back = false) {
  // frame: a stroke of the oars (0-3) or -1 at rest; one: a single oarsman rowing her back out; back: bow towards +x
  const ph = frame < 0 ? null : (frame / 4) * Math.PI * 2;
  const L = 0.82, B = 0.27, D = 0.2; // half-length, half-beam, depth
  const Z0 = 0.13; // the gunwale; the keel is below the water line
  const beam = (x) => B * Math.max(0.04, 1 - Math.max(0, -x / L) ** 2 * 0.9 - Math.max(0, x / L) ** 3 * 0.3); // a fine bow, a fuller stern
  const ell = (x, y, z, l, w, dd) => (Math.hypot(x / l, y / w, (z - Z0) / dd) - 1) * Math.min(l, w, dd);
  // an open bowl: the lower half of a hull-shaped ellipsoid, with its inside hollowed out to a thin skin
  const hullOuter = (x, y, z) => Math.max(ell(x, y, z, L, beam(x), D), z - Z0);
  const hull = (x, y, z) => {
    const inner = ell(x, y, z, L - 0.05, Math.max(0.01, beam(x) - 0.028), D - 0.03);
    let d = Math.max(hullOuter(x, y, z), -inner);
    d = Math.min(d, Math.max(hullOuter(x, y, z), Math.abs(z - (Z0 - D * 0.62)) - 0.008)); // floorboards
    for (let k = -2; k <= 2; k++) d = Math.min(d, Math.max(Math.abs(x - k * 0.24) - 0.035, Math.abs(z - (Z0 - 0.035)) - 0.012, hullOuter(x, y, z) - 0.001)); // thwarts across
    return d;
  };
  // the men: British infantry from the soldier models, sitting on the thwarts facing the bow, rifles upright
  const men = [];
  if (one) men.push({ x: 0.06, y: 0, fig: figureOf('uk', 'sit', 0, variant % 3) });
  if (full && !one) for (let k = -2; k <= 2; k++) for (const sy of [-1, 0, 1]) if (hash(variant, k, sy) > 0.15) men.push({ x: k * 0.24 + 0.02, y: sy * 0.135 * (1 - Math.max(0, -k - 1) * 0.35), fig: figureOf('uk', 'sit', 0, Math.floor(hash(variant, k, sy, 3) * 3)) });
  const floor = Z0 - D * 0.62;
  const toMan = (m, x, y, z) => [-(x - m.x) / MAN_K, -(y - m.y) / MAN_K, (z - floor) / MAN_K]; // (facing -x, the bow)
  const near = (x, y) => men.filter((m) => Math.abs(x - m.x) < 0.2 && Math.abs(y - m.y) < 0.2);
  const man = (x, y, z) => {
    let d = 1;
    for (const m of near(x, y)) d = Math.min(d, m.fig.eval(toMan(m, x, y, z))[0] * MAN_K);
    return men.length ? Math.min(d, Math.max(0.03, Math.min(...men.map((m) => Math.hypot(x - m.x, y - m.y))) - 0.16)) : 1;
  };
  // an oar from its rowlock out over the water; in a stroke the blade sweeps aft in the water and comes
  // forward lifted clear of it
  const oar = (x, y, z, ox, sy, a) => {
    const sw = ph === null ? 0 : Math.cos(ph + a), lift = ph === null ? 0 : Math.max(0, Math.sin(ph + a)) * 0.09;
    return sdCapsule(x, y, z, ox, sy * beam(ox) * 0.9, Z0 + 0.02, ox - 0.12 + sw * 0.2, sy * (B + 0.42), -0.01 + lift, 0.012, 0.012);
  };
  const oars = (x, y, z) => {
    let d = 1;
    if (one) for (const sy of [-1, 1]) d = Math.min(d, oar(x, y, z, 0.1, sy, 0));
    else if (full) for (let k = -1; k <= 1; k++) for (const sy of [-1, 1]) d = Math.min(d, oar(x, y, z, k * 0.3 + 0.1, sy, ph === null ? hash(variant, k, sy, 5) * 2 : k * 0.25));
    else d = Math.min(d, sdCapsule(x, y, z, 0.2, 0.2, Z0 + 0.01, 0.05, 0.75, -0.01, 0.012, 0.012));
    return d;
  };
  const sdf = (x, y, z) => Math.min(hull(x, y, z), man(x, y, z), oars(x, y, z));
  const shade = (x, y, z, nx, ny, nz) => {
    const dh = hull(x, y, z), dm = man(x, y, z), dor = oars(x, y, z);
    if (dm < dh && dm < dor) {
      const m = near(x, y).reduce((a, q) => (!a || q.fig.eval(toMan(q, x, y, z))[0] < a.fig.eval(toMan(a, x, y, z))[0] ? q : a), null);
      if (m) { const p = toMan(m, x, y, z); return { kind: 'solid', col: m.fig.colour(m.fig.eval(p)[1], p), spec: 0.05 }; }
    }
    if (dor < dh) return { kind: 'solid', col: [0.55, 0.45, 0.3], spec: 0.05 };
    const inside = ell(x, y, z, L - 0.05, Math.max(0.01, beam(x) - 0.028), D - 0.03) < 0.012 && nz > -0.2;
    const plank = !inside && Math.abs((((z + 1) * 26) % 1) - 0.5) < 0.08 ? 0.75 : 1; // clinker strakes
    const col = inside ? [0.48, 0.38, 0.25] : z < 0.035 ? [0.2, 0.22, 0.2] : mix3([0.34, 0.33, 0.32], [0.5, 0.48, 0.45], fbm(x * 20, y * 20, z * 20, 2)); // grey paint, a dark boot-top
    return { kind: 'solid', col: mul3(col, plank), spec: 0.05 };
  };
  if (back) return { bounds: [-L - 0.1, -B - 0.55, -0.02, L + 0.1, B + 0.55, 0.48], sdf: (x, y, z) => sdf(-x, -y, z), shade: (x, y, z, nx, ny, nz) => shade(-x, -y, z, -nx, -ny, nz), supersample: 2 };
  return { bounds: [-L - 0.1, -B - 0.55, -0.02, L + 0.1, B + 0.55, 0.48], sdf, shade, supersample: 2 };
}

// ===================================================================== a smashed boat
/**
 * What a shell leaves of a boat: kind 0-2, a few broken planks and a thwart floating awash; kind 3, the
 * bow half of the hull, broken off at a jagged edge, low in the water. Only what is above the surface.
 */
export function boatPieceScene(kind) {
  const H = (k, j = 0) => hash(kind * 11 + 3, j, k);
  const parts = [];
  if (kind < 3) for (let k = 0; k < 1 + Math.floor(H(1) * 2); k++) {
    const a = H(2, k) * Math.PI, l = 0.14 + H(3, k) * 0.22, cx = (H(4, k) - 0.5) * 0.5, cy = (H(5, k) - 0.5) * 0.35;
    parts.push({ cx, cy, a, l, w: 0.03 + H(6, k) * 0.03, t: 0.012 + H(7, k) * 0.01, grey: H(8, k) < 0.5 });
  }
  const plank = (q, x, y, z) => { const c = Math.cos(q.a), s2 = Math.sin(q.a), lx = (x - q.cx) * c + (y - q.cy) * s2, ly = -(x - q.cx) * s2 + (y - q.cy) * c; return sdRoundBox(lx, ly, z - 0.004, q.l, q.w, q.t, 0.006) + (Math.abs(lx) > q.l - 0.04 ? (vnoise(ly * 80, z * 80, q.a) - 0.5) * 0.03 : 0); };
  const L = 0.5, B = 0.26, D = 0.2;
  const half = (x, y, z) => { // the forward half of the hull, tilted, sitting low
    const zz = z - 0.05 - x * 0.08, beam = B * Math.max(0.04, 1 - Math.max(0, -x / L) ** 2 * 0.9);
    let d = Math.max((Math.hypot(x / L, y / beam, zz / D) - 1) * 0.15, zz - 0.0);
    d = Math.max(d, -((Math.hypot(x / (L - 0.04), y / (beam - 0.025), (zz - 0.01) / (D - 0.025)) - 1) * 0.15)); // hollow
    d = Math.max(d, x - 0.06 - (vnoise(y * 40, z * 40, 1) - 0.5) * 0.12); // broken off aft
    return d;
  };
  const sdf = (x, y, z) => Math.max(kind === 3 ? half(x, y, z) : Math.min(...parts.map((q) => plank(q, x, y, z))), -z);
  const shade = (x, y, z, nx, ny, nz) => {
    const n = fbm(x * 30, y * 30, z * 30, 2);
    const grey = kind === 3 ? nz < 0.5 && z < 0.06 : (parts.reduce((a, q) => (plank(q, x, y, z) < plank(a, x, y, z) ? q : a)).grey && nz > 0.3);
    const col = grey ? mix3([0.34, 0.33, 0.32], [0.48, 0.46, 0.44], n) : mix3([0.36, 0.28, 0.18], [0.52, 0.41, 0.27], n);
    return { kind: 'solid', col: mix3(col, [0.12, 0.15, 0.16], z < 0.01 ? 0.4 : 0.1), spec: 0.15 };
  };
  return { bounds: [-0.6, -0.5, -0.005, 0.6, 0.5, 0.2], sdf, shade, supersample: 2 };
}

// ===================================================================== the River Clyde
/**
 * The SS River Clyde, the collier run aground at V Beach as a 'Trojan horse': a long black riveted hull
 * streaked with rust, bow towards -x on the sand, square sally ports cut in her sides with gangways
 * running down them, a sandbagged machine-gun nest on the foredeck, a white bridge amidships, one tall
 * funnel and two masts. Footprint about 7 x 1.2 tiles.
 */
export function clydeScene() {
  const L = 3.4, B = 0.55, H = 0.75; // half-length, half-beam, freeboard
  const hull = (x, y, z) => {
    const bow = Math.max(0, (-x - L + 0.9) / 0.9), stern = Math.max(0, (x - L + 0.5) / 0.5);
    const w = B * (1 - bow * bow * 0.95) * (1 - stern * stern * 0.4);
    let d = Math.max(sdBox2(x, y, L, Math.max(0.02, w)), z - H - Math.max(0, -x - L + 1.2) * 0.12, -z - 0.05); // the sheer rises to the bow
    // sally ports: dark openings in her side, two each side forward of the bridge
    return d;
  };
  const deck = (x, y, z) => {
    const bridge = sdRoundBox(x - 0.3, y, z - H - 0.22, 0.32, B * 0.75, 0.22, 0.02);
    const wheel = sdRoundBox(x - 0.32, y, z - H - 0.5, 0.18, B * 0.55, 0.07, 0.01);
    const funnel = Math.max(Math.hypot(x - 0.95, y) - 0.13, Math.abs(z - H - 0.75) - 0.75);
    const mast1 = Math.max(Math.hypot(x + 1.9, y) - 0.03, Math.abs(z - H - 0.9) - 0.9);
    const mast2 = Math.max(Math.hypot(x - 2.3, y) - 0.03, Math.abs(z - H - 0.8) - 0.8);
    const hatch = Math.min(sdRoundBox(x + 1.2, y, z - H - 0.06, 0.3, 0.3, 0.06, 0.01), sdRoundBox(x - 1.7, y, z - H - 0.06, 0.3, 0.3, 0.06, 0.01));
    const nest = Math.max(Math.hypot(x + 2.75, y) - 0.22, Math.abs(z - H - 0.2) - 0.1, -(Math.hypot(x + 2.75, y) - 0.15)); // sandbags round the gun
    const gun = sdCapsule(x, y, z, -2.75, 0, H + 0.24, -3.05, 0, H + 0.26, 0.025);
    return Math.min(bridge, wheel, funnel, mast1, mast2, hatch, nest, gun);
  };
  const gangways = (x, y, z) => { let d = 1; for (const gx of [-1.5, -0.8]) for (const sy of [-1, 1]) d = Math.min(d, sdCapsule(x, y, z, gx, sy * B, 0.3, gx - 0.45, sy * (B + 0.55), 0.02, 0.07, 0.07)); return d; };
  const sdf = (x, y, z) => Math.min(hull(x, y, z), deck(x, y, z), gangways(x, y, z), z * 0.7 + (Math.hypot(x / (L + 0.6), y / (B + 0.8)) < 1 ? 0 : 1));
  const shade = (x, y, z, nx, ny, nz) => {
    const dh = hull(x, y, z), dd = deck(x, y, z), dg = gangways(x, y, z);
    const n = fbm(x * 12, y * 12, z * 12, 3);
    if (dg < dh && dg < dd && dg < 0.02) return { kind: 'solid', col: [0.4, 0.33, 0.24], spec: 0.03 };
    if (dd < dh && dd < 0.02) {
      if (Math.hypot(x - 0.95, y) < 0.15 && z > H + 0.1) return { kind: 'solid', col: z > H + 1.3 ? [0.1, 0.1, 0.1] : [0.55, 0.32, 0.18], spec: 0.08 }; // funnel, black-topped
      if (Math.hypot(x + 2.75, y) < 0.25 && z > H) return { kind: 'solid', col: mix3([0.55, 0.48, 0.35], [0.65, 0.58, 0.44], n), spec: 0.02 }; // sandbags
      if (Math.abs(x - 0.3) < 0.34 && z > H + 0.02) return { kind: 'solid', col: mix3([0.72, 0.7, 0.64], [0.82, 0.8, 0.74], n), spec: 0.06 }; // the white bridge
      return { kind: 'solid', col: [0.3, 0.25, 0.2], spec: 0.04 };
    }
    if (dh < 0.02) {
      if (nz > 0.7 && z > H - 0.05) return { kind: 'solid', col: mix3([0.36, 0.32, 0.27], [0.46, 0.41, 0.34], n), spec: 0.03 }; // the deck
      // the sally ports cut in her sides
      for (const gx of [-1.5, -0.8]) if (Math.abs(x - gx) < 0.12 && Math.abs(z - 0.35) < 0.1 && Math.abs(Math.abs(y) - B) < 0.03) return { kind: 'solid', col: [0.03, 0.03, 0.03], spec: 0 };
      let col = mix3([0.08, 0.08, 0.09], [0.16, 0.15, 0.15], n); // black hull
      col = mix3(col, [0.38, 0.2, 0.1], clamp(fbm(x * 6, y * 6, z * 30, 2) * 2 - 1.1, 0, 0.6)); // rust streaks
      if (z < 0.12) col = mix3(col, [0.35, 0.12, 0.08], 0.6); // red below the waterline
      if (Math.abs(((x * 7) % 1)) < 0.03) col = mul3(col, 0.7); // plate seams
      return { kind: 'solid', col, spec: 0.1 };
    }
    return z < -0.004 ? { kind: 'none' } : { kind: 'catcher' };
  };
  return { bounds: [-L - 0.7, -B - 1.0, -0.06, L + 0.7, B + 1.0, H + 1.85], sdf, shade, supersample: 2 };
}

// ===================================================================== MG pillbox
/**
 * Concrete machine-gun pillbox: an octagonal blockhouse with board-marked walls, a firing slit in every
 * face, an overhanging roof slab with turf thrown over it, and a ring of sandbags at its foot. Footprint
 * ~1.3 tiles. wrecked: the roof cracked and slumped, a corner blown in, blackened, rubble all round.
 */
export function bunkerScene(snow, wrecked) {
  const A = 0.38, H = 0.27, RA = 0.45, RT = 0.065; // wall apothem and height, roof apothem and thickness
  const oct = (x, y) => Math.max(Math.abs(x), Math.abs(y), (Math.abs(x) + Math.abs(y)) / Math.SQRT2);
  const N = Array.from({ length: 8 }, (_, k) => [Math.cos((k * TAU) / 8), Math.sin((k * TAU) / 8)]);
  const sag = (x, y) => (wrecked ? Math.max(0, x + y) * 0.12 + Math.max(0, x - y) * 0.05 : 0); // the slumped roof
  const blast = (x, y, z) => Math.hypot(x - 0.3, y - 0.12, z - 0.3) - 0.2; // the corner blown in
  const walls = (x, y, z) => {
    let d = Math.max(oct(x, y) - A, z - H + sag(x, y) * 0.6, -z - 0.05);
    // the slits: one in every face, cut right through the wall
    for (const [c, s] of N) {
      const nn = x * c + y * s, t = -x * s + y * c;
      d = Math.max(d, -Math.max(Math.abs(t) - 0.1, Math.abs(z - 0.17) - 0.045, A - 0.13 - nn));
    }
    if (wrecked) d = Math.max(d, -blast(x, y, z));
    return d + (vnoise(x * 40, y * 40, z * 40) - 0.5) * (wrecked ? 0.012 : 0.004);
  };
  const roof = (x, y, z) => {
    const zz = z + sag(x, y);
    let d = Math.max(oct(x, y) - RA, Math.abs(zz - H - RT / 2) - RT / 2) - 0.006;
    if (wrecked) d = Math.max(d, -blast(x, y, z), -(Math.abs(x - y * 0.7 - 0.02) - 0.012)); // and a crack across it
    return d;
  };
  const turf = (x, y, z) => {
    const zz = z + sag(x, y), r = oct(x, y) / (RA - 0.03);
    const top = H + RT + 0.05 * Math.max(0, 1 - r * r) + (fbm(x * 14, y * 14, 2.1, 3) - 0.5) * 0.035;
    let d = Math.max((zz - top) * 0.7, oct(x, y) - RA + 0.04, H + RT - 0.01 - zz);
    if (wrecked) d = Math.max(d, -blast(x, y, z));
    return d;
  };
  const bags = (x, y, z) => {
    const a = Math.atan2(y, x), r = Math.hypot(x, y), n = 22, k = Math.round((a / TAU) * n), ak = (k * TAU) / n;
    if (r < 0.4 || r > 0.62 || z > 0.12) return Math.max(Math.abs(r - 0.51) - 0.06, z - 0.12, 0.01);
    let d = 1;
    for (const row of [0, 1]) {
      const a2 = ak + (row ? TAU / n / 2 : 0), j = hash(k, row, 5);
      if (wrecked && j < 0.35) continue; // burst and scattered
      const cx = Math.cos(a2) * 0.51, cy = Math.sin(a2) * 0.51, lx = (x - cx) * -Math.sin(a2) + (y - cy) * Math.cos(a2), ly = (x - cx) * Math.cos(a2) + (y - cy) * Math.sin(a2);
      d = Math.min(d, sdRoundBox(lx, ly, z - 0.026 - row * 0.046, 0.058, 0.04, 0.022, 0.02));
    }
    return d + (vnoise(x * 70, y * 70, z * 70) - 0.5) * 0.008;
  };
  const rubble = (x, y, z) => {
    if (!wrecked) return 1;
    let d = 1;
    for (let k = 0; k < 14; k++) {
      const a = hash(k, 1) * TAU, r = 0.4 + hash(k, 2) * 0.28, cx = Math.cos(a) * r + 0.1, cy = Math.sin(a) * r + 0.06;
      const sz = 0.025 + hash(k, 3) * 0.04;
      d = Math.min(d, sdRoundBox(x - cx, y - cy, z - sz * 0.6, sz, sz * 0.8, sz * 0.6, 0.006));
    }
    return d;
  };
  const mound = (x, y, z) => {
    const r = Math.hypot(x / 0.66, y / 0.66);
    return (z - (0.06 * Math.max(0, 1 - r * r) + (fbm(x * 9, y * 9, 1.7, 3) - 0.5) * 0.03 * Math.max(0, 1 - r))) * 0.7;
  };
  const parts = (x, y, z) => {
    const list = [['ground', mound(x, y, z)], ['wall', walls(x, y, z)], ['roof', roof(x, y, z)], ['turf', turf(x, y, z)], ['bags', bags(x, y, z)], ['rubble', rubble(x, y, z)]];
    let best = list[0];
    for (const p of list) if (p[1] < best[1]) best = p;
    return best;
  };
  // the dark chamber inside, seen through the slits (and through the breach)
  const interior = (x, y, z) => Math.max(oct(x, y) - (A - 0.09), Math.abs(z - 0.13) - 0.12);
  const sdf = (x, y, z) => Math.max(parts(x, y, z)[1], -interior(x, y, z));
  const shade = (x, y, z, nx, ny, nz) => {
    if (interior(x, y, z) < 0.012) return { kind: 'solid', col: wrecked ? mix3([0.05, 0.045, 0.04], [0.13, 0.12, 0.11], fbm(x * 40, y * 40, z * 40, 2)) : [0.02, 0.018, 0.016] };
    const [m] = parts(x, y, z);
    const n = fbm(x * 50, y * 50, z * 50, 3);
    const snowy = snowAt(x, y, z, nz, snow, 0.55);
    const burnt = wrecked ? clamp(1.1 - blast(x, y, z) * 3.5 + (fbm(x * 9, y * 9, z * 9, 2) - 0.5), 0, 0.85) : 0;
    const scorch = (col) => mix3(col, [0.05, 0.045, 0.04], burnt);
    switch (m) {
      case 'ground': {
        const r = Math.hypot(x / 0.66, y / 0.66);
        if (z < -0.004) return { kind: 'none' };
        if (r > 0.97) return { kind: 'catcher' };
        if (snowy) return { kind: 'solid', col: mix3(C.snow, [0.66, 0.7, 0.77], 0.35), spec: 0.05, alpha: clamp((0.97 - r) * 2.6, 0.05, 1) };
        return { kind: 'solid', col: scorch(mix3([0.07, 0.065, 0.06], [0.22, 0.2, 0.18], n)), spec: 0.08, alpha: clamp((0.97 - r) * 2.6, 0.05, 1) };
      }
      case 'wall': case 'roof': case 'rubble': {
        if (snowy && m !== 'wall') return { kind: 'solid', col: C.snow, spec: 0.1 };
        let col = mix3([0.36, 0.355, 0.335], [0.56, 0.55, 0.52], n);
        if (m === 'wall') {
          col = mix3(col, [0.27, 0.265, 0.25], ((z * 22) % 1) < 0.08 ? 0.5 : 0); // board marks of the formwork
          col = mix3(col, [0.24, 0.23, 0.21], clamp(fbm(x * 30, y * 30, z * 6, 2) * 1.4 - 0.55, 0, 0.6) * clamp((0.2 - z) * 6, 0, 1)); // rain streaks
          col = mix3(col, [0.16, 0.14, 0.12], clamp((0.04 - z) * 14, 0, 0.7)); // mud splashed up the foot
        }
        if (m === 'rubble') col = mix3(col, [0.1, 0.09, 0.08], 0.55 + n * 0.3);
        return { kind: 'solid', col: scorch(col), spec: 0.06 };
      }
      case 'turf': {
        if (snowy) return { kind: 'solid', col: C.snow, spec: 0.1 };
        const g = fbm(x * 40 + 5, y * 40, z * 40, 3);
        return { kind: 'solid', col: scorch(mix3(mix3([0.08, 0.07, 0.06], [0.22, 0.19, 0.15], n), [0.2, 0.22, 0.13], clamp(g * 1.5 - 0.6, 0, 0.6))), spec: 0.04 };
      }
      case 'bags': {
        if (snowy) return { kind: 'solid', col: C.snow, spec: 0.12 };
        let col = mix3(C.burlapDark, C.burlap, 0.25 + fbm(x * 120, y * 120, z * 120, 3) * 0.7);
        col = mix3(col, [0.13, 0.11, 0.09], clamp(fbm(x * 20 + 3, y * 20, z * 20, 2) * 1.6 - 0.7, 0, 0.8) + clamp((0.05 - z) * 8, 0, 0.5));
        return { kind: 'solid', col: scorch(col), spec: 0.04 };
      }
    }
    return { kind: 'none' };
  };
  return { bounds: [-0.72, -0.72, -0.1, 0.72, 0.72, 0.5], sdf, shade, supersample: 2 };
}

// ===================================================================== field howitzer (8 directions x wheel frames)
/**
 * WW1 light field howitzer modelled on the reference art: armoured shield with sight window, short barrel
 * over recoil cylinders, spoked wooden wheels with steel tyres, box trail with spade and lunette.
 * dir: heading index 0..7 (angle dir*45deg in map space, 0 = +x). frame: wheel rotation step 0..7.
 */
export function gunScene(dir, frame, travel = false) {
  const M = 0.195; // metres -> tiles (same scale as the soldiers)
  const th = (dir * Math.PI) / 4, ct = Math.cos(th), st = Math.sin(th);
  const SPOKES = 14, WR = 0.74, TRACK = 0.84;
  const rot = (frame / 8) * ((Math.PI * 2) / SPOKES);
  const EL = travel ? 0.2 : 0.42; // barrel elevation (rad): laid for firing, or lowered for the march
  const TILT = travel ? 0.25 : 0; // on the move the trail is lifted off the ground (hauled by the crew), the carriage tipped about its axle
  const piv = [0.15, 0, 1.0], bdir = [Math.cos(EL), 0, Math.sin(EL)];
  const along = (k) => [piv[0] + bdir[0] * k, 0, piv[2] + bdir[2] * k];
  const B0 = along(-0.7), B1 = along(1.15), B2 = along(1.3);
  const R0 = along(-0.55), R1 = along(0.9);

  const wheel = (f, s, z) => {
    const u = f, v = z - WR, w = Math.abs(s) - TRACK;
    const r = Math.hypot(u, v);
    const tyre = Math.max(Math.abs(r - WR + 0.045) - 0.045, Math.abs(w) - 0.05);
    const felloe = Math.max(Math.abs(r - WR + 0.11) - 0.035, Math.abs(w) - 0.04);
    const hub = Math.min(Math.max(r - 0.13, Math.abs(w) - 0.11), Math.max(r - 0.07, Math.abs(w + 0.0) - 0.16));
    const a = Math.atan2(v, u) - rot, per = (Math.PI * 2) / SPOKES;
    const da = a - Math.round(a / per) * per;
    const spoke = Math.max(Math.hypot(r * Math.sin(da), w) - 0.03 + r * 0.012, r - WR + 0.1, 0.1 - r);
    return [Math.min(tyre, felloe, hub, spoke), tyre < Math.min(felloe, hub, spoke) ? 'tyre' : hub < Math.min(felloe, spoke) ? 'steel' : 'wood'];
  };
  const steel = (f, s, z) => {
    const axle = sdCapsule(f, s, z, 0, -TRACK, WR, 0, TRACK, WR, 0.055);
    // split trail: two box legs from the axle back to the ground. Laid for firing they are spread wide in a V,
    // each with its spade dug in; on the march they are closed together, with the towing ring at the end
    const tl = -2.95, t = clamp(f / tl, 0, 1), spread = travel ? 0.07 : 0.92;
    const leg = (side) => {
      const cs = side * mix(0.16, spread, t); // the leg's centre line, opening out towards its end
      return Math.max(sdRoundBox(f - tl / 2, s - cs, z - mix(0.62, 0.12, t), 1.5, mix(0.075, 0.06, t), mix(0.12, 0.075, t), 0.015), -f - 3.0);
    };
    const trail = Math.min(leg(1), leg(-1), sdRoundBox(f + 0.35, s, z - 0.6, 0.06, 0.2, 0.08, 0.01)); // and a transom joining them near the axle
    const spade = travel ? 1 : Math.min(sdRoundBox(f + 2.95, s - spread, z - 0.06, 0.05, 0.13, 0.11, 0.01), sdRoundBox(f + 2.95, s + spread, z - 0.06, 0.05, 0.13, 0.11, 0.01));
    const lunette = travel ? Math.max(Math.abs(Math.hypot(f + 3.15, s) - 0.1) - 0.035, Math.abs(z - 0.13) - 0.03) : 1;
    // cradle cheeks either side of the barrel, and the shield
    const cradle = sdRoundBox(f - 0.05, Math.abs(s) - 0.2, z - 0.82, 0.38, 0.03, 0.26, 0.01);
    const sx = f - 0.42 + (z - 1.0) * 0.08; // shield leans back slightly
    let shield = sdRoundBox(sx, s, z - 1.08, 0.014, 0.8, 0.55, 0.01);
    shield = Math.max(shield, -(sdRoundBox(sx, s - 0.28, z - 1.18, 0.1, 0.1, 0.06, 0.01))); // sight window
    shield = Math.max(shield, (Math.abs(s) - 0.8) + (z - 1.6) * 0.9); // bevelled top corners
    const barrel = Math.min(sdCapsule(f, s, z, B0[0], 0, B0[2], B1[0], 0, B1[2], 0.16, 0.14), sdCapsule(f, s, z, B1[0], 0, B1[2], B2[0], 0, B2[2], 0.155, 0.155));
    const breech = sdRoundBox(f - B0[0] + 0.05, s, z - B0[2] + 0.02, 0.14, 0.15, 0.15, 0.03);
    const recoil = Math.min(sdCapsule(f, s, z, R0[0], 0.07, R0[2] - 0.17, R1[0], 0.07, R1[2] - 0.17, 0.055), sdCapsule(f, s, z, R0[0], -0.07, R0[2] - 0.17, R1[0], -0.07, R1[2] - 0.17, 0.055));
    const hw = Math.max(Math.abs(Math.hypot(f + 0.25, z - 0.78) - 0.11) - 0.012, Math.abs(s - 0.32) - 0.012); // elevating handwheel
    return Math.min(axle, trail, spade, lunette, cradle, shield, barrel, breech, recoil, hw);
  };
  const local = (x, y, z) => {
    const f = (x * ct + y * st) / M, s = (-x * st + y * ct) / M, zz = z / M;
    if (!TILT) return [f, s, zz];
    const c = Math.cos(TILT), sn = Math.sin(TILT); // the model tipped about the axle (f = 0, z = WR)
    return [f * c - (zz - WR) * sn, s, WR + f * sn + (zz - WR) * c];
  };
  const parts = (x, y, z) => {
    const [f, s, zz] = local(x, y, z);
    const [dw, wm] = wheel(f, s, zz);
    const ds = steel(f, s, zz);
    return dw < ds ? [dw * M, wm, f, s, zz] : [ds * M, 'paint', f, s, zz];
  };
  const sdf = (x, y, z) => Math.min(z, parts(x, y, z)[0]);
  const shade = (x, y, z, nx, ny, nz) => {
    const [d, m, f, s, zz] = parts(x, y, z);
    if (z < d) return { kind: 'catcher' };
    const n = fbm(f * 6, s * 6, zz * 6, 3), fine = vnoise(f * 40, s * 40, zz * 40);
    if (m === 'tyre') return { kind: 'solid', col: mix3([0.16, 0.12, 0.09], [0.34, 0.24, 0.16], n), spec: 0.25, shin: 30 };
    if (m === 'wood') return { kind: 'solid', col: mix3([0.22, 0.17, 0.12], [0.4, 0.32, 0.23], n * 0.7 + fine * 0.3), spec: 0.05 };
    if (m === 'steel') return { kind: 'solid', col: [0.22, 0.23, 0.19], spec: 0.5, shin: 40 };
    // olive-drab paint, worn to dark steel on edges, with mud low down
    let col = mix3([0.22, 0.24, 0.18], [0.36, 0.38, 0.29], n);
    if (fine > 0.8) col = mix3(col, [0.17, 0.17, 0.16], 0.6);
    col = mix3(col, [0.2, 0.15, 0.1], clamp((0.45 - zz) * 1.5, 0, 0.6));
    return { kind: 'solid', col, spec: 0.28, shin: 28 };
  };
  const E = 3.4 * M;
  return { bounds: [-E, -E, -0.01, E + 0.15, E + 0.12, 1.9 * M], sdf, shade, supersample: 3 };
}

void smin; void mix;
