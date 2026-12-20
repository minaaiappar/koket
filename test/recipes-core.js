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
  'smak behag önskemål stekning formen garnering servering oläsligt').split(' '));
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
// Svenska sammansättningar har huvudordet sist: "rödlök" är en lök, "vispgrädde" en grädde.
function tokenScore(t, p) {
  if (t === p) return t.length + 2;
  if (p.endsWith(t) && t.length >= 3) return t.length;
  if (t.endsWith(p) && p.length >= 4) return p.length;
  const c = commonSuffix(t, p);
  return c >= 5 ? c - 1 : 0;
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

// Status för varje ingrediens + andel som finns hemma (basvaror räknas inte).
export function recipeStatus(recipe, stock) {
  const rows = recipe.ingredients.map(line => {
    const name = ingredientName(line), basic = isBasic(name);
    return { line, name, basic, match: basic ? null : matchStock(name, stock) };
  });
  const counted = rows.filter(r => !r.basic);
  const have = counted.filter(r => r.match).length;
  return { rows, have, total: counted.length, share: counted.length ? have / counted.length : 0 };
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
  else if (data && data.format === FORMAT && Array.isArray(data.recipes)) list = data.recipes;
  else if (Array.isArray(data)) list = data;
  else throw new Error('Filen innehåller inga recept i ett känt format.');
  const out = [], seen = new Set();
  let skipped = 0;
  for (const r of list) {
    const c = cleanRecipe(r);
    if (!c || seen.has(c.id)) { skipped++; continue; }
    seen.add(c.id); out.push(c);
  }
  if (!out.length) throw new Error('Filen innehåller inga giltiga recept.');
  return { recipes: out, skipped };
}

// Lägger till nya recept; befintliga (samma id) lämnas orörda så att egna ändringar inte skrivs över.
export function mergeRecipes(existing, incoming) {
  const ids = new Set(existing.map(r => r.id));
  const added = incoming.filter(r => !ids.has(r.id));
  return { recipes: [...existing, ...added], added: added.length, kept: incoming.length - added.length };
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
