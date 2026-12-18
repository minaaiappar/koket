// KÖKET-002 – gränssnitt. All data lagras lokalt i IndexedDB.
// Version 2B-test: rättningar enligt granskningsrapport 07 (P0-01 … P2-02).
import * as C from './core.js';

export const BUILD = '2026-12-18.2-test';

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
        // Migrering från version 1 (allt i 'kv'). 'kv' lämnas orörd som reserv.
        const kv = tx.objectStore('kv');
        kv.get('products').onsuccess = e => Object.values(e.target.result || {}).forEach(p => p && p.key && products.put(p));
        kv.get('events').onsuccess = e => (e.target.result || []).forEach((x, i) => x && x.id && events.put({ ...x, seq: i }));
        kv.get('placeStats').onsuccess = e => meta.put(e.target.result || {}, 'placeStats');
        kv.get('timings').onsuccess = e => meta.put(e.target.result || [], 'timings');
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

const S = { products: {}, events: [], placeStats: {}, timings: [], lastSave: null, undoFloor: 0, hasBackup: false };
async function loadAll() {
  const tx = db.transaction(['products', 'events', 'meta', 'backup']);
  const [prods, evs, stats, tim, last, floor, bk] = await Promise.all([
    req(tx.objectStore('products').getAll()), req(tx.objectStore('events').getAll()),
    req(tx.objectStore('meta').get('placeStats')), req(tx.objectStore('meta').get('timings')),
    req(tx.objectStore('meta').get('lastSave')), req(tx.objectStore('meta').get('undoFloor')),
    req(tx.objectStore('backup').getKey('previous')),
  ]);
  S.products = Object.fromEntries(prods.map(p => [p.key, p]));
  S.events = C.sortEvents(evs);
  S.placeStats = stats || {}; S.timings = tim || []; S.lastSave = last || null; S.undoFloor = floor || 0; S.hasBackup = bk != null;
}

let seqCounter = 0;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const newEvent = (e) => ({ id: uid(), at: Date.now(), seq: ++seqCounter, ...e });

// En åtgärd = en transaktion. events: nya händelser; products: produktposter att spara;
// stat: {category, place} att räkna upp; lastSave: dubbelskyddets tidsstämpel.
async function commit({ events = [], products = [], stat = null, lastSave, timing } = {}) {
  const tx = db.transaction(['products', 'events', 'meta'], 'readwrite');
  const meta = tx.objectStore('meta');
  try {
    events.forEach(e => tx.objectStore('events').add(e)); // add: ett id kan aldrig skrivas över
    products.forEach(p => tx.objectStore('products').put(p));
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
      const codes = await detector.detect(video);
      const raw = codes.map(c => c.rawValue).find(v => C.parseCode(v).ok);
      if (raw) {
        const key = C.parseCode(raw).key;
        if (!(cooldown.key === key && Date.now() < cooldown.until)) handleCode(raw, performance.now());
      }
    } catch (e) { /* enstaka bildrutor kan misslyckas */ }
  }
  setTimeout(loop, 120);
}
document.addEventListener('visibilitychange', () => { if (document.hidden && stream) stopCamera(); });
$('#manual-form').onsubmit = e => { e.preventDefault(); const v = $('#manual-code').value.trim(); if (v) handleCode(v, performance.now()); };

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

let current = null; // { parsed, product, t0 }
async function handleCode(raw, t0) {
  const parsed = C.parseCode(raw);
  if (!parsed.ok) { status('Ogiltig streckkod: ' + raw); return; }
  busy = true; navigator.vibrate && navigator.vibrate(40);
  await loadAll(); // alltid färskt läge (andra flikar)
  let product = S.products[parsed.key];
  if (!product && !parsed.internal) {
    status('Söker i Open Food Facts …');
    const r = await lookupOFF(parsed.key);
    if (r.product) { product = r.product; try { await commit({ products: [product] }); } catch (e) { /* sparas vid registrering */ } }
    else if (r.error) status(`Open Food Facts svarade inte (${r.error}). Lägg till varan själv.`);
  }
  if (!product) return openNewProduct(parsed, t0);
  openCard(parsed, product, t0);
}

function compact(sel) { $('#camera-box').classList.add('compact'); $('#manual-code').value = ''; $(sel).scrollIntoView({ block: 'start', behavior: 'instant' }); }

