// DOM HUD + mouse/keyboard input.
import { PLAYER, UNIT_TYPES, BUILD, MAP_W, MAP_H } from './config.js';
import { orderMove, orderBarrage, orderHalt, buyUnit, canAfford, pay, hqThreatened, placeBuild, cancelBuild, territory, pushMessage, RECRUIT_COOLDOWN, orderAirRaid, airReady, airWait, airSpan, grounded, airForce } from './game.js';
import { AIR_HOURS } from './config.js';
import { frontLine, teamDir } from './map.js';
import { gatherForMatch } from './truce.js';

const $ = (id) => document.getElementById(id);
/** Is (x, y) between the artillery's minimum and maximum range of this battery? */
const inRange = (u, x, y) => { const d = Math.hypot(u.x - x, u.y - y), A = UNIT_TYPES.artillery; return d <= A.artyRange && d >= A.artyMinRange; };
const fmt = (n) => Math.floor(n).toString();
/** Seconds as m:ss. */
const clock = (t) => { const n = Math.ceil(t); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };

export class UI {
  constructor(app, renderer, sound, voices = null) {
    this.app = app;
    this.voices = voices;
    this.prevSel = new Set();
    this.r = renderer;
    this.sound = sound;
    this.selected = new Set();
    this.mode = null;
    this.gate = null; // the tutorial's gate: { units: Set of ids, cmds: Set, why } - only those units can be selected, only those orders given
    this.hover = null;
    this.dragBox = null;
    this.painting = false;
    this.panDrag = null;
    this.mouse = { x: -1, y: -1, inside: false };
    this.keys = new Set();
    this.hudTimer = 0;
    this.lastPainted = null;
    this.bindInput();
    this.bindTouch();
    this.bindButtons();
    this.bindCards();
  }

  /**
   * The unit cards of the selection: a click selects that unit alone, a shift-click takes it out of the
   * selection. (On the press, not the click: the cards are redrawn several times a second.)
   */
  bindCards() {
    const info = document.getElementById('selection-info');
    if (!info) return;
    info.addEventListener('pointerdown', (e) => {
      const card = e.target.closest('.ucard[data-id]');
      if (!card || e.button > 0) return;
      e.preventDefault(); e.stopPropagation();
      const id = +card.dataset.id;
      if (e.shiftKey) this.selected.delete(id);
      else { this.selected.clear(); this.selected.add(id); }
      this.updateHud();
    });
  }

  get state() { return this.app.state; }

  /** Something the player asked for cannot be done: say why, with a low muted knock. */
  refuse(text) {
    pushMessage(this.state, text, 'warn');
    this.sound.ui('blocked');
  }

  playerUnits() { return this.state.units.filter((u) => (u.team === PLAYER || u.pal) && !u.dead && !u.ally && !u.match && !u.split); } // (allied divisions fight on our side under their own command; on Christmas Day the Saxons who have met our men are ours to move too (u.pal); men playing football are the match's; a squad broken up into its men is its men)
  selectedUnits() { return this.playerUnits().filter((u) => this.selected.has(u.id)); }

  /** The tutorial's gate: may this order be given now? (If not, it is refused and says why.) */
  allows(cmd) {
    if (!this.gate || this.gate.cmds.has(cmd)) return true;
    this.refuse(this.gate.why || 'Not now: follow the instruction');
    return false;
  }
  /** The tutorial's gate on the selection: units it does not allow are let go at once (refused if none it allows is left). */
  gateSelection() {
    if (!this.gate) return;
    let out = false;
    for (const id of [...this.selected]) if (!this.gate.units.has(id)) { this.selected.delete(id); out = true; }
    if (out && !this.selected.size) this.refuse(this.gate.whySel || 'Not now: follow the instruction');
  }

  setMode(mode) {
    if (mode && mode !== this.mode && !this.allows(mode)) return;
    this.mode = mode;
    document.querySelectorAll('[data-cmd],[data-build]').forEach((b) => {
      const m = b.dataset.build ? 'build:' + b.dataset.build : b.dataset.cmd;
      b.classList.toggle('active', m === mode);
    });
    const hint = $('modehint');
    const text = {
      bury: 'BURY: click or tap a place out in no man\'s land. The squads go there and bury the fallen lying near it. Right-click to cancel.',
      football: 'FOOTBALL: click or tap a stretch of open ground. One of the squads plays a match there against the nearest German squad. Right-click to cancel.',
      charge: 'CHARGE: click or tap a target. Troops run, ignore pinning, and fight hand-to-hand on arrival. Right-click or press Charge again to cancel.',
      air: 'AIR RAID: click or tap the target. A bomber flies in from our lines and drops two heavy bombs around it. Right-click or press Air raid again to cancel.',
      bombard: 'BOMBARD: click or tap a target area for a barrage. Shift-click to keep the mode on. Right-click or press Bombard again to cancel.',
      'build:trench': `DIG TRENCH (${BUILD.trench.supplies} supplies/tile): click or drag. On a shell-damaged trench it digs it out again. Rifle squads nearby do the digging.`,
      'build:upgrade': `REINFORCE TRENCH (${BUILD.upgrade.supplies} supplies/tile): click our trench tiles. Max level 3.`,
      'build:wire': `BARBED WIRE (${BUILD.wire.supplies} supplies/tile): click or drag. Leave gaps for your own attacks!`,
    }[mode];
    hint.textContent = text || '';
    hint.classList.toggle('hidden', !text);
  }

  /** At map point (x, y), for Bombard: 'ok' (a battery ready and in range), 'wait' (in range, but none ready: reloading or
   *  firing already) or 'no' (out of range or too close, no guns, no shells or ammunition). */
  bombardState(x, y) {
    const cands = this.bombardCandidates(), inR = cands.filter((u) => inRange(u, x, y));
    if (!inR.length || (this.state.barrageLimit && this.state.barrageLimit[PLAYER] <= 0) || this.state.resources[PLAYER].ammo < UNIT_TYPES.artillery.shellAmmo) return 'no';
    return inR.some((u) => u.cooldown <= 0 && !u.barrage) ? 'ok' : 'wait';
  }
  batteriesInRange(x, y) {
    return this.bombardCandidates().filter((u) => u.cooldown <= 0 && !u.barrage && inRange(u, x, y)).length;
  }
  bombardCandidates() {
    const sel = this.selectedUnits().filter((u) => u.type === 'artillery');
    return sel.length ? sel : this.playerUnits().filter((u) => u.type === 'artillery');
  }

  // ------------------------------------------------------------ actions

