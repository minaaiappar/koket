// KÖKET-002 – kärnlogik (ren, testbar, inga beroenden)
// Mängder lagras som heltal: nivå i procent (0/25/50/75/100) eller exakt mängd i g/ml/st.

export const LEVELS = [0, 25, 50, 75, 100];
export const PLACES = ['kyl', 'frys', 'skafferi'];
export const PLACE_LABEL = { kyl: 'Kylskåp', frys: 'Frys', skafferi: 'Skafferi' };

// ---------- Streckkoder ----------
export function gtinCheckDigitOk(code) {
  if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return false;
  const digits = code.split('').map(Number);
  const check = digits.pop();
  let sum = 0;
  digits.reverse().forEach((d, i) => { sum += d * (i % 2 === 0 ? 3 : 1); });
  return (10 - (sum % 10)) % 10 === check;
}

// Normaliserar till nyckel för registret. UPC-A (12) blir EAN-13 med inledande 0.
// Butiksinterna EAN-13 med prefix 20–29 har vikt/pris inbakat i siffrorna 8–12:
// nyckeln blir de 7 första siffrorna, värdet sparas separat (tolkas ej som pris eller vikt).
export function parseCode(raw) {
  const code = String(raw).trim();
  if (!gtinCheckDigitOk(code)) return { ok: false, code };
  let gtin = code.length === 12 ? '0' + code : code;
  if (gtin.length === 13 && /^2\d/.test(gtin)) {
    return { ok: true, internal: true, key: 'int:' + gtin.slice(0, 7), embedded: parseInt(gtin.slice(7, 12), 10), code: gtin };
  }
  return { ok: true, internal: false, key: gtin, code: gtin };
}

// ---------- Platsförslag (V05) ----------
const FROZEN = ['frozen', 'ice-cream', 'glass', 'local:frys'];
const CHILLED = ['dairies', 'dairy', 'milk', 'yogurt', 'cheese', 'butter', 'cream', 'meat', 'fish', 'seafood',
  'sausage', 'ham', 'eggs', 'local:mejeri', 'local:kott-fisk', 'local:frukt-gront', 'fresh', 'chilled', 'refrigerated', 'tofu', 'hummus', 'salad'];

export function placeFromCategories(categories = []) {
  const s = categories.join(' ').toLowerCase();
  if (FROZEN.some(k => s.includes(k))) return 'frys';
  if (CHILLED.some(k => s.includes(k))) return 'kyl';
  return 'skafferi';
}

// Ordning: senaste val för produkten → mest valda plats för kategorin → kategoritabell.
export function suggestPlace(product, placeStats) {
  if (product && product.lastPlace) return product.lastPlace;
  const cat = product && product.category;
  if (cat && placeStats && placeStats[cat]) {
    const best = Object.entries(placeStats[cat]).sort((a, b) => b[1] - a[1] || PLACES.indexOf(a[0]) - PLACES.indexOf(b[0]))[0];
    if (best) return best[0];
  }
  return placeFromCategories(product ? product.categories || [] : []);
}

export function recordPlaceChoice(placeStats, category, place) {
  if (!category) return placeStats;
  const next = { ...placeStats, [category]: { ...(placeStats[category] || {}) } };
  next[category][place] = (next[category][place] || 0) + 1;
  return next;
}

// ---------- Dubbelskydd (V14) ----------
export const DUP_WINDOW_MS = 10000;
export function isProbableDuplicate(lastSave, key, now, windowMs = DUP_WINDOW_MS) {
  return !!lastSave && lastSave.key === key && now - lastSave.at < windowMs;
}

