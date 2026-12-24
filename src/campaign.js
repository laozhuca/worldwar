// Campaign mode: five levels, each a battle with its own setup, objectives, timed events and medals.
// DOM-free (driven from main.js, and headlessly from the tests). A level's progress lives in
// state.campaign as plain data, so a campaign battle saves and loads like any other.
import { PLAYER, ENEMY, DIFFICULTY } from './config.js';
import { createGame, spawnUnit, pushMessage, orderMove, orderBarrage, HQ_HOLD } from './game.js';
import { makeDestructible, campaignHouse, dressLevel } from './battlefields.js';
import { endMatch } from './football.js';
import { mingle, regroupAll, wanderTick, gatherForMatch } from './truce.js';
import { frontLine, teamDir, tileAt, noSquares, makesSquare } from './map.js';

const DAY_LENGTH = 420; // seconds of game time per 24 hours (as atmosphere.js)
const NEST_MUSTER = 75; // San Michele: seconds between fresh squads coming up to each nest still firing (its strongpoint's headquarters)

/** Hours since midnight of day 1 at the battle's current time. */
export function clockHours(state) {
  return (state.startHour ?? 9) + (state.time / (state.dayLength || DAY_LENGTH)) * 24;
}
/** "Day 2, 14:30" for a number of hours since midnight of day 1. */
export function dayTime(h) {
  const day = Math.floor(h / 24) + 1, hh = Math.floor(h % 24), mm = Math.floor((h % 1) * 60);
  return `Day ${day}, ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
const left = (h) => { const d = Math.floor(h / 24), r = Math.floor(h % 24), m = Math.floor((h % 1) * 60); return d ? `${d} d ${r} h` : r ? `${r} h ${m} min` : `${m} min`; };

/** The player's front-line trench tiles (indices into map.tiles) as the battle begins. */
function frontTiles(state) {
  const f = frontLine(state.map, PLAYER), out = [];
  f.forEach((x, y) => { if (x >= 0) out.push(y * state.map.w + x); });
  return out;
}
const frontHeld = (state) => state.campaign.front.filter((i) => state.map.tiles[i].owner === PLAYER).length;
/**
 * The tracker's line for a level lost when too much of our line falls: the number held picked out as it runs low -
 * amber below three-quarters, red and pulsing within a tenth of the line (at least two) of the limit, with a
 * warning the first time it gets there.
 */
function frontHeldLine(state) {
  const c = state.campaign, n = c.front.length, held = frontHeld(state), min = Math.ceil(n / 2);
  const critical = held <= min + Math.max(2, Math.round(n * 0.1)), low = held < n * 0.75;
  if (critical && !c.warnedLine) { c.warnedLine = true; pushMessage(state, 'Our line is close to breaking! Retake the trenches we have lost.', 'warn'); }
  if (!critical && held >= min + Math.max(2, Math.round(n * 0.1)) + 3) c.warnedLine = false; // (warned again if it comes to that again)
  const cls = critical ? 'ob-critical' : low ? 'ob-low' : '';
  return `Front line held: <span class="${cls}">${held}</span> / ${n} (no fewer than ${min})`;
}

/**
 * V Beach: the first wave comes out of the River Clyde. The moment the warships' first salvo has fallen her sally
 * ports open and twelve squads pour out onto the sand either side of her bow, two at a time, with two machine-gun
 * teams that set up at the bow; each squad charges our machine guns as soon as it is out (firstWaveCharge).
 */
function firstWaveFromClyde(s) {
  const fw = s.campaign.firstWave ||= { ids: [], mgs: [], at: s.time };
  fw.toCome = waveOf(s, 12); fw.mgToCome = 2; fw.next = s.time;
  pushMessage(s, 'The River Clyde\'s sally ports are open - her men are pouring out onto the beach!', 'warn');
}
/** Her men out onto the sand: the tiles of beach beside her bow (found once). */
function clydeExits(s) {
  const c = s.campaign;
  if (c.clydeExits) return c.clydeExits;
  const { map } = s, W = map.w, d = teamDir(PLAYER), b = s.buildings && s.buildings[0], out = [];
  if (b) {
    const tip = Math.floor(b.x - d * b.hx);
    for (const y of [Math.floor(b.y) - 2, Math.floor(b.y) + 2, Math.floor(b.y) - 3, Math.floor(b.y) + 3]) {
      for (let x = tip + d * 3, k = 0; k < 10; k++, x -= d) { const t = map.tiles[y * W + x]; if (t && !t.off && !t.sea && !t.rock && !t.block) { out.push(t); break; } }
    }
  }
  return (c.clydeExits = out);
}
function firstWavePour(s) {
  const fw = s.campaign.firstWave;
  if (!fw || !(fw.toCome > 0 || fw.mgToCome > 0) || s.time < fw.next) return;
  fw.next = s.time + 1.2;
  const exits = clydeExits(s);
  if (!exits.length) { fw.toCome = fw.mgToCome = 0; return; }
  for (let k = 0; k < 2 && fw.toCome > 0; k++) {
    const t = exits[(fw.toCome + k) % exits.length];
    const u = spawnUnit(s, 'rifle', ENEMY, t.x + 0.3 + Math.random() * 0.4, t.y + 0.3 + Math.random() * 0.4);
    u.ai.role = 'wave'; fw.ids.push(u.id); fw.toCome--;
  }
  if (fw.mgToCome > 0 && fw.toCome <= 6) { // (the machine guns come out halfway through, and set up by her bow)
    const t = exits[fw.mgToCome % exits.length];
    const g = spawnUnit(s, 'mg', ENEMY, t.x + 0.5, t.y + 0.5);
    g.ai.role = 'hold'; fw.mgs.push(g.id); fw.mgToCome--;
  }
}
/** The first wave's riflemen: whoever is not on the move charges the nearest of our machine guns (our riflemen once they are gone). */
function firstWaveCharge(state) {
  const fw = state.campaign.firstWave;
  if (!fw || state.time - (fw.tick || 0) < 1) return;
  fw.tick = state.time;
  const ours = state.units.filter((u) => u.team === PLAYER && !u.dead && u.type !== 'artillery');
  const guns = ours.filter((u) => u.type === 'mg');
  for (const id of fw.ids) {
    const u = state.units.find((q) => q.id === id);
    if (!u || u.dead || u.order) continue;
    const pool = guns.length ? guns : ours;
    if (!pool.length) continue;
    const tgt = pool.reduce((a, b) => (Math.hypot(b.x - u.x, b.y - u.y) < Math.hypot(a.x - u.x, a.y - u.y) ? b : a));
    if (Math.hypot(tgt.x - u.x, tgt.y - u.y) < 0.6) continue; // (on top of it: fighting it out hand to hand)
    orderMove(state, [u], tgt.x, tgt.y, 'charge');
  }
  if (!fw.announced) { fw.announced = true; pushMessage(state, 'The first wave is charging our machine guns!', 'warn'); }
}

/**
 * A building standing on the battlefield: its tiles are made impassable, and any trench it stands on is dug
 * round it instead (each stretch it cut is joined up again by the shortest way round), units standing
 * there step out to the nearest open ground.
 */
export function blockBuilding(state, b) {
  const { map } = state, W = map.w;
  const inside = (t) => Math.abs(t.x + 0.5 - b.x) <= b.hx && Math.abs(t.y + 0.5 - b.y) <= b.hy;
  // a clear tile all round every building: no trench right against a wall
  const near = (t) => (state.buildingsAll || [b]).some((q) => Math.abs(t.x + 0.5 - q.x) <= q.hx + 1 && Math.abs(t.y + 0.5 - q.y) <= q.hy + 1);
  const nearThis = (t) => Math.abs(t.x + 0.5 - b.x) <= b.hx + 1 && Math.abs(t.y + 0.5 - b.y) <= b.hy + 1;
  const hqs = new Set(map.hq.map((q) => q.y * W + q.x));
  const cut = [];
  for (const t of map.tiles) {
    if (t.off || !nearThis(t)) continue;
    if (t.trench && !hqs.has(t.y * W + t.x)) { cut.push({ t, level: t.trench, owner: t.owner }); t.trench = 0; t.owner = t.origOwner = -1; }
    if (inside(t)) { t.block = 1; t.decor = null; t.crater = 0; t.wire = 0; }
  }
  const at = (x, y) => (x >= 0 && y >= 0 && x < W && y < map.h ? map.tiles[y * W + x] : null);
  const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  // the trench ends left either side of the building, grouped by which stretch of trench they belong to
  const ends = [];
  for (const c of cut) for (const [dx, dy] of N4) { const n = at(c.t.x + dx, c.t.y + dy); if (n && n.trench && !n.block && n.owner === c.owner && !ends.some((e) => e.t === n)) ends.push({ t: n, level: c.level, owner: c.owner }); }
  // join each stretch to the first by a trench dug round the building (breadth-first: the shortest way)
  // (every cut end, even when the stretches still meet somewhere else: the line runs on round the building)
  for (let gi = 1; gi < ends.length; gi++) {
    const from = [ends[gi]], goal = new Set(ends.slice(0, gi).map((e) => e.t.y * W + e.t.x));
    const prev = new Map(), q = from.map((e) => e.t);
    for (const t of q) prev.set(t.y * W + t.x, -1);
    let hit = -1;
    for (let k = 0; k < q.length && hit < 0; k++) {
      const t = q[k];
      for (const [dx, dy] of N4) {
        const n = at(t.x + dx, t.y + dy), j = n ? n.y * W + n.x : -1;
        if (!n || n.off || n.block || n.rock || prev.has(j) || (near(n) && !goal.has(j))) continue;
        prev.set(j, t.y * W + t.x);
        if (goal.has(j)) { hit = j; break; }
        if (Math.abs(n.x + 0.5 - b.x) > b.hx + 2.5 || Math.abs(n.y + 0.5 - b.y) > b.hy + 2.5) continue; // keep close round the building
        q.push(n);
      }
    }
    for (let j = hit; j >= 0; j = prev.get(j)) { const t = map.tiles[j]; if (!t.trench) { t.trench = from[0].level; t.owner = t.origOwner = from[0].owner; t.wire = 0; t.decor = null; t.mud = 0; } }
  }
  // anyone standing where the building now is steps out to the nearest open tile
  for (const u of state.units) {
    const t = at(Math.floor(u.x), Math.floor(u.y));
    if (!t || !(t.block || (u.inTrench && !t.trench))) continue; // in the building, or in a trench filled in
    let best = null, bd = Infinity;
    for (const n of map.tiles) if (!n.off && !n.block && !n.rock && (n.trench || !u.inTrench)) { const d = Math.hypot(n.x + 0.5 - u.x, n.y + 0.5 - u.y) + (n.trench ? 0 : 0.6); if (d < bd) { bd = d; best = n; } }
    if (best) { u.x = best.x + 0.5; u.y = best.y + 0.5; u.inTrench = !!best.trench; }
  }
}

/** A wave of squads coming up from a team's HQ. */
function reinforce(state, team, n, kind = 'rifle') {
  // shared out among the headquarters the side still holds (its command posts as well, where it has several)
  n = waveOf(state, n, team);
  const main = state.map.hq[team], dir = teamDir(team), out = [];
  const held = [main, ...(main.posts || [])].filter((q) => q === main || tileAt(state.map, q.x + 0.5, q.y + 0.5).owner === team);
  for (let h = 0; h < held.length; h++) {
    const q = held[h], m = Math.floor(n / held.length) + (h < n % held.length ? 1 : 0);
    for (let i = 0; i < m; i++) {
      const u = spawnUnit(state, kind, team, q.x + 0.5 + dir * (1 + (i % 3) * 0.6), q.y + 0.5 + (i - (m - 1) / 2) * 1.4);
      orderMove(state, [u], q.x + 0.5 + dir * 4, q.y + 0.5 + (i - (m - 1) / 2) * 2);
      out.push(u);
    }
  }
  return out;
}

/**
 * A relieving force marching onto the battlefield from the team's rear edge: one squad every second
 * row along the whole front, each making for the front-line trench in its row. Returns the squads.
 */
function relieve(state, team, nation) {
  const { map } = state, f = frontLine(map, team), west = teamDir(team) > 0, out = [];
  for (let y = 1; y < map.h - 1; y += 2) {
    if (f[y] < 0) continue;
    let x = west ? 0 : map.w - 1;
    while (map.tiles[y * map.w + x].off && x >= 0 && x < map.w) x += west ? 1 : -1; // the battlefield's edge in this row
    const u = spawnUnit(state, 'rifle', team, x + 0.5, y + 0.5);
    if (nation) u.nation = nation; // allies in their own uniform
    orderMove(state, [u], f[y] + 0.5, y + 0.5);
    u.reliefTo = { x: f[y] + 0.5, y: y + 0.5 };
    out.push(u);
  }
  return out;
}

/**
 * Impassable rock outcrops (the Alpine karst): small clusters of 1-4 tiles, kept clear of trenches,
 * wire, headquarters and troops, and apart from each other so men can always walk round them.
 */
function scatterRocks(state, count, seed) {
  const { map } = state;
  let r = seed >>> 0;
  const rnd = () => ((r = (r * 1664525 + 1013904223) >>> 0) / 4294967296);
  const near = (t, d, f) => { for (let y = t.y - d; y <= t.y + d; y++) for (let x = t.x - d; x <= t.x + d; x++) { const n = tileAt(map, x, y); if (n && f(n)) return true; } return false; };
  const ok = (t) => t && !t.off && !t.trench && !t.wire && !t.rock && !t.build
    && !near(t, 2, (n) => n.trench || n.wire) && !near(t, 3, (n) => n.rock)
    && [map.hq[0], map.hq[1]].every((q) => Math.hypot(q.x - t.x, q.y - t.y) > 5)
    && !state.units.some((u) => Math.hypot(u.x - t.x - 0.5, u.y - t.y - 0.5) < 2);
  let placed = 0;
  for (let tries = 0; tries < 2000 && placed < count; tries++) {
    const t = map.tiles[Math.floor(rnd() * map.tiles.length)];
    if (!ok(t)) continue;
    const cluster = [t];
    t.rock = 1 + Math.floor(rnd() * 4);
    const extra = Math.floor(rnd() * 4);
    for (let k = 0; k < extra; k++) {
      const b = cluster[Math.floor(rnd() * cluster.length)], dir = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(rnd() * 4)];
      const n = tileAt(map, b.x + dir[0], b.y + dir[1]);
      if (n && !n.off && !n.trench && !n.wire && !n.rock && !near(n, 1, (q) => q.trench || q.wire)) { n.rock = 1 + Math.floor(rnd() * 4); cluster.push(n); }
    }
    for (const c of cluster) { c.decor = null; c.crater = 0; }
    placed++;
  }
  map.rocks = true;
  map.dirty = true;
}

/**
 * The Isonzo valley (battle 2): the battlefield cut down to a long, narrow band across the screen, walled
 * with rock, fought from left to right. Our lines and guns at the left; three enemy strongpoints along it,
 * far apart, each a short trench round a concrete MG nest behind a single belt of wire; rocky spurs and
 * boulders scattered between them, leaving narrow winding lanes. The enemy has no headquarters here (a hidden rally point
 * only) and holds his ground: no recruiting, no offensives, only his guns.
 */
const TAU = Math.PI * 2;
function buildValley(state) {
  const { map } = state, W = map.w, V0 = W - 1, B = 15, BK = 25; // the valley's half-width; how far its rock wall reaches back
  map.band = B; map.bandBack = BK;
  let seed = 916;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  // u: along the valley (screen right), v: across it (screen down); a tile for (u, v)
  const at = (u, v) => {
    let x = Math.round((u + v + V0) / 2), y = Math.round((v - u + V0) / 2);
    return tileAt(map, x + 0.5, y + 0.5);
  };
  const uv = (t) => [t.x - t.y, t.x + t.y - V0];
  // a clean slate: the band, nothing dug, no units
  for (const t of map.tiles) {
    const v = t.x + t.y - V0;
    Object.assign(t, { trench: 0, owner: -1, origOwner: -1, wire: 0, origWire: -1, crater: 0, dmg: 0, build: null, rock: 0, block: 0, decor: null });
    if (v > B || v < -BK) t.off = true;
    t.mud = 0; t.ground = 0;
  }
  // the ground: broad patches of churned mud, frost-bitten alpine grass and lying snow, with ragged edges
  const ph = Array.from({ length: 8 }, () => rnd() * TAU);
  const field = (u, v, a, b) => Math.sin(u * 0.21 + ph[a]) * Math.cos(v * 0.33 + ph[b]) + 0.6 * Math.sin((u + v) * 0.13 + ph[a + 1]) + 0.35 * Math.sin((u - 2 * v) * 0.29 + ph[b + 1]);
  for (const t of map.tiles) {
    if (t.off) continue;
    const u = t.x - t.y, v = t.x + t.y - V0, j = (rnd() - 0.5) * 0.5;
    const wet = field(u, v, 0, 2) + j, cold = field(v * 1.3, u * 0.8, 4, 6) + j;
    if (cold > 0.75) t.ground = 2; // a snowfield
    else if (wet < -0.35) t.mud = 1; // a mud patch
    else if (wet > 0.15) t.ground = 1; // a stretch of alpine grass
    else t.mud = rnd() < 0.3 ? 1 : 0;
  }
  state.units = [];
  // digging: a 4-connected trench from tile a to tile b
  const dig = (a, b, team, level) => {
    if (!a || !b) return;
    let x = a.x, y = a.y;
    for (let n = 0; n < 200; n++) {
      const t = tileAt(map, x + 0.5, y + 0.5);
      if (t) { t.trench = Math.max(t.trench, level); t.owner = t.origOwner = team; t.mud = 0; }
      if (x === b.x && y === b.y) break;
      const dx = b.x - x, dy = b.y - y;
      if (Math.abs(dx) >= Math.abs(dy)) x += Math.sign(dx); else y += Math.sign(dy);
    }
  };
  const nearestTrench = (u, v, team) => {
    let best = null, bd = Infinity;
    for (const t of map.tiles) if (t.trench && t.owner === team) { const [tu, tv] = uv(t), d = Math.hypot(tu - u, tv - v); if (d < bd) { bd = d; best = t; } }
    return best;
  };
  // ---- our side, at the left: HQ, a front and a support line, a communication trench
  const hq = at(-31, 0);
  map.hq[PLAYER] = { x: hq.x, y: hq.y };
  dig(at(-21, -12), at(-21, 12), PLAYER, 1);
  dig(at(-25, -8), at(-25, 8), PLAYER, 1);
  dig(hq, at(-21, 0), PLAYER, 2);
  hq.trench = 3;
  // ---- the three strongpoints, far apart along the valley, alternately high and low
  const POINTS = [[-3, -6, 3], [14, 6, -3], [29, -3, 3]]; // u, v of the nest; where the gap in its wire is
  for (const [u0, vc] of POINTS) {
    dig(at(u0, vc - 4), at(u0, vc + 4), ENEMY, 2);
    dig(at(u0 + 3, vc - 1), at(u0 + 3, vc + 1), ENEMY, 2);
    dig(at(u0, vc), at(u0 + 3, vc), ENEMY, 2);
  }
  // ---- the enemy's hidden rally point (no HQ to take in this battle)
  const ehq = at(34, 0);
  map.hq[ENEMY] = { x: ehq.x, y: ehq.y, hidden: true };
  noSquares(map);
  // wire in front of each strongpoint, with one gap
  POINTS.forEach(([u0, vc, gap]) => {
    for (let v = vc - 5; v <= vc + 5; v++) {
      if (Math.abs(v - (vc + gap)) <= 1) continue;
      const t = at(u0 - 3, v); if (t && !t.trench && !t.off) { t.wire = 100; t.origWire = ENEMY; t.mud = 0; }
    }
  });
  // ---- rock: ragged valley walls, and long spurs and boulder fields scattered along it, leaving narrow
  // winding lanes between them for the attacker
  const rock = (t) => { if (t && !t.off && !t.trench && !t.wire && !(t.x === hq.x && t.y === hq.y)) { t.rock = 1 + Math.floor(rnd() * 4); t.mud = 0; } };
  const wall = []; // how far the wall reaches into the valley, varying smoothly along it
  for (let u = -40; u <= 40; u++) wall[u + 40] = [12.6 + 1.6 * Math.sin(u * 0.37) + rnd() * 0.9, 12.6 + 1.6 * Math.sin(u * 0.29 + 2) + rnd() * 0.9];
  for (const t of map.tiles) {
    if (t.off) continue;
    const [u, v] = uv(t), w = wall[Math.max(0, Math.min(80, u + 40))];
    if (v <= -w[0] || v >= w[1] || Math.abs(v) >= 15) rock(t);
  }
  const hashRnd = (x, y) => { const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return h - Math.floor(h); };
  // a spur: a ridge of rock from (u0, v0) to (u1, v1), ragged, thickness r
  const spur = (u0, v0, u1, v1, r, knoll = false) => {
    for (const t of map.tiles) {
      if (t.off) continue;
      const [u, v] = uv(t), du = u1 - u0, dv = v1 - v0, L = du * du + dv * dv;
      const k = Math.max(0, Math.min(1, ((u - u0) * du + (v - v0) * dv) / L));
      const d = Math.hypot(u - (u0 + du * k), v - (v0 + dv * k));
      if (d <= r + (hashRnd(t.x, t.y) - 0.5) * 1.2) { rock(t); if (t.rock && knoll) t.knoll = 1; }
    }
  };
  const SPURS = [
    // (a sixth value marks a grassy knoll of dwarf pine rather than rock: as impassable)
    [-18, 6, -6, 9, 1.1, true], [-17, -1, -7, 1, 1.1], [-15, -8, -5, -6, 1], // before the first nest
    [1, -1, 10, 1, 1.1], [2, 5, 9, 8, 1, true], [4, -7, 11, -9, 1], // between the first and the second
    [17, -2, 24, 0, 1.1, true], [18, 4, 25, 7, 1], [17, -9, 23, -11, 1], [16, 10, 22, 12, 0.9, true], // between the second and the third
  ];
  for (const sp of SPURS) spur(...sp);
  for (let n = 0; n < 8; n++) { // lone boulders and small clusters in the open
    const u = -18 + rnd() * 48, v = -11 + rnd() * 22;
    if (POINTS.some(([pu, pv]) => Math.abs(u - pu) < 6 && Math.abs(v - pv) < 7)) continue;
    spur(u, v, u + (rnd() - 0.5) * 2, v + (rnd() - 0.5) * 2, 0.4 + rnd() * 0.5, rnd() < 0.5);
  }
  // the valley wall's foot grown over with dwarf pine in places
  for (const t of map.tiles) {
    if (!t.rock || t.knoll) continue;
    const [u, v] = uv(t);
    if (v > -15 && v < 15 && Math.abs(v) >= 11 && Math.sin(u * 0.23 + (v > 0 ? 2.1 : 0.4)) > 0.45) t.knoll = 1;
  }
  // scree: loose stones lying on the open ground (passable, but slow), in patches and at the rocks' feet
  for (const t of map.tiles) {
    if (t.off || t.rock || t.trench || t.wire || t.ground === 2) continue;
    const [u, v] = uv(t), near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => { const n = tileAt(map, t.x + dx + 0.5, t.y + dy + 0.5); return n && n.rock && !n.knoll; });
    const f = Math.sin(u * 0.41 + 1.7) * Math.cos(v * 0.53 - 0.6) + 0.5 * Math.sin((u - v) * 0.31);
    if ((near && rnd() < 0.35) || f > 1.05 || rnd() < 0.025) { t.ground = 3; t.mud = 0; }
  }
  // great crags, three times the size of any in the valley, along the back of its rock wall like the foot of
  // the mountain: on the map's own (impassable) rock, each standing over the rock tiles beneath it
  map.giants = [];
  for (let u = -28; u <= 28; u += 7 + Math.floor(rnd() * 3)) {
    const uu = u + Math.round((rnd() - 0.5) * 3), vv = -20 - Math.floor(rnd() * 2);
    const g = { x: Math.round((uu + vv + V0) / 2) + 0.5, y: Math.round((vv - uu + V0) / 2) + 0.5, v: Math.floor(rnd() * 3), m: rnd() < 0.5 };
    map.giants.push(g);
    for (const t of map.tiles) if (t.rock && Math.abs(t.x + 0.5 - g.x) <= 3 && Math.abs(t.y + 0.5 - g.y) <= 3) t.hidden = 1; // drawn by the great crag
  }
  // a few trees and stumps in the open
  for (const t of map.tiles) if (!t.off && !t.trench && !t.wire && !t.rock && rnd() < 0.03) t.decor = rnd() < 0.5 ? 'stump' : 'tree';
  map.rocks = true;
  map.dirty = true;
  map.startView = (() => { const t = at(-16, 0); return { x: t.x + 0.5, y: t.y + 0.5 }; })();
  // ---- our troops: rifle squads and machine guns in the line, batteries behind it
  const put = (type, team, t) => (t ? spawnUnit(state, type, team, t.x + 0.5, t.y + 0.5) : null);
  for (const v of [-10, -6, -2, 2, 6, 10]) put('rifle', PLAYER, nearestTrench(-21, v, PLAYER));
  for (const v of [-4, 4]) put('mg', PLAYER, nearestTrench(-21, v, PLAYER));
  for (const v of [-5, 5]) put('rifle', PLAYER, nearestTrench(-25, v, PLAYER));
  for (const v of [-9, 0, 9]) put('artillery', PLAYER, at(-28, v));
  // ---- the enemy: in each strongpoint the nest (concrete all round it), two squads guarding it, and a
  // machine gun in the rear line of the two farther ones; his batteries at the far end
  const nests = POINTS.map(([u0, vc], i) => {
    const t = nearestTrench(u0, vc, ENEMY);
    const u = put('mg', ENEMY, t);
    u.ai.role = 'nest'; u.nest = true; u.inTrench = true; u.setup = 0;
    for (let y = t.y - 1; y <= t.y + 1; y++) for (let x = t.x - 1; x <= t.x + 1; x++) { const n = tileAt(map, x + 0.5, y + 0.5); if (n && n.trench && n.owner === ENEMY) n.trench = 3; }
    for (const dv of [-3, 3]) { const g = put('rifle', ENEMY, nearestTrench(u0, vc + dv, ENEMY)); if (g) g.ai.role = 'hold'; }
    if (i > 0) { const m = put('mg', ENEMY, nearestTrench(u0 + 4, vc, ENEMY)); if (m) { m.ai.role = 'hold'; m.setup = 0; } }
    return u;
  });
  for (const v of [-8, 7]) put('artillery', ENEMY, at(33, v));
  state.bunkers = nests.map((u) => ({ id: u.id, x: u.x, y: u.y }));
  state.campaign.nests = nests.map((u) => u.id);
  state.campaign.silenced = [];
  // short of everything: ammunition above all
  state.resources[PLAYER] = { men: 24, ammo: 360, supplies: 120 }; // (enough for the rationed barrages at 48 ammunition each, with a little over for the machine guns)
  state.resources[ENEMY] = { men: 0, ammo: 400, supplies: 0 };
  state.barrageLimit = { [PLAYER]: 8 };
  const ai = state.ais[0];
  ai.level = { ...DIFFICULTY.hard, static: true, defensiveGap: 30 };
}

/** The trench tile of a team's line `off` tiles behind its front line in row y (front = 0, support = 7, reserve = 11). */
function trenchBehind(map, team, y, off) {
  const f = frontLine(map, team), x0 = f[y] - teamDir(team) * off;
  let best = null, bd = Infinity;
  for (let dy = 0; dy <= 2 && !best; dy++) for (const yy of [y - dy, y + dy]) for (let x = x0 - 2; x <= x0 + 2; x++) {
    const t = tileAt(map, x, yy);
    if (t && t.trench && t.origOwner === team && Math.abs(x - x0) + Math.abs(yy - y) < bd) { bd = Math.abs(x - x0) + Math.abs(yy - y); best = t; }
  }
  return best;
}

// ------------------------------------------------------------------ the Christmas Truce
/** For testing the truce quickly: the level starts at 06:00 on Christmas Day (no day 1); the truce begins at once. */
const TRUCE_FROM_DAY2 = false;
/** Midnight on Christmas Eve: the truce begins. No shells in the air, no barrage, no one going anywhere to fight. */
function beginTruce(state) {
  state.truce = true;
  state.shells = [];
  for (const u of state.units) { u.barrage = null; u.target = null; u.closest = null; if (u.order && u.order.kind === 'charge') { u.order = null; u.path = null; } }
  for (const u of state.units) if (u.team === ENEMY && !u.dead) { u.home = { x: u.x, y: u.y }; if (u.order) { u.order = null; u.path = null; } } // (the Saxons stop where they are, and will go back there)
  pushMessage(state, '04:00, Christmas morning. Along the line the firing dies away: the truce has begun. No one will fight until midnight.', 'good');
  state.campaign.scene = { at: state.time, img: 'assets/art/truce-eve.webp', who: 'Christmas, 1914', text: 'Four in the morning. The firing dies away all along the line, and in the frost someone begins to sing. No one will fight today.' };
}
/**
 * Christmas morning: three Saxon squads climb out with their gifts and walk to three places in no man's land, and
 * wait there to be met (the first of Christmas Day's marked events: meet them, bury the fallen, the match).
 */
function saxonsOut(state) {
  const c = state.campaign, map = state.map, M = Math.floor(map.h / 2);
  const ours = frontLine(map, PLAYER), theirs = frontLine(map, ENEMY);
  const row = (y) => { for (let k = 0; k < 12; k++) for (const r of [y + k, y - k]) if (ours[r] >= 0 && theirs[r] >= 0) return r; return y; };
  const saxons = state.units.filter((u) => u.team === ENEMY && !u.dead && u.type === 'rifle');
  c.tasks = [];
  for (const dy of [-9, 0, 9]) {
    const r = row(M + dy), x = ours[r] + 0.5 + (theirs[r] - ours[r]) * 0.5, y = r + 0.5;
    const u = saxons.filter((q) => !c.tasks.some((t) => t.saxon === q.id)).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
    if (!u) continue;
    u.xmasOut = true;
    orderMove(state, [u], x + teamDir(PLAYER) * 0.6, y);
    c.tasks.push({ kind: 'meet', x, y, saxon: u.id, held: 0, done: false, label: 'Meet the Saxons' });
  }
  c.phase = 'meet';
  pushMessage(state, 'Christmas morning. Saxons are climbing out of their trench, unarmed, carrying gifts, and waiting in no man\'s land. Send a squad to meet each of them.', 'good');
  c.scene = { at: state.time, img: 'assets/art/truce-morning.webp', who: 'Christmas Day, 1914', text: 'Across the frozen wire, men are climbing out of the German trench, unarmed, their hands up and waving. Someone calls "Merry Christmas!"' };
}
/** The fallen still lying out in no man's land, in groups (each { x, y, n }), the biggest first. */
function fallenGroups(state) {
  const groups = [];
  for (const d of state.decals) {
    if (d.grave || d.part || !d.autumn) continue; // (the autumn's fallen, out in no man's land: the places to bury are fixed, whatever Christmas Eve's fighting left)
    const g = groups.find((q) => Math.hypot(q.x - d.x, q.y - d.y) < 2.5);
    if (g) { g.n++; g.x += (d.x - g.x) / g.n; g.y += (d.y - g.y) / g.n; } else groups.push({ x: d.x, y: d.y, n: 1 });
  }
  return groups.sort((a, b) => b.n - a.n);
}
/** Midnight on Christmas Day: the truce ends. Any match stops; the Saxons out in no man's land go home; the war resumes. */
function endTruce(state) {
  const c = state.campaign;
  endMatch(state);
  if (c.phase === 'ball' && (state.matches || 0) > (c.ballFrom || 0)) { c.played = true; c.phase = 'done'; } // (a match cut short at midnight was played all the same)
  regroupAll(state); state.pendingMatch = null;
  state.truce = false;
  for (const u of state.units) { u.bury = null; u.burying = false; u.mingle = null; }
  for (const u of state.units) if (u.team === ENEMY && !u.dead && u.home) { orderMove(state, [u], u.home.x, u.home.y); u.home = null; }
  // and none of ours stays in the German trenches: whoever is over there is sent back to our own front line
  const ours = frontLine(state.map, PLAYER), d = teamDir(PLAYER);
  for (const u of state.units) {
    if (u.dead || u.team !== PLAYER) continue;
    const t = tileAt(state.map, u.x, u.y), f = ours[Math.floor(u.y)];
    if (t && t.owner === ENEMY && f >= 0) orderMove(state, [u], f + 0.5 - d * 0.2, u.y);
  }
  state.events.push({ type: 'flare' }); // (the second flare)
  pushMessage(state, 'Midnight. A second flare goes up over the German line: the truce is over, and the war begins again.', 'warn');
}
/**
 * 20:00 on Christmas Day: a red flare over the German line - the truce ends in four hours. Every man falls back into
 * his squad (any match is over), and both sides start back to their own trenches: the Saxons to where they stood,
 * our squads out in no man's land to our front line (the player may move them as he likes).
 */
function recall(state) {
  const c = state.campaign;
  if (!state.truce) return;
  endMatch(state);
  regroupAll(state); state.pendingMatch = null;
  if (c.phase === 'ball' && (state.matches || 0) > (c.ballFrom || 0)) c.played = true;
  c.phase = 'done'; c.recalled = true;
  const ours = frontLine(state.map, PLAYER), d = teamDir(PLAYER);
  for (const u of state.units) {
    if (u.dead) continue;
    u.bury = null; u.burying = false; u.mingle = null;
    if (u.team === ENEMY && u.home) orderMove(state, [u], u.home.x, u.home.y);
    else if (u.team === PLAYER && u.type !== 'artillery') {
      const f = ours[Math.floor(u.y)];
      if (f >= 0 && (u.x - (f + 0.5)) * d > 0.6) orderMove(state, [u], f + 0.5 - d * 0.2, u.y);
    }
  }
  state.events.push({ type: 'flare' });
  pushMessage(state, 'A red flare over the German line: the truce ends at midnight. The men say their goodbyes and start back to the trenches.', 'warn');
  c.scene = { at: state.time, img: 'assets/art/truce-ends.webp', who: 'Christmas night, 1914', text: 'A flare climbs over the German line and hangs there, red. Four hours to midnight. The men shake hands one last time and go back to their trenches.' };
}

/**
 * During the truce: men of both sides who come together out in no man's land mingle - the two squads close in on
 * each other until their ranks are mixed; now and then one of them says something (state.events 'bark', main.js);
 * Saxon squads out in no man's land bury the fallen lying near them.
 */
function truceTick(state) {
  const c = state.campaign;
  if (c.recalled) return; // (after the flare: everyone on his way back)
  truceEvents(state);
  const out = (u) => { const f = c.ours[Math.floor(u.y)], g = c.theirs[Math.floor(u.y)]; return f >= 0 && g >= 0 && (u.x - f) * teamDir(PLAYER) > 1 && (g - u.x) * teamDir(PLAYER) > 1; };
  const pm = state.pendingMatch, busy = (u) => u.match || u.split || (pm && (pm.brit.includes(u.id) || pm.ger.includes(u.id)));
  const live = state.units.filter((u) => !u.dead && !busy(u) && u.type === 'rifle');
  const ours = live.filter((u) => u.team === PLAYER), theirs = live.filter((u) => u.team === ENEMY);
  // a British squad and a Saxon squad that come together break up into their men, mixed together (truce.js)
  for (const a of ours) {
    if (a.order || a.bury || a.solo || a.split) continue;
    const b = theirs.find((q) => !q.order && !q.bury && !q.solo && !q.split && Math.hypot(a.x - q.x, a.y - q.y) < 2.6);
    if (!b) continue;
    const men = mingle(state, a, b);
    if (!c.met) { c.met = true; pushMessage(state, 'Handshakes in no man\'s land. Cigarettes and chocolate change hands for cigars and schnapps. You can select the Saxons too, until the match is played.', 'good'); }
    const one = men.find((u) => u.team === PLAYER), two = men.find((u) => u.team === ENEMY);
    if (one) state.events.push({ type: 'bark', id: one.id, kind: 'xmas' });
    if (two) state.events.push({ type: 'bark', id: two.id, kind: 'xmas', delay: 1.2 }); // (two words when they meet: one from each side)
    c.nextBark = state.time + 15 + Math.random() * 30;
  }
  wanderTick(state);
  // the first match: its picture at the kick-off
  if (state.match && !c.matchShown) { c.matchShown = true; c.scene = { at: state.time, img: 'assets/art/truce-match.webp', who: 'No man\'s land, Christmas Day', text: 'A ball appears from somewhere, caps go down for goalposts, and on the frozen ground Britain plays Germany.' }; }
  // full time: every man back into his squad (the Saxons no longer ours to order)
  if ((state.matches || 0) > (c.regrouped || 0) && !state.match) { c.regrouped = state.matches; regroupAll(state); }
  // now and then someone out there says something
  // and after that, now and then (every 15-45 seconds) one of the men out there says something
  if (c.nextBark !== undefined && state.time >= c.nextBark) {
    c.nextBark = state.time + 15 + Math.random() * 30;
    const talkers = live.filter((u) => out(u) && (u.mingle || u.team === ENEMY));
    if (talkers.length) state.events.push({ type: 'bark', id: talkers[Math.floor(Math.random() * talkers.length)].id, kind: 'xmas' });
  }
}

/**
 * Christmas Day's events, one after another, each marked on the field: meet the Saxons at three places (a squad of
 * ours there with them for a few seconds); bury the fallen (a squad sent to a marked group buries them, the Saxons
 * helping); and the match (a squad at the pitch with a Saxon squad: a real match, game.js / football.js).
 */
function truceEvents(state) {
  const c = state.campaign;
  if (!c.tasks || !c.phase) return;
  const dt = Math.max(0, state.time - (c.taskT ?? state.time)); c.taskT = state.time;
  const ours = state.units.filter((u) => u.team === PLAYER && !u.dead && !u.match && u.type === 'rifle');
  const near = (t, r) => ours.filter((u) => Math.hypot(u.x - t.x, u.y - t.y) < r);
  const lying = (t) => state.decals.some((d) => !d.grave && !d.part && d.autumn && Math.hypot(d.x - t.x, d.y - t.y) < 2.2);
  for (const t of c.tasks) {
    if (t.done || t.kind !== c.phase) continue;
    if (t.kind === 'meet') {
      const sax = state.units.find((u) => u.id === t.saxon);
      const ok = near(t, 1.6).length > 0 && sax && !sax.dead && Math.hypot(sax.x - t.x, sax.y - t.y) < 2;
      t.held = ok ? t.held + dt : Math.max(0, t.held - dt);
      if (t.held >= 3 || (sax && sax.split && t.held >= 0 && state.units.some((u) => u.solo && u.fromSquad === sax.id))) { // (met: at the place, or wherever our men came up with them)
        t.done = true;
        const n = c.tasks.filter((q) => q.kind === 'meet' && q.done).length;
        pushMessage(state, ['Handshakes in no man\'s land. Cigarettes and chocolate change hands for cigars and schnapps.', 'They swap buttons and cap badges, and show each other photographs of home.', 'A Saxon sergeant rolls out a barrel of beer. Plum puddings go the other way.'][n - 1] || 'Handshakes in no man\'s land.', 'good');
        if (n === 1) c.scene = { at: state.time, img: 'assets/art/truce-meeting.webp', who: 'No man\'s land, Christmas Day', text: 'Our men and the Saxons shake hands in no man\'s land. Cigarettes and chocolate change hands for cigars and schnapps.' };
      }
    } else if (t.kind === 'bury') {
      // a squad of ours at the place sets to work (and the Saxon squad nearest helps)
      for (const u of near(t, 1.8)) if (!u.order && !u.bury) { u.bury = { x: t.x, y: t.y }; u.mingle = null; }
      if (!t.helper) { const h = state.units.filter((u) => u.team === ENEMY && !u.dead && u.xmasOut && !u.bury).sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y))[0]; if (h && near(t, 1.8).length) { t.helper = h.id; h.bury = { x: t.x, y: t.y }; h.mingle = null; orderMove(state, [h], t.x + teamDir(PLAYER) * 0.9, t.y + 0.5); } }
      if (!lying(t)) {
        t.done = true;
        const n = c.tasks.filter((q) => q.kind === 'bury' && q.done).length;
        if (n === 1) c.scene = { at: state.time, img: 'assets/art/truce-burial.webp', who: 'No man\'s land, Christmas Day', text: 'British and German soldiers bury their dead together. A chaplain reads the 23rd Psalm, in English and then in German.' };
        pushMessage(state, ['The fallen are buried, British and German side by side.', 'Crosses are made from ration-box wood. A Saxon carves "For Fatherland and Freedom" on one of them.', 'A chaplain reads the 23rd Psalm, in English and then in German. The men stand bareheaded in the frost.'][n - 1] || 'The fallen are buried.', 'good');
      }
    } else if (t.kind === 'ball') {
      // a man of ours at the pitch: the men of both sides gather for the match (truce.js)
      if (!state.match && !state.pendingMatch && !t.started && (state.matches || 0) === (c.ballFrom || 0) && near(t, 1.8).length) t.started = gatherForMatch(state, t.x, t.y);
      if (!state.match && !state.pendingMatch && (state.matches || 0) > (c.ballFrom || 0)) t.done = true; // (a match played to full time: at the marked pitch, or wherever the Football order put it)
    }
  }
  // the next of the day's events once all of one are done
  const all = (k) => c.tasks.filter((q) => q.kind === k).every((q) => q.done);
  if (c.phase === 'meet' && all('meet')) {
    c.met = true; c.phase = 'bury';
    const groups = fallenGroups(state).slice(0, 3);
    for (const g of groups) c.tasks.push({ kind: 'bury', x: g.x, y: g.y, done: false, label: g.n > 1 ? `Bury the fallen (${g.n})` : 'Bury the fallen' });
    pushMessage(state, 'Both sides agree to bury their dead, who have lain out in no man\'s land since the autumn. Send squads to the places marked.', 'side');
    if (!groups.length) c.phase = 'bury'; // (nothing to bury: on to the match below)
  } else if (c.phase === 'bury' && all('bury')) {
    c.buried = true; c.phase = 'ball'; c.ballFrom = state.matches || 0;
    const meet = c.tasks.filter((q) => q.kind === 'meet'), mid = meet[Math.floor(meet.length / 2)] || meet[0];
    c.tasks.push({ kind: 'ball', x: mid.x, y: mid.y + (mid.y > state.map.h / 2 ? -4 : 4), done: false, label: 'The match' });
    pushMessage(state, 'Someone has found a football. Send a squad out to the match.', 'side');
  } else if (c.phase === 'ball' && all('ball')) {
    c.played = true; c.phase = 'done';
    pushMessage(state, 'The afternoon passes in talk, trading and photographs. The truce holds until midnight.', 'side');
  }
}

// ------------------------------------------------------------------ the levels
export const LEVELS = [
  {
    id: 'ypres', n: 1, title: 'The Sailors of Dixmude', place: 'Dixmude, Belgium', date: 'October 1914',
    designed: 'hard', // (the battle as designed is its Hard: Medium and Easy are a step and two easier)
    nations: ['marins', 'germany'], allies: ['france'], season: 'mud', start: 'west', startHour: 6.5,
    pictures: ['assets/art/scene-dixmude-relief.webp', 'assets/art/scene-dixmude-victory.webp', 'assets/art/scene-dixmude-defeat.webp', 'assets/art/story-dixmude-dawn.webp', 'assets/art/story-leguen.webp', 'assets/art/story-moreau.webp'],
    // the opening scene, like the prologue's: two sailors behind the barricade before the attack
    opening: [
      { who: 'Dixmude, Belgium — October 1914', text: 'Just before dawn. Two French sailors stand behind a makeshift barricade. A cold mist hangs over the empty road.', img: 'assets/art/story-dixmude-dawn.webp', wide: true, hold: 3 },
      { who: 'Le Guen', text: 'You think the Germans will come today?', img: 'assets/art/story-leguen.webp' },
      { who: 'Moreau', text: 'They\'ve been shelling us for three days. I\'d say they\'re getting impatient.', img: 'assets/art/story-moreau.webp' },
      { who: 'Le Guen', text: 'I joined the Navy to see the world. Not to die in a Belgian ditch.', img: 'assets/art/story-leguen.webp' },
      { who: 'Moreau', text: 'Well, you\'ve seen Belgium.', img: 'assets/art/story-moreau.webp' },
      { who: '', text: 'A distant whistle cuts through the morning silence.', img: 'assets/art/story-dixmude-dawn.webp', wide: true, sound: 'incoming' },
      { who: 'Moreau', text: 'Down!', img: 'assets/art/story-moreau.webp', hold: 0.9 },
    ],
    // ...and the first shells strike: the German attack begins
    openingEnd(state) {
      const f = state.campaign.front, d = teamDir(PLAYER);
      for (let k = 0; k < 4 && f.length; k++) {
        const t = state.map.tiles[f[Math.floor((0.3 + 0.13 * k) * f.length)]], tx = t.x + 0.5 + d * (2.5 + k % 2), ty = t.y + 0.5 + (k - 1.5);
        const flight = 0.6 + k * 0.45;
        state.shells.push({ x: tx, y: ty, t: flight, flight, team: ENEMY, fromX: tx + d * 30, fromY: ty, incoming: true });
      }
      const ai = state.ais[0];
      if (ai) ai.offensive = Math.min(ai.offensive, 20);
      pushMessage(state, 'The first shell strikes. The German attack begins.', 'warn');
    },
    works: 'light', // 1914: the first, hastily dug lines, a front line and a support line
    advance: { [PLAYER]: 6 }, // our lines stand forward of the town, leaving room for it behind the HQ
    history: 'October 1914. The German army is driving for the Channel ports along the river Yser, and only a thin line stands in its way. At Dixmude, Admiral Ronarc\'h and his brigade of French naval infantry, the Fusiliers Marins, sailors who have never fought on land, are ordered to hold the town and its bridgehead for at least four days, until reinforcements can come up. Dig in, and hold.',
    objectives: ['Hold until the relief arrives at dawn on day 4.', 'Do not let the enemy take your headquarters.', 'Do not lose more than half of your front line.'],
    rules: ['Your trenches are strong: sandbagged all along your line.', 'Supplies are short: the convoys bring 70% of the usual.', 'The enemy attacks in strength every few hours, day and night, and fresh battalions come up behind him.'],
    medals: ['Held until relieved', 'Not a yard given: no more than 4 front-line sections lost at the end', 'A careful commander: fewer than 350 men lost'],
    debrief: {
      won: 'The reinforcements came up through the mud at dawn on the fourth day and found the sailors still in their trenches. Ordered to hold Dixmude for four days, Ronarc\'h\'s Fusiliers Marins held it for more than three weeks, at the cost of half their number. By then the Yser valley had been flooded, and the German drive on the Channel ports was over.',
      lost: 'Your line broke before the reinforcements could reach you. At Dixmude in 1914 it did not: the Fusiliers Marins, ordered to hold for four days, held for more than three weeks, and the Germans never reached the Channel ports.',
    },
    setup(state) {
      // the town of Dixmude on the battlefield behind our headquarters: its buildings are impassable
      const hq = state.map.hq[PLAYER];
      hq.byLevel = true; // (the level decides the defeat when our headquarters falls, after its picture)
      const town = { img: 'assets/art/town-dixmude.webp', x: hq.x + 0.5 - teamDir(PLAYER) * 4.7, y: hq.y + 0.5, ax: 440, ay: 444, k: 0.5, hx: 2.1, hy: 4.4 };
      state.backdrop = town;
      // a corner of the town round headquarters: at each end of the church quarter a house carries its line
      // on, and a building turns towards the front (each from its own 3D model, rendered like the town)
      const dd = teamDir(PLAYER), X = (off) => hq.x + 0.5 + dd * off, Y = (off) => hq.y + 0.5 + off;
      const B = (name, ax, ay, ox, oy, hx, hy) => ({ img: `assets/art/town-dixmude-${name}.webp`, x: X(ox), y: Y(oy), ax, ay, k: 0.5, hx, hy });
      state.buildings = [
        B('dawn', 175, 157, -3.3, -5.9, 1.25, 1.45), // a burnt-out house north of the church
        B('station', 165, 213, 0.5, -6.1, 2.2, 1.1), // the railway station, turning towards the front
        B('home', 101, 170, -3.3, 5.9, 0.8, 1.45), // a shelled gabled house south of the church
        B('cottage', 123, 156, -0.1, 6.3, 1.4, 0.8), // a cottage, turning towards the front
      ];
      // and ruined houses out among our trench lines (copies of the two shelled houses, each turned another
      // way): the trenches they stand on are dug round them instead
      state.buildings.push(
        B('dawn-b', 152, 188, 2.6, -10.3, 1.45, 1.25), // just beyond the station
        B('home-b', 129, 165, 6.2, -2.7, 1.45, 0.8), // alone, a little ahead of headquarters
        B('dawn-c', 154, 171, 9.4, 4.6, 1.25, 1.45), // well forward, between the middle and the front lines
        B('home-c', 136, 133, 3.1, 10.9, 0.8, 1.45), // off the town's southern corner
        // and behind the church, towards the rear
        B('home', 101, 170, -10.5, 0.5, 0.8, 1.45),
        B('dawn-b', 152, 188, -8.5, 3.0, 1.45, 1.25),
        B('home-b', 129, 165, -8.4, -2.6, 1.45, 0.8),
      );
      state.buildingsAll = [town, ...state.buildings];
      for (const b of state.buildingsAll) blockBuilding(state, b);
      delete state.buildingsAll;
      // (after the town's own buildings and the trenches dug round them are settled) the rest of the town behind the
      // French lines: houses and the odd warehouse on whatever ground is free of
      // the trenches, headquarters and the buildings already standing - shelled, but most still standing
      {
        let sd = 1914; const rnd = () => ((sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0) / 4294967296);
        const map = state.map, taken = [town, ...state.buildings], bases = ['dawn', 'home', 'cottage', 'home', 'cottage', 'dawn', 'station'];
        const clear = (b) => {
          if (taken.some((q) => Math.abs(q.x - b.x) < q.hx + b.hx + 1.2 && Math.abs(q.y - b.y) < q.hy + b.hy + 1.2)) return false;
          if (Math.hypot(b.x - hq.x - 0.5, b.y - hq.y - 0.5) < 4) return false;
          const f = frontLine(map, PLAYER)[Math.floor(b.y)]; if (f >= 0 && (f - b.x) * dd < b.hx + 2) return false; // (behind the fire trench)
          // (never on our trenches - the lines stay exactly as dug, though one may run along its wall - nor on wire,
          // a unit or the field's edge)
          for (let y = Math.floor(b.y - b.hy - 1); y <= b.y + b.hy + 1; y++) for (let x = Math.floor(b.x - b.hx - 1); x <= b.x + b.hx + 1; x++) {
            const t = tileAt(map, x + 0.5, y + 0.5), inside = Math.abs(x + 0.5 - b.x) <= b.hx + 0.5 && Math.abs(y + 0.5 - b.y) <= b.hy + 0.5;
            if (!t || t.wire || t.block || (inside && t.trench)) return false;
          }
          if (state.units.some((u) => Math.abs(u.x - b.x) <= b.hx + 1 && Math.abs(u.y - b.y) <= b.hy + 1)) return false;
          return true;
        };
        let placed = 0;
        for (let n = 0; n < 4000 && placed < 12; n++) {
          const ox = -9 + rnd() * 20, oy = (rnd() - 0.5) * 56; // (about headquarters and up behind our line, along the whole of our side)
          const r = rnd(), st = r < 0.5 ? 0 : r < 0.82 ? 2 : 1;
          const b = campaignHouse(bases[Math.floor(rnd() * bases.length)], Math.floor(rnd() * 4), st, Math.round(X(ox)) + 0.5, Math.round(Y(oy)) + 0.5);
          if (!clear(b)) continue;
          state.buildings.push(b); taken.push(b); placed++;
          for (const t of map.tiles) if (!t.off && Math.abs(t.x + 0.5 - b.x) <= b.hx && Math.abs(t.y + 0.5 - b.y) <= b.hy) { t.block = 1; t.decor = null; t.crater = 0; } // (its ground impassable: no trench is touched)
        }
        // and the town itself carried on round the church to the field's rear corner and up over the strip of ground
        // beyond its top edge (map.extraTop, where the bell tower rises): streets of houses close together, most of them
        // still standing (out of the fighting's way: shells seldom fall there)
        // (as clear, but closer together - a town's streets - and the ground outside the battlefield may be built on too - nothing goes there - and in the strip
        // beyond the top edge even past the grid's corner)
        const clearOff = (b) => {
          if (taken.some((q) => Math.abs(q.x - b.x) < q.hx + b.hx + 0.5 && Math.abs(q.y - b.y) < q.hy + b.hy + 0.5)) return false;
          if (Math.hypot(b.x - hq.x - 0.5, b.y - hq.y - 0.5) < 4) return false;
          for (let y = Math.floor(b.y - b.hy - 1); y <= b.y + b.hy + 1; y++) for (let x = Math.floor(b.x - b.hx - 1); x <= b.x + b.hx + 1; x++) {
            if (x < 0 || y < 0 || x >= map.w || y >= map.h) { if (x + y < map.w / 2 && x > -7 && y > -4) continue; return false; } // (beyond the grid only in the strip, whose ground drawStrip carries on)
            const t = map.tiles[y * map.w + x], inside = Math.abs(x + 0.5 - b.x) <= b.hx + 0.5 && Math.abs(y + 0.5 - b.y) <= b.hy + 0.5;
            if (!t.off && (t.wire || t.block || (inside && t.trench))) return false;
          }
          return !state.units.some((u) => Math.abs(u.x - b.x) <= b.hx + 1 && Math.abs(u.y - b.y) <= b.hy + 1);
        };
        const top = map.w / 2; // (the field's top edge: x + y = 2C - (R + 0.5), with C = R + 0.5 = w / 2)
        let more = 0;
        for (let n = 0; n < 9000 && more < 26; n++) {
          // in the rear corner behind the church, the far corner up the screen's left, and along the strip above the town and the station
          let x, y;
          if (n % 3 === 1) { x = 0.5 + rnd() * 6.5; y = hq.y + 0.5 + (rnd() - 0.5) * 30; }
          else if (n % 3 === 2) { x = -5 + rnd() * 7.5; y = hq.y - 10 + rnd() * 11; } // (the field's far corner, up the screen's left)
          else { const along = rnd() * 29, up = 1.2 + rnd() * 5; x = -2.5 + along; y = top - up - x; }
          const r = rnd(), st = r < 0.65 ? 0 : r < 0.9 ? 2 : 1;
          const b = campaignHouse(bases[Math.floor(rnd() * bases.length)], Math.floor(rnd() * 4), st, Math.round(x) + 0.5, Math.round(y) + 0.5);
          if (!clearOff(b)) continue;
          state.buildings.push(b); taken.push(b); more++;
          for (const t of map.tiles) if (!t.off && Math.abs(t.x + 0.5 - b.x) <= b.hx && Math.abs(t.y + 0.5 - b.y) <= b.hy) { t.block = 1; t.decor = null; t.crater = 0; }
        }
      }

      state.map.rocks = true;
      state.map.extraTop = 120; // a strip of ground beyond the map's top edge, for the bell tower to rise against
      // strong works: our trenches sandbagged
      for (const t of state.map.tiles) if (t.trench && t.owner === PLAYER) t.trench = Math.max(t.trench, 2);
      state.map.dirty = true;
      state.resources[PLAYER] = { men: 18, ammo: 260, supplies: 110 };
      state.playerIncome = 0.7;
      // a relentless enemy: hard, attacking early and often with big forces
      const ai = state.ais[0];
      ai.level = { ...DIFFICULTY.hard, firstAttack: 170, attackGap: [160, 220], force: 6, steps: 3 };
      ai.offensive = 170;
      // the battalion reserve: squads and a machine gun around headquarters
      reinforce(state, PLAYER, 3);
      const q = state.map.hq[PLAYER], d = teamDir(PLAYER);
      spawnUnit(state, 'mg', PLAYER, q.x + 0.5 + d * 2, q.y + 0.5);
      spawnUnit(state, 'mg', PLAYER, q.x + 0.5 + d * 2, q.y + 2.5); // and a second gun covering headquarters
      noSquares(state.map); // the trenches dug round the buildings keep the usual shape
      // small muddy swamps out in no man's land: the low ground of the Yser flooding, shell holes run together into
      // pools of brown water no one can cross, with marshy banks round them
      {
        let sd = 1018; const rnd = () => ((sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0) / 4294967296);
        const map = state.map, W = map.w, fP = frontLine(map, PLAYER), fE = frontLine(map, ENEMY);
        const at = (x, y) => tileAt(map, x + 0.5, y + 0.5);
        let made = 0;
        for (let n = 0; n < 300 && made < 6; n++) {
          const y = Math.floor(rnd() * map.h);
          if (fP[y] < 0 || fE[y] < 0) continue;
          const a = Math.min(fP[y], fE[y]) + 4, b = Math.max(fP[y], fE[y]) - 4;
          if (b - a < 3) continue;
          const cx = a + rnd() * (b - a), cy = y + 0.5, rx = 1.2 + rnd() * 1.4, ry = 1 + rnd() * 1.3, ph = rnd() * 6.3;
          const cells = [];
          for (let yy = Math.floor(cy - ry - 1); yy <= cy + ry + 1; yy++) for (let xx = Math.floor(cx - rx - 1); xx <= cx + rx + 1; xx++) {
            const t = at(xx, yy); if (!t) continue;
            const ang = Math.atan2(yy + 0.5 - cy, xx + 0.5 - cx), wob = 1 + 0.25 * Math.sin(ang * 3 + ph);
            if (Math.hypot((xx + 0.5 - cx) / rx, (yy + 0.5 - cy) / ry) <= wob) cells.push(t);
          }
          // (clear of the works: no trench or wire in it or beside it, nor a unit standing there)
          const near = (t) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => { const q = at(t.x + dx, t.y + dy); return q && (q.trench || q.wire || q.block); });
          if (cells.length < 3 || cells.some(near) || state.units.some((u) => cells.some((t) => Math.hypot(u.x - t.x - 0.5, u.y - t.y - 0.5) < 1.2))) continue;
          for (const t of cells) Object.assign(t, { pond: 1, sea: 1, block: 1, mud: 1, decor: null, crater: 0, ground: 0 });
          for (const t of cells) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const q = at(t.x + dx, t.y + dy); if (q && !q.pond) { q.mud = 1; q.decor = null; } } // (the marshy bank)
          made++;
        }
        map.dirty = true;
      }
      state.campaign.front = frontTiles(state);
    },
    events: [
      { at: 24 + 0, run: (s) => pushMessage(s, 'Day 2. The relief is still two days away.', 'side') },
      { at: 48 + 0, run: (s) => pushMessage(s, 'Day 3. The reinforcements are on the road from Dunkirk. Hold on one more day.', 'side') },
      ...[13, 29, 38, 52, 62, 71].map((at) => ({ at, run: (s) => { reinforce(s, ENEMY, 4); pushMessage(s, 'Fresh German reserves are coming up behind their line.', 'warn'); } })),
      { at: 72 + 6, run: (s) => {
        s.campaign.relief = relieve(s, PLAYER, 'france').map((u) => u.id);
        s.campaign.relievedAt = s.time;
        pushMessage(s, 'The reinforcements have arrived! A fresh French division is marching up to our line.', 'good');
        // a picture of the moment, shown with the announcement (main.js)
        s.campaign.scene = { at: s.time, img: 'assets/art/scene-dixmude-relief.webp', who: 'Dixmude, dawn of the fourth day', text: 'The reinforcements have arrived! A fresh French division is marching up to our line.' };
        s.events.push({ type: 'cheer' });
      } },
    ],
    check(state) {
      const c = state.campaign;
      if (c.relievedAt !== undefined) {
        // won when most of the relief has reached the front line (or, failing that, after a minute)
        const rel = state.units.filter((u) => c.relief.includes(u.id) && !u.dead);
        const there = rel.filter((u) => Math.hypot(u.x - u.reliefTo.x, u.y - u.reliefTo.y) < 2.5).length;
        if (!c.manned && (there >= rel.length * 0.8 || state.time - c.relievedAt > 60)) {
          c.manned = state.time;
          pushMessage(state, 'The reinforcements are in our trenches. Dixmude is held!', 'good');
          state.events.push({ type: 'cheer' });
          c.scene = { at: state.time, img: 'assets/art/scene-dixmude-victory.webp', who: 'Dixmude, October 1914', text: 'Dixmude is held! The sailors and the fresh French troops shake hands in the ruined square.' };
        }
        if (c.manned && state.time - c.manned > 9) return { result: 'won', reason: 'Relieved. You held the line.' };
      }
      // defeat - the line broken, or our headquarters held by the enemy (HQ_HOLD seconds): the moment pictured, then
      // the battle ends (the level decides it: map.hq[PLAYER].byLevel)
      if (c.lostAt === undefined && !c.manned) {
        const ours = state.map.hq[PLAYER], inOurs = tileAt(state.map, ours.x, ours.y).owner === ENEMY, meter = state.hqHold || (state.hqHold = [null, null]);
        if (inOurs && c.oursAt === undefined) { c.oursAt = state.time; pushMessage(state, `The enemy is in our headquarters! Retake it within ${HQ_HOLD} seconds!`, 'warn'); }
        else if (!inOurs && c.oursAt !== undefined) { c.oursAt = undefined; pushMessage(state, 'Our headquarters is ours again!', 'good'); }
        meter[ENEMY] = c.oursAt ?? null;
        const overrun = c.oursAt !== undefined && state.time - c.oursAt >= HQ_HOLD, broken = frontHeld(state) < c.front.length / 2;
        if (overrun || broken) {
          c.lostAt = state.time; meter[ENEMY] = null;
          c.lostReason = overrun ? 'Our headquarters has been overrun.' : 'More than half of your front line has fallen.';
          pushMessage(state, overrun ? 'Our headquarters has been overrun!' : 'Our line has broken!', 'loss');
          c.scene = { at: state.time, img: 'assets/art/scene-dixmude-defeat.webp', who: 'Dixmude, October 1914', text: 'Dixmude has fallen. The townspeople flee through the burning streets, and the colours lie in the mud.' };
        }
      }
      if (c.lostAt !== undefined) return state.time - c.lostAt > 9 ? { result: 'lost', reason: c.lostReason } : null;
      return null;
    },
    tracker(state) {
      const h = clockHours(state), c = state.campaign;
      return [
        'Hold until relieved',
        c.relievedAt !== undefined ? 'The relief has arrived.' : `Relief: dawn of day 4, in ${left(Math.max(0, 78 - h))}`,
        frontHeldLine(state),
      ];
    },
    medalsEarned(state) {
      const c = state.campaign, won = c.result === 'won';
      return [won, won && c.front.length - frontHeld(state) <= 4, won && state.stats.lost[PLAYER] < 350];
    },
  },
  {
    id: 'isonzo', n: 2, title: 'The Nests of San Michele', place: 'The Isonzo, Italy', date: 'August 1916',
    nations: ['italy', 'austria'], season: 'thaw', start: 'west', startHour: 5,
    pictures: ['assets/art/scene-san-michele-victory.webp', 'assets/art/scene-san-michele-defeat.webp', 'assets/art/story-san-michele.webp', 'assets/art/story-bianchi.webp', 'assets/art/story-rossi.webp'],
    // the opening scene, like the prologue's: two Italian soldiers in a rocky trench before the assault
    opening: [
      { who: 'Monte San Michele, Isonzo Front — August 6, 1916', text: 'Early morning. Two Italian soldiers crouch in a rocky trench. The smell of coffee mingles with damp earth. Above them, Austrian machine-gun positions overlook the valley.', img: 'assets/art/story-san-michele.webp', wide: true, hold: 3 },
      { who: 'Private Bianchi', text: 'Mamma mia. This coffee tastes like mud.', img: 'assets/art/story-bianchi.webp' },
      { who: 'Sergeant Rossi', text: 'That\'s because you\'re drinking from my shaving cup.', img: 'assets/art/story-rossi.webp' },
      { who: 'Bianchi', text: 'At least the Austrians can\'t ruin our coffee.', img: 'assets/art/story-bianchi.webp' },
      { who: 'Rossi', text: 'They\'ve already ruined the view.', img: 'assets/art/story-rossi.webp' },
      { who: '', text: 'Bianchi looks up at the steep, rocky mountain.', img: 'assets/art/story-san-michele.webp', wide: true },
      { who: 'Bianchi', text: 'You know, back home in Naples, we have a mountain too.', img: 'assets/art/story-bianchi.webp' },
      { who: 'Rossi', text: 'Vesuvius?', img: 'assets/art/story-rossi.webp' },
      { who: 'Bianchi', text: 'Sì. But at least that one only tries to kill us every few hundred years.', img: 'assets/art/story-bianchi.webp' },
      { who: '', text: 'A distant Italian artillery battery opens fire. The ground trembles.', img: 'assets/art/story-san-michele.webp', wide: true, sound: 'artyfire' },
      { who: 'Rossi', text: 'Finish your coffee, Bianchi. We\'re climbing.', img: 'assets/art/story-rossi.webp' },
      { who: 'Bianchi', text: 'Without breakfast?', img: 'assets/art/story-bianchi.webp' },
      { who: 'Rossi', text: 'Complain to the King.', img: 'assets/art/story-rossi.webp' },
      { who: 'Bianchi', text: 'I will. If he survives my mother\'s letter.', img: 'assets/art/story-bianchi.webp' },
    ],
    // ...and the Italian guns roar: the assault begins
    openingEnd(state) {
      for (let k = 0; k < 4; k++) state.events.push({ type: 'artyfire' });
      pushMessage(state, 'The Italian guns roar. The assault begins.', 'warn');
    },
    history: 'The Sixth Battle of the Isonzo. Five times the Italian army has thrown itself at the Austro-Hungarian line above the river, and five times it has been cut down by machine guns firing from concrete emplacements in the rock. This time the guns must be found and silenced first. Three nests command the whole sector; until they fall, no attack can cross the open ground. Your batteries have been given shells for only a handful of barrages: make every one count.',
    objectives: ['Silence all three machine-gun nests, one after another along the valley.', 'Do it before nightfall on day 2.', 'Do not let the enemy take your headquarters.'],
    rules: ['The valley is narrow and strewn with great boulders: your men must work along the narrow lanes between them.', 'Each nest is a concrete pillbox at the heart of its own strongpoint, behind wire. Shells only keep its crew\'s heads down: the infantry must take it.', 'Each nest is also its strongpoint\'s headquarters: while it fires, fresh squads keep coming up to it. Silence it, or keep men at its door.', 'Ammunition is short: 8 battery barrages for the whole battle. Bring the guns forward to reach the farther nests.'],
    medals: ['The guns are silenced', 'Swift work: all three silenced before nightfall on day 1', 'Shells to spare: 3 or more barrages unused'],
    debrief: {
      won: 'With the machine guns silent, the Italian infantry crossed the open ground at last. In August 1916 the Sixth Battle of the Isonzo took Monte Sabotino and San Michele, and Gorizia fell: the greatest Italian victory of the war until its final year.',
      lost: 'The nests were still firing when night fell on the second day, and the attack was called off. Eleven times the Italians attacked on the Isonzo; most of those battles ended like this, with a few hundred yards gained at a terrible price.',
    },
    setup(state) {
      state.map.hq[PLAYER].byLevel = true; // (the level decides the defeat when our headquarters falls, after its picture)
      buildValley(state);
    },
    events: [
      { at: 5.2, run: (s) => pushMessage(s, 'Three machine-gun nests hold the valley, one behind the other. Work up the narrow lanes between the rocks and silence them all before nightfall tomorrow — the guns can only pin a nest down; the infantry must take it.', 'side') },
      { at: 24 + 5, run: (s) => pushMessage(s, 'Day 2. The attack must succeed by nightfall.', 'side') },
      { at: 24 + 16, run: (s) => pushMessage(s, 'Three hours of daylight left.', 'warn') },
    ],
    check(state) {
      const c = state.campaign;
      // each nest still firing is also its strongpoint's headquarters: every so often a fresh squad comes up into its
      // trenches from the rear, while it has fewer than four round it and none of ours is at its door
      c.musterAt = c.musterAt || {};
      for (const id of c.nests) {
        const n = state.units.find((q) => q.id === id);
        if (!n || n.dead) continue;
        if (c.musterAt[id] === undefined) { c.musterAt[id] = state.time + NEST_MUSTER * (0.5 + c.nests.indexOf(id) * 0.25); continue; }
        if (state.time < c.musterAt[id]) continue;
        c.musterAt[id] = state.time + NEST_MUSTER;
        const near = (u, r) => Math.hypot(u.x - n.x, u.y - n.y) < r;
        if (state.units.some((u) => u.team === PLAYER && !u.dead && near(u, 3.5))) continue; // (ours at its door: no one can come up)
        if (state.units.filter((u) => u.team === ENEMY && !u.dead && u.type === 'rifle' && near(u, 7)).length >= 4) continue;
        let spot = null, bd = Infinity;
        for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
          const t = tileAt(state.map, n.x + dx, n.y + dy);
          if (!t || !t.trench || t.owner !== ENEMY || state.units.some((u) => !u.dead && Math.floor(u.x) === t.x && Math.floor(u.y) === t.y)) continue;
          const d = Math.hypot(dx, dy); if (d >= 1 && d < bd) { bd = d; spot = t; }
        }
        if (!spot) continue;
        const g = spawnUnit(state, 'rifle', ENEMY, spot.x + 0.5, spot.y + 0.5);
        g.ai.role = 'hold'; g.inTrench = true;
      }
      for (const id of c.nests) {
        if (c.silenced.includes(id)) continue;
        const u = state.units.find((q) => q.id === id);
        if (!u || u.dead) {
          c.silenced.push(id);
          if (c.silenced.length === 1) c.firstAt = clockHours(state);
          pushMessage(state, c.silenced.length < 3 ? `A machine-gun nest is silenced! ${3 - c.silenced.length} still firing.` : 'The last machine-gun nest is silenced!', 'good');
          state.events.push({ type: 'cheer' });
        }
      }
      if (c.silenced.length >= c.nests.length) {
        c.doneAt = c.doneAt ?? clockHours(state);
        if (c.wonAt === undefined) {
          c.wonAt = state.time;
          // a picture of the moment, shown with the announcement (main.js), before the battle ends
          c.scene = { at: state.time, img: 'assets/art/scene-san-michele-victory.webp', who: 'Monte San Michele, August 1916', text: 'The last nest is silenced! The tricolour flies over the Austrian guns.' };
        }
        if (state.time - c.wonAt > 9) return { result: 'won', reason: 'The guns are silenced.' };
        return null;
      }
      // defeat - our headquarters held by the enemy (HQ_HOLD seconds), or night on the second day: the moment
      // pictured, then the battle ends (the level decides it: map.hq[PLAYER].byLevel)
      if (c.lostAt === undefined) {
        const ours = state.map.hq[PLAYER], inOurs = tileAt(state.map, ours.x, ours.y).owner === ENEMY, meter = state.hqHold || (state.hqHold = [null, null]);
        if (inOurs && c.oursAt === undefined) { c.oursAt = state.time; pushMessage(state, `The enemy is in our headquarters! Retake it within ${HQ_HOLD} seconds!`, 'warn'); }
        else if (!inOurs && c.oursAt !== undefined) { c.oursAt = undefined; pushMessage(state, 'Our headquarters is ours again!', 'good'); }
        meter[ENEMY] = c.oursAt ?? null;
        const overrun = c.oursAt !== undefined && state.time - c.oursAt >= HQ_HOLD, out = clockHours(state) >= 24 + 19;
        if (overrun || out) {
          c.lostAt = state.time; meter[ENEMY] = null;
          c.lostReason = overrun ? 'Our headquarters has been overrun.' : 'Night fell on the second day with the nests still firing.';
          pushMessage(state, overrun ? 'Our headquarters has been overrun!' : 'The attack on San Michele has failed!', 'loss');
          c.scene = { at: state.time, img: 'assets/art/scene-san-michele-defeat.webp', who: 'Monte San Michele, August 1916', text: 'The attack has failed. On the heights the Austrians raise their colours over the helmets of our fallen.' };
        }
      }
      if (c.lostAt !== undefined) return state.time - c.lostAt > 9 ? { result: 'lost', reason: c.lostReason } : null;
      return null;
    },
    // after the opening the camera visits each nest in turn, marking it for a moment (main.js); no rings after
    tour(state) {
      return state.campaign.nests.map((id) => state.units.find((u) => u.id === id)).filter((u) => u && !u.dead).map((u, i) => ({ x: u.x, y: u.y, label: `MG nest ${i + 1}` }));
    },
    tracker(state) {
      const h = clockHours(state), c = state.campaign;
      return [
        'Silence the guns',
        `Nests silenced: ${c.silenced.length} / ${c.nests.length}`,
        `Barrages left: ${state.barrageLimit[PLAYER]}`,
        `Nightfall on day 2 in ${left(Math.max(0, 43 - h))}`,
      ];
    },
    medalsEarned(state) {
      const c = state.campaign, won = c.result === 'won';
      return [won, won && c.doneAt < 19.5, won && state.barrageLimit[PLAYER] >= 3];
    },
  },
  {
    id: 'brusilov', n: 3, title: 'Brusilov\'s Storm', place: 'Galicia', date: 'June 1916',
    designed: 'hard', // (the battle as designed is its Hard: Medium and Easy are a step and two easier)
    nations: ['russia', 'austria'], season: 'summer', start: 'west', startHour: 4,
    radius: 51, // a wider battlefield: half as long again each way
    pictures: ['assets/art/church-galicia.webp', 'assets/art/story-galicia.webp', 'assets/art/scene-galicia-hq.webp', 'assets/art/scene-galicia-hq-lost.webp', 'assets/art/story-ivanov.webp', 'assets/art/story-sokolov.webp', 'assets/art/scene-galicia-victory.webp', 'assets/art/scene-galicia-defeat.webp'],
    // the opening scene, like the tutorial's: two Russian soldiers in their trench before the bombardment
    opening: [
      { who: 'Galicia — June 4, 1916', text: 'Before dawn. Two Russian soldiers wait in a trench.', img: 'assets/art/story-galicia.webp', wide: true, hold: 2.5 },
      { who: 'Ivanov', text: 'Vodka? The priest blessed it.', img: 'assets/art/story-ivanov.webp' },
      { who: 'Sokolov', text: 'He blessed the men, you fool. Not the bottle.', img: 'assets/art/story-sokolov.webp' },
      { who: 'Ivanov', text: 'My wife says vodka will kill me.', img: 'assets/art/story-ivanov.webp' },
      { who: 'Sokolov', text: 'My wife says the same. That\'s why I joined the army.', img: 'assets/art/story-sokolov.webp' },
      { who: '', text: 'Ivanov rubs tar onto his leaking boots.', img: 'assets/art/story-ivanov.webp' },
      { who: 'Ivanov', text: 'Think God will protect us?', img: 'assets/art/story-ivanov.webp' },
      { who: 'Sokolov', text: 'He didn\'t protect the last lot. But you\'re welcome to ask.', img: 'assets/art/story-sokolov.webp' },
      { who: '', text: 'Russian artillery opens fire.', img: 'assets/art/story-galicia.webp', wide: true, sound: 'artyfire', hold: 1.6 },
    ],
    // ...the short, sharp bombardment begins
    openingEnd(state) {
      for (let k = 0; k < 4; k++) state.events.push({ type: 'artyfire' });
      pushMessage(state, 'The Russian guns open fire. The offensive begins.', 'warn');
    },
    works: 'network', // trench systems grown over months: wandering lines, winding communication trenches
    history: 'June 1916. General Brusilov has broken every rule of the Western Front. There is no single great blow aimed at one point: his armies attack together along hundreds of miles, after a short, sharp bombardment, from saps dug right up to the enemy wire. Opposite you the Austro-Hungarian line is held by plenty of infantry but few machine guns, its best divisions and guns sent away to Italy. It will not stay that way: reserves are already on the railway. Break the line, push on past it, and take all three of their headquarters before it can be shored up.',
    objectives: ['Take all three enemy headquarters.', 'Do it within three days: by midnight on day 3.', 'Do not let the enemy take your headquarters.'],
    rules: ['A battle of riflemen: both sides are rich in infantry and poor in machine guns and guns.', 'Your saps run right up to the enemy wire: your assault troops start in them.', 'Austrian reserves arrive on the evening of day 1 and again on day 2: break through and press on to the headquarters before they come.'],
    medals: ['The breakthrough', 'Before the second reserves: all three headquarters taken by day 2, 20:00', 'A broad front: half the enemy front line in your hands at the end'],
    debrief: {
      won: 'The Austro-Hungarian line gave way along its whole length. The Brusilov Offensive was the greatest Russian victory of the war: in a few weeks it took some 400,000 prisoners and nearly knocked Austria-Hungary out of the war, before German reserves and Russian exhaustion brought it to a halt.',
      lost: 'The reserves came up in time and the line held. Even the Brusilov Offensive, the most successful attack of the war on any front until 1918, was in the end stopped this way, and its cost in Russian lives helped bring the revolution of 1917.',
    },
    setup(state) {
      const { map } = state, W = map.w, M = Math.floor(map.h / 2), d = teamDir(PLAYER);
      const at = (x, y) => (x >= 0 && y >= 0 && x < W && y < map.h ? map.tiles[y * W + x] : null);
      // ---- early summer: the ground left to chance, as farmland under a battle is: patches of mud, meadow,
      // wheat and rough grass of every shape, the mud and shell holes thickening towards the middle of no
      // man's land along a wandering band, never with a straight edge
      map.summer = true;
      const f = frontLine(map, PLAYER), ef = frontLine(map, ENEMY);
      let seed = 1606;
      const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
      const G = 16, grid = Array.from({ length: 4 }, () => Array.from({ length: G * G }, rnd)); // value noise
      const noise = (k, x, y, sc) => {
        const u = (x * sc) % (G - 1), v = (y * sc) % (G - 1), i0 = Math.floor(u), j0 = Math.floor(v), a = u - i0, b = v - j0, g = grid[k];
        const sm = (q) => q * q * (3 - 2 * q), A = sm(a), B = sm(b);
        return (g[j0 * G + i0] * (1 - A) + g[j0 * G + i0 + 1] * A) * (1 - B) + (g[(j0 + 1) * G + i0] * (1 - A) + g[(j0 + 1) * G + i0 + 1] * A) * B;
      };
      const mid = (y) => (f[y] >= 0 && ef[y] >= 0 ? (f[y] + ef[y]) / 2 : W / 2) + (noise(3, 0, y, 0.09) - 0.5) * 16; // the middle of the fighting, wandering
      for (const t of map.tiles) {
        if (t.off) continue;
        const band = Math.exp(-(((t.x - mid(t.y)) / 11) ** 2)); // 1 in the middle of no man's land, fading out irregularly
        const churn = band * 0.42 + (noise(0, t.x, t.y, 0.11) - 0.5) * 0.95 + (noise(1, t.x, t.y, 0.29) - 0.5) * 0.45;
        t.mud = churn > 0.36 || rnd() < 0.03 ? 1 : 0;
        t.crater = rnd() < Math.max(0, band * 0.12 + churn * 0.1) ? 1 + Math.floor(rnd() * 3) : 0;
        if (t.decor === 'tree') t.decor = churn > 0.35 ? 'stump' : rnd() < 0.6 ? 'birch' : null; // no dead woods of the Western Front here
        if (t.mud || t.crater || t.trench || t.wire) { t.ground = 0; continue; }
        const wheat = noise(2, t.x, t.y, 0.17) + (noise(1, t.x + 40, t.y, 0.5) - 0.5) * 0.25;
        t.ground = wheat > 0.64 && churn < 0.2 ? 4 : churn < 0.3 && rnd() < 0.9 ? 1 : 0;
      }
      const churnAt = (t) => Math.exp(-(((t.x - mid(t.y)) / 11) ** 2));
      // ---- saps: both sides have pushed saps out into no man's land, long and short, branching, linked
      // to one another, the two networks winding in among each other (never quite touching)
      const sapTiles = [];
      const foeNear = (x, y, team) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const n = at(x + dx, y + dy); if (n && n.trench && n.owner !== team && n.owner >= 0) return true; } return false; };
      const digSap = (x, y, team) => {
        const t = at(x, y);
        if (!t || t.off || foeNear(x, y, team)) return false;
        if (t.trench) return t.owner === team;
        if (makesSquare(map, x, y)) return false;
        t.trench = 1; t.owner = t.origOwner = team; t.wire = 0; t.mud = 0; t.ground = 0; t.crater = 0; t.decor = null;
        sapTiles.push(t);
        return true;
      };
      // grow a sap forward from (x, y): a run of a tile or two, then a jog; it may fork sideways
      const grow = (team, x, y, len, depth) => {
        const dir = teamDir(team);
        for (let n = 0; n < len; n++) {
          const run = 1 + Math.floor(rnd() * 2);
          for (let k = 0; k < run; k++) { if (!digSap(x + dir, y, team)) return; x += dir; }
          if (rnd() < 0.55) { const j = rnd() < 0.5 ? -1 : 1; if (digSap(x, y + j, team)) y += j; }
          if (depth < 2 && rnd() < 0.22) { // a branch: off to one side, then on forward (it often meets the next sap)
            let bx = x, by = y;
            const j = rnd() < 0.5 ? -1 : 1, side = 2 + Math.floor(rnd() * 4);
            for (let k = 0; k < side; k++) { if (!digSap(bx, by + j, team)) break; by += j; if (rnd() < 0.3 && digSap(bx + dir, by, team)) bx += dir; }
            grow(team, bx, by, 1 + Math.floor(rnd() * 4), depth + 1);
          }
        }
      };
      const starts = [];
      for (const team of [PLAYER, ENEMY]) {
        const fl = team === PLAYER ? f : ef;
        for (let y = M - 40 + Math.floor(rnd() * 4); y <= M + 40; y += 3 + Math.floor(rnd() * 5)) if (fl[y] >= 0) starts.push({ team, x: fl[y], y, len: rnd() < 0.45 ? 2 + Math.floor(rnd() * 3) : 6 + Math.floor(rnd() * 8) });
      }
      for (let k = starts.length - 1; k > 0; k--) { const q = Math.floor(rnd() * (k + 1)); [starts[k], starts[q]] = [starts[q], starts[k]]; } // the two sides dug at the same time
      for (const st of starts) grow(st.team, st.x, st.y, st.len, 0);
      // wire strung out in no man's land round the saps: short ragged belts and lone coils, each side's in
      // front of its own saps
      for (const t of sapTiles) {
        if (rnd() > 0.16) continue;
        const team = t.owner, dir = teamDir(team);
        let x = t.x + dir * (1 + Math.floor(rnd() * 2)), y = t.y + Math.floor(rnd() * 3) - 1;
        const len = 1 + Math.floor(rnd() * 4), j = rnd() < 0.5 ? -1 : 1;
        for (let k = 0; k < len; k++) {
          const q = at(x, y);
          if (q && !q.off && !q.trench && !q.wire && !q.decor) { q.wire = rnd() < 0.3 ? 50 : 100; q.origWire = team; q.ground = 0; }
          y += j; if (rnd() < 0.35) x += rnd() < 0.5 ? -1 : 1;
        }
      }
      for (let k = 0; k < 40; k++) { // and odd coils lying about further out
        const t = map.tiles[Math.floor(rnd() * map.tiles.length)];
        if (!t.off && !t.trench && !t.wire && churnAt(t) > 0.5) { t.wire = 50; t.origWire = rnd() < 0.5 ? PLAYER : ENEMY; t.ground = 0; }
      }
      // weeks of shelling: stretches of the saps blown in (a shell hole where the trench was) and others
      // knocked about, half fallen in
      for (const t of sapTiles) {
        if (!t.trench) continue;
        const r = rnd();
        if (r < 0.1) { // a breach, a tile or two long
          for (const q of [t, ...(rnd() < 0.5 ? [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => at(t.x + dx, t.y + dy)).filter((n) => n && n.trench && sapTiles.includes(n)).slice(0, 1) : [])]) {
            q.trench = 0; q.owner = q.origOwner = -1; q.crater = 2 + Math.floor(rnd() * 2); q.mud = 1;
          }
        } else if (r < 0.27) t.dmg = 30 + Math.floor(rnd() * 60); // damaged or wrecked
      }
      noSquares(map);
      // ---- the armies: riflemen against riflemen; few machine guns, few guns. Laid out along the whole front
      state.units = [];
      const f2 = f, ef2 = ef; // (the lines as dug, before the saps)
      const trenchNear = (team, x0, y0) => { let best = null, bd = Infinity; for (let y = y0 - 2; y <= y0 + 2; y++) for (let x = x0 - 4; x <= x0 + 4; x++) { const t = at(x, y); if (t && t.trench && t.owner === team && !state.units.some((u) => Math.floor(u.x) === x && Math.floor(u.y) === y)) { const dd = Math.abs(x - x0) + Math.abs(y - y0); if (dd < bd) { bd = dd; best = t; } } } return best; };
      const put = (type, team, t) => { if (!t) return null; const u = spawnUnit(state, type, team, t.x + 0.5, t.y + 0.5); u.inTrench = !!t.trench; return u; };
      for (let dy = -33; dy <= 33; dy += 3) if (f[M + dy] >= 0) put('rifle', PLAYER, trenchNear(PLAYER, f[M + dy], M + dy)); // the front line, ready to go over
      for (const dy of [-18, -6, 6, 18]) if (f2[M + dy] >= 0) put('rifle', PLAYER, trenchNear(PLAYER, f2[M + dy] - d * 7, M + dy)); // support
      if (f2[M] >= 0) put('mg', PLAYER, trenchNear(PLAYER, f2[M - 2], M - 2));
      for (const dy of [-10, 10]) put('artillery', PLAYER, at(f2[M + dy] - d * 9, M + dy));
      for (let dy = -33; dy <= 33; dy += 3) if (ef2[M + dy] >= 0) put('rifle', ENEMY, trenchNear(ENEMY, ef2[M + dy], M + dy)); // plenty of infantry, all along the line
      for (const dy of [-24, -14, -6, 0, 6, 14, 24]) if (ef2[M + dy] >= 0) put('rifle', ENEMY, trenchNear(ENEMY, ef2[M + dy] + d * 7, M + dy)); // and behind it in the support line
      for (const dy of [-18, 3, 20]) if (ef2[M + dy] >= 0) put('mg', ENEMY, trenchNear(ENEMY, ef2[M + dy], M + dy)); // and only a few machine guns
      put('artillery', ENEMY, at(ef2[M] + d * 10, M));
      // ---- birch woods: white birches in groves and lines along the field edges, mostly behind the lines
      for (let k = 0; k < 34; k++) { // (two in three of the groves on our side, behind the Russian line)
        const cx = k % 3 < 2 ? Math.floor(rnd() * (W / 2 - 4)) : Math.floor(rnd() * W), cy = Math.floor(rnd() * map.h), rr = 1.5 + rnd() * 3.5;
        for (const t of map.tiles) {
          if (t.off || t.trench || t.wire || t.decor || t.ground === 4 || t.mud || churnAt(t) > 0.3) continue;
          const dd = Math.hypot(t.x - cx, (t.y - cy) * 1.2);
          if (dd < rr && rnd() < 0.55 * (1 - dd / rr) + 0.15) t.decor = 'birch';
        }
      }
      for (const t of map.tiles) if (!t.off && !t.trench && !t.wire && !t.decor && t.ground !== 4 && !t.mud && churnAt(t) < 0.3 && rnd() < ((t.x - W / 2) * d < 0 ? 0.04 : 0.012)) t.decor = 'birch'; // scattered birches, many more on our side
      map.forest = true; // the wind comes and goes through the woods (atmosphere.js)
      // ---- a birch forest behind the Russian line: thick in places, thinning into clearings and copses
      // towards the trenches; trees of every age
      const busy = new Set(state.units.map((u) => Math.floor(u.y) * W + Math.floor(u.x)));
      for (const t of map.tiles) {
        if (t.off || t.trench || t.wire || t.decor || busy.has(t.y * W + t.x) || f[t.y] < 0) continue;
        const behind = (f[t.y] - t.x) * d; // tiles behind our front line
        if (behind < 3) continue;
        const dense = noise(2, t.x + 17, t.y + 5, 0.21) + Math.min(0.35, (behind - 3) * 0.04) - (t.ground === 4 ? 0.25 : 0);
        if (rnd() < (dense > 0.62 ? 0.8 : dense > 0.48 ? 0.35 : 0.08)) { t.decor = 'birch'; t.mud = 0; }
      }
      // ---- three headquarters: the centre one and one on each flank, behind the support line
      const hq = map.hq[ENEMY];
      hq.posts = []; hq.byLevel = true; // (the level's check decides the win, after the last picture)
      map.hq[PLAYER].byLevel = true; // (and the defeat, after its picture)
      for (const dy of [-20, 20]) {
        const y = M + dy;
        const t = trenchNear(ENEMY, ef2[y] + d * 9, y) || trenchNear(ENEMY, ef2[y] + d * 6, y);
        if (!t) continue;
        t.trench = 3;
        hq.posts.push({ x: t.x, y: t.y });
      }
      // ---- the village church, standing alone in no man's land between the lines (from its 3D model)
      { const ch = { img: 'assets/art/church-galicia.webp', ax: 219, ay: 388, k: 0.5, x: Math.round((f[M - 16] + ef[M - 16]) / 2) + 0.5, y: M - 16 + 0.5, hx: 2.2, hy: 2.8, name: 'The church' }; // (out in no man's land, between the lines: all that is left of a village)
        state.buildings = [ch]; state.buildingsAll = [ch]; blockBuilding(state, ch); delete state.buildingsAll; }
      map.dirty = true;
      state.resources[PLAYER] = { men: 40, ammo: 260, supplies: 160 };
      state.resources[ENEMY] = { men: 30, ammo: 320, supplies: 120 };
      const ai = state.ais[0];
      ai.level = { ...DIFFICULTY.hard, firstAttack: 600, attackGap: [300, 420], income: 1 }; // (he counter-attacks what he loses, and attacks himself)
      ai.offensive = 600;
      state.campaign.efront = (() => { const out = []; ef.forEach((x, y) => { if (x >= 0) out.push(y * W + x); }); return out; })();
    },
    events: [
      { at: 4.1, run: (s) => pushMessage(s, 'Break the enemy line and press on: three headquarters must fall before his reserves come up.', 'side') },
      { at: 16, run: (s) => pushMessage(s, 'Air reconnaissance: Austrian reserves are coming up by rail. They will reach the line this evening.', 'warn') },
      { at: 20, run: (s) => { reinforce(s, ENEMY, 8); pushMessage(s, 'Austrian reserves have reached their line.', 'warn'); } },
      { at: 24 + 4, run: (s) => pushMessage(s, 'Day 2. More reserves are on the way, German divisions among them.', 'side') },
      { at: 24 + 20, run: (s) => { reinforce(s, ENEMY, 10); pushMessage(s, 'Fresh enemy reserves have reached their line.', 'warn'); } },
      { at: 48 + 4, run: (s) => pushMessage(s, 'Day 3. The breakthrough must be made today.', 'side') },
    ],
    check(state) {
      // each headquarters taken: a picture of the moment with the announcement; the battle is won (by this
      // check, not the ordinary rule, so the last picture is seen) a few seconds after the third falls
      const c = state.campaign, hq = state.map.hq[ENEMY], posts = [hq, ...(hq.posts || [])];
      c.taken = c.taken || [];
      c.held = c.held || posts.map(() => false);
      const held = posts.map((q) => tileAt(state.map, q.x, q.y).owner === PLAYER);
      held.forEach((h, i) => {
        if (h === c.held[i]) return;
        c.held[i] = h;
        const n = held.filter(Boolean).length, name = ['central', 'northern', 'southern'][i];
        if (h) { // taken (or taken back)
          if (!c.taken.includes(i)) c.taken.push(i);
          const text = n < posts.length ? `The ${name} Austrian headquarters is ours! ${posts.length - n} still to take.` : 'The last Austrian headquarters has fallen! The line is broken.';
          pushMessage(state, text, 'good');
          c.scene = { at: state.time, img: n < posts.length ? 'assets/art/scene-galicia-hq.webp' : 'assets/art/scene-galicia-victory.webp', who: 'Galicia, June 1916', text }; // (the last: the victory)
          state.events.push({ type: 'cheer' });
        } else { // lost again to a counter-attack
          const text = `The Austrians have retaken the ${name} headquarters!`;
          pushMessage(state, text, 'loss');
          c.scene = { at: state.time, img: 'assets/art/scene-galicia-hq-lost.webp', who: 'Galicia, June 1916', text };
        }
      });
      const meter = state.hqHold || (state.hqHold = [null, null]);
      state.hqHoldFor = [9, 5]; // (all three held for 9 s: the meter over them shows it)
      if (held.every(Boolean)) {
        c.wonAt = c.wonAt ?? state.time;
        meter[PLAYER] = c.wonAt;
        if (state.time - c.wonAt > 9) return { result: 'won', reason: 'All three enemy headquarters have fallen.' };
        return null;
      }
      c.wonAt = undefined; meter[PLAYER] = null;
      // defeat - our headquarters held by the enemy (HQ_HOLD seconds, as everywhere), or three days gone: the moment
      // pictured, then the battle ends (the level decides it: map.hq[PLAYER].byLevel)
      if (c.lostAt === undefined) {
        const ours = state.map.hq[PLAYER], inOurs = tileAt(state.map, ours.x, ours.y).owner === ENEMY;
        if (inOurs && c.oursAt === undefined) { c.oursAt = state.time; pushMessage(state, `The enemy is in our headquarters! Retake it within ${HQ_HOLD} seconds!`, 'warn'); }
        else if (!inOurs && c.oursAt !== undefined) { c.oursAt = undefined; pushMessage(state, 'Our headquarters is ours again!', 'good'); }
        meter[ENEMY] = c.oursAt ?? null;
        const overrun = c.oursAt !== undefined && state.time - c.oursAt >= HQ_HOLD, out = clockHours(state) >= 72;
        if (overrun || out) {
          c.lostAt = state.time; meter[ENEMY] = null;
          c.lostReason = overrun ? 'Our headquarters has been overrun.' : 'Three days have passed and the enemy line still holds.';
          pushMessage(state, overrun ? 'Our headquarters has been overrun!' : 'The offensive has failed!', 'loss');
          c.scene = { at: state.time, img: 'assets/art/scene-galicia-defeat.webp', who: 'Galicia, June 1916', text: overrun ? 'The Austrians and the Germans have broken into our lines. The colours lie in the mud.' : 'The offensive has spent itself. The Austrian line still holds, and the Germans are coming up to counter-attack.' };
        }
      }
      if (c.lostAt !== undefined) return state.time - c.lostAt > 9 ? { result: 'lost', reason: c.lostReason } : null;
      return null;
    },
    // after the opening the camera points out the three headquarters (main.js)
    tour(state) {
      const hq = state.map.hq[ENEMY];
      return [hq.posts[0], hq, hq.posts[1]].filter(Boolean).map((q, i) => ({ x: q.x + 0.5, y: q.y + 0.5, label: ['Northern HQ', 'Central HQ', 'Southern HQ'][i] }));
    },
    tracker(state) {
      const h = clockHours(state), c = state.campaign;
      const held = c.efront.filter((i) => state.map.tiles[i].owner === PLAYER).length;
      const next = h < 20 ? `Enemy reserves arrive in ${left(20 - h)}` : h < 44 ? `More enemy reserves in ${left(44 - h)}` : 'All enemy reserves have arrived';
      const hq = state.map.hq[ENEMY], posts = [hq, ...(hq.posts || [])];
      const taken = posts.filter((q) => tileAt(state.map, q.x, q.y).owner === PLAYER).length;
      return [
        'Take the three enemy headquarters',
        `Headquarters taken: ${taken} / ${posts.length}`,
        next,
        `Enemy front line taken: ${held} / ${c.efront.length}`,
        `Time left: ${left(Math.max(0, 72 - h))}`,
      ];
    },
    medalsEarned(state) {
      const c = state.campaign, won = c.result === 'won';
      const held = c.efront.filter((i) => state.map.tiles[i].owner === PLAYER).length;
      return [won, won && c.endHour < 44, won && held >= c.efront.length / 2];
    },
  },
  {
    id: 'helles', n: 4, title: 'The Beach at Sedd el Bahr', place: 'Cape Helles, Gallipoli', date: '25 April 1915',
    designed: 'hard', // (the battle as designed is its Hard: Medium and Easy are a step and two easier)
    nations: ['ottoman', 'uk'], season: 'summer', start: 'west', startHour: 5.5,
    advance: { [PLAYER]: 4 }, // our trenches on the slopes, well back above a wide beach
    pictures: ['assets/art/story-helles-fleet.webp', 'assets/art/story-helles-clyde.webp', 'assets/art/story-mehmet.webp', 'assets/art/story-hasan.webp', 'assets/art/scene-helles-victory.webp', 'assets/art/scene-helles-defeat.webp'],
    // the opening scene: two Ottoman soldiers above the beach watch the British fleet come in
    opening: [
      { who: 'V Beach, Gallipoli — April 25, 1915', text: 'Before dawn. From the cliffs above the beach, two Ottoman soldiers watch the British fleet coming in out of the mist.', img: 'assets/art/story-helles-fleet.webp', wide: true, hold: 3 },
      { who: 'Mehmet', text: 'Sergeant, why are the British coming here?', img: 'assets/art/story-mehmet.webp' },
      { who: 'Sergeant Hasan', text: 'To take Constantinople.', img: 'assets/art/story-hasan.webp' },
      { who: 'Mehmet', text: 'May Allah help us. There are so many ships.', img: 'assets/art/story-mehmet.webp' },
      { who: 'Hasan', text: 'Allah helps those who load their rifles.', img: 'assets/art/story-hasan.webp' },
      { who: '', text: 'One ship leaves the others and comes on alone, straight for the shore.' }, // (on the map: the River Clyde steams in from beyond its edge - openingScene)
      { who: 'Mehmet', text: 'That ship is heading straight for the beach.', img: 'assets/art/story-mehmet.webp' },
      { who: 'Hasan', text: 'Perhaps the captain has been drinking.', img: 'assets/art/story-hasan.webp' },
      { who: 'Mehmet', text: 'Wine? Isn\'t that forbidden?', img: 'assets/art/story-mehmet.webp' },
      { who: 'Hasan', text: 'For us, Mehmet. Not for the British.', img: 'assets/art/story-hasan.webp' },
      { who: '', text: 'The River Clyde runs aground on the beach with a tremendous crash.', hold: 4.5, key: true, min: 4.5 }, // (on the map she runs up onto the sand: openingScene plays the crash as she strikes)
      { who: 'Mehmet', text: 'Allah! What a terrible landing!', img: 'assets/art/story-mehmet.webp' },
      { who: 'Hasan', text: 'See? That\'s why drinking is forbidden.', img: 'assets/art/story-hasan.webp' },
      { who: '', text: 'Out in the bay, the boats are putting off from the fleet.', img: 'assets/art/story-helles-fleet.webp', wide: true },
      { who: 'Hasan', text: 'Bismillah! To your positions, men! Here they come!', img: 'assets/art/story-hasan.webp', hold: 1.2 },
    ],
    /**
     * The opening on the map: the River Clyde waits out with the fleet, beyond the edge of the map; when one ship
     * leaves the others (line IN) she steams in, the camera following her, and as she runs aground (line GROUND)
     * she grinds the last stretch up onto the sand with a shudder. That line is always shown (Esc skips to it, and it
     * cannot be clicked past before she strikes); reached early, she is brought on to her last few seconds' run in.
     */
    openingScene(s, o) {
      const c = s.campaign, b = s.buildings && s.buildings[0], fin = c.clyde;
      if (!b || !fin) return;
      const IN = 5, TRIP = 22, d = fin.d; // (her run in takes about as long as the lines of dialogue before she grounds)
      // she starts just beyond the edge of the map (her bow a tile past its last tile of sea), so she comes into view at once
      if (c.clydeFar === undefined) {
        const { map } = s, y = Math.floor(fin.y); let edge = Math.floor(fin.x);
        for (let x = Math.floor(fin.x); x >= 0 && x < map.w; x += d) { const t = map.tiles[y * map.w + x]; if (t && !t.off) edge = x; }
        c.clydeFar = Math.max(10, Math.abs(edge + 0.5 - fin.x) + b.hx + 1);
      }
      const FAR = c.clydeFar, v = FAR / TRIP; // (tiles a second: one steady speed all the way in)
      const place = (x) => { const dx = x - b.x; if (!dx) return; b.x = x; const mg = s.units.find((u) => u.id === c.shipGun); if (mg) mg.x += dx; };
      if (o.done) { place(fin.x); return; }
      if (o.i < IN) { place(fin.x + d * FAR); return; } // still out in the bay with the fleet
      // under way from the line where one ship leaves the others, at a steady speed until she strikes the beach
      c.clydeRun = (c.clydeRun || 0) + (o.dt || 0);
      if (o.i >= IN + 5) c.clydeRun = Math.max(c.clydeRun, TRIP - 3); // (the dialogue clicked or skipped on ahead of her: still the last 3 s of her run in)
      const left = Math.max(0, FAR - v * c.clydeRun);
      place(fin.x + d * left);
      if (!c.clydeHeard && left <= v * 2.3) { c.clydeHeard = true; o.sound('grounding'); } // (the recording's crash comes 2.3 s in)
      if (left === 0 && !c.clydeStruck) { c.clydeStruck = true; o.shake(9); }
      if (!c.clydeStruck || o.i <= IN + 5) o.look(b.x - d * 4, b.y + 1, 1.2); // the camera rides along off her bow
    },
    works: 'light',
    history: 'Dawn, 25 April 1915. The Allied fleet has failed to force the Dardanelles; now the army is to land at the tip of the Gallipoli peninsula and take the forts from behind. At V Beach, a little sandy bay below the ruined fortress of Sedd el Bahr, a company of the 26th Regiment holds the slopes above the sand, with wire strung along the beach and out into the shallows. Out in the bay the British are coming in, boat after boat, and an old collier, the River Clyde, is being run aground with two thousand men hidden inside. The warships\' guns will pound your trenches. Hold the beach until nightfall.',
    objectives: ['Hold your trenches above the beach until nightfall (20:00).', 'Do not let the enemy take more than half of your front line.', 'Do not let the enemy take your headquarters.'],
    rules: ['The enemy comes in by sea: his men are helpless in their boats, and the wire on the beach holds them under your fire.', 'The River Clyde, run aground on the beach, pours out fresh men through the day.', 'Your line is thin and the warships shell it every hour or so: make every rifle and machine gun count.'],
    medals: ['The beach held', 'Not a yard given: the whole front line yours at nightfall', 'Fewer than 120 men lost'],
    debrief: {
      won: 'At V Beach on 25 April 1915 a few hundred Ottoman soldiers held the landing for the whole day. The British lost so many men in the boats, on the gangways of the River Clyde and on the wire that they could not get off the sand until darkness fell. They took the beach and the fort the next day, but the delay, at Helles and at Anzac, cost the Allies the peninsula: eight months later they left Gallipoli.',
      lost: 'Your line above the beach gave way. At V Beach in 1915 it did not: a handful of Ottoman riflemen held the landing until dark, and the British, pinned under a sandbank at the water\'s edge, lost more men there than on any other beach.',
    },
    setup(state) {
      const { map } = state, W = map.w, M = Math.floor(map.h / 2), d = teamDir(PLAYER);
      const at = (x, y) => (x >= 0 && y >= 0 && x < W && y < map.h ? map.tiles[y * W + x] : null);
      let seed = 2504;
      const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
      state.dayLength = DAY_LENGTH * 2.2; // a long day: the battle lasts from dawn to dusk
      map.summer = true; map.dry = true; // (no snow on these rocks)
      // ---- no enemy works: he is still at sea
      for (const t of map.tiles) {
        if (t.owner === ENEMY || t.origOwner === ENEMY) { t.trench = 0; t.owner = t.origOwner = -1; }
        if (t.wire && t.origWire === ENEMY) { t.wire = 0; t.origWire = -1; }
      }
      state.units = state.units.filter((u) => u.team === PLAYER);
      // ---- the bay: a little curve of sand between two headlands; the sea beyond it
      const f = frontLine(map, PLAYER);
      const coast = (y) => Math.round(f[M] + 21 - 4 * Math.exp(-(((y - M) / 9) ** 2)) + Math.abs(y - M) * 0.18); // (in our direction from the front line)
      for (const t of map.tiles) {
        if (t.off) continue;
        const c = coast(t.y);
        t.mud = 0; t.crater = 0; if (t.decor === 'tree') t.decor = rnd() < 0.4 ? 'stump' : null;
        if ((t.x - c) * d > 0) { t.sea = 1; t.trench = 0; t.owner = -1; t.wire = 0; t.decor = null; t.ground = 0; continue; }
        t.ground = (c - t.x) * d <= 10 && Math.abs(t.y - M) <= 13 ? 5 : rnd() < 0.35 ? 1 : 0; // sand on the beach, dry scrub above
      }
      // the headlands either side of the bay: rocky cliffs down to the water
      for (const t of map.tiles) {
        if (t.off || t.sea || t.trench) continue;
        const c = coast(t.y), up = (c - t.x) * d; // tiles above the water
        if (Math.abs(t.y - M) >= 12 && up <= 7 + (Math.abs(t.y - M) - 12) * 0.4 && rnd() < 0.85) { t.rock = 1 + Math.floor(rnd() * 4); t.ground = 0; t.decor = null; }
      }
      // the sandbank at the water's edge (where the men who reach the beach take cover), and the wire: two
      // belts across the sand, and more out in the shallows
      for (let y = M - 10; y <= M + 10; y++) {
        const c = coast(y);
        // (one unbroken bank: where the shore steps over, it runs along the step too)
        for (let x = c - d, n = Math.min(c, coast(y + 1), coast(y - 1)) - d; (x - n) * d >= 0; x -= d) { const bank = at(x, y); if (bank && !bank.rock && !bank.sea) { bank.trench = 1; bank.owner = bank.origOwner = ENEMY; bank.ground = 5; bank.wire = 0; } }
        for (const back of [3, 4]) { const t = at(c - d * back, y); if (t && !t.trench && !t.rock && !(y % 7 === 3 && back === 3)) { t.wire = 100; t.origWire = PLAYER; } }
        const sh = at(c + d, y); if (sh && rnd() < 0.6) { sh.wire = 100; sh.origWire = PLAYER; }
      }
      // ---- our works run on down the slope towards the sand: a second fire trench and a forward line on the brow
      // above the beach, zigzagging, with communication trenches back up to the main line - whoever gets off the
      // sand is fighting in our trenches at once. (The line we must hold is still the main one.)
      state.campaign.mainFront = frontTiles(state);
      {
        const ok = (t) => t && !t.off && !t.sea && !t.rock && !t.block && t.ground !== 5 || (t && t.trench && t.owner === PLAYER);
        const dig = (x, y, lvl) => { const t = at(x, y); if (!ok(t) || (!t.trench && makesSquare(map, x, y))) return false; t.trench = Math.max(t.trench, lvl); t.owner = t.origOwner = PLAYER; t.wire = 0; t.decor = null; t.mud = 0; return true; };
        const f0 = (y) => (f[y] >= 0 ? f[y] : f[M]);
        // a fire trench along x = at(y), with traverses jogging a tile in and out
        const fwd = (y) => coast(y) - d * 11, mid = (y) => Math.round((f0(y) + fwd(y)) / 2); // (the forward line one tile above the sand)
        const line = (xAt, y0, y1, lvl) => {
          let x = xAt(y0), jog = 0;
          for (let y = y0; y <= y1; y++) {
            if (rnd() < 0.35) jog = jog ? 0 : (rnd() < 0.5 ? 1 : -1);
            const nx = xAt(y) + d * jog;
            while (x !== nx) { dig(x, y, lvl); x += Math.sign(nx - x); } // (along the row to the traverse)
            dig(x, y, lvl);
          }
        };
        line(mid, M - 13, M + 13, 2); // the second fire trench
        line(fwd, M - 11, M + 11, 1); // the forward line, on the brow above the sand (hastily dug)
        // communication trenches from the main line down through both, wandering a little
        for (let y = M - 12 + Math.floor(rnd() * 3); y <= M + 12; y += 4 + Math.floor(rnd() * 3)) {
          let x = f0(y), yy = y;
          while ((fwd(yy) - x) * d > 0) { x += d; if (rnd() < 0.25) { const j = rnd() < 0.5 ? -1 : 1; if (dig(x - d, yy + j, 1)) yy += j; } dig(x, yy, 1); }
        }
        // machine guns dug in: three along the second fire trench and one in the forward line, at the middle of the bay
        const mgAt = (xAt, y) => {
          let best = null, bd = Infinity;
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const t = at(xAt(y + dy) + dx, y + dy); if (t && t.trench && t.owner === PLAYER) { const q = Math.hypot(dx, dy); if (q < bd) { bd = q; best = t; } } }
          if (best) { const g = spawnUnit(state, 'mg', PLAYER, best.x + 0.5, best.y + 0.5); g.inTrench = true; g.setup = 0; }
        };
        for (const dy of [-8, 0, 8]) mgAt(mid, M + dy);
        mgAt(fwd, M - 2);
      }
      noSquares(map);
      // ---- the River Clyde, run aground at the eastern end of the beach, her bow on the sand
      const cy = M + 4, cx = coast(cy) + d * 9.8; // (a big ship: 20 tiles long)
      state.buildings = [{ img: 'assets/art/ship-river-clyde.webp', ax: 645, ay: 487, k: 0.5, x: cx + 0.5, y: cy + 0.5, hx: 9.9, hy: 1.45, name: 'The River Clyde' }];
      state.campaign.clyde = { x: cx + 0.5, y: cy + 0.5, d }; // where she runs aground (the opening brings her in from the bay)
      for (const t of map.tiles) if (Math.abs(t.x + 0.5 - state.buildings[0].x) <= 9.9 && Math.abs(t.y + 0.5 - state.buildings[0].y) <= 1.45) { t.block = 1; t.wire = 0; }
      // the enemy's 'headquarters' is the ship: his men come out of her sally ports (it cannot be taken)
      map.hq[ENEMY] = { x: Math.floor(cx - d * 6), y: cy - 3, hidden: true };
      // the machine guns on her foredeck, behind their sandbags: they fire on our trenches all day and
      // cannot be knocked out
      { const b = state.buildings[0], mg = spawnUnit(state, 'mg', ENEMY, b.x - d * (b.hx - 0.3), b.y - 0.3); // at the very tip of her bow
        mg.invulnerable = true; mg.ai.role = 'nest'; mg.setup = 0; mg.onShip = true; mg.deck = 80; mg.range = 16; state.campaign.shipGun = mg.id; } // (high on her deck, it reaches our trenches)
      state.wrecks = [];
      state.arriving = { [ENEMY]: true }; // he lands all day: never 'broken' (the level ends at nightfall)
      map.rocks = true;
      map.dirty = true;
      // ---- our side: the company on the slopes, a reserve, one battery across the straits
      reinforce(state, PLAYER, 1);
      { const q = map.hq[PLAYER]; spawnUnit(state, 'mg', PLAYER, q.x + 0.5 + d * 2, q.y + 0.5); spawnUnit(state, 'rifle', PLAYER, q.x + 0.5 + d, q.y + 2.5); } // the headquarters guard
      let guns = 0;
      state.units = state.units.filter((u) => u.type !== 'artillery' || guns++ < 1);
      state.resources[PLAYER] = { men: 8, ammo: 320, supplies: 80 };
      state.playerIncome = 0.6;
      state.resources[ENEMY] = { men: 0, ammo: 600, supplies: 200 }; // (no recruiting: every man comes by sea)
      const ai = state.ais[0];
      ai.level = { ...DIFFICULTY.hard, income: 0, firstAttack: 90, attackGap: [45, 75], force: 9, steps: 4, guns: 0, centre: 3, rush: true, retries: 5 }; // (he goes for the centre, with the bayonet, again and again)
      ai.offensive = 90;
      state.campaign.front = state.campaign.mainFront; delete state.campaign.mainFront; // (the main line: the forward works may be lost and retaken)
      state.campaign.beach = { x: coast(M) - d * 2 + 0.5, y: M + 0.5 };
      state.campaign.coast = (y) => coast(y);
    },
    events: [
      // the boats: tows of cutters rowed in across the bay, wave after wave - the first, the biggest (ten boats,
      // sixty men), the moment the warships' first salvo has fallen
      ...[5.6, 6.1, 6.6, 7.6, 9.0, 11.0, 13.0, 15.0, 17.0].map((at, k) => ({ at, run: (s) => {
        const { map } = s, W = map.w, M = Math.floor(map.h / 2), d = teamDir(PLAYER), c = s.campaign.coast;
        const n = waveOf(s, k === 0 ? 10 : k === 1 ? 5 : 3);
        if (k === 0) return; // (the first wave comes out of the River Clyde, not in boats)
        for (let i = 0; i < n; i++) {
          let y = M - 10 + Math.floor(((i + 0.5) / n) * 20) + Math.floor(Math.random() * 2);
          const ship = s.buildings && s.buildings[0];
          if (ship && Math.abs(y + 0.5 - ship.y) <= ship.hy + 1.2) y = Math.round(ship.y + (y + 0.5 < ship.y ? -ship.hy - 1.7 : ship.hy + 1.2)); // (rowing in clear of the River Clyde)
          let x = c(y) + d * (9 + (n > 5 ? (i % 2) * 3 : 0)); // (a big wave in two ranks of boats)
          while (x >= 0 && x < W && map.tiles[y * W + x] && (map.tiles[y * W + x].off || map.tiles[y * W + x].block)) x -= d;
          const u = spawnUnit(s, 'rifle', ENEMY, x + 0.5, y + 0.5);
          u.ai.role = 'reserve';
          orderMove(s, [u], c(y) - d * 1 + 0.5, y + 0.5); // to the sandbank
        }
        // and a machine-gun team in the mix with each wave (the first wave brought two): ashore it sets up behind
        // the sandbank and fires on our trenches over the heads of the riflemen
        for (let i = 0, nm = 1; i < nm; i++) {
          let y = M - 6 + Math.floor(((i + 0.5) / nm) * 12) + Math.floor(Math.random() * 3) - 1;
          const ship = s.buildings && s.buildings[0];
          if (ship && Math.abs(y + 0.5 - ship.y) <= ship.hy + 1.2) y = Math.round(ship.y - ship.hy - 1.7);
          let x = c(y) + d * 11;
          while (x >= 0 && x < W && map.tiles[y * W + x] && (map.tiles[y * W + x].off || map.tiles[y * W + x].block)) x -= d;
          const g = spawnUnit(s, 'mg', ENEMY, x + 0.5, y + 0.5);
          g.ai.role = 'hold';
          orderMove(s, [g], c(y) - d * 1 + 0.5, y + 0.5);
        }
        pushMessage(s, k === 0 ? 'The first boats are pulling for the beach!' : 'More boats are coming in across the bay.', 'warn');
      } })),
      // men out of the River Clyde's sally ports
      ...[5.6, 7.2, 8.4, 10.0, 12.0, 14.0, 16.0, 18.0].map((at, k) => ({ at, run: (s) => { // (the first: the first wave, twelve squads)
        if (k === 0) { firstWaveFromClyde(s); return; }
        const q = s.map.hq[ENEMY], c = s.campaign.coast, d = teamDir(PLAYER);
        for (let i = 0; i < 2; i++) {
          const u = spawnUnit(s, 'rifle', ENEMY, q.x + 0.5, q.y + 0.5 - i * 0.8);
          u.ai.role = 'reserve';
          orderMove(s, [u], c(q.y) - d * 1 + 0.5, q.y + 0.5 - i);
        }
        pushMessage(s, 'More men are coming out of the River Clyde.', 'warn');
      } })),
      // the warships' guns
      ...[5.52, 7.0, 8.7, 10.5, 12.5, 14.5, 16.5, 18.5].map((at) => ({ at, run: (s) => { // (the first salvo as soon as the battle opens)
        // firing blind from the bay over the cliffs: the shells fall anywhere on our side of the beach
        const c = s.campaign.coast, d = teamDir(PLAYER);
        const land = s.campaign.shoreside || (s.campaign.shoreside = s.map.tiles.filter((t) => !t.off && !t.sea && !t.rock && (c(t.y) - t.x) * d >= 8).map((t) => t.y * s.map.w + t.x));
        // ...but not where their own men are: the gunners hold off any ground the British have reached
        const ours = s.units.filter((u) => u.team === ENEMY && !u.dead && !u.afloat && !u.onShip);
        const clear = (t) => !ours.some((u) => Math.hypot(u.x - t.x - 0.5, u.y - t.y - 0.5) < 6) && !(t.trench && t.owner === ENEMY);
        for (let k = 0; k < 8; k++) {
          let t = null;
          for (let tries = 0; tries < 12 && !t; tries++) { const q = s.map.tiles[land[Math.floor(Math.random() * land.length)]]; if (clear(q)) t = q; }
          if (!t) continue;
          const flight = 0.8 + k * 0.3;
          s.shells.push({ x: t.x + Math.random(), y: t.y + Math.random(), t: flight, flight, team: ENEMY, fromX: t.x + 40, fromY: t.y, incoming: true, big: 3 }); // (a warship's heavy gun: three times a field gun's shell)
        }
        pushMessage(s, 'The warships are shelling our side of the beach!', 'warn');
      } })),
      { at: 12, run: (s) => { reinforce(s, PLAYER, 2); pushMessage(s, 'Two platoons have come down from the village to stiffen the line.', 'good'); } },
      { at: 19, run: (s) => pushMessage(s, 'The light is going. One more hour!', 'side') },
    ],
    check(state) {
      const c = state.campaign;
      firstWavePour(state); // the first wave out of the River Clyde, two squads at a time
      firstWaveCharge(state); // ...and it goes for our machine guns, and keeps going
      // its machine guns come up behind it once the riflemen are into our works, to fire from there
      const fw = c.firstWave;
      if (fw && !fw.mgsUp && state.time - fw.at > 25) {
        fw.mgsUp = true;
        const { map } = state, W = map.w, up = -teamDir(PLAYER);
        for (const id of fw.mgs) {
          const g = state.units.find((u) => u.id === id);
          if (!g || g.dead || g.afloat) continue;
          for (let ax = 1; ax <= 20; ax++) { const t = map.tiles[Math.floor(g.y) * W + Math.floor(g.x) + up * ax]; if (t && t.trench && t.owner === ENEMY && t.origOwner === PLAYER) { orderMove(state, [g], t.x + 0.5, t.y + 0.5); break; } if (t && t.trench && t.owner === PLAYER) break; }
        }
      }
      // the line broken: the moment, pictured (main.js shows it with the announcement), then the defeat
      if (c.lostAt === undefined && frontHeld(state) < c.front.length / 2) {
        c.lostAt = state.time;
        pushMessage(state, 'Our line above the beach has broken!', 'loss');
        c.scene = { at: state.time, img: 'assets/art/scene-helles-defeat.webp', who: 'V Beach, 25 April 1915', text: 'Our line above the beach has broken. The British are ashore in strength, and their flags fly over the sand.' };
      }
      if (c.lostAt !== undefined) return state.time - c.lostAt > 9 ? { result: 'lost', reason: 'More than half of our line above the beach has fallen.' } : null;
      if (clockHours(state) >= 20) {
        if (!c.cheered) {
          c.cheered = true; pushMessage(state, 'Night falls. The enemy is still pinned on the beach!', 'good'); state.events.push({ type: 'cheer' }); c.nightAt = state.time;
          // the moment, pictured (main.js shows it with the announcement), before the battle ends
          c.scene = { at: state.time, img: 'assets/art/scene-helles-victory.webp', who: 'V Beach, nightfall, 25 April 1915', text: 'The beach is held! The flag of the 26th Regiment flies above the wire, and the British who came ashore are prisoners.' };
        }
        if (state.time - c.nightAt > 9) return { result: 'won', reason: 'The beach held until nightfall.' };
      }
      return null;
    },
    tracker(state) {
      const h = clockHours(state), c = state.campaign;
      return [
        'Hold the beach',
        frontHeldLine(state),
        `Nightfall in ${left(Math.max(0, 20 - h))}`,
      ];
    },
    medalsEarned(state) {
      const c = state.campaign, won = c.result === 'won';
      return [won, won && frontHeld(state) === c.front.length, won && state.stats.lost[PLAYER] < 120];
    },
  },
  {
    id: 'amiens', n: 5, title: 'The Black Day', place: 'Amiens, France', date: 'August 1918',
    nations: ['usa', 'germany'], allies: ['uk', 'france'], season: 'mud', start: 'east', startHour: 4.33,
    radius: 59, // a broad front: three times the usual battlefield
    pictures: ['assets/art/story-amiens.webp', 'assets/art/story-miller.webp', 'assets/art/story-sullivan.webp', 'assets/art/scene-amiens-victory.webp', 'assets/art/scene-amiens-defeat.webp'],
    // the opening scene: two American soldiers in the fog before zero hour
    opening: [
      { who: 'The Black Day — Amiens, August 1918', text: 'Early morning. A thick fog hangs over the battlefield. American infantry assemble between British troops on their left and French troops on their right. A British Mark V tank crawls forward beside them, its engine roaring and tracks grinding against the muddy ground.', img: 'assets/art/story-amiens.webp', wide: true, sound: 'tank', hold: 3 },
      { who: 'Miller', img: 'assets/art/story-miller.webp', text: 'British on our left, French on our right. Where does that leave us?' },
      { who: 'Sullivan', img: 'assets/art/story-sullivan.webp', text: 'In the middle of somebody else\'s war.' },
      { who: 'Miller', img: 'assets/art/story-miller.webp', text: 'At least we\'ve got a tank.' },
      { who: '', text: 'The enormous steel machine rattles past them.', img: 'assets/art/story-amiens.webp', wide: true, sound: 'tank' },
      { who: 'Sullivan', img: 'assets/art/story-sullivan.webp', text: 'Ever seen one of those things get stuck?' },
      { who: 'Miller', img: 'assets/art/story-miller.webp', text: 'No.', hold: 1.2 },
      { who: 'Sullivan', img: 'assets/art/story-sullivan.webp', text: 'Well, don\'t stand behind it.' },
      { who: '', text: 'The artillery barrage intensifies. British officers blow their whistles. The French infantry begin moving forward.', img: 'assets/art/story-amiens.webp', wide: true, sound: ['boom', 'whistle'] },
      { who: 'Miller', img: 'assets/art/story-miller.webp', text: 'You think the Germans know what\'s coming?' },
      { who: 'Sullivan', img: 'assets/art/story-sullivan.webp', text: 'They\'re about to.', hold: 1.6 },
      { who: '', text: 'The Americans rise and advance alongside the tank into the morning fog.', img: 'assets/art/story-amiens.webp', wide: true, hold: 2.5 },
    ],
    history: 'August 1918. Four years of war have taught the Allied armies how to win. Your American division holds the centre of a great line, with the British on one flank and the French on the other. At zero hour, in thick fog, more than two thousand guns open fire at once and the whole line goes forward behind the barrage - with you or without you. The German line is deep, three trench lines bristling with machine guns, and he will counter-attack whatever is taken. Break through and take his headquarters before the day is out.',
    objectives: ['Take the enemy headquarters before midnight.', 'Go forward with the British and French at zero hour.', 'Do not let the enemy take your headquarters.'],
    rules: ['You command the Americans in the centre. The British and French on your flanks are under their own command: at zero hour they attack whatever you do.', 'Zero hour comes after a short countdown. Be ready to go forward with them, or they will be fighting alone.', 'Tanks can be built at headquarters, at great cost: they crush wire and cross trenches, but may ditch or break down, and only carry so much ammunition.', 'The enemy defends in depth, and every few hours his reserves counter-attack what has been taken. A long summer day: the clock runs slower than in other battles.'],
    medals: ['The Black Day of the German army', 'By noon: the enemy headquarters taken before 12:00', 'Fewer than 800 men lost along the whole front, allies included'],
    debrief: {
      won: 'On 8 August 1918 the Allied armies advanced eight miles in a single day, and whole German units surrendered. General Ludendorff called it "the black day of the German army". It began the Hundred Days Offensive, and three months later the war was over.',
      lost: 'The German line held its depth until nightfall. In August 1918 it did not: the Allied attack at Amiens broke through in a single day. It was the beginning of the end of the war.',
    },
    setup(state) {
      const { map } = state, W = map.w, M = Math.floor(map.h / 2), d = teamDir(PLAYER), e = teamDir(ENEMY);
      const at = (x, y) => (x >= 0 && y >= 0 && x < W && y < map.h ? map.tiles[y * W + x] : null);
      const f = frontLine(map, PLAYER), ef = frontLine(map, ENEMY);
      const rows = []; for (let y = 0; y < map.h; y++) if (f[y] >= 0 && ef[y] >= 0) rows.push(y);
      const y0 = rows[0], y1 = rows[rows.length - 1], third = (y1 - y0) / 3;
      // the front in three sectors: the British on one flank, the Americans (you) in the centre, the French on the other
      const sector = (y) => (y < y0 + third ? 'uk' : y > y1 - third ? 'france' : 'usa');
      map.mirror = true; // shown mirrored left to right: the Allies attack from the lower left towards the upper right
      state.campaign.sectors = { y0, y1, a: Math.round(y0 + third), b: Math.round(y1 - third) };
      // ---- the Somme, between our sector and the French: four years of shelling have broken it into a chain of
      // swamps - pools of standing water (impassable, no trench or wire through them), muddy ground round them,
      // and causeways of firm ground between where men can cross
      {
        const yb = state.campaign.sectors.b;
        let seed = 818;
        const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
        let x = 0, mid = yb, pool = true, run = 3 + Math.floor(rnd() * 6);
        for (; x < W; x++) {
          if (--run <= 0) { pool = !pool; run = pool ? 3 + Math.floor(rnd() * 7) : 1 + Math.floor(rnd() * 3); }
          if (rnd() < 0.2) mid = Math.max(yb - 2, Math.min(yb + 2, mid + (rnd() < 0.5 ? -1 : 1))); // (it meanders)
          if (!pool) continue;
          const wide = 2 + Math.floor(rnd() * 3), top = mid - Math.floor(wide / 2);
          for (let y = top; y < top + wide; y++) {
            const t = at(x, y);
            if (!t || t.off) continue;
            Object.assign(t, { pond: 1, sea: 1, block: 1, trench: 0, owner: -1, origOwner: -1, wire: 0, origWire: -1, decor: null, crater: 0, ground: 0, mud: 1 });
          }
        }
        for (const t of map.tiles) if (!t.pond && !t.off) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = at(t.x + dx, t.y + dy); if (n && n.pond) { t.mud = 1; t.decor = null; break; } } // (its marshy banks)
        noSquares(map);
      }
      const trenchNear = (team, x0, yy) => { for (let r = 0; r <= 3; r++) for (const dy of [0, -1, 1, -2, 2]) for (const dx of [-r, r]) { const t = at(x0 + dx, yy + dy); if (t && t.trench && t.owner === team && !state.units.some((u) => Math.floor(u.x) === t.x && Math.floor(u.y) === t.y)) return t; } return null; };
      const put = (type, team, t, nation) => { if (!t) return null; const u = spawnUnit(state, type, team, t.x + 0.5, t.y + 0.5); u.inTrench = !!t.trench; if (nation && nation !== 'usa') { u.nation = nation; u.ally = true; } return u; };
      // ---- every sector garrisoned afresh, all along the broad front
      state.units = [];
      for (let y = y0 + 1; y <= y1 - 1; y += 3) {
        const n = sector(y);
        put('rifle', PLAYER, trenchNear(PLAYER, f[y], y), n);
        if ((y - y0) % 9 === 1) put('rifle', PLAYER, trenchNear(PLAYER, f[y] - d * 7, y), n); // support
        if ((y - y0) % 12 === 4) put('mg', PLAYER, trenchNear(PLAYER, f[y], y), n);
      }
      for (let y = y0 + 4; y <= y1 - 4; y += 9) { const t = at(f[y] - d * 9, y); if (t && !t.trench && !t.block) put('artillery', PLAYER, t, sector(y)); }
      // the enemy: riflemen along his whole front, machine guns in every line, batteries behind
      for (let y = y0 + 1; y <= y1 - 1; y += 4) put('rifle', ENEMY, trenchNear(ENEMY, ef[y], y));
      for (let y = y0 + 3; y <= y1 - 3; y += 8) put('mg', ENEMY, trenchNear(ENEMY, ef[y], y));
      for (const off of [7, 11]) for (let y = y0 + 6; y <= y1 - 6; y += 12) { const g = put('mg', ENEMY, trenchNear(ENEMY, ef[y] - e * off, y)); if (g) g.ai.role = 'garrison'; }
      for (let y = y0 + 8; y <= y1 - 8; y += 14) { const t = at(ef[y] - e * 9, y); if (t && !t.trench && !t.block) put('artillery', ENEMY, t); }
      // 1918: the tanks have crushed most of his wire
      let k = 0;
      for (const t of map.tiles) if (t.wire && t.origWire === ENEMY && k++ % 4) t.wire = 0;
      map.dirty = true;
      // his three lines (for the tracker), across the whole front
      const lineTiles = (off) => { const out = []; for (const y of rows) for (const dx of [-1, 0, 1]) { const x = ef[y] - e * off + dx, t = at(x, y); if (t && !t.off && t.trench && t.origOwner === ENEMY && !out.includes(y * W + x)) out.push(y * W + x); } return out; };
      state.campaign.lines = [lineTiles(0), lineTiles(7), lineTiles(11)];
      state.resources[PLAYER] = { men: 50, ammo: 700, supplies: 200 };
      state.playerIncome = 1.2;
      state.dayLength = DAY_LENGTH * 3; // one long summer day
      state.resources[ENEMY] = { men: 30, ammo: 500, supplies: 120 };
      const ai = state.ais[0];
      ai.level = { ...DIFFICULTY.medium, firstAttack: 3600, attackGap: [1200, 1500], income: 0.7 };
      ai.offensive = 3600;
      state.special = { tank: true }; // tanks can be built at headquarters in this battle
      map.hq[ENEMY].byLevel = true; // (the level's check ends it when his headquarters falls, after the picture of the moment)
      map.hq[PLAYER].byLevel = true; // (and ours: the defeat, after its picture)
      state.campaign.zero = 120; // zero hour, in seconds of battle time
      // ---- the British and French each have their own headquarters, in the middle of their sector, as far
      // behind their front as ours: their fresh squads come up from there (they count for nothing in the victory)
      const hqP = map.hq[PLAYER], depth = (f[hqP.y] - hqP.x) * d;
      hqP.allies = [];
      for (const [nation, y] of [['uk', Math.round((y0 + state.campaign.sectors.a) / 2)], ['france', Math.round((state.campaign.sectors.b + y1) / 2)]]) {
        const x0 = f[y] - d * depth;
        let best = null, bd = Infinity;
        for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
          const t = at(x0 + dx, y + dy);
          if (t && !t.off && t.trench && t.owner === PLAYER && !t.wire) { const dd = Math.hypot(dx, dy * 1.3); if (dd < bd) { bd = dd; best = t; } }
        }
        const t = best || at(x0, y);
        if (!t) continue;
        t.trench = 3; t.decor = null;
        for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const n = at(t.x + ax, t.y + ay); if (n) n.decor = null; }
        hqP.allies.push({ x: t.x, y: t.y, nation, label: nation === 'uk' ? 'British HQ' : 'French HQ' });
      }
      // after zero hour each ally attacks again every so often: fresh squads up from his HQ, and the whole sector charges
      state.campaign.waveAt = { uk: -1e9, france: -1e9 };
      state.campaign.nextWave = { uk: 120 + 110, france: 120 + 170 };
    },
    events: [
      { at: 4.36, run: (s) => pushMessage(s, 'Zero hour is coming. The British and French will go over the top at zero hour, whether we are ready or not.', 'side') },
      ...[8, 11, 14, 17, 20].map((at) => ({ at, run: (s) => {
        // a counter-attack on the ground we took most recently: the enemy-side-most trench we hold that was his
        const { map } = s;
        let best = null;
        for (const t of map.tiles) if (t.trench && t.origOwner === ENEMY && t.owner === PLAYER && (!best || (teamDir(ENEMY) < 0 ? t.x > best.x : t.x < best.x))) best = t;
        const units = reinforce(s, ENEMY, 3);
        if (best) { orderMove(s, units, best.x + 0.5, best.y + 0.5, 'charge'); pushMessage(s, 'German reserves are counter-attacking the trenches we have taken!', 'warn'); }
        else pushMessage(s, 'German reserves have come up into their line.', 'warn');
      } })),
    ],
    check(state) {
      const c = state.campaign;
      // zero hour: the allies' guns open on the German front line, and their infantry go over the top
      if (!c.wentOver && state.time >= c.zero) {
        c.wentOver = state.time;
        const ef = frontLine(state.map, ENEMY);
        for (const g of state.units.filter((u) => u.ally && u.type === 'artillery' && !u.dead)) { const y = Math.floor(g.y); if (ef[y] >= 0) orderBarrage(state, [g], ef[y] + 0.5, y + 0.5); }
        pushMessage(state, 'Zero hour! The British and French are going over the top!', 'good');
        state.events.push({ type: 'cheer' });
        if (c.waveAt) c.waveAt = { uk: state.time, france: state.time };
      }
      // every so often (each in turn) the British or the French attack again: two fresh squads come up from their
      // headquarters, and every squad of theirs that is not already fighting forward charges
      if (c.wentOver && c.nextWave) for (const n of ['uk', 'france']) {
        if (state.time < c.nextWave[n]) continue;
        c.nextWave[n] = state.time + 100 + Math.random() * 50;
        c.waveAt[n] = state.time;
        const hq = (state.map.hq[PLAYER].allies || []).find((q) => q.nation === n);
        const alive = state.units.filter((u) => u.ally && u.nation === n && !u.dead && u.type === 'rifle').length;
        if (hq && tileAt(state.map, hq.x, hq.y).owner === PLAYER && alive < 16) for (let k = 0; k < 2; k++) {
          const u = spawnUnit(state, 'rifle', PLAYER, hq.x + 0.5, hq.y + 0.5);
          u.nation = n; u.ally = true; u.inTrench = true;
        }
        for (const u of state.units) if (u.ally && u.nation === n) u.allyDone = false;
        pushMessage(state, n === 'uk' ? 'The British are attacking again!' : 'The French are attacking again!', 'side');
      }
      // in an attack the allies keep going: each squad from trench to trench of the enemy's in its own stretch of
      // the front, as far as his last line; between attacks they hold what they have taken
      if (c.wentOver && state.time - (c.allyTick || 0) > 2) {
        c.allyTick = state.time;
        const dir = teamDir(PLAYER), W = state.map.w;
        for (const u of state.units) {
          if (!u.ally || u.dead || u.type === 'artillery' || u.order || u.allyDone) continue;
          if (c.waveAt && state.time - (c.waveAt[u.nation] ?? -1e9) > 75) continue; // (the attack has spent itself)
          let best = null, bd = Infinity;
          for (let dy = -3; dy <= 3; dy++) for (let ax = 1; ax <= 90; ax++) {
            const t = state.map.tiles[(Math.floor(u.y) + dy) * W + Math.floor(u.x) + dir * ax];
            if (t && t.trench && t.owner === ENEMY) { const dd = ax + Math.abs(dy) * 0.8; if (dd < bd) { bd = dd; best = t; } }
          }
          if (best) orderMove(state, [u], best.x + 0.5, best.y + 0.5, 'charge');
          else u.allyDone = true;
        }
      }
      // his headquarters taken: the moment (a picture with the announcement, main.js), then the victory - the level
      // decides it (hq.byLevel), so the picture is seen before the battle ends
      const hqE = state.map.hq[ENEMY], inHq = tileAt(state.map, hqE.x, hqE.y).owner === PLAYER;
      // (held for HQ_HOLD seconds first: a German counter-attack retaking it in time saves him)
      if (c.wonAt === undefined) {
        if (inHq && c.hqAt === undefined) { c.hqAt = state.time; pushMessage(state, `The German headquarters is ours! Hold it for ${HQ_HOLD} seconds.`, 'good'); }
        else if (!inHq && c.hqAt !== undefined) { c.hqAt = undefined; pushMessage(state, 'The Germans have retaken their headquarters!', 'warn'); }
      }
      (state.hqHold || (state.hqHold = [null, null]))[PLAYER] = c.wonAt === undefined && c.hqAt !== undefined ? c.hqAt : null; // (the meter over it: render)
      if ((inHq && c.hqAt !== undefined && state.time - c.hqAt >= HQ_HOLD) || c.wonAt !== undefined) {
        if (c.wonAt === undefined) {
          c.wonAt = state.time; c.endHour = clockHours(state);
          c.scene = { at: state.time, img: 'assets/art/scene-amiens-victory.webp', who: 'Amiens, 8 August 1918', text: 'The German headquarters has fallen! The Stars and Stripes fly over the broken line, and whole German battalions are marching into captivity.' };
          pushMessage(state, 'The enemy headquarters has fallen!', 'good');
          state.events.push({ type: 'cheer' });
        }
        if (state.time - c.wonAt > 9) return { result: 'won', reason: 'The enemy headquarters has fallen.' };
        return null;
      }
      // defeat - our headquarters held by the enemy (HQ_HOLD seconds), or midnight: the moment pictured, then the
      // battle ends (the level decides it: map.hq[PLAYER].byLevel)
      if (c.lostAt === undefined) {
        const ours = state.map.hq[PLAYER], inOurs = tileAt(state.map, ours.x, ours.y).owner === ENEMY, meter = state.hqHold || (state.hqHold = [null, null]);
        if (inOurs && c.oursAt === undefined) { c.oursAt = state.time; pushMessage(state, `The enemy is in our headquarters! Retake it within ${HQ_HOLD} seconds!`, 'warn'); }
        else if (!inOurs && c.oursAt !== undefined) { c.oursAt = undefined; pushMessage(state, 'Our headquarters is ours again!', 'good'); }
        meter[ENEMY] = c.oursAt ?? null;
        const overrun = c.oursAt !== undefined && state.time - c.oursAt >= HQ_HOLD, out = clockHours(state) >= 24;
        if (overrun || out) {
          c.lostAt = state.time; meter[ENEMY] = null;
          c.lostReason = overrun ? 'Our headquarters has been overrun.' : 'Midnight came with the enemy headquarters still in his hands.';
          pushMessage(state, overrun ? 'Our headquarters has been overrun!' : 'The attack has failed!', 'loss');
          c.scene = { at: state.time, img: 'assets/art/scene-amiens-defeat.webp', who: 'Amiens, August 1918', text: overrun ? 'The Germans have broken into our lines. The wounded stream back through the ruins.' : 'Night falls on a failed attack. The wounded stream back through the burning ruins, and the German line still holds.' };
        }
      }
      if (c.lostAt !== undefined) return state.time - c.lostAt > 9 ? { result: 'lost', reason: c.lostReason } : null;
      return null;
    },
    tracker(state) {
      const h = clockHours(state), c = state.campaign;
      const names = ['Front line', 'Support line', 'Reserve line'];
      const zero = c.wentOver ? 'The British and French have gone over the top' : (() => { const t = Math.max(0, Math.ceil(c.zero - state.time)); return `Zero hour in ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; })();
      return [
        'Break through and take the enemy HQ',
        zero,
        ...c.lines.map((L2, k) => { const n = L2.filter((i) => state.map.tiles[i].owner === PLAYER).length; return `${names[k]}: ${n >= L2.length / 2 ? 'broken' : 'holding'} (${n} / ${L2.length} taken)`; }),
        `Midnight in ${left(Math.max(0, 24 - h))}`,
      ];
    },
    medalsEarned(state) {
      const c = state.campaign, won = c.result === 'won';
      return [won, won && c.endHour < 12, won && state.stats.lost[PLAYER] < 800]; // (allied losses are counted with ours)
    },
  },
  {
    // A Christmas special, after the battles (open from the start): three days in Flanders. Christmas Eve is a day of war (the enemy
    // commander attacks as in any battle); at midnight the truce begins and for Christmas Day no one on either side
    // can fight (state.truce: game.js) - the men go out with gifts, mingle, bury the dead and play football; at
    // midnight it ends and Boxing Day is war again. Held to the end of the third day, the level is won.
    id: 'truce', n: 0, special: true, title: 'The Christmas Truce', place: 'Ploegsteert, Flanders', date: 'Christmas 1914',
    nations: ['uk', 'germany'], season: 'winter', start: 'west', startHour: TRUCE_FROM_DAY2 ? 28.5 : 24, dayShift: 24, // (midnight on Christmas Eve: four hours of war before the truce at 04:00; its clock shows Christmas Day as day 1)
    works: 'light',
    pictures: ['assets/art/truce-dawn.webp', 'assets/art/truce-dawn-2.webp', 'assets/art/truce-eve.webp', 'assets/art/truce-morning.webp', 'assets/art/truce-meeting.webp', 'assets/art/truce-burial.webp', 'assets/art/truce-match.webp', 'assets/art/truce-ends.webp'],
    endArt: { won: 'assets/art/truce-won.webp', lost: 'assets/art/truce-lost.webp' }, // (the closing screens' backgrounds)
    opening: [
      { who: 'Flanders, Christmas 1914', text: 'Four months of war. Two lines of trenches run from the sea to Switzerland, and here, near Ploegsteert Wood, they lie a few hundred yards apart across the frozen beet fields.', img: 'assets/art/truce-dawn.webp', wide: true, hold: 3 },
      { who: '', text: 'At home they said it would all be over by Christmas. It is past midnight on Christmas Eve, and the Saxons opposite are still shooting.', img: 'assets/art/truce-dawn-2.webp', wide: true },
    ],
    history: 'December 1914. The war that was to be over by Christmas has dug two lines of trenches from the Channel to Switzerland. In Flanders, near Ploegsteert Wood, British battalions face the Saxons across a few hundred yards of frozen fields. Hold the line through Christmas night. Before dawn something will happen that no general ordered: for a day no one fights, and the men of both sides meet in no man\'s land with gifts, bury their dead and play football. On Boxing Day the war begins again.',
    objectives: ['Hold the line until midnight at the end of Boxing Day.', 'Do not let the enemy take your headquarters.', 'Do not lose more than half of your front line.'],
    rules: ['From midnight to 04:00 on Christmas night: war. The Saxons attack as usual.', 'From 04:00 on Christmas Day: a truce. No one on either side can fight; go out and meet them, bury the fallen (Bury) and play a match (Football).', 'Boxing Day: war again, from midnight.'],
    medals: ['Peace on earth: met the Saxons in no man\'s land', 'Buried the fallen and played a match', 'Held the line: no more than 4 front-line sections lost'],
    debrief: {
      won: 'You held the line through Christmas. In 1914 men all along the front did what your men did: on Christmas Day they met in no man\'s land, swapped cigarettes, buttons and plum puddings, buried their dead together and in places kicked a ball about on the frozen ground. In some sectors the peace lasted into the new year. The generals saw to it that it never happened again, and the war went on for four more Christmases.',
      lost: 'Your line broke. In 1914 it held through that Christmas, and on Christmas Day men of both sides met in no man\'s land, buried their dead together and exchanged gifts. It was never allowed to happen again.',
    },
    setup(state) {
      const map = state.map, d = teamDir(PLAYER), ours = frontLine(map, PLAYER), theirs = frontLine(map, ENEMY);
      state.keepFallen = true; // (the dead lie where they fall until they are buried)
      state.dayLength = DAY_LENGTH * 1.3; // (long enough days: Christmas Day has a lot in it)
      if (TRUCE_FROM_DAY2) { const L = levelById('truce'); state.campaign.fired = L.events.map((e, i) => (e.at < 28 ? i : -1)).filter((i) => i >= 0); } // (testing: the night's messages already past; the truce begins at once)
      // the fallen of the autumn's fighting, never brought in: out in no man's land, British and German
      let sd = 1225; const rnd = () => ((sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0) / 4294967296);
      for (let k = 0, n = 0; k < 200 && n < 14; k++) {
        const y = Math.floor(rnd() * map.h);
        if (ours[y] < 0 || theirs[y] < 0) continue;
        const x = ours[y] + 0.5 + (theirs[y] - ours[y]) * (0.25 + rnd() * 0.5), t = tileAt(map, x, y + 0.5);
        if (!t || t.wire || t.trench || t.block) continue;
        const uk = rnd() < 0.5;
        state.decals.push({ x, y: y + rnd(), team: uk ? PLAYER : ENEMY, nation: uk ? 'uk' : 'germany', t: 0, stay: true, autumn: true, v: Math.floor(rnd() * 3), dir: Math.floor(rnd() * 8) });
        n++;
      }
      state.campaign.front = frontTiles(state);
      state.campaign.ours = ours; state.campaign.theirs = theirs;
      void d;
    },
    events: [
      { at: 24.4, run: (s) => pushMessage(s, 'Lights are coming up along the German parapet: little Christmas trees, lit with candles.', 'side') },
      { at: 25.2, run: (s) => pushMessage(s, 'Across no man\'s land the Saxons are singing: "Stille Nacht, heilige Nacht..."', 'side') },
      { at: 26, run: (s) => { pushMessage(s, 'Our men answer with "The First Nowell". The Germans applaud, and call for more.', 'side'); s.events.push({ type: 'applause' }); } },
      { at: 27, run: (s) => pushMessage(s, 'A voice calls over the wire, in English: "You no shoot, we no shoot!"', 'side') },
      { at: 28, run: (s) => beginTruce(s) }, // (04:00)
      { at: 30.5, run: (s) => saxonsOut(s) }, // (06:30)
      { at: 44, run: (s) => recall(s) }, // (the flare: four hours to get back before the truce ends)
      { at: 48, run: (s) => endTruce(s) },
      { at: 60, run: (s) => pushMessage(s, 'Boxing Day, noon. Hold on until midnight.', 'side') },
    ],
    check(state) {
      const c = state.campaign, h = clockHours(state);
      if (state.truce) truceTick(state);
      if (frontHeld(state) < c.front.length / 2) return { result: 'lost', reason: 'More than half of your front line has fallen.' };
      if (h >= 72) return { result: 'won', reason: 'You held the line through Christmas.' };
      return null;
    },
    tracker(state) {
      const h = clockHours(state);
      const timer = h < 28 ? `The truce begins at 04:00: <b class="ob-timer">${left(28 - h)}</b>`
        : h < 48 ? (state.campaign.recalled ? `<span class="ob-truce">Back to the trenches.</span> The truce ends in <b class="ob-timer">${left(48 - h)}</b>` : `<span class="ob-truce">✦ Truce.</span> It ends at midnight: <b class="ob-timer">${left(48 - h)}</b>`)
        : `Hold until midnight: <b class="ob-timer">${left(Math.max(0, 72 - h))}</b>`;
      const c = state.campaign, n = (k) => (c.tasks || []).filter((q) => q.kind === k && q.done).length, of = (k) => (c.tasks || []).filter((q) => q.kind === k).length;
      const now = state.match ? `The match: Britain ${state.match.score[PLAYER]} - ${state.match.score[ENEMY]} Germany` // (whichever match it is)
        : state.truce && !c.recalled ? { meet: `Meet the Saxons: ${n('meet')} / ${of('meet')}`, bury: `Bury the fallen: ${n('bury')} / ${of('bury')}`, ball: 'The match: send a squad out to it' }[c.phase] : null;
      return [h < 28 ? 'Christmas night: hold the line' : h < 48 ? 'Christmas Day' : 'Boxing Day: hold the line', timer, ...(now ? [now] : []), frontHeldLine(state)];
    },
    markers(state) {
      const c = state.campaign;
      if (!state.truce || !c.tasks) return [];
      return c.tasks.filter((t) => !t.done && t.kind === c.phase && !(t.kind === 'ball' && state.match)).map((t) => ({ x: t.x, y: t.y, label: t.label, strong: true }));
    },
    medalsEarned(state) {
      const c = state.campaign, won = c.result === 'won';
      return [won && !!c.met, won && !!c.buried && !!c.played, won && c.front.length - frontHeld(state) <= 4];
    },
  },
];
export const levelById = (id) => LEVELS.find((l) => l.id === id);

