// KÖKET – recept (ren logik, inga sidoeffekter). Används av recipes.js och av tester i node.
// Recepten lagras separat från lagret och läser lagret bara (skriver aldrig i det).

export const CATEGORIES = { mat: 'Mat', fika: 'Fika', brod: 'Bröd', till: 'Tillbehör', ovrigt: 'Övrigt' };
export const FORMAT = 'koket-recept';
const LIMITS = { name: 200, line: 300, lines: 200, text: 20000, source: 500 };

// ---------- Mängder och portioner ----------
const FRAC = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };
const NUM = String.raw`(\d+(?:[.,]\d+)?)?\s*([½¼¾⅓⅔])?`;
const QTY_RE = new RegExp(String.raw`^(ca\.?\s+)?` + NUM + String.raw`(?:\s*[–-]\s*` + NUM + String.raw`)?(?=\s|$)\s*(.*)$`, 'i');
const toNum = (int, frac) => (int == null && !frac) ? null : (int ? Number(int.replace(',', '.')) : 0) + (frac ? FRAC[frac] : 0);

// Delar en ingrediensrad i mängd och resten. "3½ dl mjöl" → {qty: 3.5, qty2: null, rest: "dl mjöl"}.
export function parseQty(line) {
  const m = QTY_RE.exec(String(line).trim());
  if (!m) return { prefix: '', qty: null, qty2: null, rest: String(line).trim() };
  const qty = toNum(m[2], m[3]);
  if (qty == null) return { prefix: '', qty: null, qty2: null, rest: String(line).trim() };
  return { prefix: m[1] || '', qty, qty2: toNum(m[4], m[5]), rest: m[6] };
}

const GLYPH = { 0.25: '¼', 0.5: '½', 0.75: '¾' };
export function formatNum(n) {
  if (n >= 100) return String(Math.round(n / 5) * 5);
  if (n >= 10) return String(Math.round(n));
  const q = Math.round(n * 4) / 4 || 0.25; // aldrig 0
  const whole = Math.floor(q), part = +(q - whole).toFixed(2);
  if (!part) return String(whole);
  return (whole ? String(whole) : '') + GLYPH[part];
}

// Skalar mängden i en rad med faktor. Rader utan siffra lämnas orörda.
export function scaleLine(line, factor) {
  if (!factor || factor === 1) return line;
  const p = parseQty(line);
  if (p.qty == null) return line;
  const a = formatNum(p.qty * factor), b = p.qty2 != null ? '–' + formatNum(p.qty2 * factor) : '';
  return `${p.prefix}${a}${b}${p.rest ? ' ' + p.rest : ''}`;
}

// ---------- Ingrediensnamn och matchning mot lagret ----------
const UNITS = new Set(('g kg hg dl cl l ml msk tsk krm st pk paket p burk brk burkar påse påsar knippe knippa kruka bit bitar ' +
  'skiva skivor tub liter förp förpackning kvist kvistar klyfta klyftor nypa näve droppar flaska').split(' '));
const SIZE = new Set('liten litet lite små stor stort stora medelstor medelstora ca cirka ev gärna'.split(' '));
const STOP = new Set(('och eller till med utan för att som från fin fint fina färsk färska hackad hackade riven rivna rivet kokt kokta ' +
  'smält smältes smälta skalad skalade skivad skivade tärnad strimlad rumstempererade rumsvarmt kallt kall varm valfritt efter ' +
  'smak behag önskemål stekning formen garnering servering oläsligt rostad rostade saltad saltade osaltad osaltade').split(' '));
// Basvaror som förutsätts finnas hemma; de räknas inte när andelen hemma beräknas.
const BASIC = new Set(['salt', 'peppar', 'svartpeppar', 'vitpeppar', 'vatten', 'flingsalt', 'grovsalt', 'krydda', 'kryddor', 'ljummet', 'kokande', 'nymald', 'mald']);

export function ingredientName(line) {
  let s = parseQty(line).rest.toLowerCase();
  s = s.replace(/\([^)]*\)/g, ' ').split(/[,;:]| \+ /)[0];
  const words = s.split(/\s+/).filter(Boolean);
  while (words.length > 1 && (UNITS.has(words[0].replace(/\.$/, '')) || SIZE.has(words[0]) || /^[\d½¼¾⅓⅔.,–-]+$/.test(words[0]))) words.shift();
  return words.join(' ').trim();
}
export const isBasic = name => { const t = tokens(name); return t.length > 0 && t.every(w => BASIC.has(w)); };

