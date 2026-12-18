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

// ---------- Validering av säkerhetskopia (P0-02) ----------
export const EVENT_TYPES = ['add', 'update', 'remove', 'undo', 'out'];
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
  const ids = new Set(), added = new Set();
  d.events.forEach((e, i) => {
    const where = `Händelse ${i + 1}`;
    if (!e || typeof e !== 'object' || Array.isArray(e)) { errors.push(`${where}: felaktig post.`); return; }
    if (typeof e.id !== 'string' || !e.id) errors.push(`${where}: id saknas.`);
    else if (ids.has(e.id)) errors.push(`${where}: id förekommer två gånger.`);
    else ids.add(e.id);
    if (!Number.isFinite(e.at)) errors.push(`${where}: tid saknas.`);
    if (!EVENT_TYPES.includes(e.type)) { errors.push(`${where}: okänd typ.`); return; }
    if (e.type === 'add') {
      const x = e.data;
      if (typeof e.itemId !== 'string' || !x || typeof x !== 'object') { errors.push(`${where}: ofullständig.`); return; }
      if (added.has(e.itemId)) errors.push(`${where}: förpackningen läggs till två gånger.`);
      added.add(e.itemId);
      if (typeof x.key !== 'string' || !d.products[x.key]) errors.push(`${where}: produkten finns inte i filen.`);
      if (!PLACES.includes(x.place)) errors.push(`${where}: okänd plats.`);
      const hasLevel = x.level != null, hasAmount = x.amount != null;
      if (hasLevel && !LEVELS.includes(x.level)) errors.push(`${where}: ogiltig nivå.`);
      if (hasAmount && !(Number.isInteger(x.amount) && x.amount > 0)) errors.push(`${where}: ogiltig mängd.`);
      if (!hasLevel && !hasAmount) errors.push(`${where}: varken nivå eller mängd.`);
      checkFields(x, ADD_KEYS, where, errors);
    } else if (e.type === 'update' || e.type === 'remove') {
      if (typeof e.itemId !== 'string') errors.push(`${where}: förpackning saknas.`);
      if (e.type === 'update') {
        const x = e.data;
        if (!x || typeof x !== 'object' || Array.isArray(x)) errors.push(`${where}: data saknas.`);
        else {
          // N03: samma krav på ändringar som på nya förpackningar.
          if (x.level != null && !LEVELS.includes(x.level)) errors.push(`${where}: ogiltig nivå.`);
          if (x.place != null && !PLACES.includes(x.place)) errors.push(`${where}: okänd plats.`);
          if (x.amount != null && !(Number.isInteger(x.amount) && x.amount > 0)) errors.push(`${where}: ogiltig mängd.`);
          checkFields(x, UPDATE_KEYS, where, errors);
        }
      }
    } else if (e.type === 'out') {
      if (!e.data || typeof e.data.key !== 'string') errors.push(`${where}: produkt saknas.`);
    }
  });
  d.events.forEach((e, i) => {
    if (!e || typeof e !== 'object') return;
    if ((e.type === 'update' || e.type === 'remove') && typeof e.itemId === 'string' && !added.has(e.itemId)) errors.push(`Händelse ${i + 1}: förpackningen finns inte.`);
    if (e.type === 'undo' && !ids.has(e.target)) errors.push(`Händelse ${i + 1}: ångrar en händelse som inte finns.`);
  });
  if (d.placeStats != null && (typeof d.placeStats !== 'object' || Array.isArray(d.placeStats))) errors.push('Platsstatistiken är felaktig.');
  if (d.timings != null && !(Array.isArray(d.timings) && d.timings.every(validTiming))) errors.push('Tidsmätningarna är felaktiga.');
  if (errors.length) return { ok: false, errors };
  // Provbygg lagret i minnet; ett fel här stoppar importen innan något skrivs.
  try {
    const inv = buildInventory(sortEvents(d.events));
    inv.forEach(i => itemFlags(i, Date.now()));
    // N03: slutligt lager måste vara giltigt efter alla händelser (ingen negativ mängd, nivå eller mängd finns).
    const bad = inv.map(itemProblem).filter(Boolean);
    if (bad.length) return { ok: false, errors: bad.map(b => 'Lagret efter import: ' + b) };
    return { ok: true, errors: [], summary: { products: Object.keys(d.products).length, events: d.events.length, items: inv.length } };
  } catch (err) { return fail('Lagret kunde inte byggas: ' + err.message); }
}

// ---------- N03: fältkontroller för import ----------
export const UNITS = ['g', 'ml', 'st'];
const ADD_KEYS = ['key', 'place', 'level', 'amount', 'unit', 'bestBefore'];
const UPDATE_KEYS = ['level', 'amount', 'unit', 'place', 'bestBefore'];
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'))
  && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
function checkFields(x, allowed, where, errors) {
  const extra = Object.keys(x).filter(k => !allowed.includes(k));
  if (extra.length) errors.push(`${where}: okända fält (${extra.join(', ')}).`);
  if (x.amount != null && !UNITS.includes(x.unit)) errors.push(`${where}: mängd saknar giltig enhet.`);
  if (x.amount == null && x.unit != null && !UNITS.includes(x.unit)) errors.push(`${where}: ogiltig enhet.`);
  if (x.bestBefore != null && !isDate(x.bestBefore)) errors.push(`${where}: ogiltigt bäst före-datum.`);
}
// Problem med en förpackning i färdigbyggt lager, eller null.
export function itemProblem(i) {
  if (!PLACES.includes(i.place)) return `${i.key}: okänd plats.`;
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
  if (Number.isFinite(t)) return t >= 0;
  return !!t && typeof t === 'object' && Number.isFinite(t.ms) && t.ms >= 0 && ['camera', 'manual'].includes(t.method) && typeof t.known === 'boolean';
}
// V20 = registrering av KÄND vara via KAMERA. Äldre talposter saknar metod och räknas inte.
export function v20Stats(timings = []) {
  const ok = timings.filter(t => t && typeof t === 'object' && t.method === 'camera' && t.known === true && t.painted !== false).map(t => t.ms).sort((a, b) => a - b);
  const n = ok.length;
  return { n, excluded: timings.length - n, median: n ? median(ok) : null, p95: n ? ok[Math.min(n - 1, Math.ceil(0.95 * n) - 1)] : null };
}
