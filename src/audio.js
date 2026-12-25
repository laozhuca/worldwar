// Sound effects via WebAudio: recorded artillery samples (assets/sfx) plus procedural fallbacks.
/** The battle music; the Christmas Truce's two pieces, played in turn on Christmas Day. */
export const BATTLE_MUSIC = ['assets/music/ombra-di-guerra.mp3'];
export const TRUCE_MUSIC = ['assets/music/truce-quiet-promise.mp3', 'assets/music/truce-beyond-the-wire.mp3'];
const MUSIC_LEVEL = 0.32; // relative to the effects (which sit at 0.5-0.9)

export class Sound {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.last = {};
    this.master = null;
    this.samples = {}; // type -> [AudioBuffer]
    this.voices = {}; // type -> currently playing count
    this.active = {}; // type -> [{ src, g }] oldest first
    this.guns = new Map(); // MG unit id -> { src, g, last } sustained burst
    this.musicOn = (() => { try { return localStorage.getItem('ww-music') !== 'off'; } catch { return true; } })();
    // the levels (0-1) of the three channels - effects, music, soldiers' voices - and the switch that mutes them all
    const saved = (() => { try { return JSON.parse(localStorage.getItem('ww-volume') || '{}'); } catch { return {}; } })();
    this.sfxVol = saved.sfx ?? 1; this.musicVol = saved.music ?? (this.musicOn ? 1 : 0); this.voiceVol = saved.voice ?? 1; this.muted = !!saved.muted;
    this.musicOn = true; // (music off is now its level at nothing)
  }

  /** Set a channel's level (kind: 'sfx', 'music' or 'voice'; 0-1), remembered between visits. */
  setVolume(kind, v) {
    this[kind + 'Vol'] = Math.max(0, Math.min(1, v));
    this.saveLevels(); this.applyLevels();
  }
  /** Mute everything (the levels are kept for when it is unmuted). */
  setMuted(m) { this.muted = !!m; this.saveLevels(); this.applyLevels(); }
  saveLevels() { try { localStorage.setItem('ww-volume', JSON.stringify({ sfx: this.sfxVol, music: this.musicVol, voice: this.voiceVol, muted: this.muted })); } catch {} }
  applyLevels() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.enabled ? 0.5 * this.sfxVol : 0, t, 0.05);
    this.musicBus.gain.setTargetAtTime(this.musicVol, t, 0.05);
    this.voiceBus.gain.setTargetAtTime(this.voiceVol, t, 0.05);
    this.out.gain.setTargetAtTime(this.muted ? 0 : 1, t, 0.05);
  }

  /** Recorded sound effects (assets/sfx), decoded once audio is unlocked. */
  loadSamples() {
    if (this.sampleLoad || !this.ctx) return;
    const SETS = { artyfire: ['fire'], boom: ['shell-2', 'shell-3', 'shell-4'], rifle: ['rifle-1', 'rifle-2', 'rifle-3', 'rifle-4', 'rifle-5'], mg: ['mg-1', 'mg-2', 'mg-3', 'mg-4'], whistle: ['whistle'], cry: ['battle-cry'], death: ['death-1', 'death-2', 'death-3', 'death-4'], boots: ['boots'], bootsSnow: ['boots-snow'], trumpet: ['trumpet'], incoming: ['whistle-in-1', 'whistle-in-2'], duck: ['duck-1', 'duck-2', 'bird-1', 'bird-2'], wind: ['wind-birch'], splash: ['water-burst'], grounding: ['clyde-grounding'], tank: ['tank-1', 'tank-2', 'tank-3', 'tank-4', 'tank-5'],
      kick: ['kick-1', 'kick-2', 'kick-3', 'kick-4', 'kick-5', 'kick-6', 'kick-7'], goal: ['goal-cheer'], applause: ['applause'], spade: ['spade'], flare: ['flare'] }; // a lull: a duck or a bird; the Christmas Truce: the football, the cheering, the burials, the flare at its end
    this.sampleLoad = Promise.all(Object.entries(SETS).map(([type, names]) => Promise.all(names.map((n) =>
      fetch(`assets/sfx/${n}.mp3`).then((r) => r.arrayBuffer()).then((a) => this.ctx.decodeAudioData(a)).catch(() => null)))
      .then((bufs) => { const ok = bufs.filter(Boolean); if (ok.length) this.samples[type] = ok; })));
  }

  /** Going over the top: the officer's whistle and the men's battle cry (under the charge voice line). */
  charge() {
    this.play('whistle', 1);
    this.play('cry', 1, undefined, 1.5); // the men roar 1.5 s after the whistle blows
  }

  /** A whole division cheering: battle cries layered and staggered, with a trumpet over them. */
  cheer() {
    for (const [d, v] of [[0, 1], [0.35, 0.8], [0.8, 0.9], [1.4, 0.7], [2.1, 0.6]]) this.playSample('cry', v, d);
    this.playSample('trumpet', 0.7, 0.6);
  }

  /** A gust through the birch woods: the leaves' rustle swelling up, holding, and dying away (dur s). */
  windGust(dur, vol = 1) {
    const buf = this.samples.wind && this.samples.wind[0];
    if (!this.ctx || !this.enabled || !buf) return;
    const c = this.ctx, t0 = c.currentTime, src = c.createBufferSource(), g = c.createGain();
    src.buffer = buf; src.loop = true;
    src.playbackRate.value = 0.94 + Math.random() * 0.12;
    const peak = 0.42 * vol, up = Math.min(2, dur * 0.3), down = Math.min(3, dur * 0.4);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + up);
    g.gain.setValueAtTime(peak, t0 + dur - down);
    g.gain.linearRampToValueAtTime(0.0001, t0 + dur);
    // panned to follow the gust front across the screen (main.js moves it each frame): left to right
    const pan = c.createStereoPanner ? c.createStereoPanner() : null;
    if (pan) { pan.pan.value = -0.9; src.connect(g); g.connect(pan); pan.connect(this.master); } else { src.connect(g); g.connect(this.master); }
    src.start(t0, Math.random() * buf.duration * 0.8);
    src.stop(t0 + dur + 0.1);
    this.windPan = pan;
    src.onended = () => { if (this.windPan === pan) this.windPan = null; };
  }
  /** Where the gust is heard: -1 left .. 1 right. */
  setWindPan(p) { if (this.windPan) this.windPan.pan.setTargetAtTime(Math.max(-1, Math.min(1, p)), this.ctx.currentTime, 0.15); }

  playSample(type, vol, delay = 0) {
    const bufs = this.samples[type];
    if (!bufs) return false;
    const MAX = { tank: 1, splash: 6, cry: 6, boom: 8, artyfire: 4, rifle: 6, death: 3, incoming: 3 }[type] || 4; // cap overlapping long tails in a heavy barrage
    const c = this.ctx, act = (this.active[type] ||= []);
    // a new impact always plays; at the cap the oldest tail fades out over 0.4 s to make room
    if (act.length >= MAX) {
      const old = act.shift();
      old.g.gain.setTargetAtTime(0, c.currentTime, 0.12);
      old.src.stop(c.currentTime + 0.5);
    }
    const src = c.createBufferSource(), g = c.createGain();
    src.buffer = bufs[Math.floor(Math.random() * bufs.length)];
    src.playbackRate.value = 0.92 + Math.random() * 0.14; // slight pitch variety
    // shell bursts are heard from far off: louder, and they fade less with distance
    if (type === 'boom') vol = Math.sqrt(vol);
    if (type === 'splash') vol = Math.sqrt(vol); // (heard from far off, like a shell burst)
    g.gain.value = vol * ({ kick: 0.7, goal: 0.85, applause: 0.8, spade: 0.6, flare: 1.0, tank: 0.9, grounding: 1.3, splash: 1.6, boom: 1.9, artyfire: 0.75, rifle: 0.5, whistle: 0.8, cry: 0.9, death: 0.75, boots: 0.6, bootsSnow: 0.6, trumpet: 0.8, incoming: 0.6, duck: 0.55 }[type] || 0.7);
    src.connect(g); g.connect(this.master);
    const voice = { src, g };
    act.push(voice);
    this.voices[type] = act.length;
    src.onended = () => { const i = act.indexOf(voice); if (i >= 0) act.splice(i, 1); this.voices[type] = act.length; };
    src.start(c.currentTime + delay);
    return true;
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      // three channels - the effects (this.master, which every effect plays into), the music and the voices - each
      // at its own level, into one output that the mute silences
      this.master = this.ctx.createGain();
      this.musicBus = this.ctx.createGain();
      this.voiceBus = this.ctx.createGain();
      this.out = this.ctx.createGain();
      for (const b of [this.master, this.musicBus, this.voiceBus]) b.connect(this.out);
      // a gentle limiter, so a heavy barrage stacking several loud bursts doesn't clip
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10; comp.knee.value = 8; comp.ratio.value = 6; comp.attack.value = 0.004; comp.release.value = 0.25;
      this.out.connect(comp);
      comp.connect(this.ctx.destination);
      this.master.gain.value = this.enabled ? 0.5 * this.sfxVol : 0; this.musicBus.gain.value = this.musicVol; this.voiceBus.gain.value = this.voiceVol; this.out.gain.value = this.muted ? 0 : 1;
      const len = this.ctx.sampleRate * 1.5;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.loadSamples();
    } catch {
      this.ctx = null;
    }
  }

  setEnabled(on) {
    this.enabled = on;
    this.applyLevels();
  }

  burst({ dur, freq, type = 'lowpass', vol, q = 0.7, delay = 0 }) {
    const c = this.ctx;
    const t0 = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t0, Math.random() * 0.5, dur + 0.05);
  }

  /**
   * Machine guns: one continuous recording per firing gun. It keeps playing while the gun keeps firing,
   * a new one starts if it runs out, and it is cut with a short fade once the gun falls silent.
   */
  playGun(id, vol) {
    const bufs = this.samples.mg, c = this.ctx;
    const now = c.currentTime, cur = this.guns.get(id);
    if (cur && !cur.ended) { cur.last = now; cur.g.gain.setTargetAtTime(vol * 0.6, now, 0.1); return; }
    if (this.guns.size >= 4 && !cur) return; // at most four guns heard at once
    const src = c.createBufferSource(), g = c.createGain();
    src.buffer = bufs[Math.floor(Math.random() * bufs.length)];
    src.playbackRate.value = 0.95 + Math.random() * 0.1;
    g.gain.value = vol * 0.6;
    src.connect(g); g.connect(this.master);
    const voice = { src, g, last: now, ended: false };
    src.onended = () => { voice.ended = true; if (this.guns.get(id) === voice) this.guns.delete(id); };
    this.guns.set(id, voice);
    src.start();
  }

  // ------------------------------------------------------------ background music
  /** Streamed through an <audio> element (no up-front decode), mixed under the effects. */
  startMusic() {
    if (!this.ctx || this.music) return;
    const el = new Audio((this.playlist && this.playlist[0]) || BATTLE_MUSIC[0]);
    el.preload = 'auto';
    const g = this.ctx.createGain();
    g.gain.value = 0;
    this.ctx.createMediaElementSource(el).connect(g);
    g.connect(this.musicBus); // (the music's own channel)
    this.music = { el, g, fading: false };
    if (this.musicOn) this.playMusic();
  }
  playMusic() {
    const m = this.music;
    if (!m || this.sting || this.musicHeld) return; // the victory / defeat music has the stage; or the battle is paused
    m.el.play().catch(() => {});
    m.g.gain.cancelScheduledValues(this.ctx.currentTime);
    m.g.gain.setTargetAtTime(MUSIC_LEVEL, this.ctx.currentTime, 1.2); // gentle fade in
  }
  setMusic(on) {
    this.musicOn = on;
    try { localStorage.setItem('ww-music', on ? 'on' : 'off'); } catch {}
    const m = this.music;
    if (!m) return;
    if (this.sting) { if (on) this.sting.el.play().catch(() => {}); else this.sting.el.pause(); return; }
    if (on) this.playMusic();
    else { m.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3); setTimeout(() => { if (!this.musicOn) m.el.pause(); }, 1500); }
  }

  /** The battle paused: the music fades out and waits (held), and fades back in when play resumes. */
  holdMusic(held) {
    if (this.musicHeld === held) return;
    this.musicHeld = held;
    const m = this.music, el = this.sting ? this.sting.el : m && m.el, g = this.sting ? this.sting.g : m && m.g;
    if (!el || !this.ctx) return;
    if (held) { g.gain.cancelScheduledValues(this.ctx.currentTime); g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.15); setTimeout(() => { if (this.musicHeld) el.pause(); }, 700); }
    else if (this.musicOn) { if (this.sting) { el.play().catch(() => {}); g.gain.setTargetAtTime(0.55, this.ctx.currentTime, 0.3); } else this.playMusic(); }
  }

  /**
   * The end of a battle: the battle music fades away and the victory or defeat music (28 s, faded out at
   * the end) plays once. stopEnding() fades it and brings the battle music back.
   */
  playEnding(kind) {
    if (!this.ctx) return;
    this.stopEnding(true);
    const m = this.music;
    if (m) { m.g.gain.cancelScheduledValues(this.ctx.currentTime); m.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.4); setTimeout(() => { if (this.sting) m.el.pause(); }, 2000); }
    const el = new Audio(`assets/music/${kind}.mp3`);
    const g = this.ctx.createGain();
    g.gain.value = 0.55;
    this.ctx.createMediaElementSource(el).connect(g);
    g.connect(this.musicBus); // (the music's own channel)
    this.sting = { el, g };
    if (this.musicOn) setTimeout(() => { if (this.sting && this.sting.el === el) el.play().catch(() => {}); }, 600);
  }
  stopEnding(quiet = false) {
    const s = this.sting;
    if (!s) return;
    this.sting = null;
    s.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25);
    setTimeout(() => { s.el.pause(); s.g.disconnect(); }, 1200);
    if (!quiet && this.musicOn) this.playMusic();
  }
  /**
   * A line of voice-over (the tutorial's letter, read aloud) on the voices' channel, the music dipping under it.
   * Returns { ended: Promise (resolves when the line has been spoken, or at once without sound), stop() }.
   */
  narrate(url) {
    const c = this.ctx;
    if (!c) return { ended: Promise.resolve(), stop() {} };
    const buf = this.spokenBuffer(url);
    let src = null, stopped = false, finish;
    const ended = new Promise((res) => { finish = res; });
    const duck = (on) => { const m = this.music; if (m && !this.sting && this.musicOn && !this.musicHeld) m.g.gain.setTargetAtTime(on ? MUSIC_LEVEL * 0.4 : MUSIC_LEVEL, c.currentTime, 0.4); };
    buf.then((b) => {
      if (stopped || !b) { finish(); return; }
      src = c.createBufferSource(); src.buffer = b;
      const g = c.createGain(); g.gain.value = 1;
      src.connect(g); g.connect(this.voiceBus || this.master);
      src.onended = () => { duck(false); finish(); };
      duck(true);
      src.start();
    });
    return { ended, stop: () => { stopped = true; if (src) { try { src.stop(); } catch {} } else finish(); } };
  }
  /**
   * A scene's background sound (the tutorial's trench at dawn): looped on the effects channel, faded in; stop(fade)
   * fades it away.
   */
  ambience(url, vol = 0.9) {
    const c = this.ctx;
    if (!c) return { stop() {} };
    const g = c.createGain(); g.gain.value = 0; g.connect(this.master);
    let src = null, stopped = false;
    this.spokenBuffer(url).then((b) => {
      if (stopped || !b) return;
      src = c.createBufferSource(); src.buffer = b; src.loop = true; src.connect(g); src.start();
      g.gain.setTargetAtTime(vol, c.currentTime, 0.4);
    });
    return { stop: (fade = 1.5) => { stopped = true; g.gain.cancelScheduledValues(c.currentTime); g.gain.setTargetAtTime(0, c.currentTime, fade / 3); if (src) { const s = src; setTimeout(() => { try { s.stop(); } catch {} g.disconnect(); }, fade * 1000 + 200); } } };
  }
  /** Fetch and decode voice-over lines ahead of time. */
  preloadNarration(urls) { if (this.ctx) for (const u of urls) this.spokenBuffer(u); }
  spokenBuffer(url) { const c = this.ctx; return ((this.spoken ||= {})[url] ||= fetch(url).then((r) => r.arrayBuffer()).then((a) => c.decodeAudioData(a)).catch(() => null)); }
  /** The track ends mid-phrase, so fade the last 3 s out and fade back in from the top. */
  tickMusic() {
    const m = this.music;
    if (!m || this.sting || !this.musicOn || m.el.paused || !m.el.duration) return;
    const left = m.el.duration - m.el.currentTime;
    if (left < 3 && !m.fading) { m.fading = true; m.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.8); }
    if (m.fading && (left < 0.15 || m.el.ended)) {
      m.fading = false;
      const list = this.playlist || BATTLE_MUSIC;
      if (list.length > 1) { this.trackI = ((this.trackI || 0) + 1) % list.length; m.el.src = list[this.trackI]; } // (the next piece)
      m.el.currentTime = 0;
      this.playMusic();
    }
  }

  /**
   * The music to play (a list of pieces, in turn): changing it fades the piece playing out and the new one in -
   * the Christmas Truce's music on Christmas Day, the battle's otherwise.
   */
  setPlaylist(list) {
    if (this.playlist && this.playlist.join() === list.join()) return;
    const first = !this.playlist;
    this.playlist = list; this.trackI = 0;
    const m = this.music;
    if (!m || first && m.el.src.endsWith(list[0])) return;
    const swap = () => { if (this.playlist !== list) return; m.el.src = list[0]; m.el.currentTime = 0; m.fading = false; if (this.musicOn && !this.sting && !this.musicHeld) this.playMusic(); };
    if (m.el.paused) { swap(); return; }
    m.g.gain.cancelScheduledValues(this.ctx.currentTime); m.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.5);
    setTimeout(swap, 1800);
  }

  /** Per-frame: silence guns that have stopped firing (or everything while paused). */
  tick(paused) {
    if (!this.ctx) return;
    this.tickMusic();
    const now = this.ctx.currentTime;
    for (const [id, v] of this.guns) {
      if (paused || now - v.last > 0.8) {
        v.g.gain.setTargetAtTime(0, now, 0.05);
        v.src.stop(now + 0.15);
        this.guns.delete(id);
      }
    }
  }

  /**
   * Interface sounds, a little quieter than a rifle shot: 'click' a soft tick of a button pressed, 'blocked' a
   * low muted double knock when something cannot be done (a greyed-out button, an order refused).
   */
  ui(kind) {
    if (!this.ctx || !this.enabled) return;
    const now = performance.now();
    if (now - (this.last['ui-' + kind] || 0) < (kind === 'blocked' ? 160 : 40)) return;
    this.last['ui-' + kind] = now;
    const c = this.ctx, t0 = c.currentTime;
    const tone = (freq, at, dur, vol, type = 'sine') => {
      const o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
      o.type = type; o.frequency.setValueAtTime(freq, t0 + at); o.frequency.exponentialRampToValueAtTime(freq * 0.8, t0 + at + dur);
      f.type = 'lowpass'; f.frequency.value = 900;
      g.gain.setValueAtTime(0.0001, t0 + at); g.gain.exponentialRampToValueAtTime(vol, t0 + at + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
      o.connect(f); f.connect(g); g.connect(this.master); o.start(t0 + at); o.stop(t0 + at + dur + 0.02);
    };
    if (kind === 'click') { // a dry tick and a little body under it, like a brass switch
      this.burst({ dur: 0.03, freq: 3000, type: 'bandpass', q: 1.4, vol: 0.34 });
      tone(420, 0, 0.055, 0.14);
    } else if (kind === 'blocked') { // two low muted knocks, falling
      tone(150, 0, 0.09, 0.3, 'triangle');
      tone(118, 0.1, 0.11, 0.26, 'triangle');
    }
  }

  /**
   * The bombers' engines: a buzzing drone for each bomber in the air, as loud as it is near (vol 0-1), a little
   * higher while it comes on and lower once it has passed (rate ~1). list: [{ id, vol, rate }]; a bomber gone from it
   * fades out. Called every frame (an empty list when the battle is paused).
   */
  planes(list) {
    if (!this.ctx) return;
    const c = this.ctx, t0 = c.currentTime, on = this.drones || (this.drones = new Map());
    const seen = new Set();
    for (const p of list) {
      seen.add(p.id);
      let d = on.get(p.id);
      if (!d) {
        if (!this.enabled) continue;
        const g = c.createGain(), f = c.createBiquadFilter(), oscs = [];
        g.gain.value = 0.0001; f.type = 'lowpass'; f.frequency.value = 1100; f.Q.value = 0.8;
        f.connect(g); g.connect(this.master);
        // two engines a little out of tune (the beat between them), a rasping overtone, the propellers' flutter
        for (const [fr, type, k] of [[88, 'sawtooth', 0.55], [91.5, 'sawtooth', 0.45], [176, 'square', 0.12], [264, 'sawtooth', 0.08]]) {
          const o = c.createOscillator(), og = c.createGain();
          o.type = type; o.frequency.value = fr; og.gain.value = k;
          const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 17 + fr / 40; lg.gain.value = 0.35 * k; lfo.connect(lg); lg.connect(og.gain); lfo.start();
          o.connect(og); og.connect(f); o.start();
          oscs.push({ o, fr, lfo });
        }
        d = { g, oscs }; on.set(p.id, d);
      }
      const v = this.enabled ? Math.max(0.0001, 0.3 * p.vol * p.vol) : 0.0001;
      d.g.gain.setTargetAtTime(v, t0, 0.15);
      for (const q of d.oscs) q.o.frequency.setTargetAtTime(q.fr * (p.rate || 1), t0, 0.3);
    }
    for (const [id, d] of on) {
      if (seen.has(id)) continue;
      on.delete(id);
      d.g.gain.setTargetAtTime(0.0001, t0, 0.25);
      for (const q of d.oscs) { q.o.stop(t0 + 1.5); q.lfo.stop(t0 + 1.5); }
    }
  }

  play(type, vol = 1, id, delay = 0) {
    if (!this.ctx || !this.enabled || vol <= 0.02) return;
    if (type === 'mg' && this.samples.mg && id !== undefined) { this.playGun(id, vol); return; }
    if (type === 'cheer') { this.cheer(); return; }
    const now = performance.now();
    const gap = { kick: 120, goal: 1500, applause: 6000, spade: 4200, flare: 4000, tank: 350, splash: 60, boom: 60, artyfire: 90, mg: 110, rifle: 70, supply: 500, whistle: 2500, cry: 2500, death: 250, boots: 3000, bootsSnow: 3000, incoming: 300 }[type] || 80;
    if (now - (this.last[type] || 0) < gap) return;
    this.last[type] = now;
    if (this.playSample(type, vol, delay)) return;
    switch (type) {
      case 'boom':
        this.burst({ dur: 1.1, freq: 260, vol: 1.6 * vol });
        this.burst({ dur: 0.25, freq: 1400, vol: 0.35 * vol });
        break;
      case 'artyfire':
        this.burst({ dur: 0.5, freq: 500, vol: 0.5 * vol });
        break;
      case 'crash': // a tree going down under a tank: the crack of the trunk and the crunch of branches
        this.burst({ dur: 0.12, freq: 2200, type: 'bandpass', q: 1.2, vol: 0.5 * vol });
        this.burst({ dur: 0.45, freq: 600, vol: 0.45 * vol, delay: 0.05 });
        break;
      case 'mg':
        for (let i = 0; i < 4; i++) this.burst({ dur: 0.05, freq: 1800, type: 'bandpass', q: 1.2, vol: 0.35 * vol, delay: i * 0.07 });
        break;
      case 'rifle':
        this.burst({ dur: 0.12, freq: 2200, type: 'bandpass', q: 0.9, vol: 0.3 * vol });
        break;
      case 'supply': {
        const c = this.ctx, t0 = c.currentTime;
        for (const [i, fr] of [[0, 523], [1, 659], [2, 784]]) {
          const o = c.createOscillator(); const g = c.createGain();
          o.type = 'square'; o.frequency.value = fr;
          g.gain.setValueAtTime(0.0001, t0 + i * 0.12);
          g.gain.exponentialRampToValueAtTime(0.05, t0 + i * 0.12 + 0.01);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.12 + 0.2);
          o.connect(g); g.connect(this.master); o.start(t0 + i * 0.12); o.stop(t0 + i * 0.12 + 0.25);
        }
        break;
      }
    }
  }
}