export const tokens = s => String(s).toLowerCase().split(/[^a-zåäöéü]+/).filter(t => t.length >= 3 && !STOP.has(t) && !UNITS.has(t) && !SIZE.has(t));
function commonSuffix(a, b) { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; }
const GENERIC_HEADS = ['pulver', 'socker', 'krydda', 'kryddor', 'buljong', 'sylt', 'olja', 'vinäger', 'dressing', 'marinad', 'blandning'];
// Svenska sammansättningar har huvudordet sist: "rödlök" är en lök, "vispgrädde" en grädde.
function tokenScore(t, p) {
  if (t === p) return t.length + 2;
  if (p.endsWith(t) && t.length >= 4) return t.length; // korta ord (ris, lök) måste stämma exakt: "ris" ≠ "sparris"
  if (t.endsWith(p) && p.length >= 4) return p.length;
  // Böjningar: "bananer" ↔ "banan", "tomater" ↔ "tomat" (högst 3 tecken ändelse).
  const [a, b] = t.length <= p.length ? [t, p] : [p, t];
  if (a.length >= 4 && b.startsWith(a) && b.length - a.length <= 3) return a.length;
  // Samma huvudord i två sammansättningar ("vispgrädde" ~ "matlagningsgrädde") räknas, men inte
  // när huvudordet är ett allmänt ord som pulver eller sås: "currypulver" är inte "bakpulver".
  const c = commonSuffix(t, p);
  if (c < 5 || GENERIC_HEADS.some(g => g.endsWith(t.slice(-c)))) return 0;
  return c - 1;
}
export function nameScore(ingName, productName) {
  const it = tokens(ingName), pt = tokens(productName);
  let best = 0;
  for (const t of it) for (const p of pt) best = Math.max(best, tokenScore(t, p));
  return best;
}
// stock: [{name, level, amount, unit, place}] – returnerar bästa träff eller null.
export function matchStock(ingName, stock) {
  let best = null, bestScore = 0;
  for (const s of stock) {
    const sc = nameScore(ingName, s.name);
    if (sc > bestScore || (sc === bestScore && sc > 0 && best && (s.level ?? 0) > (best.level ?? 0))) { best = s; bestScore = sc; }
  }
  return bestScore >= 3 ? best : null;
}

// ---------- Mängdjämförelse ----------
// Basenheter: g (vikt), ml (volym), st (antal). Mått som inte kan räknas om ger null.
const TO_BASE = { g: ['g', 1], kg: ['g', 1000], hg: ['g', 100], ml: ['ml', 1], cl: ['ml', 10], dl: ['ml', 100], l: ['ml', 1000], liter: ['ml', 1000],
  msk: ['ml', 15], tsk: ['ml', 5], krm: ['ml', 1], st: ['st', 1] };
