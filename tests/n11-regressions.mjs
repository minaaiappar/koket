// Regressionstester för omgranskning 11 (N09–N17, kortflöde, V20, export och återgångskedja).
// Läser databasen direkt och styr appen via gränssnittet. Samma fil körs mot granskad version (6479544)
// och rättad version.
//   BASE=http://localhost:8773/test/ PROMO=http://localhost:8774/ node tests/n11-regressions.mjs   (granskad)
//   BASE=http://localhost:8770/test/ PROMO=http://localhost:8772/ node tests/n11-regressions.mjs   (rättad)
// PROMO = simulerad produktionssättning (rot = produktionsbygge, /test/ = testbygge, /rollback/ = återgångsbygge).
// OLD   = server med 41c5912 (rot = ed9c126, /test/ = 41c5912) för exportkompatibilitet, standard :8771.
import { newCtx, open, reload, scan, chooseNew, addNew, isNewUi, raw, state, exportJson, chooseFile, importJson,
  holdMeta, reimportFresh, kvMap, same, run, assert, report, BASE, DBN, MILK, INT_A, INT_B, KEY_A, KEY_B } from './lib.mjs';
import { validateBackup, buildInventory, sortEvents, itemProblem } from '../test/core.js';

const PROMO = process.env.PROMO || 'http://localhost:8772/';
const OLD = process.env.OLD || 'http://localhost:8771/';
const wait = ms => new Promise(r => setTimeout(r, ms));
const DUP_GAP = 2600;
// Ett meddelande räknas som sparbekräftelse om det inte är ett fel-, avbrotts- eller dubblettbesked.
const isSuccess = m => !!m && !/(Inte sparat|Kunde inte|avbröts|misslyckades|Redan sparat|ändrades)/i.test(m);
const toastOf = p => p.textContent('#toast-text');
const EMPTY = { app: 'koket-002', version: 1, products: {}, events: [], placeStats: {}, timings: [] };
async function invOf(p) { const s = await state(p); return s.inv; }
async function exportIsReadable(p, url = BASE) {
  const ex = await exportJson(p); const v = validateBackup(ex);
  const { msg } = await reimportFresh(ex, url);
  return { ok: v.ok && /klar/.test(msg), why: v.ok ? msg : v.errors[0] };
}
// "Ändra befintlig"-knapp för förpackning nr idx (0-baserat) och nivå l.
const editBtn = (idx, l) => `#edit-rows .edit-row:nth-child(${idx + 1}) button[data-l="${l}"]`;

// ---------------- N09 ----------------
await run('N09', 'Samtidig import och registrering: varje bekräftad registrering finns kvar (5+5 upprepningar, båda ordningarna)', async () => {
  const bad = [];
  for (const order of ['import-först', 'registrering-först']) for (let i = 0; i < 5; i++) {
    const ctx = await newCtx(); const a = await open(ctx);
    await addNew(a, INT_A, 'kyl', 75); await wait(150); const f = await exportJson(a);
    const b = await open(ctx); await scan(b, INT_B);
    await chooseFile(a, f); assert(await a.isVisible('#import-confirm'), 'ingen importbekräftelse');
    await holdMeta(a, 800);
    if (order === 'import-först') { await a.click('#import-yes'); await b.click('#level-buttons [data-l="25"]'); }
    else { await b.click('#level-buttons [data-l="25"]'); await a.click('#import-yes'); }
    await wait(1300);
    const ma = await toastOf(a), mb = await toastOf(b);
    await reload(b); const r = await raw(b); const s = await state(b);
    const hasB = s.inv.some(x => x.key === KEY_B && x.level === 25);
    if (isSuccess(mb) && !hasB) bad.push(`${order}/${i}: B bekräftad ("${mb}") men saknas; import: "${ma}"`);
    if (/avbröts|misslyckades|ändrades/.test(ma) && !s.inv.some(x => x.key === KEY_A)) bad.push(`${order}/${i}: import avbruten men A saknas`);
    if (/klar/.test(ma) && !(r.backup || []).length) bad.push(`${order}/${i}: import klar men reserv saknas`);
    const rd = await exportIsReadable(b); if (!rd.ok) bad.push(`${order}/${i}: export kan inte återläsas: ${rd.why}`);
    await ctx.close();
  }
  assert(!bad.length, bad.join(' | '));
  return '10 körningar utan förlorad bekräftad registrering';
});

