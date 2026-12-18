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

export function lastUndoable(events) {
  const undone = new Set(events.filter(e => e.type === 'undo').map(e => e.target));
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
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
