// KÖKET-002 – gränssnitt. All data lagras lokalt i IndexedDB.
// Version 2B-test: rättningar enligt granskningsrapport 07 (P0-01 … P2-02).
// 2026-12-18.3-test: rättningar enligt omgranskning 09 (N01–N08, MIG-01, flöde punkt 6).
// 2026-12-18.4-test: rättningar enligt omgranskning 11 (N09–N17). Se "Lagringsregler" nedan.
import * as C from './core.js';

// N17: miljön avgörs av sökvägen och styr databas, rubrik och bygg-id. Samma kod i test och produktion.
export const ENV = location.pathname.includes('/test/') ? 'test' : 'prod';
export const BUILD = '2026-12-20.13' + (ENV === 'test' ? '-test' : '');

// ---------- Lagring ----------
// Lagringsregler (P0-01, N01, N09, N10):
//  1. Varje post lagras för sig. Händelser läggs bara till (add), skrivs aldrig över.
//  2. ALLA kontroller som en ändring bygger på görs i SAMMA skrivtransaktion som ändringen.
//     Inget kontrolleras i efterhand utanför transaktionen och inget återställs automatiskt i efterhand.
//  3. meta.generation räknas upp vid varje massbyte (import, återställning, förnyad uppgradering).
//     En vy/ett kort som byggts på en äldre generation får inte skriva (StaleError) – det laddas om.
//  4. meta.rev räknas upp vid varje skrivning. Import och återställning bekräftas mot det rev som
//     användaren såg; har något sparats sedan dess avbryts bytet (inget skrivs, användaren får välja igen).
//  5. En ändring av en förpackning kräver att förpackningen finns i aktuellt lager inne i transaktionen.
//  6. Bekräftelse visas först när transaktionen är klar (durability 'strict').
const DB_NAME = ENV === 'test' ? 'koket-002-test' : 'koket-002';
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
      meta.put(1, 'generation'); meta.put(0, 'rev');
      if (old === 1) {
        // Migrering från version 1 (allt i 'kv'). 'kv' läses men skrivs aldrig (orörd reserv).
        // N11: datan rensas med EXAKT samma regler som import (C.sanitizeDataset → validateBackup).
        // Allt som tas bort räknas och beskrivs i meta 'migrationReport' och visas för användaren.
        const raw = {}, kv = tx.objectStore('kv');
        ['products', 'events', 'placeStats', 'timings', 'v1WrittenAt'].forEach(k => { kv.get(k).onsuccess = e => { raw[k] = e.target.result; }; });
        kv.get('lastSave').onsuccess = () => { // sist i kön: alla värden är lästa
          let out;
          try { out = C.sanitizeDataset(raw); }
          catch (err) { out = { data: { products: {}, events: [], placeStats: {}, timings: [] }, report: { products: 0, productsSkipped: 0, productsRepaired: 0, events: 0, eventsSkipped: 0, duplicateIds: 0, notes: ['fel: ' + (err && err.message || err)] } }; }
          Object.values(out.data.products).forEach(p => products.put(p));
          out.data.events.forEach(x => events.add(x));
          meta.put(out.data.placeStats, 'placeStats'); meta.put(out.data.timings, 'timings');
          meta.put({ at: Date.now(), ...out.report }, 'migrationReport');
          meta.put(raw.v1WrittenAt || 0, 'v1SyncedAt'); meta.put(out.data.events.length, 'baseCount');
        };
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
const STRICT = { durability: 'strict' };
// Fel som betyder att åtgärden inte får genomföras eftersom läget har ändrats (inget har skrivits).
class ConflictError extends Error { constructor(kind, msg) { super(msg); this.kind = kind; } }

const S = { products: {}, events: [], placeStats: {}, timings: [], lastSave: null, undoFloor: 0, hasBackup: false, backupInfo: null,
  baseCount: null, migration: null, generation: 0, rev: 0 };
async function loadAll() {
  const tx = db.transaction(['products', 'events', 'meta', 'backup']);
  const M = tx.objectStore('meta');
  const [prods, evs, stats, tim, last, floor, bk, base, mig, gen, rev] = await Promise.all([
    req(tx.objectStore('products').getAll()), req(tx.objectStore('events').getAll()),
    req(M.get('placeStats')), req(M.get('timings')), req(M.get('lastSave')), req(M.get('undoFloor')),
    req(tx.objectStore('backup').get('previous')), req(M.get('baseCount')), req(M.get('migrationReport')),
    req(M.get('generation')), req(M.get('rev')),
  ]);
  S.products = Object.fromEntries(prods.map(p => [p.key, p]));
  S.events = C.sortEvents(evs);
  S.placeStats = stats || {}; S.timings = tim || []; S.lastSave = last || null; S.undoFloor = floor || 0;
  S.hasBackup = bk != null;
  S.backupInfo = bk ? { label: bk.label || 'före senaste import', savedAt: bk.savedAt, products: (bk.products || []).length, items: C.buildInventory(C.sortEvents(bk.events || [])).length } : null;
  S.baseCount = base ?? null; S.migration = mig || null; S.generation = gen || 0; S.rev = rev || 0;
}

let seqCounter = 0;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const newEvent = (e) => ({ id: uid(), at: Date.now(), seq: ++seqCounter, ...e });

// En åtgärd = en transaktion. events: nya händelser; patches: produktändringar (N01);
// stat: {category, place}; lastSave: dubbelskyddets tidsstämpel; timing: mätpost (N07);
// gen: den generation vyn/kortet byggdes på (krävs för all ändring av lagerdata, N09/N10).
// Patch: { key, set: {fält}, create: {post om den saknas} }. Utan create måste posten finnas.
async function commit({ events = [], patches = [], stat = null, lastSave, timing, gen } = {}) {
  const data = events.length || patches.length;
  if (data && gen == null) throw new Error('internt fel: generation saknas');
  const tx = db.transaction(['products', 'events', 'meta'], 'readwrite', STRICT);
  const M = tx.objectStore('meta'), P = tx.objectStore('products'), E = tx.objectStore('events');
  let conflict = null;
  const stop = c => { if (!conflict) conflict = c; try { tx.abort(); } catch (_) {} };
  const guard = fn => ev => { if (conflict) return; try { fn(ev); } catch (err) { stop(new ConflictError('error', err.message)); } };
  M.get('generation').onsuccess = guard(ev => {
    if (data && (ev.target.result || 0) !== gen) return stop(new ConflictError('stale', 'Lagret har bytts ut (import eller återställning) sedan vyn öppnades.'));
    const write = guard(ev2 => {
      if (ev2) { // regel 5: målen måste finnas i aktuellt lager / aktuell historik
        const all = ev2.target.result, inv = new Set(C.buildInventory(C.sortEvents(all)).map(i => i.id)), ids = new Set(all.map(e => e.id));
        for (const e of events) {
          if ((e.type === 'update' || e.type === 'remove') && !inv.has(e.itemId)) return stop(new ConflictError('target', 'Förpackningen finns inte längre (ändrad i en annan flik).'));
          if (e.type === 'undo' && !ids.has(e.target)) return stop(new ConflictError('target', 'Det som skulle ångras finns inte längre.'));
        }
      }
      events.forEach(e => E.add(e)); // add: ett id kan aldrig skrivas över (N06)
      patches.forEach(({ key, set = {}, create = null }) => {
        P.get(key).onsuccess = guard(pe => {
          const cur = pe.target.result;
          if (cur) P.put({ ...cur, ...set, key, rev: (cur.rev || 0) + 1 });
          else if (create) P.put({ ...create, ...set, key, rev: 1 });
          else stop(new ConflictError('target', 'Varan finns inte längre i registret.'));
        });
      });
      if (stat && stat.category) M.get('placeStats').onsuccess = guard(e3 => M.put(C.recordPlaceChoice(e3.target.result || {}, stat.category, stat.place), 'placeStats'));
      if (lastSave !== undefined) M.put(lastSave, 'lastSave');
      if (timing != null) M.get('timings').onsuccess = guard(e4 => { const t = e4.target.result || []; t.push(timing); M.put(t.slice(-200), 'timings'); });
      M.get('rev').onsuccess = guard(e5 => M.put((e5.target.result || 0) + 1, 'rev'));
    });
    if (events.some(e => e.type !== 'add' && e.type !== 'out')) E.getAll().onsuccess = write; else write(null);
  });
  try { await done(tx); }
  catch (err) { if (conflict) throw conflict; throw err; }
  await loadAll();
  channel && channel.postMessage({ type: 'changed' });
}
// Fel som betyder att exakt samma händelser redan är sparade (dubbel aktivering, N06).
const alreadySaved = err => err && err.name === 'ConstraintError';
const conflictText = err => err instanceof ConflictError && err.kind !== 'error' ? `Inte sparat: ${err.message} Inget ändrades – skanna eller öppna igen.` : null;

// Andra flikar uppdateras när något sparas.
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('koket-002:' + DB_NAME) : null;
// N23: meddelanden som kommer innan databasen är öppnad ignoreras; starten läser ändå allt efter öppning.
if (channel) channel.onmessage = async () => { if (!db) return; await loadAll(); closeIfStale(); refreshView(); };
// N10: ett öppet kort vars lager har bytts ut i en annan flik stängs (skrivningen skulle ändå avvisas).
function closeIfStale() {
  if (current && current.gen != null && current.gen !== S.generation && !saving) { closeAll(); status('Lagret byttes ut i en annan flik (import eller återställning). Kortet stängdes utan att något sparades – skanna igen.'); }
  if (toastGroup && toastGen !== S.generation) { toastGroup = null; $('#toast-undo').hidden = true; } // N19
}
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
  if (currentView === 'recipes' && window.__recipes) window.__recipes.render(); // recipes.js är en egen modul
}

