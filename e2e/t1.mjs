import { start } from './kit.mjs';
const { b, p, shot, errs } = await start();
await shot('home'); await p.getByRole('button', { name: 'New material' }).click(); await shot('mat1'); await p.locator('.mt[data-key]').nth(1).click(); await p.waitForTimeout(3000); await shot('mat2');
await p.getByRole('button', { name: 'Model', exact: true }).click(); await shot('model0'); console.log('errs', errs()); await b.close();
