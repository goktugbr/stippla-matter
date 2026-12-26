import { start } from './kit.mjs'; import { writeFileSync } from 'node:fs';
// Işın izleme: küçük boyda birkaç geçiş; sayfa bloke olsa da sonucu bekler
const { b, p, errs } = await start(); await p.evaluate(() => { stp.bakeQ.size = 256; stp.bakeQ.samples = 8; stp.testSize(240, 135); }); await p.evaluate(() => stp.create('stage')); await p.waitForTimeout(1500);
await p.evaluate(() => { stp.prefs; window.__t = performance.now(); void stp.renderDialog(); }); p.setDefaultTimeout(70000);
const r = await p.evaluate(() => new Promise(ok => { const t0 = performance.now(), i = setInterval(() => { const t = document.querySelector('.rfoot .muted')?.textContent ?? '', n = parseInt(t.replace(/^\D+/, '')); if (n >= 6 || performance.now() - t0 > 60000) { clearInterval(i); document.querySelector('.rfoot .btn').click(); ok([t, performance.now() - t0, document.querySelector('.rcv').toDataURL()]); } }, 200); }));
console.log(r[0], r[1]); writeFileSync('/tmp/s/render.png', Buffer.from(r[2].split(',')[1], 'base64')); console.log('errs', errs()); await b.close();
