import { createGame, update, pushMessage } from './game.js';
import { Renderer, iso } from './render.js';
import { UI } from './ui.js';
import { Voices } from './voice.js';
import { BATTLE_MUSIC, TRUCE_MUSIC } from './audio.js';
import { serialize, deserialize, describe } from './save.js';
import { ModelView } from './model-view.js';
import { createTutorialGame, runTutorial } from './tutorial.js';
import { LEVELS, PROLOGUE, levelById, createLevelGame, CAMPAIGN_DIFFICULTY, stepCampaign, loadProgress, recordResult, markTutorialDone, clockHours, dayTime } from './campaign.js';
import { Sound } from './audio.js';
import { PLAYER, ENEMY, NATIONS } from './config.js';
import { AI_VERSION } from './ai.js';
import { hourOf } from './atmosphere.js';
import { BATTLEFIELDS, battlefieldOf, createBattlefieldGame, buildBattlefieldMap, useGeometry, FIELD_SEED } from './battlefields.js';

// An element by id, or a detached stand-in, so one missing element (an old cached page) cannot stop the rest of the wiring.
const byId = (id) => document.getElementById(id) || document.createElement('div');

const STEP = 1 / 30;

const app = {
  state: createGame(),
  paused: true,
  speed: 1,
  helpOpen: true,
  season: 'winter',
  battlefield: (() => { try { const k = localStorage.getItem('ww-field'); return BATTLEFIELDS.some((b) => b.id === k) ? k : 'flanders'; } catch { return 'flanders'; } })(),
  nations: ['uk', 'germany'],
  side: 'entente', // 'entente' | 'central' | 'random'
  start: 'west', // 'west' | 'east' | 'random'
  difficulty: (() => { try { return localStorage.getItem('ww-diff') || 'medium'; } catch { return 'medium'; } })(),
  overlayOpen() { return !document.getElementById('overlay').classList.contains('hidden'); },
  togglePause() {
    this.paused = !this.paused;
    document.getElementById('btn-pause').textContent = this.paused ? '▶' : '❚❚';
  },
  started: false, // a battle is under way (begun from New game or loaded)
  /** F1 / ?: the instructions over the battle, or back to the battle. */
  toggleHelp() {
    if (this.overlayOpen()) { if (this.started && this.state.winner < 0) resumeBattle(); return; }
    showPanel('help-panel', 'game');
  },
};

const canvas = document.getElementById('view');
const renderer = new Renderer(canvas);
const sound = new Sound();
const voices = new Voices();
voices.sound = sound;
voices.loadRecordings();
renderer.voices = voices;
const ui = new UI(app, renderer, sound, voices);
let artKeys = {};
const portraitOf = (n) => (artKeys[`soldier-${n}`] ? `assets/art/soldier-${n}.png` : `assets/soldiers/${n}/portrait.png`);
renderer.portraitOf = portraitOf;
// the start screen first: until it is ready nothing else is downloaded (bootDone)
let booted; const bootDone = new Promise((r) => { booted = r; });
renderer.texLoading = bootDone.then(() => renderer.loadTextures()); // (the ground's textures: after the start screen)
function useArmies(state) {
  renderer.nations = state.nations;
  const [a, b] = state.nations.map((n) => NATIONS[n].name);
  document.getElementById('matchup').textContent = `${a} vs ${b}`;
}
useArmies(app.state);
// Preload the selected field's season instead of the placeholder game's winter art.
bootDone.then(() => {
  renderer.loadImpact(app.state.map);
  renderer.loadProps(battlefieldOf(app.battlefield).season);
  voices.prepare(app.state.nations[PLAYER]);
  renderer.loadArmies(app.state.nations);
});
const ofSide = (side) => Object.keys(NATIONS).filter((k) => NATIONS[k].alliance === side && !NATIONS[k].campaign);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
/** Nations to play with: the chosen ones, or a fresh random draw of side and nations. */
function chosenNations() {
  if (app.side !== 'random') return [...app.nations];
  const side = Math.random() < 0.5 ? 'entente' : 'central';
  return [pick(ofSide(side)), pick(ofSide(side === 'entente' ? 'central' : 'entente'))];
}
/** Tell the player which army they lead (once per battle, when it starts). */
/**
 * The Christmas Truce's moments (campaign.js, football.js): a man in no man's land saying something (a speech bubble
 * and his voice), a goal, full time, a burial done. True when the event was one of them.
 */
/**
 * The Christmas Truce's background sounds: the cold night's wind over the snow (from dusk to dawn), the murmur of the
 * men watching while a match is played, and the spades while the dead are being buried near the camera.
 */
let coldNight = null, matchCrowd = null;
function truceSounds(s) {
  const L = s.campaign && levelById(s.campaign.id), on = L && L.id === 'truce' && app.started && !app.paused && s.winner < 0;
  const h = on ? clockHours(s) % 24 : 12, night = on && (h >= 17 || h < 7.5);
  sound.setPlaylist(L && L.id === 'truce' && app.started && s.truce ? TRUCE_MUSIC : BATTLE_MUSIC); // (Christmas Day: its own music)
  if (night && !coldNight) coldNight = sound.ambience('assets/story/cold-night.mp3', 0.8);
  else if (!night && coldNight) { coldNight.stop(3); coldNight = null; }
  const match = on && !!s.match;
  if (match && !matchCrowd) matchCrowd = sound.ambience('assets/story/match-crowd.mp3', 0.75);
  else if (!match && matchCrowd) { matchCrowd.stop(2); matchCrowd = null; }
  if (on && s.truce) {
    const c = renderer.screenToMap(renderer.vw / 2, renderer.vh / 2), R = 16 / renderer.cam.zoom;
    const digger = s.units.find((u) => u.burying && !u.dead && Math.hypot(u.x - c.x, u.y - c.y) < R);
    if (digger) sound.play('spade', Math.max(0.2, 1 - Math.hypot(digger.x - c.x, digger.y - c.y) / R));
  }
}
function truceEvent(s, ev) {
  if (ev.type === 'bark') {
    const u = s.units.find((q) => q.id === ev.id);
    if (u && !u.dead && u.visible !== false) { const say = () => app.state === s && voices.bark(u, u.nation || s.nations[u.team], ev.kind || 'xmas', true); if (ev.delay) setTimeout(say, ev.delay * 1000); else say(); }
    return true;
  }
  if (ev.type === 'goal') {
    pushMessage(s, `${ev.team === PLAYER ? 'Goal for the British!' : 'Goal for the Saxons!'} ${NATIONS[s.nations[PLAYER]].name} ${ev.score[PLAYER]}, ${NATIONS[s.nations[1 - PLAYER]].name} ${ev.score[1 - PLAYER]}.`, ev.team === PLAYER ? 'good' : 'side');
    sound.play('goal', 1);
    return true;
  }
  if (ev.type === 'fulltime') {
    const [us, them] = [ev.score[PLAYER], ev.score[1 - PLAYER]];
    pushMessage(s, `Full time: ${NATIONS[s.nations[PLAYER]].name} ${us}, ${NATIONS[s.nations[1 - PLAYER]].name} ${them}. ${us > them ? 'The Saxons shake hands all round.' : us < them ? 'The Saxons cheer, and hand round the schnapps.' : 'A draw: honour satisfied on both sides.'}`, 'good');
    return true;
  }
  if (ev.type === 'buried') { if (ev.team === PLAYER) pushMessage(s, 'The fallen are buried, British and German side by side, under crosses of ration-box wood.', 'good'); return true; }
  if (ev.type === 'kick') { const c = renderer.screenToMap(renderer.vw / 2, renderer.vh / 2); sound.play('kick', Math.max(0, 1 - Math.hypot(ev.x - c.x, ev.y - c.y) / (28 / renderer.cam.zoom))); return true; }
  return false;
}
/**
 * At the start of a battle (skirmish or campaign), on a device with no mouse: a note that the game is best with a
 * mouse and keyboard. The battle waits while it is up; "Don't show this again" keeps it away for good.
 */
function inputTip() {
  const el = document.getElementById('input-tip');
  let never = false; try { never = localStorage.getItem('ww-input-tip') === 'off'; } catch {}
  if (!el || never || matchMedia('(any-pointer: fine)').matches) return; // (a mouse is there: nothing to say)
  setTimeout(() => { // (once the battle has been set going: it then waits for the note)
    if (!app.started) return;
    app.paused = true;
    el.classList.remove('hidden');
    document.getElementById('input-tip-ok').onclick = () => {
      if (document.getElementById('input-tip-never').checked) { try { localStorage.setItem('ww-input-tip', 'off'); } catch {} }
      el.classList.add('hidden');
      app.paused = false;
    };
  }, 0);
}
function announce(state) {
  if (state.messages.some((m) => m.kind === 'side')) return;
  inputTip();
  // a new battle: the trumpet sounds (the samples load with the battle, so wait for them briefly)
  const quiet = state.campaign && levelById(state.campaign.id) && levelById(state.campaign.id).quiet; // (no trumpet on Christmas Eve)
  if (sound.sampleLoad && !quiet) Promise.race([sound.sampleLoad, new Promise((r) => setTimeout(r, 3000))]).then(() => sound.play('trumpet', 1));
  pushMessage(state, `You command the army of ${NATIONS[state.nations[0]].name}, starting at ${state.battlefield ? `Point ${state.start === 'east' ? 'B' : 'A'}` : state.start === 'east' ? 'the lower right' : 'the upper left'}, against ${NATIONS[state.nations[1]].name}.`, 'side');
}
/** The New Campaign screen: our army on the left, the enemy on the right, cycled with the arrows. */
const ALLIANCE = { entente: 'Entente', central: 'Central Powers' };
let fixedSide = 'entente'; // the side shown while "Random side" is off
function renderSetup() {
  const random = app.side === 'random';
  if (!random) fixedSide = app.side;
  const mySide = random ? null : app.side, foeSide = mySide === 'entente' ? 'central' : 'entente';
  if (!random) {
    if (NATIONS[app.nations[0]].alliance !== mySide) app.nations[0] = ofSide(mySide)[0];
    if (NATIONS[app.nations[1]].alliance !== foeSide) app.nations[1] = ofSide(foeSide)[0];
  }
  const show = (slot, side) => {
    const key = slot ? 'foe' : 'mine', n = app.nations[slot];
    const ribbon = document.getElementById('ribbon-' + key);
    ribbon.textContent = random ? '?' : ALLIANCE[side];
    ribbon.className = 'ribbon ' + (random ? 'unknown' : side);
    document.getElementById('plate-' + key).textContent = random ? 'Drawn at random' : NATIONS[n].name;
    const img = document.getElementById('fig-' + key);
    if (!random && img.getAttribute('src') !== portraitOf(n)) img.setAttribute('src', portraitOf(n));
    showModel(key, random ? null : n);
    document.getElementById('army-' + key).classList.toggle('random', random);
  };
  show(0, mySide); show(1, foeSide);
  document.getElementById('btn-random-side').classList.toggle('active', random);
  document.getElementById('btn-swap').disabled = random;
}
const nationButtons = renderSetup;
// 3D soldiers (assets/models/<nation>.glb) in place of the pictures where a model exists; they turn
// while the pointer is over them. Without WebGL2 or a model, the picture stays.
let modelList = {}, started3d = false;
const viewers = {};
fetch('assets/models/manifest.json').then((r) => r.json()).then((m) => { modelList = m; renderSetup(); }).catch(() => {});
function showModel(key, nation) {
  if (!started3d) { bootDone.then(() => { started3d = true; showModel(key, nation); }); return; } // (not before the start screen is ready)
  const box = document.getElementById('fig-' + key).parentElement;
  const file = nation && modelList[nation];
  if (!file) { box.classList.remove('has-model'); return; }
  try {
    if (!viewers[key]) { viewers[key] = new ModelView(document.getElementById('model-' + key)); if (key.endsWith('foe')) viewers[key].rest = viewers[key].yaw = 0.45; viewers[key].auto = true; } // the two face each other; every soldier turns slowly on its own (faster under the mouse)
  } catch { return; }
  viewers[key].show('assets/models/' + file).then((ok) => { if (ok) box.classList.add('has-model'); else if (!modelList[nation]) box.classList.remove('has-model'); });
}
/** An arrow beside a soldier: the next / previous nation of that side; one of its soldiers answers. */
document.querySelectorAll('[data-cycle]').forEach((b) => b.addEventListener('click', () => {
  if (app.side === 'random') return;
  const slot = +b.dataset.cycle, side = slot ? (app.side === 'entente' ? 'central' : 'entente') : app.side;
  const list = ofSide(side), i = list.indexOf(app.nations[slot]);
  app.nations[slot] = list[(i + +b.dataset.d + list.length) % list.length];
  renderSetup();
  sound.init(); voices.speakFor(app.nations[slot]);
}));
byId('btn-swap').addEventListener('click', () => {
  if (app.side === 'random') return;
  app.side = app.side === 'entente' ? 'central' : 'entente';
  app.nations = [app.nations[1], app.nations[0]];
  renderSetup();
  sound.init(); voices.speakFor(app.nations[0]);
});
// difficulty: remembered between visits
const DIFF_NOTE = { easy: 'A green commander: poor shots, slow to react, careless with wire and his guns.', medium: 'A seasoned commander: prepares his attacks, hunts your guns, falls back and repairs.', hard: 'A veteran: well supplied, quick, accurate - concentrated fire and relentless attacks.' };
const showDiff = () => { document.querySelectorAll('[data-diff]').forEach((x) => x.classList.toggle('active', x.dataset.diff === app.difficulty)); const n = document.getElementById('diff-note'); if (n) { n.textContent = DIFF_NOTE[app.difficulty] || ''; n.className = 'diff-note d-' + app.difficulty; } };
document.querySelectorAll('[data-diff]').forEach((b) => b.addEventListener('click', () => {
  app.difficulty = b.dataset.diff;
  try { localStorage.setItem('ww-diff', app.difficulty); } catch {}
  showDiff();
}));
showDiff();
byId('btn-random-side').addEventListener('click', () => { app.side = app.side === 'random' ? fixedSide : 'random'; renderSetup(); });
const chosenStart = () => (app.start === 'random' ? (Math.random() < 0.5 ? 'west' : 'east') : app.start);
document.querySelectorAll('[data-start]').forEach((b) => b.addEventListener('click', () => {
  app.start = b.dataset.start;
  document.querySelectorAll('[data-start]').forEach((x) => x.classList.toggle('active', x === b));
  renderSetup();
}));
nationButtons();
fetch('assets/art/manifest.json').then((r) => r.json()).then((m) => { artKeys = m; nationButtons(); }).catch(() => {});
ui.centerOnFront();
window.addEventListener('resize', () => renderer.resize());
// the map has its own area between the top bar and the command panel: follow its size as they change
if (window.ResizeObserver) new ResizeObserver(() => { renderer.resize(); renderer.clampCam(); }).observe(canvas);
window.worldwar = { app, renderer, ui, sound };
// interface sounds: a soft tick for every button pressed (and a unit card), a low knock for one that is greyed
// out (a disabled button gets no events of its own: it is found under the pointer)
document.addEventListener('pointerdown', (e) => {
  if (e.button > 0) return;
  const hit = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.tagName === 'BUTTON' || el.classList.contains('ucard'));
  if (!hit || hit.closest('.hidden')) return;
  sound.init();
  sound.ui(hit.disabled ? 'blocked' : 'click');
}, true);
// no browser right-click menu anywhere in the game, and no page zoom on phones (double-tap or pinch outside
// the map; the map's own pinch zoom is handled in ui.js)
window.addEventListener('contextmenu', (e) => e.preventDefault());
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault()); // iOS Safari
let lastTouchEnd = 0;
document.addEventListener('touchend', (e) => { const now = Date.now(); if (now - lastTouchEnd < 320 && !e.target.closest('#view')) e.preventDefault(); lastTouchEnd = now; }, { passive: false });
document.addEventListener('dblclick', (e) => { if (!e.target.closest('#view')) e.preventDefault(); }); // handy for debugging in the console

