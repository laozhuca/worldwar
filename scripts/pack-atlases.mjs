// Packs the rendered sprites into a few WebP sprite sheets so the game downloads ~a dozen files
// instead of ~430 separate PNGs. Dev-only (uses Playwright's Chromium to encode WebP).
//   node scripts/pack-atlases.mjs
// Output: assets/atlas/<group>-<n>.webp + assets/atlas/<group>.json
//   frames[name] = { s: sheet index, x, y, w, h, ax, ay, scale }
// and each sheet at half and a quarter of the size (<group>-<n>h.webp, <group>-<n>q.webp; the same layout scaled -
// sprites are placed on multiples of 4 pixels so they stay aligned): the game draws from the smallest one that still
// has a pixel for every pixel on screen, so zoomed out it decodes and samples a quarter or a sixteenth as much
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const A = join(root, 'assets');
const OUT = join(A, 'atlas');
const SHEET = 2048, PAD = 4, QUALITY = 0.9, LODS = 3; // (full, half, quarter)

const groups = {};
const props = JSON.parse(readFileSync(join(A, 'props', 'manifest.json'), 'utf8'));
for (const [k, m] of Object.entries(props)) {
  const g = k.startsWith('mg_') || k.startsWith('gun_') || k.startsWith('tank_') ? 'units' : k.startsWith('plane_') || k.startsWith('bomb_') ? 'air' : k.endsWith('_s') ? 'props-snow' : 'props-bare'; // (air: the bombers and their bombs)
  (groups[g] ||= []).push({ name: k, file: join(A, 'props', k + '.png'), ...m });
}
for (const nation of readdirSync(join(A, 'soldiers'))) {
  const man = JSON.parse(readFileSync(join(A, 'soldiers', nation, 'manifest.json'), 'utf8'));
  for (const [k, m] of Object.entries(man)) {
    if (k === 'portrait') continue;
    (groups['soldiers-' + nation] ||= []).push({ name: k, file: join(A, 'soldiers', nation, k + '.png'), ...m });
  }
}

/** Shelf packing, tallest first. */
function pack(items) {
  items.sort((a, b) => b.h - a.h || b.w - a.w);
  const sheets = [];
  let sheet = null, x = 0, y = 0, rowH = 0;
  const newSheet = () => { sheet = { items: [], w: 0, h: 0 }; sheets.push(sheet); x = 0; y = 0; rowH = 0; };
  newSheet();
  const up4 = (v) => Math.ceil(v / 4) * 4; // (every sprite at a multiple of 4: aligned in the half and quarter sheets)
  for (const it of items) {
    const w = up4(it.w + PAD), h = up4(it.h + PAD);
    if (x + w > SHEET) { x = 0; y += rowH; rowH = 0; }
    if (y + h > SHEET) newSheet();
    it.x = x; it.y = y; it.s = sheets.length - 1;
    sheet.items.push(it);
    x += w; rowH = Math.max(rowH, h);
    sheet.w = Math.max(sheet.w, x); sheet.h = Math.max(sheet.h, y + rowH);
  }
  return sheets;
}

let chromium;
try { ({ chromium } = await import('playwright')); }
catch { ({ chromium } = createRequire(import.meta.url)('playwright')); }

// node scripts/pack-atlases.mjs props-bare props-snow  -> repack only those groups
const only = process.argv.slice(2);
if (only.length) { for (const g of Object.keys(groups)) if (!only.includes(g)) delete groups[g]; }
else if (existsSync(OUT)) rmSync(OUT, { recursive: true });
mkdirSync(OUT, { recursive: true });
const index = existsSync(join(OUT, 'index.json')) && only.length ? JSON.parse(readFileSync(join(OUT, 'index.json'), 'utf8')) : {};
for (const g of only) for (const f of readdirSync(OUT)) if (f.startsWith(g + '-') && f.endsWith('.webp')) rmSync(join(OUT, f));
const browser = await chromium.launch();
const page = await browser.newPage();
let total = 0;
for (const [g, items] of Object.entries(groups)) {
  const sheets = pack(items);
  const frames = {};
  for (let s = 0; s < sheets.length; s++) {
    const sh = sheets[s];
    const payload = sh.items.map((it) => ({ x: it.x, y: it.y, url: 'data:image/png;base64,' + readFileSync(it.file).toString('base64') }));
    const urls = await page.evaluate(async ({ w, h, payload, q, lods }) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d');
      for (const p of payload) { const i = new Image(); i.src = p.url; await i.decode(); x.drawImage(i, p.x, p.y); }
      const out = [c.toDataURL('image/webp', q)];
      // the smaller copies: halved step by step (each a good 2:1 filter)
      let src = c;
      for (let l = 1; l < lods; l++) {
        const d = document.createElement('canvas'); d.width = Math.ceil(w / 2 ** l); d.height = Math.ceil(h / 2 ** l);
        const dx = d.getContext('2d'); dx.imageSmoothingEnabled = true; dx.imageSmoothingQuality = 'high';
        dx.drawImage(src, 0, 0, src.width / 2, src.height / 2); out.push(d.toDataURL('image/webp', q)); src = d;
      }
      return out;
    }, { w: sh.w, h: sh.h, payload, q: QUALITY, lods: LODS });
    urls.forEach((url, l) => { const buf = Buffer.from(url.split(',')[1], 'base64'); writeFileSync(join(OUT, `${g}-${s}${['', 'h', 'q'][l]}.webp`), buf); total += buf.length; });
    for (const it of sh.items) frames[it.name] = { s, x: it.x, y: it.y, w: it.w, h: it.h, ax: it.ax, ay: it.ay, scale: it.scale, ...(it.props ? { props: it.props } : {}) }; // (props: a bomber's propeller discs)
  }
  // v: a content hash, added to the sheet URLs so browsers never pair a cached old sheet with new frames
  const v = createHash('sha1').update(Buffer.concat(sheets.flatMap((_, i) => ['', 'h', 'q'].map((l) => readFileSync(join(OUT, `${g}-${i}${l}.webp`)))))).digest('hex').slice(0, 10);
  writeFileSync(join(OUT, g + '.json'), JSON.stringify({ sheets: sheets.length, v, lods: LODS, frames }) + '\n');
  index[g] = sheets.length;
  console.log(`${g}: ${items.length} sprites -> ${sheets.length} sheet(s)`);
}
await browser.close();
writeFileSync(join(OUT, 'index.json'), JSON.stringify(index, null, 1) + '\n');
console.log(`total ${(total / 1024 / 1024).toFixed(2)} MB`);
