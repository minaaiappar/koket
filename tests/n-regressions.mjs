// Regressionstester för de nya felen i omgranskning 09 (N01–N08) och förstärkt MIG-01.
// Testerna styr appen via gränssnittet och läser databasen direkt (IndexedDB) – de använder inte
// appens interna objekt. Samma fil körs mot granskad version (41c5912) och mot rättad version.
//   BASE=http://localhost:8771/test/ node tests/n-regressions.mjs   (granskad, 41c5912)
//   BASE=http://localhost:8770/test/ node tests/n-regressions.mjs   (rättad)
//   ONLY=N01,N02 begränsar; DEBUG=1 ger längre felutskrift.
import { newCtx, open, reload, scan, chooseNew, addNew, editLevel, isNewUi, raw, state, exportJson, chooseFile, importJson,
  same, run, assert, report, BASE, ROOT, DBN, MILK, INT_A, INT_B, KEY_A, KEY_B } from './lib.mjs';
import { buildInventory, sortEvents } from '../test/core.js';

const wait = ms => new Promise(r => setTimeout(r, ms));
const DUP_GAP = 2600; // kortets spärr mot omskanning (cooldown) är 2,5 s

// ---------------- N01 ----------------
await run('N01', 'Produktnamn som sparats i en annan flik skrivs inte över av ett öppet kort', async () => {
  const ctx = await newCtx(); const A = await open(ctx); const B = await open(ctx);
  // Fall 1: kortet är öppet i A (ny förpackning) medan namnet ändras i B.
  await scan(A, MILK); await chooseNew(A); await A.click('#place-buttons [data-p=kyl]');
  await B.click('nav button[data-view=register]'); await B.waitForSelector(`#reg-list [data-k="${MILK}"] input[data-f=name]`);
  await B.fill(`#reg-list [data-k="${MILK}"] input[data-f=name]`, 'Mjölk (Mikaels namn)'); await B.press(`#reg-list [data-k="${MILK}"] input[data-f=name]`, 'Tab');
  await B.waitForTimeout(300);
  await A.click('#level-buttons [data-l="100"]'); await A.waitForSelector('#card', { state: 'hidden' });
  let s = await state(A);
  assert(s.products[MILK].name === 'Mjölk (Mikaels namn)', `fall 1: namnet blev "${s.products[MILK].name}"`);
  assert(s.products[MILK].lastPlace === 'kyl', 'fall 1: inlärd plats sparades inte');
  // Fall 2: kortet är öppet i A (ändra befintlig) medan storleken ändras i B.
  await A.waitForTimeout(DUP_GAP); await scan(A, MILK);
  await B.click('nav button[data-view=scan]'); await B.click('nav button[data-view=register]');
  await B.fill(`#reg-list [data-k="${MILK}"] input[data-f=size]`, '1 l'); await B.press(`#reg-list [data-k="${MILK}"] input[data-f=size]`, 'Tab');
  await B.waitForTimeout(300);
  await editLevel(A, 50, 0, { dupAnswer: 'no' });
  s = await state(A);
  assert(s.products[MILK].size === '1 l' && s.products[MILK].name === 'Mjölk (Mikaels namn)', `fall 2: ${JSON.stringify({ n: s.products[MILK].name, s: s.products[MILK].size })}`);
  assert(s.inv.length === 1 && s.inv[0].level === 50, 'fall 2: nivån sparades inte');
  await ctx.close();
  return 'namn och storlek från flik B finns kvar efter sparning i flik A';
});

