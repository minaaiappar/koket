// Gemensamt testbibliotek för KÖKET-002 (Playwright). Läser databasen direkt via IndexedDB
// och styr appen via gränssnittet, så att samma test kan köras mot äldre och nyare version.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { buildInventory, sortEvents } from '../test/core.js';

export const BASE = process.env.BASE || 'http://localhost:8770/test/';
export const ROOT = new URL('../', BASE).href;          // produktionskopian på samma ursprung
export const DBN = BASE.includes('/test/') ? 'koket-002-test' : 'koket-002';
export const MILK = '7310865004703', INT_A = '2000000000008', INT_B = '2100000000005';
export const KEY_A = 'int:2000000', KEY_B = 'int:2100000';
const OFF = { status: 1, product: { product_name_sv: 'Mellanmjölk 1,5 %', brands: 'Arla', quantity: '1,5 l', categories_tags: ['en:dairies', 'en:milks'] } };
const LONG = { status: 1, product: { product_name_sv: 'Hushållsmedwurst skivad extra lång produktbenämning', brands: 'Exempelbolaget Charkuterier', quantity: '500 g', categories_tags: ['en:meats'] } };

// Falsk kamera (för N07) påverkar inte andra tester: de använder manuell kod eller egna kameraattrapper.
export const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });

export async function newCtx(opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 412, height: 900 }, acceptDownloads: true, serviceWorkers: opts.sw ? 'allow' : 'block' });
  if (!opts.sw) await ctx.addInitScript(() => { window.__KOKET_TEST = true; });
  if (opts.init) await ctx.addInitScript(opts.init);
  await ctx.route('https://world.openfoodfacts.org/**', r => {
    const u = r.request().url();
    if (u.includes('7310865004703')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(OFF) });
    if (u.includes('4006381333931')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(LONG) });
    return r.fulfill({ status: 404, body: '{}' });
  });
  return ctx;
}
// Klar-signal: data-ready på <html> (från 2026-12-18.3-test) eller, i äldre versioner, att window.__koket finns.
// Signalen används bara för att veta NÄR sidan är klar; testerna läser aldrig appens interna tillstånd.
const READY = () => document.documentElement.dataset.ready === '1' || !!window.__koket;
export async function open(ctx, url = BASE, { mustBeReady = true, noChannel = false } = {}) {
  const p = await ctx.newPage();
  // noChannel: fliken får inga meddelanden från andra flikar, så att skyddet vid skrivning prövas ensamt.
  if (noChannel) await p.addInitScript(() => { delete window.BroadcastChannel; });
  p.errors = []; p.on('pageerror', e => p.errors.push(e.message));
  await p.goto(url);
  if (mustBeReady) await p.waitForFunction(READY, null, { timeout: 8000 });
  else { await p.waitForFunction(() => document.querySelector('#build')?.textContent || document.querySelector('h1')); await p.waitForTimeout(800); }
  return p;
}
export async function reload(p) { await p.reload(); await p.waitForFunction(READY, null, { timeout: 8000 }); }

export async function scan(p, code, name) {
  await p.click('nav button[data-view=scan]');
  await p.fill('#manual-code', code); await p.click('#manual-form button[type=submit]');
  await p.waitForSelector('#card:not([hidden]), #new-product:not([hidden])');
  if (await p.isVisible('#new-product')) {
    await p.fill('#np-name', name || 'Testvara ' + code); await p.click('#new-product button[type=submit]');
    await p.waitForSelector('#card:not([hidden])');
  }
}
export const isNewUi = p => p.evaluate(() => !!document.querySelector('#edit-rows'));
// Svarar på dubblettfrågan och väljer "Lägg till ny" i båda gränssnitten.
export async function chooseNew(p) {
  if (await p.isVisible('#dup-box')) await p.click('#dup-yes');
  if (await isNewUi(p)) { if (await p.isVisible('#open-new')) await p.click('#open-new'); return; }
  if (!(await isNewUi(p)) && await p.isVisible('#home-box') && await p.getAttribute('#mode-seg [data-mode=new]', 'aria-pressed') !== 'true') await p.click('#mode-seg [data-mode=new]');
}
export async function addNew(p, code, place, level, qty = 1) {
  await scan(p, code); await chooseNew(p);
  await p.click(`#place-buttons [data-p=${place}]`);
  for (let i = 1; i < qty; i++) await p.click('#qty-plus');
  await p.click(`#level-buttons [data-l="${level}"]`);
  await p.waitForSelector('#card', { state: 'hidden' });
}
// "Ändra befintlig": förpackning nummer idx (0 = första i listan) till nivå level.
export async function editLevel(p, level, idx = 0, { dupAnswer = 'no' } = {}) {
  if (await p.isVisible('#dup-box')) await p.click(dupAnswer === 'no' ? '#dup-no' : '#dup-yes');
  if (await isNewUi(p)) {
    await p.locator('#edit-rows .edit-row').nth(idx).locator(`button[data-l="${level}"]`).click();
  } else {
    if (await p.getAttribute('#mode-seg [data-mode=edit]', 'aria-pressed') !== 'true') await p.click('#mode-seg [data-mode=edit]');
    const radios = p.locator('#existing-list input[type=radio]');
    if (await radios.count()) await radios.nth(idx).check();
    await p.click(`#level-buttons [data-l="${level}"]`);
  }
  await p.waitForSelector('#card', { state: 'hidden' });
}

