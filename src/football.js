// Football in no man's land (the Christmas Truce): Britain against Germany, played by the men themselves (one-man
// units: truce.js). A keeper in each goal (two caps on the frozen ground), defenders and forwards keeping their
// places as the play moves; the man on the ball dribbles at goal, passes when he is closed down or a mate is
// better placed, and shoots from close in; the other side presses him and tackles; keepers save; a ball over the
// touchline is thrown back in, one behind the goal kicked out. DOM-free: the renderer draws state.match.
import { PLAYER, ENEMY } from './config.js';

const LEN = 10, WID = 5.2, MOUTH = 0.9; // the pitch (tiles, along x) and half the width of a goal
const RUN = 2.4, JOG = 1.4, DRIBBLE = 1.9, CONTROL = 0.28, MATCH = 100; // speeds (tiles a second), reach for the ball, length (game seconds)
let rnd = Math.random;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Kick off at (x, y): brit and ger are the men (units) of each side; each becomes a player until full time.
 * Our side defends the goal on the side its men come from.
 */
export function startMatch(state, brit, ger, x, y, random = Math.random) {
  rnd = random;
  const d = brit.reduce((s, u) => s + u.x, 0) / brit.length < x ? -1 : 1; // (the side of the pitch our goal is on)
  const players = [];
  for (const [men, team, back] of [[brit, PLAYER, d], [ger, ENEMY, -d]]) {
    men.forEach((u, i) => {
      // 0 the keeper; 1-2 defenders; the rest forwards (and a midfielder when there are enough)
      const role = i === 0 ? 'keeper' : i <= 2 ? 'back' : i === 3 && men.length > 4 ? 'mid' : 'fwd';
      const depth = { keeper: 0.47, back: 0.3, mid: 0.12, fwd: -0.06 }[role];
      const lane = role === 'keeper' ? 0 : role === 'back' ? (i === 1 ? -0.9 : 0.9) : role === 'mid' ? 0 : ((i % 2 ? -1 : 1) * (0.5 + 0.4 * Math.floor((i - 3) / 2)));
      players.push({ id: u.id, team, nation: u.nation || state.nations[team], role, hx: x + back * LEN * depth, hy: y + lane * WID * 0.32, x: u.x, y: u.y, roll: 0, kick: 0, cool: 0, face: [-back, 0], back });
      u.match = true; u.order = null; u.path = null; u.bury = null;
    });
  }
  state.match = { x, y, d, t: 0, dur: MATCH, score: [0, 0], players, ball: { x, y, z: 0, vx: 0, vy: 0, vz: 0 }, owner: null, restart: { at: 1.5, team: rnd() < 0.5 ? PLAYER : ENEMY, x, y }, think: 0 };
}

const goalX = (m, team) => m.x + (team === PLAYER ? m.d : -m.d) * LEN / 2; // the goal line a team defends
const attackDir = (m, team) => (team === PLAYER ? -m.d : m.d); // the way a team attacks, along x

function kick(m, p, tx, ty, power, lift = 0) {
  const b = m.ball, a = Math.atan2(ty - b.y, tx - b.x);
  b.vx = Math.cos(a) * power; b.vy = Math.sin(a) * power; b.vz = lift;
  m.owner = null; p.kick = 0.4; p.cool = 0.45; p.face = [Math.cos(a), Math.sin(a)];
  m.lastTouch = p.team;
}