// ---------------- N10 ----------------
async function staleCardSetup(ctx, noChannel) {
  const a = await open(ctx); await addNew(a, INT_A, 'kyl', 50);
  const b = await open(ctx, BASE, { noChannel }); await wait(DUP_GAP); await scan(b, INT_A);
  if (await b.isVisible('#dup-box')) await b.click('#dup-no');
  assert(await b.isVisible(editBtn(0, 25)), 'ändringsrad visas inte i flik B');
  return { a, b };
}
// Trycker på det gamla kortets knapp. Har kortet redan stängts (meddelande från andra fliken) är det
// också ett godkänt utfall – då kan inget sparas från det.
async function pressStale(b) {
  if (!(await b.isVisible(editBtn(0, 25)))) return { closed: true, mb: '(kortet stängdes av appen: Inte sparat)' };
  await b.click(editBtn(0, 25), { timeout: 3000 }); await wait(500);
  return { closed: false, mb: await toastOf(b) };
}
// Varje N10-test körs två gånger: med meddelanden mellan flikar (normalfallet) och utan (fliken missar
// meddelandet, t.ex. i bakgrunden), så att skrivskyddet i transaktionen prövas för sig.
for (const nc of [false, true]) {
  const sfx = nc ? ' [utan flikmeddelanden]' : '';
  await run('N10' + (nc ? '/nc' : ''), 'Gammalt kort efter import: inget falskt sparbesked, exporten kan återläsas' + sfx, async () => {
    const ctx = await newCtx(); const { a, b } = await staleCardSetup(ctx, nc);
    assert(/klar/.test(await importJson(a, EMPTY)), 'importen av tomt lager gick inte igenom');
    const { closed, mb } = await pressStale(b);
    await reload(b); const inv = await invOf(b);
    const rd = await exportIsReadable(b);
    await ctx.close();
    assert(!(isSuccess(mb) && !inv.some(x => x.key === KEY_A && x.level === 25)), `falskt sparbesked: "${mb}", lager efter omladdning: ${inv.length} st`);
    assert(rd.ok, 'egen export avvisas: ' + rd.why);
    if (nc) assert(!closed, 'kortet stängdes trots att flikmeddelanden var avstängda – skrivskyddet prövades inte');
    return `besked: "${mb}"`;
  });
  await run('N10-B' + (nc ? '/nc' : ''), 'Gammalt kort efter återställning (reservbyte): inget falskt sparbesked' + sfx, async () => {
    const ctx = await newCtx(); const { a, b } = await staleCardSetup(ctx, nc);
    const f = await exportJson(a); await importJson(a, f);                // skapar en reserv
    await a.click('nav button[data-view=settings]'); await a.click('#restore-btn'); await a.waitForTimeout(200);
    if (await a.isVisible('#restore-confirm')) await a.click('#restore-yes'); await a.waitForTimeout(400);
    const { closed, mb } = await pressStale(b);
    await reload(b); const r = await raw(b);
    const rd = await exportIsReadable(b); await ctx.close();
    const gen = kvMap(r, 'meta').generation;
    // Godkänt: antingen avvisat/stängt kort, eller (äldre version utan generation) sparat med giltig export.
    assert(rd.ok, 'egen export avvisas: ' + rd.why);
    assert(!isSuccess(mb) || gen === undefined, `kortet sparade efter reservbyte utan förnyad kontroll: "${mb}"`);
    if (nc && gen !== undefined) assert(!closed, 'kortet stängdes trots att flikmeddelanden var avstängda');
    return `besked: "${mb}"`;
  });
  await run('N10-C' + (nc ? '/nc' : ''), 'Gammalt kort efter att förpackningen markerats SLUT i annan flik: ändringen avvisas, SLUT står kvar' + sfx, async () => {
    const ctx = await newCtx(); const { a, b } = await staleCardSetup(ctx, nc);
    await a.click('nav button[data-view=stock]'); await a.click('#stock-list .item button[data-l="0"]'); await a.waitForTimeout(400);
    const { mb } = await pressStale(b);
    await reload(b); const inv = await invOf(b); await ctx.close();
    assert(!isSuccess(mb) && !inv.some(x => x.key === KEY_A), `kortet skrev över SLUT från annan flik: "${mb}", lager ${JSON.stringify(inv.map(i => i.level))}`);
    return `besked: "${mb}"`;
  });
}