// ---------- Okänd vara (V09, P2-01) ----------
function openNewProduct(parsed, t0) {
  current = { parsed, t0 };
  $('#card').hidden = true; $('#new-product').hidden = false;
  $('#np-code').textContent = parsed.internal ? `Butikskod ${parsed.code} (vikt/pris i koden)` : `EAN ${parsed.code} finns inte i registret eller Open Food Facts.`;
  $('#new-product').reset(); $('#np-error').hidden = true; compact('#new-product'); $('#np-name').focus();
}
$('#np-cancel').onclick = closeAll;
$('#new-product').onsubmit = async e => {
  e.preventDefault();
  const name = C.cleanName($('#np-name').value);
  if (!name) { $('#np-error').hidden = false; $('#np-name').setAttribute('aria-invalid', 'true'); $('#np-name').focus(); return; }
  $('#np-name').removeAttribute('aria-invalid');
  const cat = 'local:' + $('#np-cat').value;
  const product = { key: current.parsed.key, name, brand: $('#np-brand').value.trim(), size: $('#np-size').value.trim(), categories: [cat], category: cat, source: 'egen', confirmed: true };
  try { await commit({ products: [product] }); } catch (err) { status('Kunde inte spara varan: ' + err.message); return; }
  openCard(current.parsed, S.products[product.key], null); // ny vara räknas inte i svarstiden
};

