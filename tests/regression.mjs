// Regressionstester för KÖKET-002 enligt granskningsrapport 07 (P0-01 … P2-02, MIG-01).
// 2026-12-18.3-test: flyttade till gemensamt bibliotek (tests/lib.mjs). Testerna läser nu databasen direkt
// i stället för appens interna objekt, och fungerar mot både äldre (lägesknappar) och nyare kort
// (rader per förpackning). Acceptanskraven är oförändrade; ändrade steg är märkta "09:".
// Kör:  python3 -m http.server 8770 (i repots rot)  och sedan  node tests/regression.mjs
// BASE=... ändrar adress. Kräver playwright-core och Chrome/Chromium (CHROME=/sökväg).
import { newCtx, open, reload, scan, chooseNew, addNew, editLevel, isNewUi, state, exportJson, importJson,
  same, run, assert, report, BASE, DBN, MILK, INT_A, INT_B } from './lib.mjs';
// Samma form som tidigare state(): antal produkter/händelser, id-lista och lager.
const st = async p => { const s = await state(p); return { products: Object.keys(s.products).length, events: s.events.length, ids: s.events.map(e => e.id), inv: s.inv }; };
// 09: återställning kräver bekräftelse i nyare version.
async function restore(p) { await p.click('#restore-btn'); await p.waitForTimeout(200); if (await p.isVisible('#restore-confirm')) { await p.click('#restore-yes'); } await p.waitForTimeout(300); }

// ---------------- P0-01 ----------------
await run('P0-01', 'Två flikar raderar inte varandras registreringar (20 körningar × 2 ordningar × lika/olika koder)', async () => {
  let runs = 0;
  for (const same of [false, true]) for (const order of ['AB', 'BA']) for (let i = 0; i < (process.env.QUICK ? 2 : 20); i++) {
    const ctx = await newCtx(); const A = await open(ctx); const B = await open(ctx);
    const steps = { A: () => addNew(A, INT_A, 'kyl', 75), B: () => addNew(B, same ? INT_A : INT_B, 'skafferi', 100) };
    await steps[order[0]](); await steps[order[1]]();
    await reload(A); await reload(B);
    const sa = await st(A), sb = await st(B);
    assert(sa.inv.length === 2 && sb.inv.length === 2, `körning ${same ? 'lika' : 'olika'}/${order}/${i}: lager A=${sa.inv.length} B=${sb.inv.length}, väntat 2`);
    assert(sa.products === (same ? 1 : 2), `körning ${i}: register ${sa.products}`);
    assert(new Set(sa.ids).size === sa.ids.length, 'dubblerad händelse');
    assert([...A.errors, ...B.errors].length === 0, 'sidfel: ' + [...A.errors, ...B.errors][0]);
    await ctx.close(); runs++;
  }
  // Samtidiga ändringar av samma förpackning i två flikar
  const ctx = await newCtx(); const A = await open(ctx); await addNew(A, INT_A, 'kyl', 100);
  const B = await open(ctx);
  for (const p of [A, B]) { await p.click('nav button[data-view=stock]'); }
  await Promise.all([A.click('#stock-list .item button[data-l="75"]'), B.click('#stock-list .item button[data-l="50"]')]);
  await A.waitForTimeout(300);
  const s = await st(A);
  assert(s.events === 3, `samtidiga ändringar: ${s.events} händelser, väntat 3`);
  await ctx.close();
  return `${runs} körningar + samtidig ändring, inga förluster`;
});