/** The prologue: the tutorial, briefed like a campaign battle (it is played by tutorial.js). */
export const PROLOGUE = {
  id: 'prologue', title: 'Over the Top', place: 'The Somme, France', date: '1 July 1916', nations: ['uk', 'germany'],
  history: 'Before dawn on 1 July 1916, the first day of the Battle of the Somme. For a week the British guns have shelled the German line without pause, and the men in the trenches have been told that nothing could live through it. A young second lieutenant, Edward Lisle, finishes a letter to his mother while two of his men, Hale and Archer, wait beside him for the whistle. This is where you learn your trade: how to bombard, how to go over the top, and what a machine gun does to men in the open.',
  objectives: ['Follow the orders as they come.', 'Bring your battery to bear on the enemy trench.', 'Lead the company over the top and across no man\'s land.'],
  rules: ['The battle waits for your orders: take your time.', 'Highlighted buttons and markers show what to do next.', 'Some lessons of the Somme can only be learned the hard way.'],
};

/** A new battle for a campaign level. */
export function createLevelGame(id, opts = {}) {
  const L = levelById(id);
  const state = createGame({ seed: opts.seed ?? 1915 + L.n, season: L.season, nations: L.nations, start: L.start, difficulty: 'hard', aiTeams: opts.aiTeams, advance: L.advance, works: L.works, radius: L.radius });
  state.startHour = L.startHour;
  state.campaign = { id, fired: [], result: null, reason: '', difficulty: opts.difficulty || 'medium' };
  L.setup(state);
  makeDestructible(state); // (its buildings can be shelled to ruins, as on the battlefields)
  dressLevel(state, L.id); // (and the scenery of the skirmish fields where it suits the level)
  applyCampaignDifficulty(state, state.campaign.difficulty, L.designed || 'medium');
  return state;
}