  doBombard(x, y) {
    const cands = this.bombardCandidates();
    // Without an explicit selection, commit one battery per click so the player can stagger barrages.
    const explicit = this.selectedUnits().some((u) => u.type === 'artillery');
    const ready = cands.filter((u) => u.cooldown <= 0 && !u.barrage && inRange(u, x, y));
    const use = explicit ? ready : ready.slice(0, 1);
    const n = orderBarrage(this.state, use, x, y);
    if (n) this.speak('bombard', use);
    if (n) pushMessage(this.state, `${n} batter${n > 1 ? 'ies' : 'y'} opening fire`, 'info');
    else if (this.state.barrageLimit && this.state.barrageLimit[PLAYER] <= 0) this.refuse('The guns have no shells left');
    else if (!cands.length) this.refuse('We have no artillery');
    else if (this.state.resources[PLAYER].ammo < UNIT_TYPES.artillery.shellAmmo) this.refuse(`Not enough ammunition: each shell costs ${UNIT_TYPES.artillery.shellAmmo}`);
    else if (cands.every((u) => Math.hypot(u.x - x, u.y - y) < UNIT_TYPES.artillery.artyMinRange)) this.refuse(`Too close for the guns (minimum ${UNIT_TYPES.artillery.artyMinRange} tiles)`);
    else if (cands.every((u) => Math.hypot(u.x - x, u.y - y) > UNIT_TYPES.artillery.artyRange)) this.refuse(`Out of range: the guns reach ${UNIT_TYPES.artillery.artyRange} tiles. Move a battery forward`);
    else if (cands.filter((u) => inRange(u, x, y)).every((u) => u.barrage)) this.refuse('The batteries in range are already firing');
    else if (cands.filter((u) => inRange(u, x, y)).every((u) => u.barrage || u.cooldown > 0)) this.refuse(`The batteries in range are reloading (ready in ${Math.ceil(Math.min(...cands.filter((u) => inRange(u, x, y)).map((u) => u.barrage ? 99 : u.cooldown)))} s)`);
    else this.refuse('No battery ready and in range');
  }

  /** Why there can be no air raid now (a sentence), or null: one is ready and the sky is clear. still: without the
   *  seconds to wait (for the tooltip, which would flicker if its text changed every second) */
  airRefusal(still = false) {
    const s = this.state, g = grounded(s), w = airWait(s, PLAYER);
    if (s.truce) return 'No air raids: it is Christmas Day';
    if (g === 'night') return 'The bombers cannot fly at night';
    if (g === 'weather') return 'The bombers are grounded: the weather is too bad to fly';
    if (w > 0) return still ? 'The bombers are rearming: the time left is under the button' : `The bombers are rearming: ready in ${clock(w)}`;
    return null;
  }
  /** The Air raid button (or its key): the target mode, or a word on why not. */
  airButton() {
    if (!this.allows('air')) return;
    if (this.mode === 'air') { this.setMode(null); return; }
    const why = this.airRefusal();
    if (why) { this.refuse(why); return; }
    this.setMode('air');
  }
  doAirRaid(x, y) {
    const why = this.airRefusal();
    if (why) { this.refuse(why); return; }
    if (orderAirRaid(this.state, PLAYER, x, y)) this.sound.ui('click');
  }
  /** Per frame: the button's ring (how near the next raid is), and whether it can be pressed. */
  airHud() {
    const s = this.state, b = this._airBtn || (this._airBtn = $('air-btn'));
    if (!b) return;
    const hide = !s || !airForce(s) || !!s.truce || !!s.match || !this.app.started; // (only in a skirmish, and at Amiens)
    if (b.classList.contains('hidden') !== hide) b.classList.toggle('hidden', hide);
    if (hide) { if (this.mode === 'air') this.setMode(null); return; }
    const w = airWait(s, PLAYER), g = grounded(s), ready = airReady(s, PLAYER);
    const k = Math.max(0, Math.min(1, 1 - w / airSpan(s))).toFixed(3), sec = Math.ceil(w);
    const key = `${k}|${sec}|${g}|${ready}|${this.mode === 'air'}`;
    if (this._airKey === key) return;
    this._airKey = key;
    b.style.setProperty('--air', k);
    b.classList.toggle('ready', ready);
    b.classList.toggle('cooling', w > 0);
    b.classList.toggle('grounded', !!g);
    b.classList.toggle('active', this.mode === 'air');
    b.querySelector('.air-t').textContent = w > 0 ? clock(w) : g === 'night' ? 'Night' : g ? 'Weather' : 'Ready';
    const tip = `Air raid (Z): one bomber drops two heavy bombs on a target. Free, every ${AIR_HOURS} hours of the day, by day and in a clear sky only. ` +
      (this.airRefusal(true) || 'Ready: click, then click the target.');
    if (b.title !== tip) b.title = tip; // (set only when it says something new: setting it again restarts the tooltip)
    if (this.mode === 'air' && !ready) this.setMode(null);
  }

  /** Christmas Day: Bury or Football, for the rifle squads selected (or a word on what to select). */
  truceMode(m) { if (m === 'football' && (this.state.match || this.state.pendingMatch)) { this.refuse('A match is already being played'); return; } if (this.selectedUnits().some((u) => u.type === 'rifle')) this.setMode(this.mode === m ? null : m); else this.refuse(m === 'bury' ? 'Select rifle squads to bury the fallen' : 'Select a rifle squad to play football'); }

  /** Christmas Day: send the selected rifle squads to bury the fallen near (x, y). */
  doBury(x, y) {
    const units = this.selectedUnits().filter((u) => u.type === 'rifle');
    if (!units.length) { this.refuse('Only rifle squads can bury the fallen'); return; }
    if (!this.state.decals.some((d) => !d.grave && !d.part && Math.hypot(d.x - x, d.y - y) < 2.2)) { this.refuse('No one lies there to bury'); return; }
    orderMove(this.state, units, x, y);
    for (const u of units) { u.bury = { x, y }; u.mingle = null; }
    this.speak('move', units);
  }
  /** Christmas Day: a match at (x, y), one of the selected squads against the nearest German squad. */
  doFootball(x, y) {
    const s = this.state, chosen = this.selectedUnits().filter((u) => u.type === 'rifle');
    if (s.match || s.pendingMatch) { this.refuse('A match is already being played'); return; }
    if (s.campaign && s.campaign.recalled) { this.refuse('The flare has gone up: no more football today'); return; }
    if (!chosen.length) return;
    // our men (the selected first) and the Saxons nearest the place gather for a match there (truce.js)
    if (!gatherForMatch(s, x, y, chosen.map((u) => u.id))) { this.refuse('Not enough men of both sides to play'); return; }
    this.speak('move', chosen);
  }

  doCharge(x, y) {
    const units = this.selectedUnits().filter((u) => u.type === 'rifle');
    if (!units.length) { this.refuse('Only rifle squads can charge'); return; }
    orderMove(this.state, units, x, y, 'charge');
    this.speak('charge', units);
  }

  /** Zoom by a factor about the middle of the open screen (the + and - keys). */
  zoomBy(f) {
    const r = this.r, cx = r.vw / 2, cy = (r.vh + r.insets.top - r.insets.bottom) / 2;
    const before = r.screenToWorld(cx, cy);
    r.cam.zoom *= f; r.clampCam();
    const after = r.screenToWorld(cx, cy);
    r.cam.x += r.M * (before.x - after.x); r.cam.y += before.y - after.y; r.clampCam();
  }