// ---------- Händelselogg (V15) ----------
// Händelser: {id, at, type:'add'|'update'|'remove'|'undo', itemId, data, target}
// Lagret räknas fram ur loggen. 'undo' tar bort effekten av händelsen 'target'.
export function buildInventory(events) {
  const undone = new Set(events.filter(e => e.type === 'undo').map(e => e.target));
  const items = new Map();
  for (const e of events) {
    if (e.type === 'undo' || undone.has(e.id)) continue;
    if (e.type === 'add') items.set(e.itemId, { ...e.data, id: e.itemId, createdAt: e.at, confirmedAt: e.at });
    else if (e.type === 'update' && items.has(e.itemId)) items.set(e.itemId, { ...items.get(e.itemId), ...e.data, confirmedAt: e.at });
    else if (e.type === 'remove') items.delete(e.itemId);
  }
  for (const [id, it] of items) if (it.level === 0 && it.amount == null) items.delete(id); // SLUT = borta
  return [...items.values()];
}

// floor: händelser före denna tid (t.ex. importerade) kan inte ångras med "Ångra senaste" (P1-01).
export function lastUndoable(events, floor = 0) {
  const undone = new Set(events.filter(e => e.type === 'undo').map(e => e.target));
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.at < floor) return null;
    if (e.type !== 'undo' && !undone.has(e.id)) return e;
  }
  return null;
}

// ---------- Osäkra och gamla saldon (V16, V17) ----------
export const STALE_DAYS = { kyl: 14, frys: 120, skafferi: 60 };
const DAY = 86400000;
export function itemFlags(item, now, staleDays = STALE_DAYS) {
  const flags = [];
  if (now - item.confirmedAt > (staleDays[item.place] || 60) * DAY) flags.push('osäker');
  if (item.bestBefore) {
    const bb = Date.parse(item.bestBefore + 'T23:59:59');
    if (!isNaN(bb) && now > bb) flags.push('passerat bäst före');
  } else if (item.place === 'kyl' && now - item.createdAt > 7 * DAY) flags.push('gammal');
  return flags;
}

// ---------- Hjälp ----------
export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

// Tolkar OFF-svar till registerpost (null om okänd).
export function productFromOFF(key, json) {
  if (!json || json.status !== 1 || !json.product) return null;
  const p = json.product;
  const name = p.product_name_sv || p.product_name || p.generic_name_sv || p.generic_name || '';
  if (!name) return null;
  const cats = p.categories_tags || [];
  return {
    key, name: name.trim(), brand: (p.brands || '').split(',')[0].trim(),
    size: (p.quantity || '').trim(), categories: cats,
    category: cats.length ? cats[cats.length - 1] : '', source: 'off', confirmed: false,
  };
}

// Händelser som ännu inte ångrats i en viss grupp (P1-01: ångra exakt den åtgärd som visas).
export function undoTargets(events, group) {
  const undone = new Set(events.filter(e => e.type === 'undo').map(e => e.target));
  return events.filter(e => e.group === group && e.type !== 'undo' && !undone.has(e.id));
}