// ---------- Kamera (P1-07) ----------
const video = $('#video');
let stream = null, detector = null, scanning = false, busy = false, cooldown = { key: null, until: 0 };
// V20: 'redo' = skannern väntar på en kod (kamera startad eller föregående kort stängt). Antal avkodningsförsök
// och tid sedan redo sparas, men appen kan inte veta när en kod faktiskt kom in i bild (se renderSettings).
let ready = { at: null, attempts: 0 };
const markReady = () => { ready = { at: performance.now(), attempts: 0 }; };
const hasDetector = 'BarcodeDetector' in window;

$('#cam-toggle').onclick = () => (stream ? stopCamera() : startCamera());
async function startCamera() {
  try {
    detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    video.srcObject = stream; await video.play();
    $('#cam-toggle').textContent = 'Stäng kamera'; $('#camera-box').classList.add('on');
    scanning = true; markReady(); status('Rikta kameran mot streckkoden.'); loop();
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
      if (ready.at == null) markReady();
      ready.attempts++;
      const codes = await detector.detect(video);
      const raw = codes.map(c => c.rawValue).find(v => C.parseCode(v).ok);
      if (raw) {
        const key = C.parseCode(raw).key;
        if (!(cooldown.key === key && Date.now() < cooldown.until)) {
          handleCode(raw, { t0: tFrame, method: 'camera', attempts: ready.attempts, readyAt: ready.at });
          ready = { at: null, attempts: 0 };
        }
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
async function handleCode(raw, { t0, method, attempts, readyAt }) {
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
      try { await commit({ patches: [{ key: parsed.key, create: r.product }], gen: S.generation }); } catch (e) { /* sparas vid registrering */ }
      product = S.products[parsed.key] || r.product;
    }
    else if (r.error) status(`Open Food Facts svarade inte (${r.error}). Lägg till varan själv.`);
  }
  const timing = { t0, method, attempts, readyAt };
  if (!product) return openNewProduct(parsed, { ...timing, path: 'new' });
  openCard(parsed, product, { ...timing, path });
}

function compact(sel) { $('#camera-box').classList.add('compact'); $('#manual-code').value = ''; $(sel).scrollIntoView({ block: 'start', behavior: 'instant' }); }

// ---------- Okänd vara (V09, P2-01) ----------
function openNewProduct(parsed, timing) {
  current = { parsed, timing, gen: S.generation };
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
  try { await commit({ patches: [{ key, set, create: { key } }], gen: current.gen }); }
  catch (err) { status(conflictText(err) || 'Kunde inte spara varan: ' + err.message); if (err instanceof ConflictError) closeAll(); return; }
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
let sel = { place: 'skafferi', qty: 1, mode: 'new', dupOk: true, home: [] };
let saving = false;
function locked(fn) {
  return async (...a) => {
    if (saving) return;
    saving = true; $('#card').setAttribute('aria-busy', 'true');
    try { return await fn(...a); } finally { saving = false; $('#card').removeAttribute('aria-busy'); }
  };
}
function openCard(parsed, product, timing) {
  current = { parsed, product, timing, opId: uid(), gen: S.generation };
  const home = sortPacks(inventory().filter(i => i.key === parsed.key));
  const dup = C.isProbableDuplicate(S.lastSave, parsed.key, Date.now());
  // mode: 'edit' = ändra befintlig (standard när varan finns hemma), 'new' = lägg till ny. Lägena utesluter varandra.
  sel = { place: C.suggestPlace(product, S.placeStats), qty: 1, mode: home.length ? 'edit' : 'new', dupOk: !dup, home };
  $('#new-product').hidden = true; $('#card').hidden = false;
  $('#p-name').textContent = product.name;
  $('#p-meta').textContent = [product.brand, product.size, parsed.internal ? 'butikskod' : parsed.code].filter(Boolean).join(' · ');
  $('#p-source').textContent = product.source === 'off' ? (product.confirmed ? 'Open Food Facts' : 'Open Food Facts – ej bekräftad') : 'Eget register';
  // N13: finns ingen förpackning kvar erbjuds bara "lägg till ny" (eller Avbryt).
  $('#dup-box').hidden = !dup;
  $('#dup-text').textContent = home.length ? 'Samma vara sparades nyss. Är det en förpackning till?' : 'Samma vara sparades nyss, och inget finns kvar hemma. Lägga till en ny förpackning?';
  $('#dup-yes').textContent = home.length ? 'Ja, en förpackning till' : 'Ja, lägg till ny';
  $('#dup-no').hidden = !home.length;
  $('#more').open = false; $('#amount').value = ''; $('#best-before').value = ''; $('#amount-error').hidden = true;
  $('#edit-more').open = false; $('#edit-amount').value = ''; $('#edit-amount-error').hidden = true;
  $('#slut-box').hidden = true;
  status(''); renderCard(); compact('#card');
}
// N16: stabil ordning och identifierare per förpackning (nummer på kortet + kort id + när den lades in).
const sortPacks = list => [...list].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
const shortId = id => '#' + String(id).replace(/[^0-9a-z]/gi, '').slice(-4).toLowerCase();
const when = t => new Date(t).toLocaleString('sv-SE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const packText = (i, n) => `Förpackning ${n + 1}: ${C.PLACE_LABEL[i.place]} · ${levelText(i)}${i.bestBefore ? ' · bf ' + i.bestBefore : ''} · inlagd ${when(i.createdAt)} (${shortId(i.id)})`;
function renderCard() {
  const { home } = sel, hasHome = home.length > 0, edit = sel.mode === 'edit' && hasHome;
  // Dok 11 punkt 7: efter "Lägg till ny" visas inga ändringsknappar för befintliga förpackningar, och tvärtom.
  $('#edit-box').hidden = !sel.dupOk || !edit;
  $('#new-box').hidden = !sel.dupOk || edit;
  $('#open-new').hidden = !edit;
  $('#back-edit').hidden = edit || !hasHome;
  $('#new-h').hidden = !hasHome;
  $('#edit-rows').innerHTML = home.map((i, n) => `<div class="edit-row" data-id="${esc(i.id)}">
      <span class="what" id="pk-${n}">${esc(packText(i, n))}</span>
      <div class="levels" role="group" aria-labelledby="pk-${n}">${C.LEVELS.map(l => `<button type="button" data-l="${l}" class="${i.level === l && i.amount == null ? 'on' : ''}"
        aria-label="${esc(packText(i, n))}: ändra till ${l === 0 ? 'slut' : l + ' %'}">${l === 0 ? 'SLUT' : l + ' %'}</button>`).join('')}</div></div>`).join('');
  $('#edit-rows').querySelectorAll('.edit-row').forEach(row => row.querySelectorAll('button').forEach(b =>
    b.onclick = () => saveEdit(row.dataset.id, { level: Number(b.dataset.l), amount: null })));
  $('#edit-pack').innerHTML = home.map((i, n) => `<option value="${esc(i.id)}">${esc(packText(i, n))}</option>`).join('');
  $('#edit-pack-row').hidden = home.length < 2;
  renderPlace(); $('#qty').textContent = sel.qty;
  $('#level-label').textContent = hasHome ? 'Ny förpackning – hur mycket finns kvar? (sparar direkt)' : 'Hur mycket finns kvar? (sparar direkt)';
}
$('#open-new').onclick = () => { sel.mode = 'new'; renderCard(); $('#place-buttons button.on')?.focus(); };
$('#back-edit').onclick = () => { sel.mode = 'edit'; $('#slut-box').hidden = true; renderCard(); $('#edit-rows button')?.focus(); };
$('#dup-yes').onclick = () => { sel.dupOk = true; sel.mode = 'new'; $('#dup-box').hidden = true; renderCard(); $('#place-buttons button.on')?.focus(); };
$('#dup-no').onclick = () => { if (!sel.home.length) return; sel.dupOk = true; sel.mode = 'edit'; $('#dup-box').hidden = true; renderCard(); $('#edit-rows button')?.focus(); };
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
function closeAll() { $('#camera-box').classList.remove('compact'); $('#card').hidden = true; $('#new-product').hidden = true; current = null; busy = false; if (stream) { markReady(); status('Rikta kameran mot streckkoden.'); } }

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
  const { parsed, product, timing, opId, gen } = current;
  const now = Date.now();
  events.forEach((e, i) => { e.id = `${opId}:${i}`; });
  const set = learn ? { lastPlace: sel.place, confirmed: true } : { confirmed: true };
  let dupe = false;
  try {
    await commit({ events, patches: [{ key: parsed.key, set, create: product }], stat: learn ? { category: product.category, place: sel.place } : null,
      lastSave: { key: parsed.key, at: now }, gen });
  } catch (err) {
    if (alreadySaved(err)) dupe = true; // exakt denna åtgärd finns redan – inget nytt sparas
    else if (conflictText(err)) { toast(conflictText(err), null); closeAll(); return; } // N09/N10: kortet är inaktuellt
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
    if (timing.method === 'camera' && timing.readyAt != null) { entry.attempts = timing.attempts; entry.readyMs = Math.max(ms, Math.round(performance.now() - timing.readyAt)); }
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
  const n = sel.home.indexOf(it);
  return finish([newEvent({ group, type: 'update', itemId: it.id, data })], `${current.product.name}, förpackning ${n + 1} (${shortId(it.id)}) i ${C.PLACE_LABEL[it.place]}: ändrad från ${levelText(it)} till ${label}`, group);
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
// N19: Ångra-knappen är bunden till den generation som åtgärden sparades i. Har lagret bytts ut
// (import/återställning) avvisas ångringen i skrivtransaktionen och knappen döljs.
let toastTimer, toastGroup = null, toastGen = null;
function toast(text, group) {
  toastGroup = group || null; toastGen = S.generation;
  $('#toast-text').textContent = text; $('#toast-undo').hidden = !toastGroup; $('#toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; toastGroup = null; }, 10000);
}
$('#toast-undo').onclick = async () => {
  const g = toastGroup, gen = toastGen; $('#toast').hidden = true; toastGroup = null;
  if (g) await undoGroup(g, gen);
};
async function undoGroup(group, gen) {
  await loadAll();
  if (gen != null && gen !== S.generation) { toast('Inte ångrat: lagret har bytts ut (import eller återställning) sedan åtgärden sparades. Inget ändrades.', null); refreshView(); return; }
  const targets = C.undoTargets(S.events, group);
  if (!targets.length) { status('Det fanns inget kvar att ångra.'); return; }
  try {
    await commit({ events: targets.map(t => newEvent({ type: 'undo', target: t.id })), lastSave: null, gen: gen ?? S.generation });
  } catch (err) {
    await loadAll(); refreshView();
    if (err instanceof ConflictError && err.kind === 'stale') return toast('Inte ångrat: lagret har bytts ut (import eller återställning) sedan åtgärden sparades. Inget ändrades.', null);
    return toast('Kunde inte ångra: ' + err.message, null);
  }
  cooldown = { key: null, until: 0 };
  toast('Ångrat.', null);
  refreshView();
}
async function undoLatest() {
  await loadAll();
  const e = C.lastUndoable(S.events, S.undoFloor);
  if (!e) return;
  if (e.group) return undoGroup(e.group);
  try { await commit({ events: [newEvent({ type: 'undo', target: e.id })], lastSave: null, gen: S.generation }); } catch (err) { toast('Kunde inte ångra: ' + err.message, null); }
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
  const inv = inventory(), gen = S.generation;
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
          <button data-ok="1" class="ok-btn" aria-label="Saldot stämmer – markera som kontrollerat i dag">✓ Stämmer</button></div></div>`;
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
      try { await commit({ events: [newEvent({ group, type: 'update', itemId: el.dataset.id, data })], gen }); }
      catch (err) { delete el.dataset.busy; toast(conflictText(err) || 'Kunde inte spara: ' + err.message, null); await loadAll(); renderStock(); return; }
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
  const gen = S.generation;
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
    try { await commit({ patches: [{ key: item.dataset.k, set: { [inp.dataset.f]: v, confirmed: true } }], gen }); toast('Sparat', null); }
    catch (e) { toast(conflictText(e) || 'Kunde inte spara: ' + e.message, null); await loadAll(); renderRegister(); }
  });
}

// ---------- Mer: svarstid, backup, historik ----------
function renderSettings() {
  // N07: V20 räknas bara på kameraskanning av känd vara. Övriga mätningar redovisas separat.
  const v = C.v20Stats(S.timings), sec = ms => (ms / 1000).toFixed(1).replace('.', ',') + ' s';
  // Dok 11 punkt 8: intern mätning och faktisk användartid hålls isär.
  $('#timing').textContent = (v.n ? `Intern mätning (appen): median ${sec(v.median)}, 95:e percentil ${sec(v.p95)} över ${v.n} kameraskanningar av kända varor, `
      + `från bildrutan där koden avkodades till sparat och ritat kvitto.` : 'Intern mätning (appen): inga kameraskanningar av kända varor ännu.')
    + (v.readyN ? ` Från "redo att skanna" till kvitto (inkl. siktning och ${v.attemptsMedian != null ? 'i median ' + v.attemptsMedian : 'alla'} avkodningsförsök, en övre gräns): median ${sec(v.readyMedian)}, 95:e percentil ${sec(v.readyP95)}.` : '')
    + (v.excluded ? ` ${v.excluded} andra mätningar (manuell kod, ny vara, Open Food Facts-uppslag eller ej ritat kvitto) ingår inte.` : '')
    + ' Faktisk användartid (från att koden syns till att kvittot syns) kräver extern mätning på telefonen och är inte verifierad. Mål V20: median högst 3,0 s.';
  $('#restore-btn').hidden = !S.hasBackup;
  if (S.backupInfo) $('#restore-btn').textContent = `Återställ reservdata (${S.backupInfo.label})`;
  if (!S.hasBackup) $('#restore-confirm').hidden = true;
  const mg = S.migration;
  $('#migration-note').hidden = !C.reportHasIssues(mg);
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

// N14: exportformat 1 med tillägg timingDetails (se core.js exportPayload). Exporten kontrolleras mot samma
// validering som import innan den lämnas ut, så att en fil som inte kan återläsas aldrig skapas tyst.
function exportData() {
  return C.exportPayload(S, new Date().toISOString());
}
$('#export').onclick = async () => {
  await loadAll();
  const data = exportData();
  const chk = C.validateBackup(data);
  if (!chk.ok) status('Varning: exporten klarar inte appens egen kontroll (' + chk.errors[0] + '). Filen skapas ändå, så att inget går förlorat.');
  const name = `koket-lager-${new Date().toLocaleDateString('sv-SE')}.json`;
  const file = new File([JSON.stringify(data, null, 1)], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

// ---------- Import (P0-02, P1-06, N04, N12) och återställning (N02, N09) ----------
$('#import-btn').onclick = () => { clearPendingImport(); $('#import').click(); };
let pendingImport = null, importSeq = 0;
// N04/N12: en bekräftelse gäller bara den fil som valdes SIST. Varje filval får ett löpnummer; svar från
// en äldre läsning (som blir klar efter ett nyare val) kastas.
function clearPendingImport() { pendingImport = null; $('#import-confirm').hidden = true; }
$('#import').onchange = async e => {
  const my = ++importSeq;
  clearPendingImport();
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  let text;
  try { text = await f.text(); } catch (err) { if (my === importSeq) toast('Importen avbröts: filen kunde inte läsas. Inget ändrades.', null); return; }
  if (my !== importSeq) return; // ett nyare filval har gjorts
  let d;
  try { d = JSON.parse(text); } catch (err) { return toast('Importen avbröts: filen är inte giltig JSON. Inget ändrades.', null); }
  if (d && d.kind === 'tillagg') return offerAddition(d); // tilläggsfil vald med Importera: lägg till i stället för att ersätta
  const v = C.validateBackup(d);
  if (!v.ok) { return toast(`Importen avbröts: ${v.errors[0]}${v.errors.length > 1 ? ` (+${v.errors.length - 1} fel till)` : ''} Inget ändrades.`, null); }
  await loadAll();
  if (my !== importSeq) return;
  // Regel 4: bekräftelsen gäller det läge användaren ser nu (rev). Ändras något innan Ersätt, avbryts bytet.
  pendingImport = { d, rev: S.rev, seq: my };
  $('#import-text').textContent = `Filen innehåller ${v.summary.products} varor, ${v.summary.events} händelser och ${v.summary.items} förpackningar i lager. `
    + `Ersätta appens data (${Object.keys(S.products).length} varor, ${inventory().length} förpackningar)? Nuvarande data sparas som reserv.`;
  $('#import-confirm').hidden = false; $('#import-yes').focus();
};
$('#import-no').onclick = () => { clearPendingImport(); $('#import-btn').focus(); };
$('#import-yes').onclick = async () => {
  const pi = pendingImport; clearPendingImport();
  if (!pi || pi.seq !== importSeq) return;
  try { await replaceAll(pi.d, pi.rev); }
  catch (err) {
    await loadAll(); refreshView();
    if (err instanceof ConflictError && err.kind === 'changed') return toast('Importen avbröts: något sparades efter att du valde filen. Inget ändrades – välj filen igen.', null);
    return toast('Importen misslyckades och avbröts. Inget ändrades. (' + (err && err.message || err) + ')', null);
  }
  toast('Importen klar.', null); // ingen Ångra-knapp: använd "Återställ reservdata"
  refreshView();
};
// ---------- Lägg till från fil (2026-12-20.5): bara nya händelser, en transaktion via commit ----------
let pendingAdd = null;
$('#add-btn').onclick = () => { pendingAdd = null; $('#add-confirm').hidden = true; $('#add-file').click(); };
$('#add-file').onchange = async e => {
  pendingAdd = null; $('#add-confirm').hidden = true;
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  let d;
  try { d = JSON.parse(await f.text()); } catch (err) { return toast('Filen kunde inte läsas som JSON. Inget ändrades.', null); }
  return offerAddition(d);
};
// Tilläggsfil vald via "Lägg till från fil" eller (av misstag) via "Importera": samma bekräftelse.
async function offerAddition(d) {
  pendingAdd = null; $('#add-confirm').hidden = true;
  await loadAll();
  const r = C.prepareAddition(d, S.products);
  if (!r.ok) return toast(`Inte tillagt: ${r.errors[0]}${r.errors.length > 1 ? ` (+${r.errors.length - 1} fel till)` : ''} Inget ändrades.`, null);
  if (S.events.some(x => x.id === r.events[0].id)) return toast(`”${r.label}” är redan tillagd. Inget ändrades.`, null);
  pendingAdd = { r, gen: S.generation };
  $('#add-text').textContent = `${r.label}: ${r.events.length} förpackningar`
    + (r.newProducts.length ? `, varav ${r.newProducts.length} nya varor i registret` : '')
    + (r.existing ? ` (${r.existing} förpackningar av varor du redan har)` : '') + '. Inget befintligt ändras.';
  $('#add-confirm').hidden = false; $('#add-yes').focus();
  $('#add-confirm').scrollIntoView({ block: 'center' });
}
$('#add-no').onclick = () => { pendingAdd = null; $('#add-confirm').hidden = true; $('#add-btn').focus(); };
$('#add-yes').onclick = async () => {
  const pa = pendingAdd; pendingAdd = null; $('#add-confirm').hidden = true;
  if (!pa) return;
  const patches = pa.r.newProducts.map(p => ({ key: p.key, create: p }));
  try { await commit({ events: pa.r.events, patches, gen: pa.gen }); }
  catch (err) {
    await loadAll(); refreshView();
    if (alreadySaved(err)) return toast(`”${pa.r.label}” är redan tillagd. Inget ändrades.`, null);
    return toast(conflictText(err) || 'Kunde inte lägga till – inget ändrades. ' + (err && err.message || err), null);
  }
  toast(`${pa.r.events.length} förpackningar lades till.`, null);
  refreshView();
};

// N02: återställning är ett BYTE. Nuvarande data (inklusive registreringar efter importen) sparas som ny
// reserv i samma transaktion, så ett andra tryck byter tillbaka. Användaren ser först vad som påverkas.
let pendingRestore = null;
$('#restore-btn').onclick = async () => {
  await loadAll();
  if (!S.backupInfo) return;
  const later = S.baseCount == null ? null : Math.max(0, S.events.length - S.baseCount);
  const inv = inventory().length;
  pendingRestore = { rev: S.rev };
  $('#restore-text').textContent = `Reservdatan (${S.backupInfo.label}) har ${S.backupInfo.products} varor och ${S.backupInfo.items} förpackningar. `
    + `Appen har nu ${Object.keys(S.products).length} varor och ${inv} förpackningar`
    + (later ? `, varav ${later} registreringar gjorda efter ${S.backupInfo.label.replace(/^före /, '')}` : '') + '. '
    + 'Nuvarande data raderas inte: den blir ny reserv och kan bytas tillbaka med samma knapp.';
  $('#restore-confirm').hidden = false; $('#restore-yes').focus();
};
$('#restore-no').onclick = () => { pendingRestore = null; $('#restore-confirm').hidden = true; $('#restore-btn').focus(); };
$('#restore-yes').onclick = async () => {
  const pr = pendingRestore; pendingRestore = null; $('#restore-confirm').hidden = true;
  if (!pr) return;
  try { await swapBackup('före återställning ' + new Date().toLocaleString('sv-SE'), pr.rev); toast('Reservdatan är återställd. Föregående data finns kvar som reserv.', null); }
  catch (err) {
    await loadAll();
    toast(err instanceof ConflictError && err.kind === 'changed' ? 'Återställningen avbröts: något sparades under tiden. Inget ändrades – försök igen.' : 'Kunde inte återställa – inget ändrades. ' + err.message, null);
  }
  refreshView();
};

const snapshot = (P, E, M, cb) => {
  const old = {};
  P.getAll().onsuccess = ev => { old.products = ev.target.result;
    E.getAll().onsuccess = ev2 => { old.events = ev2.target.result;
      M.get('placeStats').onsuccess = ev3 => { old.placeStats = ev3.target.result || {};
        M.get('timings').onsuccess = ev4 => { old.timings = ev4.target.result || []; cb(old); }; }; }; };
};
// Skriver ett helt dataset i given transaktion och räknar upp generationen (regel 3).
// Därefter läses allt tillbaka I SAMMA transaktion och jämförs (N09: ingen kontroll i efterhand).
function writeAll(tx, P, E, M, data, stop, then) {
  const prods = Array.isArray(data.products) ? data.products : Object.values(data.products);
  const evs = data.events.map((x, i) => ({ ...x, seq: x.seq ?? i }));
  P.clear(); E.clear();
  prods.forEach(p => P.put(p));
  evs.forEach(x => E.add(x));
  M.put(data.placeStats || {}, 'placeStats'); M.put(data.timings || [], 'timings');
  M.delete('lastSave'); M.put(Date.now(), 'undoFloor'); M.put(evs.length, 'baseCount');
  M.get('generation').onsuccess = g => M.put((g.target.result || 0) + 1, 'generation');
  M.get('rev').onsuccess = r => M.put((r.target.result || 0) + 1, 'rev');
  P.getAll().onsuccess = pa => E.getAllKeys().onsuccess = ek => {
    const keys = new Set(ek.target.result);
    const ok = pa.target.result.length === prods.length && keys.size === evs.length && evs.every(x => keys.has(x.id));
    if (!ok) return stop(new ConflictError('error', 'återläsningen stämde inte'));
    then && then();
  };
}
// Gemensam ram: läs rev och kontrollera mot det användaren bekräftade, kör body, avbryt allt vid fel.
async function bulk(expectRev, body) {
  const tx = db.transaction(['products', 'events', 'meta', 'backup'], 'readwrite', STRICT);
  const P = tx.objectStore('products'), E = tx.objectStore('events'), M = tx.objectStore('meta'), B = tx.objectStore('backup');
  let conflict = null;
  const stop = c => { if (!conflict) conflict = c; try { tx.abort(); } catch (_) {} };
  const step = fn => (...a) => { if (conflict) return; try { fn(...a); } catch (err) { stop(new ConflictError('error', err.message)); } };
  M.get('rev').onsuccess = step(ev => {
    if (expectRev != null && (ev.target.result || 0) !== expectRev) return stop(new ConflictError('changed', 'läget ändrades'));
    body({ tx, P, E, M, B, stop, step });
  });
  try { await done(tx); } catch (err) { if (conflict) throw conflict; throw err; }
  await loadAll();
  channel && channel.postMessage({ type: 'changed' });
}
// Byter all data mot en importerad fil. Föregående data sparas i 'backup'.
function replaceAll(d, expectRev) {
  const data = { ...d, timings: C.importTimings(d) };
  return bulk(expectRev, ({ tx, P, E, M, B, stop, step }) => snapshot(P, E, M, step(old => {
    B.put({ savedAt: Date.now(), label: 'före import ' + new Date().toLocaleString('sv-SE'), ...old }, 'previous');
    writeAll(tx, P, E, M, data, stop);
  })));
}
// Byter nuvarande data mot reserven. Nuvarande data blir ny reserv med etiketten label.
function swapBackup(label, expectRev) {
  return bulk(expectRev, ({ tx, P, E, M, B, stop, step }) => {
    B.get('previous').onsuccess = step(ev => {
      const b = ev.target.result;
      if (!b) return stop(new ConflictError('error', 'ingen reserv finns'));
      snapshot(P, E, M, step(cur => {
        B.put({ savedAt: Date.now(), label, ...cur }, 'previous');
        writeAll(tx, P, E, M, b, stop);
      }));
    });
  });
}
// Förnyad uppgradering (återgångskedjan): har ett återgångsbygge skrivit i 'kv' efter senaste
// synkronisering tas den datan in, rensad med samma regler som migreringen. Nuvarande v2-data blir reserv.
async function resyncFromV1IfNewer() {
  const tx0 = db.transaction(['kv', 'meta']);
  const [written, synced] = await Promise.all([req(tx0.objectStore('kv').get('v1WrittenAt')), req(tx0.objectStore('meta').get('v1SyncedAt'))]);
  if (!written || written <= (synced || 0)) return false;
  let report = null;
  const tx = db.transaction(['products', 'events', 'meta', 'backup', 'kv'], 'readwrite', STRICT);
  const P = tx.objectStore('products'), E = tx.objectStore('events'), M = tx.objectStore('meta'), B = tx.objectStore('backup'), K = tx.objectStore('kv');
  let conflict = null;
  const stop = c => { if (!conflict) conflict = c; try { tx.abort(); } catch (_) {} };
  const raw = {};
  ['products', 'events', 'placeStats', 'timings', 'v1WrittenAt'].forEach(k => { K.get(k).onsuccess = e => { raw[k] = e.target.result; }; });
  K.get('lastSave').onsuccess = () => {
    try {
      const out = C.sanitizeDataset(raw); report = out.report;
      snapshot(P, E, M, cur => {
        B.put({ savedAt: Date.now(), label: 'före förnyad uppgradering ' + new Date().toLocaleString('sv-SE'), ...cur }, 'previous');
        writeAll(tx, P, E, M, out.data, stop);
        M.put({ at: Date.now(), resync: true, ...out.report }, 'migrationReport');
        M.put(raw.v1WrittenAt, 'v1SyncedAt');
      });
    } catch (err) { stop(new ConflictError('error', err.message)); }
  };
  try { await done(tx); } catch (err) { status('Data från den äldre versionen kunde inte tas in: ' + (conflict || err).message + '. Inget ändrades.'); return false; }
  await loadAll();
  status('Data från den äldre versionen (återgång) är nyare och har tagits in. Föregående data finns som reserv under Mer.'
    + (C.reportHasIssues(report) ? ' Obs: skadade poster hoppades över – se Mer.' : ''));
  return true;
}

// ---------- Start ----------
(async () => {
  $('#build').textContent = BUILD;
  // N17: miljömärkning från samma kod. Testversionen märks TEST; produktion har ingen märkning.
  document.title = ENV === 'test' ? 'Köket TEST – Virtuellt kök' : 'Köket – Virtuellt kök';
  if (ENV === 'test') $('#env-badge').hidden = false; else $('#env-badge').remove();
  if (!hasDetector) {
    document.body.classList.add('no-scan');
    status('Kameraskanning finns inte i den här webbläsaren. Skriv streckkoden ovan, eller öppna appen i Chrome på Android.');
  } else status('Tryck Starta kamera eller skriv streckkoden.');
  try { db = await openDb(); await loadAll(); }
  catch (err) { status('Lagringen kunde inte öppnas: ' + err.message); return; }
  const resynced = await resyncFromV1IfNewer();
  const mg = S.migration;
  if (!resynced && C.reportHasIssues(mg))
    status('Obs: uppgraderingen från den äldre versionen hoppade över eller rättade skadade poster. Se Mer → Säkerhetskopia. Originaldatan finns kvar.');
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  if ('serviceWorker' in navigator && !window.__KOKET_TEST) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.__koket = { S, loadAll, BUILD };
  document.documentElement.dataset.ready = '1'; // signal för tester: databasen är öppnad och läst
})();