// ---------------- N11 ----------------
const P_A = { key: KEY_A, name: 'Ost', category: 'local:mejeri', categories: ['local:mejeri'], source: 'egen', confirmed: true };
const ADD = (id, itemId, data, at = 1000) => ({ id, at, group: id, type: 'add', itemId, data: { key: KEY_A, place: 'kyl', level: 50, amount: null, unit: null, bestBefore: null, ...data } });
const UPD = (id, itemId, data, at = 2000) => ({ id, at, group: id, type: 'update', itemId, data });
const N11_CASES = {
  'update −5 g': [ADD('a', 'i1', {}), UPD('b', 'i1', { level: null, amount: -5, unit: 'g' })],
  'add nivå 33': [ADD('a', 'i1', { level: 33 })],
  'update enhet kg': [ADD('a', 'i1', {}), UPD('b', 'i1', { level: null, amount: 5, unit: 'kg' })],
  'add utan produkt': [ADD('a', 'i1', {}), { ...ADD('c', 'i2', {}), data: { key: 'int:9999999', place: 'kyl', level: 50 } }],
  'nivå och mängd samtidigt': [ADD('a', 'i1', { level: 100, amount: 55, unit: 'g' })],
  'ångrar okänd händelse': [ADD('a', 'i1', {}), { id: 'u', at: 3000, type: 'undo', target: 'saknas' }],
};
async function seedV1(ctx, kv, root = new URL('../', BASE).href, dbn = DBN) {
  const p = await ctx.newPage(); await p.goto(new URL('README.md', root).href);
  await p.evaluate(([dbn, kv]) => new Promise((res, rej) => {
    const r = indexedDB.open(dbn, 1); r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => { const tx = r.result.transaction('kv', 'readwrite'), s = tx.objectStore('kv');
      for (const [k, v] of Object.entries(kv)) s.put(v, k); tx.oncomplete = () => { r.result.close(); res(); }; tx.onerror = () => rej(tx.error); };
  }), [dbn, kv]);
  await p.close();
}
await run('N11', 'Skadat innehåll i v1-data: inget ogiltigt saldo, varning visas, migrerade data klarar importvalideringen', async () => {
  const bad = [];
  for (const [name, events] of Object.entries(N11_CASES)) {
    const kv = { products: { [KEY_A]: P_A }, events, placeStats: {}, timings: [] };
    const ctx = await newCtx(); await seedV1(ctx, kv);
    const p = await open(ctx); const r = await raw(p); const st = await p.textContent('#scan-status');
    const inv = buildInventory(sortEvents(r.events || []));
    const probs = inv.map(itemProblem).filter(Boolean);
    if (probs.length) bad.push(`${name}: ogiltigt saldo ${probs[0]}`);
    await p.click('nav button[data-view=settings]');
    const warned = /hoppade över|skadade|avvik/i.test(st) || await p.isVisible('#migration-note');
    if (!warned) bad.push(`${name}: ingen varning`);
    const ex = await exportJson(p); const v = validateBackup(ex);
    if (!v.ok) bad.push(`${name}: migrerade data underkänns av importvalideringen: ${v.errors[0]}`);
    if (!same(kvMap(r, 'kv'), kv)) bad.push(`${name}: kv ändrades`);
    await ctx.close();
  }
  assert(!bad.length, bad.join(' | '));
  return Object.keys(N11_CASES).length + ' varianter';
});