// ---------- Registreringskort ----------
// mode: 'new' = lägg till förpackning, 'edit' = ändra befintlig, null = val krävs (P1-03)
let sel = { place: 'skafferi', qty: 1, mode: 'new', editId: null, dupOk: true };
function openCard(parsed, product, t0) {
  current = { parsed, product, t0 };
  const home = inventory().filter(i => i.key === parsed.key);
  const dup = C.isProbableDuplicate(S.lastSave, parsed.key, Date.now());
  sel = { place: C.suggestPlace(product, S.placeStats), qty: 1, mode: home.length ? null : 'new', editId: home.length === 1 ? home[0].id : null, dupOk: !dup, home };
  $('#new-product').hidden = true; $('#card').hidden = false;
  $('#p-name').textContent = product.name;
  $('#p-meta').textContent = [product.brand, product.size, parsed.internal ? 'butikskod' : parsed.code].filter(Boolean).join(' · ');
  $('#p-source').textContent = product.source === 'off' ? (product.confirmed ? 'Open Food Facts' : 'Open Food Facts – ej bekräftad') : 'Eget register';
  $('#dup-box').hidden = !dup;
  $('#more').open = false; $('#amount').value = ''; $('#best-before').value = ''; $('#amount-error').hidden = true;
  $('#slut-box').hidden = true;
  status(''); renderCard(); compact('#card');
}
function renderCard() {
  const { home } = sel;
  $('#home-box').hidden = !home.length || !sel.dupOk;
  document.querySelectorAll('#mode-seg button').forEach(b => { const on = b.dataset.mode === sel.mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  $('#existing-list').innerHTML = home.map(i => `<label class="pack ${sel.mode === 'edit' ? '' : 'static'}">
      ${sel.mode === 'edit' ? `<input type="radio" name="pack" value="${esc(i.id)}" ${i.id === sel.editId ? 'checked' : ''}>` : ''}
      <span>${C.PLACE_LABEL[i.place]} · ${esc(levelText(i))}${i.bestBefore ? ' · bf ' + esc(i.bestBefore) : ''}</span></label>`).join('');
  $('#existing-list').querySelectorAll('input').forEach(r => r.onchange = () => { sel.editId = r.value; renderCard(); });
  $('#place-block').hidden = sel.mode === 'edit';
  renderPlace(); $('#qty').textContent = sel.qty;
  const ready = sel.dupOk && sel.mode && !(sel.mode === 'edit' && !sel.editId);
  document.querySelectorAll('#level-buttons button, #save-amount').forEach(b => { b.disabled = !ready; });
  $('#level-label').textContent = !sel.dupOk ? 'Svara på frågan ovan först.' : !sel.mode ? 'Välj först: ändra befintlig eller lägg till ny.'
    : sel.mode === 'edit' ? 'Ny nivå för vald förpackning (sparar direkt)' : 'Hur mycket finns kvar? (sparar direkt)';
}
document.querySelectorAll('#mode-seg button').forEach(b => b.onclick = () => { sel.mode = b.dataset.mode; $('#slut-box').hidden = true; renderCard(); });
$('#dup-yes').onclick = () => { sel.dupOk = true; sel.mode = 'new'; $('#dup-box').hidden = true; renderCard(); };
$('#dup-no').onclick = () => { sel.dupOk = true; sel.mode = 'edit'; $('#dup-box').hidden = true; renderCard(); };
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
  if (sel.mode === 'edit') return saveEdit({ level: null, amount: r.value, unit: $('#unit').value });
  saveNew({ level: null, amount: r.value, unit: $('#unit').value });
};
$('#cancel-card').onclick = closeAll;
function closeAll() { $('#camera-box').classList.remove('compact'); $('#card').hidden = true; $('#new-product').hidden = true; current = null; busy = false; if (stream) status('Rikta kameran mot streckkoden.'); }

function onLevel(level) {
  if (sel.mode === 'edit') return saveEdit({ level, amount: null });
  if (level === 0) return slutNew();
  saveNew({ level });
}

async function finish(cmt, text, group, { learn } = {}) {
  const { parsed, product, t0 } = current;
  const now = Date.now();
  const prod = learn ? { ...product, lastPlace: sel.place, confirmed: true } : { ...product, confirmed: true };
  try {
    await commit({ ...cmt, products: [prod], stat: learn ? { category: product.category, place: sel.place } : null,
      lastSave: { key: parsed.key, at: now }, timing: t0 != null ? Math.round(performance.now() - t0) : null });
  } catch (err) { toast('Kunde inte spara – inget ändrades. ' + (err && err.message || ''), null); return; }
  cooldown = { key: parsed.key, until: now + 2500 };
  toast(text, group);
  closeAll();
}

// Lägg till ny förpackning
function saveNew(q) {
  const group = uid(), bestBefore = $('#best-before').value || null, { parsed, product } = current;
  const events = Array.from({ length: sel.qty }, () => newEvent({ group, type: 'add', itemId: uid(),
    data: { key: parsed.key, place: sel.place, level: q.level ?? null, amount: q.amount ?? null, unit: q.unit ?? null, bestBefore } }));
  const label = q.level != null ? q.level + ' %' : `${q.amount} ${q.unit}`;
  finish({ events }, `${product.name}: ${sel.qty} st, ${label}, ${C.PLACE_LABEL[sel.place]}`, group, { learn: true });
}

// Ändra befintlig förpackning (P1-03)
function saveEdit(q) {
  const group = uid(), it = sel.home.find(i => i.id === sel.editId);
  if (!it) return;
  const data = q.level === 0 ? { level: 0, amount: null } : { level: q.level ?? null, amount: q.amount ?? null, unit: q.unit ?? null };
  const label = q.level === 0 ? 'SLUT' : q.level != null ? q.level + ' %' : `${q.amount} ${q.unit}`;
  finish({ events: [newEvent({ group, type: 'update', itemId: it.id, data })] }, `${current.product.name} i ${C.PLACE_LABEL[it.place]}: ändrad till ${label}`, group);
}

// SLUT i läget "lägg till ny" (P1-02): bara vald plats, annars fråga.
function slutNew(forcePlace) {
  const place = forcePlace || sel.place, { parsed, product } = current;
  const plan = C.planSlut(inventory(), parsed.key, place, sel.qty);
  const group = uid();
  if (plan.available === 0) {
    const others = Object.entries(plan.elsewhere);
    if (others.length) {
      const [op, n] = others[0];
      $('#slut-text').textContent = `Ingen ${product.name} i ${C.PLACE_LABEL[place].toLowerCase()}. ${n} st finns i ${C.PLACE_LABEL[op].toLowerCase()}.`;
      $('#slut-other').textContent = `Ta från ${C.PLACE_LABEL[op].toLowerCase()}`;
      $('#slut-other').onclick = () => { $('#slut-box').hidden = true; slutNew(op); };
      $('#slut-note').onclick = () => { $('#slut-box').hidden = true; finish({ events: [newEvent({ group, type: 'out', itemId: null, data: { key: parsed.key } })] }, `${product.name}: noterad som slut`, group); };
      $('#slut-box').hidden = false; $('#slut-other').focus();
      return;
    }
    return finish({ events: [newEvent({ group, type: 'out', itemId: null, data: { key: parsed.key } })] }, `${product.name}: fanns inte i lagret, noterad som slut`, group);
  }
  const events = plan.take.map(id => newEvent({ group, type: 'update', itemId: id, data: { level: 0, amount: null } }));
  const short = plan.requested > plan.available ? ` (bara ${plan.available} av ${plan.requested} fanns)` : '';
  const left = plan.available - plan.take.length;
  finish({ events }, `${product.name}: ${plan.take.length} st slut i ${C.PLACE_LABEL[place].toLowerCase()}${short}${left ? `, ${left} kvar där` : ''}`, group);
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
      const data = b.dataset.ok ? {} : { level: Number(b.dataset.l), amount: null };
      const group = uid();
      try { await commit({ events: [newEvent({ group, type: 'update', itemId: el.dataset.id, data })] }); }
      catch (err) { toast('Kunde inte spara: ' + err.message, null); return; }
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
    try { await commit({ products: [{ ...p, [inp.dataset.f]: v, confirmed: true }] }); toast('Sparat', null); }
    catch (e) { toast('Kunde inte spara: ' + e.message, null); }
  });
}

