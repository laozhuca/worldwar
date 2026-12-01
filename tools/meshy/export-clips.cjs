// Collects the animation clips of several Meshy animation files (each a full copy of the model) into one small
// JSON file of named clips, applied to the rigged model when rendering.  node export-clips.cjs <dir> <out.json> file=name1,name2 ...
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path'); const http = require('http');
(async () => {
  const [dir, out, ...specs] = process.argv.slice(2);
  const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]); const f = fs.existsSync(path.join(__dirname, u)) ? path.join(__dirname, u) : path.join(dir, u); fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); r.end(d); }); });
  await new Promise((res) => srv.listen(0, res));
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); const p = await b.newPage();
  await p.goto(`http://localhost:${srv.address().port}/index.html`); await p.waitForFunction(() => window.ready);
  const all = [];
  for (const s of specs) { const [file, names] = s.split('='); all.push(...await p.evaluate(([f, n]) => R.exportClips(f, n.split(',')), [file, names])); }
  fs.writeFileSync(out, JSON.stringify(all)); console.log(all.map((c) => `${c.name} ${c.duration.toFixed(2)}s`).join('\n'), '\n', (fs.statSync(out).size / 1024).toFixed(0), 'KB');
  await b.close(); srv.close();
})();