  /** Unit groups 1-9: keep the selection as group n (set), or select group n - pressed twice quickly, look at it. */
  group(n, set) {
    const g = this.groups || (this.groups = {});
    if (set) {
      const ids = [...this.selected].filter((id) => this.playerUnits().some((u) => u.id === id));
      for (const k in g) g[k] = g[k].filter((id) => !ids.includes(id)); // (a unit belongs to one group)
      g[n] = ids;
      pushMessage(this.state, ids.length ? `Group ${n}: ${ids.length} unit${ids.length > 1 ? 's' : ''}` : `Group ${n} cleared`, 'info');
      return;
    }
    const units = (g[n] || []).map((id) => this.playerUnits().find((u) => u.id === id)).filter(Boolean);
    if (!units.length) return;
    const now = performance.now(), again = this.lastGroup === n && now - this.lastGroupAt < 400;
    this.lastGroup = n; this.lastGroupAt = now;
    this.selected = new Set(units.map((u) => u.id)); this.setMode(null);
    if (again) { const x = units.reduce((a, u) => a + u.x, 0) / units.length, y = units.reduce((a, u) => a + u.y, 0) / units.length; this.r.centerOn(x, y); }
  }
  /** The group a unit belongs to (for its badge), or 0. */
  groupOf(id) { const g = this.groups; if (g) for (const k in g) if (g[k].includes(id)) return +k; return 0; }

  /** One of the units answers the order (voice + speech bubble). */
  speak(kind, units) {
    if (!units || !units.length) return;
    if (this.state.truce && (kind === 'select' || kind === 'move' || kind === 'halt')) kind = 'xmas'; // (Christmas greetings)
    // a tank answers with its engine and tracks (one at a time: a new one cuts the last short), not a voice
    if (units.some((u) => u.type === 'tank') && (kind === 'select' || kind === 'move' || kind === 'charge')) {
      this.sound.play('tank', 1);
      units = units.filter((u) => u.type !== 'tank');
      if (!units.length) return;
    }
    if (kind === 'charge') this.sound.charge();
    if (!this.voices) return;
    // the unit nearest the middle of the screen answers, so its speech bubble is in view
    const cx = this.r.vw / 2, cy = this.r.vh / 2;
    let u = units[0], bd = Infinity;
    for (const x of units) {
      const p = this.r.mapToScreen(x.x, x.y, 8);
      const d = Math.hypot(p.x - cx, p.y - cy);
      if (d < bd) { bd = d; u = x; }
    }
    this.voices.bark(u, u.nation || this.state.nations[u.team], kind); // (a Saxon at our orders on Christmas Day answers in German)
  }

  halt() {
    if (!this.allows('halt')) return;
    const units = this.selectedUnits();
    orderHalt(this.state, units);
    this.speak('halt', units);
  }

  doRecruit(type) {
    if (!this.allows('recruit')) return;
    const RECRUIT_QUEUE = 99; // (how many units may wait in the recruiting queue)
    const s = this.state, q = s.recruitQueue || (s.recruitQueue = []);
    // within the cool-down (or behind others already waiting): into the queue, raised in turn (up to RECRUIT_QUEUE waiting)
    // a queued unit is paid for at once (so the stores show what is left to spend); removing it refunds it
    if (q.length || s.time - ((s.recruitAt && s.recruitAt[PLAYER]) ?? -1e9) < RECRUIT_COOLDOWN) {
      const t = UNIT_TYPES[type];
      if (q.length >= RECRUIT_QUEUE) { this.refuse('The recruiting queue is full'); return; }
      if (t.special && !(s.special && s.special[type])) return;
      if (!canAfford(s.resources[PLAYER], t.cost)) { this.refuse(`${t.name}: Not enough resources`); return; }
      pay(s.resources[PLAYER], t.cost);
      q.push(type);
      return;
    }
    this.raise(type);
  }
  /** Take one waiting unit of this kind off the end of the queue, and give back what it cost. */
  unqueue(type) {
    const s = this.state, q = s.recruitQueue || [], i = q.lastIndexOf(type);
    if (i < 0) return;
    q.splice(i, 1);
    const res = s.resources[PLAYER], c = UNIT_TYPES[type].cost;
    for (const k of Object.keys(c)) res[k] += c[k];
  }
  /** Raise one unit now (from a button or a key, or prepaid from the queue). Returns true if it was raised. */
  raise(type, prepaid = false) {
    const r = buyUnit(this.state, PLAYER, type, prepaid);
    if (r === 'Still raising the last unit') return false; // (pressed again within the cool-down: nothing to say)
    if (typeof r === 'string') {
      if (!prepaid) this.refuse(`${UNIT_TYPES[type].name}: ${r}`); // (pressed just now: refused)
      else if (!this._heldMsg) pushMessage(this.state, `${UNIT_TYPES[type].name}: ${r}`, 'warn'); // (the queue waiting: said once, quietly)
      this._heldMsg = prepaid; return false;
    }
    this._heldMsg = false;
    pushMessage(this.state, `${UNIT_TYPES[type].name} raised at HQ`, 'info');
    // a unit from the queue with more still waiting behind it reports in only when nobody is speaking and no new
    // unit has for a few seconds (a long queue is not a chorus); the last one out always does
    const more = prepaid && (this.state.recruitQueue || []).length > 1;
    const now = performance.now();
    if (!more || (!(this.voices && this.voices.talking(now)) && now - (this._recruitVoice || 0) > 4000)) { this.speak('recruit', [r]); this._recruitVoice = now; }
    return true;
  }

  paint(x, y) {
    const type = this.mode.slice(6);
    const key = Math.floor(x) + ',' + Math.floor(y);
    if (this.lastPainted === key) return;
    this.lastPainted = key;
    const r = placeBuild(this.state, PLAYER, type, x, y);
    if (!r.ok && !this.painting) this.refuse(r.reason);
  }

  selectAt(sx, sy, additive) {
    let best = null, bd = 22;
    for (const u of this.playerUnits()) {
      const p = this.r.mapToScreen(u.x, u.y, 8);
      const d = Math.hypot(p.x - sx, p.y - sy) / this.r.cam.zoom;
      if (d < bd) { bd = d; best = u; }
    }
    if (!additive) this.selected.clear();
    if (best) {
      if (additive && this.selected.has(best.id)) this.selected.delete(best.id);
      else this.selected.add(best.id);
    }
  }

