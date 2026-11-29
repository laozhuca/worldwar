// Football in no man's land (the Christmas Truce): a match between one of our squads and a German one, played for
// real - every man runs, the nearest to the ball goes for it, the rest keep their places, and a kick sends the ball
// at the other side's goal (two caps on the frozen ground). DOM-free: the renderer draws state.match.
import { PLAYER, ENEMY } from './config.js';
import { teamDir } from './map.js';

const LEN = 7, WID = 3.6, MOUTH = 0.62; // the pitch (tiles, along x) and half the width of a goal
const RUN = 2.3, JOG = 1.4, REACH = 0.24, MATCH = 75; // speeds (tiles a second), how near to kick, length (game seconds)
let rnd = Math.random;

/** Start a match at (x, y) between our squad a and their squad b: the squads become players until full time. */
export function startMatch(state, a, b, x, y, random = Math.random) {
  rnd = random;
  const d = teamDir(PLAYER); // (we defend the goal on our side of the pitch)
  const players = [];
  for (const [u, side] of [[a, PLAYER], [b, ENEMY]]) {
    const n = Math.max(2, Math.min(6, u.men)), back = side === PLAYER ? -d : d;
    for (let i = 0; i < n; i++) {
      // a keeper in front of his goal, the rest in two lines
      const keeper = i === 0, line = keeper ? 0.45 : i <= Math.ceil((n - 1) / 2) ? 0.28 : 0.1;
      const across = keeper ? 0 : ((i % 3) - 1) * 1.1 + (i > 3 ? 0.55 : 0);
      const hx = x + back * LEN * line, hy = y + across;
      players.push({ team: side, nation: u.nation || state.nations[side], keeper, hx, hy, x: hx, y: hy, roll: 0, kick: 0, cool: 0, face: [-back, 0] });
    }
    u.match = true; u.order = null; u.path = null;
  }
  state.match = { x, y, d, t: 0, dur: MATCH, a: a.id, b: b.id, score: [0, 0], players, ball: { x, y, z: 0, vx: 0, vy: 0, vz: 0 }, kickoff: 1.2, last: null };
}

const goalX = (m, team) => m.x + (team === PLAYER ? -m.d : m.d) * LEN / 2; // the goal a team defends

export function updateMatch(state, dt) {
  const m = state.match;
  if (!m) return;
  m.t += dt;
  const ball = m.ball;
  // the ball: rolls, bounces, slows on the frozen ground; kept on the pitch
  if (m.kickoff > 0) { m.kickoff -= dt; ball.x = m.x; ball.y = m.y; ball.z = 0; ball.vx = ball.vy = ball.vz = 0; }
  else {
    ball.x += ball.vx * dt; ball.y += ball.vy * dt; ball.z += ball.vz * dt; ball.vz -= 9 * dt;
    if (ball.z <= 0) { ball.z = 0; ball.vz = ball.vz < -0.8 ? -ball.vz * 0.45 : 0; }
    const f = Math.exp(-(ball.z > 0 ? 0.25 : 1.1) * dt); ball.vx *= f; ball.vy *= f;
    if (Math.abs(ball.y - m.y) > WID / 2) { ball.y = m.y + Math.sign(ball.y - m.y) * WID / 2; ball.vy = -ball.vy * 0.5; }
    for (const team of [PLAYER, ENEMY]) {
      const gx = goalX(m, team), past = (ball.x - gx) * (team === PLAYER ? -m.d : m.d);
      if (past < 0) continue;
      if (Math.abs(ball.y - m.y) < MOUTH && ball.z < 0.45) { // a goal
        const scorer = team === PLAYER ? ENEMY : PLAYER;
        m.score[scorer]++;
        state.events.push({ type: 'goal', team: scorer, score: [...m.score] });
        m.kickoff = 2; m.last = null;
      } else { ball.x = gx - (team === PLAYER ? -m.d : m.d) * 0.05; ball.vx = -ball.vx * 0.4; } // off the goal line: back into play
    }
  }
  // the men: for each side the one nearest the ball goes for it; the others keep their places, drawn towards it
  for (const team of [PLAYER, ENEMY]) {
    const mine = m.players.filter((p) => p.team === team);
    let chaser = null, cd = Infinity;
    for (const p of mine) { const dd = Math.hypot(p.x - ball.x, p.y - ball.y) + (p.keeper ? 1.5 : 0); if (dd < cd) { cd = dd; chaser = p; } }
    for (const p of mine) {
      p.cool = Math.max(0, p.cool - dt); p.kick = Math.max(0, p.kick - dt);
      let tx, ty, sp = JOG;
      if (p.keeper) { tx = p.hx; ty = m.y + Math.max(-MOUTH, Math.min(MOUTH, (ball.y - m.y) * 0.7)); if (Math.hypot(ball.x - p.x, ball.y - p.y) < 1) { tx = ball.x; ty = ball.y; sp = RUN; } }
      else if (p === chaser && m.kickoff <= 0) { tx = ball.x; ty = ball.y; sp = RUN; }
      else { tx = p.hx + (ball.x - m.x) * 0.45; ty = p.hy + (ball.y - m.y) * 0.3; }
      const dx = tx - p.x, dy = ty - p.y, dd = Math.hypot(dx, dy);
      const step = Math.min(dd, sp * dt * (p.kick > 0 ? 0.3 : 1));
      if (dd > 0.02) { p.x += (dx / dd) * step; p.y += (dy / dd) * step; p.roll += step; p.face = [dx / dd, dy / dd]; p.moving = step / dt > 0.3; }
      else p.moving = false;
      // a kick: at the other side's goal, more or less
      if (m.kickoff <= 0 && p.cool <= 0 && ball.z < 0.5 && Math.hypot(ball.x - p.x, ball.y - p.y) < REACH) {
        const gx = goalX(m, team === PLAYER ? ENEMY : PLAYER), gy = m.y + (rnd() - 0.5) * MOUTH * 1.6;
        const a = Math.atan2(gy - ball.y, gx - ball.x) + (rnd() - 0.5) * (p.keeper ? 0.9 : 0.55), pow = (p.keeper ? 5 : 3.2) + rnd() * 2.2;
        ball.vx = Math.cos(a) * pow; ball.vy = Math.sin(a) * pow; ball.vz = rnd() < 0.3 ? 2 + rnd() * 2 : 0.4;
        p.kick = 0.4; p.cool = 0.7; p.face = [Math.cos(a), Math.sin(a)]; m.last = team;
        state.events.push({ type: 'kick', x: ball.x, y: ball.y });
      }
    }
  }
  if (m.t >= m.dur) endMatch(state);
}

/** Full time (or the truce ends): the squads come back where they played, and the result is announced. */
export function endMatch(state) {
  const m = state.match;
  if (!m) return null;
  state.match = null;
  for (const id of [m.a, m.b]) {
    const u = state.units.find((q) => q.id === id);
    if (!u) continue;
    u.match = false;
    const mine = m.players.filter((p) => p.team === u.team);
    if (mine.length) { u.x = mine.reduce((s, p) => s + p.x, 0) / mine.length; u.y = mine.reduce((s, p) => s + p.y, 0) / mine.length; }
  }
  state.events.push({ type: 'fulltime', score: m.score });
  state.matches = (state.matches || 0) + 1;
  return m.score;
}

/** The pitch's goals: [{ team, x, y0, y1 }] (for drawing the caps). */
export function goals(m) { return [PLAYER, ENEMY].map((team) => ({ team, x: goalX(m, team), y0: m.y - MOUTH, y1: m.y + MOUTH })); }