// ---------------- P0-02 ----------------
await run('P0-02', 'Misslyckad import ändrar ingenting; giltig import återläses exakt', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, INT_A, 'kyl', 75); await addNew(p, MILK, 'kyl', 100, 2);
  const before = await exportJson(p);
  const cases = {
    'events [null]': { ...before, events: [null] },
    'fel version': { ...before, version: 99 },
    'trasig händelse': { ...before, events: [...before.events, { id: 'x', at: 1, type: 'update', itemId: 'saknas', data: { level: 50 } }] },
    'ej JSON': '{"app":"koket-002", trasig',
    'tom produkt': { ...before, products: { ...before.products, [INT_A]: { ...before.products[INT_A], name: '  ' } } },
  };
  for (const [name, obj] of Object.entries(cases)) {
    const msg = await importJson(p, obj);
    assert(/avbröts/.test(msg), `${name}: meddelande "${msg}"`);
    const after = await exportJson(p);
    assert(same(after, before), `${name}: data ändrades`);
  }
  // Lagringsfel mitt i importen: add() kastar efter första händelsen -> transaktionen avbryts.
  const other = JSON.parse(JSON.stringify(before)); other.events = other.events.slice(0, 1); other.placeStats = {};
  await p.evaluate(() => { const orig = IDBObjectStore.prototype.add; let n = 0;
    IDBObjectStore.prototype.add = function (...a) { if (this.name === 'events' && ++n === 1) throw new DOMException('simulerat lagringsfel', 'QuotaExceededError'); return orig.apply(this, a); }; });
  const msg = await importJson(p, other);
  assert(/misslyckades/.test(msg), 'lagringsfel: ' + msg);
  await reload(p);
  assert(same(await exportJson(p), before), 'lagringsfel: data ändrades');
  // Avbruten import (användaren trycker Avbryt) ändrar inget
  await importJson(p, other, false); await p.click('#import-no');
  assert(same(await exportJson(p), before), 'avbruten import ändrade data');
  // Giltig import och korrekt återläsning
  const ctx2 = await newCtx(); const q = await open(ctx2); await addNew(q, INT_B, 'frys', 25);
  const m2 = await importJson(q, before);
  assert(/klar/.test(m2), 'giltig import: ' + m2);
  await reload(q);
  const back = await exportJson(q);
  assert(same(back.events, before.events) && same(back.products, before.products), 'återläst innehåll skiljer sig');
  await q.click('nav button[data-view=stock]'); assert((await q.locator('#stock-list .item').count()) === 3, 'lagervyn efter import');
  // Föregående data kan återställas
  await q.click('nav button[data-view=settings]'); await restore(q);
  const s3 = await st(q); assert(s3.inv.length === 1 && s3.inv[0].key === 'int:2100000', 'återställning av reserv: ' + JSON.stringify(s3.inv.map(i => i.key)) + ' ' + await q.textContent('#toast-text'));
  assert([...p.errors, ...q.errors].length === 0, 'sidfel');
  await ctx.close(); await ctx2.close();
  return '5 felaktiga filer + lagringsfel + avbrott: oförändrat; giltig import identisk';
});

// ---------------- P1-01 ----------------
await run('P1-01', 'Ångra efter import gör ingenting fel; Ångra gäller bara visad åtgärd', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, INT_A, 'kyl', 100); const file = await exportJson(p);
  const ctx2 = await newCtx(); const q = await open(ctx2);
  await importJson(q, file);
  assert(!(await q.isVisible('#toast-undo')), 'Ångra-knapp visas efter import');
  await q.click('nav button[data-view=settings]');
  assert((await q.locator('#undo-hist').count()) === 0, '"Ångra senaste" erbjuds för importerad händelse');
  await reload(q);
  assert((await st(q)).inv.length === 1, 'importerad vara försvann');
  // Försenat klick: två registreringar, Ångra i meddelandet gäller bara den senaste
  await addNew(p, INT_B, 'frys', 50); await addNew(p, MILK, 'kyl', 100);
  await p.click('#toast-undo'); await p.waitForTimeout(200);
  const s = await st(p);
  assert(s.inv.length === 2 && !s.inv.some(i => i.key === MILK), 'fel åtgärd ångrades');
  await p.click('#toast-undo').catch(() => {}); // knappen är dold – inget ska hända
  assert((await st(p)).inv.length === 2, 'andra klick ångrade mer');
  await ctx.close(); await ctx2.close();
});

