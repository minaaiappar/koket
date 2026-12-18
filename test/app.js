// KÖKET-002 – gränssnitt. All data lagras lokalt i IndexedDB.
// Version 2B-test: rättningar enligt granskningsrapport 07 (P0-01 … P2-02).
// 2026-12-18.3-test: rättningar enligt omgranskning 09 (N01–N08, MIG-01, flöde punkt 6).
import * as C from './core.js';

export const BUILD = '2026-12-18.3-test';

// ---------- Lagring (P0-01) ----------
// Varje post lagras för sig: händelser (keyPath id) läggs bara till, aldrig skrivs hela listan över.
// Alla ändringar i en åtgärd görs i EN transaktion. Bekräftelse visas först när transaktionen är klar.
const DB_NAME = location.pathname.includes('/test/') ? 'koket-002-test' : 'koket-002';
const DB_VERSION = 2;
let db;
function openDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = ev => {
      const d = r.result, tx = r.transaction, old = ev.oldVersion;
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      const products = d.createObjectStore('products', { keyPath: 'key' });
      const events = d.createObjectStore('events', { keyPath: 'id' });
      const meta = d.createObjectStore('meta');
      d.createObjectStore('backup');
      if (old === 1) {
        // Migrering från version 1 (allt i 'kv'). 'kv' lämnas orörd som reserv (läses, skrivs aldrig).
        // Skadade poster hoppas över och räknas; dubbla id skrivs aldrig över (första behålls).
        // Resultatet sparas i meta 'migrationReport' och visas för användaren (MIG-01).
        const kv = tx.objectStore('kv');
        const rep = { at: Date.now(), products: 0, productsSkipped: 0, productsRepaired: 0, events: 0, eventsSkipped: 0, duplicateIds: 0, notes: [] };
        const guard = fn => ev => { try { fn(ev.target.result); } catch (err) { rep.notes.push('fel: ' + (err && err.message || err)); } };
        kv.get('products').onsuccess = guard(v => {
          if (v == null) return;
          if (typeof v !== 'object' || Array.isArray(v)) { rep.notes.push('produktlistan hade fel form'); return; }
          for (const [k, p] of Object.entries(v)) {
            if (!p || typeof p !== 'object' || typeof p.key !== 'string' || !p.key) { rep.productsSkipped++; continue; }
            if (!C.cleanName(p.name)) { rep.productsRepaired++; products.put({ ...p, name: 'Vara ' + p.key }); }
            else products.put(p);
            rep.products++;
          }
        });
        kv.get('events').onsuccess = guard(v => {
          if (v == null) return;
          if (!Array.isArray(v)) { rep.notes.push('händelselistan hade fel form'); return; }
          const seen = new Set();
          v.forEach((x, i) => {
            if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !x.id || !Number.isFinite(x.at) || !C.EVENT_TYPES.includes(x.type)) { rep.eventsSkipped++; return; }
            if (seen.has(x.id)) { rep.duplicateIds++; return; }
            seen.add(x.id); events.add({ ...x, seq: i }); rep.events++;
          });
        });
        kv.get('placeStats').onsuccess = guard(v => {
          const ok = v == null || (typeof v === 'object' && !Array.isArray(v));
          if (!ok) rep.notes.push('platsstatistiken hade fel form och nollställdes');
          meta.put(ok && v ? v : {}, 'placeStats');
        });
        kv.get('timings').onsuccess = guard(v => {
          const arr = Array.isArray(v) ? v.filter(Number.isFinite) : [];
          if (v != null && (!Array.isArray(v) || arr.length !== v.length)) rep.notes.push('tidsmätningar med fel form hoppades över');
          meta.put(arr, 'timings');
        });
        kv.get('lastSave').onsuccess = guard(() => meta.put(rep, 'migrationReport')); // sist i kön: rapporten är komplett
        meta.put(Date.now(), 'migratedFromV1');
      }
    };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); };
    r.onerror = () => rej(r.error);
    r.onblocked = () => status('Stäng andra flikar med Köket och ladda om.');
  });
}
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = tx => new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('avbruten')); });

const S = { products: {}, events: [], placeStats: {}, timings: [], lastSave: null, undoFloor: 0, hasBackup: false, backupInfo: null, baseCount: null, migration: null };
async function loadAll() {
  const tx = db.transaction(['products', 'events', 'meta', 'backup']);
  const M = tx.objectStore('meta');
  const [prods, evs, stats, tim, last, floor, bk, base, mig] = await Promise.all([
    req(tx.objectStore('products').getAll()), req(tx.objectStore('events').getAll()),
    req(M.get('placeStats')), req(M.get('timings')), req(M.get('lastSave')), req(M.get('undoFloor')),
    req(tx.objectStore('backup').get('previous')), req(M.get('baseCount')), req(M.get('migrationReport')),
  ]);
  S.products = Object.fromEntries(prods.map(p => [p.key, p]));
  S.events = C.sortEvents(evs);
  S.placeStats = stats || {}; S.timings = tim || []; S.lastSave = last || null; S.undoFloor = floor || 0;
  S.hasBackup = bk != null;
  S.backupInfo = bk ? { label: bk.label || 'före senaste import', savedAt: bk.savedAt, products: (bk.products || []).length, items: C.buildInventory(C.sortEvents(bk.events || [])).length } : null;
  S.baseCount = base ?? null; S.migration = mig || null;
}

let seqCounter = 0;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const newEvent = (e) => ({ id: uid(), at: Date.now(), seq: ++seqCounter, ...e });