// ---------------- N02 ----------------
await run('N02', 'Återställning efter import förlorar inte registreringar gjorda efter importen', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, INT_A, 'kyl', 100); const file = await exportJson(p);
  await addNew(p, INT_B, 'frys', 50);                       // data före import: A + B
  assert(/klar/.test(await importJson(p, file)), 'importen gick inte igenom');
  await addNew(p, MILK, 'kyl', 75);                          // registrering EFTER importen
  await p.click('nav button[data-view=settings]'); await p.click('#restore-btn'); await p.waitForTimeout(200);
  let warned = false;
  if (await p.isVisible('#restore-confirm')) {
    const t = await p.textContent('#restore-text'); warned = /1 registrering/.test(t);
    assert(warned, 'bekräftelsen nämner inte registreringen efter importen: ' + t);
    await p.click('#restore-yes'); await p.waitForTimeout(300);
  }
  let s = await state(p);
  assert(s.inv.length === 2 && s.inv.some(i => i.key === KEY_B), 'återställningen gav inte data från före importen: ' + JSON.stringify(s.inv.map(i => i.key)));
  // Registreringen efter importen måste gå att få tillbaka.
  await p.click('nav button[data-view=scan]'); await p.click('nav button[data-view=settings]');
  if (await p.isVisible('#restore-btn')) {
    await p.click('#restore-btn'); await p.waitForTimeout(200);
    if (await p.isVisible('#restore-confirm')) { await p.click('#restore-yes'); await p.waitForTimeout(300); }
  }
  s = await state(p);
  assert(s.inv.some(i => i.key === MILK && i.level === 75), 'registreringen efter importen gick förlorad: ' + JSON.stringify(s.inv.map(i => i.key)));
  assert(s.inv.length === 2 && s.inv.some(i => i.key === KEY_A), 'tillbakabytet gav fel lager');
  await ctx.close();
  return 'varning med antal + återställning är ett byte som kan backas';
});

// ---------------- N03 ----------------
await run('N03', 'Import med ogiltig ändring (negativ/ogiltig mängd m.m.) avvisas och ändrar inget', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await scan(p, INT_A); await chooseNew(p); await p.click('#more summary'); await p.fill('#amount', '500'); await p.selectOption('#unit', 'g');
  await p.click('#save-amount'); await p.waitForSelector('#card', { state: 'hidden' });
  const base = await exportJson(p);
  const item = base.events.find(e => e.type === 'add').itemId;
  const upd = data => ({ ...base, events: [...base.events, { id: 'n03', at: Date.now(), group: 'n03', type: 'update', itemId: item, data }] });
  const cases = {
    'mängd −5': upd({ amount: -5, unit: 'g', level: null }), 'mängd 0': upd({ amount: 0, unit: 'g', level: null }),
    'mängd 1,5': upd({ amount: 1.5, unit: 'g', level: null }), 'mängd som text': upd({ amount: '12', unit: 'g', level: null }),
    'enhet kg': upd({ amount: 5, unit: 'kg', level: null }), 'bäst före "igår"': upd({ bestBefore: 'igår' }),
    'okänt fält': upd({ level: 50, rabatt: 10 }), 'data som lista': upd([50]),
  };
  const failed = [];
  for (const [name, obj] of Object.entries(cases)) {
    const msg = await importJson(p, obj);
    const after = await exportJson(p);
    if (!/avbröts/.test(msg) || !same(after, base)) failed.push(`${name} (${msg})`);
  }
  assert(!failed.length, 'accepterades: ' + failed.join('; '));
  const ok = await importJson(p, upd({ amount: 250, unit: 'g', level: null }));
  assert(/klar/.test(ok), 'giltig ändring avvisades: ' + ok);
  await ctx.close();
  return `${Object.keys(cases).length} ogiltiga varianter avvisade, giltig ändring godtas`;
});

// ---------------- N04 ----------------
await run('N04', 'Efter ett misslyckat filval kan den tidigare filen inte bekräftas', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, INT_A, 'kyl', 100); const file = await exportJson(p);
  await addNew(p, INT_B, 'frys', 50); const before = await exportJson(p);
  await chooseFile(p, file); assert(await p.isVisible('#import-confirm'), 'första filen gav ingen bekräftelse');
  await chooseFile(p, '{"trasig'); await p.waitForTimeout(200);
  const msg = await p.textContent('#toast-text');
  assert(/avbröts/.test(msg), 'inget felbesked för trasig fil');
  const visible = await p.isVisible('#import-confirm');
  await p.evaluate(() => document.querySelector('#import-yes').click()); await p.waitForTimeout(400); // även en dold knapp
  const after = await exportJson(p);
  assert(!visible, 'bekräftelsen för föregående fil visas fortfarande');
  assert(same(after, before), 'föregående fil importerades efter misslyckat filval');
  // Samma sak när det nya filvalet avbryts (ingen fil).
  await chooseFile(p, file); await p.setInputFiles('#import', []); await p.waitForTimeout(200);
  await p.evaluate(() => document.querySelector('#import-yes').click()); await p.waitForTimeout(300);
  // Ett tomt filval ger inget change-event i alla webbläsare; därför kontrolleras även Importera-knappen.
  await chooseFile(p, file); await p.evaluate(() => { const i = document.querySelector('#import'); i.click = () => {}; document.querySelector('#import-btn').click(); });
  await p.evaluate(() => document.querySelector('#import-yes').click()); await p.waitForTimeout(300);
  assert(same(await exportJson(p), before), 'bekräftelse överlevde nytt tryck på Importera');
  await ctx.close();
});