  selectBox(b, additive) {
    if (!additive) this.selected.clear();
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    for (const u of this.playerUnits()) {
      const p = this.r.mapToScreen(u.x, u.y, 6);
      if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) this.selected.add(u.id);
    }
  }

  centerOnFront() {
    this.r.fitMap(this.state.map);
    const sv = this.state.map.startView;
    if (sv) {
      // a valley level: its own rectangle as the camera's limits from the very first frame, and a closer
      // opening view, so the black beyond the map never shows while it loads
      if (this.state.map.band) { this.r.view = this.r.bandRect(this.state.map); this.r.cam.zoom = Math.max(this.r.cam.zoom, 1); }
      this.r.centerOn(sv.x, sv.y); return;
    }
    const f = frontLine(this.state.map, PLAYER);
    const xs = f.filter((x) => x >= 0);
    const x = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : (teamDir(PLAYER) > 0 ? 18 : 45);
    this.r.centerOn(x + 6 * teamDir(PLAYER), this.state.map.h / 2);
  }

  /** Player unit under a screen point (touch uses a larger radius), or null. */
  unitAt(sx, sy, radius = 22) {
    let best = null, bd = radius;
    for (const u of this.playerUnits()) {
      const p = this.r.mapToScreen(u.x, u.y, 8);
      const d = Math.hypot(p.x - sx, p.y - sy) / this.r.cam.zoom;
      if (d < bd) { bd = d; best = u; }
    }
    return best;
  }

  /** Every player unit of the same type as u that is on screen (double-click / double-tap). */
  selectSameType(u) {
    this.selected.clear();
    for (const x of this.playerUnits()) {
      if (x.type !== u.type) continue;
      const p = this.r.mapToScreen(x.x, x.y, 8);
      if (x === u || (p.x >= 0 && p.y >= 0 && p.x <= this.r.vw && p.y <= this.r.vh)) this.selected.add(x.id);
    }
  }

  /** Order selected units to (x, y) with a ground marker, as a right-click does. */
  moveSelected(x, y, kind = 'move') {
    const units = this.selectedUnits();
    if (!units.length) return false;
    if (!this.allows(kind)) return true;
    const mv = kind === 'charge' ? units.filter((u) => u.type === 'rifle') : units;
    if (!mv.length) { this.refuse('Only rifle squads can charge'); return true; }
    orderMove(this.state, mv, x, y, kind);
    for (const u of mv) u.told = this.state.time; // (Christmas Day: a man the player has moved is left to it a while)
    // a third of infantry move orders are answered by marching boots (crunching snow in winter) instead
    // of a voice; charges always get their shout, whistle and battle cry
    if (kind !== 'charge' && mv.some((u) => u.type !== 'artillery' && u.type !== 'tank') && Math.random() < 0.33) this.sound.play(this.state.season === 'winter' ? 'bootsSnow' : 'boots', 1);
    else this.speak(kind === 'charge' ? 'charge' : 'move', mv);
    this.state.effects.push({ type: 'boom', x, y, age: 0.55, life: 0.7 });
    if (kind !== 'charge') this.goAnim = performance.now(); // (the move pointer answers: pressed home, a ripple spreading from its ring)
    return true;
  }

  /**
   * Touch: tap = select a unit, or move the selection to the tapped ground; one-finger drag = scroll;
   * pinch / two fingers = zoom and scroll; press and hold then drag = box-select; in Charge / Bombard /
   * build modes a tap (or drag, for building) acts on the map as a left click does.
   */
  bindTouch() {
    const cv = this.r.canvas;
    const HOLD = 420, SLOP = 10;
    let t = null; // gesture state
    const pt = (touch) => { const r = cv.getBoundingClientRect(); return { x: touch.clientX - r.left, y: touch.clientY - r.top }; };
    const pinchInfo = (e) => {
      const a = pt(e.touches[0]), b = pt(e.touches[1]);
      return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
    };
    const startPinch = (e) => {
      clearTimeout(t && t.timer);
      const p = pinchInfo(e);
      this.dragBox = null; this.painting = false;
      t = { pinch: true, d0: p.dist, z0: this.r.cam.zoom, anchor: this.r.screenToWorld(p.mid.x, p.mid.y) };
    };
    cv.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this.touchMode = true;
      this.sound.init();
      if (e.touches.length >= 2) { startPinch(e); return; }
      const p = pt(e.touches[0]);
      const m = this.r.screenToMap(p.x, p.y);
      this.hover = m;
      t = { x0: p.x, y0: p.y, x: p.x, y: p.y, cx: this.r.cam.x, cy: this.r.cam.y, moved: false, box: false, held: false };
      if (this.mode && this.mode.startsWith('build:')) {
        this.lastPainted = null; this.paint(m.x, m.y); this.painting = true; t.build = true;
        return;
      }
      // press and hold (without moving) starts a selection box
      t.timer = setTimeout(() => {
        if (!t || t.moved || t.pinch) return;
        t.held = true; t.box = true;
        this.dragBox = { x0: t.x, y0: t.y, x1: t.x, y1: t.y, shift: false };
        if (navigator.vibrate) navigator.vibrate(15);
      }, HOLD);
    }, { passive: false });
    cv.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (!t) return;
      if (e.touches.length >= 2) {
        if (!t.pinch) startPinch(e);
        const p = pinchInfo(e);
        this.r.cam.zoom = t.z0 * (p.dist / t.d0);
        this.r.clampCam();
        // keep the world point that was under the fingers under their midpoint (zoom + pan together)
        const now = this.r.screenToWorld(p.mid.x, p.mid.y);
        this.r.cam.x += this.r.M * (t.anchor.x - now.x); this.r.cam.y += t.anchor.y - now.y;
        this.r.clampCam();
        return;
      }
      if (t.pinch) return; // lifting one finger of a pinch should not start a pan
      const p = pt(e.touches[0]);
      t.x = p.x; t.y = p.y;
      if (Math.hypot(p.x - t.x0, p.y - t.y0) > SLOP) t.moved = true;
      this.hover = this.r.screenToMap(p.x, p.y);
      if (t.build) { this.paint(this.hover.x, this.hover.y); return; }
      if (t.box) { this.dragBox.x1 = p.x; this.dragBox.y1 = p.y; return; }
      if (t.moved) {
        clearTimeout(t.timer);
        this.r.cam.x = t.cx - (p.x - t.x0) / this.r.cam.zoom;
        this.r.cam.y = t.cy - (p.y - t.y0) / this.r.cam.zoom;
        this.r.clampCam();
      }
    }, { passive: false });
    const end = (e) => {
      e.preventDefault();
      if (!t || e.touches.length > 0) return; // wait until every finger is up
      clearTimeout(t.timer);
      const g = t; t = null;
      this.painting = false;
      this.hover = null;
      if (g.pinch || g.build) return;
      if (g.box) {
        const b = this.dragBox; this.dragBox = null;
        if (Math.abs(b.x1 - b.x0) > 8 || Math.abs(b.y1 - b.y0) > 8) this.selectBox(b, false);
        else { const u = this.unitAt(g.x0, g.y0, 34); if (u) this.selected.add(u.id); } // hold on a unit: add it
        return;
      }
      if (g.moved) return; // it was a scroll
      // a tap
      const m = this.r.screenToMap(g.x0, g.y0);
      if (this.mode === 'air') { this.doAirRaid(m.x, m.y); this.setMode(null); return; }
      if (this.mode === 'bombard') { this.doBombard(m.x, m.y); this.setMode(null); return; }
      if (this.mode === 'charge') { this.doCharge(m.x, m.y); this.setMode(null); return; }
      if (this.mode === 'bury') { this.doBury(m.x, m.y); this.setMode(null); return; }
      if (this.mode === 'football') { this.doFootball(m.x, m.y); this.setMode(null); return; }
      const u = this.unitAt(g.x0, g.y0, 34);
      if (u) {
        const now = performance.now();
        if (this.lastTap && this.lastTap.id === u.id && now - this.lastTap.t < 400) { this.selectSameType(u); this.lastTap = null; return; }
        this.lastTap = { id: u.id, t: now };
        this.selected.clear(); this.selected.add(u.id); return;
      }
      this.moveSelected(m.x, m.y);
    };
    cv.addEventListener('touchend', end, { passive: false });
    cv.addEventListener('touchcancel', (e) => { if (t) clearTimeout(t.timer); t = null; this.dragBox = null; this.painting = false; e.preventDefault(); }, { passive: false });

    // minimap: tap or drag to move the camera
    const mm = $('minimap');
    const mmTouch = (e) => {
      e.preventDefault();
      const r = mm.getBoundingClientRect(), p = e.touches[0];
      const w = this.r.minimapToWorld((p.clientX - r.left) * (mm.width / mm.clientWidth), (p.clientY - r.top) * (mm.height / mm.clientHeight));
      if (w) { this.r.cam.x = this.r.M * w.x; this.r.cam.y = w.y; this.r.clampCam(); }
    };
    mm.addEventListener('touchstart', mmTouch, { passive: false });
    mm.addEventListener('touchmove', mmTouch, { passive: false });
  }

  // ------------------------------------------------------------ input

  bindInput() {
    const cv = this.r.canvas;
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('mouseenter', () => { this.mouse.inside = true; });
    cv.addEventListener('mousemove', () => { this.touchMode = false; }, { once: false, passive: true });
    cv.addEventListener('mouseleave', () => { this.mouse.inside = false; this.hover = null; });

    cv.addEventListener('mousedown', (e) => {
      this.sound.init();
      const m = this.r.screenToMap(e.offsetX, e.offsetY);
      if (e.button === 1) { this.panDrag = { x: e.offsetX, y: e.offsetY, cx: this.r.cam.x, cy: this.r.cam.y }; e.preventDefault(); return; }
      if (e.button === 2) {
        if (this.mode) { this.setMode(null); return; }
        this.moveSelected(m.x, m.y, e.ctrlKey || e.metaKey ? 'charge' : 'move');
        return;
      }
      if (e.button !== 0) return;
      if (this.mode && this.mode.startsWith('build:')) {
        this.lastPainted = null;
        if (e.altKey) { cancelBuild(this.state, PLAYER, m.x, m.y); return; }
        this.paint(m.x, m.y);
        this.painting = true;
        return;
      }
      if (this.mode === 'air') { this.doAirRaid(m.x, m.y); this.setMode(null); return; }
      if (this.mode === 'bombard') { this.doBombard(m.x, m.y); if (!e.shiftKey) this.setMode(null); return; }
      if (this.mode === 'charge') { this.doCharge(m.x, m.y); this.setMode(null); return; }
      if (this.mode === 'bury') { this.doBury(m.x, m.y); this.setMode(null); return; }
      if (this.mode === 'football') { this.doFootball(m.x, m.y); this.setMode(null); return; }
      this.dragBox = { x0: e.offsetX, y0: e.offsetY, x1: e.offsetX, y1: e.offsetY, shift: e.shiftKey };
    });

    window.addEventListener('mousemove', (e) => {
      const rect = cv.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      this.mouse.x = sx; this.mouse.y = sy;
      this.hover = this.r.screenToMap(sx, sy);
      if (this.panDrag) {
        this.r.cam.x = this.panDrag.cx - (sx - this.panDrag.x) / this.r.cam.zoom;
        this.r.cam.y = this.panDrag.cy - (sy - this.panDrag.y) / this.r.cam.zoom;
        this.r.clampCam();
      }
      if (this.dragBox) { this.dragBox.x1 = sx; this.dragBox.y1 = sy; }
      if (this.painting && this.mode && this.mode.startsWith('build:')) this.paint(this.hover.x, this.hover.y);
    });

    cv.addEventListener('dblclick', (e) => {
      if (this.mode) return;
      const r = cv.getBoundingClientRect();
      const u = this.unitAt(e.clientX - r.left, e.clientY - r.top);
      if (u) this.selectSameType(u);
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 1) this.panDrag = null;
      if (e.button !== 0) return;
      this.painting = false;
      if (this.dragBox) {
        const b = this.dragBox;
        if (Math.abs(b.x1 - b.x0) < 5 && Math.abs(b.y1 - b.y0) < 5) this.selectAt(b.x0, b.y0, b.shift);
        else this.selectBox(b, b.shift);
        this.dragBox = null;
      }
    });

    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const before = this.r.screenToWorld(e.offsetX, e.offsetY);
      this.r.cam.zoom *= e.deltaY < 0 ? 1.12 : 1 / 1.12;
      this.r.clampCam();
      const after = this.r.screenToWorld(e.offsetX, e.offsetY);
      this.r.cam.x += this.r.M * (before.x - after.x);
      this.r.cam.y += before.y - after.y;
      this.r.clampCam();
    }, { passive: false });

    const mm = $('minimap');
    const mmJump = (e) => {
      const w = this.r.minimapToWorld(e.offsetX * (mm.width / mm.clientWidth), e.offsetY * (mm.height / mm.clientHeight));
      if (w) { this.r.cam.x = this.r.M * w.x; this.r.cam.y = w.y; this.r.clampCam(); }
    };
    let mmDown = false;
    mm.addEventListener('mousedown', (e) => { mmDown = true; mmJump(e); });
    mm.addEventListener('mousemove', (e) => { if (mmDown) mmJump(e); });
    window.addEventListener('mouseup', () => { mmDown = false; });

    // (Ctrl or Cmd held: a right-click charges, and the pointer shows it)
    window.addEventListener('keydown', (e) => { if (e.key === 'Control' || e.key === 'Meta') this.ctrlHeld = true; });
    window.addEventListener('keyup', (e) => { if (e.key === 'Control' || e.key === 'Meta') this.ctrlHeld = false; });
    window.addEventListener('blur', () => { this.ctrlHeld = false; });
    window.addEventListener('keydown', (e) => {
      if (e.repeat && !['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(e.key.toLowerCase())) return;
      this.sound.init();
      const k = e.key.toLowerCase();
      this.keys.add(k);
      if (k === 'f1' || k === '?') { e.preventDefault(); this.app.toggleHelp(); return; }
      if (!this.app.overlayOpen() || k === 'p') {
        // groups: Ctrl (or Shift) + 1-9 keeps the selection as that group; the number alone selects it, twice in a row
        // brings the camera to it
        const dig = /^Digit([1-9])$/.exec(e.code || '') || /^Numpad([1-9])$/.exec(e.code || '');
        if (dig) { e.preventDefault(); this.group(+dig[1], e.ctrlKey || e.metaKey || e.shiftKey); return; }
        switch (k) {
          case '+': case '=': case 'pageup': e.preventDefault(); this.zoomBy(1.18); break;
          case '-': case '_': case 'pagedown': e.preventDefault(); this.zoomBy(1 / 1.18); break;
          case 'p': this.app.togglePause(); break;
          case 'escape': if (this.mode) this.setMode(null); else this.selected.clear(); break;
          case 'c': if (this.state.truce) this.refuse('No charging: it is Christmas Day'); else if (this.selectedUnits().some((u) => u.type === 'rifle')) this.setMode('charge'); else this.refuse('Select rifle squads to charge'); break;
          case 'b': if (!this.state.truce) this.setMode('bombard'); break;
          case 'z': if (airForce(this.state)) this.airButton(); break;
          case 'g': if (this.state.truce) this.truceMode('bury'); break;
          case 'k': if (this.state.truce) this.truceMode('football'); break;
          case 't': this.setMode('build:trench'); break;
          case 'u': this.setMode('build:upgrade'); break;
          case 'x': this.setMode('build:wire'); break;
          case 'h': this.halt(); break;
          case 'q': this.selected = new Set(this.playerUnits().filter((u) => u.type === 'rifle').map((u) => u.id)); break;
          case 'r': this.doRecruit('rifle'); break;
          case 'm': this.doRecruit('mg'); break;
          case 'f': this.doRecruit('artillery'); break;
          case 'v': if (this.state.special && this.state.special.tank) this.doRecruit('tank'); break;
          case ' ': e.preventDefault(); this.centerOnFront(); break;
        }
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  bindButtons() {
    document.querySelectorAll('[data-recruit]').forEach((b) => {
      b.addEventListener('click', () => this.doRecruit(b.dataset.recruit));
      // right-click: take one of this kind off the queue
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); this.unqueue(b.dataset.recruit); });
    });
    document.querySelectorAll('[data-build]').forEach((b) => b.addEventListener('click', () => {
      const m = 'build:' + b.dataset.build;
      this.setMode(this.mode === m ? null : m);
    }));
    $('air-btn')?.addEventListener('click', (e) => { e.stopPropagation(); this.sound.init(); this.airButton(); });
    document.querySelectorAll('[data-cmd]').forEach((b) => b.addEventListener('click', () => {
      const c = b.dataset.cmd;
      if (c === 'halt') this.halt();
      else if (c === 'deselect') { this.setMode(null); this.selected.clear(); }
      else if (c === 'allinf') this.selected = new Set(this.playerUnits().filter((u) => u.type === 'rifle').map((u) => u.id));
      else if (c === 'bury' || c === 'football') this.truceMode(c);
      else this.setMode(this.mode === c ? null : c);
    }));
    for (const [type, t] of Object.entries(UNIT_TYPES)) {
      const b = document.querySelector(`[data-recruit="${type}"]`);
      b.title = t.desc;
      b.querySelector('small').textContent = costText(t.cost);
    }
    for (const [type, t] of Object.entries(BUILD)) {
      const b = document.querySelector(`[data-build="${type}"]`);
      b.title = t.desc;
      b.querySelector('small').textContent = `${t.supplies} supplies / tile`;
    }
  }

  // ------------------------------------------------------------ per frame

  update(dt) {
    this.gateSelection();
    // camera scrolling
    const sp = 700 * dt / this.r.cam.zoom;
    let dx = 0, dy = 0;
    if (this.keys.has('a') || this.keys.has('arrowleft')) dx -= sp;
    if (this.keys.has('d') || this.keys.has('arrowright')) dx += sp;
    if (this.keys.has('w') || this.keys.has('arrowup')) dy -= sp;
    if (this.keys.has('s') || this.keys.has('arrowdown')) dy += sp;
    // no edge scrolling in the tutorial: its camera frames each step, and a resting mouse must not move it
    if (this.mouse.inside && !this.touchMode && !this.dragBox && !this.panDrag && !this.app.overlayOpen() && !this.state.tutorial) {
      // edge-scroll band: wider on big screens (24 px up to 64 px)
      const m = Math.max(24, Math.min(64, Math.max(this.r.vw, this.r.vh) * 0.035));
      const ex = this.mouse.x < m ? -1 : this.mouse.x > this.r.vw - m ? 1 : 0, ey = this.mouse.y < m ? -1 : this.mouse.y > this.r.vh - m ? 1 : 0;
      dx += ex * sp; dy += ey * sp;
      // (the pointer shows which way the view is scrolling: n, ne, e, ...)
      this.edgeDir = ex || ey ? (ey < 0 ? 'n' : ey > 0 ? 's' : '') + (ex < 0 ? 'w' : ex > 0 ? 'e' : '') : '';
    } else this.edgeDir = '';
    if (dx || dy) { this.r.cam.x += dx; this.r.cam.y += dy; this.r.clampCam(); }
    // at the map's end the pointer says so: the arrow only the way the view still moves, or (it moves no further)
    // the arrow against a bar
    this.edgeShown = this.edgeDir;
    if (this.edgeDir) {
      const c = this.r.cam, can = (ax, d) => { const v = c[ax]; c[ax] += d; this.r.clampCam(); const ok = Math.abs(c[ax] - v) > 0.01; c[ax] = v; return ok; };
      const ey = this.edgeDir.includes('n') ? -1 : this.edgeDir.includes('s') ? 1 : 0, ex = this.edgeDir.includes('w') ? -1 : this.edgeDir.includes('e') ? 1 : 0;
      const my = ey && can('y', ey), mx = ex && can('x', ex);
      this.edgeShown = mx || my ? (my ? (ey < 0 ? 'n' : 's') : '') + (mx ? (ex < 0 ? 'w' : 'e') : '') : 'end-' + this.edgeDir;
    }
    if (this.mouse.inside && (dx || dy)) this.hover = this.r.screenToMap(this.mouse.x, this.mouse.y);

    // prune dead selections
    for (const id of this.selected) if (!this.state.units.some((u) => u.id === id)) this.selected.delete(id);
    // newly selected units answer (whichever way they were selected: click, tap, box, keys, buttons)
    const added = [...this.selected].filter((id) => !this.prevSel.has(id));
    if (added.length) this.speak('select', added.map((id) => this.state.units.find((u) => u.id === id)).filter(Boolean));
    this.prevSel = new Set(this.selected);
    // a squad coming under fire in the open calls out (only when it is on screen)
    if (this.voices) {
      this.prevPinned = this.prevPinned || new Set();
      for (const u of this.playerUnits()) {
        if (u.pinned && !this.prevPinned.has(u.id)) {
          const p = this.r.mapToScreen(u.x, u.y, 8);
          if (p.x > 0 && p.y > 0 && p.x < this.r.vw && p.y < this.r.vh) this.voices.bark(u, this.state.nations[PLAYER], 'pinned');
        }
      }
      this.prevPinned = new Set(this.playerUnits().filter((u) => u.pinned).map((u) => u.id));
    }

    this.recruitCooldown();
    this.airHud();
    this.updateCursor();
    this.hudTimer -= dt;
    if (this.hudTimer <= 0) { this.hudTimer = 0.15; this.updateHud(); }
  }

  /**
   * Every frame: the recruiting cool-down drawn on the recruit buttons (a veil drawn back from left to right
   * as the next unit becomes ready), and the next unit waiting in the queue raised the moment it is over.
   */
  /**
   * The pointer over the battlefield: the bayonet in Charge mode (or with Ctrl held, when a right-click charges); with
   * units selected and the pointer over open ground (not one of our units, which a click would select), the move
   * pointer; otherwise the cartridge. Moving the map: the four-way cross while it is dragged, an arrow while it scrolls at an edge
   * (the way it still can; at the map's end, the arrow against a bar).
   */
  updateCursor() {
    if (!this._goPre && typeof Image !== 'undefined') { // (the animation's frames fetched before they are first needed)
      this._goPre = []; const hi = (window.devicePixelRatio || 1) > 1 ? '@2x' : '';
      for (let k = 1; k <= 5; k++) { const im = new Image(); im.src = `assets/ui/cursor-move-go${k}${hi}.png`; this._goPre.push(im); }
    }
    const cv = $('view');
    let c = '';
    // moving the map: dragging it (the middle button) the four-way cross; at the screen's edge, an arrow the way it scrolls
    const go = this.goAnim !== undefined ? performance.now() - this.goAnim : 1e9; // a move just ordered: its pointer's five frames
    if (go < 450 && this.mouse.inside && !this.touchMode) c = 'move-go' + (1 + Math.min(4, Math.floor(go / 90)));
    else if (this.panDrag && !this.touchMode) c = 'pan';
    else if (this.edgeDir && this.mouse.inside && !this.touchMode && !this.dragBox) c = 'scroll-' + (this.edgeShown || this.edgeDir);
    else if (this.mouse.inside && !this.touchMode && !this.dragBox && !this.panDrag) {
      if (this.mode === 'charge' || this.mode === 'bury' || this.mode === 'football') c = this.mode;
      else if (this.mode === 'air') c = 'bombard';
      else if (this.mode === 'bombard') { const m = this.r.screenToMap(this.mouse.x, this.mouse.y), st = this.bombardState(m.x, m.y); c = st === 'ok' ? 'bombard' : 'bombard-' + st; } // the gun-sight: ready, waiting, or out of reach
      else if (!this.mode) {
        const sel = this.selectedUnits();
        if (sel.length) {
          const over = this.unitAt(this.mouse.x, this.mouse.y);
          if (!over || over.team !== PLAYER) c = this.ctrlHeld && sel.some((u) => u.type === 'rifle') ? 'charge' : 'move';
        }
      }
    }
    if ((cv.dataset.cursor || '') !== c) cv.dataset.cursor = c;
  }

  recruitCooldown() {
    const s = this.state, q = s.recruitQueue || (s.recruitQueue = []);
    const since = () => s.time - ((s.recruitAt && s.recruitAt[PLAYER]) ?? -1e9);
    // (a paid-for unit that cannot be raised yet, headquarters under attack, keeps its place at the front)
    if (q.length && since() >= RECRUIT_COOLDOWN && this.raise(q[0], true)) q.shift();
    const cd = Math.max(0, Math.min(1, 1 - since() / RECRUIT_COOLDOWN));
    if (cd === this._cd) return;
    this._cd = cd;
    for (const b of this._recruitBtns || (this._recruitBtns = [...document.querySelectorAll('[data-recruit]')])) {
      b.style.setProperty('--cd', cd.toFixed(4)); b.classList.toggle('cooling', cd > 0);
    }
  }

  updateHud() {
    const s = this.state;
    const res = s.resources[PLAYER];
    $('res-men').textContent = fmt(res.men);
    $('res-ammo').textContent = fmt(res.ammo);
    $('res-supplies').textContent = fmt(res.supplies);
    $('supply-timer').textContent = Math.ceil(s.supplyTimer) + 's';
    const terr = territory(s, PLAYER);
    $('territory').textContent = terr.captured;
    $('casualties').textContent = `${s.stats.lost[0]} : ${s.stats.lost[1]}`;

    const threatened = hqThreatened(s, PLAYER);
    const q = s.recruitQueue || (s.recruitQueue = []);
    for (const [type, t] of Object.entries(UNIT_TYPES)) {
      const b = document.querySelector(`[data-recruit="${type}"]`);
      const waiting = q.filter((x) => x === type).length; // (how many of this kind are queued)
      if (b.dataset.queued !== String(waiting)) { b.dataset.queued = String(waiting); b.dataset.qlabel = waiting > 9 ? String(waiting) : `+${waiting}`; b.classList.toggle('queued', waiting > 0); } // (two digits: the number alone)
      if (t.special) b.classList.toggle('hidden', !(s.special && s.special[type])); // (only in a battle that provides it)
      b.disabled = threatened || !(res.men >= t.cost.men && res.ammo >= t.cost.ammo && res.supplies >= t.cost.supplies);
      b.title = threatened ? 'Enemy troops are at our HQ: no new units can be raised until they are driven off' : t.desc;
    }
    for (const [type, t] of Object.entries(BUILD)) {
      document.querySelector(`[data-build="${type}"]`).disabled = res.supplies < t.supplies;
    }
    const rifleImg = document.querySelector('[data-recruit="rifle"] img');
    const por = this.r.portraitOf && s.nations ? this.r.portraitOf(s.nations[PLAYER]) : '';
    if (por && rifleImg.getAttribute('src') !== por) rifleImg.setAttribute('src', por);

    // orders: only those the selected units can carry out
    const chosen = this.selectedUnits();
    const has = (type) => chosen.some((u) => u.type === type);
    const truce = !!s.truce; // (Christmas Day: no fighting orders; burying and football instead)
    const show = {
      charge: has('rifle') && !truce,
      bombard: !truce && (has('artillery') || (!chosen.length && this.playerUnits().some((u) => u.type === 'artillery'))),
      bury: truce,
      football: truce && !s.match && !s.pendingMatch && !(s.campaign && s.campaign.recalled), // (one match at a time; none after the flare)
      halt: chosen.length > 0,
      allinf: true,
      deselect: chosen.length > 0 || !!this.mode,
    };
    for (const [cmd, on] of Object.entries(show)) document.querySelector(`[data-cmd="${cmd}"]`).classList.toggle('hidden', !on);
    // Christmas Day: the order the day's event wants glows, as in the tutorial (Bury while the fallen are to be buried,
    // Football until the match kicks off)
    const ph = truce && s.campaign && !s.campaign.recalled ? s.campaign.phase : null;
    document.querySelector('[data-cmd="bury"]').classList.toggle('tut-glow', ph === 'bury');
    document.querySelector('[data-cmd="football"]').classList.toggle('tut-glow', ph === 'ball' && !s.match && !s.pendingMatch);
    for (const m of ['charge', 'bombard', 'bury', 'football']) if (this.mode === m && !show[m]) this.setMode(null);

    // messages
    const box = $('messages');
    const recent = s.messages.filter((m) => s.time - m.time < 9).slice(-6);
    box.innerHTML = '';
    for (const m of recent) {
      const d = document.createElement('div');
      d.className = m.kind;
      d.textContent = m.text;
      d.style.opacity = Math.min(1, (9 - (s.time - m.time)) / 2);
      box.appendChild(d);
    }

    // selection panel
    const sel = this.selectedUnits();
    const info = $('selection-info');
    if (!sel.length) {
      info.dataset.cards = '';
      info.innerHTML = this.touchMode || matchMedia('(pointer: coarse)').matches
        ? '<div class="muted">Tap a unit to select it, then tap the ground to move. Hold and drag to select a group. ? for help.</div>'
        : '<div class="muted">No units selected. Left-drag to select, right-click to move. Press <kbd>?</kbd> for help.</div>';
    } else {
      const men = sel.reduce((a, u) => a + u.men, 0);
      const parts = []; // the cards alone (no 'n units, m men' line), level with the minimap
      for (const u of sel.slice(0, 12)) {
        const t = UNIT_TYPES[u.type];
        // the status, and its colour (st-...: covered green, exposed amber, in danger red, on the move blue, ...)
        let status = u.pinned ? 'PINNED' : u.order ? (u.order.kind === 'charge' ? 'charging' : 'moving') : u.barrage ? 'firing barrage' : u.digging ? 'digging' : u.inTrench ? 'in trench' : 'in the open';
        let sc = u.pinned ? 'danger' : u.order ? (u.order.kind === 'charge' ? 'charge' : 'move') : u.barrage ? 'fire' : u.digging ? 'busy' : u.inTrench ? 'cover' : 'open';
        if (u.type === 'artillery' && u.cooldown > 0 && !u.barrage) { status = `reloading ${Math.ceil(u.cooldown)}s`; sc = 'fire'; }
        if (u.type === 'mg' && u.packing > 0) { status = 'packing up'; sc = 'busy'; }
        else if (u.type === 'mg' && u.setup > 0 && !u.order) { status = 'setting up'; sc = 'busy'; }
        else if (u.type === 'artillery' && u.bridging) { status = 'laying planks'; sc = 'busy'; }
        else if (u.type === 'artillery' && u.packing > 0) { status = 'limbering up'; sc = 'busy'; }
        else if (u.type === 'artillery' && u.setup > 0 && !u.order) { status = 'unlimbering'; sc = 'busy'; }
        if (u.type === 'tank') {
          const out = !(u.shells > 0) && !(u.mgRounds > 0);
          status = u.stuck === 'ditched' ? 'DITCHED' : u.stuck === 'broken' ? 'BROKEN DOWN' : out ? 'out of ammunition' : `${u.shells} shells · ${u.mgRounds} MG` + (u.order ? ' · moving' : '');
          sc = u.stuck || out ? 'danger' : u.order ? 'move' : 'plain';
        }
        let st = `<span class="st-${sc}">${status}</span>`;
        if (u.type === 'rifle' && (u.stamina ?? 100) < 35) st += ' · <span class="st-winded">winded</span>'; // (charging slowly and fighting weakly until it gets its breath back)
        // MG teams and batteries show their weapon, rifle squads a soldier of the army
        const por = u.type === 'mg' || u.type === 'artillery' || u.type === 'tank' ? `<img class="portrait equip" src="assets/art/card-${u.type}.webp" alt="">`
          : this.r.portraitOf && s.nations ? `<img class="portrait" src="${this.r.portraitOf(s.nations[PLAYER])}" alt="">` : '';
        // a portrait card: its name at the top, the unit's picture large with its men in a corner badge, the status,
        // and the strength and suppression bars at the bottom
        parts.push({ id: u.id, html: `<div class="n" title="${t.name}">${TYPE_MARK[u.type] || ''}${t.short || t.name}</div>${por}<div class="umen" title="Men">${u.men}/${t.men}</div><div class="ubody"><div class="st">${st}</div>
          <div class="bar" title="Strength"><i style="width:${((100 * u.hp) / (t.men * t.hpPerMan)).toFixed(1)}%"></i></div>
          <div class="bar sup" title="Suppression"><i style="width:${Math.round(u.suppression)}%"></i></div></div>` });
      }
      // the cards are kept and only their contents updated (so a card under the pointer stays the same element:
      // it can be clicked, and its highlight and tooltip hold); rebuilt only when the units shown change
      const more = sel.length > 12 ? `+${sel.length - 12} more` : '';
      const cards = [...info.querySelectorAll(':scope > .ucard')];
      const same = info.dataset.cards === parts.map((x) => x.id).join(',') + '|' + more && cards.length === parts.length;
      if (!same) {
        info.innerHTML = parts.map((x) => `<div class="ucard" data-id="${x.id}" title="Click: select only this unit · Shift-click: take it out of the selection"></div>`).join('') + (more ? `<div class="muted">${more}</div>` : '');
        info.dataset.cards = parts.map((x) => x.id).join(',') + '|' + more;
      }
      const els = info.querySelectorAll(':scope > .ucard');
      parts.forEach((x, i) => { const el = els[i]; if (el && el._html !== x.html) { el.innerHTML = x.html; el._html = x.html; } });
    }
  }
}

/** Each kind of unit's mark, as over its men on the battlefield (render.js drawTypeMark): rifles a green diamond, machine
 *  guns a red circle, batteries a yellow triangle, tanks a pink heart. */
const MARK = (inner, fill) => `<svg class="tmark" viewBox="-5 -5 10 10" aria-hidden="true"><${inner} fill="${fill}" stroke="rgba(10,8,6,0.85)" stroke-width="1" stroke-linejoin="round"/></svg>`;
const TYPE_MARK = {
  rifle: MARK('path d="M0 -3.9 L2.9 0 L0 3.9 L-2.9 0 Z"', '#62e062'),
  mg: MARK('circle r="2.9"', '#ff4646'),
  artillery: MARK('path d="M0 -3.4 L3.4 2.7 L-3.4 2.7 Z"', '#ffd84a'),
  tank: MARK('path d="M0 3.4 C-5.4 -0.3 -2.4 -5.1 0 -1.5 C2.4 -5.1 5.4 -0.3 0 3.4 Z"', '#ff7ab8'),
};

function costText(c) {
  const p = [];
  if (c.men) p.push(`${c.men} men`);
  if (c.ammo) p.push(`${c.ammo} ammo`);
  if (c.supplies) p.push(`${c.supplies} sup`);
  return p.join(' · ');
}

export { MAP_W };
