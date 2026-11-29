// The Christmas Truce, man to man: when a British and a Saxon squad meet in no man's land they break up into
// individual men (one-man units, u.solo) who mingle - wandering among each other, face to face, talking - and whom
// the player may select and move, British and German alike (u.pal: a Saxon at our orders), until the football
// match is over; then every man falls back into his own squad. DOM-free.
import { PLAYER, ENEMY, UNIT_TYPES } from './config.js';
import { spawnUnit, orderMove } from './game.js';

const R = Math.random;

/** Break a squad up into its men (the squad itself stays, hidden: u.split), each a unit of his own, about (x, y). */
export function splitSquad(state, u, x = u.x, y = u.y, spread = 0.7) {
  if (u.split || u.solo || u.dead || u.type !== 'rifle') return [];
  u.split = true; u.order = null; u.path = null; u.bury = null; u.mingle = null;
  const men = [];
  for (let i = 0; i < u.men; i++) {
    const a = (i / u.men) * Math.PI * 2 + R() * 0.6, r = spread * (0.3 + 0.7 * R());
    const v = spawnUnit(state, 'rifle', u.team, x + Math.cos(a) * r, y + Math.sin(a) * r);
    Object.assign(v, { men: 1, hp: UNIT_TYPES.rifle.hpPerMan, solo: true, fromSquad: u.id, nation: u.nation, xmasOut: u.xmasOut, visible: true, pal: u.team === ENEMY, inTrench: false });
    v.hx = u.hx; v.hy = u.hy;
    men.push(v);
  }
  return men;
}

/** A British squad meets a Saxon one: both break up, their men mixed together about the place between them. */
export function mingle(state, a, b) {
  const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
  const ours = splitSquad(state, a, x, y, 0.9), theirs = splitSquad(state, b, x, y, 0.9);
  // pair them off where we can: each man of ours beside one of theirs, face to face
  ours.forEach((o, i) => { const t = theirs[i]; if (!t) return; t.x = o.x + (R() - 0.5) * 0.3 + 0.28; t.y = o.y + (R() - 0.5) * 0.3; });
  for (const m of [...ours, ...theirs]) m.nextWander = state.time + 2 + R() * 5;
  return [...ours, ...theirs];
}

/** Every man back into his squad: the squad where its men are, the men gone. */
export function regroupAll(state) {
  const solos = state.units.filter((u) => u.solo);
  if (!solos.length) return;
  for (const sq of state.units.filter((u) => u.split)) {
    const mine = solos.filter((v) => v.fromSquad === sq.id && !v.dead);
    sq.split = false; sq.order = null; sq.path = null; sq.mingle = null;
    if (mine.length) { sq.x = mine.reduce((s, v) => s + v.x, 0) / mine.length; sq.y = mine.reduce((s, v) => s + v.y, 0) / mine.length; }
  }
  state.units = state.units.filter((u) => !u.solo);
}

/**
 * The men mingling: now and then a man left to himself (not ordered by the player lately, not burying, not playing)
 * goes over to one of the other side near him and stands with him, face to face; now and then one says something.
 */
export function wanderTick(state) {
  for (const u of state.units) {
    if (!u.solo || u.dead || u.match || u.bury || u.order || state.time < (u.nextWander || 0)) continue;
    if (state.time - (u.told ?? -1e9) < 20) { u.nextWander = state.time + 3; continue; } // (the player's orders stand a while)
    u.nextWander = state.time + 5 + R() * 7;
    const others = state.units.filter((v) => v.solo && !v.dead && !v.match && v.team !== u.team && Math.hypot(v.x - u.x, v.y - u.y) < 3);
    if (!others.length) continue;
    const o = others[Math.floor(R() * others.length)], a = R() * Math.PI * 2;
    orderMove(state, [u], o.x + Math.cos(a) * 0.32, o.y + Math.sin(a) * 0.32);
    if (R() < 0.35) state.events.push({ type: 'bark', id: u.id, kind: 'xmas', delay: 1.5 });
  }
}

/**
 * A match at (x, y): up to six of our men and six Saxons - the men nearest the place (squads nearby break up for it,
 * British and German) - walk out to the pitch; it kicks off when they are there (game.js kickOff).
 */
export function gatherForMatch(state, x, y, chosen = []) {
  if (state.match || state.pendingMatch) return false;
  const near = (team) => {
    let men = state.units.filter((u) => u.solo && !u.dead && u.team === team);
    if (men.length < 4) { // (break up the squad nearest the place for it)
      const sq = state.units.filter((u) => u.team === team && !u.dead && !u.split && !u.solo && u.type === 'rifle' && (team === PLAYER || u.xmasOut || Math.hypot(u.x - x, u.y - y) < 8))
        .sort((a, b) => (chosen.includes(b.id) - chosen.includes(a.id)) || Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
      if (sq) men = men.concat(splitSquad(state, sq));
    }
    return men.sort((a, b) => (chosen.includes(b.id) - chosen.includes(a.id)) || Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y)).slice(0, 6);
  };
  const brit = near(PLAYER), ger = near(ENEMY);
  if (brit.length < 2 || ger.length < 2) return false;
  const d = brit[0].x < ger[0].x ? 1 : -1;
  brit.forEach((u, i) => orderMove(state, [u], x - d * (0.8 + (i % 3) * 0.7), y + (Math.floor(i / 3) - 0.5) * 1.2 + (i % 3 - 1) * 0.5));
  ger.forEach((u, i) => orderMove(state, [u], x + d * (0.8 + (i % 3) * 0.7), y + (Math.floor(i / 3) - 0.5) * 1.2 + (i % 3 - 1) * 0.5));
  state.pendingMatch = { brit: brit.map((u) => u.id), ger: ger.map((u) => u.id), x, y, at: state.time };
  return true;
}