// ---- the battlefield: ten fields, each with a preview drawn from the map itself
const FIELD_COL = { grass: [96, 104, 62], snow: [222, 226, 230], scree: [170, 166, 154], wheat: [196, 166, 92], sand: [206, 186, 140], mud: [78, 64, 48], earth: [112, 96, 74] };
function drawFieldPreview(cv, bf) {
  const map = buildBattlefieldMap(bf, app.fieldSeed ?? FIELD_SEED, PLAYER), extra = map._extra;
  const W = cv.width = 400, H = cv.height = 236, g = cv.getContext('2d');
  const sw = bf.A * 64, sh = bf.B * 32, k = Math.min((W - 8) / sw, (H - 8) / sh), ox = W / 2, oy = H / 2, R = map.r, M = bf.mirror ? -1 : 1;
  const snow = bf.season === 'winter' ? 0.85 : bf.season === 'thaw' ? 0.45 : 0;
  const at = (x, y) => [ox + M * (x - y) * 32 * k, oy + (x + y - 2 * R) * 16 * k];
  g.clearRect(0, 0, W, H);
  for (const t of map.tiles) {
    if (t.off) continue;
    const [px, py] = at(t.x + 0.5, t.y + 0.5);
    let c = t.ground === 2 ? FIELD_COL.snow : t.ground === 3 ? FIELD_COL.scree : t.ground === 4 ? FIELD_COL.wheat : t.ground === 5 ? FIELD_COL.sand : t.ground === 1 ? FIELD_COL.grass : t.mud ? FIELD_COL.mud : FIELD_COL.earth;
    if (t.hard && t.ground !== 1) c = [168, 164, 150];
    if (snow && t.ground !== 1 && !t.pond) c = c.map((v, i) => v + (FIELD_COL.snow[i] - v) * snow * (t.mud ? 0.6 : 1));
    if (t.crater) c = c.map((v) => v * 0.8);
    if (t.road) c = t.road === 2 ? [128, 100, 66] : t.road === 3 ? [70, 66, 62] : t.road === 4 ? [104, 100, 94] : [150, 128, 96];
    if (t.sea) c = map.frozen && !t.block ? [200, 212, 220] : t.pond ? (map.frozen ? [150, 168, 182] : map.waterTint || [70, 60, 44]) : [56, 98, 118];
    else if (t.pond) c = [196, 208, 216];
    if (t.rock) c = t.knoll ? [44, 62, 44] : [120, 116, 108];
    if (t.decor === 'birch' || t.decor === 'palm') c = [74, 96, 46]; else if (t.decor === 'hedge') c = [56, 78, 40]; else if (t.decor === 'tree' || t.decor === 'stump') c = c.map((v) => v * 0.7);
    if (t.wire) c = [60, 52, 46];
    if (t.trench) c = t.owner === PLAYER ? [228, 204, 120] : [214, 96, 80];
    g.fillStyle = `rgb(${c.map(Math.round).join(',')})`;
    g.fillRect(px - 32 * k, py - 16 * k, 64 * k + 0.6, 32 * k + 0.6);
  }
  g.fillStyle = '#2a2420';
  for (const b of extra.buildings) { const [px, py] = at(b.x, b.y); g.fillRect(px - 3, py - 3, 6, 6); }
  for (const o of extra.objectives) { const [px, py] = at(o.x, o.y); g.strokeStyle = '#7fd3ff'; g.lineWidth = 1.5; g.beginPath(); g.arc(px, py, 4, 0, Math.PI * 2); g.stroke(); }
  g.strokeStyle = 'rgba(240,200,120,0.6)'; g.lineWidth = 1; g.strokeRect(ox - sw * k / 2 + 0.5, oy - sh * k / 2 + 0.5, sw * k - 1, sh * k - 1);
  // keep the picture, and where the two headquarters stand on it (A: the west one, B: the east)
  const base = document.createElement('canvas'); base.width = W; base.height = H; base.getContext('2d').drawImage(cv, 0, 0);
  cv._base = base;
  cv._hq = { west: at(map.hq[PLAYER].x + 0.5, map.hq[PLAYER].y + 0.5), east: at(map.hq[ENEMY].x + 0.5, map.hq[ENEMY].y + 0.5) };
}
/**
 * The headquarters on a preview: markers lettered A and B; the one the player would start at (hovered,
 * else chosen; both for random) ringed and pulsing.
 */