/**
 * The campaign's difficulty. Medium is each battle as designed; Easy and Hard change it: the enemy commander fights
 * with that level's skill (reactions, marksmanship, routes, preparation, use of his guns, falling back - config.js
 * DIFFICULTY), his supply and stock are scaled, ours the other way, and his attacks come less or more often.
 */
const SKILL = ['think', 'aim', 'routes', 'double', 'rested', 'prep', 'counterBattery', 'concentrate', 'support', 'fallBack', 'repair'];
export const CAMPAIGN_DIFFICULTY = {
  easy: { name: 'Easy', note: 'The enemy is a green commander, short of men and supplies; you are better supplied.' },
  medium: { name: 'Medium', note: 'A steady enemy, fairly matched.' },
  hard: { name: 'Hard', note: 'The enemy is a veteran, well supplied, quick to attack and strong in numbers; you are short of everything.' },
};
const ORDER = ['easy', 'medium', 'hard'];
/**
 * The campaign's difficulty, step by step from the battle as designed (its 'designed' level: Medium unless it says
 * otherwise). Each step easier: the enemy's supply, stock and scripted waves x0.8, ours x1.2, his attacks 1.25x
 * further apart; each step harder the other way (x1.25, x0.85, x0.8). Away from the designed level his commander
 * also fights with that level's skill (reactions, marksmanship, routes, preparation, use of his guns, falling back).
 */
