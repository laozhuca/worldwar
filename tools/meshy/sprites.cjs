const { chromium } = require('playwright'); const fs = require('fs');
(async () => {
  const [man, jobs, out] = [process.argv[2], JSON.parse(fs.readFileSync(process.argv[3])), process.argv[4]];
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); const p = await b.newPage();
  p.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text()); }); p.on('pageerror', (e) => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:8765/index.html' + (process.env.Q || '')); await p.waitForFunction(() => window.ready);
  console.log(JSON.stringify(await p.evaluate(([m]) => R.load(m, 'rifle.glb', 1.92), [man])).slice(0, 2000));
  fs.mkdirSync(out, { recursive: true });
  for (const j of jobs) { const url = await p.evaluate((j) => R.frame(j), j); fs.writeFileSync(`${out}/${j.name}.png`, Buffer.from(url.split(',')[1], 'base64')); }
  await b.close();
})();
