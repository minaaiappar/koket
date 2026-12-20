// Webbläsartest för "Lägg till från fil" (node tests/tillagg-ui.mjs <tilläggsfil> <hel säkerhetskopia>)
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
const BASE = process.env.BASE || 'http://localhost:8770/test/';
const [ADD, FULL, ADD2] = process.argv.slice(2);
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FEL  ') + m); if (!c) process.exitCode = 1; };
const browser = await pw.chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 412, height: 900 }, serviceWorkers: 'block' });
await ctx.addInitScript(() => { window.__KOKET_TEST = true; });
const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.waitForFunction(() => document.documentElement.dataset.ready === '1');
const count = () => p.evaluate(() => document.querySelectorAll('#stock-list .item').length);
const toast = async () => { await p.waitForSelector('#toast:not([hidden])'); const t = await p.textContent('#toast-text'); await p.evaluate(() => { document.querySelector('#toast').hidden = true; }); return t; };
// 1. hel säkerhetskopia först (Ersätt)
await p.click('nav button[data-view=settings]');
await p.setInputFiles('#import', FULL); await p.waitForSelector('#import-confirm:not([hidden])'); await p.click('#import-yes'); await toast();
await p.click('nav button[data-view=stock]'); const before = await count();
// 2. fel filtyp i Lägg till
await p.click('nav button[data-view=settings]');
await p.setInputFiles('#add-file', FULL); ok((await toast()).includes('hel säkerhetskopia'), 'Hel säkerhetskopia avvisas i Lägg till');
// 3. lägg till
await p.setInputFiles('#add-file', ADD); await p.waitForSelector('#add-confirm:not([hidden])');
const txt = await p.textContent('#add-text'); ok(/52 förpackningar/.test(txt), 'Bekräftelse: ' + txt);
await p.click('#add-yes'); ok(/52 förpackningar lades till/.test(await toast()), 'Tillagt');
await p.click('nav button[data-view=stock]'); const after = await count();
ok(after === before + 52, `Lagret växte ${before} → ${after}`);
// 4. samma fil igen
await p.click('nav button[data-view=settings]');
await p.setInputFiles('#add-file', ADD); ok(/redan tillagd/.test(await toast()), 'Samma fil två gånger stoppas');
// 4b. tilläggsfil vald med Importera (av misstag) ska ge Lägg till-bekräftelsen, inte ersätta
if (ADD2) {
  await p.setInputFiles('#import', ADD2); await p.waitForSelector('#add-confirm:not([hidden])');
  ok(await p.isHidden('#import-confirm'), 'Tilläggsfil via Importera: ingen Ersätt-fråga');
  await p.click('#add-yes'); ok(/förpackningar lades till/.test(await toast()), 'Tilläggsfil via Importera: tillagd');
}
// 5. ångra-historik och export fungerar
await p.reload(); await p.waitForFunction(() => document.documentElement.dataset.ready === '1');
await p.click('nav button[data-view=stock]'); ok(await count() >= after, 'Kvar efter omladdning');
ok((await p.textContent('#stock-list')).includes('Nötfärs 12%'), 'ICA-vara syns i lagret');
const valid = await p.evaluate(async () => { const C = await import('./core.js'); return C.validateBackup(C.exportPayload(window.__koket.S, 'x')).ok; });
ok(valid, 'Export efter tillägg klarar appens kontroll');
ok(errs.length === 0, 'Inga sidfel ' + errs.join('; '));
await browser.close();