// Behov för en ingrediensrad: {unit, value} eller null. Rad utan enhet ("3 ägg") räknas i styck.
export function needOf(line) {
  const p = parseQty(line);
  if (p.qty == null) return null;
  const q = p.qty2 != null ? Math.max(p.qty, p.qty2) : p.qty;
  const w = (p.rest.split(/\s+/)[0] || '').toLowerCase().replace(/\.$/, '');
  if (TO_BASE[w]) return { unit: TO_BASE[w][0], value: q * TO_BASE[w][1] };
  if (UNITS.has(w)) return null; // paket, burk, knippe … går inte att jämföra
  return { unit: 'st', value: q };
}
// Förpackningsstorlek, t.ex. "500 g", "ca 1 kg", "1,5 l", "12×33 cl", "10 st".
export function parseSize(size) {
  const m = String(size || '').toLowerCase().replace(/^ca\.?\s*/, '').match(/^(?:(\d+)\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*([a-zåäö]+)/);
  if (!m || !TO_BASE[m[3]]) return null;
  const [unit, f] = TO_BASE[m[3]];
  return { unit, value: (m[1] ? +m[1] : 1) * Number(m[2].replace(',', '.')) * f };
}
// Lagret per produkt: summerar alla förpackningar. have = {unit, value} eller null om storleken är okänd.
// items: lager ur buildInventory, products: registret (key → {name, size}).
export function stockByProduct(items, products) {
  const by = new Map();
  for (const i of items) {
    const p = products[i.key] || { name: i.key };
    let e = by.get(i.key);
    if (!e) { e = { key: i.key, name: p.name || i.key, level: 0, packs: 0, levels: [], have: { unit: null, value: 0 }, unknown: false }; by.set(i.key, e); }
    e.packs++; e.levels.push(i.level); e.level = Math.max(e.level, i.level ?? 0);
    let part = null;
    if (i.amount != null) part = { unit: i.unit, value: i.amount };
    else { const sz = parseSize(p.size); if (sz) part = { unit: sz.unit, value: sz.value * (i.level ?? 100) / 100 }; }
    if (!part || (e.have.unit && e.have.unit !== part.unit)) e.unknown = true;
    else { e.have.unit = part.unit; e.have.value += part.value; }
  }
  return [...by.values()].map(e => ({ ...e, have: e.unknown || !e.have.unit ? null : e.have }));
}
export function formatBase(a) {
  if (!a) return '';
  const v = a.value;
  if (a.unit === 'g') return v >= 1000 ? formatNum(v / 1000).replace('.', ',') + ' kg' : Math.round(v) + ' g';
  if (a.unit === 'ml') return v >= 2000 ? formatNum(v / 1000) + ' l' : v >= 100 ? formatNum(v / 100) + ' dl' : Math.round(v) + ' ml';
  return formatNum(v) + ' st';
}

// Status för varje ingrediens + andel som finns hemma (basvaror räknas inte).
// Varje rad får enough: true (räcker), false (räcker inte) eller null (finns, men mängden kan inte jämföras).
// Flera rader som träffar samma vara (t.ex. grädde i både kött och sås) räknas ihop.
export function recipeStatus(recipe, stock) {
  const rows = recipe.ingredients.map(line => {
    const name = ingredientName(line), basic = isBasic(name);
    return { line, name, basic, match: basic ? null : matchStock(name, stock), need: needOf(line), enough: null };
  });
  const total = new Map();
  for (const r of rows) if (r.match) {
    const t = total.get(r.match.key ?? r.match.name) || { rows: [], unit: undefined, value: 0, bad: false };
    t.rows.push(r);
    if (!r.need || (t.unit && t.unit !== r.need.unit)) t.bad = true; else { t.unit = r.need.unit; t.value += r.need.value; }
    total.set(r.match.key ?? r.match.name, t);
  }
  for (const t of total.values()) {
    const have = t.rows[0].match.have;
    const comparable = !t.bad && have && have.unit === t.unit;
    for (const r of t.rows) { r.enough = comparable ? have.value >= t.value * 0.999 : null; r.needTotal = comparable ? { unit: t.unit, value: t.value } : null; r.shared = t.rows.length > 1; }
  }
  const counted = rows.filter(r => !r.basic);
  const have = counted.filter(r => r.match && r.enough !== false).length;
  const short = counted.filter(r => r.match && r.enough === false).length;
  return { rows, have, short, total: counted.length, share: counted.length ? have / counted.length : 0 };
}

// ---------- Recept: validering, import och export ----------
export function hashId(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return 'r' + h.toString(36);
}
const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const lines = v => (Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : [])
  .filter(x => typeof x === 'string').map(x => x.trim().slice(0, LIMITS.line)).filter(Boolean).slice(0, LIMITS.lines);

// Gör om en post till appens receptformat. Returnerar null om namn saknas.
export function cleanRecipe(r, now = Date.now()) {
  if (!r || typeof r !== 'object') return null;
  const name = str(r.name, LIMITS.name);
  if (!name) return null;
  const portions = Number.isFinite(+r.portions) && +r.portions > 0 && +r.portions <= 100 ? Math.round(+r.portions) : null;
  return {
    id: typeof r.id === 'string' && /^[\w-]{1,40}$/.test(r.id) ? r.id : hashId(name + '|' + now + Math.random()),
    name, category: CATEGORIES[r.category] ? r.category : 'ovrigt', portions,
    ingredients: lines(r.ingredients), instructions: str(r.instructions, LIMITS.text),
    source: str(r.source, LIMITS.source), url: /^https?:\/\//i.test(str(r.url, LIMITS.source)) ? str(r.url, LIMITS.source) : '',
    favorite: r.favorite === true, createdAt: Number.isFinite(r.createdAt) ? r.createdAt : now,
    updatedAt: Number.isFinite(r.updatedAt) ? r.updatedAt : null,
  };
}

// Receptsnurrans format: {n namn, c kategori, b portioner, i ingredienser, h instruktioner (HTML), r sida, o noteringar, k urklipp}.
export function fromReceptsnurran(x, htmlToText) {
  const notes = Array.isArray(x.o) ? x.o.filter(s => typeof s === 'string') : [];
  const text = [htmlToText(String(x.h || '')), ...notes.map(n => 'Obs: ' + n)].filter(Boolean).join('\n\n');
  return {
    id: hashId('receptsnurran|' + x.n + '|' + x.r), name: x.n, category: x.c, portions: x.b || null,
    ingredients: x.i, instructions: text, source: 'Farmors kokbok' + (x.r ? ', ' + x.r : '') + (x.k ? ' (urklipp)' : ''),
  };
}

// Läser en importfil: appens eget format eller Receptsnurrans lista. Kastar Error med begriplig text.
export function parseImport(data, htmlToText) {
  let list;
  if (Array.isArray(data) && data.length && data[0] && typeof data[0] === 'object' && 'n' in data[0] && 'i' in data[0]) list = data.map(x => fromReceptsnurran(x, htmlToText));
  else if (data && data.format === FORMAT && (Array.isArray(data.recipes) || Array.isArray(data.list))) list = data.recipes || [];
  else if (Array.isArray(data)) list = data;
  else throw new Error('Filen innehåller inga recept i ett känt format.');
  const out = [], seen = new Set();
  let skipped = 0;
  for (const r of list) {
    const c = cleanRecipe(r);
    if (!c || seen.has(c.id)) { skipped++; continue; }
    seen.add(c.id); out.push(c);
  }
  // Valfritt: varor att lägga i inköpslistan ({format:'koket-recept', list:[text …]}).
  const shop = data && !Array.isArray(data) && Array.isArray(data.list) ? data.list.filter(x => typeof x === 'string' && x.trim()).slice(0, 100) : [];
  if (!out.length && !shop.length) throw new Error('Filen innehåller inga giltiga recept.');
  return { recipes: out, skipped, list: shop };
}

// Lägger till nya recept. Ett befintligt recept (samma id) ersätts bara om filens version är nyare
// (updatedAt) än den i appen; egna ändringar i appen får updatedAt = då de sparades och skrivs alltså inte över
// av en äldre fil. Favoritmarkeringen behålls alltid.
export function mergeRecipes(existing, incoming) {
  const byId = new Map(existing.map(r => [r.id, r]));
  let added = 0, updated = 0, kept = 0;
  const out = existing.slice();
  for (const r of incoming) {
    const cur = byId.get(r.id);
    if (!cur) { out.push(r); added++; continue; }
    if ((r.updatedAt || 0) > (cur.updatedAt || 0)) { out[out.indexOf(cur)] = { ...r, favorite: cur.favorite, createdAt: cur.createdAt }; updated++; }
    else kept++;
  }
  return { recipes: out, added, updated, kept };
}

export const exportRecipes = (recipes, exportedAt) => ({ format: FORMAT, version: 1, exportedAt: new Date(exportedAt).toISOString(), recipes });

// ---------- Inklistrad recepttext (t.ex. kopierad från ICA Recept) ----------
// Försöker hitta namn, portioner, ingredienser och instruktioner. Allt som inte känns igen hamnar i instruktionerna.
const ING_H = /^(ingredienser|ingrediens|du behöver)\b/i;
const STEP_H = /^(gör så här|så här gör du|instruktioner|tillagning|gör så|steg för steg|beskrivning)\b/i;
const NOISE = /^(\d+([.,]\d+)?|spara|skriv ut|dela|betyg|\d+ (betyg|omdömen)|lägg i inköpslista|handla ingredienser|visa fler|annons|\d+ min(uter)?|enkel|medel|avancerad|\d+ ingredienser|tips!?|näringsvärde.*)$/i;
export function parsePastedRecipe(text) {
  const rows = String(text).replace(/\r/g, '').split('\n').map(x => x.replace(/^[\s•·\-*–▢☐□]+/, '').trim()).filter(Boolean);
  let name = '', portions = null, i = 0;
  const ingredients = [], steps = [], other = [];
  let mode = 'head';
  for (const row of rows) {
    const pm = row.match(/(\d+)\s*(portioner|port\.?|personer|pers\.?|bitar|st)\b/i);
    if (pm && portions == null && row.length < 40) { portions = +pm[1]; if (mode === 'head' || row.length < 20) continue; }
    if (ING_H.test(row)) { mode = 'ing'; continue; }
    if (STEP_H.test(row)) { mode = 'step'; continue; }
    if (NOISE.test(row)) continue;
    if (mode === 'head') { if (!name) name = row; else other.push(row); }
    else if (mode === 'ing') ingredients.push(row.replace(/^(\d+)\.\s+/, '$1 '));
    else steps.push(row);
    i++;
  }
  // Utan rubriker: korta rader som börjar med en mängd räknas som ingredienser.
  if (!ingredients.length && !steps.length) {
    for (const row of other.splice(0)) (row.length < 80 && parseQty(row).qty != null ? ingredients : steps).push(row);
  }
  return { name: name.slice(0, LIMITS.name), portions, ingredients, instructions: [...other, ...steps].join('\n') };
}

export const ICA_RECEPT = 'https://www.ica.se/recept/';
// ICA har ingen dokumenterad sökadress, så fritext söks via Google begränsat till ica.se/recept.
export function icaSearchUrl(q) {
  const t = String(q || '').trim();
  return t ? 'https://www.google.com/search?q=' + encodeURIComponent('site:ica.se/recept ' + t) : ICA_RECEPT;
}

// ---------- Sökning ----------
// Alla ord måste finnas någonstans i receptet (namn, ingredienser, källa eller text). Skiftläge och accenter spelar ingen roll.
const fold = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u0302\u0304-\u0307\u0309-\u036f]/g, '').normalize('NFC');
export const searchWords = q => fold(q).split(/\s+/).filter(Boolean);
export function matchesSearch(r, words) {
  if (!words.length) return true;
  const hay = fold([r.name, ...r.ingredients, r.source, r.instructions].join(' '));
  return words.every(w => hay.includes(w));
}