export function updateMatch(state, dt) {
  const m = state.match;
  if (!m) return;
  m.t += dt;
  const b = m.ball, ps = m.players;
  for (const p of ps) { p.cool = Math.max(0, p.cool - dt); p.kick = Math.max(0, p.kick - dt); }
  // a restart (kick-off, throw-in, goal kick): the ball waits where it is to be taken, the taker walks up to it
  if (m.restart) {
    const r = m.restart;
    b.x = r.x; b.y = r.y; b.z = 0; b.vx = b.vy = b.vz = 0; m.owner = null;
    r.at -= dt;
    const taker = ps.filter((p) => p.team === r.team && (r.keeper ? p.role === 'keeper' : p.role !== 'keeper')).sort((p, q) => dist(p, r) - dist(q, r))[0];
    if (taker) { step(taker, r.x - attackDir(m, r.team) * 0.2, r.y, RUN, dt); if (r.at <= 0 && dist(taker, r) < 0.35) { m.restart = null; m.owner = taker; taker.cool = 0.3; } }
    for (const p of ps) if (p !== taker) step(p, p.hx, p.hy, JOG, dt);
    return;
  }
  // the ball: carried by the man on it, or rolling, bouncing and slowing on the frozen ground
  if (m.owner) {
    const o = m.owner, [fx, fy] = o.face;
    b.x = o.x + fx * 0.2; b.y = o.y + fy * 0.2; b.z = 0; b.vx = b.vy = b.vz = 0;
  } else {
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; b.vz -= 9 * dt;
    if (b.z <= 0) { b.z = 0; b.vz = b.vz < -0.8 ? -b.vz * 0.4 : 0; }
    const f = Math.exp(-(b.z > 0 ? 0.25 : 1.3) * dt); b.vx *= f; b.vy *= f;
  }
  // out of play: over the touchline (a throw-in), over a goal line (a goal, or a goal kick / corner)
  if (Math.abs(b.y - m.y) > WID / 2) { m.restart = { at: 1.2, team: m.lastTouch === PLAYER ? ENEMY : PLAYER, x: b.x, y: m.y + Math.sign(b.y - m.y) * WID / 2 }; return; }
  for (const team of [PLAYER, ENEMY]) {
    const gx = goalX(m, team), past = (b.x - gx) * (team === PLAYER ? m.d : -m.d);
    if (past < 0) continue;
    if (Math.abs(b.y - m.y) < MOUTH && b.z < 0.5) { // a goal
      const scorer = team === PLAYER ? ENEMY : PLAYER;
      m.score[scorer]++;
      state.events.push({ type: 'goal', team: scorer, score: [...m.score] });
      m.restart = { at: 2.5, team, x: m.x, y: m.y };
    } else m.restart = { at: 1.4, team, keeper: true, x: gx - (team === PLAYER ? m.d : -m.d) * 0.6, y: m.y }; // (a goal kick: the keeper takes it)
    return;
  }
  // first touch: a loose ball low enough, a man near it (a keeper takes the ball cleanly more often; a hard ball runs off a man's foot sometimes)
  if (!m.owner && b.z < 0.4) {
    const sp = Math.hypot(b.vx, b.vy);
    const p = ps.filter((q) => q.cool <= 0 && dist(q, b) < CONTROL + (q.role === 'keeper' ? 0.12 : 0)).sort((q, r) => dist(q, b) - dist(r, b))[0];
    if (p && (sp < 3.5 || rnd() < (p.role === 'keeper' ? 0.5 : 0.45))) { m.owner = p; m.lastTouch = p.team; b.vx = b.vy = 0; p.cool = 0.15; } // (a hard shot beats the keeper more often than not)
    else if (p) { b.vx *= -0.35; b.vy = b.vy * 0.5 + (rnd() - 0.5) * 2; p.cool = 0.4; m.lastTouch = p.team; } // (it bounces off him)
  }
  // tackles: a man of the other side close to the man on the ball may win it
  if (m.owner) {
    const o = m.owner;
    for (const p of ps) if (p.team !== o.team && p.cool <= 0 && dist(p, o) < 0.36 && rnd() < dt * (p.role === 'keeper' ? 3 : 1.6)) {
      m.owner = null; o.cool = 0.7; p.cool = 0.2; m.lastTouch = p.team;
      const a = rnd() * Math.PI * 2; b.vx = Math.cos(a) * 1.6; b.vy = Math.sin(a) * 1.6;
      state.events.push({ type: 'kick', x: b.x, y: b.y });
      break;
    }
  }
  // the man on the ball decides (a few times a second): shoot, pass, or dribble on
  m.think -= dt;
  if (m.owner && m.think <= 0) {
    m.think = 0.3;
    const o = m.owner, ad = attackDir(m, o.team), gx = goalX(m, o.team === PLAYER ? ENEMY : PLAYER);
    const toGoal = Math.hypot(gx - o.x, m.y - o.y);
    const press = ps.filter((p) => p.team !== o.team && dist(p, o) < 0.9);
    const mates = ps.filter((p) => p.team === o.team && p !== o && p.role !== 'keeper');
    const open = (p) => !ps.some((q) => q.team !== o.team && dist(q, p) < 0.6);
    const ahead = mates.filter((p) => (p.x - o.x) * ad > 0.3 && open(p)).sort((p, q) => Math.hypot(gx - p.x, m.y - p.y) - Math.hypot(gx - q.x, m.y - q.y))[0];
    if (o.role === 'keeper') { // a keeper with the ball clears it upfield, to a mate if one is free
      const t = mates.filter(open).sort((p, q) => (q.x - p.x) * ad - (p.x - q.x) * ad)[0] || { x: o.x + ad * 4, y: m.y };
      kick(m, o, t.x, t.y, Math.min(6, Math.hypot(t.x - o.x, t.y - o.y) * 1.3 + 0.8), 1.6);
      state.events.push({ type: 'kick', x: b.x, y: b.y });
    } else if (toGoal < 4.6 && rnd() < 0.85) { // a shot, at a corner of the goal (now and then wide)
      const ty = m.y + (rnd() < 0.5 ? -1 : 1) * MOUTH * (0.25 + rnd() * 0.85);
      kick(m, o, gx + ad * 0.5, ty, 5 + rnd() * 2, rnd() < 0.3 ? 1.6 : 0.3);
      state.events.push({ type: 'kick', x: b.x, y: b.y });
    } else if ((press.length && rnd() < 0.75) || (ahead && rnd() < 0.3)) { // a pass, to the mate best placed (ahead and free, or any free one)
      const t = ahead || mates.filter(open).sort((p, q) => dist(p, o) - dist(q, o))[0] || mates[0];
      if (t) {
        const lead = 0.35, tx = t.x + ad * lead, ty = t.y, dd = Math.hypot(tx - o.x, ty - o.y);
        kick(m, o, tx + (rnd() - 0.5) * 0.3, ty + (rnd() - 0.5) * 0.3, dd * 1.3 + 0.7, dd > 3 ? 1.2 : 0.1);
        state.events.push({ type: 'kick', x: b.x, y: b.y });
      }
    }
  }
  // the men: each side's nearest to a loose ball (or to the man on it) goes for it, a second covers; the rest keep
  // their places, the whole team pushed up when it has the ball and drawn across towards it
  const has = m.owner ? m.owner.team : null;
  for (const team of [PLAYER, ENEMY]) {
    const mine = ps.filter((p) => p.team === team), ad = attackDir(m, team);
    const chase = mine.filter((p) => p.role !== 'keeper' && p !== m.owner).sort((p, q) => dist(p, b) - dist(q, b));
    for (const p of mine) {
      if (p === m.owner) { // dribbling: at the goal, round whoever is in the way
        const gx = goalX(m, team === PLAYER ? ENEMY : PLAYER);
        let tx = gx, ty = m.y + (p.y - m.y) * 0.5;
        const block = ps.find((q) => q.team !== team && (q.x - p.x) * ad > 0 && (q.x - p.x) * ad < 1 && Math.abs(q.y - p.y) < 0.5);
        if (block) ty = p.y + (p.y >= block.y ? 1 : -1) * 1.2;
        step(p, tx, ty, DRIBBLE, dt);
        continue;
      }
      let tx, ty, sp = JOG;
      if (p.role === 'keeper') { // on his line, between the ball and the goal; off it to a ball loose close by
        tx = goalX(m, team) + ad * 0.25; ty = m.y + Math.max(-MOUTH * 0.6, Math.min(MOUTH * 0.6, (b.y - m.y) * 0.5));
        if (!m.owner && dist(p, b) < 1.3 && (b.x - goalX(m, team)) * ad < 1.6) { tx = b.x; ty = b.y; sp = RUN; }
      } else if (has !== team && (p === chase[0] || (p === chase[1] && has !== null))) { tx = b.x; ty = b.y; sp = RUN; } // pressing, or racing for a loose ball
      else {
        const push = has === team ? 1.6 : has === null ? 0.6 : -0.8;
        tx = p.hx + ad * push + (b.x - m.x) * 0.35; ty = p.hy + (b.y - m.y) * 0.35;
        if (has === team) sp = 1.8; // (making himself available)
      }
      step(p, tx, ty, sp, dt);
    }
  }
  if (m.t >= m.dur && (!m.owner || m.t >= m.dur + 6)) endMatch(state); // (full time when the ball is next loose, or a few seconds on at the latest)
}