// ---------------- N05 ----------------
// Kräver service workers (ingen __KOKET_TEST). Produktionen ligger i ROOT, testversionen i BASE.
async function cacheKeys(p) { return p.evaluate(() => caches.keys()); }
async function waitCache(p, pred, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const k = await cacheKeys(p); if (pred(k)) return k; await wait(200); }
  return cacheKeys(p);
}
const isProd = k => k.startsWith('koket-002-v'), isTest = k => k.startsWith('koket-002-test');
await run('N05', 'Testversionens service worker raderar inte produktionens offlinecache', async () => {
  const ctx = await newCtx({ sw: true });
  const prod = await open(ctx, ROOT, { mustBeReady: false });
  let k = await waitCache(prod, ks => ks.some(isProd));
  assert(k.some(isProd), 'produktionens cache skapades inte: ' + k);
  const test = await open(ctx, BASE, { mustBeReady: false });
  k = await waitCache(test, ks => ks.some(isTest)); await wait(1500); k = await cacheKeys(test);
  assert(k.some(isTest), 'testversionens cache skapades inte: ' + k);
  assert(k.some(isProd), 'produktionens cache raderades när testversionen startade: ' + JSON.stringify(k));
  await ctx.close();
  return JSON.stringify(k);
});
await run('N05-B', 'Produktionens service worker raderar inte testversionens cache (gäller koden i roten)', async () => {
  const ctx = await newCtx({ sw: true });
  const test = await open(ctx, BASE, { mustBeReady: false });
  let k = await waitCache(test, ks => ks.some(isTest));
  const prod = await open(ctx, ROOT, { mustBeReady: false });
  await waitCache(prod, ks => ks.some(isProd)); await wait(1500); k = await cacheKeys(prod);
  assert(k.some(isTest), 'testversionens cache raderades av produktionens service worker: ' + JSON.stringify(k));
  await ctx.close();
  return JSON.stringify(k);
});
await run('N05-C', 'Produktionens cache tar inte upp testversionens filer', async () => {
  const ctx = await newCtx({ sw: true });
  const prod = await open(ctx, ROOT, { mustBeReady: false });
  await waitCache(prod, ks => ks.some(isProd));
  await prod.evaluate(() => navigator.serviceWorker.ready);
  await prod.reload(); await wait(500);                      // sidan styrs nu av produktionens service worker
  const test = await open(ctx, BASE, { mustBeReady: false }); await wait(1500);
  const urls = await test.evaluate(async () => { const out = []; for (const k of await caches.keys()) if (k.startsWith('koket-002-v')) for (const r of await (await caches.open(k)).keys()) out.push(r.url); return out; });
  const leaked = urls.filter(u => u.includes('/test/'));
  assert(!leaked.length, `${leaked.length} testfiler i produktionens cache, t.ex. ${leaked[0]}`);
  await ctx.close();
});