// ---------------- N12 ----------------
async function twoSelections(p, first, second) {
  await p.click('nav button[data-view=settings]');
  await p.evaluate(([a, b]) => {
    const inp = document.querySelector('#import');
    for (const txt of [a, b]) {
      const dt = new DataTransfer(); dt.items.add(new File([txt], 'f.json', { type: 'application/json' }));
      inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, [first, second]);
  await p.waitForTimeout(2500);
}
await run('N12', 'Överlappande filval: bara senast valda fil kan bekräftas', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, INT_A, 'kyl', 100); const fileA = await exportJson(p); await addNew(p, INT_B, 'frys', 50);
  const before = await exportJson(p);
  const bigA = ' '.repeat(8_000_000) + JSON.stringify(fileA);
  await twoSelections(p, bigA, '{"trasig');
  const vis1 = await p.isVisible('#import-confirm'); const t1 = await toastOf(p);
  await p.evaluate(() => document.querySelector('#import-yes').click()); await p.waitForTimeout(500);
  const after1 = await exportJson(p);
  // Omvänt: stor ogiltig fil först, sedan giltig liten. Bekräftelsen ska gälla den giltiga.
  await twoSelections(p, ' '.repeat(8_000_000) + '{"trasig', JSON.stringify(fileA));
  const vis2 = await p.isVisible('#import-confirm'); const t2 = await p.textContent('#import-text');
  await ctx.close();
  assert(!vis1, `bekräftelse för äldre fil visas efter felbesked ("${t1}")`);
  assert(same(after1, before), 'äldre fil importerades efter felbesked');
  assert(vis2 && /1 varor/.test(t2), 'den senast valda giltiga filen fick ingen bekräftelse: ' + t2);
});

// ---------------- N13 ----------------
await run('N13', 'Efter SLUT på sista förpackningen ger kortet alltid en väg att registrera', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, INT_A, 'kyl', 100); await wait(DUP_GAP);
  await scan(p, INT_A); if (await p.isVisible('#dup-box')) await p.click('#dup-no');
  await p.click(editBtn(0, 0)); await p.waitForSelector('#card', { state: 'hidden' }); await wait(DUP_GAP);
  await scan(p, INT_A);
  if (await p.isVisible('#dup-no')) await p.click('#dup-no');
  else if (await p.isVisible('#dup-yes')) await p.click('#dup-yes');
  const paths = await p.locator('#card button[data-l]:visible, #open-new:visible, #dup-yes:visible').count();
  await ctx.close();
  assert(paths > 0, 'kortet saknar sparväg (bara Avbryt)');
});

// ---------------- N14 ----------------
await run('N14', 'Export kan läsas av äldre versioner (41c5912, ed9c126) och återläses oförändrad i nya', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, INT_A, 'kyl', 75); await wait(600); const ex = await exportJson(p); await ctx.close();
  const { msg, back } = await reimportFresh(ex);
  assert(/klar/.test(msg) && same(back, ex), 'återläsning i samma version: ' + msg);
  const c2 = await newCtx(); const q = await open(c2, new URL('test/', OLD).href);
  const m41 = await importJson(q, ex); await c2.close();
  const c3 = await newCtx(); const o = await c3.newPage(); o.on('dialog', d => d.accept());
  await o.goto(OLD); await o.waitForTimeout(800);
  await o.click('nav button[data-view=settings]');
  await o.setInputFiles('#import', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(ex)) });
  await o.waitForTimeout(600); await o.click('nav button[data-view=stock]'); await o.click('nav button[data-view=settings]');
  const tOld = await o.textContent('#timing'); const nOld = (await raw(o, 'koket-002')).kv; await c3.close();
  assert(/klar/.test(m41), '41c5912 avvisade exporten: ' + m41);
  assert(!/NaN/.test(tOld), 'ed9c126 visar: ' + tOld);
  assert(nOld && nOld.length, 'ed9c126 läste inget');
  return `41c5912: "${m41}", ed9c126: "${tOld.slice(0, 40)}…"`;
});

// ---------------- N15 ----------------
await run('N15', 'Motstridig mängd/nivå och inkonsekventa V20-poster avvisas vid import', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, INT_A, 'kyl', 100); const base = await exportJson(p);
  const add = base.events.find(e => e.type === 'add');
  const variants = {
    'add 100 % + 55 g': { ...base, events: base.events.map(e => e === add ? { ...e, data: { ...e.data, amount: 55, unit: 'g' } } : e) },
    'update 50 % + 30 g': { ...base, events: [...base.events, { id: 'u15', at: Date.now(), type: 'update', itemId: add.itemId, data: { level: 50, amount: 30, unit: 'g' } }] },
    'tid path new men known': { ...base, timings: [{ ms: 10, method: 'camera', known: true, path: 'new', painted: true }] },
    'tid utan painted': { ...base, timings: [{ ms: 10, method: 'camera', known: true, path: 'known' }] },
  };
  const accepted = [];
  for (const [n, f] of Object.entries(variants)) { const m = await importJson(p, f); if (!/avbröts/.test(m)) accepted.push(`${n} ("${m}")`); }
  await ctx.close();
  assert(!accepted.length, 'godtogs: ' + accepted.join('; '));
});