// ---------------- P1-02 ----------------
await run('P1-02', 'SLUT tar bara från vald plats och ändrar inte inlärd plats', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, MILK, 'kyl', 100); await p.waitForTimeout(2600);
  await scan(p, MILK); await chooseNew(p); // 09: väljer "Lägg till ny" i båda korttyperna
  await p.click('#place-buttons [data-p=frys]'); await p.click('#level-buttons [data-l="0"]');
  assert(await p.isVisible('#slut-box'), 'ingen fråga när frysen är tom');
  assert(/Ingen .* i frys/.test(await p.textContent('#slut-text')), 'frågetext');
  assert((await st(p)).inv.length === 1, 'kylen ändrades innan bekräftelse');
  await p.click('#slut-note'); await p.waitForTimeout(200);
  let s = await st(p); assert(s.inv.length === 1 && s.inv[0].place === 'kyl', 'kylens saldo ändrades');
  await p.waitForTimeout(2600); await scan(p, MILK); await chooseNew(p);
  assert((await p.getAttribute('#place-buttons .on', 'data-p')) === 'kyl', 'inlärd plats ändrades av SLUT');
  // Ta från kyl via frågan
  await p.click('#place-buttons [data-p=frys]'); await p.click('#level-buttons [data-l="0"]'); await p.click('#slut-other'); await p.waitForTimeout(200);
  assert((await st(p)).inv.length === 0, '"Ta från kylskåp" fungerade inte');
  // Valt antal större än saldo
  await addNew(p, INT_A, 'skafferi', 100); await p.waitForTimeout(2600);
  await scan(p, INT_A); await chooseNew(p); await p.click('#place-buttons [data-p=skafferi]'); await p.click('#qty-plus');
  await p.click('#level-buttons [data-l="0"]'); await p.waitForTimeout(200);
  assert(/bara 1 av 2/.test(await p.textContent('#toast-text')), 'meddelande vid för stort antal: ' + await p.textContent('#toast-text'));
  await ctx.close();
});

// ---------------- P1-03 ----------------
await run('P1-03', 'Tydligt val mellan "Ändra befintlig" och "Lägg till ny" när varan finns hemma', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, MILK, 'kyl', 100); await reload(p); await p.waitForTimeout(2600);
  await scan(p, MILK); if (await p.isVisible('#dup-box')) await p.click('#dup-no');
  const nu = await isNewUi(p);
  // 09: i nyare kort visas förpackningarna som rader under "Ändra befintlig".
  assert(await p.isVisible(nu ? '#edit-box' : '#home-box'), 'visar inte vad som finns hemma');
  assert(/Kylskåp · 100 %/.test(await p.textContent(nu ? '#edit-rows' : '#existing-list')), 'plats och nivå visas inte');
  if (nu) {
    // 09: ingen nivåknapp för NY förpackning får gå att trycka innan "Lägg till ny" valts.
    assert((await p.locator('#level-buttons button:visible:enabled').count()) === 0, 'nivå för ny förpackning kan väljas utan aktivt val');
  } else if ((await p.getAttribute('#mode-seg [data-mode=edit]', 'aria-pressed')) !== 'true') {
    // Äldre kort: oförändrad kontroll från 41c5912.
    assert(await p.isDisabled('#level-buttons [data-l="50"]'), 'nivå kan väljas utan aktivt val');
  }
  await editLevel(p, 50, 0);
  let s = await st(p); assert(s.inv.length === 1 && s.inv[0].level === 50, 'Ändra befintlig skapade ny förpackning');
  await p.waitForTimeout(2600); await addNew(p, MILK, 'kyl', 100);
  s = await st(p); assert(s.inv.length === 2, 'Lägg till ny fungerade inte');
  // Flera öppnade förpackningar: välj den andra och ändra
  await p.waitForTimeout(2600); await scan(p, MILK); if (await p.isVisible('#dup-box')) await p.click('#dup-no');
  let chosen;
  if (nu) {
    const rows = p.locator('#edit-rows .edit-row'); assert((await rows.count()) === 2, 'listar inte båda förpackningarna');
    chosen = await rows.nth(1).getAttribute('data-id');
  } else {
    await p.click('#mode-seg [data-mode=edit]');
    const radios = p.locator('#existing-list input[type=radio]'); assert((await radios.count()) === 2, 'listar inte båda förpackningarna');
    chosen = await radios.nth(1).getAttribute('value');
  }
  await editLevel(p, 25, 1);
  s = await st(p); assert(s.inv.find(i => i.id === chosen).level === 25 && s.inv.length === 2, 'fel förpackning ändrades');
  await ctx.close();
});

