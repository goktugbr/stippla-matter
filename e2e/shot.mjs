import { chromium } from 'playwright-core';
const [url, out, w = 1500, h = 900, full] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: +w, height: +h } }); p.on('pageerror', e => console.log('ERR', e.stack)); p.on('console', m => ['error', 'warning'].includes(m.type()) && console.log(m.type(), m.text().slice(0, 900)));
let bad; const fail = new Promise(r => bad = r); p.on('pageerror', () => bad()); p.on('response', r => r.status() >= 500 && bad());
const t = Date.now(); await p.goto(url); await Promise.race([fail, p.waitForFunction(() => document.title === 'done', null, { timeout: 50000 }).catch(e => console.log(String(e).slice(0, 100)))]); console.log(Date.now() - t, 'ms'); await p.screenshot({ path: out, fullPage: !!full }); await b.close();