// ---------------- N16 ----------------
await run('N16', 'Två lika förpackningar får skilda etiketter, och kvittot anger vilken som ändrades', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, INT_A, 'kyl', 75, 2); await wait(DUP_GAP);
  await scan(p, INT_A); if (await p.isVisible('#dup-box')) await p.click('#dup-no');
  const rows = p.locator('#edit-rows .edit-row');
  const t = [await rows.nth(0).textContent(), await rows.nth(1).textContent()].map(s => s.replace(/\s+/g, ' ').trim());
  const l = [await p.getAttribute(editBtn(0, 50), 'aria-label'), await p.getAttribute(editBtn(1, 50), 'aria-label')];
  await p.click(editBtn(1, 50)); await p.waitForSelector('#card', { state: 'hidden' });
  const msg = await toastOf(p); await ctx.close();
  assert(t[0] !== t[1], 'synliga etiketter lika: ' + t[0]);
  assert(l[0] !== l[1], 'hjälpmedelsetiketter lika: ' + l[0]);
  const own = t[1].split(/[ ·()]+/).filter(w => w && !t[0].includes(w));
  assert(own.some(w => msg.includes(w)), `kvittot "${msg}" skiljer inte ut raden "${t[1]}"`);
});

// ---------------- N17 ----------------
await run('N17', 'Simulerad produktion identifierar sig som produktion och test som test', async () => {
  const look = async url => {
    const ctx = await newCtx(); const p = await open(ctx, url, { mustBeReady: false }); await p.waitForTimeout(500);
    const o = await p.evaluate(async () => {
      const m = document.querySelector('link[rel=manifest]'); const man = m ? await (await fetch(m.href)).json() : {};
      return { title: document.title, h1: document.querySelector('h1').textContent, build: document.querySelector('#build')?.textContent || '',
        man: man.name + ' / ' + man.short_name, dbs: (await indexedDB.databases()).map(d => d.name) };
    });
    await ctx.close(); return o;
  };
  const prod = await look(PROMO), test = await look(new URL('test/', PROMO).href);
  const prodText = [prod.title, prod.h1, prod.build, prod.man].join(' | ');
  assert(!/test/i.test(prodText), 'produktionsroten anger TEST: ' + prodText);
  assert(prod.dbs.includes('koket-002') && !prod.dbs.includes('koket-002-test'), 'produktionsroten använder fel databas: ' + prod.dbs);
  assert(/TEST/.test(test.title) && /TEST/.test(test.h1) && /TEST/.test(test.man) && test.dbs.includes('koket-002-test'), 'testversionen märks inte som test: ' + JSON.stringify(test));
});

// ---------------- FLOW-2 (dok 11 avsnitt 5) ----------------
await run('FLOW-2', 'Efter "Lägg till ny" går befintliga förpackningar inte att ändra av misstag', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, INT_A, 'kyl', 100); await wait(DUP_GAP);
  const out = [];
  // a) via dubblettfrågan "Ja, en förpackning till"
  await scan(p, INT_A); assert(await p.isVisible('#dup-box'), 'ingen dubblettfråga');
  await p.click('#dup-yes'); out.push(await p.locator('#edit-rows button:visible').count());
  await p.click('#cancel-card'); await wait(10500);
  // b) via knappen "Lägg till ny förpackning"
  await scan(p, INT_A); await p.click('#open-new'); out.push(await p.locator('#edit-rows button:visible').count());
  const newVisible = await p.isVisible('#level-buttons');
  await ctx.close();
  assert(out.every(n => n === 0), 'ändringsknappar för befintlig förpackning synliga efter "Lägg till ny": ' + out);
  assert(newVisible, 'nivåknappar för ny förpackning saknas');
});