// Rå läsning av databasen, oberoende av appens interna objekt.
export async function raw(p, dbn = DBN) {
  return p.evaluate(dbn => new Promise((res, rej) => {
    const r = indexedDB.open(dbn);
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const db = r.result, names = [...db.objectStoreNames], out = { version: db.version, stores: names };
      const tx = db.transaction(names); let left = names.length;
      if (!left) { db.close(); return res(out); }
      names.forEach(n => {
        const s = tx.objectStore(n); const all = s.getAll(); const keys = s.getAllKeys();
        tx.oncomplete = () => { db.close(); res(out); };
        all.onsuccess = () => { out[n] = all.result; };
        keys.onsuccess = () => { out[n + 'Keys'] = keys.result; };
      });
    };
  }), dbn);
}
export async function state(p) {
  const r = await raw(p);
  const events = r.events ? sortEvents(r.events) : [];
  const products = Object.fromEntries((r.products || []).map(x => [x.key, x]));
  return { r, products, events, inv: buildInventory(events) };
}
export async function exportJson(p) {
  await p.click('nav button[data-view=settings]');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#export')]);
  const j = JSON.parse(fs.readFileSync(await dl.path(), 'utf8')); delete j.exportedAt; return j;
}
export async function chooseFile(p, obj) {
  await p.click('nav button[data-view=settings]');
  const buf = Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj));
  await p.setInputFiles('#import', { name: 'backup.json', mimeType: 'application/json', buffer: buf });
  await p.waitForTimeout(200);
}
export async function importJson(p, obj, confirm = true) {
  await chooseFile(p, obj);
  if (confirm && await p.isVisible('#import-confirm')) await p.click('#import-yes');
  await p.waitForTimeout(300);
  return p.textContent('#toast-text');
}
// Jämför två exporter semantiskt (nyckelordning spelar ingen roll, exportedAt undantas).
export function canon(x) {
  if (Array.isArray(x)) return x.map(canon);
  if (x && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().filter(k => k !== 'exportedAt').map(k => [k, canon(x[k])]));
  return x;
}
export const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

export const results = [];
export async function run(id, name, fn) {
  if (process.env.ONLY && !process.env.ONLY.split(',').includes(id)) return;
  const t = Date.now();
  try { const note = await fn(); results.push({ id, name, ok: true, note: note || '', ms: Date.now() - t }); }
  catch (e) { results.push({ id, name, ok: false, note: e.message.split('\n').slice(0, process.env.DEBUG ? 12 : 1).join(' | '), ms: Date.now() - t }); }
}
export const assert = (c, m) => { if (!c) throw new Error(m); };
export async function report(title) {
  await browser.close();
  const pad = (s, n) => (s + ' '.repeat(n)).slice(0, n);
  console.log(`\n${title}  (BASE=${BASE})`);
  console.log('ID      | Resultat  | Tid     | Test / anteckning');
  for (const r of results) console.log(`${pad(r.id, 7)} | ${pad(r.ok ? 'GODKÄND' : 'UNDERKÄND', 9)} | ${pad((r.ms / 1000).toFixed(1) + ' s', 7)} | ${r.name}${r.note ? ' – ' + r.note : ''}`);
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed} av ${results.length} godkända`);
  process.exit(failed ? 1 : 0);
}

// Håller en skrivtransaktion mot 'meta' i ms millisekunder från sidan q, så att följande skrivningar köas
// i den ordning de startas (används för N07, N09, N10). Löftet löses direkt när låset är taget.
export async function holdMeta(q, ms, dbn = DBN) {
  await q.evaluate(([dbn, ms]) => new Promise(res => { const r = indexedDB.open(dbn); r.onsuccess = () => {
    const db = r.result, tx = db.transaction(['meta'], 'readwrite'), st = tx.objectStore('meta'), end = performance.now() + ms;
    (function spin() { if (performance.now() < end) st.get('x').onsuccess = spin; })(); tx.oncomplete = () => db.close(); res(); }; }), [dbn, ms]);
}
// Importerar ett exportobjekt i en ny, tom profil och returnerar { msg, back } där back är exporten därifrån.
export async function reimportFresh(obj, url = BASE) {
  const ctx = await newCtx(); const p = await open(ctx, url);
  const msg = await importJson(p, obj); const back = await exportJson(p); await ctx.close();
  return { msg, back };
}
// Läser värden ur ett nyckel/värde-lager i rå databasdump.
export const kvMap = (r, store) => Object.fromEntries((r[store + 'Keys'] || []).map((k, i) => [k, r[store][i]]));