// ---------------- N06 ----------------
await run('N06', 'Dubbel aktivering ger en registrering (nivåknapp, ändra befintlig, lagervy)', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  // a) två klick i samma händelsecykel på samma nivåknapp
  await scan(p, MILK); await chooseNew(p);
  await p.evaluate(() => { const b = document.querySelector('#level-buttons [data-l="100"]'); b.click(); b.click(); });
  await p.waitForTimeout(500);
  let s = await state(p); const a = s.inv.length;
  // b) två olika nivåknappar direkt efter varandra
  await scan(p, INT_A); await chooseNew(p);
  await p.evaluate(() => { document.querySelector('#level-buttons [data-l="100"]').click(); document.querySelector('#level-buttons [data-l="50"]').click(); });
  await p.waitForTimeout(500);
  s = await state(p); const b = s.inv.filter(i => i.key === KEY_A).length;
  // c) andra klicket 15 ms senare (sparningen pågår)
  await scan(p, INT_B); await chooseNew(p);
  await p.evaluate(() => { const x = document.querySelector('#level-buttons [data-l="75"]'); x.click(); setTimeout(() => x.click(), 15); });
  await p.waitForTimeout(500);
  s = await state(p); const c = s.inv.filter(i => i.key === KEY_B).length;
  // d) ändra befintlig: dubbelklick på samma knapp ska ge EN händelse
  await p.waitForTimeout(DUP_GAP); const e0 = (await state(p)).events.length;
  await scan(p, MILK);
  if (await p.isVisible('#dup-box')) await p.click('#dup-no');
  const newUi = await isNewUi(p);
  if (!newUi && await p.getAttribute('#mode-seg [data-mode=edit]', 'aria-pressed') !== 'true') await p.click('#mode-seg [data-mode=edit]');
  if (!newUi) await p.locator('#existing-list input[type=radio]').first().check(); // äldre gränssnitt: välj förpackning först
  await p.evaluate(nu => { const x = document.querySelector(nu ? '#edit-rows .edit-row button[data-l="50"]' : '#level-buttons [data-l="50"]'); x.click(); x.click(); }, newUi);
  await p.waitForTimeout(500);
  const d = (await state(p)).events.length - e0;
  // e) lagervyn: dubbelklick på en nivå
  await p.click('nav button[data-view=stock]'); const e1 = (await state(p)).events.length;
  await p.evaluate(() => { const x = document.querySelector('#stock-list .item button[data-l="25"]'); x.click(); x.click(); });
  await p.waitForTimeout(500);
  const e = (await state(p)).events.length - e1;
  await ctx.close();
  const res = { a, b, c, d, e };
  assert(a === 1 && b === 1 && c === 1 && d === 1 && e === 1, 'antal registreringar/händelser per dubbel aktivering (väntat 1): ' + JSON.stringify(res));
  return JSON.stringify(res);
});