// En åtgärd = en transaktion. events: nya händelser; patches: produktändringar (N01);
// stat: {category, place} att räkna upp; lastSave: dubbelskyddets tidsstämpel; timing: mätpost (N07).
// N01: produktposter skrivs aldrig som hela (eventuellt inaktuella) objekt. Varje patch läser posten
// INNE i transaktionen och ändrar bara de fält som åtgärden gäller: { key, set: {fält}, create: {post om den saknas} }.
// IndexedDB kör skrivtransaktioner mot samma lager i tur och ordning, så läs-ändra-skriv blir atomärt.
async function commit({ events = [], patches = [], stat = null, lastSave, timing } = {}) {
  const tx = db.transaction(['products', 'events', 'meta'], 'readwrite');
  const meta = tx.objectStore('meta'), P = tx.objectStore('products');
  try {
    events.forEach(e => tx.objectStore('events').add(e)); // add: ett id kan aldrig skrivas över (N06)
    patches.forEach(({ key, set = {}, create = null }) => {
      P.get(key).onsuccess = ev => {
        const cur = ev.target.result;
        if (cur) P.put({ ...cur, ...set, key, rev: (cur.rev || 0) + 1 });
        else if (create) P.put({ ...create, ...set, key, rev: 1 });
      };
    });
    if (stat && stat.category) {
      meta.get('placeStats').onsuccess = ev => meta.put(C.recordPlaceChoice(ev.target.result || {}, stat.category, stat.place), 'placeStats');
    }
    if (lastSave !== undefined) meta.put(lastSave, 'lastSave');
    if (timing != null) meta.get('timings').onsuccess = ev => { const t = ev.target.result || []; t.push(timing); meta.put(t.slice(-200), 'timings'); };
  } catch (err) { try { tx.abort(); } catch (_) {} throw err; }
  await done(tx);
  await loadAll();
  channel && channel.postMessage({ type: 'changed' });
}
// Fel som betyder att exakt samma händelser redan är sparade (dubbel aktivering, N06).
const alreadySaved = err => err && err.name === 'ConstraintError';

// Andra flikar uppdateras när något sparas.
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('koket-002:' + DB_NAME) : null;
if (channel) channel.onmessage = async () => { await loadAll(); refreshView(); };
document.addEventListener('visibilitychange', async () => { if (!document.hidden && db) { await loadAll(); refreshView(); } });

// ---------- Hjälp ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inventory = () => C.buildInventory(S.events);
const pname = key => (S.products[key] || {}).name || key;
const levelText = i => i.amount != null ? `${i.amount} ${i.unit}` : `${i.level} %`;
function status(t) { $('#scan-status').textContent = t; }

// ---------- Navigering ----------
let currentView = 'scan';
document.querySelectorAll('nav button').forEach(b => b.onclick = () => show(b.dataset.view));
function show(view) {
  currentView = view;
  document.querySelectorAll('nav button').forEach(b => {
    const on = b.dataset.view === view;
    b.classList.toggle('active', on);
    on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  });
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  refreshView();
}
function refreshView() {
  if (currentView === 'stock') renderStock();
  if (currentView === 'register') renderRegister();
  if (currentView === 'settings') renderSettings();
}

// ---------- Kamera (P1-07) ----------
const video = $('#video');
let stream = null, detector = null, scanning = false, busy = false, cooldown = { key: null, until: 0 };
const hasDetector = 'BarcodeDetector' in window;

$('#cam-toggle').onclick = () => (stream ? stopCamera() : startCamera());
async function startCamera() {
  try {
    detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    video.srcObject = stream; await video.play();
    $('#cam-toggle').textContent = 'Stäng kamera'; $('#camera-box').classList.add('on');
    scanning = true; status('Rikta kameran mot streckkoden.'); loop();
  } catch (e) {
    stream && stream.getTracks().forEach(t => t.stop()); stream = null;
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    status(denied ? 'Kameran nekades. Tillåt kameran för sidan i Chrome (låsikonen vid adressen) och tryck Starta kamera igen. Du kan också skriva koden.'
      : 'Kameran kunde inte startas (' + (e && e.message || e) + '). Försök igen eller skriv koden.');
    $('#cam-toggle').textContent = 'Försök igen';
  }
}
function stopCamera() {
  scanning = false; stream && stream.getTracks().forEach(t => t.stop()); stream = null;
  $('#cam-toggle').textContent = 'Starta kamera'; $('#camera-box').classList.remove('on');
}
async function loop() {
  if (!scanning) return;
  if (!busy && video.readyState >= 2) {
    try {
      // N07: mätningen startar när bildrutan som innehåller koden lämnas till avkodaren,
      // inte när avkodningen är klar. Tiden från att koden syns i bild till denna bildruta
      // (högst ett skanningsintervall, 120 ms, plus kamerans fördröjning) kan inte mätas i appen.
      const tFrame = performance.now();
      const codes = await detector.detect(video);
      const raw = codes.map(c => c.rawValue).find(v => C.parseCode(v).ok);
      if (raw) {
        const key = C.parseCode(raw).key;
        if (!(cooldown.key === key && Date.now() < cooldown.until)) handleCode(raw, { t0: tFrame, method: 'camera' });
      }
    } catch (e) { /* enstaka bildrutor kan misslyckas */ }
  }
  setTimeout(loop, 120);
}
document.addEventListener('visibilitychange', () => { if (document.hidden && stream) stopCamera(); });
$('#manual-form').onsubmit = e => { e.preventDefault(); const v = $('#manual-code').value.trim(); if (v) handleCode(v, { t0: performance.now(), method: 'manual' }); };

