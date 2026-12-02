// Renders sprite jobs: node sprites.cjs <model.glb> <jobs.json> <out dir> [clips.json]  (serves its folder itself;
// the files it names are looked up there)
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path'); const http = require('http');
const ROOT = process.env.ROOT || (fs.existsSync(path.join(__dirname, 'r3')) ? path.join(__dirname, 'r3') : __dirname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json' };
(async () => {
  const [man, jobsFile, out, clips] = process.argv.slice(2); const jobs = JSON.parse(fs.readFileSync(jobsFile));
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(d); }); });
  await new Promise((res) => srv.listen(0, res)); const port = srv.address().port;
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); const p = await b.newPage();
  p.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text()); }); p.on('pageerror', (e) => console.log('PAGEERR', e.message));
  fs.mkdirSync(out, { recursive: true });
  // jobs may name their own model (another animation file of the same rigged man); one page load per model
  const models = [...new Set(jobs.map((j) => j.model || man))];
  for (const model of models) {
    await p.goto(`http://localhost:${port}/index.html` + (process.env.Q || '')); await p.waitForFunction(() => window.ready);
    console.log(model, JSON.stringify(await p.evaluate(([m, c]) => R.load(m, 'rifle.glb', 1.92, c || null), [model, clips])).slice(0, 120));
    if (process.env.GUN) console.log('gun', JSON.stringify(await p.evaluate((u) => R.loadGun(u), process.env.GUN)));
    for (const j of jobs.filter((j) => (j.model || man) === model)) { const url = await p.evaluate((j) => (j.gun ? R.gunFrame(j) : R.frame(j)), j); fs.writeFileSync(`${out}/${j.name}.png`, Buffer.from(url.split(',')[1], 'base64')); }
  }
  await b.close(); srv.close();
})();
