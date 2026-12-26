import { start } from './kit.mjs';
const { b, p, shot, errs } = await start(); await p.evaluate(() => { stp.bakeQ.size = 256; stp.bakeQ.samples = 8; }); const drag = async (pts, btn = 'left') => { await p.mouse.move(...pts[0]); await p.mouse.down({ button: btn }); for (const q of pts.slice(1)) { await p.mouse.move(...q, { steps: 4 }); await p.waitForTimeout(60); } await p.mouse.up({ button: btn }); };
await p.getByRole('button', { name: 'Model with clay' }).click(); await p.waitForTimeout(1500); await shot('model1');
await p.getByRole('button', { name: 'Add shape' }).last().click(); await p.getByRole('menuitem', { name: 'Box' }).click(); await shot('model2');
await p.keyboard.press('c'); await p.getByLabel('Mirror').check().catch(() => { }); await drag([[660, 350], [620, 300], [600, 240]]); await p.waitForTimeout(800); await shot('model3');
await p.keyboard.press('x'); await drag([[720, 420], [760, 440], [800, 430]]); await p.waitForTimeout(800); await drag([[700, 700], [800, 690]], 'right'); await shot('model4');
await p.getByRole('button', { name: 'Paint', exact: true }).click(); await p.waitForTimeout(5000); await shot('model5');
await p.locator('.mt[data-key]').nth(4).click(); await p.waitForTimeout(3000); await shot('model6'); console.log('errs', errs()); await b.close();