// ---------- Uppslag ----------
const offCalls = [];
async function lookupOFF(key) {
  const now = Date.now();
  while (offCalls.length && now - offCalls[0] > 60000) offCalls.shift();
  if (offCalls.length >= 14) return { error: 'gräns' }; // OFF tillåter 15 uppslag/min
  offCalls.push(now);
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 3000);
  try {
    const fields = 'product_name,product_name_sv,generic_name,generic_name_sv,brands,quantity,categories_tags';
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${key}.json?fields=${fields}`, { signal: ctl.signal });
    if (r.status === 404) return { product: null };
    if (!r.ok) return { error: 'http ' + r.status };
    return { product: C.productFromOFF(key, await r.json()) };
  } catch (e) { return { error: e.name === 'AbortError' ? 'tidsgräns' : 'nätverk' }; }
  finally { clearTimeout(to); }
}

// current: { parsed, product, timing: { t0, method, path }, opId }
// timing.path: 'known' = varan fanns i registret, 'off' = hämtad från Open Food Facts, 'new' = inmatad för hand.
let current = null;
async function handleCode(raw, { t0, method }) {
  const parsed = C.parseCode(raw);
  if (!parsed.ok) { status('Ogiltig streckkod: ' + raw); return; }
  busy = true; navigator.vibrate && navigator.vibrate(40);
  await loadAll(); // alltid färskt läge (andra flikar)
  let product = S.products[parsed.key], path = product ? 'known' : 'off';
  if (!product && !parsed.internal) {
    status('Söker i Open Food Facts …');
    const r = await lookupOFF(parsed.key);
    if (r.product) {
      // N01: skapas bara om posten saknas – ett namn som en annan flik sparat skrivs aldrig över.
      try { await commit({ patches: [{ key: parsed.key, create: r.product }] }); } catch (e) { /* sparas vid registrering */ }
      product = S.products[parsed.key] || r.product;
    }
    else if (r.error) status(`Open Food Facts svarade inte (${r.error}). Lägg till varan själv.`);
  }
  if (!product) return openNewProduct(parsed, { t0, method, path: 'new' });
  openCard(parsed, product, { t0, method, path });
}

function compact(sel) { $('#camera-box').classList.add('compact'); $('#manual-code').value = ''; $(sel).scrollIntoView({ block: 'start', behavior: 'instant' }); }

// ---------- Okänd vara (V09, P2-01) ----------
function openNewProduct(parsed, timing) {
  current = { parsed, timing };
  $('#card').hidden = true; $('#new-product').hidden = false;
  $('#np-code').textContent = parsed.internal ? `Butikskod ${parsed.code} (vikt/pris i koden)` : `EAN ${parsed.code} finns inte i registret eller Open Food Facts.`;
  $('#new-product').reset(); $('#np-error').hidden = true; compact('#new-product'); $('#np-name').focus();
}
$('#np-cancel').onclick = closeAll;
$('#new-product').onsubmit = e => { e.preventDefault(); saveNewProduct(); };
const saveNewProduct = locked(async () => {
  if (!current) return;
  const name = C.cleanName($('#np-name').value);
  if (!name) { $('#np-error').hidden = false; $('#np-name').setAttribute('aria-invalid', 'true'); $('#np-name').focus(); return; }
  $('#np-name').removeAttribute('aria-invalid');
  const cat = 'local:' + $('#np-cat').value, key = current.parsed.key;
  const set = { name, brand: $('#np-brand').value.trim(), size: $('#np-size').value.trim(), categories: [cat], category: cat, source: 'egen', confirmed: true };
  try { await commit({ patches: [{ key, set, create: { key } }] }); } catch (err) { status('Kunde inte spara varan: ' + err.message); return; }
  openCard(current.parsed, S.products[key], current.timing); // mäts, men räknas inte som känd vara i V20
});

// ---------- Registreringskort ----------
// Varan finns hemma: två uttryckliga val på kortet (09 punkt 6).
//  • "Ändra befintlig": en rad per förpackning med plats, nuvarande nivå och egna nivåknappar – ett tryck sparar
//    just den förpackningen. Ingen nivåknapp kan tolkas som "ny förpackning".
//  • "Lägg till ny": öppnas med egen knapp och visar plats, antal och nivåknappar för NY förpackning.
// Dubblettfrågan (V14) måste besvaras innan någon sparknapp visas.
// N06: varje kort får ett åtgärds-id; händelsernas id = åtgärds-id:löpnummer. Samma åtgärd två gånger ger
// samma id → databasen avvisar den andra (ConstraintError). Dessutom spärr ('saving') som slår till synkront.
let sel = { place: 'skafferi', qty: 1, newOpen: true, dupOk: true, home: [] };
let saving = false;
function locked(fn) {
  return async (...a) => {
    if (saving) return;
    saving = true; $('#card').setAttribute('aria-busy', 'true');
    try { return await fn(...a); } finally { saving = false; $('#card').removeAttribute('aria-busy'); }
  };
}
function openCard(parsed, product, timing) {
  current = { parsed, product, timing, opId: uid() };
  const home = inventory().filter(i => i.key === parsed.key);
  const dup = C.isProbableDuplicate(S.lastSave, parsed.key, Date.now());
  sel = { place: C.suggestPlace(product, S.placeStats), qty: 1, newOpen: !home.length, dupOk: !dup, home };
  $('#new-product').hidden = true; $('#card').hidden = false;
  $('#p-name').textContent = product.name;
  $('#p-meta').textContent = [product.brand, product.size, parsed.internal ? 'butikskod' : parsed.code].filter(Boolean).join(' · ');
  $('#p-source').textContent = product.source === 'off' ? (product.confirmed ? 'Open Food Facts' : 'Open Food Facts – ej bekräftad') : 'Eget register';
  $('#dup-box').hidden = !dup;
  $('#more').open = false; $('#amount').value = ''; $('#best-before').value = ''; $('#amount-error').hidden = true;
  $('#edit-more').open = false; $('#edit-amount').value = ''; $('#edit-amount-error').hidden = true;
  $('#slut-box').hidden = true;
  status(''); renderCard(); compact('#card');
}
const packText = i => `${C.PLACE_LABEL[i.place]} · ${levelText(i)}${i.bestBefore ? ' · bf ' + i.bestBefore : ''}`;
function renderCard() {
  const { home } = sel, hasHome = home.length > 0;
  $('#edit-box').hidden = !hasHome || !sel.dupOk;
  $('#new-box').hidden = !sel.dupOk || !sel.newOpen;
  $('#open-new').hidden = sel.newOpen;
  $('#new-h').hidden = !hasHome;
  $('#edit-rows').innerHTML = home.map((i, n) => `<div class="edit-row" data-id="${esc(i.id)}">
      <span class="what" id="pk-${n}">${esc(packText(i))}</span>
      <div class="levels" role="group" aria-labelledby="pk-${n}">${C.LEVELS.map(l => `<button type="button" data-l="${l}" class="${i.level === l && i.amount == null ? 'on' : ''}"
        aria-label="${esc(packText(i))}: ändra till ${l === 0 ? 'slut' : l + ' %'}">${l === 0 ? 'SLUT' : l + ' %'}</button>`).join('')}</div></div>`).join('');
  $('#edit-rows').querySelectorAll('.edit-row').forEach(row => row.querySelectorAll('button').forEach(b =>
    b.onclick = () => saveEdit(row.dataset.id, { level: Number(b.dataset.l), amount: null })));
  $('#edit-pack').innerHTML = home.map(i => `<option value="${esc(i.id)}">${esc(packText(i))}</option>`).join('');
  $('#edit-pack-row').hidden = home.length < 2;
  renderPlace(); $('#qty').textContent = sel.qty;
  $('#level-label').textContent = hasHome ? 'Ny förpackning – hur mycket finns kvar? (sparar direkt)' : 'Hur mycket finns kvar? (sparar direkt)';
}
$('#open-new').onclick = () => { sel.newOpen = true; renderCard(); $('#place-buttons button.on')?.focus(); };
$('#dup-yes').onclick = () => { sel.dupOk = true; sel.newOpen = true; $('#dup-box').hidden = true; renderCard(); $('#place-buttons button.on')?.focus(); };
$('#dup-no').onclick = () => { sel.dupOk = true; sel.newOpen = false; $('#dup-box').hidden = true; renderCard(); $('#edit-rows button')?.focus(); };
function renderPlace() {
  $('#place-buttons').innerHTML = C.PLACES.map(p => `<button type="button" data-p="${p}" class="${p === sel.place ? 'on' : ''}" aria-pressed="${p === sel.place}">${C.PLACE_LABEL[p]}</button>`).join('');
  $('#place-buttons').querySelectorAll('button').forEach(b => b.onclick = () => { sel.place = b.dataset.p; $('#slut-box').hidden = true; renderPlace(); });
}
$('#qty-minus').onclick = () => { sel.qty = Math.max(1, sel.qty - 1); $('#qty').textContent = sel.qty; };
$('#qty-plus').onclick = () => { sel.qty = Math.min(99, sel.qty + 1); $('#qty').textContent = sel.qty; };
$('#level-buttons').innerHTML = C.LEVELS.map(l => `<button type="button" data-l="${l}">${l === 0 ? 'SLUT' : l + ' %'}</button>`).join('');
$('#level-buttons').querySelectorAll('button').forEach(b => b.onclick = () => onLevel(Number(b.dataset.l)));
$('#save-amount').onclick = () => {
  const r = C.parseAmount($('#amount').value, $('#unit').value);
  if (!r.ok) { $('#amount-error').textContent = r.error; $('#amount-error').hidden = false; $('#amount').setAttribute('aria-invalid', 'true'); $('#amount').focus(); return; }
  $('#amount-error').hidden = true; $('#amount').removeAttribute('aria-invalid');
  saveNew({ level: null, amount: r.value, unit: $('#unit').value });
};
$('#edit-save-amount').onclick = () => {
  const r = C.parseAmount($('#edit-amount').value, $('#edit-unit').value);
  if (!r.ok) { $('#edit-amount-error').textContent = r.error; $('#edit-amount-error').hidden = false; $('#edit-amount').setAttribute('aria-invalid', 'true'); $('#edit-amount').focus(); return; }
  $('#edit-amount-error').hidden = true; $('#edit-amount').removeAttribute('aria-invalid');
  saveEdit($('#edit-pack').value, { level: null, amount: r.value, unit: $('#edit-unit').value });
};
$('#cancel-card').onclick = closeAll;
function closeAll() { $('#camera-box').classList.remove('compact'); $('#card').hidden = true; $('#new-product').hidden = true; current = null; busy = false; if (stream) status('Rikta kameran mot streckkoden.'); }

function onLevel(level) {
  if (level === 0) return slutNew();
  saveNew({ level });
}
// Väntar tills bekräftelsen har ritats (två bildrutor). true = ritad; false = sidan ritades inte inom
// maxMs (t.ex. dold flik) – mätposten märks då painted:false och räknas inte i V20.
const nextFrame = (maxMs = 500) => new Promise(r => {
  const to = setTimeout(() => r(false), maxMs);
  requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(to); r(true); }));
});

// Sparar en åtgärd från kortet. Körs under spärr (N06); händelse-id är deterministiska per kort.
const finish = locked(async (events, text, group, { learn } = {}) => {
  if (!current || !current.opId) return; // kortet är redan stängt (sen andra aktivering)
  const { parsed, product, timing, opId } = current;
  const now = Date.now();
  events.forEach((e, i) => { e.id = `${opId}:${i}`; });
  const set = learn ? { lastPlace: sel.place, confirmed: true } : { confirmed: true };
  let dupe = false;
  try {
    await commit({ events, patches: [{ key: parsed.key, set, create: product }], stat: learn ? { category: product.category, place: sel.place } : null,
      lastSave: { key: parsed.key, at: now } });
  } catch (err) {
    if (alreadySaved(err)) dupe = true; // exakt denna åtgärd finns redan – inget nytt sparas
    else { toast('Kunde inte spara – inget ändrades. ' + (err && err.message || ''), null); return; }
  }
  current.opId = null; // kortet kan inte spara en gång till
  cooldown = { key: parsed.key, until: now + 2500 };
  toast(dupe ? 'Redan sparat.' : text, dupe ? null : group);
  closeAll();
  // N07: mätningen slutar när sparningen är klar OCH bekräftelsen har ritats (två bildrutor efter visning).
  if (!dupe && timing && timing.t0 != null) {
    const painted = await nextFrame();
    const ms = Math.round(performance.now() - timing.t0);
    const entry = { ms, method: timing.method, known: timing.path === 'known', path: timing.path, painted, at: Date.now() };
    try { await commit({ timing: entry }); } catch (_) { /* mätpunkt går förlorad, registreringen är redan sparad */ }
  }
});

// Lägg till ny förpackning
function saveNew(q) {
  if (!current || saving) return;
  const group = uid(), bestBefore = $('#best-before').value || null, { parsed, product } = current;
  const events = Array.from({ length: sel.qty }, () => newEvent({ group, type: 'add', itemId: uid(),
    data: { key: parsed.key, place: sel.place, level: q.level ?? null, amount: q.amount ?? null, unit: q.unit ?? null, bestBefore } }));
  const label = q.level != null ? q.level + ' %' : `${q.amount} ${q.unit}`;
  return finish(events, `${pname(parsed.key) === parsed.key ? product.name : pname(parsed.key)}: ${sel.qty} st NY, ${label}, ${C.PLACE_LABEL[sel.place]}`, group, { learn: true });
}

// Ändra befintlig förpackning
function saveEdit(itemId, q) {
  if (!current || saving) return;
  const group = uid(), it = sel.home.find(i => i.id === itemId);
  if (!it) return;
  const data = q.level === 0 ? { level: 0, amount: null } : { level: q.level ?? null, amount: q.amount ?? null, unit: q.unit ?? null };
  const label = q.level === 0 ? 'SLUT' : q.level != null ? q.level + ' %' : `${q.amount} ${q.unit}`;
  return finish([newEvent({ group, type: 'update', itemId: it.id, data })], `${current.product.name} i ${C.PLACE_LABEL[it.place]}: ändrad från ${levelText(it)} till ${label}`, group);
}

// SLUT i "Lägg till ny" (P1-02): bara vald plats, annars fråga.
function slutNew(forcePlace) {
  if (!current || saving) return;
  const place = forcePlace || sel.place, { parsed, product } = current;
  const plan = C.planSlut(inventory(), parsed.key, place, sel.qty);
  const group = uid();
  if (plan.available === 0) {
    const others = Object.entries(plan.elsewhere);
    if (others.length) {
      const [op, n] = others[0];
      $('#slut-text').textContent = `Ingen ${product.name} i ${C.PLACE_LABEL[place].toLowerCase()}. ${n} st finns i ${C.PLACE_LABEL[op].toLowerCase()}.`;
      $('#slut-other').textContent = `Ta från ${C.PLACE_LABEL[op].toLowerCase()}`;
      $('#slut-other').onclick = () => { if (saving) return; $('#slut-box').hidden = true; slutNew(op); };
      $('#slut-note').onclick = () => { if (saving) return; $('#slut-box').hidden = true; finish([newEvent({ group, type: 'out', itemId: null, data: { key: parsed.key } })], `${product.name}: noterad som slut`, group); };
      $('#slut-box').hidden = false; $('#slut-other').focus();
      return;
    }
    return finish([newEvent({ group, type: 'out', itemId: null, data: { key: parsed.key } })], `${product.name}: fanns inte i lagret, noterad som slut`, group);
  }
  const events = plan.take.map(id => newEvent({ group, type: 'update', itemId: id, data: { level: 0, amount: null } }));
  const short = plan.requested > plan.available ? ` (bara ${plan.available} av ${plan.requested} fanns)` : '';
  const left = plan.available - plan.take.length;
  return finish(events, `${product.name}: ${plan.take.length} st slut i ${C.PLACE_LABEL[place].toLowerCase()}${short}${left ? `, ${left} kvar där` : ''}`, group);
}

// ---------- Meddelande och ångra (P1-01) ----------
let toastTimer, toastGroup = null;
function toast(text, group) {
  toastGroup = group || null;
  $('#toast-text').textContent = text; $('#toast-undo').hidden = !toastGroup; $('#toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; toastGroup = null; }, 10000);
}
$('#toast-undo').onclick = async () => {
  const g = toastGroup; $('#toast').hidden = true; toastGroup = null;
  if (g) await undoGroup(g);
};
async function undoGroup(group) {
  await loadAll();
  const targets = C.undoTargets(S.events, group);
  if (!targets.length) { status('Det fanns inget kvar att ångra.'); return; }
  try {
    await commit({ events: targets.map(t => newEvent({ type: 'undo', target: t.id })), lastSave: null });
  } catch (err) { toast('Kunde inte ångra: ' + err.message, null); return; }
  cooldown = { key: null, until: 0 };
  toast('Ångrat.', null);
  refreshView();
}
async function undoLatest() {
  await loadAll();
  const e = C.lastUndoable(S.events, S.undoFloor);
  if (!e) return;
  if (e.group) return undoGroup(e.group);
  try { await commit({ events: [newEvent({ type: 'undo', target: e.id })], lastSave: null }); } catch (err) { toast('Kunde inte ångra: ' + err.message, null); }
  refreshView();
}

// ---------- Lager (P2-02) ----------
$('#stock-filter').oninput = renderStock;
function emptyFilter(box, f, inputSel, render) {
  box.innerHTML = `<p class="muted">Inga träffar på ”${esc(f)}”.</p><button type="button" class="clear">Rensa filter</button>`;
  box.querySelector('.clear').onclick = () => { $(inputSel).value = ''; render(); $(inputSel).focus(); };
}
function renderStock(focus) {
  const raw = $('#stock-filter').value.trim(), f = raw.toLowerCase(), now = Date.now();
  const inv = inventory();
  let total = 0;
  const html = C.PLACES.map(place => {
    const items = inv.filter(i => i.place === place).map(i => ({ ...i, p: S.products[i.key] || { name: i.key } }))
      .filter(i => !f || i.p.name.toLowerCase().includes(f)).sort((a, b) => a.p.name.localeCompare(b.p.name, 'sv') || a.createdAt - b.createdAt);
    total += items.length;
    if (!items.length) return f ? '' : `<h2>${C.PLACE_LABEL[place]}</h2><p class="muted">Tomt.</p>`;
    return `<h2>${C.PLACE_LABEL[place]} <span class="muted">(${items.length})</span></h2>` + items.map(i => {
      const flags = C.itemFlags(i, now);
      return `<div class="item" data-id="${esc(i.id)}">
        <div><strong>${esc(i.p.name)}</strong> ${i.amount != null ? `<span class="muted">${esc(i.amount + ' ' + i.unit)}</span>` : ''}
          ${i.bestBefore ? `<span class="muted">bf ${esc(i.bestBefore)}</span>` : ''}
          ${flags.map(fl => `<span class="tag warn-tag">${fl}</span>`).join('')}</div>
        <div class="mini" role="group" aria-label="Nivå för ${esc(i.p.name)}">${C.LEVELS.map(l => `<button data-l="${l}" class="${i.level === l ? 'on' : ''}" aria-pressed="${i.level === l}">${l === 0 ? 'SLUT' : l + ' %'}</button>`).join('')}
          <button data-ok="1" aria-label="Bekräfta att saldot stämmer">✓</button></div></div>`;
    }).join('');
  }).join('');
  const box = $('#stock-list');
  if (f && !total) return emptyFilter(box, raw, '#stock-filter', renderStock);
  box.innerHTML = html;
  box.querySelectorAll('.item').forEach(el => {
    el.querySelectorAll('button').forEach(b => b.onclick = async () => {
      if (el.dataset.busy) return; // N06: ett tryck i taget per förpackning
      el.dataset.busy = '1';
      const data = b.dataset.ok ? {} : { level: Number(b.dataset.l), amount: null };
      const group = uid();
      try { await commit({ events: [newEvent({ group, type: 'update', itemId: el.dataset.id, data })] }); }
      catch (err) { delete el.dataset.busy; toast('Kunde inte spara: ' + err.message, null); return; }
      renderStock({ id: el.dataset.id, l: b.dataset.l, ok: b.dataset.ok });
      toast(b.dataset.ok ? 'Saldot bekräftat' : (Number(b.dataset.l) === 0 ? 'Markerad som slut' : 'Nivån ändrad'), group);
    });
  });
  if (focus && focus.id) {
    const sel2 = focus.ok ? `[data-id="${CSS.escape(focus.id)}"] button[data-ok]` : `[data-id="${CSS.escape(focus.id)}"] button[data-l="${focus.l}"]`;
    const target = box.querySelector(sel2) || $('#stock-filter');
    target.focus();
  }
}

// ---------- Register (V10, P2-01) ----------
$('#reg-filter').oninput = renderRegister;
function renderRegister() {
  const raw = $('#reg-filter').value.trim(), f = raw.toLowerCase();
  const list = Object.values(S.products).filter(p => !f || p.name.toLowerCase().includes(f) || p.key.includes(f)).sort((a, b) => a.name.localeCompare(b.name, 'sv'));
  const box = $('#reg-list');
  if (f && !list.length) return emptyFilter(box, raw, '#reg-filter', renderRegister);
  box.innerHTML = list.length ? list.map(p => `<div class="item reg" data-k="${esc(p.key)}">
    <label class="label" for="n-${esc(p.key)}">Namn</label><input id="n-${esc(p.key)}" value="${esc(p.name)}" data-f="name">
    <label class="label" for="s-${esc(p.key)}">Storlek</label><input id="s-${esc(p.key)}" value="${esc(p.size)}" data-f="size" class="short">
    <p class="error" hidden>Namnet får inte vara tomt.</p>
    <div class="muted small">${esc(p.key)} · ${p.source === 'off' ? 'Open Food Facts' : 'egen'}${p.lastPlace ? ' · ' + C.PLACE_LABEL[p.lastPlace] : ''}</div></div>`).join('')
    : '<p class="muted">Registret är tomt. Skanna en vara för att börja.</p>';
  box.querySelectorAll('input').forEach(inp => inp.onchange = async () => {
    const item = inp.closest('.item'), p = S.products[item.dataset.k], err = item.querySelector('.error');
    let v = inp.value.trim();
    if (inp.dataset.f === 'name') {
      v = C.cleanName(inp.value);
      if (!v) { err.hidden = false; inp.setAttribute('aria-invalid', 'true'); inp.value = p.name; inp.focus(); return; }
    }
    err.hidden = true; inp.removeAttribute('aria-invalid');
    // N01: bara det ändrade fältet skrivs; övriga fält läses från databasen i samma transaktion.
    try { await commit({ patches: [{ key: p.key, set: { [inp.dataset.f]: v, confirmed: true } }] }); toast('Sparat', null); }
    catch (e) { toast('Kunde inte spara: ' + e.message, null); }
  });
}

// ---------- Mer: svarstid, backup, historik ----------
function renderSettings() {
  // N07: V20 räknas bara på kameraskanning av känd vara. Övriga mätningar redovisas separat.
  const v = C.v20Stats(S.timings);
  $('#timing').textContent = (v.n ? `V20: median ${(v.median / 1000).toFixed(1)} s, 95:e percentil ${(v.p95 / 1000).toFixed(1)} s, över ${v.n} kameraskanningar av kända varor `
      + `(från bildrutan med koden till sparat och bekräftat). Mål: median högst 3,0 s.` : 'V20: inga kameraskanningar av kända varor ännu.')
    + (v.excluded ? ` ${v.excluded} andra mätningar (manuell kod, ny vara eller Open Food Facts-uppslag) ingår inte.` : '')
    + ' Tiden innan koden når appen (kamerastart, sikte) mäts inte här.';
  $('#restore-btn').hidden = !S.hasBackup;
  if (S.backupInfo) $('#restore-btn').textContent = `Återställ reservdata (${S.backupInfo.label})`;
  if (!S.hasBackup) $('#restore-confirm').hidden = true;
  const mg = S.migration, lost = mg ? mg.productsSkipped + mg.eventsSkipped + mg.duplicateIds + mg.notes.length : 0;
  $('#migration-note').hidden = !lost && !(mg && mg.productsRepaired);
  if (mg) $('#migration-note').textContent = `Uppgraderingen från den äldre versionen flyttade ${mg.products} varor och ${mg.events} händelser. `
    + `Överhoppat: ${mg.productsSkipped} varor, ${mg.eventsSkipped} händelser, ${mg.duplicateIds} dubbla id${mg.notes.length ? ' (' + mg.notes.join('; ') + ')' : ''}. `
    + `${mg.productsRepaired ? mg.productsRepaired + ' varor saknade namn och fick ett tillfälligt. ' : ''}Originaldatan finns kvar orörd i appens lagring.`;
  const undone = new Set(S.events.filter(e => e.type === 'undo').map(e => e.target));
  const groups = []; const seen = new Set();
  for (let i = S.events.length - 1; i >= 0 && groups.length < 25; i--) {
    const e = S.events[i]; if (e.type === 'undo') continue;
    const g = e.group || e.id; if (seen.has(g)) continue; seen.add(g);
    const n = S.events.filter(x => (x.group || x.id) === g && x.type !== 'undo').length;
    const key = e.data && e.data.key || (C.buildInventory(S.events.slice(0, i)).find(x => x.id === e.itemId) || {}).key;
    const what = e.type === 'add' ? 'In' : e.type === 'out' || (e.data && e.data.level === 0) ? 'Slut' : 'Ändrad';
    groups.push(`<div class="hist ${undone.has(e.id) ? 'undone' : ''}">${new Date(e.at).toLocaleString('sv-SE')} · ${what} · ${esc(pname(key || ''))} ${n > 1 ? '×' + n : ''}</div>`);
  }
  const canUndo = !!C.lastUndoable(S.events, S.undoFloor);
  $('#history').innerHTML = (canUndo ? '<button id="undo-hist">Ångra senaste</button>' : '') + (groups.join('') || '<p class="muted">Ingen historik.</p>');
  const u = $('#undo-hist'); if (u) u.onclick = undoLatest;
}

function exportData() {
  return { app: 'koket-002', version: 1, exportedAt: new Date().toISOString(), products: S.products,
    events: S.events.map(({ seq, ...e }) => e), placeStats: S.placeStats, timings: S.timings };
}
$('#export').onclick = async () => {
  await loadAll();
  const data = exportData();
  const name = `koket-lager-${new Date().toLocaleDateString('sv-SE')}.json`;
  const file = new File([JSON.stringify(data, null, 1)], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

// ---------- Import (P0-02, P1-06, N04) och återställning (N02) ----------
$('#import-btn').onclick = () => { clearPendingImport(); $('#import').click(); };
let pendingImport = null;
// N04: en bekräftelse gäller bara den fil som just valts. Varje nytt filval nollställer den först.
function clearPendingImport() { pendingImport = null; $('#import-confirm').hidden = true; }
$('#import').onchange = async e => {
  clearPendingImport();
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  let d;
  try { d = JSON.parse(await f.text()); } catch (err) { return toast('Importen avbröts: filen är inte giltig JSON. Inget ändrades.', null); }
  const v = C.validateBackup(d);
  if (!v.ok) { return toast(`Importen avbröts: ${v.errors[0]}${v.errors.length > 1 ? ` (+${v.errors.length - 1} fel till)` : ''} Inget ändrades.`, null); }
  pendingImport = d;
  $('#import-text').textContent = `Filen innehåller ${v.summary.products} varor, ${v.summary.events} händelser och ${v.summary.items} förpackningar i lager. Ersätta appens data? Nuvarande data sparas som reserv.`;
  $('#import-confirm').hidden = false; $('#import-yes').focus();
};
$('#import-no').onclick = () => { clearPendingImport(); $('#import-btn').focus(); };
$('#import-yes').onclick = async () => {
  const d = pendingImport; clearPendingImport();
  if (!d) return;
  try { await replaceAll(d); }
  catch (err) { await loadAll(); refreshView(); return toast('Importen misslyckades och avbröts. Inget ändrades. (' + (err && err.message || err) + ')', null); }
  toast('Importen klar.', null); // ingen Ångra-knapp: använd "Återställ reservdata"
  refreshView();
};
// N02: återställning är ett BYTE. Nuvarande data (inklusive registreringar efter importen) sparas som ny
// reserv i samma transaktion, så ett andra tryck byter tillbaka. Användaren ser först vad som påverkas.
$('#restore-btn').onclick = async () => {
  await loadAll();
  if (!S.backupInfo) return;
  const later = S.baseCount == null ? null : Math.max(0, S.events.length - S.baseCount);
  const inv = inventory().length;
  $('#restore-text').textContent = `Reservdatan (${S.backupInfo.label}) har ${S.backupInfo.products} varor och ${S.backupInfo.items} förpackningar. `
    + `Appen har nu ${Object.keys(S.products).length} varor och ${inv} förpackningar`
    + (later ? `, varav ${later} registreringar gjorda efter ${S.backupInfo.label.replace(/^före /, '')}` : '') + '. '
    + 'Nuvarande data raderas inte: den blir ny reserv och kan bytas tillbaka med samma knapp.';
  $('#restore-confirm').hidden = false; $('#restore-yes').focus();
};
$('#restore-no').onclick = () => { $('#restore-confirm').hidden = true; $('#restore-btn').focus(); };
let restoring = false;
$('#restore-yes').onclick = async () => {
  if (restoring) return; restoring = true; $('#restore-confirm').hidden = true;
  try { await swapBackup('före återställning ' + new Date().toLocaleString('sv-SE')); toast('Reservdatan är återställd. Föregående data finns kvar som reserv.', null); }
  catch (err) { toast('Kunde inte återställa – inget ändrades. ' + err.message, null); }
  finally { restoring = false; }
  refreshView();
};

const snapshot = (P, E, M, cb) => {
  const old = {};
  P.getAll().onsuccess = ev => { old.products = ev.target.result;
    E.getAll().onsuccess = ev2 => { old.events = ev2.target.result;
      M.get('placeStats').onsuccess = ev3 => { old.placeStats = ev3.target.result || {};
        M.get('timings').onsuccess = ev4 => { old.timings = ev4.target.result || []; cb(old); }; }; }; };
};
// Skriver ett helt dataset (produkter som lista eller objekt, händelser) i given transaktion.
function writeAll(P, E, M, data) {
  P.clear(); E.clear();
  (Array.isArray(data.products) ? data.products : Object.values(data.products)).forEach(p => P.put(p));
  data.events.forEach((x, i) => E.add({ ...x, seq: x.seq ?? i }));
  M.put(data.placeStats || {}, 'placeStats'); M.put(data.timings || [], 'timings');
  M.delete('lastSave'); M.put(Date.now(), 'undoFloor'); M.put(data.events.length, 'baseCount');
}
// Byter all data i EN transaktion. Avbryts den skrivs inget. Föregående data sparas i 'backup'.
async function replaceAll(d) {
  const tx = db.transaction(['products', 'events', 'meta', 'backup'], 'readwrite');
  const P = tx.objectStore('products'), E = tx.objectStore('events'), M = tx.objectStore('meta'), B = tx.objectStore('backup');
  const step = fn => (...a) => { try { fn(...a); } catch (err) { try { tx.abort(); } catch (_) {} } };
  snapshot(P, E, M, step(old => {
    B.put({ savedAt: Date.now(), label: 'före import ' + new Date().toLocaleString('sv-SE'), ...old }, 'previous');
    writeAll(P, E, M, d);
  }));
  await done(tx);
  await loadAll();
  // Återläsning: kontrollera att innehållet blev exakt det som importerades.
  const same = Object.keys(S.products).length === Object.keys(d.products).length && S.events.length === d.events.length
    && d.events.every(x => S.events.some(y => y.id === x.id));
  if (!same) { await swapBackup(null); throw new Error('återläsningen stämde inte, föregående data återställd'); }
  channel && channel.postMessage({ type: 'changed' });
}
// Byter nuvarande data mot reserven i EN transaktion. label = etikett för den data som blir ny reserv;
// null = ingen ny reserv (används bara när en import misslyckats vid återläsning).
async function swapBackup(label) {
  const tx = db.transaction(['products', 'events', 'meta', 'backup'], 'readwrite');
  const P = tx.objectStore('products'), E = tx.objectStore('events'), M = tx.objectStore('meta'), B = tx.objectStore('backup');
  let expect = null;
  const step = fn => (...a) => { try { fn(...a); } catch (err) { try { tx.abort(); } catch (_) {} } };
  B.get('previous').onsuccess = step(ev => {
    const b = ev.target.result;
    if (!b) { tx.abort(); return; }
    snapshot(P, E, M, step(cur => {
      if (label) B.put({ savedAt: Date.now(), label, ...cur }, 'previous'); else B.delete('previous');
      writeAll(P, E, M, b);
      expect = { products: b.products.length, events: b.events.length };
    }));
  });
  await done(tx);
  await loadAll();
  if (expect && (Object.keys(S.products).length !== expect.products || S.events.length !== expect.events)) throw new Error('återläsningen stämde inte');
  channel && channel.postMessage({ type: 'changed' });
}

// ---------- Start ----------
(async () => {
  $('#build').textContent = BUILD;
  if (!hasDetector) {
    document.body.classList.add('no-scan');
    status('Kameraskanning finns inte i den här webbläsaren. Skriv streckkoden ovan, eller öppna appen i Chrome på Android.');
  } else status('Tryck Starta kamera eller skriv streckkoden.');
  try { db = await openDb(); await loadAll(); }
  catch (err) { status('Lagringen kunde inte öppnas: ' + err.message); return; }
  const mg = S.migration;
  if (mg && mg.productsSkipped + mg.eventsSkipped + mg.duplicateIds + mg.notes.length > 0)
    status('Obs: uppgraderingen från den äldre versionen hoppade över skadade poster. Se Mer → Säkerhetskopia. Originaldatan finns kvar.');
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  if ('serviceWorker' in navigator && !window.__KOKET_TEST) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.__koket = { S, loadAll, BUILD };
  document.documentElement.dataset.ready = '1'; // signal för tester: databasen är öppnad och läst
})();