function applyCampaignDifficulty(state, d, base = 'medium') {
  const steps = ORDER.indexOf(d) - ORDER.indexOf(base);
  state.campaign.waveScale = 1;
  if (!steps || ORDER.indexOf(d) < 0) return;
  const foe = steps > 0 ? 1.25 ** steps : 0.8 ** -steps, us = steps > 0 ? 0.85 ** steps : 1.2 ** -steps, gap = steps > 0 ? 0.8 ** steps : 1.25 ** -steps;
  const skill = DIFFICULTY[d];
  for (const ai of state.ais) {
    const L = { ...(ai.level || DIFFICULTY.medium) };
    for (const k of SKILL) L[k] = skill[k];
    L.income = (L.income ?? 1) * foe;
    if (L.firstAttack) L.firstAttack *= gap;
    if (L.attackGap) L.attackGap = L.attackGap.map((g) => g * gap);
    ai.level = L;
    if (ai.offensive) ai.offensive *= gap;
    const r = state.resources[ai.team];
    for (const k of ['men', 'ammo', 'supplies']) r[k] = Math.round(r[k] * foe);
  }
  const r = state.resources[PLAYER];
  for (const k of ['men', 'ammo', 'supplies']) r[k] = Math.round(r[k] * us);
  state.playerIncome = (state.playerIncome ?? 1) * us;
  if (state.barrageLimit && state.barrageLimit[PLAYER]) state.barrageLimit[PLAYER] = Math.max(1, Math.round(state.barrageLimit[PLAYER] * us)); // (San Michele's rationed barrages)
  state.campaign.waveScale = foe; // (the scripted waves: reserves, boats, the River Clyde's men)
}
/** A scripted wave of the enemy's, scaled by the difficulty (at least one). */
const waveOf = (state, n, team = ENEMY) => (team === ENEMY ? Math.max(1, Math.round(n * ((state.campaign && state.campaign.waveScale) || 1))) : n);