// ---------------- V20-B ----------------
const CAM = () => {
  window.BarcodeDetector = class { async detect() {
    const c = window.__arm; if (!c) return [];
    if ((window.__misses || 0) > 0) { window.__misses--; window.__firstTry ??= performance.now(); return []; }
    window.__arm = null; window.__hitAt = performance.now(); return [{ rawValue: c }]; } };
  new MutationObserver(() => { const t = document.querySelector('#toast'); if (t && !t.hidden && window.__hitAt && !window.__toastAt) window.__toastAt = performance.now(); })
    .observe(document, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
};
await run('V20-B', 'Upprepade avkodningsförsök räknas, och intern mätning skiljs från användartid', async () => {
  const ctx = await newCtx({ init: CAM }); const p = await open(ctx);
  await scan(p, MILK); await p.click('#cancel-card');
  await p.click('#cam-toggle'); await p.waitForFunction(() => /Rikta/.test(document.querySelector('#scan-status').textContent), null, { timeout: 5000 });
  await p.evaluate(code => { window.__misses = 3; window.__arm = code; }, MILK);
  await p.waitForSelector('#card:not([hidden])');
  await p.evaluate(() => document.querySelector('#level-buttons [data-l="100"]').click());
  await p.waitForSelector('#card', { state: 'hidden' }); await p.waitForTimeout(500);
  const m = kvMap(await raw(p), 'meta'); const e = (m.timings || []).slice(-1)[0];
  await p.click('#cam-toggle'); await p.click('nav button[data-view=settings]'); const text = await p.textContent('#timing');
  await ctx.close();
  assert(e && typeof e === 'object', 'ingen mätpost');
  assert(Number.isInteger(e.attempts) && e.attempts >= 4, 'antal avkodningsförsök saknas: ' + JSON.stringify(e));
  assert(Number.isFinite(e.readyMs) && e.readyMs >= e.ms, 'tid från redo saknas: ' + JSON.stringify(e));
  assert(/intern/i.test(text) && /extern/i.test(text), 'skiljer inte intern mätning från användartid: ' + text);
});

// ---------------- EXPORT-RT ----------------
await run('EXPORT-RT', 'Efter varje åtgärdstyp kan exporten återläsas i en ny profil med identiskt innehåll', async () => {
  const ctx = await newCtx(); const p = await open(ctx); const q = await open(ctx);
  const steps = [];
  const check = async name => {
    const ex = await exportJson(p); const { msg, back } = await reimportFresh(ex);
    const inv = buildInventory(sortEvents(ex.events)).map(itemProblem).filter(Boolean);
    steps.push(name + ':' + (/klar/.test(msg) && same(back.events, ex.events) && same(back.products, ex.products) && !inv.length ? 'ok' : 'FEL ' + msg + ' ' + (inv[0] || '')));
  };
  await addNew(p, INT_A, 'kyl', 100, 2); await check('lägg till');
  await wait(DUP_GAP); await scan(p, INT_A); if (await p.isVisible('#dup-box')) await p.click('#dup-no');
  await p.click(editBtn(0, 50)); await p.waitForSelector('#card', { state: 'hidden' }); await check('ändra');
  await p.click('#toast-undo'); await p.waitForTimeout(300); await check('ångra');
  await scan(p, INT_A); await chooseNew(p); await p.click('#more summary'); await p.fill('#amount', '300'); await p.selectOption('#unit', 'g');
  await p.click('#save-amount'); await p.waitForSelector('#card', { state: 'hidden' }); await check('exakt mängd');
  await p.click('nav button[data-view=stock]'); await p.click('#stock-list .item button[data-l="0"]'); await p.waitForTimeout(300); await check('SLUT i lagervy');
  await q.click('nav button[data-view=register]'); await q.fill(`#reg-list input[data-f=name]`, 'Ost (ny)'); await q.press('#reg-list input[data-f=name]', 'Tab'); await q.waitForTimeout(300); await check('namnbyte annan flik');
  const f = await exportJson(p); await importJson(p, EMPTY); await check('import');
  await p.click('nav button[data-view=settings]'); await p.click('#restore-btn'); await p.waitForTimeout(200);
  if (await p.isVisible('#restore-confirm')) await p.click('#restore-yes'); await p.waitForTimeout(400); await check('återställning');
  await ctx.close();
  assert(steps.every(s => s.endsWith(':ok')), steps.join(' | '));
  return steps.join(', ');
});

// ---------------- CHAIN (återgångskedja) ----------------
const V1_EVENTS = [
  { id: 'a', at: 1000, group: 'g', type: 'add', itemId: 'i1', data: { key: MILK, place: 'kyl', level: 100, amount: null, unit: null, bestBefore: '2026-12-30' } },
  { id: 'c', at: 2000, group: 'h', type: 'update', itemId: 'i1', data: { level: 50, amount: null } },
  { id: 'd', at: 3000, group: 'k', type: 'add', itemId: 'i3', data: { key: KEY_A, place: 'kyl', level: null, amount: 500, unit: 'g', bestBefore: null } }];
const V1 = { products: { [MILK]: { key: MILK, name: 'Mellanmjölk', category: 'en:milks', categories: ['en:milks'], source: 'off', confirmed: true, lastPlace: 'kyl' }, [KEY_A]: P_A },
  events: V1_EVENTS, placeStats: { 'en:milks': { kyl: 2 } }, timings: [900, 1100] };
const strip = e => { const { seq, ...x } = e; return x; };
await run('CHAIN', 'v1 → v2 → registrering → återgång → registrering → förnyad uppgradering: alla fält och historik', async () => {
  const ROOT = PROMO, RB = new URL('rollback/', PROMO).href;
  const ctx = await newCtx(); await seedV1(ctx, V1, ROOT, 'koket-002');
  // 1. uppgradering v1 → v2
  const n1 = await open(ctx, ROOT); let r = await raw(n1, 'koket-002');
  assert(r.version === 2 && same(sortEvents(r.events).map(strip), V1_EVENTS), 'steg 1: uppgraderingen');
  // 2. registrering i v2
  await addNew(n1, INT_B, 'frys', 25); const e2 = await exportJson(n1); await n1.close();
  // 3. återgång: återgångsbygget läser export från v2
  const o = await ctx.newPage(); o.on('dialog', d => d.accept()); await o.goto(RB); await o.waitForTimeout(800);
  await o.click('nav button[data-view=settings]');
  await o.setInputFiles('#import', { name: 'e2.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(e2)) });
  await o.waitForTimeout(600);
  r = await raw(o, 'koket-002'); let kv = kvMap(r, 'kv');
  assert(same(kv.events, e2.events) && same(kv.products, e2.products) && same(kv.placeStats, e2.placeStats) && same(kv.timings, e2.timings), 'steg 3: återgångsbygget har inte exakt exportens innehåll');
  // 4. registrering i återgångsbygget (ändring i lagervyn + ny förpackning)
  await o.click('nav button[data-view=stock]'); await o.click('#stock-list .item button[data-l="25"]'); await o.waitForTimeout(300);
  await o.click('nav button[data-view=scan]'); await o.fill('#manual-code', INT_A); await o.click('#manual-form button[type=submit]');
  await o.waitForSelector('#card:not([hidden])'); await o.click('#place-buttons [data-p=skafferi]'); await o.click('#level-buttons [data-l="75"]'); await o.waitForTimeout(400);
  r = await raw(o, 'koket-002'); kv = kvMap(r, 'kv'); await o.close();
  assert(kv.events.length === e2.events.length + 2, 'steg 4: återgångsbygget sparade inte två nya händelser');
  // 5. förnyad uppgradering: nya appen måste ta in ändringarna från återgångsbygget
  const n2 = await open(ctx, ROOT); r = await raw(n2, 'koket-002');
  const v2events = sortEvents(r.events).map(strip), v2products = Object.fromEntries(r.products.map(x => [x.key, x]));
  const meta = kvMap(r, 'meta');
  const okEv = same(v2events, sortEvents(kv.events)), okPr = same(v2products, kv.products), okPs = same(meta.placeStats, kv.placeStats);
  const okTi = same((meta.timings || []).map(t => typeof t === 'number' ? t : t.ms), kv.timings);
  await n2.click('nav button[data-view=settings]'); const hist = await n2.textContent('#history');
  const inv = buildInventory(sortEvents(r.events));
  await ctx.close();
  assert(okEv && okPr && okPs && okTi, `steg 5: v2 efter förnyad uppgradering skiljer sig (händelser ${okEv}, produkter ${okPr}, plats ${okPs}, tider ${okTi})`);
  assert(inv.some(i => i.key === KEY_A && i.place === 'skafferi' && i.level === 75) && /Ost/.test(hist), 'steg 5: registreringen från återgångsbygget saknas i lager/historik');
  return 'alla steg identiska';
});

await report('KÖKET-002 – regressionstester för omgranskning 11');
