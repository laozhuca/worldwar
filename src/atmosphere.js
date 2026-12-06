// Atmosphere: day/night cycle, dynamic lighting, star-shell flares, rain, fog, film grain, screen shake.
// Purely visual — nothing here affects the simulation.
import { iso } from './render.js';
import { UNIT_TYPES, SEASONS } from './config.js';

const TAU = Math.PI * 2;
const DAY_LENGTH = 420; // seconds of game time per 24h
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// Twilight colours by hours from sunrise / sunset (negative: the sun is below the horizon):
// [hours, colour, strength]
const TWILIGHT = [
  [-1.6, [70, 66, 84], 0],
  [-1.0, [118, 100, 104], 0.18], // muted dusky grey-mauve before sunrise / after sunset
  [-0.4, [196, 134, 96], 0.26], // soft peach at the horizon
  [0.1, [226, 132, 72], 0.34], // warm orange as the sun clears it
  [0.7, [236, 158, 84], 0.3], // orange
  [1.5, [244, 196, 128], 0.16], // pale gold
  [2.4, [250, 220, 176], 0],
]

// Battles begin in plain daylight, well clear of the dawn colours (which fade out by about 08:25).
const START_HOUR = 9;

export function hourOf(time, start = START_HOUR, dayLength = DAY_LENGTH) {
  return (start + (time / dayLength) * 24) % 24;
}