/**
 * Run a campaign level: timed events, then its win / loss check. A result ends the battle (it sets
 * state.winner); the HQ falling or the army breaking end it too, through the ordinary rules.
 */
export function stepCampaign(state) {
  const c = state.campaign;
  if (!c || c.result) return;
  const L = levelById(c.id);
  if (state.winner >= 0) { // the ordinary rules ended it
    c.endHour = clockHours(state);
    c.result = state.winner === PLAYER ? 'won' : 'lost';
    c.reason = c.reason || (state.winner === PLAYER ? (tileAt(state.map, state.map.hq[ENEMY].x, state.map.hq[ENEMY].y).owner === PLAYER ? 'The enemy headquarters has fallen.' : 'The enemy is broken.') : 'Our headquarters has fallen.');
    return;
  }
  const h = clockHours(state);
  L.events.forEach((e, i) => { if (h >= e.at && !c.fired.includes(i)) { c.fired.push(i); e.run(state); } });
  if (L.markers) state.markers = L.markers(state);
  const r = L.check(state);
  if (r) { c.result = r.result; c.reason = r.reason; state.winner = r.result === 'won' ? PLAYER : ENEMY; }
}

// ------------------------------------------------------------------ progress (the browser keeps it)
const KEY = 'ww-campaign';
/** { unlocked: highest open level, medals: { id: best }, tutorial: prologue done }. */
export function loadProgress() {
  let p;
  try { p = JSON.parse(localStorage.getItem(KEY)); } catch {}
  p = p || { unlocked: 1, medals: {} };
  if (p.tutorial === undefined) p.tutorial = p.unlocked > 1 || Object.keys(p.medals).length > 0; // players from before the prologue keep their access
  return p;
}
/** The prologue (tutorial) is done: battle 1 opens. */
export function markTutorialDone() {
  const p = loadProgress();
  p.tutorial = true;
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch {}
}
/** Record a finished level: medals (best kept) and the next level unlocked on a win. */
export function recordResult(state) {
  const c = state.campaign, L = levelById(c.id), p = loadProgress();
  const medals = L.medalsEarned(state);
  const got = medals.filter(Boolean).length;
  p.medals[c.id] = Math.max(p.medals[c.id] || 0, got);
  if (c.result === 'won') { p.unlocked = Math.max(p.unlocked, L.n + 1); (p.done ||= {})[c.id] = true; } // (done: won at least once)
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch {}
  return medals;
}
