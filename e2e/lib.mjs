// Kütüphane küçük resimlerini üretir: node e2e/lib.mjs <parça> <parça sayısı>
import { start } from './kit.mjs'; import { writeFileSync } from 'node:fs';
const [i, n] = process.argv.slice(2).map(Number), { b, p } = await start({ matQ: 1024 }); const keys = (await p.evaluate(() => stp.keys)).filter((_, k) => k % n === i);
for (const k of keys) { const u = await p.evaluate(k => stp.libThumb(k), k); writeFileSync(`public/lib/${k}.webp`, Buffer.from(u.split(',')[1], 'base64')); } console.log(keys.length); await b.close();