function step(p, tx, ty, sp, dt) {
  const dx = tx - p.x, dy = ty - p.y, dd = Math.hypot(dx, dy);
  const s = Math.min(dd, sp * dt * (p.kick > 0 ? 0.3 : 1));
  if (dd > 0.03) { p.x += (dx / dd) * s; p.y += (dy / dd) * s; p.roll += s; p.face = [dx / dd, dy / dd]; }
  p.moving = s / Math.max(dt, 1e-6) > 0.35;
}

/** Full time (or the truce ends): the men where they finished, the result announced. */
export function endMatch(state) {
  const m = state.match;
  if (!m) return null;
  state.match = null;
  for (const p of m.players) {
    const u = state.units.find((q) => q.id === p.id);
    if (u) { u.match = false; u.x = p.x; u.y = p.y; u.order = null; u.path = null; u.told = -1e9; }
  }
  state.events.push({ type: 'fulltime', score: m.score });
  state.matches = (state.matches || 0) + 1;
  return m.score;
}

/** Where the scoreboard stands: beside the pitch, halfway along its far touchline. */
export function boardSpot(m) { return { x: m.x, y: m.y - WID / 2 - 0.9 }; }

/** The pitch's goals: [{ team, x, y0, y1 }] (for drawing the caps). */
export function goals(m) { return [PLAYER, ENEMY].map((team) => ({ team, x: goalX(m, team), y0: m.y - MOUTH, y1: m.y + MOUTH })); }
