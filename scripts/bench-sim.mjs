// Run with node scripts/bench-sim.mjs. Compare on the same Node version and
// machine. The digest checks game state at eight points independently of timing.
import { createHash } from 'node:crypto';

let seed = 1916;
Math.random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
Date.now = () => 0; // exclude the wall-clock save timestamp
const { createGame, spawnUnit, update, setNextId } = await import('../src/game.js');
const { serialize } = await import('../src/save.js');
const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

function battle(size) {
  seed = 1916;
  setNextId(1);
  const state = createGame({ aiTeams: [], deploy(s) {
    for (let i = 0; i < size; i++) {
      const team = i % 2, direction = team ? -1 : 1;
      const x = (team ? 35 : 33) - direction * Math.random() * 18;
      const y = 22 + Math.random() * 24;
      const u = spawnUnit(s, i % 13 < 2 ? 'mg' : 'rifle', team, x, y);
      if (i % 4 < 2) u.order = { kind: 'move', x: x + direction * 7, y };
    }
  } });
  const times = [], checks = [];
  for (let i = 0; i < 720; i++) {
    if (i % 40 === 0) {
      for (let k = 0; k < 8; k++) state.shells.push({ t: 0.01, x: 23 + Math.random() * 22, y: 23 + Math.random() * 22 });
    }
    const start = performance.now();
    update(state, 1 / 30);
    if (i >= 120) times.push(performance.now() - start);
    if (i % 90 === 89) checks.push(digest(serialize(state)));
    state.events.length = 0;
  }
  times.sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const percentile = (p) => times[Math.floor(p * times.length)].toFixed(3);
  return { units: size, survivors: state.units.length, digest: digest(checks.join()), meanMs: mean.toFixed(3), medianMs: percentile(0.5), p95Ms: percentile(0.95) };
}

console.table([32, 128, 400, 800].map(battle));
