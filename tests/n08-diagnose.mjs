// N08 – diagnos av instabila P1-06. Kör samma tangentbordssekvens många gånger och loggar
// för varje tangenttryck: fokuserat element, om appens knapphanterare anropade input.click(),
// om webbläsaren gav ett filechooser-event, och om input fick ett 'cancel'-event från föregående väljare.
// Varianter: A = som P1-06 (nästa tangent direkt efter avbruten väljare),
//            B = vänta på att föregående väljare stängts ('cancel'-event på input) innan nästa tangent,
//            C = som A, men Playwrights avlyssning av filväljare slås på (lyssnare) innan första tangenttrycket.
import { newCtx, open, browser, BASE } from './lib.mjs';
const N = Number(process.env.N || 30);
const stats = {};
async function once(variant) {
  const ctx = await newCtx({ init: () => {
    window.__log = [];
    const orig = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () { if (this.type === 'file') window.__log.push({ t: performance.now(), ev: 'input.click', ua: navigator.userActivation.isActive }); return orig.call(this); };
    document.addEventListener('cancel', e => { if (e.target.type === 'file') window.__log.push({ t: performance.now(), ev: 'cancel' }); }, true);
  } });
  const p = await open(ctx);
  if (variant === 'C') { p.on('filechooser', () => {}); await p.waitForTimeout(100); }
  await p.click('nav button[data-view=settings]'); await p.focus('#export'); await p.keyboard.press('Tab');
  const out = [];
  for (const key of ['Enter', 'Space']) {
    const before = await p.evaluate(() => ({ active: document.activeElement.id, n: window.__log.length }));
    let fc = null;
    try { [fc] = await Promise.all([p.waitForEvent('filechooser', { timeout: 2000 }), p.keyboard.press(key)]); } catch (_) {}
    const log = await p.evaluate(n => window.__log.slice(n), before.n);
    out.push({ key, active: before.active, handler: log.some(l => l.ev === 'input.click'), activation: (log.find(l => l.ev === 'input.click') || {}).ua, chooser: !!fc });
    if (fc) {
      await fc.setFiles([]);
      if (variant === 'B') await p.waitForFunction(n => window.__log.slice(n).some(l => l.ev === 'cancel'), before.n, { timeout: 2000 }).catch(() => {});
    }
  }
  await ctx.close();
  return out;
}
for (const variant of (process.env.VARIANTS || 'A,B,C').split(',')) {
  const s = stats[variant] = { runs: 0, ok: 0, fail: [] };
  for (let i = 0; i < N; i++) {
    const o = await once(variant); s.runs++;
    if (o.every(x => x.chooser)) s.ok++; else s.fail.push(o.filter(x => !x.chooser));
  }
}
await browser.close();
console.log(`N08-diagnos (BASE=${BASE}, N=${N} per variant)`);
for (const [v, s] of Object.entries(stats)) {
  console.log(`Variant ${v}: ${s.ok}/${s.runs} körningar fick filväljare för både Enter och Space`);
  for (const f of s.fail) console.log('  miss: ' + JSON.stringify(f));
}