// ---------- Mer: svarstid, backup, historik ----------
function renderSettings() {
  const t = S.timings, m = C.median(t);
  const p95 = t.length ? [...t].sort((a, b) => a - b)[Math.min(t.length - 1, Math.ceil(0.95 * t.length) - 1)] : null;
  $('#timing').textContent = t.length ? `Median ${(m / 1000).toFixed(1)} s, 95:e percentil ${(p95 / 1000).toFixed(1)} s, över ${t.length} registreringar (från kod i bild till sparad). Mål: median högst 3,0 s.` : 'Inga mätningar ännu. Varje registrering av en känd vara mäts.';
  $('#restore-btn').hidden = !S.hasBackup;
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

// ---------- Import (P0-02, P1-06) ----------
$('#import-btn').onclick = () => $('#import').click();
let pendingImport = null;
$('#import').onchange = async e => {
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
$('#import-no').onclick = () => { pendingImport = null; $('#import-confirm').hidden = true; $('#import-btn').focus(); };
$('#import-yes').onclick = async () => {
  const d = pendingImport; pendingImport = null; $('#import-confirm').hidden = true;
  if (!d) return;
  try { await replaceAll(d); }
  catch (err) { await loadAll(); refreshView(); return toast('Importen misslyckades och avbröts. Inget ändrades. (' + (err && err.message || err) + ')', null); }
  toast('Importen klar.', null); // ingen Ångra-knapp: använd "Återställ data från före senaste import"
  refreshView();
};
$('#restore-btn').onclick = async () => {
  try { await restoreBackup(); toast('Data från före importen är återställd.', null); }
  catch (err) { toast('Kunde inte återställa: ' + err.message, null); }
  refreshView();
};

// Byter all data i EN transaktion. Avbryts den skrivs inget. Föregående data sparas i 'backup'.
async function replaceAll(d) {
  const tx = db.transaction(['products', 'events', 'meta', 'backup'], 'readwrite');
  const P = tx.objectStore('products'), E = tx.objectStore('events'), M = tx.objectStore('meta'), B = tx.objectStore('backup');
  const fail = err => { try { tx.abort(); } catch (_) {} };
  const step = fn => (...a) => { try { fn(...a); } catch (err) { fail(err); } };
  const old = {};
  P.getAll().onsuccess = step(ev => { old.products = ev.target.result;
    E.getAll().onsuccess = step(ev2 => { old.events = ev2.target.result;
      M.get('placeStats').onsuccess = step(ev3 => { old.placeStats = ev3.target.result || {};
        M.get('timings').onsuccess = step(ev4 => { old.timings = ev4.target.result || [];
          B.put({ savedAt: Date.now(), ...old }, 'previous');
          P.clear(); E.clear();
          Object.values(d.products).forEach(p => P.put(p));
          d.events.forEach((x, i) => E.add({ ...x, seq: i }));
          M.put(d.placeStats || {}, 'placeStats'); M.put(d.timings || [], 'timings');
          M.delete('lastSave'); M.put(Date.now(), 'undoFloor');
        });
      });
    });
  });
  await done(tx);
  await loadAll();
  // Återläsning: kontrollera att innehållet blev exakt det som importerades.
  const same = Object.keys(S.products).length === Object.keys(d.products).length && S.events.length === d.events.length
    && d.events.every(x => S.events.some(y => y.id === x.id));
  if (!same) { await restoreBackup(); throw new Error('återläsningen stämde inte, föregående data återställd'); }
  channel && channel.postMessage({ type: 'changed' });
}
async function restoreBackup() {
  const tx = db.transaction(['products', 'events', 'meta', 'backup'], 'readwrite');
  const P = tx.objectStore('products'), E = tx.objectStore('events'), M = tx.objectStore('meta');
  tx.objectStore('backup').get('previous').onsuccess = ev => {
    const b = ev.target.result;
    if (!b) { tx.abort(); return; }
    P.clear(); E.clear();
    b.products.forEach(p => P.put(p)); b.events.forEach(x => E.add(x));
    M.put(b.placeStats || {}, 'placeStats'); M.put(b.timings || [], 'timings'); M.delete('lastSave'); M.put(Date.now(), 'undoFloor');
  };
  await done(tx);
  await loadAll();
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
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  if ('serviceWorker' in navigator && !window.__KOKET_TEST) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.__koket = { S, loadAll, BUILD };
})();