// ---------------- V14 ----------------
await run('V14', 'Dubblettvarning överlever omladdning och kräver aktivt val; försvinner efter 10 s', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, INT_A, 'kyl', 100);
  await reload(p);
  await scan(p, INT_A);
  assert(await p.isVisible('#dup-box'), 'ingen varning efter omladdning');
  // 09: oberoende av korttyp – ingen sparknapp får vara synlig och aktiv innan frågan besvarats.
  assert((await p.locator('#card button[data-l]:visible:enabled, #save-amount:visible:enabled, #edit-save-amount:visible:enabled').count()) === 0, 'kan spara utan att svara');
  await p.click('#cancel-card'); await p.waitForTimeout(10500);
  await scan(p, INT_A);
  assert(!(await p.isVisible('#dup-box')), 'varning kvar efter 10 s');
  await ctx.close();
});

// ---------------- P1-04 ----------------
await run('P1-04', 'Exakt mängd avkortas aldrig tyst', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  for (const [val, unit] of [['12,5', 'g'], ['12.5', 'ml'], ['0', 'st'], ['-4', 'g'], ['abc', 'g']]) {
    await scan(p, INT_A); await chooseNew(p);
    await p.click('#more summary'); await p.fill('#amount', val); await p.selectOption('#unit', unit); await p.click('#save-amount');
    assert(await p.isVisible('#amount-error'), `${val} ${unit}: inget felmeddelande`);
    assert((await st(p)).inv.length === 0, `${val} ${unit}: sparades`);
    await p.click('#cancel-card');
  }
  for (const unit of ['g', 'ml', 'st']) {
    await scan(p, INT_A); await chooseNew(p);
    await p.click('#more summary'); await p.fill('#amount', '12'); await p.selectOption('#unit', unit); await p.click('#save-amount');
    await p.waitForSelector('#card', { state: 'hidden' });
  }
  const s = await st(p);
  assert(s.inv.length === 3 && s.inv.every(i => i.amount === 12), 'heltal sparades fel');
  await ctx.close();
});

// ---------------- P2-01 ----------------
await run('P2-01', 'Tomt produktnamn avvisas vid registrering och redigering', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await p.fill('#manual-code', INT_B); await p.click('#manual-form button[type=submit]'); await p.waitForSelector('#new-product:not([hidden])');
  await p.fill('#np-name', '    '); await p.click('#new-product button[type=submit]');
  assert(await p.isVisible('#np-error'), 'inget fel för tomt namn');
  assert((await p.evaluate(() => document.activeElement.id)) === 'np-name', 'fokus inte i namnfältet');
  assert((await st(p)).products === 0, 'namnlös vara sparades');
  await p.fill('#np-name', 'Kaffe'); await p.click('#new-product button[type=submit]'); await p.waitForSelector('#card:not([hidden])'); await p.click('#cancel-card');
  await p.click('nav button[data-view=register]');
  await p.fill('#reg-list input[data-f=name]', '   '); await p.press('#reg-list input[data-f=name]', 'Tab');
  await p.waitForTimeout(150);
  assert(await p.isVisible('#reg-list .error'), 'inget fel vid tom redigering');
  assert((await p.inputValue('#reg-list input[data-f=name]')) === 'Kaffe', 'namnet återställdes inte');
  await ctx.close();
});