// ---------------- N07 ----------------
// Kamera: falsk kameraenhet + attrapp för BarcodeDetector som tar 250 ms att avkoda. Sparningen fördröjs
// ~700 ms av en annan flik som håller en skrivtransaktion. Testet mäter självt från bildrutan som lämnas
// till avkodaren till att bekräftelsen syns, och jämför med appens mätpost.
const CAM = () => {
  window.BarcodeDetector = class { constructor() {} async detect() {
    const c = window.__arm; if (!c) return [];
    window.__arm = null; window.__frameAt = performance.now();
    await new Promise(r => setTimeout(r, window.__decodeMs || 0)); return [{ rawValue: c }]; } };
  new MutationObserver(() => { const t = document.querySelector('#toast'); if (t && !t.hidden && window.__frameAt && !window.__toastAt) window.__toastAt = performance.now(); })
    .observe(document, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
};
async function holdMeta(q, ms) {
  await q.evaluate(([dbn, ms]) => new Promise(res => { const r = indexedDB.open(dbn); r.onsuccess = () => {
    const db = r.result, tx = db.transaction(['meta'], 'readwrite'), st = tx.objectStore('meta'), end = performance.now() + ms;
    (function spin() { if (performance.now() < end) st.get('x').onsuccess = spin; })(); tx.oncomplete = () => db.close(); res(); }; }), [DBN, ms]);
}
async function timings(p) { const m = await raw(p); const i = (m.metaKeys || []).indexOf('timings'); return i < 0 ? [] : m.meta[i]; }
await run('N07', 'V20 mäter från bildrutan med koden till sparat och bekräftat (kamera, känd vara)', async () => {
  const ctx = await newCtx({ init: CAM }); const p = await open(ctx); const q = await open(ctx);
  await scan(p, MILK); await p.click('#cancel-card');      // varan finns nu i registret, inget i lager
  await p.click('#cam-toggle'); await p.waitForFunction(() => /Rikta/.test(document.querySelector('#scan-status').textContent), null, { timeout: 5000 });
  await p.evaluate(code => { window.__decodeMs = 250; window.__arm = code; }, MILK);
  await p.waitForSelector('#card:not([hidden])');
  await p.evaluate(() => document.querySelector('#place-buttons [data-p=kyl]').click());
  await holdMeta(q, 700);                                    // sparningen måste vänta ~700 ms
  await p.bringToFront();                                    // appens flik är den som visas (ritas)
  await p.evaluate(() => document.querySelector('#level-buttons [data-l="100"]').click());
  await p.waitForSelector('#card', { state: 'hidden' }); await p.waitForTimeout(400);
  const t = await timings(p); const e = t[t.length - 1];
  const truth = await p.evaluate(() => window.__toastAt - window.__frameAt);
  const ms = typeof e === 'number' ? e : e && e.ms;
  assert(ms != null, 'ingen mätpost');
  assert(ms >= truth - 5 && ms <= truth + 250, `appen mätte ${ms} ms, verkligt intervall bildruta→bekräftelse ${Math.round(truth)} ms`);
  assert(typeof e === 'object' && e.method === 'camera' && e.known === true, 'mätposten saknar metod/känd vara: ' + JSON.stringify(e));
  await p.click('#cam-toggle'); await ctx.close();
  return `app ${ms} ms, verkligt ${Math.round(truth)} ms`;
});
await run('N07-B', 'Manuell kod räknas inte in i V20', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await scan(p, MILK); await p.click('#cancel-card');
  await scan(p, MILK); await p.click('#level-buttons [data-l="100"]'); await p.waitForSelector('#card', { state: 'hidden' }); await p.waitForTimeout(300);
  const t = await timings(p); const e = t[t.length - 1];
  await p.click('nav button[data-view=settings]'); const text = await p.textContent('#timing');
  assert(e && typeof e === 'object' && e.method === 'manual', 'manuell registrering är inte märkt som manuell: ' + JSON.stringify(e));
  assert(!/Median/i.test(text) || /inga kameraskanningar/i.test(text), 'V20-texten räknar in manuell kod: ' + text);
  await ctx.close();
});

// ---------------- N08 ----------------
// Rättad P1-06: filväljarlyssnaren registreras innan första tangenttrycket. 20 upprepningar.
await run('N08', 'Tangentbordsstyrd import (rättat test) – 20 av 20 körningar', async () => {
  let ok = 0; const misses = [];
  for (let i = 0; i < 20; i++) {
    const ctx = await newCtx(); const p = await open(ctx);
    p.on('filechooser', () => {});                           // slår på Playwrights avlyssning av filväljare i förväg
    await addNew(p, INT_A, 'kyl', 100); const before = await raw(p);
    await p.click('nav button[data-view=settings]'); await p.focus('#export'); await p.keyboard.press('Tab');
    let good = (await p.evaluate(() => document.activeElement.id)) === 'import-btn';
    for (const key of ['Enter', 'Space']) {
      try { const [fc] = await Promise.all([p.waitForEvent('filechooser', { timeout: 3000 }), p.keyboard.press(key)]); await fc.setFiles([]); }
      catch (_) { good = false; misses.push(`${i}:${key}`); }
    }
    const after = await raw(p); if (JSON.stringify(after.events) !== JSON.stringify(before.events)) good = false;
    if (good) ok++; await ctx.close();
  }
  assert(ok === 20, `${ok}/20, missar: ${misses.join(', ')}`);
  return '20/20';
});