function drawStartMarks(cv, lit) {
  if (!cv._base) return;
  const g = cv.getContext('2d'), t = performance.now() / 1000;
  g.clearRect(0, 0, cv.width, cv.height); g.drawImage(cv._base, 0, 0);
  // A in blue, B in violet: neither is used anywhere else on the preview (gold and red are the two armies' trenches)
  for (const [key, letter, col] of [['west', 'A', [64, 156, 255]], ['east', 'B', [196, 96, 255]]]) {
    const [x, y] = cv._hq[key], on = lit === key || lit === 'random', c = col.join(',');
    if (on) {
      const p = (t * 1.2) % 1;
      g.strokeStyle = `rgba(${c},${0.95 * (1 - p)})`; g.lineWidth = 3;
      g.beginPath(); g.arc(x, y, 11 + p * 18, 0, Math.PI * 2); g.stroke();
    }
    const r = on ? 10 : 8;
    g.fillStyle = 'rgba(0,0,0,0.45)'; g.beginPath(); g.arc(x + 1, y + 1.5, r + 2, 0, Math.PI * 2); g.fill(); // (a drop shadow, to lift it off any ground)
    g.fillStyle = `rgb(${c})`; g.strokeStyle = '#ffffff'; g.lineWidth = on ? 2.5 : 1.8;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = '#ffffff'; g.font = `bold ${on ? 13 : 11}px Georgia, serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(letter, x, y + 0.5);
  }
}
let previewsDrawn = false, hoverStart = null, marksRaf = 0;
const fieldIndex = () => Math.max(0, BATTLEFIELDS.findIndex((b) => b.id === app.battlefield));
function chooseField(i) {
  const n = BATTLEFIELDS.length, bf = BATTLEFIELDS[((i % n) + n) % n];
  app.battlefield = bf.id;
  try { localStorage.setItem('ww-field', bf.id); } catch {}
  renderFields();
}
/** Keep the chosen battlefield's card in the middle of the carousel. */
function placeCarousel() {
  const view = document.getElementById('field-view'), track = document.getElementById('field-btns');
  if (!view || !track) return;
  const card = track.children[fieldIndex()];
  if (!card) return;
  track.style.transform = `translateX(${view.clientWidth / 2 - (card.offsetLeft + card.offsetWidth / 2)}px)`;
}
/** The headquarters marks on the middle card, pulsing while the New Game screen is open. */
function animateMarks() {
  cancelAnimationFrame(marksRaf);
  const panel = document.getElementById('setup-panel');
  const tick = () => {
    if (!panel || panel.classList.contains('hidden')) return;
    const box = document.getElementById('field-btns');
    for (const [i, b] of [...box.children].entries()) drawStartMarks(b.querySelector('canvas'), i === fieldIndex() ? hoverStart || app.start : null);
    marksRaf = requestAnimationFrame(tick);
  };
  tick();
}
function renderFields() {
  const box = document.getElementById('field-btns');
  if (!box) return;
  if (!box.children.length) {
    BATTLEFIELDS.forEach((bf, i) => {
      const b = document.createElement('button');
      b.dataset.field = bf.id;
      b.innerHTML = `<canvas></canvas><span class="f-name">${bf.name}</span><small>${bf.format}</small>`;
      b.addEventListener('click', () => chooseField(i));
      box.appendChild(b);
    });
    byId('field-prev').addEventListener('click', () => chooseField(fieldIndex() - 1));
    byId('field-next').addEventListener('click', () => chooseField(fieldIndex() + 1));
    // a swipe on a touch screen, and the arrow keys
    let sx = null;
    const view = byId('field-view');
    view.addEventListener('pointerdown', (e) => { sx = e.clientX; });
    view.addEventListener('pointerup', (e) => { if (sx !== null && Math.abs(e.clientX - sx) > 40) chooseField(fieldIndex() + (e.clientX < sx ? 1 : -1)); sx = null; });
    window.addEventListener('keydown', (e) => {
      if (byId('setup-panel').classList.contains('hidden') || !(e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
      e.preventDefault(); chooseField(fieldIndex() + (e.key === 'ArrowRight' ? 1 : -1));
    });
    window.addEventListener('resize', placeCarousel);
  }
  if (!previewsDrawn) {
    previewsDrawn = true;
    try { for (const b of box.children) drawFieldPreview(b.querySelector('canvas'), battlefieldOf(b.dataset.field)); } finally { useGeometry(app.state.map); } // (building a preview moves the map geometry: put the battle's back)
  }
  const bf = battlefieldOf(app.battlefield), idx = fieldIndex();
  [...box.children].forEach((b, i) => { b.classList.toggle('active', i === idx); b.classList.toggle('near', Math.abs(i - idx) === 1); });
  byId('field-count').textContent = `${idx + 1} / ${BATTLEFIELDS.length}`;
  const W = bf.weather, wx = [W.rainy ? (W.rainy > 0.6 ? 'heavy rain' : 'showers') : '', W.snowy ? (W.snowy > 0.8 ? 'drifting snow' : 'snow') : '', W.dusty ? 'dust storms' : '', W.windK > 1.5 ? 'strong wind' : W.windK > 1.05 ? 'brisk wind' : ''].filter(Boolean).join(', ') || 'dry, light wind';
  const info = document.getElementById('field-info');
  if (info) {
    info.innerHTML = `<div><b>${bf.name}</b> <i>${bf.place} · ${bf.format} · ${wx}</i></div><span>${bf.about}</span><em>${bf.features.join(' · ')}</em>`;
    info.title = `${bf.name}: ${bf.place} · ${bf.format} · ${wx}\n${bf.about}\n${bf.features.join(' · ')}`; // (any line cut short, in full)
  }
  requestAnimationFrame(placeCarousel);
  animateMarks();
}
// the starting position: headquarters A or B (marked on the map), or drawn at random; hovering a choice
// shows where it is
document.querySelectorAll('[data-start]').forEach((b) => {
  b.addEventListener('mouseenter', () => { hoverStart = b.dataset.start; });
  b.addEventListener('mouseleave', () => { hoverStart = null; });
  b.addEventListener('focus', () => { hoverStart = b.dataset.start; });
  b.addEventListener('blur', () => { hoverStart = null; });
});
byId('btn-start').addEventListener('click', async () => {
  sound.init();
  voices.prepare();
  sound.startMusic();
  const sameNations = app.side !== 'random' && app.state.nations.join() === app.nations.join();
  const sameStart = app.start !== 'random' && app.state.start === app.start;
  if (app.state.time >= 1 || app.state.battlefield !== app.battlefield || app.state.fieldSeed !== app.fieldSeed || !sameNations || !sameStart || app.state.difficulty !== app.difficulty) {
    app.state = createBattlefieldGame(app.battlefield, { seed: app.fieldSeed, nations: chosenNations(), start: chosenStart(), difficulty: app.difficulty });
    useArmies(app.state);
    renderer.groundDrawn = false;
    ui.selected.clear();
    ui.setMode(null);
    ui.centerOnFront();
    endShown = false;
    lastSave = 0;
  }
  await loadBattle(app.state);
  app.started = true;
  announce(app.state);
  resumeBattle();
});
byId('btn-restart').addEventListener('click', async () => {
  app.state = createBattlefieldGame(app.state.battlefield || app.battlefield, { seed: Math.floor(Math.random() * 1e6), nations: chosenNations(), start: chosenStart(), difficulty: app.state.difficulty || app.difficulty });
  useArmies(app.state);
  ui.selected.clear();
  ui.setMode(null);
  renderer.groundDrawn = false;
  ui.centerOnFront();
  endShown = false;
  lastSave = 0;
  await loadBattle(app.state);
  announce(app.state);
  app.started = true;
  resumeBattle();
});
const FILM = ['', 'sepia(0.55) contrast(1.08) saturate(0.85)', 'grayscale(1) contrast(1.15)'];
let film = 0;
// the top bar's height (it may wrap on a narrow screen): what sits under it follows (--top-h)
{ const tb = document.getElementById('topbar'), set = () => document.documentElement.style.setProperty('--top-h', tb.offsetHeight + 'px');
  if (window.ResizeObserver) new ResizeObserver(set).observe(tb); window.addEventListener('resize', set); set(); }
// the campaign tracker folds to its heading at a tap (on a phone it takes much of the screen)
byId('objectives').addEventListener('click', (e) => e.currentTarget.classList.toggle('folded'));
byId('btn-pause').addEventListener('click', () => app.togglePause());
byId('btn-help').addEventListener('click', () => app.toggleHelp());
// ---- the game menu: the switches that used to sit along the top bar, and the way back to the main menu
const gm = document.getElementById('game-menu');
let fpsLimit = 0;
try {
  const saved = +localStorage.getItem('ww-fps');
  if (saved === 30 || saved === 60) fpsLimit = saved;
} catch {}
const statsPanel = byId('performance-stats');
let statsStart = 0, frames = 0, simMs = 0, drawMs = 0;
let gmWasPaused = false;
const setFilm = (i) => { film = i; document.getElementById('stage').style.filter = FILM[film]; paintGameMenu(); }; // (the canvas with the grading over it)
const setSpeed = (v) => { app.speed = v; paintGameMenu(); };
const menuMute = document.getElementById('m-music'); // the mute switch on the main menu (the same state as the game menu's)
// the voices follow the levels: none at nothing, and silent (speech too) while everything is muted
const syncVoices = () => {
  voices.on = sound.voiceVol > 0.01; voices.enabled = !sound.muted;
  if (sound.muted || !voices.on) { if (voices.synth) voices.synth.cancel(); voices.stopClip(); }
};
const showMute = () => { if (menuMute) { menuMute.textContent = sound.muted ? '🔇 Muted' : '🔊 Mute'; menuMute.title = sound.muted ? 'Sound off: click to hear it again' : 'Mute all sound'; menuMute.classList.toggle('off', sound.muted); } paintGameMenu(); };
const toggleMute = () => { sound.init(); sound.startMusic(); sound.setMuted(!sound.muted); syncVoices(); showMute(); };
const setLevel = (kind, v) => { sound.init(); sound.startMusic(); sound.setVolume(kind, v); syncVoices(); paintGameMenu(); };
function paintGameMenu() {
  if (!gm) return;
  const sp = document.getElementById('gm-speed'); sp.value = app.speed; document.getElementById('gm-speed-v').textContent = `${app.speed}×`;
  sp.style.setProperty('--fill', `${((app.speed - 0.5) / 2.5) * 100}%`);
  gm.querySelectorAll('[data-film]').forEach((b) => b.classList.toggle('active', +b.dataset.film === film));
  gm.querySelectorAll('[data-gfx]').forEach((b) => b.classList.toggle('active', b.dataset.gfx === renderer.quality));
  gm.querySelectorAll('[data-fps]').forEach((b) => b.classList.toggle('active', +b.dataset.fps === fpsLimit));
  const stats = byId('gm-stats');
  stats.textContent = statsPanel.hidden ? 'Off' : 'On';
  stats.classList.toggle('off', statsPanel.hidden);
  // the preview of the battlefield in the chosen look
  const pv = document.getElementById('gm-preview'); if (pv) pv.style.filter = FILM[film] || 'none';
  for (const el of gm.querySelectorAll('.gm-vol')) { const v = sound[el.dataset.vol + 'Vol']; el.value = v; el.style.setProperty('--fill', `${v * 100}%`); el.nextElementSibling.textContent = `${Math.round(v * 100)}%`; el.classList.toggle('muted', sound.muted); }
  const mb = document.getElementById('gm-mute'); mb.textContent = sound.muted ? 'On' : 'Off'; mb.classList.toggle('off', !sound.muted);
  const wb = document.getElementById('gm-weather'), won = renderer.atmo.weatherOn; wb.textContent = won ? 'On' : 'Off'; wb.classList.toggle('off', !won);
  const sb = document.getElementById('gm-shadows'), son = renderer.shadowsOn; sb.textContent = son ? 'On' : 'Off'; sb.classList.toggle('off', !son);
  const L = app.state.campaign && levelById(app.state.campaign.id);
  document.getElementById('gm-sub').textContent = app.state.tutorial ? 'Tutorial' : L ? `${levelTag(L)} · ${L.title}` : app.state.battlefield ? battlefieldOf(app.state.battlefield).name : '';
}
/** In a battle the title and ☰ open the game menu (the battle waits while it is open); elsewhere, the main menu. */
/** The film look's preview: a piece of the battlefield as it is on screen now (the middle of the view), framed. */
function snapPreview() {
  const pv = document.getElementById('gm-preview'); if (!pv) return;
  const g = pv.getContext('2d'), W = canvas.width, H = canvas.height;
  const k = Math.min(W * 0.7 / pv.width, H * 0.7 / pv.height); // (most of the view, so the trenches and men are in it)
  const sw = pv.width * k, sh = pv.height * k;
  try { g.drawImage(canvas, (W - sw) / 2, (H - sh) / 2 - H * 0.04, sw, sh, 0, 0, pv.width, pv.height); } catch { /* (nothing drawn yet) */ }
}
function openGameMenu() {
  if (!app.started || app.state.winner >= 0 || app.overlayOpen()) { showPanel('menu-panel'); return; }
  gmWasPaused = app.paused;
  if (!app.paused) app.togglePause();
  snapPreview();
  paintGameMenu();
  gm.classList.remove('hidden');
}
/** Back to the game menu from a screen it opened: the battle still waiting, as it was when the menu first opened. */
function reopenGameMenu() {
  document.getElementById('overlay').classList.add('hidden');
  for (const p of PANELS) document.getElementById(p).classList.add('hidden');
  if (!app.paused) app.togglePause();
  paintGameMenu();
  gm.classList.remove('hidden');
}
function closeGameMenu(resume = true) {
  if (gm.classList.contains('hidden')) return;
  gm.classList.add('hidden');
  if (resume && !gmWasPaused && app.paused) app.togglePause();
}
byId('gm-speed').addEventListener('input', (e) => setSpeed(+e.target.value)); // (a slider: half speed to three times)
gm.querySelectorAll('[data-film]').forEach((b) => b.addEventListener('click', () => setFilm(+b.dataset.film)));
gm.querySelectorAll('[data-gfx]').forEach((b) => b.addEventListener('click', () => { renderer.setQuality(b.dataset.gfx); renderer.clampCam(); paintGameMenu(); })); // (graphics quality)
gm.querySelectorAll('[data-fps]').forEach((b) => b.addEventListener('click', () => {
  fpsLimit = +b.dataset.fps;
  try { localStorage.setItem('ww-fps', fpsLimit); } catch {}
  paintGameMenu();
}));
byId('gm-stats').addEventListener('click', () => {
  statsPanel.hidden = !statsPanel.hidden;
  statsStart = 0;
  paintGameMenu();
});
gm.querySelectorAll('.gm-vol').forEach((el) => el.addEventListener('input', () => setLevel(el.dataset.vol, +el.value)));
byId('gm-mute').addEventListener('click', toggleMute);
// the weather drawn or not (rain, snow, dust, mist): the player's choice, remembered
byId('gm-shadows').addEventListener('click', () => { renderer.shadowsOn = !renderer.shadowsOn; try { localStorage.setItem('ww-shadows', renderer.shadowsOn ? 'on' : 'off'); } catch {} paintGameMenu(); });
byId('gm-weather').addEventListener('click', () => { const A = renderer.atmo; A.weatherOn = !A.weatherOn; try { localStorage.setItem('ww-weather', A.weatherOn ? 'on' : 'off'); } catch {} paintGameMenu(); });
byId('m-music').addEventListener('click', toggleMute);
byId('gm-resume').addEventListener('click', () => closeGameMenu());
// (a screen opened from the game menu comes back to it: its Back, or saving, returns to the menu over the battle)
byId('gm-save').addEventListener('click', () => { closeGameMenu(false); openSlots('gamemenu', 'save'); });
byId('gm-load').addEventListener('click', () => { closeGameMenu(false); openSlots('gamemenu', 'load'); });
byId('gm-help').addEventListener('click', () => { closeGameMenu(false); showPanel('help-panel', 'gamemenu'); });
byId('gm-main').addEventListener('click', () => {
  closeGameMenu(false);
  if (app.started && app.state.winner < 0) saveGame('auto'); // (the battle stays: "Resume battle" on the main menu, or Continue)
  showPanel('menu-panel');
});
gm.addEventListener('click', (e) => { if (e.target === gm) closeGameMenu(); }); // (a click outside the card)
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !gm.classList.contains('hidden')) { e.preventDefault(); e.stopPropagation(); closeGameMenu(); } }, true);
syncVoices(); showMute();

let endShown = false;
function showEnd(state) {
  endShown = true;
  if (state.campaign) { clearSave(); app.started = false; showDebrief(state); return; }
  clearSave(); // a finished battle can't be continued
  const won = state.winner === PLAYER;
  document.getElementById('end-title').textContent = won ? 'Victory' : 'Defeat';
  const mins = Math.floor(state.time / 60), secs = Math.floor(state.time % 60);
  document.getElementById('end-text').textContent =
    (won ? 'The enemy line has broken. ' : 'Our line has broken. ') +
    `Time in the line: ${mins}m ${secs}s. Our casualties: ${state.stats.lost[0]} men. Enemy casualties: ${state.stats.lost[1]} men.`;
  app.started = false;
  showPanel('end-panel', 'menu');
  sound.playEnding(won ? 'victory' : 'defeat');
  // the result is shown over a painting for the player's side: triumph, or a helmet left in the mud
  const side = NATIONS[state.nations[PLAYER]] ? NATIONS[state.nations[PLAYER]].alliance : 'entente';
  const scene = document.getElementById('end-scene');
  scene.classList.toggle('hidden', !won);
  document.getElementById('overlay').classList.add('result', `${won ? 'victory' : 'defeat'}-${side}`);
  // the painting is set here too, so a cached stylesheet from an older version can't leave it blank
  // victory: the winning side's painting; defeat: the poppy field, for either side
  document.getElementById('overlay').style.backgroundImage = `url('assets/art/${won ? `victory-${side}` : 'defeat-poppies'}.webp')`;
  if (won) scene.textContent = side === 'central' ? 'Triumph on the Trench Ridge' : 'Triumphant Soldiers at Dawn';
}

function reportFrame(now, sim, draw) {
  if (!statsStart) { statsStart = now; frames = simMs = drawMs = 0; return; }
  frames++;
  simMs += sim;
  drawMs += draw;
  const elapsed = now - statsStart;
  if (elapsed < 1000) return;
  statsPanel.textContent = [
    Math.round(frames * 1000 / elapsed) + ' FPS · ' + (elapsed / frames).toFixed(1) + ' ms/frame',
    'Sim ' + (simMs / frames).toFixed(1) + ' ms · Draw ' + (drawMs / frames).toFixed(1) + ' ms',
    app.state.units.length + ' units · ~' + Math.round(renderer.canvasBytes() / 1048576) + ' MiB canvases',
  ].join('\n');
  statsStart = now; frames = simMs = drawMs = 0;
}

let last = performance.now(), nextFrame = 0, previousRate = 0, interactiveUntil = 0;
function wakeView() { interactiveUntil = performance.now() + 300; }
for (const event of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'resize']) {
  window.addEventListener(event, wakeView, { passive: true, capture: true });
}
let acc = 0;
let miniTimer = 0;
let clockTimer = 0;
let campaignTimer = 0;
const clockEl = document.getElementById('clock');
const clockSpeed = document.getElementById('clock-speed');
const clockIcon = document.getElementById('clock-icon');
// a click on the clock steps the game's speed: 0.5x, 1x, 2x, 3x and round again (any other speed, from the game menu's
// slider, goes on to the next step up)
const SPEEDS = [0.5, 1, 2, 3];
clockEl.closest('.res').addEventListener('click', () => {
  const next = SPEEDS.find((v) => v > (app.speed || 1) + 1e-6) ?? SPEEDS[0];
  setSpeed(next); clockTimer = 0; // (the speed shown beside the clock at once)
});
const mini = document.getElementById('minimap');
const mctx = mini.getContext('2d');

const NOISY = new Set(['rifle', 'mg', 'boom', 'artyfire', 'death', 'incoming', 'splash']);
const pauseSign = document.getElementById('pause-sign');
pauseSign.addEventListener('click', () => { if (app.paused) app.togglePause(); });
/**
 * The battle's names: over the minimap the field it is fought on (a battlefield's name, the campaign level, the
 * tutorial), and beside the AI version in the top bar the difficulty it is played at. Set when the battle changes.
 */
let labelled = null;
function battleLabels(s) {
  if (labelled === s) return;
  labelled = s;
  const L = s.campaign && levelById(s.campaign.id);
  const name = s.tutorial ? 'Tutorial · 1 July 1916' : L ? `${levelTag(L)} · ${L.title}` : s.battlefield ? battlefieldOf(s.battlefield).name : 'Skirmish';
  const t = document.getElementById('mm-title'); if (t) { t.textContent = name; t.title = L ? `${L.title} - ${L.place}, ${L.date}` : s.battlefield ? `${battlefieldOf(s.battlefield).name} - ${battlefieldOf(s.battlefield).place}` : name; }
  const d = (L ? s.campaign.difficulty : s.difficulty) || 'medium', D = d[0].toUpperCase() + d.slice(1);
  for (const el of document.querySelectorAll('#topbar .ai-ver')) { el.textContent = s.tutorial ? `AI ${AI_VERSION}` : `AI ${AI_VERSION} · ${D}`; el.className = 'ai-ver d-' + d; }
}

let frameId;
function frame(now) {
  frameId = requestAnimationFrame(frame);
  if (loading) { last = now; nextFrame = statsStart = 0; return; }
  // The loading screen uncovers a prepared battlefield. Other menu screens
  // cover the view entirely and have their own animations and input handlers.
  const covered = app.paused && ((lastPanel !== 'loading-panel' && app.overlayOpen()) || !gm.classList.contains('hidden'));
  const idle = covered || (app.paused && now > interactiveUntil && !ui.keys.size && !ui.edgeDir &&
    !renderer.buildingTerrain && renderer.groundDrawn);
  // Pace against a deadline to avoid dropping to 20 fps on a 60 Hz display
  // when one 30 fps frame arrives late.
  const rate = idle ? 5 : fpsLimit;
  if (rate && rate === previousRate && now + 0.5 < nextFrame) return;
  const interval = rate ? 1000 / rate : 0;
  nextFrame = (rate === previousRate && now - nextFrame < interval ? nextFrame : now) + interval;
  previousRate = rate;
  const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
  last = now;
  if (covered) {
    truceSounds(app.state);
    pauseSign.classList.add('hidden');
    sound.tick(true);
    sound.holdMusic(app.started && app.state.winner < 0 && !app.overlayOpen());
    statsStart = 0;
    return;
  }
  const s = app.state;
  battleLabels(s);
  const held = (tutorial && tutorial.holding()) || !!opening; // the tutorial's battle waits for the player's order; a level's opening scene holds it too
  const timing = !statsPanel.hidden, startSim = timing && performance.now();
  if (!app.paused && !held) {
    acc += dt * app.speed;
    let n = 0;
    while (acc >= STEP && n < 12) { update(s, STEP); if (s.campaign) stepCampaign(s); acc -= STEP; n++; }
    if (n >= 12) acc = 0;
  }
  const simulation = timing && performance.now() - startSim;
  if (tutorial && !app.paused) tutorial.tick(held ? dt : dt * app.speed);
  if (opening && !app.paused) opening.tick(dt);
  campaignScene(s, dt);
  s.skyRain = renderer.atmo.rain(s); // (the passing showers are the screen's: the bombers keep to the ground in them)
  ui.update(dt);
  renderer.update(dt, app.paused || held ? 0 : dt * app.speed, s);
  if (renderer.atmo.gustStarted) { sound.windGust(renderer.atmo.gustStarted.dur + renderer.atmo.gustStarted.travel); renderer.atmo.gustStarted = null; } // the wind in the woods
  if (renderer.atmo.gust) sound.setWindPan(renderer.atmo.gustPan(renderer)); // carried across the screen with the gust front

  // sounds, attenuated by distance from the camera centre
  const center = renderer.screenToMap(renderer.vw / 2, renderer.vh / 2);
  // a lull: after 20 s of battle time without gunfire, shells or cries, a duck or a bird calls once (until the next shot)
  if (s.events.some((ev) => NOISY.has(ev.type)) || s.quiet === undefined) { s.quiet = s.time; s.quacked = false; }
  else if (!s.quacked && s.time - s.quiet >= 20 && app.started && !app.paused) { s.quacked = true; sound.play('duck', 0.9); }
  for (const ev of s.events) {
    if (truceEvent(s, ev)) continue;
    const d = ev.x === undefined ? 0 : Math.hypot(ev.x - center.x, ev.y - center.y);
    sound.play(ev.type, Math.max(0, 1 - d / (28 / renderer.cam.zoom)), ev.id);
    renderer.onEvent(ev);
  }
  s.events.length = 0;
  truceSounds(s);

  // the bombers' engines: loud as they are near the middle of the view, higher coming on and lower going away
  sound.planes(app.paused || !s.planes ? [] : s.planes.map((p) => {
    const ox = center.x - p.x, oy = center.y - p.y, d = Math.hypot(ox, oy), reach = 40 / Math.max(0.5, renderer.cam.zoom);
    const closing = d > 0.01 ? (ox * p.dx + oy * p.dy) / d : 0; // (+1 coming straight on, -1 going straight away)
    return { id: p.id, vol: Math.max(0, 1 - d / reach), rate: 1 + 0.05 * closing };
  }));
  sound.tick(app.paused);
  // the battle paused in play (not behind a menu): a big pause sign in the middle, and the music waits
  const pausedInPlay = app.started && app.paused && s.winner < 0 && document.getElementById('overlay').classList.contains('hidden');
  pauseSign.classList.toggle('hidden', !pausedInPlay);
  sound.holdMusic(pausedInPlay);
  const startDraw = timing && performance.now();
  renderer.draw(s, ui);
  if (timing) reportFrame(now, simulation, performance.now() - startDraw);
  hqAlert(s);
  miniTimer -= dt;
  if (miniTimer <= 0) { miniTimer = 0.25; renderer.drawMinimap(mctx, s, mini.width, mini.height); }

  clockTimer -= dt;
  if (clockTimer <= 0) {
    clockTimer = 0.5;
    const h = hourOf(s.time, s.startHour, s.dayLength);
    const hh = String(Math.floor(h)).padStart(2, '0'), mm = String(Math.floor((h % 1) * 60)).padStart(2, '0');
    const night = renderer.atmo.darkness(s) > 0.3, rain = renderer.atmo.rain(s) > 0.3;
    clockEl.textContent = `${hh}:${mm}`;
    // the game speed beside the clock whenever it is not normal (the game menu's slider)
    const sp = app.speed || 1, tag = Math.abs(sp - 1) < 0.01 ? '' : `×${+sp.toFixed(2)}`;
    if (clockSpeed.textContent !== tag) { clockSpeed.textContent = tag; clockSpeed.classList.toggle('hidden', !tag); clockSpeed.classList.toggle('slow', sp < 1); }
    clockIcon.textContent = rain ? '🌧' : night ? '🌙' : (s.season === 'winter' ? '❄' : s.season === 'summer' ? '☀' : '☁');
  }
  campaignTimer -= dt;
  if (campaignTimer <= 0) { campaignTimer = 0.5; showObjectives(s); }
  if (s.winner >= 0 && !endShown) showEnd(s);
}
function syncFrameLoop() {
  cancelAnimationFrame(frameId);
  last = performance.now();
  nextFrame = statsStart = 0;
  if (!document.hidden) frameId = requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', syncFrameLoop);
syncFrameLoop();

export { iso };

// ------------------------------------------------------------ saving
// Five save slots plus the automatic save, all in this browser's storage.
let loading = false; // (the battle's loading screen is up)
const AUTO = 'ww-save', SLOTS = [1, 2, 3, 4, 5];
const slotKey = (n) => (n === 'auto' ? AUTO : `${AUTO}-${n}`);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { localStorage.setItem(k, v); },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const infoOf = (slot) => { const j = store.get(slotKey(slot)); return j ? describe(j) : null; };
function clearSave() { store.del(AUTO); showContinue(); } // a finished battle leaves no automatic save
let lastSave = 0;
/** Save the battle into a slot ('auto' for the automatic save). Automatic saves don't announce themselves. */
function saveGame(slot = 'auto') {
  const s = app.state, quiet = slot === 'auto';
  if (s.tutorial) { if (!quiet) pushMessage(s, 'The tutorial cannot be saved', 'warn'); return false; }
  if (s.winner >= 0 || s.time < 1) { if (!quiet) pushMessage(s, 'Nothing to save yet', 'warn'); return false; }
  try {
    store.set(slotKey(slot), serialize(s));
    if (quiet) lastSave = s.time;
    else pushMessage(s, `Battle saved in slot ${slot}`, 'good');
    showContinue();
    return true;
  } catch (e) {
    if (!quiet) pushMessage(s, 'Could not save: the browser refused the storage', 'warn');
    return false;
  }
}
async function loadGame(slot) {
  let state;
  try { state = deserialize(store.get(slotKey(slot))); } catch (e) { pushMessage(app.state, `Could not load that save (${e.message})`, 'warn'); return; }
  app.state = state;
  app.season = state.season;
  sound.init(); voices.prepare(); sound.startMusic();
  useArmies(state);
  ui.selected.clear();
  ui.setMode(null);
  renderer.groundDrawn = false;
  ui.centerOnFront();
  endShown = false;
  lastSave = state.time;
  await loadBattle(state);
  app.started = true;
  resumeBattle();
  pushMessage(state, slot === 'auto' ? 'Battle resumed' : `Battle loaded from slot ${slot}`, 'good');
}
const summary = (info) => {
  const [a, e] = info.nations.map((n) => (NATIONS[n] ? NATIONS[n].name : n));
  const m = Math.floor(info.time / 60), sec = Math.floor(info.time % 60);
  const season = info.battlefield ? battlefieldOf(info.battlefield).name : info.season ? info.season[0].toUpperCase() + info.season.slice(1) : '';
  const when = new Date(info.savedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  if (info.level && levelById(info.level)) { const L = levelById(info.level), mm = Math.floor(info.time / 60); return { title: `${levelTag(L)}: ${L.title} · ${mm}m in`, when: `saved ${new Date(info.savedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` }; }
  const diff = info.difficulty ? ` · ${info.difficulty[0].toUpperCase()}${info.difficulty.slice(1)}` : '';
  return { title: `${a} vs ${e} · ${season}${diff} · ${m}m ${sec}s in`, when: `saved ${when}` };
};
/** Start screen: "Continue" resumes the newest save of all; "Load…" lists them. */
function showContinue() {
  const all = ['auto', ...SLOTS].map((k) => ({ k, info: infoOf(k) })).filter((x) => x.info);
  const b = document.getElementById('btn-continue');
  b.classList.toggle('hidden', !all.length);
  if (!all.length) return;
  const newest = all.reduce((a, x) => (x.info.savedAt > a.info.savedAt ? x : a));
  b.dataset.slot = newest.k;
  const t = summary(newest.info);
  b.querySelector('small').textContent = `${t.title} · ${t.when}`;
}
/** The save / load panel: one row per slot. Saving is offered only during a battle. */
let panelFrom = 'game'; // 'game' (from the 💾 button) or 'menu' (from the start screen)
// the slots, to save the battle into (mode 'save') or to load one from (mode 'load')
let slotMode = 'load';
function showSlots() {
  const canSave = slotMode === 'save' && app.state.time >= 1 && app.state.winner < 0; // a battle is under way
  const loading = slotMode === 'load';
  const h = document.querySelector('#save-panel h1'); if (h) h.textContent = loading ? 'Load game' : 'Save game';
  const rows = (loading ? ['auto', ...SLOTS] : SLOTS).map((k) => {
    const info = infoOf(k);
    const row = document.createElement('div');
    row.className = 'slot';
    const t = info && summary(info);
    row.innerHTML = `<div class="sn">${k === 'auto' ? 'Automatic' : `Slot ${k}`}</div>
      <div class="si">${info ? `${t.title}<small>${t.when}</small>` : '<span class="muted">Empty</span>'}</div>`;
    const btn = (label, fn, cls = '') => { const b = document.createElement('button'); b.textContent = label; b.className = cls; b.onclick = fn; row.appendChild(b); };
    if (k !== 'auto' && canSave) {
      btn(info ? 'Overwrite' : 'Save', () => {
        if (info && !confirm(`Overwrite slot ${k}?`)) return;
        if (saveGame(k)) closeSlots(true);
      });
    }
    if (info && loading) btn('Load', () => loadGame(k));
    if (info && loading && k !== 'auto') btn('Delete', () => { if (confirm(`Delete the battle in slot ${k}?`)) { store.del(slotKey(k)); showContinue(); showSlots(); } }, 'danger');
    return row;
  });
  document.getElementById('save-slots').replaceChildren(...rows);
}
function openSlots(from, mode = 'load') {
  panelFrom = from; slotMode = mode;
  showSlots();
  showPanel('save-panel', from);
}
function closeSlots() { goBack(); }
setTimeout(() => { try { showContinue(); } catch (e) { console.warn('saves', e); } }); // (once everything above and below is set up: a save from an older version never stops the game starting)
byId('btn-continue').addEventListener('click', (e) => loadGame(e.currentTarget.dataset.slot));
byId('btn-load').addEventListener('click', () => openSlots('menu'));
byId('btn-save-close').addEventListener('click', () => closeSlots());

// ------------------------------------------------------------ menus
const PANELS = ['menu-panel', 'setup-panel', 'help-panel', 'credits-panel', 'exit-panel', 'save-panel', 'end-panel', 'loading-panel', 'boot-panel', 'epitaph-panel', 'campaign-panel', 'briefing-panel', 'debrief-panel'];
let backTo = 'menu'; // where a panel's Back button goes: the main menu, or straight back to the battle
/** Show one overlay panel (the battle pauses underneath). */
// New Game and Saved battles share a backdrop, drawn at random each time one of them opens
const SETUP_BACKDROPS = ['assets/art/menu-mortar-grey.webp', 'assets/art/menu-rider-grey.webp', 'assets/art/menu-assault-grey.webp', 'assets/art/menu-vickers-grey.webp'];
let lastPanel = null, lastExit = null;
function showPanel(id, back = 'menu') {
  if (id === 'menu-panel') document.getElementById('m-campaign').classList.toggle('todo', !loadProgress().tutorial); // (the tutorial waits: its entry glows)
  backTo = back;
  const PHOTO = ['setup-panel', 'save-panel', 'campaign-panel', 'help-panel', 'credits-panel']; // (one photograph across them: a new one when coming from elsewhere)
  if (PHOTO.includes(id) && !PHOTO.includes(lastPanel)) {
    const pick = SETUP_BACKDROPS[Math.floor(Math.random() * SETUP_BACKDROPS.length)];
    document.getElementById('overlay').style.setProperty('--setup-bg', `url('${pick}')`);
  }
  // loading screens: one of the four photographs (machine gun, infantry, artillery, horseman) at random
  if ((id === 'loading-panel' || id === 'boot-panel') && lastPanel !== id) {
    const pick = SETUP_BACKDROPS[Math.floor(Math.random() * SETUP_BACKDROPS.length)];
    document.getElementById('overlay').style.setProperty('--load-bg', `url('${pick}')`);
  }
  lastPanel = id;
  if (id !== 'end-panel') sound.stopEnding(); // leaving the victory / defeat screen
  document.getElementById('overlay').classList.remove('result', 'victory-entente', 'victory-central', 'defeat-entente', 'defeat-central');
  document.getElementById('overlay').style.backgroundImage = '';
  for (const p of PANELS) document.getElementById(p).classList.toggle('hidden', p !== id);
  document.getElementById('overlay').classList.toggle('menu-mode', id === 'menu-panel');
  document.getElementById('overlay').classList.toggle('loading-mode', id === 'loading-panel' || id === 'boot-panel');
  document.getElementById('overlay').classList.toggle('setup-mode', id === 'setup-panel');
  // a fresh lie of the land on each visit to New Game: the previews show it, and the battle is fought on it
  if (id === 'setup-panel') { app.fieldSeed = Math.floor(Math.random() * 1e6); previewsDrawn = false; renderFields(); }
  document.getElementById('overlay').classList.toggle('save-mode', id === 'save-panel');
  // leaving the game: one of the two photographs of a quiet trench (German, British) at random
  if (id === 'exit-panel' && lastExit !== id) document.getElementById('overlay').style.setProperty('--exit-bg', `url('assets/art/${Math.random() < 0.5 ? 'exit-german' : 'exit-british'}.webp')`);
  lastExit = id;
  document.getElementById('overlay').classList.toggle('exit-mode', id === 'exit-panel');
  document.getElementById('overlay').classList.toggle('photo-mode', ['save-panel', 'campaign-panel', 'help-panel', 'credits-panel'].includes(id)); // (New Game's photographs behind them too)
  // the other screens: plain lettering on the darkened photo, like the main menu
  document.getElementById('overlay').classList.toggle('plain-mode', ['help-panel', 'credits-panel', 'save-panel', 'exit-panel', 'loading-panel', 'boot-panel', 'epitaph-panel', 'campaign-panel', 'briefing-panel', 'debrief-panel'].includes(id));
  document.getElementById('overlay').classList.toggle('debrief-mode', id === 'debrief-panel');
  document.getElementById('overlay').classList.toggle('epitaph-mode', id === 'epitaph-panel');
  document.getElementById('overlay').classList.remove('hidden');
  app.paused = true;
  document.getElementById('btn-pause').textContent = '▶';
  if (id === 'menu-panel') {
    labelCampaign();
    const live = app.started && app.state.winner < 0;
    document.getElementById('m-resume').classList.toggle('hidden', !live);
    showContinue();
    if (live) document.getElementById('btn-continue').classList.add('hidden'); // Resume is the way back in
  }
}
function resumeBattle() {
  sound.stopEnding();
  document.getElementById('overlay').classList.add('hidden');
  app.paused = false;
  document.getElementById('btn-pause').textContent = '❚❚';
}
function goBack() {
  if (backTo === 'gamemenu' && app.started && app.state.winner < 0) reopenGameMenu(); // (opened from the game menu: back to it)
  else if (backTo === 'game' && app.started && app.state.winner < 0) resumeBattle();
  else showPanel('menu-panel');
}
document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', goBack));
byId('m-resume').addEventListener('click', resumeBattle);
byId('m-new').addEventListener('click', () => {
  if (app.started && app.state.winner < 0) saveGame('auto'); // the battle being left stays in the automatic save
  showPanel('setup-panel');
});
byId('m-help').addEventListener('click', () => showPanel('help-panel'));
byId('m-credits').addEventListener('click', () => showPanel('credits-panel'));
byId('btn-menu').addEventListener('click', () => {
  if (!gm.classList.contains('hidden')) closeGameMenu();
  else if (app.overlayOpen() && !document.getElementById('menu-panel').classList.contains('hidden') && app.started) resumeBattle();
  else openGameMenu();
});
// the WORLDWAR title in the top bar opens the menu too, like ☰
document.querySelector('#topbar .title').addEventListener('click', () => document.getElementById('btn-menu').click());
byId('btn-end-menu').addEventListener('click', () => showPanel('menu-panel'));
byId('m-exit').addEventListener('click', () => {
  if (app.started && app.state.winner < 0) saveGame('auto'); // nothing is lost by leaving
  app.started = false;
  if (sound.ctx) sound.ctx.suspend(); // silence (the music preference is kept)
  showPanel('exit-panel');
  try { window.close(); } catch {} // only works when the game was opened by a script; otherwise this screen stays
});
byId('btn-exit-back').addEventListener('click', () => {
  if (sound.ctx) sound.ctx.resume();
  showPanel('menu-panel');
});
// ------------------------------------------------------------ opening loading screen
// Loads what the menus show (photos, the soldier models, the music), then waits for a click: browsers
// only allow sound after the player has clicked, and that click starts the music and opens the menu.
async function boot() {
  showPanel('boot-panel');
  const fill = document.getElementById('boot-fill'), item = document.getElementById('boot-item');
  const img = (src) => new Promise((r) => { const i = new Image(); i.onload = i.onerror = r; i.src = src; });
  const jobs = [
    ['Photographs', Promise.all(['assets/art/menu-truce-grey.webp', ...SETUP_BACKDROPS].map(img))],
  ];
  bootDone.then(() => { for (const n of Object.keys(NATIONS)) img(portraitOf(n)); }); // (the nations' portraits, for the screens after this one)
  // (not waited for: the soldiers' portraits load straight after; the menu music streams once the player has clicked - iPhones and iPads will not load it before
  // that anyway - and the 3D soldiers load when a screen shows them)
  let done = 0;
  const bar = smoothBar(fill);
  bar.progress(0, 1 / jobs.length);
  const limit = (p) => Promise.race([Promise.resolve(p).catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
  await Promise.all(jobs.map(([label, p]) => limit(p).then(() => { done++; bar.progress(done / jobs.length, Math.min(1, (done + 1) / jobs.length)); item.textContent = `${label} ✓`; })));
  await bar.runTo(1);
  bar.stop();
  item.textContent = 'Ready';
  booted(); // (now the battle's sprites, the 3D soldiers and the rest load in the background)
  const enter = document.getElementById('btn-enter');
  enter.classList.remove('hidden');
  const go = () => {
    window.removeEventListener('keydown', go);
    sound.init(); voices.prepare(); sound.startMusic();
    showPanel('menu-panel');
  };
  enter.addEventListener('click', go, { once: true });
  window.addEventListener('keydown', go);
}
boot();
// automatic save every minute of battle, and whenever the page is hidden or closed
setInterval(() => { if (!app.paused && app.state.time - lastSave >= 60) saveGame('auto'); }, 5000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveGame('auto'); });
window.addEventListener('pagehide', () => saveGame('auto'));

// ------------------------------------------------------------ loading screen
const TIPS = [
  'Cut the wire with a barrage before you send the infantry across.',
  'Charge while the shells are still falling: the defenders are keeping their heads down.',
  'Machine guns massacre troops in the open. Never walk at an MG you have not suppressed.',
  'Worn-down squads are not refilled. Recruit fresh ones at HQ.',
  'A shell-damaged trench protects far less. Dig it out again with T.',
  'Enemy troops near your HQ stop it raising new units.',
  'Double-click a unit to select every unit of its kind on screen.',
  'Artillery cannot fire at anything closer than 10 tiles.',
];
/**
 * Show the loading screen until everything the battle needs is in: ground textures, the season's
 * trenches and scenery, guns, both armies' soldiers, shell bursts, sound effects and our army's
 * voices. Each item has a time limit, so one slow download never keeps the player waiting forever
 * (the game then uses its fallbacks until it arrives).
 */
/** Raise the loading screen and let it be painted; the battlefield is not drawn until loadBattle allows it. */
async function showLoading() {
  loading = true;
  showPanel('loading-panel');
  document.getElementById('load-fill').style.width = '0%';
  document.getElementById('load-item').textContent = 'Preparing the battlefield…';
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))));
}
/**
 * A loading bar that moves at a steady pace, never in jumps: it runs at a constant speed up to the share of
 * the work done, and while waiting on the next piece creeps slowly on towards (never past) where that piece
 * would take it. Drawn as a scale of the fill (smooth on the GPU), driven by the animation frame.
 */
function smoothBar(fill) {
  let shown = 0, done = 0, next = 0, raf = 0, last = performance.now(), onDone = null, aim = null;
  fill.style.transition = 'none'; fill.style.width = '100%'; fill.style.transformOrigin = '0 50%'; fill.style.transform = 'scaleX(0)';
  const RUN = 0.55, CREEP = 0.035; // (per second: catching up with work done; edging on while waiting)
  const tick = (now) => {
    const dt = Math.min(0.04, (now - last) / 1000); last = now; // (after the page was held for a moment it carries on at its pace: no leap)
    const cap = aim ?? done + (next - done) * 0.85;
    if (shown < done || (aim !== null && shown < aim)) shown = Math.min(aim ?? done, shown + RUN * dt);
    else if (shown < cap) shown = Math.min(cap, shown + CREEP * dt);
    fill.style.transform = `scaleX(${shown.toFixed(4)})`;
    if (onDone && shown >= onDone.at - 1e-4) { const f = onDone.fn; onDone = null; f(); }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return {
    /** Work done so far (0-1), and where the piece being waited on would take it. */
    progress(d, n = d) { done = Math.max(done, d); next = Math.max(next, n, done); },
    /** Run on to `to` at the steady pace; resolves on arriving. */
    runTo(to) { aim = to; done = Math.max(done, to); return new Promise((r) => { onDone = { at: to, fn: r }; }); },
    stop() { cancelAnimationFrame(raf); },
  };
}

async function loadBattle(state) {
  loading = true;
  showPanel('loading-panel');
  document.getElementById('load-tip').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
  sound.init();
  const nat = (k) => (NATIONS[k] ? NATIONS[k].name : k);
  const allies = (state.campaign && levelById(state.campaign.id).allies) || [];
  const buildings = [state.backdrop, ...(state.buildings || [])].filter(Boolean)
    .flatMap((b) => [b, b.half, !b.ruined && b.ruin]).filter(Boolean);
  renderer.retainBattleAssets(state, allies, buildings);
  renderer.loadArmies(state.nations);
  voices.retainArmy(state.nations[PLAYER]);
  const jobs = [
    ['Ground textures', renderer.texLoading],
    ['Trenches and scenery', renderer.loadProps(state.season)],
    ['Guns and machine guns', renderer.loadAtlas('units')],
    [`The ${nat(state.nations[0])} army`, renderer.loadAtlas('soldiers-' + state.nations[0])],
    [`The ${nat(state.nations[1])} army`, renderer.loadAtlas('soldiers-' + state.nations[1])],
    ...allies.map((n) => [`The ${nat(n)} army`, renderer.loadAtlas('soldiers-' + n)]),
    ...(buildings.length ? [[state.backdrop?.name || 'The town', Promise.all(buildings.map((b) => renderer.loadBackdrop(b)))]] : []),
    ...((state.campaign && levelById(state.campaign.id).pictures) || []).map((src) => ['Pictures', new Promise((r) => { const i = new Image(); i.onload = i.onerror = r; i.src = src; })]),
    ['Shell bursts', renderer.loadImpact(state.map)],
    ['Sounds of battle', sound.sampleLoad],
    ['Voices', voices.prepare(state.nations[PLAYER])],
  ];
  const fill = document.getElementById('load-fill'), item = document.getElementById('load-item');
  const bar = smoothBar(fill);
  // the share of the bar each piece is worth: sprite sheets are the heavy part; the last stretch is the ground
  // being built (it holds the page for a moment, so the bar runs on through that once it is done)
  const weight = (label) => (/army|scenery|Guns/.test(label) ? 3 : /town|Pictures|Ground/.test(label) ? 2 : 1);
  const GROUND = 0.12, sum = jobs.reduce((a, [l]) => a + weight(l), 0);
  let got = 0;
  bar.progress(0, (1 - GROUND) * Math.min(1, 3 / sum));
  const limit = (p) => Promise.race([Promise.resolve(p).catch(() => {}), new Promise((r) => setTimeout(r, 25000))]);
  await Promise.all(jobs.map(([label, p]) => limit(p).then(() => {
    got += weight(label);
    bar.progress((1 - GROUND) * (got / sum), (1 - GROUND) * Math.min(1, (got + 3) / sum));
    item.textContent = `${label} ✓`;
  })));
  await bar.runTo(1 - GROUND); // (catch up, at the same steady pace, before the page is held)
  // let the battlefield ground be built behind the loading screen before the curtain goes up
  item.textContent = 'Preparing the battlefield…';
  renderer.groundDrawn = false;
  loading = false; // (now the ground is built, behind the loading screen)
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60))));
  item.textContent = 'Ready';
  await bar.runTo(1);
  bar.stop();
  await new Promise((r) => setTimeout(r, 120));
}

// ------------------------------------------------------------ tutorial: 1 July 1916
let tutorial = null;
function endTutorial() {
  stopOpening();
  if (tutorial) tutorial.stop();
  tutorial = null;
  document.body.classList.remove('tutorial');
}
async function startTutorial() {
  if (app.started && app.state.winner < 0 && !app.state.tutorial) saveGame('auto'); // the battle being left stays in the automatic save
  endTutorial();
  const state = createTutorialGame();
  app.state = state;
  app.season = state.season;
  useArmies(state);
  ui.selected.clear(); ui.setMode(null);
  renderer.groundDrawn = false;
  endShown = false;
  document.body.classList.add('tutorial');
  await loadBattle(state);
  app.started = true;
  resumeBattle();
  tutorial = runTutorial(state, {
    ui, renderer, sound,
    onEnd: () => {
      app.started = false;
      document.body.classList.remove('tutorial');
      tutorial = null;
      markTutorialDone();
      showPanel('epitaph-panel');
      // (the main theme plays on: no defeat music after the tutorial)
      if (sound.musicOn) sound.playMusic();
      // the story rolls up from below the view until its last line rests near the middle
      const panel = document.getElementById('epitaph-panel'), roll = panel.querySelector('.roll'), text = panel.querySelector('.roll-text');
      panel.classList.remove('play');
      requestAnimationFrame(() => {
        const vh = roll.clientHeight, th = text.scrollHeight;
        const from = vh, to = -th; // rolls on until the last line has left the top
        panel.style.setProperty('--roll-from', `${from}px`);
        panel.style.setProperty('--roll-to', `${to}px`);
        panel.style.setProperty('--roll-time', `${Math.max(10, (from - to) / 38)}s`); // about 38 px a second
        void panel.offsetWidth; // restart the animations
        text.classList.remove('rested');
        text.style.removeProperty('--rest-y');
        panel.classList.add('play');
        // once the last line has rolled out, the text fades back in, centred, and stays
        text.onanimationend = () => {
          text.style.setProperty('--rest-y', `${Math.max(0, (roll.clientHeight - text.scrollHeight) / 2)}px`);
          text.classList.add('rested');
        };
      });
      // the lessons, one card at a time
      const cards = [...panel.querySelectorAll('.card')], dots = [...panel.querySelectorAll('.card-dots i')];
      let n = -1;
      const next = () => { n = (n + 1) % cards.length; cards.forEach((c, i) => c.classList.toggle('on', i === n)); dots.forEach((d, i) => d.classList.toggle('on', i === n)); };
      clearInterval(window.__cardTimer);
      cards.forEach((c) => c.classList.remove('on'));
      setTimeout(() => { next(); window.__cardTimer = setInterval(() => { if (panel.classList.contains('hidden')) clearInterval(window.__cardTimer); else next(); }, 5000); }, 2500);
    },
  });
}
byId('btn-epitaph-new').addEventListener('click', () => showPanel('setup-panel'));
// leaving the tutorial for another game ends its script
for (const id of ['btn-start', 'btn-continue', 'btn-restart']) document.getElementById(id).addEventListener('click', () => { if (app.state.tutorial || tutorial) endTutorial(); }, true);

// ------------------------------------------------------------ campaign
/** The objectives panel during a campaign battle. */
function showObjectives(s) {
  const box = document.getElementById('objectives');
  const L = s.campaign && levelById(s.campaign.id);
  box.classList.toggle('hidden', !L || !app.started);
  if (!L || !app.started) return;
  const [head, ...rest] = L.tracker(s);
  box.innerHTML = `<div class="ob-when">${dayTime(clockHours(s) - (L.dayShift || 0))}</div><div class="ob-head">${head}</div>` + rest.map((t) => `<div>${t}</div>`).join('');
}
/** The Christmas special's mark in the campaign list: a little fir tree with a star. */
const XMAS_TREE = '<svg class="xmas-tree" viewBox="0 0 24 28" aria-label="Christmas special"><path d="M12 4.5 L17 11 H14.6 L19 17 H16.4 L21 23.5 H3 L7.6 17 H5 L9.4 11 H7 Z" fill="#3f6b3c" stroke="#d8c48a" stroke-width="0.9" stroke-linejoin="round"/><rect x="10.6" y="23.5" width="2.8" height="3.2" fill="#7a5a36"/><path d="M12 0.6 L12.9 2.9 L15.3 3 L13.4 4.4 L14.1 6.7 L12 5.4 L9.9 6.7 L10.6 4.4 L8.7 3 L11.1 2.9 Z" fill="#f0d27a"/><circle cx="10" cy="14.6" r="1" fill="#d24a3a"/><circle cx="14.4" cy="19.6" r="1" fill="#d24a3a"/><circle cx="9.2" cy="20.8" r="0.9" fill="#f0d27a"/><circle cx="13.6" cy="12.2" r="0.8" fill="#f0d27a"/></svg>';
/** A level's name in a label: "Campaign 2", or the Christmas special's. */
function levelTag(L) { return L.special ? 'Christmas special' : `Campaign ${L.n}`; }
const medalHtml = (names, got) => names.map((m, i) => `<li class="${got[i] ? 'got' : ''}"><b>${got[i] ? '★' : '☆'}</b> ${m}</li>`).join('');
function showCampaign() {
  const p = loadProgress();
  const pro = document.createElement('button');
  pro.className = 'level prologue' + (p.tutorial ? '' : ' todo'); // (highlighted until it is done)
  pro.innerHTML = `<span class="ln">·</span><span class="lt">Tutorial: 1 July 1916<small>The Somme</small></span><span class="lm">${p.tutorial ? '✓ Done' : 'Start here'}</span>`;
  pro.onclick = () => showBriefing('prologue');
  document.getElementById('level-list').replaceChildren(pro, ...LEVELS.map((L) => {
    const open = (L.special || (L.n <= p.unlocked && p.tutorial)) && !L.soon, b = document.createElement('button'); // (the Christmas special is open from the start)
    const won = (p.done && p.done[L.id]) || (!L.special && p.unlocked > L.n); // (won once: the next battle opened, or recorded as done)
    b.className = 'level' + (open ? '' : ' locked') + (L.special ? ' special' : '') + (open && !won ? ' todo' : ''); // (highlighted while open and not yet won: a battle newly unlocked, the Christmas special)
    const stars = p.medals[L.id] || 0;
    b.innerHTML = `<span class="ln">${L.special ? XMAS_TREE : L.n}</span><span class="lt">${L.title}<small>${L.place} · ${L.date}</small></span><span class="lm">${L.soon ? 'Coming soon' : open ? '★'.repeat(stars) + '☆'.repeat(3 - stars) : 'Locked'}</span>`;
    b.disabled = !open;
    b.onclick = () => showBriefing(L.id);
    return b;
  }));
  showPanel('campaign-panel');
}
let briefed = null;
function showBriefing(id) {
  const L = id === 'prologue' ? PROLOGUE : levelById(id), p = loadProgress();
  briefed = id;
  const P = document.getElementById('briefing-panel');
  P.querySelector('.brief-num').textContent = L.special ? 'Christmas special' : L.n ? `Battle ${L.n} of ${LEVELS.filter((x) => !x.special).length}` : 'Tutorial';
  P.querySelector('.brief-diff').classList.toggle('hidden', id === 'prologue' || !!L.noDifficulty); // (the tutorial is a scripted scene: no difficulty)
  P.querySelector('.brief-title').textContent = L.title;
  // the two armies of the battle, in 3D (fixed: a historical battle)
  [['mine', L.nations[0]], ['foe', L.nations[1]]].forEach(([k, n]) => {
    const box = P.querySelector('.brief-army.' + k);
    box.querySelector('.side-name').textContent = k === 'mine' ? 'You' : 'Enemy';
    box.querySelector('.nation-name').textContent = NATIONS[n].name;
    const img = document.getElementById('fig-b' + k);
    if (img.getAttribute('src') !== portraitOf(n)) img.setAttribute('src', portraitOf(n));
    showModel('b' + k, n);
  });
  P.querySelector('.brief-where').textContent = `${L.place} · ${L.date} · ${NATIONS[L.nations[0]].name} against ${NATIONS[L.nations[1]].name}`;
  P.querySelector('.brief-history').textContent = L.history;
  P.querySelector('.brief-objectives').innerHTML = L.objectives.map((t) => `<li>${t}</li>`).join('');
  P.querySelector('.brief-rules').innerHTML = L.rules.map((t) => `<li>${t}</li>`).join('');
  const best = p.medals[id] || 0, medals = L.medals || [];
  P.querySelector('.brief-medals').innerHTML = medalHtml(medals, medals.map((_, i) => i < best));
  P.querySelector('.brief-medals').hidden = P.querySelector('.brief-medals-h').hidden = !medals.length; // the prologue has none
  showPanel('briefing-panel');
}
// a campaign level's picture of a moment (the relief arriving), shown with its announcement for a few seconds
// a level's pictures of its moments, one at a time: one arriving while another is up waits its turn (and the next
// follows a moment after), so two moments close together are both seen properly
let sceneShown = null, sceneTimer = 0, sceneQueue = [], sceneGap = 0;
function hideScene() {
  sceneTimer = 0; sceneGap = 0.6;
  const box = document.getElementById('story');
  if (box.classList.contains('scene')) { box.className = 'hidden'; box.onclick = null; }
}
function campaignScene(s, dt) {
  const sc = s.campaign && s.campaign.scene;
  if (sc && sceneShown !== sc && !sceneQueue.includes(sc)) { if (!tutorial && s.time - sc.at < 9 && s.winner < 0) sceneQueue.push(sc); sceneShown = sc; }
  if (!app.paused) sceneGap = Math.max(0, sceneGap - dt);
  if (sceneTimer <= 0 && sceneGap <= 0 && sceneQueue.length && s.winner < 0) {
    const next = sceneQueue.shift();
    const box = document.getElementById('story'), pic = box.querySelector('.pic');
    box.className = 'center scene';
    pic.className = 'pic scene'; pic.src = next.img;
    box.querySelector('.who').textContent = next.who || '';
    box.querySelector('.line').textContent = next.text || '';
    box.querySelector('.hint').textContent = '';
    box.onclick = hideScene;
    sceneTimer = 9;
  }
  if (sceneTimer > 0 && !app.paused) { sceneTimer -= dt; if (sceneTimer <= 0 || s.winner >= 0) hideScene(); }
}

async function startLevel(id) {
  hideScene(); sceneShown = null; sceneQueue = [];
  if (app.started && app.state.winner < 0 && !app.state.tutorial && !app.state.campaign) saveGame('auto');
  endTutorial();
  // the loading screen goes up at once, before anything heavy is done (a large battlefield takes a moment)
  await showLoading();
  const state = createLevelGame(id, { difficulty: campDiff });
  app.state = state;
  app.season = state.season;
  useArmies(state);
  ui.selected.clear(); ui.setMode(null);
  renderer.groundDrawn = false;
  ui.centerOnFront();
  endShown = false;
  lastSave = 0;
  await loadBattle(state);
  app.started = true;
  resumeBattle();
  const L = levelById(id);
  const begin = () => { if (L.openingEnd) L.openingEnd(state); announce(state); };
  const afterOpening = () => (L.tour ? playTour(state, L.tour(state), begin) : begin());
  if (L.opening) playOpening(state, L.opening, afterOpening, L.openingScene);
  else afterOpening();
}

// ------------------------------------------------------------ a headquarters being held: the countdown banner
// (the ring and dial at the headquarters itself are drawn in the battlefield, render.js; this shows wherever the camera is)
const hqAlertEl = document.getElementById('hq-alert');
let hqAlertAt = null;
function hqAlert(s) {
  const hold = s.hqHold, show = (team) => hold && hold[team] !== null && hold[team] !== undefined && s.winner < 0;
  const team = show(ENEMY) ? ENEMY : show(PLAYER) ? PLAYER : -1; // (ours in danger comes first)
  hqAlertEl.classList.toggle('hidden', team < 0);
  if (team < 0) return;
  const need = (s.hqHoldFor && s.hqHoldFor[team]) || 5, left = Math.max(0, Math.ceil(need - (s.time - hold[team])));
  hqAlertEl.classList.toggle('ours', team === ENEMY);
  hqAlertEl.querySelector('b').textContent = left;
  hqAlertEl.querySelector('span').textContent = team === ENEMY ? 'The enemy is in our headquarters - retake it!' : 'Hold the enemy headquarters!';
  hqAlertAt = s.map.hq[1 - team];
}
hqAlertEl.addEventListener('click', () => { if (hqAlertAt) { renderer.centerOn(hqAlertAt.x + 0.5, hqAlertAt.y + 0.5); renderer.clampCam(); } });

// ------------------------------------------------------------ a level's opening scene
// Like the prologue's: pictures and lines of dialogue in the story box, each shown for a time that suits
// its length (a click, Space or Enter moves on; Esc skips the scene). The battle waits until it ends.
let opening = null;
function stopOpening() {
  if (!opening) return;
  opening.stop();
  opening = null;
}
/**
 * The camera visits each place in turn (a level's objectives), gliding there and marking it for a few
 * seconds, then comes back to where it started. The battle waits meanwhile; a click, Space or Enter skips on to the
 * next place, Esc skips the rest.
 */
function playTour(state, points, done) {
  stopOpening();
  if (!points.length) { done(); return; }
  const r = renderer, home = { x: r.cam.x, y: r.cam.y, z: r.cam.zoom }, GLIDE = 1.1, HOLD = 2.4, ZOOM = Math.max(home.z, r.fitZoom(1.5));
  const stops = [...points.map((p) => { const w = iso(p.x, p.y); return { ...p, w: { x: r.M * w.x, y: w.y - 20 } }; }), { home: true, w: home }]; // (camera space: mirrored on a mirrored level)
  let i = 0, t = 0, from = { ...home };
  const finish = () => { if (opening !== self) return; cleanup(); opening = null; r.cam.zoom = home.z; r.cam.x = home.x; r.cam.y = home.y; r.clampCam(); done(); };
  // a click, Space or Enter moves on to the next place (from the last, back home: the tour is over); Esc skips the rest
  const next = () => { if (opening !== self) return; if (stops[i].home || stops[i + 1].home) { finish(); return; } state.marker = null; from = { x: r.cam.x, y: r.cam.y, z: r.cam.zoom }; i++; t = 0; };
  const onKey = (e) => { if (e.key === ' ' || e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (e.key === 'Escape') finish(); else next(); } };
  const onClick = () => next();
  const view = document.getElementById('view');
  const cleanup = () => { state.marker = null; window.removeEventListener('keydown', onKey, true); view.removeEventListener('pointerdown', onClick, true); };
  const self = {
    tick(dt) {
      t += dt;
      const s = stops[i], k = Math.min(1, t / GLIDE), e = k * k * (3 - 2 * k);
      const z1 = s.home ? home.z : ZOOM;
      r.cam.zoom = from.z + (z1 - from.z) * e;
      r.cam.x = from.x + (s.w.x - from.x) * e; r.cam.y = from.y + (s.w.y - from.y) * e; r.clampCam();
      state.marker = k >= 1 && !s.home ? { x: s.x, y: s.y, label: s.label, strong: true } : null;
      if (t >= GLIDE + (s.home ? 0 : HOLD)) { if (s.home) { finish(); return; } from = { x: r.cam.x, y: r.cam.y, z: r.cam.zoom }; i++; t = 0; }
    },
    stop: cleanup,
  };
  opening = self;
  window.addEventListener('keydown', onKey, true);
  view.addEventListener('pointerdown', onClick, true);
}
/** Which way the speakers' portraits look (1: to the right of the picture, -1: to the left), and which have lettering. */
const LOOKS = {
  'story-leguen': { dir: 1, lettering: true }, 'story-moreau': { dir: 1, lettering: true }, // (FUSILIERS MARINS on their caps)
  'story-rossi': { dir: 1 }, 'story-bianchi': { dir: 1 },
  'story-mehmet': { dir: -1 }, 'story-hasan': { dir: -1 },
  'story-miller': { dir: 1 }, 'story-sullivan': { dir: 1 }, // (cropped close: no lettering in the pictures)
  // (Ivanov and Sokolov look straight out of the picture)
};
function playOpening(state, lines, done, scene = null) {
  stopOpening();
  // a level may play its own scene on the map under the dialogue: told which line is up, how long it has been
  // shown, and the frame time; it can steer the camera (look) and shake it
  const r = renderer;
  const look = (x, y, z) => { z = r.fitZoom(z); const w = iso(x, y); const tx = r.M * w.x, ty = w.y, k = 0.08; r.cam.x += (tx - r.cam.x) * k; r.cam.y += (ty - r.cam.y) * k; r.cam.zoom += (z - r.cam.zoom) * k; r.clampCam(); };
  const shake = (v) => { r.atmo.shake = Math.max(r.atmo.shake, v); };
  const play = (o) => { if (scene) scene(state, { look, shake, sound: (n) => sound.play(n, 1), ...o }); };
  const home = { x: r.cam.x, y: r.cam.y, z: r.cam.zoom }; // (where the camera goes back to when the scene is over)
  const box = document.getElementById('story');
  const who = box.querySelector('.who'), line = box.querySelector('.line'), hint = box.querySelector('.hint'), pic = box.querySelector('.pic');
  let i = -1, t = 0, until = 0;
  // the dialogue: the speakers (by portrait) in the order they first speak - the first on the left, the second on the right
  const duo = document.getElementById('duo'), sides = [...duo.querySelectorAll('.side')], bubble = duo.querySelector('.bubble'), narr = duo.querySelector('.narr'), duoHint = duo.querySelector('.hint');
  const speakers = [...new Set(lines.filter((l) => l.img && !l.wide && l.who).map((l) => l.img))].slice(0, 2);
  const names = speakers.map((img) => lines.find((l) => l.img === img && l.who).who);
  // turned to face each other: the one on the left looking right, the one on the right looking left - a portrait
  // looking the other way is mirrored, unless there is lettering in it (it would read backwards)
  sides.forEach((sd, k) => {
    sd.classList.toggle('away', !speakers[k]);
    if (!speakers[k]) return;
    const im = sd.querySelector('img'), look = LOOKS[(speakers[k].match(/([^/]+)\.\w+$/) || [])[1]];
    im.src = speakers[k];
    im.classList.toggle('flip', !!look && look.dir === (k ? 1 : -1) && !look.lettering);
    sd.querySelector('.name').textContent = names[k];
  });
  const showDuo = (l) => {
    box.className = 'hidden';
    duo.classList.remove('hidden');
    duo.style.bottom = (document.getElementById('bottom')?.offsetHeight || 0) + 'px'; // (above the command panel)
    const k = l.who ? speakers.indexOf(l.img) : -1;
    if (k >= 0) names[k] = l.who; // ('Hasan', or 'Sergeant Hasan' when he is first named so)
    sides.forEach((sd, j) => { sd.classList.toggle('quiet', j !== k); sd.querySelector('.name').textContent = names[j] || ''; });
    bubble.classList.toggle('hidden', k < 0); narr.classList.toggle('hidden', k >= 0);
    if (k >= 0) { bubble.className = 'bubble from-' + (k ? 'right' : 'left'); bubble.textContent = l.text; bubble.style.animation = 'none'; void bubble.offsetWidth; bubble.style.animation = ''; } // (re-run its pop-in)
    else narr.textContent = l.text; // (a line of narration over the two of them)
    duoHint.textContent = i === 0 ? (matchMedia('(pointer: coarse)').matches ? 'Tap to continue' : 'Click or press Space to continue · Esc to skip') : '';
    duoHint.classList.toggle('hidden', i !== 0);
  };
  const show = (l) => {
    if (l.img && !l.wide && speakers.includes(l.img)) { showDuo(l); return; }
    duo.classList.add('hidden');
    box.className = 'center opening';
    pic.classList.toggle('hidden', !l.img);
    pic.classList.toggle('wide', !!l.wide);
    pic.classList.remove('letter', 'scene');
    if (l.img && pic.getAttribute('src') !== l.img) pic.setAttribute('src', l.img);
    who.textContent = l.who || '';
    line.textContent = l.text || '';
    line.classList.remove('hidden');
    hint.textContent = i === 0 ? (matchMedia('(pointer: coarse)').matches ? 'Tap to continue' : 'Click or press Space to continue · Esc to skip') : '';
    hint.classList.toggle('hidden', i !== 0);
  };
  const next = () => {
    i++;
    if (i >= lines.length) { finish(); return; }
    const l = lines[i];
    show(l);
    t = 0; until = (l.hold || 2.2) + l.text.split(' ').length * 0.3;
    for (const snd of [].concat(l.sound || [])) sound.play(snd, 1); // (a line may have more than one: the guns and the whistles)
    play({ i, t: 0, dt: 0, start: true });
  };
  // a line marked key is always shown (the scene's moment on the map): Esc before it skips to it, not past it, and
  // no line with a min can be clicked or skipped on before it has been up that long
  const key = lines.findIndex((l) => l.key);
  const held = () => i >= 0 && i < lines.length && lines[i].min && t < lines[i].min;
  const step = () => { if (!held()) next(); };
  const skip = () => { if (held()) return; if (key > i) { i = key - 1; next(); } else finish(); };
  const onKey = (e) => {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); step(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); skip(); }
  };
  const cleanup = () => { window.removeEventListener('keydown', onKey, true); box.onclick = null; duo.onclick = null; box.className = 'hidden'; duo.classList.add('hidden'); pic.classList.remove('wide'); };
  const finish = () => { if (opening !== self) return; cleanup(); opening = null; play({ done: true }); if (scene) { r.cam.x = home.x; r.cam.y = home.y; r.cam.zoom = home.z; r.clampCam(); } done(); };
  const self = { tick(dt) { t += dt; play({ i, t, dt }); if (t >= until) next(); }, stop: cleanup };
  opening = self;
  window.addEventListener('keydown', onKey, true);
  box.onclick = step;
  duo.onclick = step;
  next();
}
function showDebrief(s) {
  const L = levelById(s.campaign.id), won = s.campaign.result === 'won' || s.winner === PLAYER;
  if (!s.campaign.result) s.campaign.result = won ? 'won' : 'lost';
  const medals = recordResult(s);
  const P = document.getElementById('debrief-panel');
  P.querySelector('.brief-num').textContent = L.special ? `Christmas special: ${L.title}` : `Battle ${L.n}: ${L.title}`;
  P.querySelector('.debrief-title').textContent = L.titles ? L.titles[won ? 'won' : 'lost'] : won ? 'Victory' : 'Defeat';
  P.querySelector('.debrief-reason').textContent = s.campaign.reason || '';
  P.querySelector('.debrief-history').textContent = won ? L.debrief.won : L.debrief.lost;
  P.querySelector('.debrief-stats').textContent = `${dayTime(clockHours(s) - (L.dayShift || 0))}. Our losses: ${s.stats.lost[PLAYER]} men. Enemy losses: ${s.stats.lost[1 - PLAYER]} men.`;
  P.querySelector('.debrief-medals').innerHTML = medalHtml(L.medals, medals);
  const next = L.special ? null : LEVELS.find((x) => x.n === L.n + 1); // (the Christmas special stands apart: no next battle)
  document.getElementById('btn-level-next').classList.toggle('hidden', !won || !next || !!next.soon);
  briefed = L.id;
  showPanel('debrief-panel');
  const side = NATIONS[s.nations[PLAYER]] ? NATIONS[s.nations[PLAYER]].alliance : 'entente';
  document.getElementById('overlay').style.backgroundImage = `linear-gradient(rgba(10, 8, 6, 0.6), rgba(10, 8, 6, 0.85)), url('${L.endArt ? L.endArt[won ? 'won' : 'lost'] : `assets/art/${won ? `victory-${side}` : 'defeat-poppies'}.webp`}')`;
  sound.playEnding(won ? 'victory' : 'defeat');
}
// the Campaign entry: the tutorial first (its glowing text on the main menu says so), then the list of battles
byId('btn-epitaph-campaign').addEventListener('click', () => showCampaign());
byId('m-campaign').addEventListener('click', () => (loadProgress().tutorial ? showCampaign() : showBriefing('prologue'))); // (until the tutorial is done: straight to it)
// the campaign's difficulty: remembered between visits, shown on the campaign screen and in each briefing
let campDiff = (() => { try { return localStorage.getItem('ww-camp-diff') || 'medium'; } catch { return 'medium'; } })();
const showCampDiff = () => {
  document.querySelectorAll('[data-cdiff]').forEach((x) => x.classList.toggle('active', x.dataset.cdiff === campDiff));
  const n = document.getElementById('camp-diff-note'); if (n) { n.textContent = CAMPAIGN_DIFFICULTY[campDiff].note; n.className = 'diff-note d-' + campDiff; }
};
document.querySelectorAll('[data-cdiff]').forEach((b) => b.addEventListener('click', () => { campDiff = b.dataset.cdiff; try { localStorage.setItem('ww-camp-diff', campDiff); } catch {} showCampDiff(); }));
showCampDiff();
function labelCampaign() { document.getElementById('m-campaign').textContent = loadProgress().tutorial ? 'Campaign' : 'Tutorial'; }
labelCampaign();
// the enemy commander's version, wherever it plays: the battle's top bar and the campaign screen (and the console)
for (const el of document.querySelectorAll('.ai-ver')) el.textContent = el.classList.contains('camp-ai') ? `Enemy commander: AI ${AI_VERSION}` : `AI ${AI_VERSION}`;
console.info(`WorldWar - enemy commander AI ${AI_VERSION}`);
byId('btn-level-start').addEventListener('click', () => (briefed === 'prologue' ? startTutorial() : startLevel(briefed)));
byId('btn-brief-back').addEventListener('click', showCampaign);
byId('btn-debrief-campaign').addEventListener('click', showCampaign);
byId('btn-level-retry').addEventListener('click', () => showBriefing(briefed));
byId('btn-level-next').addEventListener('click', () => { const L = levelById(briefed), n = LEVELS.find((x) => x.n === L.n + 1); if (n) showBriefing(n.id); });

// ------------------------------------------------------------ no leaving the game by accident
// The browser's Back and Forward (toolbar buttons, the mouse's side buttons, Alt+Left/Right, the
// Back/Forward keys) are caught: a history entry is kept in front of the game, and going back to it just
// puts it back. The mouse side buttons are swallowed outright. During a battle, closing or reloading the
// tab asks first.
(function guardNavigation() {
  try {
    history.replaceState({ worldwar: 'base' }, '');
    history.pushState({ worldwar: 'guard' }, '');
    window.addEventListener('popstate', () => { history.pushState({ worldwar: 'guard' }, ''); });
  } catch { /* (no history: nothing to guard) */ }
  const swallow = (e) => { if (e.button === 3 || e.button === 4) { e.preventDefault(); e.stopPropagation(); } };
  for (const ev of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick']) window.addEventListener(ev, swallow, true);
  window.addEventListener('keydown', (e) => {
    if ((e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) || e.key === 'BrowserBack' || e.key === 'BrowserForward') { e.preventDefault(); e.stopPropagation(); }
  }, true);
  window.addEventListener('beforeunload', (e) => {
    if (app.started && app.state && app.state.winner < 0) { e.preventDefault(); e.returnValue = ''; }
  });
})();