export class Atmosphere {
  constructor() {
    this.light = document.createElement('canvas');
    this.flares = [];
    this.flareTimer = 3;
    this.flakes = [];
    this.shake = 0;
    // the player's choice (the game menu): rain, snowfall, blowing dust and mist drawn or not
    this.weatherOn = (() => { try { return localStorage.getItem('ww-weather') !== 'off'; } catch { return true; } })();
    // Mud-season showers: rain starts and stops at random; level eases towards 1 while it rains
    this.shower = { raining: false, timer: 30 + Math.random() * 90, level: 0, peak: 1 };
    this.wind = { x: 0.8, y: 0.25 };
    this.fog = [];
    for (let i = 0; i < 16; i++) {
      this.fog.push({ x: Math.random() * 64, y: Math.random() * 40, r: 3 + Math.random() * 4, a: 0.5 + Math.random() * 0.5 });
    }
    const n = document.createElement('canvas');
    n.width = n.height = 160;
    const nc = n.getContext('2d');
    const img = nc.createImageData(160, 160);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 40;
    }
    nc.putImageData(img, 0, 0);
    this.noise = n;
    this.grainPattern = null;
  }

  hour(state) { return hourOf(state.time, state.startHour, state.dayLength); }

  /** 0 = broad daylight, ~0.6 = night. */
  darkness(state) {
    const h = this.hour(state);
    const dusk = smooth(17.5, 20.5, h);
    const dawn = 1 - smooth(4.5, 7.5, h);
    return 0.62 * Math.max(h >= 12 ? dusk : 0, h < 12 ? dawn : 0);
  }
  /**
   * Dawn and dusk. r is hours from sunrise (06:00) or sunset (19:00), positive while the sun is up.
   * Returns the twilight colour and its strength (a gentle palette: dusky grey-mauve, soft peach,
   * warm orange, pale gold), the
   * screen direction the low light comes from (east at dawn, west at dusk), and how long the shadows
   * are (lowness 0-1, while the sun is up).
   */
  twilight(state) {
    const h = this.hour(state);
    const dawn = h < 12.5, r = dawn ? h - 6 : 19 - h;
    let i = 0;
    while (i < TWILIGHT.length - 2 && r > TWILIGHT[i + 1][0]) i++;
    const [r0, c0, s0] = TWILIGHT[i], [r1, c1, s1] = TWILIGHT[i + 1];
    const k = clamp01((r - r0) / (r1 - r0)), e = k * k * (3 - 2 * k);
    const col = c0.map((v, j) => Math.round(v + (c1[j] - v) * e));
    const strength = r < r0 || r > TWILIGHT[TWILIGHT.length - 1][0] ? 0 : s0 + (s1 - s0) * e;
    const lowness = r > 0 ? (1 - smooth(0, 3, r)) * smooth(-0.05, 0.25, r) : 0;
    // the sun's screen direction, on the 45-degree screen diagonal: east (dawn) lower right, west (dusk) upper left
    const dir = dawn ? [Math.SQRT1_2, Math.SQRT1_2] : [-Math.SQRT1_2, -Math.SQRT1_2];
    return { r, dawn, col, strength, lowness, dir };
  }
  /**
   * The sun through the day: up from 06:00 in the east (the lower right of the screen) to 19:00 in the west (the upper left),
   * across the far side of the field at noon; as high as the season lets it (summer high, winter low). Returns the shadow
   * a point of a caster casts per pixel of its height (screen px: cx, cy - along the ground away from the sun, longer the
   * lower it is) and how dark the shadows are (alpha: fading in at sunrise and out at sunset, faint under rain clouds) -
   * or null at night.
   */
  sun(state) {
    const h = this.hour(state), RISE = 6, SET = 19;
    if (h <= RISE || h >= SET) return null;
    const p = (h - RISE) / (SET - RISE), season = state.season;
    const top = season === 'summer' ? 58 : season === 'winter' ? 20 : 36; // (degrees: the sun's height at noon)
    const elev = Math.max(5, top * Math.sin(Math.PI * p)) * Math.PI / 180;
    const az = Math.PI / 4 - Math.PI * p; // (the sun's screen direction: lower right at dawn, upper right at noon, upper left at dusk)
    const sx = -Math.cos(az), sy = -Math.sin(az); // (the shadow's: away from it)
    // in the map: that screen direction, its length on the ground per pixel of height (a man 1.8 m ~ 23 px; 5 m a tile)
    const a = sx / 32, b = sy / 16; let mx = (a + b) / 2, my = (b - a) / 2; const ml = Math.hypot(mx, my) || 1; mx /= ml; my /= ml;
    const len = Math.min(0.07, (0.195 / 12.8) / Math.tan(elev)); // (tiles of shadow per pixel of height)
    const cx = (mx - my) * 32 * len, cy = (mx + my) * 16 * len;
    const edge = Math.min(1, (h - RISE) / 0.6, (SET - h) / 0.6); // (fading in and out at the horizon)
    const alpha = 0.6 * edge * (1 - Math.min(0.85, this.rainShown(state) * 1.3)) * (1 - this.darkness(state));
    return { cx, cy, alpha, elev };
  }
  /** Warm golden-hour tint strength. */
  golden(state) {
    const h = this.hour(state);
    return Math.max(0, 1 - Math.abs(h - 18.5) / 1.8, 1 - Math.abs(h - 6.2) / 1.5);
  }
  /** How hard it is raining (0-1). Only the Mud season has rain: showers that come and go at random. */
  rain(state) {
    const season = SEASONS[state.season] || SEASONS.winter;
    if (state.tutorial) return 0; // a dry summer morning
    if (state.weather) return state.weather.rain || 0; // (a skirmish battlefield's own weather)
    return season.precip === 'showers' ? this.shower.level : 0;
  }
  /** The rain as drawn: none when the player has turned the weather off (the game menu); the battle is unchanged. */
  rainShown(state) { return this.weatherOn ? this.rain(state) : 0; }
  /** Winter snowfall strength: heavier and lighter spells. */
  snowfall(state) {
    const t = state.time;
    return smooth(0.55, 1.1, Math.sin(t / 97 + 1.3) + Math.sin(t / 41) * 0.5);
  }

  onEvent(ev, r) {
    if ((ev.type !== 'boom' && ev.type !== 'splash') || ev.x === undefined) return;
    const c = r.screenToMap(r.vw / 2, r.vh / 2);
    const d = Math.hypot(ev.x - c.x, ev.y - c.y);
    this.shake = Math.min(9, this.shake + Math.max(0, 5 - d * 0.35) * r.cam.zoom);
  }

  update(dt, simDt, state, r) {
    // gusts through the woods (a level with a forest): calm for a while, then a gust of 5-10 s that rolls
    // across the field as a wave from the lower left to the upper right (the renderer sways the trees by it)
    if (state.map.forest) {
      const now = performance.now() / 1000;
      if (this.nextGust === undefined) this.nextGust = now + 4 + Math.random() * 6;
      if (now >= this.nextGust) {
        const dur = 5 + Math.random() * 5;
        this.gust = { start: now, dur, travel: 12 }; // (the front crosses the whole field in 12 s: a screen's width in about four)
        this.gustStarted = this.gust; // (main.js plays the sound)
        this.nextGust = now + dur + 12 + 4 + 8 + Math.random() * 16;
      }
    }
    this.shake *= Math.pow(0.0015, dt);
    if (this.shake < 0.05) this.shake = 0;

    // fog drift
    for (const f of this.fog) {
      f.x += this.wind.x * simDt * 0.15;
      f.y += this.wind.y * simDt * 0.15;
      if (f.x > 70) f.x -= 76;
      if (f.y > 44) f.y -= 48;
    }

    // star shells over no man's land at night
    const dark = this.darkness(state);
    this.flareTimer -= simDt;
    if (dark > 0.2 && this.flareTimer <= 0) {
      this.flareTimer = 2.5 + Math.random() * 4;
      this.flares.push({ x: 21 + Math.random() * 22, y: 2 + Math.random() * 36, age: 0, life: 9 + Math.random() * 3, drift: (Math.random() - 0.5) * 0.3 });
    }
    for (const f of this.flares) { f.age += simDt; f.x += this.wind.x * simDt * 0.12 + f.drift * simDt; }
    this.flares = this.flares.filter((f) => f.age < f.life);

    // precipitation (screen space): rain, sleet or snow by season
    const season = SEASONS[state.season] || SEASONS.winter;
    // showers: a dry spell of 40 s - 3 min, then 25 - 100 s of rain of varying strength
    const sh = this.shower;
    sh.timer -= simDt;
    if (sh.timer <= 0) {
      sh.raining = !sh.raining;
      sh.timer = sh.raining ? 25 + Math.random() * 75 : 40 + Math.random() * 140;
      if (sh.raining) sh.peak = 0.55 + Math.random() * 0.45;
    }
    sh.level += ((sh.raining ? sh.peak : 0) - sh.level) * Math.min(1, simDt / 6); // fades in and out over a few seconds
    if (sh.level < 0.002) sh.level = 0;
    const rainAmt = this.rainShown(state);
    const W = state.weather;
    if (W && W.wind) { this.wind.x = W.wind.x; this.wind.y = W.wind.y; }
    // snow (or, in the desert, blowing dust: the same specks, tawny and driven flat by the wind)
    this.dust = this.weatherOn && !!(W && W.dust > 0.02);
    const snowAmt = !this.weatherOn ? 0 : W ? (this.dust ? W.dust * 0.8 : W.snow || 0) : season.precip === 'snow' ? 0.3 + this.snowfall(state) * 0.7 : 0;
    const wantFlakes = Math.floor(snowAmt * 360);
    while (this.flakes.length < wantFlakes) this.flakes.push(this.newFlake(r, true));
    if (this.flakes.length > wantFlakes) this.flakes.length = wantFlakes;
    for (const k of this.flakes) {
      k.y += k.v * simDt * 60;
      k.x += (this.wind.x * (this.dust ? 5 : 0.6) + Math.sin(k.ph + k.y * 0.02) * 0.5) * simDt * 60;
      if (this.dust) k.y -= k.v * simDt * 50; // (dust drives along, hardly falling)
      if (this.dust && (k.x > r.vw + 10 || k.y < -20)) { Object.assign(k, this.newFlake(r, true)); k.x = -10; continue; }
      if (k.y > r.vh + 10 || k.x > r.vw + 10) Object.assign(k, this.newFlake(r, false));
    }
    this.rainAmt = rainAmt; this.rainT = ((this.rainT || 0) + simDt) % 1e4; // (the streaks fall with the game's time: still when paused)
  }

  /**
   * How strongly the gust is blowing at screen-space point (sx, sy) of the world (0 calm .. 1 full): the gust
   * front sweeps from the lower left to the upper right over its travel time, each tree then swaying for
   * the gust's length, building up and dying away.
   */
  gustAt(sx, sy, ext) {
    const g = this.gust;
    if (!g) return 0;
    const q = ((sx - 0.5 * sy) - ext.q0) / (ext.q1 - ext.q0); // 0 at the left .. 1 at the right (a little from the lower left)
    const t = performance.now() / 1000 - g.start - q * g.travel;
    const tail = 4; // after the gust the trees go on swaying, dying away slowly
    if (t <= 0 || t >= g.dur + tail) return 0;
    const up = Math.min(1, t / 0.9), down = t < g.dur ? 1 : 1 - (t - g.dur) / tail; // (a sharp front: the trees it reaches bend over within a second)
    const s = Math.min(up, down);
    return s * s * (3 - 2 * s);
  }

  /**
   * Where on screen the gust is heard (-1 left .. 1 right): the front, as it crosses the view, carries the
   * sound with it; once it has passed the wind is heard from all round, a little to the right.
   */
  gustPan(r) {
    const g = this.gust, ext = r._gustExt;
    if (!g || !ext) return 0;
    const q = (sx, sy) => ((sx - 0.5 * sy) - ext.q0) / (ext.q1 - ext.q0);
    const a = r.screenToWorld(0, r.vh / 2), b = r.screenToWorld(r.vw, r.vh / 2);
    const qa = q(a.x, a.y), qb = q(b.x, b.y);
    const front = (performance.now() / 1000 - g.start) / g.travel; // the front's place (0 left edge of the field .. 1 right)
    const p = ((front - qa) / (qb - qa)) * 2 - 1; // -1 at the view's left edge .. 1 at its right
    return p < -1 ? -0.9 : p > 1 ? 0.9 - Math.min(1, (p - 1) / 1.5) * 0.65 : p * 0.9; // (easing back towards the middle once it has passed)
  }

  newFlake(r, anywhere) {
    const near = Math.random() < 0.15;
    return { x: Math.random() * (r.vw + 100) - 100, y: anywhere ? Math.random() * r.vh : -10, v: near ? 1.6 + Math.random() : 0.5 + Math.random() * 0.7, s: near ? 1.8 + Math.random() * 1.2 : 0.7 + Math.random() * 0.8, ph: Math.random() * 6 };
  }

  flareHeight(f) {
    // rapid climb, then slow descent under a parachute
    if (f.age < 1) return 240 * Math.sin((f.age * Math.PI) / 2);
    return Math.max(0, 240 - (f.age - 1) * 24);
  }

  /** A light's glow (colour c "r,g,b": full at its centre, clear at its rim), made once a colour: drawn scaled and faded. */
  glow(c) {
    const C = this._glows || (this._glows = new Map());
    let d = C.get(c);
    if (!d) {
      d = document.createElement('canvas'); d.width = d.height = 128;
      const g = d.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, `rgba(${c},1)`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
      C.set(c, d);
    }
    return d;
  }

  /** A disc of colour c ("r,g,b"), opaque at its centre fading to nothing at its rim (as the mist's radial gradient). */
  softDisc(c) {
    const C = this._discs || (this._discs = new Map());
    let d = C.get(c);
    if (!d) {
      if (C.size > 12) C.clear();
      d = document.createElement('canvas'); d.width = d.height = 256;
      const g = d.getContext('2d'), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
      gr.addColorStop(0, `rgba(${c},1)`); gr.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = gr; g.beginPath(); g.arc(128, 128, 128, 0, TAU); g.fill();
      C.set(c, d);
    }
    return d;
  }

  /** Drawn in world space after units. */
  drawWorld(ctx, state) {
    // drifting ground mist (not when the weather is off)
    const dark = this.darkness(state);
    const mist = this.weatherOn ? 0.08 + dark * 0.1 + this.golden(state) * 0.03 + this.rain(state) * 0.07 : 0;
    const tw = this.twilight(state);
    // (only the patches on screen; each a cached soft disc of the mist's colour, stretched flat, not a new gradient)
    const base = dark > 0.3 ? [140, 152, 180] : [196, 204, 214], m = Math.min(0.7, tw.strength * 1.4);
    const c = base.map((v, j) => Math.round(v + (tw.col[j] - v) * m)).join(',');
    const disc = this.softDisc(c), V = ctx.getTransform().inverse(), cw = ctx.canvas.width, ch = ctx.canvas.height;
    const corners = [[0, 0], [cw, 0], [0, ch], [cw, ch]].map(([x, y]) => V.transformPoint(new DOMPoint(x, y)));
    const vx0 = Math.min(...corners.map((q) => q.x)), vx1 = Math.max(...corners.map((q) => q.x)), vy0 = Math.min(...corners.map((q) => q.y)), vy1 = Math.max(...corners.map((q) => q.y));
    const ga = ctx.globalAlpha;
    for (const f of mist > 0 ? this.fog : []) {
      const p = iso(f.x, f.y);
      const rx = f.r * 48, ry = f.r * 22;
      if (p.x + rx < vx0 || p.x - rx > vx1 || p.y + ry < vy0 || p.y - ry > vy1) continue;
      ctx.globalAlpha = ga * mist * f.a; // (mist takes on the twilight colours at dawn and dusk)
      ctx.drawImage(disc, p.x - rx, p.y - ry, rx * 2, ry * 2);
    }
    ctx.globalAlpha = ga;
    // flares
    for (const f of this.flares) {
      const p = iso(f.x, f.y);
      const h = this.flareHeight(f);
      const fade = 1 - smooth(0.75, 1, f.age / f.life);
      ctx.strokeStyle = `rgba(200,200,200,${0.25 * fade})`; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(p.x - 6, p.y); ctx.quadraticCurveTo(p.x - 8, p.y - h * 0.6, p.x, p.y - h); ctx.stroke();
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(p.x, p.y - h, 0, p.x, p.y - h, 18);
      g.addColorStop(0, `rgba(255,255,235,${fade})`); g.addColorStop(1, 'rgba(255,240,200,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y - h, 18, 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  collectLights(state, r) {
    const L = [];
    const add = (x, y, z, rad, s, warm = true) => L.push({ x, y, z, rad, s, warm });
    for (const e of state.effects) {
      const k = e.age / e.life;
      if (e.type === 'boom') add(e.x, e.y, 10, 190, 1 - k);
      else if (e.type === 'gunflash') add(e.x, e.y, 16, 110, 1 - k);
      else if (e.type === 'tracer' && k < 0.6) add((e.x + e.tx) / 2, (e.y + e.ty) / 2, 8, 50, 0.35 * (1 - k));
    }
    for (const u of state.units) {
      if (u.visible && u.firing > 0 && UNIT_TYPES[u.type].range) add(u.x, u.y, 10, u.type === 'mg' ? 70 : 45, 0.8);
    }
    for (const f of this.flares) {
      const fade = 1 - smooth(0.75, 1, f.age / f.life);
      const flick = 0.9 + Math.sin(f.age * 31) * 0.05 + Math.sin(f.age * 13) * 0.05;
      add(f.x, f.y, this.flareHeight(f) * 0.25, 330 * flick, 0.95 * fade, false);
    }
    for (const q of state.map.hq) add(q.x + 0.5, q.y + 0.5, 6, 70, 0.7);
    return L;
  }

  /** The grading layers over the canvas (index.html #wx), or null where the page has none (then all is drawn in the canvas). */
  overlay() {
    if (this._wx !== undefined) return this._wx;
    const root = typeof document !== 'undefined' && document.getElementById('wx');
    if (!root) return (this._wx = null);
    const q = (c) => root.querySelector('.' + c);
    return (this._wx = { root, soft: q('tw-soft'), col: q('tw-col'), tint: q('tw-tint'), mul: q('tw-mul'), scr: q('tw-scr'), grain: q('grain'), vig: q('vig'), key: '' });
  }
  /** Dawn and dusk: the twilight colour graded over the scene (as the canvas passes were: soft light, the hue shifted toward
   *  the sky's, a wash, the shadowed side darkened, haze toward the sun), set on the layers only when it changes. */
  gradeOverlay(W, tw, s, r) {
    const [cr, cg, cb] = tw.col, q = (v) => Math.round(v * 200) / 200;
    const key = s > 0.01 ? `${q(s)}|${cr},${cg},${cb}|${q(tw.dir[0])},${q(tw.dir[1])}|${Math.round(r.vw)}x${Math.round(r.vh)}` : 'off';
    if (key === W.key) return;
    W.key = key;
    if (key === 'off') { for (const e of [W.soft, W.col, W.tint, W.mul, W.scr]) e.style.opacity = 0; return; }
    const set = (e, bg) => { e.style.background = bg; e.style.opacity = 1; };
    set(W.soft, `rgba(${cr},${cg},${cb},${Math.min(1, s * 1.1)})`);
    set(W.col, `rgba(${cr},${cg},${cb},${s * 0.3})`);
    set(W.tint, `rgba(${cr},${cg},${cb},${s * 0.1})`);
    // the gradients: the canvas ran them corner to corner across the screen's half-diagonal D each way along the sun's
    // direction; a CSS gradient line has its own length L, so the stops are moved to the same places on screen
    const [dx, dy] = tw.dir, D = Math.hypot(r.vw, r.vh) / 2, ang = Math.atan2(dx, -dy), L = Math.abs(r.vw * Math.sin(ang)) + Math.abs(r.vh * Math.cos(ang));
    const at = (f) => `${(50 + (f - 0.5) * 2 * D / L * 100).toFixed(2)}%`;
    const deg = (a) => `${((a * 180) / Math.PI).toFixed(2)}deg`;
    set(W.mul, `linear-gradient(${deg(ang)}, rgba(60,50,80,${s * 0.4}) ${at(0)}, rgba(60,50,80,0) ${at(0.55)})`);
    set(W.scr, `linear-gradient(${deg(ang + Math.PI)}, rgba(${Math.min(255, cr + 30)},${Math.min(255, cg + 40)},${Math.min(255, cb + 20)},${s * 0.6}) ${at(0)}, rgba(${cr},${cg},${cb},0) ${at(0.65)})`);
  }

  /** Drawn in screen space (CSS px transform already set by caller). */
  drawScreen(ctx, state, r) {
    const d = r.dpr, z = r.cam.zoom;
    const dark = this.darkness(state);
    const lights = this.collectLights(state, r);

    // cold, overcast grade over everything
    ctx.fillStyle = 'rgba(62,80,110,0.10)'; ctx.fillRect(0, 0, r.vw, r.vh);
    // dawn and dusk: the twilight colour graded over the scene, warm light from the low sun's side
    // of the screen and cool violet shade on the far side
    const tw = this.twilight(state);
    const sunlit = 1 - Math.min(0.85, this.rainShown(state) * 1.3); // under rain clouds the low sun's glow fades too
    const W = this.overlay();
    if (W) this.gradeOverlay(W, tw, tw.strength * sunlit, r); // (layers over the canvas, blended by the graphics card)
    else if (tw.strength * sunlit > 0.01) {
      const [cr, cg, cb] = tw.col, s = tw.strength * sunlit;
      ctx.save();
      ctx.globalCompositeOperation = 'soft-light';
      ctx.fillStyle = `rgba(${cr},${cg},${cb},${Math.min(1, s * 1.1)})`;
      ctx.fillRect(0, 0, r.vw, r.vh);
      // shift the hues themselves towards the sky's colour (keeps the light and shade of the scene)
      ctx.globalCompositeOperation = 'color';
      ctx.fillStyle = `rgba(${cr},${cg},${cb},${s * 0.3})`;
      ctx.fillRect(0, 0, r.vw, r.vh);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = `rgba(${cr},${cg},${cb},${s * 0.1})`;
      ctx.fillRect(0, 0, r.vw, r.vh);
      const cx = r.vw / 2, cy = r.vh / 2, D = Math.hypot(r.vw, r.vh) / 2;
      const g = ctx.createLinearGradient(cx - tw.dir[0] * D, cy - tw.dir[1] * D, cx + tw.dir[0] * D, cy + tw.dir[1] * D);
      g.addColorStop(0, `rgba(60,50,80,${s * 0.4})`); // the shadowed side
      g.addColorStop(0.55, 'rgba(60,50,80,0)');
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = g; ctx.fillRect(0, 0, r.vw, r.vh);
      const h = ctx.createLinearGradient(cx + tw.dir[0] * D, cy + tw.dir[1] * D, cx - tw.dir[0] * D, cy - tw.dir[1] * D);
      h.addColorStop(0, `rgba(${Math.min(255, cr + 30)},${Math.min(255, cg + 40)},${Math.min(255, cb + 20)},${s * 0.6})`); // haze towards the sun
      h.addColorStop(0.65, `rgba(${cr},${cg},${cb},0)`);
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = h; ctx.fillRect(0, 0, r.vw, r.vh);
      ctx.restore();
    }
    const rain = this.rainShown(state);
    if (rain > 0.01) { ctx.fillStyle = `rgba(40,48,60,${0.18 * rain})`; ctx.fillRect(0, 0, r.vw, r.vh); }

    // night: darkness layer with light holes cut out
    if (dark > 0.01) {
      const lc = this.light;
      // (at half the screen's resolution: the darkness and its soft-edged holes have no detail finer than that)
      const lw = Math.ceil(r.canvas.width / 2), lh = Math.ceil(r.canvas.height / 2);
      if (lc.width !== lw || lc.height !== lh) { lc.width = lw; lc.height = lh; }
      const l = lc.getContext('2d');
      l.setTransform(d / 2, 0, 0, d / 2, 0, 0);
      l.globalCompositeOperation = 'source-over';
      l.clearRect(0, 0, r.vw, r.vh);
      l.fillStyle = `rgba(6,10,26,${dark})`;
      l.fillRect(0, 0, r.vw, r.vh);
      l.globalCompositeOperation = 'destination-out';
      for (const s of lights) {
        const p = r.mapToScreen(s.x, s.y, s.z);
        const rad = s.rad * z;
        if (p.x + rad < 0 || p.x - rad > r.vw || p.y + rad < 0 || p.y - rad > r.vh) continue; // (off screen)
        l.globalAlpha = Math.min(1, s.s); l.drawImage(this.glow('0,0,0'), p.x - rad, p.y - rad, rad * 2, rad * 2); // (a cached glow, not a gradient a light)
      }
      l.globalAlpha = 1;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(lc, 0, 0, r.canvas.width, r.canvas.height);
      ctx.restore();
    }

    // additive glow from fire and flares (stronger at night)
    ctx.globalCompositeOperation = 'lighter';
    for (const s of lights) {
      const strength = s.s * (0.12 + dark * 0.35);
      if (strength < 0.01) continue;
      const p = r.mapToScreen(s.x, s.y, s.z);
      const rad = s.rad * z * 0.7;
      if (p.x + rad < 0 || p.x - rad > r.vw || p.y + rad < 0 || p.y - rad > r.vh) continue;
      ctx.globalAlpha = Math.min(1, s.warm ? strength : strength * 0.7);
      ctx.drawImage(this.glow(s.warm ? '255,150,60' : '220,230,255'), p.x - rad, p.y - rad, rad * 2, rad * 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // rain streaks: two sheets of them (made once, a tile larger than the screen), far and near, each drawn at an offset
    // that falls with time - two images a frame, not hundreds of lines stroked; the near sheet comes in as it rains harder
    if (rain > 0.01) {
      const T = 512, sw = Math.ceil(r.vw) + T, sh = Math.ceil(r.vh) + T; // (a large tile, so its repeat is not seen)
      const sheet = (key, n, l0, l1) => {
        const S = this[key] || (this[key] = document.createElement('canvas'));
        if (S.width !== sw || S.height !== sh) {
          const tile = document.createElement('canvas'); tile.width = tile.height = T;
          const tg = tile.getContext('2d'); tg.strokeStyle = 'rgb(185,195,210)'; tg.lineWidth = 1; tg.beginPath();
          for (let i = 0; i < n; i++) { // (each streak drawn again across the tile's edges, so the tiles join seamlessly)
            const x = Math.random() * T, y = Math.random() * T, l = l0 + Math.random() * (l1 - l0);
            for (const ox of [-T, 0, T]) for (const oy of [-T, 0, T]) { tg.moveTo(x + ox, y + oy); tg.lineTo(x + ox - l * 0.25, y + oy - l); }
          }
          tg.stroke();
          S.width = sw; S.height = sh;
          const g = S.getContext('2d'); g.fillStyle = g.createPattern(tile, 'repeat'); g.fillRect(0, 0, sw, sh);
        }
        return S;
      };
      const t = this.rainT || 0, a = 0.25 + 0.2 * rain;
      for (const [key, n, l0, l1, v, al] of [['_rainFar', 36, 7, 11, 800, Math.min(1, rain * 1.6)], ['_rainNear', 24, 12, 18, 1250, Math.max(0, rain * 2 - 0.6)]]) {
        if (al < 0.01) continue;
        const S = sheet(key, n, l0, l1), oy = (t * v) % T, ox = (t * v * 0.25) % T;
        ctx.globalAlpha = a * al;
        ctx.drawImage(S, ox - T, oy - T);
      }
      ctx.globalAlpha = 1;
    }

    // snowflakes
    if (this.dust && state.weather) { ctx.fillStyle = `rgba(170,140,96,${0.22 * state.weather.dust})`; ctx.fillRect(0, 0, r.vw, r.vh); } // a dust haze
    if (this.flakes.length) {
      ctx.fillStyle = this.dust ? 'rgba(196,168,120,0.6)' : 'rgba(235,240,246,0.75)';
      ctx.beginPath(); for (const k of this.flakes) { ctx.moveTo(k.x + k.s, k.y); ctx.arc(k.x, k.y, k.s, 0, TAU); } ctx.fill(); // (one fill for them all)
    }

    // film grain
    if (W) { // (a layer over the canvas, jittered each frame by moving it: the compositor's work, nothing redrawn)
      if (!W.grainSet) { W.grain.style.backgroundImage = `url(${this.noise.toDataURL()})`; W.grainSet = true; }
      W.grain.style.transform = `translate(${Math.round(Math.random() * 160)}px,${Math.round(Math.random() * 160)}px)`;
      return;
    }
    // (the noise tiled once into a sheet a tile larger than the screen, then drawn each frame at a random offset: the same
    // jittering grain as a pattern fill of the whole screen, at the cost of one plain image)
    const gw = Math.ceil(r.vw) + 160, gh = Math.ceil(r.vh) + 160, G = this.grainSheet || (this.grainSheet = document.createElement('canvas'));
    if (G.width !== gw || G.height !== gh) {
      G.width = gw; G.height = gh;
      const gc = G.getContext('2d'); gc.fillStyle = gc.createPattern(this.noise, 'repeat'); gc.fillRect(0, 0, gw, gh);
    }
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.drawImage(G, Math.random() * 160 - 160, Math.random() * 160 - 160);
    ctx.restore();
  }
}