// ---------------- Flöde (09 punkt 6) ----------------
await run('FLOW', 'Ändra befintlig = ett tryck på rätt förpackning; Lägg till ny kräver eget val; ryms vid 320 px', async () => {
  const out = [];
  for (const [w, big] of [[320, true], [360, false], [412, true]]) {
    const ctx = await newCtx({ viewport: { width: w, height: 740 } }); const p = await open(ctx);
    if (big) await p.addStyleTag({ content: 'body{font-size:20px!important}' });
    await addNew(p, INT_A, 'kyl', 100); await p.waitForTimeout(DUP_GAP); await addNew(p, INT_A, 'frys', 50); await p.waitForTimeout(DUP_GAP);
    await scan(p, INT_A);
    // Dubblettfrågan först: inga sparknappar synliga.
    assert(await p.isVisible('#dup-box'), 'ingen dubblettfråga');
    assert((await p.locator('#card button[data-l]:visible').count()) === 0, 'sparknappar synliga före svar');
    await p.click('#dup-no');
    assert(await isNewUi(p), 'kortet saknar rader per förpackning');
    const rows = p.locator('#edit-rows .edit-row'); assert((await rows.count()) === 2, 'båda förpackningarna visas inte');
    assert(!(await p.isVisible('#level-buttons')), 'nivåknappar för NY förpackning visas innan "Lägg till ny" valts');
    const labels = await rows.allTextContents(); assert(labels.some(t => /Kylskåp · 100 %/.test(t)) && labels.some(t => /Frys · 50 %/.test(t)), 'raderna anger inte plats och nivå');
    const lab = await p.getAttribute('#edit-rows .edit-row:nth-child(2) button[data-l="25"]', 'aria-label');
    // Dok 11/N16: etiketten innehåller nu även löpnummer, inläggningstid och kort id; kravet (plats, nivå, mål) står kvar.
    assert(/Frys · 50 %.*: ändra till 25 %/.test(lab), 'knappens etikett anger inte förpackning: ' + lab);
    const { sw, iw, hmin } = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth,
      hmin: Math.min(...[...document.querySelectorAll('#card button')].filter(b => b.checkVisibility()).map(b => b.getBoundingClientRect().height)) }));
    assert(sw <= iw, `${w}px: sidbredd ${sw} > ${iw}`); assert(hmin >= 44, `${w}px: knapp ${hmin} px`);
    const before = (await state(p)).events.length;
    await p.click('#edit-rows .edit-row:nth-child(2) button[data-l="25"]');   // ETT tryck
    await p.waitForSelector('#card', { state: 'hidden' });
    const s = await state(p);
    assert(s.events.length === before + 1 && s.inv.find(i => i.place === 'frys').level === 25 && s.inv.find(i => i.place === 'kyl').level === 100, 'fel förpackning ändrades');
    assert(/Frys: ändrad från 50 % till 25 %/.test(await p.textContent('#toast-text')) && await p.isVisible('#toast-undo'), 'bekräftelsen anger inte vad som ändrades / saknar Ångra');
    out.push(w + (big ? '+' : '')); await ctx.close();
  }
  return 'ok vid ' + out.join(', ') + ' px';
});

// ---------------- MIG-01 (förstärkt) ----------------
const V1_PRODUCTS = { '7310865004703': { key: '7310865004703', name: 'Mellanmjölk', brand: 'Arla', size: '1,5 l', category: 'en:milks', categories: ['en:milks'], source: 'off', confirmed: true, lastPlace: 'kyl' },
  'int:2000000': { key: 'int:2000000', name: 'Ost', category: 'local:mejeri', categories: ['local:mejeri'], source: 'egen', confirmed: true } };
const V1_EVENTS = [
  { id: 'a', at: 1000, group: 'g', type: 'add', itemId: 'i1', data: { key: '7310865004703', place: 'kyl', level: 100, amount: null, unit: null, bestBefore: '2026-12-30' } },
  { id: 'b', at: 1000, group: 'g', type: 'add', itemId: 'i2', data: { key: '7310865004703', place: 'kyl', level: 100, amount: null, unit: null, bestBefore: null } },
  { id: 'c', at: 2000, group: 'h', type: 'update', itemId: 'i1', data: { level: 50 } },
  { id: 'd', at: 3000, group: 'k', type: 'add', itemId: 'i3', data: { key: 'int:2000000', place: 'kyl', level: null, amount: 500, unit: 'g', bestBefore: null } },
  { id: 'e', at: 4000, group: 'l', type: 'undo', target: 'b' } ];