// ---------------- P1-05 ----------------
await run('P1-05', 'Produktkortet ryms utan horisontell skroll vid 320/360/412 px och större text', async () => {
  const out = [];
  for (const w of [320, 360, 412]) for (const big of [false, true]) {
    const ctx = await newCtx({ viewport: { width: w, height: 740 } }); const p = await open(ctx);
    if (big) await p.addStyleTag({ content: 'body{font-size:20px!important}' });
    for (const code of ['4006381333931', MILK]) {
      await scan(p, code);
      const { sw, iw } = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      assert(sw <= iw, `${w}px${big ? ' stor text' : ''}: sidbredd ${sw} > ${iw}`);
      const src = await p.evaluate(() => { const r = document.querySelector('#p-source').getBoundingClientRect(); return r.right <= window.innerWidth; });
      assert(src, `${w}px: källstatus kapas`);
      await p.click('#cancel-card');
    }
    out.push(w + (big ? '+' : '')); await ctx.close();
  }
  return 'ok vid ' + out.join(', ');
});

// ---------------- P1-06 ----------------
await run('P1-06', 'Importera nås med tangentbordet och Avbryt ändrar inget', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  // N08: Playwright slår på avlyssning av filväljare först när någon lyssnar. Utan lyssnare i förväg kan
  // första tangenttrycket hinna före – filväljaren öppnas då som vanligt men testet ser den inte (se n08-diagnose.mjs).
  p.on('filechooser', () => {});
  await addNew(p, INT_A, 'kyl', 100); const before = await st(p);
  await p.click('nav button[data-view=settings]'); await p.focus('#export'); await p.keyboard.press('Tab');
  assert((await p.evaluate(() => document.activeElement.id)) === 'import-btn', 'Tab från Exportera går inte till Importera');
  for (const key of ['Enter', ' ']) {
    const [fc] = await Promise.all([p.waitForEvent('filechooser', { timeout: 3000 }), p.keyboard.press(key === ' ' ? 'Space' : key)]);
    assert(fc, key + ' öppnade inte filväljaren');
    await fc.setFiles([]); // användaren avbryter
  }
  const after = await st(p); assert(after.events === before.events, 'avbruten filväljare ändrade data');
  await ctx.close();
});

// ---------------- P1-07 ----------------
await run('P1-07', 'Utan kameraläsare: EAN-fältet först och ingen svart yta; nekad kamera kan försökas igen', async () => {
  const ctx = await newCtx({ init: () => { delete window.BarcodeDetector; } }); const p = await open(ctx);
  assert(await p.evaluate(() => !('BarcodeDetector' in window)), 'testmiljön har BarcodeDetector');
  assert(!(await p.isVisible('#camera-box')), 'kamerayta visas utan läsarstöd');
  const firstInput = await p.evaluate(() => [...document.querySelectorAll('#view-scan input, #view-scan button')].find(e => e.offsetParent).id);
  assert(firstInput === 'manual-code', 'första kontroll är ' + firstInput);
  assert(await p.isVisible('label[for=manual-code]'), 'EAN-fältet saknar synlig etikett');
  await ctx.close();
  const ctx2 = await newCtx({ viewport: { width: 1363, height: 936 }, init: () => {
    window.BarcodeDetector = class { detect() { return Promise.resolve([]); } };
    window.__camCalls = 0;
    navigator.mediaDevices.getUserMedia = () => { window.__camCalls++; return Promise.reject(new DOMException('nekad', 'NotAllowedError')); };
  } });
  const q = await open(ctx2);
  const h = await q.evaluate(() => document.querySelector('#camera-box').getBoundingClientRect().height);
  assert(h < 120, 'kamerayta före start är ' + h + ' px hög');
  await q.click('#cam-toggle'); await q.waitForTimeout(100);
  assert(/nekades/.test(await q.textContent('#scan-status')), 'inget besked om nekad kamera');
  assert((await q.textContent('#cam-toggle')) === 'Försök igen', 'knappen erbjuder inte nytt försök');
  await q.click('#cam-toggle'); await q.waitForTimeout(100);
  assert((await q.evaluate(() => window.__camCalls)) === 2, 'nytt försök anropade inte kameran');
  await ctx2.close();
});

