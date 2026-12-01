// The Simplified Chinese edition, served at /zh/: a translated copy of the game's scripts and page, made from the
// English sources with the dictionary in scripts/zh/dict.json. Run by scripts/stamp.mjs; the output (zh/) is not
// edited by hand.
//   strings: [English, Chinese] - a string literal in src/*.js, exactly as written between its quotes
//   html:    [English, Chinese] - a piece of text, or an attribute's value, in index.html
//   raw:     [file, English, Chinese] - any other piece of source text, replaced as it stands (before the strings)
// voice.js is copied untranslated: the soldiers speak their own languages in either edition.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';

const dict = JSON.parse(readFileSync('scripts/zh/dict.json', 'utf8'));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const unused = [];
const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 8);

export function buildZh({ quiet = false } = {}) {
  rmSync('zh', { recursive: true, force: true });
  mkdirSync('zh/src', { recursive: true });
  const mods = readdirSync('src').filter((f) => f.endsWith('.js')).sort();
  const used = new Set();
  const out = {};
  for (const f of mods) {
    let src = readFileSync(`src/${f}`, 'utf8');
    if (f !== 'voice.js') {
      for (const [file, en, zh] of dict.raw) if (file === `src/${f}` && src.includes(en)) { src = src.split(en).join(zh); used.add('r' + file + en); }
      for (const [en, zh] of dict.strings) for (const q of ["'", '"', '`']) {
        const from = q + en + q;
        if (src.includes(from)) { src = src.split(from).join(q + zh + q); used.add('s' + en); }
      }
    }
    out[f] = src;
    writeFileSync(`zh/src/${f}`, src);
  }
  // the page: lang, a base one level up (so the pictures, sounds and stylesheet are shared), its own scripts
  let html = readFileSync('index.html', 'utf8');
  for (const [file, en, zh] of dict.raw) if (file === 'index.html' && html.includes(en)) { html = html.split(en).join(zh); used.add('r' + file + en); }
  for (const [en, zh] of dict.html) {
    const pat = esc(en).replace(/ /g, '\\s+');
    const re = new RegExp(`(>\\s*)${pat}(\\s*<)|(="\\s*)${pat}(\\s*")`, 'g');
    if (re.test(html)) { html = html.replace(re, (m, a, b, c, d) => (a !== undefined ? a + zh + b : c + zh + d)); used.add('h' + en); }
  }
  html = html.replace('<html lang="en">', '<html lang="zh-CN">').replace('<head>', '<head>\n  <base href="../">');
  const map = Object.fromEntries(mods.map((f) => [`./zh/src/${f}`, `./zh/src/${f}?v=${hash(out[f])}`]));
  html = html.replace(/<script type="importmap">[\s\S]*?<\/script>/, `<script type="importmap">\n  ${JSON.stringify({ imports: map }, null, 2).replace(/\n/g, '\n  ')}\n  </script>`);
  html = html.replace(/src="src\/main\.js(\?v=[^"]*)?"/, `src="zh/src/main.js?v=${hash(out['main.js'])}"`);
  writeFileSync('zh/index.html', html);
  for (const [en] of dict.strings) if (!used.has('s' + en)) unused.push(en);
  for (const [en] of dict.html) if (!used.has('h' + en)) unused.push(en);
  for (const [file, en] of dict.raw) if (!used.has('r' + file + en)) unused.push(`${file}: ${en}`);
  if (!quiet && unused.length) console.log(`zh: ${unused.length} translations no longer match the English (the text has changed):\n  ` + unused.map((s) => s.slice(0, 90)).join('\n  '));
  return unused;
}
if (import.meta.url === `file://${process.argv[1]}`) buildZh();
