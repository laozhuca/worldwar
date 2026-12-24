import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Renderer, lowMemoryDevice } from '../src/render.js';
import { Voices } from '../src/voice.js';

// Only exercise cache policy here. No DOM or allocating the actual pixel buffers.
function renderer(t, quality = 'high') {
  globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }) }) };
  t.after(() => { delete globalThis.document; });
  return Object.assign(Object.create(Renderer.prototype), {
    quality, blends: new Map(), blendBytes: 0, darkLoop() {},
  });
}

test('low memory detection includes 4 GB and falls back to mobile hardware hints', () => {
  assert.equal(lowMemoryDevice({ deviceMemory: 4 }), true);
  assert.equal(lowMemoryDevice({ deviceMemory: 8, maxTouchPoints: 5 }), false);
  assert.equal(lowMemoryDevice({ maxTouchPoints: 5, hardwareConcurrency: 4 }), true);
  assert.equal(lowMemoryDevice({}), false);
});

test('a budget-limited terrain image is reused at rest and released on zoom out', (t) => {
  const r = renderer(t);
  Object.assign(r, {
    tex: {}, relief: {}, groundDrawn: true, vw: 3840, vh: 2160, dpr: 2,
    gw: 3000, gh: 2000, OX: 0, OY: 0, M: 1, cam: { x: 1500, y: 1000, zoom: 2 },
    paintRegion() { return {}; },
  });
  const tick = (now) => r.updateHi({}, 0, now);
  for (let i = 0; i < 40; i++) tick(i * 50);
  const cached = r.hi;
  assert.ok(cached.k < cached.requested);
  assert.ok(cached.c.width * cached.c.height <= r.Q().pixels);
  for (let i = 40; i < 80; i++) tick(i * 50);
  assert.equal(r.hi, cached);
  assert.equal(r._hb, null);
  r.cam.x += 300;
  tick(4100);
  tick(4400);
  const partial = r._hb.c;
  r.cam.zoom = 0.5;
  tick(4500);
  assert.equal(cached.c.width, 0);
  assert.equal(partial.width, 0);
  assert.equal(r.hi, null);
  assert.equal(r._hb, null);
});

test('impact cache fits the shared budget and uses prewarmed frames on every quality', (t) => {
  const r = renderer(t);
  const sheet = (name) => ({ name, meta: JSON.parse(readFileSync(new URL('../assets/fx/' + name + '.json', import.meta.url))) });
  r.fx = sheet('impact');
  r.fx2 = sheet('impact2');
  r.fx3 = sheet('impact3');
  r.fxEarth = sheet('earth');
  r.fxWater = sheet('water-impact');
  for (const quality of ['high', 'medium', 'auto', 'low']) {
    r.quality = quality;
    r.clearBlends();
    assert.equal(r.blendBytes, 0);
    assert.ok(r.prewarmFx(Infinity));
    assert.equal(r.blends.size, quality === 'low' ? 257 : 383);
    assert.ok(r.blendBytes <= r.fxQuality.bytes);
    const frame = r.blends.get('earth:0');
    assert.ok(frame);
    assert.equal(r.blendFx(r.fxEarth, 0), frame);
    assert.equal(r.blendBytes, [...r.blends.values()].reduce((sum, c) => sum + c.width * c.height * 4, 0));
    r.clearBlends('water-impact');
    assert.ok(!r.blends.has('water-impact:0'));
    assert.equal(r.blends.get('earth:0'), frame);
  }
});

test('sea effects follow the map and late responses cannot reattach to dry land', async (t) => {
  const r = renderer(t);
  r.loadLandImpact = () => {};
  r.fx = {};
  r.prewarmFx = () => true;
  r.loadSheet = async (name) => ({ name });
  const land = { tiles: [{}] }, pond = { tiles: [{ sea: 1, block: 1 }] }, coast = { tiles: [{ sea: 1 }] };
  await r.loadImpact(pond);
  assert.ok(r.fxWater && r.fxRipple && !r.fxSurf);
  await r.loadImpact(coast);
  assert.ok(r.fxSurf);
  await r.loadImpact(land);
  await Promise.all([r.loadImpact(coast), r.loadImpact(land)]);
  assert.ok(!r.fxWater && !r.fxRipple && !r.fxSurf);
});

test('changing battles keeps current armies, allies, buildings and shared sprites', (t) => {
  const r = renderer(t);
  const groups = ['units', 'props-bare', 'props-snow', 'soldiers-uk', 'soldiers-france', 'soldiers-marins', 'soldiers-italy'];
  r.atlas = Object.fromEntries(groups.map((key) => [key, {}]));
  r.atlasLoading = { ...r.atlas, 'soldiers-usa': {} };
  r.backdrops = { house: {}, ruin: {}, old: {} };
  r.retainBattleAssets({ nations: ['uk', 'france'], season: 'winter', units: [] }, ['marins'], [{ img: 'house' }, { img: 'ruin' }]);
  assert.deepEqual(Object.keys(r.atlas), ['units', 'props-snow', 'soldiers-uk', 'soldiers-france', 'soldiers-marins']);
  assert.deepEqual(Object.keys(r.atlasLoading), Object.keys(r.atlas));
  assert.deepEqual(Object.keys(r.backdrops), ['house', 'ruin']);
});

test('a late voice decode cannot repopulate the previous army cache', async (t) => {
  const voices = new Voices();
  voices.recordings = { france: { select: [{ file: 'fr' }] } };
  voices.decoded = { fr: {}, preview: {} };
  const fetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = fetch; });
  globalThis.fetch = async () => ({ arrayBuffer: async () => new ArrayBuffer(1) });
  let finish;
  const started = new Promise((resolve) => {
    voices.sound = { ctx: { decodeAudioData: () => new Promise((done) => { finish = done; resolve(); }) } };
  });
  const pending = voices.decode('uk', voices.sound.ctx);
  await started;
  voices.retainArmy('marins');
  finish({});
  assert.equal(await pending, null);
  assert.deepEqual(Object.keys(voices.decoded), ['fr']);
});

test('terrain damage stays local for repeated hits and separate shell groups', (t) => {
  const r = renderer(t);
  Object.assign(r, { relief: { W: 69, Ht: 69 }, gw: 2304, gh: 1376, OX: 1152, OY: 128 });
  const hits = Array(100).fill({ x: 22, y: 44 });
  hits.push({ x: 24, y: 43 }, { x: 46, y: 24 }, { x: 47, y: 24 });
  const regions = r.groundRegions(hits);
  assert.equal(regions.length, 2);
  assert.ok(regions.every(({ clip }) => clip.w * clip.h < r.gw * r.gh / 10));
  const [edge] = r.groundRegions([{ x: -9, y: 76 }]);
  assert.deepEqual([edge.x0, edge.y0], [0, 68]);
  assert.equal(r.groundRegions([]), null, 'no damage list requires a full redraw');
  const widespread = Array.from({ length: 16 }, (_, i) => ({ x: i % 4 * 10, y: Math.floor(i / 4) * 10 }));
  assert.equal(r.groundRegions(widespread), null, 'bound the number of patches per redraw');
});