const V1 = { products: V1_PRODUCTS, events: V1_EVENTS, placeStats: { 'en:milks': { kyl: 2 } }, timings: [900, 1100], lastSave: { key: '7310865004703', at: 2000 } };
async function seedV1(ctx, kv) {
  const p = await ctx.newPage(); await p.goto(new URL('README.md', ROOT).href);
  await p.evaluate(([dbn, kv]) => new Promise((res, rej) => {
    const r = indexedDB.open(dbn, 1); r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => { const tx = r.result.transaction('kv', 'readwrite'), s = tx.objectStore('kv');
      for (const [k, v] of Object.entries(kv)) s.put(v, k); tx.oncomplete = () => { r.result.close(); res(); }; tx.onerror = () => rej(tx.error); };
  }), [DBN, kv]);
  await p.close();
}
const kvOf = r => Object.fromEntries((r.kvKeys || []).map((k, i) => [k, r.kv[i]]));
const strip = e => { const { seq, ...x } = e; return x; };

await run('MIG-01a', 'v1 → v2: version 2, fullständigt innehåll fält för fält, kv orörd', async () => {
  const ctx = await newCtx(); await seedV1(ctx, V1);
  const p = await open(ctx); const r = await raw(p);
  assert(r.version === 2, 'databasversion ' + r.version);
  assert(['products', 'events', 'meta', 'backup', 'kv'].every(n => r.stores.includes(n)), 'lager saknas: ' + r.stores);
  const prods = Object.fromEntries(r.products.map(x => [x.key, x]));
  assert(same(prods, V1_PRODUCTS), 'produkter skiljer sig');
  const evs = sortEvents(r.events).map(strip);
  assert(same(evs, V1_EVENTS), 'händelser skiljer sig');
  const meta = Object.fromEntries(r.metaKeys.map((k, i) => [k, r.meta[i]]));
  assert(same(meta.placeStats, V1.placeStats) && same(meta.timings, V1.timings), 'platsstatistik/tider skiljer sig');
  assert(same(kvOf(r), V1), 'kv ändrades vid uppgraderingen');
  assert(same(buildInventory(sortEvents(r.events)), buildInventory(V1_EVENTS)), 'lagret skiljer sig');
  await p.click('nav button[data-view=stock]'); assert((await p.locator('#stock-list .item').count()) === 2, 'lagervyn visar fel antal');
  const ex = await exportJson(p); assert(same(ex.events, V1_EVENTS) && same(ex.products, V1_PRODUCTS), 'exporten skiljer sig');
  await reload(p); const r2 = await raw(p); assert(r2.events.length === 5 && same(kvOf(r2), V1), 'andra start ändrade data');
  await ctx.close();
});

const CORRUPT = {
  'events = null': { ...V1, events: null },
  'events som objekt': { ...V1, events: { a: V1_EVENTS[0] } },
  'null, id saknas, okänd typ': { ...V1, events: [null, { at: 1, type: 'add' }, { id: 'x', at: 1, type: 'hack' }, ...V1_EVENTS] },
  'dubbla id': { ...V1, events: [...V1_EVENTS, { id: 'a', at: 5000, type: 'add', itemId: 'i9', data: { key: 'int:2000000', place: 'frys', level: 25 } }] },
  'produkter: null-post, utan nyckel, utan namn': { ...V1, products: { ...V1_PRODUCTS, x: null, y: { name: 'utan nyckel' }, 'int:2100000': { key: 'int:2100000', name: '  ' } } },
  'placeStats/timings fel form': { ...V1, placeStats: 'trasig', timings: { a: 1 } },
};
await run('MIG-01b', 'Skadade v1-databaser: appen startar, giltiga poster flyttas, dubbletter skrivs inte över, varning visas', async () => {
  const problems = [];
  for (const [name, kv] of Object.entries(CORRUPT)) {
    const ctx = await newCtx(); await seedV1(ctx, kv);
    const p = await open(ctx, BASE, { mustBeReady: false });
    const st = await p.textContent('#scan-status'); const r = await raw(p);
    const fail = m => problems.push(`${name}: ${m}`);
    if (r.version !== 2) { fail('version ' + r.version + ' / ' + st); await ctx.close(); continue; }
    if (!same(kvOf(r), kv)) fail('kv ändrades');
    const ids = (r.events || []).map(e => e.id);
    if (new Set(ids).size !== ids.length) fail('dubbla id i events');
    if (name === 'dubbla id') { const a = r.events.find(e => e.id === 'a'); if (!a || a.at !== 1000) fail('första posten med id a skrevs över'); }
    if (Array.isArray(kv.events)) { const good = V1_EVENTS.every(v => (r.events || []).some(e => e.id === v.id)); if (!good) fail('giltiga händelser saknas'); }
    if (name.startsWith('produkter')) { if (!(r.products || []).some(x => x.key === '7310865004703') || !(r.products || []).some(x => x.key === 'int:2100000' && x.name.trim())) fail('produkter flyttades fel'); }
    const damaged = name !== 'events = null';
    if (damaged && !/hoppade över|skadade/.test(st)) {
      await p.click('nav button[data-view=settings]').catch(() => {});
      const note = await p.isVisible('#migration-note').catch(() => false);
      if (!note) fail('ingen varning till användaren (status: "' + st + '")');
    }
    await ctx.close();
  }
  assert(!problems.length, problems.join(' | '));
  return Object.keys(CORRUPT).length + ' skadade varianter';
});