// Sorterar händelser stabilt efter tid och id (flera flikar kan skriva i olika ordning).
export function sortEvents(events) {
  return [...events].sort((a, b) => a.at - b.at || (a.seq ?? 0) - (b.seq ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// ---------- SLUT (P1-02) ----------
// Tar bara från vald plats. Returnerar vilka förpackningar som tas och var varan annars finns.
export function planSlut(inventory, key, place, qty) {
  const here = inventory.filter(i => i.key === key && i.place === place)
    .sort((a, b) => (a.level ?? 100) - (b.level ?? 100) || a.createdAt - b.createdAt);
  const elsewhere = {};
  inventory.filter(i => i.key === key && i.place !== place).forEach(i => { elsewhere[i.place] = (elsewhere[i.place] || 0) + 1; });
  return { take: here.slice(0, qty).map(i => i.id), available: here.length, requested: qty, elsewhere };
}

// ---------- Exakt mängd (P1-04) ----------
// Godtar "12", "12,0", "12.0". Avvisar decimaler som inte är heltal, 0, negativt och text.
export function parseAmount(raw, unit) {
  const s = String(raw ?? '').trim().replace(/\s/g, '');
  const unitName = { g: 'gram', ml: 'milliliter', st: 'styck' }[unit] || unit;
  if (!s) return { ok: false, error: 'Ange en mängd.' };
  if (!/^-?\d+([.,]\d+)?$/.test(s)) return { ok: false, error: 'Ange mängden med siffror, t.ex. 500.' };
  const v = Number(s.replace(',', '.'));
  if (v <= 0) return { ok: false, error: 'Mängden måste vara större än 0.' };
  if (!Number.isInteger(v)) return { ok: false, error: `Ange hela ${unitName} (t.ex. ${Math.round(v) || 1}). Decimaler sparas inte.` };
  if (v > 1000000) return { ok: false, error: 'Mängden är orimligt stor.' };
  return { ok: true, value: v };
}

// ---------- Produktnamn (P2-01) ----------
export function cleanName(raw) {
  const n = String(raw ?? '').replace(/\s+/g, ' ').trim();
  return n.length ? n : null;
}

// ---------- Validering av säkerhetskopia (P0-02, N03, N11, N15) ----------
// En och samma uppsättning regler används för import, migrering från version 1 och kontroll av egen export.
export const EVENT_TYPES = ['add', 'update', 'remove', 'undo', 'out'];
// Fel i en enskild händelse, utan hänsyn till andra händelser (referenser kontrolleras separat).
export function eventErrors(e, products) {
  const errs = [];
  if (!e || typeof e !== 'object' || Array.isArray(e)) return ['felaktig post'];
  if (typeof e.id !== 'string' || !e.id) errs.push('id saknas');
  if (!Number.isFinite(e.at)) errs.push('tid saknas');
  if (!EVENT_TYPES.includes(e.type)) return [...errs, 'okänd typ'];
  if (e.type === 'add') {
    const x = e.data;
    if (typeof e.itemId !== 'string' || !e.itemId || !x || typeof x !== 'object' || Array.isArray(x)) return [...errs, 'ofullständig'];
    if (typeof x.key !== 'string' || !products[x.key]) errs.push('produkten finns inte');
    if (!PLACES.includes(x.place)) errs.push('okänd plats');
    const hasLevel = x.level != null, hasAmount = x.amount != null;
    if (hasLevel && !LEVELS.includes(x.level)) errs.push('ogiltig nivå');
    if (hasAmount && !(Number.isInteger(x.amount) && x.amount > 0)) errs.push('ogiltig mängd');
    if (!hasLevel && !hasAmount) errs.push('varken nivå eller mängd');
    if (hasLevel && hasAmount) errs.push('både nivå och mängd'); // N15: entydig uppgift
    checkFields(x, ADD_KEYS, '', errs);
  } else if (e.type === 'update' || e.type === 'remove') {
    if (typeof e.itemId !== 'string' || !e.itemId) errs.push('förpackning saknas');
    if (e.type === 'update') {
      const x = e.data;
      if (!x || typeof x !== 'object' || Array.isArray(x)) errs.push('data saknas');
      else {
        if (x.level != null && !LEVELS.includes(x.level)) errs.push('ogiltig nivå');
        if (x.place != null && !PLACES.includes(x.place)) errs.push('okänd plats');
        if (x.amount != null && !(Number.isInteger(x.amount) && x.amount > 0)) errs.push('ogiltig mängd');
        if (x.level != null && x.amount != null) errs.push('både nivå och mängd');
        checkFields(x, UPDATE_KEYS, '', errs);
      }
    }
  } else if (e.type === 'out') {
    if (!e.data || typeof e.data.key !== 'string' || !products[e.data.key]) errs.push('produkt saknas');
  } else if (e.type === 'undo') {
    if (typeof e.target !== 'string' || !e.target) errs.push('mål saknas');
  }
  return errs.map(m => m.replace(/^: /, ''));
}
// Referensfel i en hel händelselista: index → fel.
function referenceErrors(events) {
  const ids = new Set(), added = new Set(), out = new Map(), seenId = new Set();
  events.forEach((e, i) => {
    if (e && typeof e === 'object') {
      if (typeof e.id === 'string') { if (seenId.has(e.id)) out.set(i, 'id förekommer två gånger'); seenId.add(e.id); ids.add(e.id); }
      if (e.type === 'add' && typeof e.itemId === 'string') { if (added.has(e.itemId)) out.set(i, 'förpackningen läggs till två gånger'); added.add(e.itemId); }
    }
  });
  events.forEach((e, i) => {
    if (!e || typeof e !== 'object') return;
    if ((e.type === 'update' || e.type === 'remove') && typeof e.itemId === 'string' && !added.has(e.itemId)) out.set(i, 'förpackningen finns inte');
    if (e.type === 'undo' && !ids.has(e.target)) out.set(i, 'ångrar en händelse som inte finns');
  });
  return out;
}
export function validateBackup(d) {
  const errors = [];
  const fail = m => { errors.push(m); return { ok: false, errors }; };
  if (!d || typeof d !== 'object' || Array.isArray(d)) return fail('Filen är inte en säkerhetskopia från Köket.');
  if (d.app !== 'koket-002') return fail('Filen kommer inte från Köket.');
  if (d.version !== 1) return fail(`Okänd version (${JSON.stringify(d.version)}). Denna app läser version 1.`);
  if (!d.products || typeof d.products !== 'object' || Array.isArray(d.products)) return fail('Produktlistan saknas eller är felaktig.');
  if (!Array.isArray(d.events)) return fail('Händelselistan saknas.');
  for (const [k, p] of Object.entries(d.products)) {
    if (!p || typeof p !== 'object') { errors.push(`Produkt ${k}: felaktig post.`); continue; }
    if (p.key !== k) errors.push(`Produkt ${k}: nyckeln stämmer inte.`);
    if (!cleanName(p.name)) errors.push(`Produkt ${k}: namn saknas.`);
    if (p.lastPlace != null && !PLACES.includes(p.lastPlace)) errors.push(`Produkt ${k}: okänd plats.`);
  }
  d.events.forEach((e, i) => eventErrors(e, d.products).forEach(m => errors.push(`Händelse ${i + 1}: ${m}.`)));
  referenceErrors(d.events).forEach((m, i) => errors.push(`Händelse ${i + 1}: ${m}.`));
  if (d.placeStats != null && (typeof d.placeStats !== 'object' || Array.isArray(d.placeStats))) errors.push('Platsstatistiken är felaktig.');
  if (d.timings != null && !(Array.isArray(d.timings) && d.timings.every(validTiming))) errors.push('Tidsmätningarna är felaktiga.');
  // N14: timingDetails (valfritt) måste motsvara timings post för post.
  if (d.timingDetails != null) {
    const td = d.timingDetails;
    if (!(Array.isArray(td) && td.every(validTiming) && Array.isArray(d.timings) && td.length === d.timings.length
      && td.every((t, i) => d.timings[i] === (typeof t === 'number' ? t : t.ms)))) errors.push('Tidsdetaljerna stämmer inte med tidsmätningarna.');
  }
  if (errors.length) return { ok: false, errors };
  // Provbygg lagret i minnet; ett fel här stoppar importen innan något skrivs.
  try {
    const inv = buildInventory(sortEvents(d.events));
    inv.forEach(i => itemFlags(i, Date.now()));
    // N03/N15: slutligt lager måste vara giltigt efter alla händelser.
    const bad = inv.map(itemProblem).filter(Boolean);
    if (bad.length) return { ok: false, errors: bad.map(b => 'Lagret efter import: ' + b) };
    return { ok: true, errors: [], summary: { products: Object.keys(d.products).length, events: d.events.length, items: inv.length } };
  } catch (err) { return fail('Lagret kunde inte byggas: ' + err.message); }
}

// ---------- N11: rensning av äldre data (migrering) ----------
// Tar fram den största delmängd av v1-datan som uppfyller exakt samma krav som import (validateBackup).
// Varje borttagen post räknas och beskrivs i rapporten. Originalet ändras inte.
export function sanitizeDataset(raw) {
  const rep = { products: 0, productsSkipped: 0, productsRepaired: 0, events: 0, eventsSkipped: 0, duplicateIds: 0, notes: [] };
  const note = m => { if (rep.notes.length < 30) rep.notes.push(m); else if (rep.notes.length === 30) rep.notes.push('…'); };
  const products = {};
  const rp = raw.products;
  if (rp != null && (typeof rp !== 'object' || Array.isArray(rp))) note('produktlistan hade fel form');
  else for (const [k, p] of Object.entries(rp || {})) {
    if (!p || typeof p !== 'object' || typeof p.key !== 'string' || !p.key || p.key !== k) { rep.productsSkipped++; note(`produkt ${k}: felaktig post`); continue; }
    const fixed = { ...p };
    if (!cleanName(p.name)) { fixed.name = 'Vara ' + p.key; rep.productsRepaired++; note(`produkt ${k}: namn saknades`); }
    if (fixed.lastPlace != null && !PLACES.includes(fixed.lastPlace)) { delete fixed.lastPlace; note(`produkt ${k}: okänd plats togs bort`); }
    products[k] = fixed; rep.products++;
  }
  let events = [];
  const re = raw.events;
  if (re != null && !Array.isArray(re)) note('händelselistan hade fel form');
  else {
    const seen = new Set();
    (re || []).forEach((x, i) => {
      const errs = eventErrors(x, products);
      if (errs.length) { rep.eventsSkipped++; note(`händelse ${i + 1}: ${errs.join(', ')}`); return; }
      if (seen.has(x.id)) { rep.duplicateIds++; note(`händelse ${i + 1}: dubbelt id ${x.id}`); return; }
      seen.add(x.id); events.push({ ...x, seq: i });
    });
  }
  // Referenser och slutlager: ta bort det som bryter, upprepa tills allt håller.
  for (let round = 0; round < 1000; round++) {
    const refs = referenceErrors(events);
    if (refs.size) {
      events = events.filter((e, i) => { if (!refs.has(i)) return true; rep.eventsSkipped++; note(`händelse ${e.id}: ${refs.get(i)}`); return false; });
      continue;
    }
    const sorted = sortEvents(events), undone = new Set(sorted.filter(e => e.type === 'undo').map(e => e.target));
    const bad = buildInventory(sorted).filter(itemProblem);
    if (!bad.length) break;
    const id = bad[0].id;
    const last = [...sorted].reverse().find(e => e.itemId === id && e.type === 'update' && !undone.has(e.id)) || sorted.find(e => e.itemId === id && e.type === 'add');
    events = events.filter(e => e !== last); rep.eventsSkipped++; note(`händelse ${last.id}: gav ogiltigt saldo (${itemProblem(bad[0])})`);
  }
  rep.events = events.length;
  let placeStats = raw.placeStats;
  if (placeStats != null && (typeof placeStats !== 'object' || Array.isArray(placeStats))) { note('platsstatistiken hade fel form och nollställdes'); placeStats = {}; }
  const rt = raw.timings;
  const timings = Array.isArray(rt) ? rt.filter(validTiming) : [];
  if (rt != null && (!Array.isArray(rt) || timings.length !== rt.length)) note('tidsmätningar med fel form hoppades över');
  const data = { app: 'koket-002', version: 1, products, events: sortEvents(events), placeStats: placeStats || {}, timings };
  const v = validateBackup({ ...data, events: data.events.map(({ seq, ...e }) => e) });
  if (!v.ok) { note('kontroll efter rensning misslyckades: ' + v.errors[0]); return { data: { ...data, events: [] }, report: { ...rep, events: 0, eventsSkipped: rep.eventsSkipped + data.events.length } }; }
  return { data, report: rep };
}
export const reportHasIssues = r => !!r && (r.productsSkipped + r.eventsSkipped + r.duplicateIds + r.productsRepaired > 0 || r.notes.length > 0);

// ---------- N14: exportformat ----------
// Format 1 (oförändrat för äldre versioner): app, version 1, products, events, placeStats, timings (tal i ms).
// Tillägg 1.1: timingDetails = appens mätposter (tal eller objekt) i samma ordning; äldre versioner ignorerar fältet.
export function exportPayload({ products, events, placeStats, timings }, exportedAt) {
  const t = timings || [];
  return { app: 'koket-002', version: 1, exportedAt, products, events: events.map(({ seq, ...e }) => e), placeStats: placeStats || {},
    timings: t.map(x => typeof x === 'number' ? x : x.ms), timingDetails: t };
}
// Mätposter som ska lagras vid import: detaljer om de finns, annars talen.
export const importTimings = d => (Array.isArray(d.timingDetails) ? d.timingDetails : d.timings) || [];

// ---------- Lägg till från fil (2026-12-20.5) ----------
// Tilläggsfil: { app:'koket-002', kind:'tillagg', version:1, id, label, products:{key:{key,name,...}}, items:[{key,place,level|amount,unit,bestBefore}] }
// Ger färdiga händelser med id som bestäms av filens id, så att samma fil inte kan läggas till två gånger
// (andra gången stoppas skrivningen av databasen: id finns redan).
export const ADDITION_KIND = 'tillagg';
export function prepareAddition(d, existingProducts, now = Date.now()) {
  const fail = m => ({ ok: false, errors: [m] });
  if (!d || typeof d !== 'object' || Array.isArray(d)) return fail('Filen är inte en tilläggsfil från Köket.');
  if (d.app === 'koket-002' && d.kind !== ADDITION_KIND && Array.isArray(d.events)) return fail('Det här är en hel säkerhetskopia. Använd Importera (ersätter allt) i stället.');
  if (d.app !== 'koket-002' || d.kind !== ADDITION_KIND || d.version !== 1) return fail('Filen är inte en tilläggsfil från Köket.');
  if (typeof d.id !== 'string' || !/^[\w.:-]{1,80}$/.test(d.id)) return fail('Tilläggsfilen saknar giltigt id.');
  if (!Array.isArray(d.items) || !d.items.length) return fail('Tilläggsfilen innehåller inga förpackningar.');
  if (d.items.length > 500) return fail('Tilläggsfilen har för många förpackningar (högst 500).');
  const fileProducts = d.products && typeof d.products === 'object' && !Array.isArray(d.products) ? d.products : {};
  const create = {}, errors = [];
  for (const [k, p] of Object.entries(fileProducts)) {
    if (existingProducts[k]) continue; // befintlig vara ändras aldrig
    if (!p || typeof p !== 'object' || p.key !== k || !cleanName(p.name)) { errors.push(`Vara ${k}: felaktig post.`); continue; }
    if (p.lastPlace != null && !PLACES.includes(p.lastPlace)) { errors.push(`Vara ${k}: okänd plats.`); continue; }
    create[k] = { key: k, name: cleanName(p.name), brand: typeof p.brand === 'string' ? p.brand : '', size: typeof p.size === 'string' ? p.size : '',
      categories: Array.isArray(p.categories) ? p.categories.filter(x => typeof x === 'string') : [], category: typeof p.category === 'string' ? p.category : '',
      source: typeof p.source === 'string' ? p.source : 'fil', confirmed: true, ...(p.lastPlace ? { lastPlace: p.lastPlace } : {}) };
  }
  const all = { ...existingProducts, ...create }, group = 'tillagg:' + d.id, events = [];
  d.items.forEach((x, i) => {
    const e = { id: `${d.id}:${i + 1}`, at: now + i, group, type: 'add', itemId: `${d.id}:p${i + 1}`,
      data: x && typeof x === 'object' ? { key: x.key, place: x.place, level: x.level ?? null, amount: x.amount ?? null, unit: x.unit ?? null, bestBefore: x.bestBefore ?? null } : x };
    const errs = eventErrors(e, all);
    if (errs.length) errors.push(`Förpackning ${i + 1}: ${errs.join(', ')}.`);
    else { const pr = itemProblem({ ...e.data }); if (pr) errors.push(`Förpackning ${i + 1}: ${pr}`); else events.push(e); }
  });
  if (errors.length) return { ok: false, errors };
  const usedNew = new Set(events.map(e => e.data.key));
  const newProducts = Object.values(create).filter(p => usedNew.has(p.key));
  return { ok: true, errors: [], events, newProducts, label: typeof d.label === 'string' ? d.label.slice(0, 120) : d.id, existing: events.filter(e => existingProducts[e.data.key]).length };
}

// ---------- N03: fältkontroller för import ----------
export const UNITS = ['g', 'ml', 'st'];
const ADD_KEYS = ['key', 'place', 'level', 'amount', 'unit', 'bestBefore'];
const UPDATE_KEYS = ['level', 'amount', 'unit', 'place', 'bestBefore'];
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'))
  && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
function checkFields(x, allowed, _where, errors) {
  const extra = Object.keys(x).filter(k => !allowed.includes(k));
  if (extra.length) errors.push(`okända fält (${extra.join(', ')})`);
  if (x.amount != null && !UNITS.includes(x.unit)) errors.push('mängd saknar giltig enhet');
  if (x.amount == null && x.unit != null && !UNITS.includes(x.unit)) errors.push('ogiltig enhet');
  if (x.bestBefore != null && !isDate(x.bestBefore)) errors.push('ogiltigt bäst före-datum');
}
// Problem med en förpackning i färdigbyggt lager, eller null.
export function itemProblem(i) {
  if (!PLACES.includes(i.place)) return `${i.key}: okänd plats.`;
  if (i.amount != null && i.level != null) return `${i.key}: både nivå och mängd.`;
  if (i.amount != null) {
    if (!(Number.isInteger(i.amount) && i.amount > 0)) return `${i.key}: ogiltig mängd (${i.amount}).`;
    if (!UNITS.includes(i.unit)) return `${i.key}: mängd saknar enhet.`;
  } else if (!LEVELS.includes(i.level)) return `${i.key}: varken giltig nivå eller mängd.`;
  return null;
}

// ---------- N07: tidmätning ----------
// En mätpost är antingen ett tal (äldre versioner: ms, okänd metod) eller
// { ms, method: 'camera'|'manual', known: boolean, path: 'known'|'off'|'new', painted: boolean, at }.
export function validTiming(t) {
  if (typeof t === 'number') return Number.isFinite(t) && t >= 0;
  if (!t || typeof t !== 'object' || Array.isArray(t)) return false;
  // N15: konsekventa poster. known gäller exakt när varan fanns i registret (path 'known').
  const keysOk = Object.keys(t).every(k => TIMING_KEYS.includes(k));
  return keysOk && Number.isFinite(t.ms) && t.ms >= 0 && ['camera', 'manual'].includes(t.method)
    && ['known', 'off', 'new'].includes(t.path) && t.known === (t.path === 'known') && typeof t.painted === 'boolean'
    && (t.at == null || Number.isFinite(t.at))
    && (t.attempts == null || (Number.isInteger(t.attempts) && t.attempts >= 1))
    && (t.readyMs == null || (Number.isFinite(t.readyMs) && t.readyMs >= t.ms));
}
const TIMING_KEYS = ['ms', 'method', 'known', 'path', 'painted', 'at', 'attempts', 'readyMs'];
// V20 (intern mätning) = kameraskanning av KÄND vara med ritad bekräftelse, från träffbildrutan.
// readyMs = från att skannern var redo (kamera igång eller föregående kort stängt) – övre gräns som även
// innehåller siktning och misslyckade avkodningsförsök. Ingen av dem är faktisk användartid.
export function v20Stats(timings = []) {
  const sel = timings.filter(t => t && typeof t === 'object' && t.method === 'camera' && t.known === true && t.path === 'known' && t.painted === true);
  const pct = xs => { const s = [...xs].sort((a, b) => a - b), n = s.length; return { median: n ? median(s) : null, p95: n ? s[Math.min(n - 1, Math.ceil(0.95 * n) - 1)] : null }; };
  const ok = pct(sel.map(t => t.ms)), rd = sel.filter(t => Number.isFinite(t.readyMs));
  const r = pct(rd.map(t => t.readyMs));
  const att = sel.filter(t => Number.isInteger(t.attempts)).map(t => t.attempts);
  return { n: sel.length, excluded: timings.length - sel.length, median: ok.median, p95: ok.p95,
    readyN: rd.length, readyMedian: r.median, readyP95: r.p95, attemptsMedian: att.length ? median([...att].sort((a, b) => a - b)) : null };
}
