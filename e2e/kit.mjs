// Başsız tarayıcıda koyu temayla test ortamı.
import { chromium } from 'playwright-core';
export async function start(o = {}) {
  const b = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1360, height: 820 }, colorScheme: 'dark', acceptDownloads: true }); p.setDefaultTimeout(15000); let errs = 0;
  p.on('pageerror', e => { errs++; console.log('ERR', (e.stack ?? '').slice(0, 600)); }); p.on('console', m => { if (m.type() === 'error' || (m.type() === 'warning' && !/GPU stall|swiftshader/i.test(m.text()))) { if (/404/.test(m.text())) return; errs++; console.log(m.type(), m.text().slice(0, 700)); } });
  await p.addInitScript(x => localStorage.setItem('stippla-matter-prefs', JSON.stringify({ theme: 'dark', lang: 'en', matQ: 512, paintQ: 1024, ...x })), o); await p.goto(process.env.URL ?? 'http://localhost:5198/'); await p.waitForSelector('.home');
  const T = Date.now(); return { b, p, errs: () => errs, shot: async n => { await p.waitForTimeout(700); await p.screenshot({ path: `/tmp/s/${n}.jpg`, type: 'jpeg', quality: 80 }); console.log(n, ((Date.now() - T) / 1000).toFixed(1)); } };
}