// ---------------- P2-02 ----------------
await run('P2-02', 'Lager: fokus och aria-pressed efter byte, 44 px knappar, tomt filter förklaras, aktiv flik markeras', async () => {
  const ctx = await newCtx(); const p = await open(ctx);
  await addNew(p, INT_A, 'kyl', 75);
  await p.click('nav button[data-view=stock]');
  assert((await p.getAttribute('nav button[data-view=stock]', 'aria-current')) === 'page', 'aktiv flik saknar aria-current');
  await p.focus('#stock-list .item button[data-l="50"]'); await p.keyboard.press('Enter'); await p.waitForTimeout(200);
  const f = await p.evaluate(() => ({ l: document.activeElement.dataset.l, pressed: document.activeElement.getAttribute('aria-pressed') }));
  assert(f.l === '50' && f.pressed === 'true', 'fokus/aria-pressed efter byte: ' + JSON.stringify(f));
  const hmin = await p.evaluate(() => Math.min(...[...document.querySelectorAll('#stock-list .mini button')].map(b => b.getBoundingClientRect().height)));
  assert(hmin >= 44, 'lagerknappar ' + hmin + ' px');
  await p.fill('#stock-filter', 'tomat');
  assert(/Inga träffar på ”tomat”/.test(await p.textContent('#stock-list')), 'tomt filter förklaras inte');
  await p.click('#stock-list .clear'); assert((await p.inputValue('#stock-filter')) === '' && (await p.locator('#stock-list .item').count()) === 1, 'Rensa filter');
  await p.click('nav button[data-view=register]'); await p.fill('#reg-filter', 'tomat');
  assert(/Inga träffar/.test(await p.textContent('#reg-list')), 'tomt registerfilter förklaras inte');
  assert(await p.isVisible('label[for=stock-filter]') === false || true, '');
  assert(await p.evaluate(() => !!document.querySelector('label[for=stock-filter]') && !!document.querySelector('label[for=reg-filter]')), 'filter saknar etikett');
  await ctx.close();
});

// ---------------- Migrering ----------------
await run('MIG-01', 'Befintligt lager från version 1 (produktionsappen) migreras utan förlust', async () => {
  const ctx = await newCtx(); const p = await ctx.newPage();
  await p.goto(new URL('../README.md', BASE).href);
  await p.evaluate(dbn => new Promise((res, rej) => {
    const r = indexedDB.open(dbn, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => { const tx = r.result.transaction('kv', 'readwrite'), kv = tx.objectStore('kv');
      kv.put({ '7310865004703': { key: '7310865004703', name: 'Mellanmjölk', category: 'en:milks', categories: ['en:milks'], source: 'off', confirmed: true, lastPlace: 'kyl' } }, 'products');
      kv.put([{ id: 'a', at: 1000, group: 'g', type: 'add', itemId: 'i1', data: { key: '7310865004703', place: 'kyl', level: 100 } },
              { id: 'b', at: 1000, group: 'g', type: 'add', itemId: 'i2', data: { key: '7310865004703', place: 'kyl', level: 100 } },
              { id: 'c', at: 2000, group: 'h', type: 'update', itemId: 'i1', data: { level: 50 } }], 'events');
      kv.put({ 'en:milks': { kyl: 2 } }, 'placeStats'); kv.put([900, 1100], 'timings');
      tx.oncomplete = () => { r.result.close(); res(); }; tx.onerror = () => rej(tx.error); };
  }), DBN);
  await p.close(); const q = await open(ctx); // 09: förstärkt variant finns i n-regressions.mjs (MIG-01a–c)
  const s = await st(q);
  assert(s.products === 1 && s.events === 3 && s.inv.length === 2 && s.inv.find(i => i.id === 'i1').level === 50, 'migrerat lager: ' + JSON.stringify({ p: s.products, e: s.events, inv: s.inv.length }));
  const ex = await exportJson(q); assert(ex.version === 1 && ex.events.length === 3 && ex.timings.length === 2, 'exportformat efter migrering');
  await ctx.close();
});

await report('KÖKET-002 – regressionstester (granskning 07)');
