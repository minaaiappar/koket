// KÖKET-002 fas 2A – gränssnitt. All data lagras lokalt i IndexedDB.
import * as C from './core.js';

// ---------- Lagring ----------
const DB_NAME = 'koket-002', STORE = 'kv';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
let db;
async function kvGet(k, def) {
  return new Promise(res => { const t = db.transaction(STORE).objectStore(STORE).get(k); t.onsuccess = () => res(t.result ?? def); t.onerror = () => res(def); });
}
async function kvSet(k, v) {
  return new Promise((res, rej) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(v, k); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
}

const S = { products: {}, events: [], placeStats: {}, timings: [], lastSave: null };
const persist = () => Promise.all([kvSet('products', S.products), kvSet('events', S.events), kvSet('placeStats', S.placeStats), kvSet('timings', S.timings)]);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Navigering ----------
document.querySelectorAll('nav button').forEach(b => b.onclick = () => show(b.dataset.view));
function show(view) {
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  if (view === 'stock') renderStock();
  if (view === 'register') renderRegister();
  if (view === 'settings') renderSettings();
}

// ---------- Kamera och skanning ----------
const video = $('#video');
let stream = null, detector = null, scanning = false, busy = false, cooldown = { key: null, until: 0 };
const hasDetector = 'BarcodeDetector' in window;

$('#cam-toggle').onclick = () => (stream ? stopCamera() : startCamera());
async function startCamera() {
  if (!hasDetector) { status('Webbläsaren saknar streckkodsläsare. Använd Chrome på Android, eller skriv koden.'); return; }
  try {
    detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    video.srcObject = stream; await video.play();
    $('#cam-toggle').textContent = 'Stäng kamera'; $('#camera-box').classList.add('on');
    scanning = true; status('Rikta kameran mot streckkoden.'); loop();
  } catch (e) { status('Kameran kunde inte startas: ' + e.message); }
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
function status(t) { $('#scan-status').textContent = t; }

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
  let product = S.products[parsed.key];
  if (!product && !parsed.internal) {
    status('Söker i Open Food Facts …');
    const r = await lookupOFF(parsed.key);
    if (r.product) { product = r.product; S.products[product.key] = product; persist(); }
    else if (r.error) status(`Open Food Facts svarade inte (${r.error}). Lägg till varan själv.`);
  }
  if (!product) return openNewProduct(parsed, t0);
  openCard(parsed, product, t0);
}

function compact(sel) { $('#camera-box').classList.add('compact'); $('#manual-code').value = ''; $(sel).scrollIntoView({ block: 'start', behavior: 'instant' }); }

// ---------- Okänd vara (V09) ----------
function openNewProduct(parsed, t0) {
  current = { parsed, t0 };
  $('#card').hidden = true; $('#new-product').hidden = false;
  $('#np-code').textContent = parsed.internal ? `Butikskod ${parsed.code} (vikt/pris i koden)` : `EAN ${parsed.code} finns inte i registret eller Open Food Facts.`;
  $('#new-product').reset(); compact('#new-product'); $('#np-name').focus();
}
$('#np-cancel').onclick = closeAll;
$('#new-product').onsubmit = e => {
  e.preventDefault();
  const cat = 'local:' + $('#np-cat').value;
  const product = { key: current.parsed.key, name: $('#np-name').value.trim(), brand: $('#np-brand').value.trim(),
    size: $('#np-size').value.trim(), categories: [cat], category: cat, source: 'egen', confirmed: true };
  S.products[product.key] = product; persist();
  openCard(current.parsed, product, null); // ny vara räknas inte i svarstiden
};

// ---------- Registreringskort ----------
let sel = { place: 'skafferi', qty: 1 };
function openCard(parsed, product, t0) {
  current = { parsed, product, t0 };
  sel = { place: C.suggestPlace(product, S.placeStats), qty: 1 };
  $('#new-product').hidden = true; $('#card').hidden = false;
  $('#p-name').textContent = product.name;
  $('#p-meta').textContent = [product.brand, product.size, parsed.internal ? 'butikskod' : parsed.code].filter(Boolean).join(' · ');
  $('#p-source').textContent = product.source === 'off' && !product.confirmed ? 'Open Food Facts – ej bekräftad' : (product.source === 'off' ? 'Open Food Facts' : 'Eget register');
  $('#dup-warning').hidden = !C.isProbableDuplicate(S.lastSave, parsed.key, Date.now());
  $('#more').open = false; $('#amount').value = ''; $('#best-before').value = '';
  renderPlace(); $('#qty').textContent = sel.qty;
  status(''); compact('#card');
}
function renderPlace() {
  $('#place-buttons').innerHTML = C.PLACES.map(p => `<button type="button" data-p="${p}" class="${p === sel.place ? 'on' : ''}">${C.PLACE_LABEL[p]}</button>`).join('');
  $('#place-buttons').querySelectorAll('button').forEach(b => b.onclick = () => { sel.place = b.dataset.p; renderPlace(); });
}
$('#qty-minus').onclick = () => { sel.qty = Math.max(1, sel.qty - 1); $('#qty').textContent = sel.qty; };
$('#qty-plus').onclick = () => { sel.qty = Math.min(99, sel.qty + 1); $('#qty').textContent = sel.qty; };
$('#level-buttons').innerHTML = C.LEVELS.map(l => `<button type="button" data-l="${l}">${l === 0 ? 'SLUT' : l + ' %'}</button>`).join('');
$('#level-buttons').querySelectorAll('button').forEach(b => b.onclick = () => save({ level: Number(b.dataset.l) }));
$('#save-amount').onclick = () => {
  const a = parseInt($('#amount').value, 10);
  if (!(a > 0)) { $('#amount').focus(); return; }
  save({ level: null, amount: a, unit: $('#unit').value });
};
$('#cancel-card').onclick = closeAll;
function closeAll() { $('#camera-box').classList.remove('compact'); $('#card').hidden = true; $('#new-product').hidden = true; current = null; busy = false; status('Rikta kameran mot streckkoden.'); }

async function save(qty) {
  const { parsed, product, t0 } = current;
  const now = Date.now(), group = uid(), bestBefore = $('#best-before').value || null;
  let outNote = '';
  if (qty.level === 0) {
    // SLUT: tar förpackningar av varan oavsett plats – vald plats först, sedan lägst nivå, sedan äldst.
    const rank = i => (i.place === sel.place ? 0 : 1);
    const inv = C.buildInventory(S.events).filter(i => i.key === parsed.key)
      .sort((a, b) => rank(a) - rank(b) || (a.level ?? 100) - (b.level ?? 100) || a.createdAt - b.createdAt);
    const n = Math.min(sel.qty, inv.length);
    for (let i = 0; i < n; i++) S.events.push({ id: uid(), at: now, group, type: 'update', itemId: inv[i].id, data: { level: 0, amount: null } });
    if (!n) { S.events.push({ id: uid(), at: now, group, type: 'out', itemId: null, data: { key: parsed.key } }); outNote = 'fanns inte i lagret, noterad som slut'; }
    else outNote = `${n} förp. borttagen ur lagret` + (inv.length > n ? `, ${inv.length - n} kvar` : '');
  } else {
    for (let i = 0; i < sel.qty; i++)
      S.events.push({ id: uid(), at: now, group, type: 'add', itemId: uid(), data: { key: parsed.key, place: sel.place, level: qty.level, amount: qty.amount ?? null, unit: qty.unit ?? null, bestBefore } });
  }
  product.lastPlace = sel.place; product.confirmed = true;
  S.placeStats = C.recordPlaceChoice(S.placeStats, product.category, sel.place);
  S.lastSave = { key: parsed.key, at: now };
  await persist();
  if (t0 != null) { S.timings.push(Math.round(performance.now() - t0)); if (S.timings.length > 200) S.timings.shift(); kvSet('timings', S.timings); }
  cooldown = { key: parsed.key, until: now + 2500 };
  const label = qty.level === 0 ? 'SLUT' : qty.level != null ? qty.level + ' %' : `${qty.amount} ${qty.unit}`;
  toast(qty.level === 0 ? `${product.name}: SLUT – ${outNote}` : `${product.name}: ${sel.qty} st, ${label}, ${C.PLACE_LABEL[sel.place]}`);
  closeAll();
}

// ---------- Ångra (V15) ----------
let toastTimer;
function toast(text) {
  $('#toast-text').textContent = text; $('#toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 10000);
}
$('#toast-undo').onclick = async () => { await undoLatest(); $('#toast').hidden = true; };
async function undoLatest() {
  const e = C.lastUndoable(S.events);
  if (!e) return;
  const undone = new Set(S.events.filter(x => x.type === 'undo').map(x => x.target));
  const targets = e.group ? S.events.filter(x => x.group === e.group && x.type !== 'undo' && !undone.has(x.id)) : [e];
  const now = Date.now();
  targets.forEach(t => S.events.push({ id: uid(), at: now, type: 'undo', target: t.id }));
  S.lastSave = null; cooldown = { key: null, until: 0 };
  await persist();
  status('Senaste registreringen ångrades.');
  if ($('#view-settings').classList.contains('active')) renderSettings();
  if ($('#view-stock').classList.contains('active')) renderStock();
}

// ---------- Lager ----------
$('#stock-filter').oninput = renderStock;
function renderStock() {
  const f = $('#stock-filter').value.toLowerCase(), now = Date.now();
  const inv = C.buildInventory(S.events);
  const html = C.PLACES.map(place => {
    const items = inv.filter(i => i.place === place).map(i => ({ ...i, p: S.products[i.key] || { name: i.key } }))
      .filter(i => !f || i.p.name.toLowerCase().includes(f)).sort((a, b) => a.p.name.localeCompare(b.p.name, 'sv'));
    if (!items.length) return `<h2>${C.PLACE_LABEL[place]}</h2><p class="muted">Tomt.</p>`;
    return `<h2>${C.PLACE_LABEL[place]} <span class="muted">(${items.length})</span></h2>` + items.map(i => {
      const flags = C.itemFlags(i, now);
      const amt = i.amount != null ? `${i.amount} ${i.unit}` : '';
      return `<div class="item" data-id="${i.id}">
        <div><strong>${esc(i.p.name)}</strong> ${amt ? `<span class="muted">${esc(amt)}</span>` : ''}
          ${i.bestBefore ? `<span class="muted">bf ${esc(i.bestBefore)}</span>` : ''}
          ${flags.map(fl => `<span class="tag warn-tag">${fl}</span>`).join('')}</div>
        <div class="mini">${C.LEVELS.map(l => `<button data-l="${l}" class="${i.level === l ? 'on' : ''}">${l === 0 ? 'SLUT' : l}</button>`).join('')}
          <button data-ok="1" title="Bekräfta att saldot stämmer">✓</button></div></div>`;
    }).join('');
  }).join('');
  $('#stock-list').innerHTML = html;
  $('#stock-list').querySelectorAll('.item').forEach(el => {
    el.querySelectorAll('button').forEach(b => b.onclick = async () => {
      const data = b.dataset.ok ? {} : { level: Number(b.dataset.l), amount: null };
      S.events.push({ id: uid(), at: Date.now(), group: uid(), type: 'update', itemId: el.dataset.id, data });
      await persist(); renderStock();
      toast(b.dataset.ok ? 'Saldot bekräftat' : 'Nivån ändrad');
    });
  });
}

// ---------- Register (V10) ----------
$('#reg-filter').oninput = renderRegister;
function renderRegister() {
  const f = $('#reg-filter').value.toLowerCase();
  const list = Object.values(S.products).filter(p => !f || p.name.toLowerCase().includes(f) || p.key.includes(f)).sort((a, b) => a.name.localeCompare(b.name, 'sv'));
  $('#reg-list').innerHTML = list.length ? list.map(p => `<div class="item reg" data-k="${esc(p.key)}">
    <input value="${esc(p.name)}" data-f="name"><input value="${esc(p.size)}" data-f="size" placeholder="Storlek" class="short">
    <div class="muted small">${esc(p.key)} · ${p.source === 'off' ? 'Open Food Facts' : 'egen'}${p.lastPlace ? ' · ' + C.PLACE_LABEL[p.lastPlace] : ''}</div></div>`).join('')
    : '<p class="muted">Registret är tomt. Skanna en vara för att börja.</p>';
  $('#reg-list').querySelectorAll('input').forEach(inp => inp.onchange = () => {
    const p = S.products[inp.closest('.item').dataset.k]; p[inp.dataset.f] = inp.value.trim(); p.confirmed = true; persist();
  });
}

// ---------- Mer: svarstid, backup, historik ----------
function renderSettings() {
  const t = S.timings, m = C.median(t);
  $('#timing').textContent = t.length ? `Median ${(m / 1000).toFixed(1)} s över ${t.length} registreringar (från kod i bild till sparad). Mål: högst 3,0 s. Andel över 3 s: ${Math.round(100 * t.filter(x => x > 3000).length / t.length)} %.` : 'Inga mätningar ännu. Varje registrering av en känd vara mäts.';
  const undone = new Set(S.events.filter(e => e.type === 'undo').map(e => e.target));
  const groups = []; const seen = new Set();
  for (let i = S.events.length - 1; i >= 0 && groups.length < 25; i--) {
    const e = S.events[i]; if (e.type === 'undo') continue;
    const g = e.group || e.id; if (seen.has(g)) continue; seen.add(g);
    const n = S.events.filter(x => (x.group || x.id) === g && x.type !== 'undo').length;
    const key = e.data && e.data.key || (C.buildInventory(S.events.slice(0, i)).find(x => x.id === e.itemId) || {}).key;
    groups.push(`<div class="hist ${undone.has(e.id) ? 'undone' : ''}">${new Date(e.at).toLocaleString('sv-SE')} · ${e.type === 'add' ? 'In' : e.type === 'out' ? 'Slut' : (e.data && e.data.level === 0 ? 'Slut' : 'Ändrad')} · ${esc((S.products[key] || {}).name || '')} ${n > 1 ? '×' + n : ''}</div>`);
  }
  $('#history').innerHTML = (C.lastUndoable(S.events) ? '<button id="undo-hist">Ångra senaste</button>' : '') + (groups.join('') || '<p class="muted">Ingen historik.</p>');
  const u = $('#undo-hist'); if (u) u.onclick = undoLatest;
}

$('#export').onclick = async () => {
  const data = { app: 'koket-002', version: 1, exportedAt: new Date().toISOString(), products: S.products, events: S.events, placeStats: S.placeStats, timings: S.timings };
  const name = `koket-lager-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([JSON.stringify(data, null, 1)], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$('#import').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (d.app !== 'koket-002' || !Array.isArray(d.events)) throw new Error('fel filformat');
    if (!confirm(`Ersätta appens data med ${Object.keys(d.products).length} varor och ${d.events.length} händelser från filen?`)) return;
    Object.assign(S, { products: d.products, events: d.events, placeStats: d.placeStats || {}, timings: d.timings || [] });
    await persist(); renderSettings(); toast('Importen klar');
  } catch (err) { alert('Kunde inte importera: ' + err.message); }
  e.target.value = '';
};

// ---------- Start ----------
(async () => {
  db = await idb();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  S.products = await kvGet('products', {}); S.events = await kvGet('events', []);
  S.placeStats = await kvGet('placeStats', {}); S.timings = await kvGet('timings', []);
  if (!hasDetector) status('Streckkodsläsaren finns inte i den här webbläsaren. Skriv koden, eller öppna appen i Chrome på mobilen.');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
