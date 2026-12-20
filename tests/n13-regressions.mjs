// Regressionstester för omgranskning 13 (N19, N23) som Mikael beordrat åtgärdade 19 dec.
//   BASE=http://localhost:8770/test/ node tests/n13-regressions.mjs   (rättad)
//   BASE=http://localhost:8775/test/ node tests/n13-regressions.mjs   (granskad f7605a7)
import { newCtx, open, reload, addNew, raw, state, exportJson, importJson, run, assert, report, DBN, INT_A, KEY_A } from './lib.mjs';
const wait = ms => new Promise(r => setTimeout(r, ms));

// N19: Ångra på ett gammalt kvitto efter import av samma fil i en annan flik får inte ändra det importerade lagret.
for (const nc of [false, true]) {
  await run('N19' + (nc ? '/nc' : ''), 'Gammalt Ångra efter import påverkar inte det importerade lagret' + (nc ? ' [utan flikmeddelanden]' : ''), async () => {
    const bad = [];
    for (let i = 0; i < 3; i++) {
      const ctx = await newCtx();
      const a = await open(ctx, undefined, { noChannel: nc });
      await addNew(a, INT_A, 'kyl', 75); await wait(150);
      assert(await a.isVisible('#toast-undo'), 'ingen Ångra-knapp efter registrering');
      const b = await open(ctx); const f = await exportJson(b);
      const im = await importJson(b, f); assert(/klar/.test(im), 'importen gick inte igenom: ' + im);
      await wait(300);
      let msg = '(Ångra-knappen dold)';
      if (await a.isVisible('#toast-undo')) { await a.click('#toast-undo'); await wait(500); msg = await a.textContent('#toast-text'); }
      else if (nc) bad.push(`${i}: knappen doldes trots avstängda flikmeddelanden – skrivskyddet prövades inte`);
      await reload(a); const s = await state(a); const r = await raw(a);
      const undos = r.events.filter(e => e.type === 'undo').length;
      if (!s.inv.some(x => x.key === KEY_A && x.level === 75)) bad.push(`${i}: importerat lager ändrat (${s.inv.length} st) efter "${msg}"`);
      if (undos) bad.push(`${i}: ${undos} undo-händelser skrevs efter "${msg}"`);
      if (/^Ångrat/.test(msg)) bad.push(`${i}: appen sade "Ångrat"`);
      await ctx.close();
    }
    assert(!bad.length, bad.join(' | '));
    return '3 upprepningar';
  });
}
// Motexempel: vanligt Ångra (utan import emellan) fungerar fortfarande.
await run('N19-ok', 'Ångra utan import emellan fungerar som förut', async () => {
  const ctx = await newCtx(); const a = await open(ctx);
  await addNew(a, INT_A, 'kyl', 75); await wait(150); await a.click('#toast-undo'); await wait(500);
  const msg = await a.textContent('#toast-text'); await reload(a); const s = await state(a); await ctx.close();
  assert(/Ångrat/.test(msg) && !s.inv.length, `ångra fungerade inte: "${msg}", ${s.inv.length} kvar`);
});

// N23: täta flikmeddelanden under omladdning får inte ge sidfel.
await run('N23', 'Flikmeddelanden innan databasen öppnats ger inga sidfel (8 omladdningar, signal varannan ms)', async () => {
  const ctx = await newCtx(); const a = await open(ctx); await addNew(a, INT_A, 'kyl', 75);
  const sender = await open(ctx);
  await sender.evaluate(dbn => { const c = new BroadcastChannel('koket-002:' + dbn); window.__spam = setInterval(() => c.postMessage({ type: 'changed' }), 2); }, DBN);
  const errs = []; a.on('pageerror', e => errs.push(e.message));
  for (let i = 0; i < 8; i++) { await reload(a); await wait(100); }
  await sender.evaluate(() => clearInterval(window.__spam));
  const s = await state(a); await ctx.close();
  assert(!errs.length, `${errs.length} sidfel, t.ex. ${errs[0]}`);
  assert(s.inv.some(x => x.key === KEY_A && x.level === 75), 'lagret läses inte korrekt efter omladdningarna');
  return '0 sidfel';
});

await report('KÖKET-002 – regressionstester för omgranskning 13');