// ---------- Slut i lagret ----------
// En vara räknas som slut bara om någon förpackning av den uttryckligen markerats SLUT (nivå 0 eller
// händelsen 'out') och ingen förpackning av den finns kvar. Varor som aldrig legat i lagret, eller vars
// förpackningar tagits bort (remove), räknas inte. events: sorterade händelser; inStockKeys: Set.
export function outOfStockKeys(events, inStockKeys) {
  const undone = new Set(events.filter(e => e.type === 'undo').map(e => e.target));
  const keyOf = new Map(), slut = new Set();
  for (const e of events) {
    if (e.type === 'undo' || undone.has(e.id)) continue;
    const d = e.data || {};
    if (e.type === 'add') { keyOf.set(e.itemId, d.key); if (d.level === 0 && d.amount == null) slut.add(d.key); }
    else if (e.type === 'remove') keyOf.delete(e.itemId); // borttagen förpackning kan inte bli slut
    else if (e.type === 'update' && d.level === 0 && d.amount == null && keyOf.has(e.itemId)) slut.add(keyOf.get(e.itemId));
    else if (e.type === 'out' && d.key) slut.add(d.key);
  }
  return [...slut].filter(k => k && !inStockKeys.has(k));
}

// ---------- Inköpslista ----------
export function addToList(list, texts, recipe, now = Date.now()) {
  const have = new Set(list.filter(x => !x.done).map(x => x.text.toLowerCase()));
  const add = [];
  for (const t of texts) {
    const text = String(t).trim().slice(0, LIMITS.line);
    if (!text || have.has(text.toLowerCase())) continue;
    have.add(text.toLowerCase());
    add.push({ id: hashId(text + now + Math.random()), text, recipe: recipe || '', done: false, addedAt: now });
  }
  return { list: [...list, ...add], added: add.length };
}
export function listAsText(list) {
  return list.filter(x => !x.done).map(x => '- ' + x.text + (x.recipe ? ` (${x.recipe})` : '')).join('\n');
}