// Återgång: produktionskoden (ed9c126) läser bara version 1. En ren återgång till den koden kan därför inte
// öppna en uppgraderad databas (dokumenterad risk). Säker väg: återgångsbygge = samma kod som öppnar databasen
// utan versionskrav, läser orörd kv och importerar export från nya appen. Båda körs här.
async function oldApp(ctx, { pinVersion }) {
  await ctx.route(new URL('app.js', ROOT).href, async route => {
    const resp = await route.fetch(); let body = await resp.text();
    body = body.replace("const DB_NAME = 'koket-002'", `const DB_NAME = '${DBN}'`);
    if (!pinVersion) body = body.replace('indexedDB.open(DB_NAME, 1)', 'indexedDB.open(DB_NAME)');
    route.fulfill({ response: resp, body });
  });
  const p = await ctx.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  p.on('dialog', d => d.accept());                          // produktionskoden frågar med confirm()
  await p.goto(ROOT); await p.waitForTimeout(800); return p;
}
await run('MIG-01c', 'Säker återgång: export från nya appen kan läsas in i återgångsbygget utan förlust', async () => {
  const ctx = await newCtx(); await seedV1(ctx, V1);
  const p = await open(ctx); await addNew(p, INT_B, 'frys', 25);   // registrering efter uppgraderingen
  const ex = await exportJson(p); await p.close();
  const o = await oldApp(ctx, { pinVersion: false });
  await o.click('nav button[data-view=settings]');
  await o.setInputFiles('#import', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(ex)) });
  await o.waitForTimeout(500);
  await o.click('nav button[data-view=stock]'); const n = await o.locator('#stock-list .item').count();
  const r = await raw(o); const kv = kvOf(r);
  assert(n === 3, `återgångsbygget visar ${n} förpackningar, väntat 3`);
  assert(Array.isArray(kv.events) && kv.events.some(e => e.data && e.data.key === KEY_B), 'registreringen efter uppgraderingen saknas efter återgång');
  await ctx.close();
  return '3 förpackningar efter återgång (2 från v1 + 1 ny)';
});
await run('MIG-RB', 'Karaktärisering: oförändrad produktionskod (ed9c126) kan inte öppna en uppgraderad databas', async () => {
  const ctx = await newCtx(); await seedV1(ctx, V1);
  const p = await open(ctx); await p.close();
  const o = await oldApp(ctx, { pinVersion: true });
  const r = await o.evaluate(dbn => new Promise(res => { const q = indexedDB.open(dbn, 1); q.onsuccess = () => { q.result.close(); res('öppnad'); }; q.onerror = () => res(q.error.name); }), DBN);
  await ctx.close();
  assert(r === 'VersionError', 'väntat VersionError, fick ' + r);
  return 'bekräftat: ren återgång kräver återgångsbygge (se rapport)';
});

await report('KÖKET-002 – regressionstester för omgranskning 09');
