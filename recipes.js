// KÖKET – recept och inköpslista (gränssnitt).
// Recepten och inköpslistan lagras lokalt i webbläsaren (localStorage), skilt från lagrets databas.
// Lagret LÄSES bara (för "finns hemma" och "slut"); receptdelen skriver aldrig i lagret.
import * as R from './recipes-core.js';
import { buildInventory } from './core.js';

const ENV = location.pathname.includes('/test/') ? 'test' : 'prod';
const KEY = ENV === 'test' ? 'koket-recept-test' : 'koket-recept';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Lagring ----------
let D = { recipes: [], list: [] };
function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && Array.isArray(raw.recipes)) D = { recipes: raw.recipes.map(r => R.cleanRecipe(r)).filter(Boolean), list: Array.isArray(raw.list) ? raw.list.filter(x => x && typeof x.text === 'string') : [] };
  } catch { /* trasig post: börja tomt men skriv inte över förrän användaren sparar något */ }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(D)); return true; }
  catch (e) { msg('Kunde inte spara: ' + e.message); return false; }
}
// Andra flikar: läs om när någon annan flik sparat.
window.addEventListener('storage', e => { if (e.key === KEY) { load(); if (isActive()) render(); } });

// ---------- Lagret (endast läsning) ----------
function stockItems() {
  const S = window.__koket && window.__koket.S;
  if (!S) return [];
  return R.stockByProduct(buildInventory(S.events), S.products);
}
function outOfStock() {
  const S = window.__koket && window.__koket.S;
  if (!S) return [];
  const inStock = new Set(buildInventory(S.events).map(i => i.key));
  return R.outOfStockKeys(S.events, inStock).map(k => (S.products[k] || {}).name || k).sort((a, b) => a.localeCompare(b, 'sv'));
}

// ---------- Vyläge ----------
const V = { tab: 'list', cat: 'alla', detail: null, portions: null, editing: null, confirmDelete: false };
const isActive = () => $('#view-recipes')?.classList.contains('active');
function msg(t) { const m = $('#rc-msg'); if (m) m.textContent = t || ''; }

export function render() {
  $('#rc-shop-n').textContent = D.list.filter(x => !x.done).length ? `(${D.list.filter(x => !x.done).length})` : '';
  document.querySelectorAll('#rc-tabs button').forEach(b => { const on = b.dataset.t === V.tab; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  const showList = V.tab === 'list' && !V.detail && !V.editing;
  $('#rc-list-pane').hidden = !showList;
  $('#rc-detail').hidden = !(V.tab === 'list' && V.detail && !V.editing);
  $('#rc-form').hidden = !(V.tab === 'list' && V.editing);
  $('#rc-shop-pane').hidden = V.tab !== 'shop';
  if (V.tab === 'shop') return renderShop();
  if (V.editing) return;
  if (V.detail) return renderDetail();
  renderList();
}

// ---------- Receptlista ----------
function renderList() {
  const cats = { alla: 'Alla', fav: '★ Favoriter', ...R.CATEGORIES };
  $('#rc-cats').innerHTML = Object.entries(cats).map(([k, v]) => `<button type="button" data-c="${k}" class="${V.cat === k ? 'on' : ''}" aria-pressed="${V.cat === k}">${v}</button>`).join('');
  const words = R.searchWords($('#rc-filter').value);
  const stock = stockItems();
  let list = D.recipes.filter(r => (V.cat === 'alla' || (V.cat === 'fav' ? r.favorite : r.category === V.cat))
    && R.matchesSearch(r, words));
  const st = new Map(list.map(r => [r.id, R.recipeStatus(r, stock)]));
  const byName = (a, b) => a.name.localeCompare(b.name, 'sv');
  list.sort($('#rc-sort').value === 'have' ? (a, b) => st.get(b.id).share - st.get(a.id).share || byName(a, b) : byName);
  const box = $('#rc-items');
  if (!D.recipes.length) {
    box.innerHTML = `<p class="muted">Inga recept ännu. Lägg till ett eget med <b>+ Nytt recept</b>, eller importera en receptfil (till exempel recepten från Receptsnurran).</p>`;
    return;
  }
  if (!list.length) { box.innerHTML = `<p class="muted">Inga recept matchar${words.length ? ' sökningen' : ''}${V.cat !== 'alla' ? ' i den valda kategorin' : ''}.</p>`; return; }
  box.innerHTML = `<p class="muted small">${list.length} recept${stock.length ? '' : ' · lagret är tomt, så inget visas som hemma'}</p>` + list.map(r => {
    const s = st.get(r.id);
    return `<button type="button" class="item rc-item" data-id="${esc(r.id)}">
      <span class="rc-name">${r.favorite ? '★ ' : ''}${esc(r.name)}</span>
      <span class="muted small">${esc(R.CATEGORIES[r.category])}${r.portions ? ` · ${r.portions} port.` : ''}${s.total ? ` · ${s.have} av ${s.total} hemma${s.short ? `, ${s.short} räcker inte` : ''}` : ''}</span></button>`;
  }).join('');
}

// ---------- Ett recept ----------
function renderDetail() {
  const r = D.recipes.find(x => x.id === V.detail);
  if (!r) { V.detail = null; return render(); }
  const portions = V.portions || r.portions;
  const factor = r.portions && portions ? portions / r.portions : 1;
  const s = R.recipeStatus(r, stockItems());
  $('#rc-detail').innerHTML = `
    <button type="button" class="link" id="rc-back">← Alla recept</button>
    <h2 class="rc-title">${esc(r.name)}</h2>
    <p class="muted small">${esc(R.CATEGORIES[r.category])}${r.source ? ' · ' + esc(r.source) : ''}${r.url ? ` · <a href="${esc(r.url)}" target="_blank" rel="noopener">länk</a>` : ''}</p>
    <div class="row wrap">
      <button type="button" id="rc-fav" aria-pressed="${r.favorite}">${r.favorite ? '★ Favorit' : '☆ Gör till favorit'}</button>
      ${r.portions ? `<span class="row qty"><button type="button" id="rc-pminus" aria-label="Färre portioner">−</button><span aria-live="polite">${portions} port.</span><button type="button" id="rc-pplus" aria-label="Fler portioner">+</button></span>` : '<span class="muted small">Portioner saknas i receptet</span>'}
    </div>
    <h3 class="sec-h">Ingredienser</h3>
    <div id="rc-sum"></div>
    <div id="rc-ings">${s.rows.map((row, i) => {
      const line = R.scaleLine(row.line, factor);
      const scaledNeed = row.needTotal ? { unit: row.needTotal.unit, value: row.needTotal.value * factor } : null;
      const enough = scaledNeed ? row.match.have.value >= scaledNeed.value * 0.999 : null;
      row.buy = !row.basic && (!row.match || enough === false);
      const has = row.match ? `${esc(row.match.name)}${row.match.have ? ', ca ' + R.formatBase(row.match.have) : ''}` : '';
      const tag = row.basic ? '<span class="tag">basvara</span>'
        : !row.match ? '<span class="tag warn-tag">finns inte hemma</span>'
        : enough === true ? `<span class="tag">räcker: ${has}</span>`
        : enough === false ? `<span class="tag warn-tag">räcker inte: har ${has}, behöver ${R.formatBase(scaledNeed)}${row.shared ? ' totalt' : ''}</span>`
        : `<span class="tag">hemma: ${has} (mängden kan inte jämföras)</span>`;
      return `<label class="pack rc-ing"><input type="checkbox" data-i="${i}" ${row.buy ? 'checked' : ''}><span>${esc(line)} ${tag}</span></label>`;
    }).join('') || '<p class="muted">Inga ingredienser angivna.</p>'}</div>
    ${s.rows.length ? '<button type="button" id="rc-tolist" class="primary wide">Lägg ibockade i inköpslistan</button>' : ''}
    ${r.instructions ? `<h3 class="sec-h">Gör så här</h3><div class="rc-text">${esc(r.instructions)}</div>` : ''}
    <div class="row wrap rc-actions">
      <button type="button" id="rc-edit">Ändra</button>
      <button type="button" id="rc-del">Ta bort</button>
    </div>
    <div id="rc-del-confirm" class="warn" ${V.confirmDelete ? '' : 'hidden'}><p>Ta bort ”${esc(r.name)}”? Det går inte att ångra (utom genom att importera en exporterad fil).</p>
      <div class="row wrap"><button type="button" id="rc-del-yes" class="primary">Ta bort</button><button type="button" id="rc-del-no">Avbryt</button></div></div>`;
  const buy = s.rows.filter(x => x.buy), short = buy.filter(x => x.match);
  $('#rc-sum').innerHTML = !s.total ? '<p class="muted small">Bocka i det du behöver köpa.</p>'
    : buy.length ? `<div class="warn"><p>${buy.length} av ${s.total} ingredienser måste köpas${short.length ? ` (varav ${short.length} som finns hemma men inte räcker)` : ''}. De är förbockade.</p><button type="button" class="primary wide rc-tolist-top">Lägg ${buy.length} varor i inköpslistan</button></div>`
    : `<p class="ok-note">Allt finns hemma i tillräcklig mängd, så långt appen kan jämföra.</p>`;
  $('#rc-sum').insertAdjacentHTML('beforeend', '<p class="muted small">Mängderna hemma är uppskattade från nivån (t.ex. 50 % av 500 g). Basvaror som salt och peppar räknas inte.</p>');
  $('#rc-back').onclick = () => { V.detail = null; V.portions = null; V.confirmDelete = false; render(); };
  $('#rc-fav').onclick = () => { r.favorite = !r.favorite; save(); renderDetail(); };
  if (r.portions) {
    $('#rc-pminus').onclick = () => { V.portions = Math.max(1, portions - 1); renderDetail(); };
    $('#rc-pplus').onclick = () => { V.portions = Math.min(100, portions + 1); renderDetail(); };
  }
  const tl = $('#rc-tolist');
  if (tl) tl.onclick = () => {
    const picked = [...document.querySelectorAll('#rc-ings input:checked')].map(c => {
      const row = s.rows[+c.dataset.i], line = R.scaleLine(row.line, factor);
      return row.match && row.match.have ? `${line} (hemma ca ${R.formatBase(row.match.have)})` : line;
    });
    if (!picked.length) { added('Inget är ibockat. Bocka i det du vill köpa.'); return; }
    const res = R.addToList(D.list, picked, r.name);
    D.list = res.list;
    if (save()) added(res.added ? `${res.added} varor lades i inköpslistan.` : 'Allt fanns redan i inköpslistan.', true);
    $('#rc-shop-n').textContent = `(${D.list.filter(x => !x.done).length})`;
  };
  // Bekräftelse vid knapparna (syns även på liten skärm) + länk till listan.
  const added = (t, link) => {
    document.querySelectorAll('.rc-added').forEach(x => x.remove());
    document.querySelectorAll('#rc-tolist, .rc-tolist-top').forEach(b => b.insertAdjacentHTML('afterend',
      `<p class="ok-note rc-added" role="status">${esc(t)}${link ? ' <button type="button" class="link rc-goshop">Visa inköpslistan</button>' : ''}</p>`));
    document.querySelectorAll('.rc-goshop').forEach(b => b.onclick = () => { V.tab = 'shop'; render(); window.scrollTo(0, 0); });
    toastMsg(t);
  };
  document.querySelectorAll('.rc-tolist-top').forEach(b => b.onclick = () => tl && tl.onclick());
  // Antalet på knappen följer vad som är ibockat.
  const recount = () => { const n = document.querySelectorAll('#rc-ings input:checked').length;
    document.querySelectorAll('.rc-tolist-top').forEach(b => { b.textContent = n ? `Lägg ${n} ${n === 1 ? 'vara' : 'varor'} i inköpslistan` : 'Inget ibockat'; b.disabled = !n; }); };
  document.querySelectorAll('#rc-ings input').forEach(c => c.onchange = recount);
  $('#rc-edit').onclick = () => openForm(r);
  $('#rc-del').onclick = () => { V.confirmDelete = true; renderDetail(); $('#rc-del-yes').focus(); };
  $('#rc-del-no').onclick = () => { V.confirmDelete = false; renderDetail(); };
  $('#rc-del-yes').onclick = () => {
    D.recipes = D.recipes.filter(x => x.id !== r.id);
    if (save()) { V.detail = null; V.confirmDelete = false; render(); msg(`”${r.name}” togs bort.`); }
  };
}
function toastMsg(t) {
  const el = $('#rc-toast'); if (!el) return;
  el.textContent = t; el.hidden = false;
  clearTimeout(toastMsg.t); toastMsg.t = setTimeout(() => { el.hidden = true; }, 3500);
}

// ---------- Nytt / ändra recept ----------
function openForm(r) {
  V.editing = r ? r.id : 'new';
  $('#rc-form-h').textContent = r ? 'Ändra recept' : 'Nytt recept';
  $('#rcf-name').value = r ? r.name : '';
  $('#rcf-cat').value = r ? r.category : 'mat';
  $('#rcf-portions').value = r && r.portions ? r.portions : '';
  $('#rcf-ings').value = r ? r.ingredients.join('\n') : '';
  $('#rcf-text').value = r ? r.instructions : '';
  $('#rcf-source').value = r ? r.source : '';
  $('#rcf-url').value = r ? r.url : '';
  $('#rcf-paste').value = ''; $('#rcf-paste-url').value = ''; $('#rcf-paste-msg').textContent = ''; $('#rcf-paste-box').open = !r;
  $('#rcf-error').hidden = true; $('#rcf-name').removeAttribute('aria-invalid');
  render();
  $('#rcf-name').focus();
}
function closeForm() { V.editing = null; render(); }
function submitForm(e) {
  e.preventDefault();
  const name = $('#rcf-name').value.trim();
  if (!name) { $('#rcf-error').hidden = false; $('#rcf-name').setAttribute('aria-invalid', 'true'); $('#rcf-name').focus(); return; }
  const old = V.editing !== 'new' ? D.recipes.find(x => x.id === V.editing) : null;
  const rec = R.cleanRecipe({
    id: old ? old.id : undefined, favorite: old ? old.favorite : false, createdAt: old ? old.createdAt : undefined, updatedAt: Date.now(),
    name, category: $('#rcf-cat').value, portions: $('#rcf-portions').value,
    ingredients: $('#rcf-ings').value, instructions: $('#rcf-text').value, source: $('#rcf-source').value, url: $('#rcf-url').value,
  });
  D.recipes = old ? D.recipes.map(x => x.id === old.id ? rec : x) : [...D.recipes, rec];
  if (!save()) return;
  V.editing = null; V.detail = rec.id; V.portions = null; render();
  toastMsg(old ? 'Receptet är ändrat.' : 'Receptet är sparat.');
}

// ---------- Import och export ----------
const htmlToText = html => {
  const doc = new DOMParser().parseFromString('<body>' + html.replace(/<\/(p|li|h\d|ul|ol)>/gi, '</$1>\n').replace(/<br\s*\/?>/gi, '\n') + '</body>', 'text/html');
  doc.querySelectorAll('li').forEach(li => li.prepend('• '));
  return doc.body.textContent.replace(/\n{3,}/g, '\n\n').trim();
};
async function importFile(file) {
  msg('');
  try {
    if (file.size > 5e6) throw new Error('Filen är för stor (max 5 MB).');
    const data = JSON.parse(await file.text());
    const { recipes, skipped, list } = R.parseImport(data, htmlToText);
    const m = R.mergeRecipes(D.recipes, recipes);
    D.recipes = m.recipes;
    const l = R.addToList(D.list, list, typeof data.listFor === 'string' ? data.listFor.slice(0, 120) : '');
    D.list = l.list;
    if (!save()) return;
    render();
    msg(`${m.added} nya recept importerades.` + (m.updated ? ` ${m.updated} uppdaterades.` : '') + (m.kept ? ` ${m.kept} fanns redan i samma eller nyare version och lämnades orörda.` : '') + (skipped ? ` ${skipped} poster hoppades över.` : '') + (l.added ? ` ${l.added} varor lades i inköpslistan.` : ''));
  } catch (e) { msg('Importen misslyckades: ' + (e instanceof SyntaxError ? 'filen är inte giltig JSON.' : e.message) + ' Inget ändrades.'); }
}
function exportFile() {
  const blob = new Blob([JSON.stringify(R.exportRecipes(D.recipes, Date.now()), null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `koket-recept-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  msg(`${D.recipes.length} recept exporterades. Spara filen i Köket-mappen i Google Drive.`);
}

// ---------- Inköpslista ----------
function renderShop() {
  const open = D.list.filter(x => !x.done), done = D.list.filter(x => x.done);
  const slut = outOfStock();
  const row = x => `<label class="pack"><input type="checkbox" data-id="${esc(x.id)}" ${x.done ? 'checked' : ''}><span class="${x.done ? 'rc-done' : ''}">${esc(x.text)}${x.recipe ? ` <span class="muted small">(${esc(x.recipe)})</span>` : ''}</span></label>`;
  $('#rc-shop-pane').innerHTML = `
    <form id="rc-add" class="row"><input id="rc-add-text" placeholder="Lägg till vara" aria-label="Lägg till vara" autocomplete="off"><button type="submit">Lägg till</button></form>
    ${slut.length ? `<button type="button" id="rc-slut" class="wide">Lägg till det som är slut i lagret (${slut.length})</button>` : ''}
    <div class="existing">${open.map(row).join('') || '<p class="muted">Inköpslistan är tom.</p>'}</div>
    ${done.length ? `<h3 class="sec-h">Avbockat (${done.length})</h3><div class="existing">${done.map(row).join('')}</div>` : ''}
    <div class="row wrap rc-actions">
      ${open.length ? '<button type="button" id="rc-copy" class="primary">Kopiera listan</button>' : ''}
      ${done.length ? '<button type="button" id="rc-clear-done">Ta bort avbockade</button>' : ''}
      ${D.list.length ? '<button type="button" id="rc-clear-all">Töm listan</button>' : ''}
    </div>
    <div id="rc-clear-confirm" class="warn" hidden><p>Töm hela inköpslistan?</p><div class="row wrap"><button type="button" id="rc-clear-yes" class="primary">Töm</button><button type="button" id="rc-clear-no">Avbryt</button></div></div>
    <p class="muted small">Kopiera listan och klistra in den hos Claude för prisjämförelse mellan butikerna.</p>`;
  $('#rc-add').onsubmit = e => {
    e.preventDefault();
    const t = $('#rc-add-text').value.trim(); if (!t) return;
    D.list = R.addToList(D.list, [t], '').list; save(); renderShop(); render(); $('#rc-add-text').focus();
  };
  $('#rc-shop-pane').querySelectorAll('input[type=checkbox]').forEach(c => c.onchange = () => {
    const it = D.list.find(x => x.id === c.dataset.id); if (!it) return;
    it.done = c.checked; save(); render();
  });
  const sl = $('#rc-slut');
  if (sl) sl.onclick = () => { const res = R.addToList(D.list, slut, 'slut i lagret'); D.list = res.list; save(); render(); toastMsg(res.added ? `${res.added} varor lades till.` : 'De fanns redan i listan.'); };
  const cp = $('#rc-copy');
  if (cp) cp.onclick = async () => {
    const text = R.listAsText(D.list);
    try { await navigator.clipboard.writeText(text); toastMsg('Listan är kopierad.'); }
    catch { const ta = document.createElement('textarea'); ta.value = text; document.body.append(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); toastMsg(ok ? 'Listan är kopierad.' : 'Kunde inte kopiera.'); }
  };
  const cd = $('#rc-clear-done');
  if (cd) cd.onclick = () => { D.list = D.list.filter(x => !x.done); save(); render(); };
  const ca = $('#rc-clear-all');
  if (ca) ca.onclick = () => { $('#rc-clear-confirm').hidden = false; $('#rc-clear-yes').focus(); };
  $('#rc-clear-no').onclick = () => { $('#rc-clear-confirm').hidden = true; };
  $('#rc-clear-yes').onclick = () => { D.list = []; save(); render(); };
}

// ---------- Start ----------
load();
document.querySelectorAll('#rc-tabs button').forEach(b => b.onclick = () => { V.tab = b.dataset.t; render(); });
$('#rc-cats').onclick = e => { const b = e.target.closest('button[data-c]'); if (b) { V.cat = b.dataset.c; renderList(); } };
$('#rc-filter').oninput = () => { renderList(); updateIca(); };
const updateIca = () => { const q = $('#rc-filter').value.trim(); $('#rc-ica').href = R.icaSearchUrl(q); $('#rc-ica').textContent = q ? `Sök ”${q}” på ICA Recept ↗` : 'Hitta recept på ICA ↗'; };
$('#rcf-paste-go').onclick = () => {
  const p = R.parsePastedRecipe($('#rcf-paste').value), url = $('#rcf-paste-url').value.trim();
  if (!p.name && !p.ingredients.length) { $('#rcf-paste-msg').textContent = 'Klistra in receptets text först.'; return; }
  if (p.name) $('#rcf-name').value = p.name;
  if (p.portions) $('#rcf-portions').value = p.portions;
  if (p.ingredients.length) $('#rcf-ings').value = p.ingredients.join('\n');
  if (p.instructions) $('#rcf-text').value = p.instructions;
  if (url) $('#rcf-url').value = url;
  if (/ica\.se/i.test(url) || !$('#rcf-source').value) $('#rcf-source').value = /ica\.se/i.test(url) ? 'ICA Recept' : $('#rcf-source').value;
  $('#rcf-paste-msg').textContent = `Hittade ${p.ingredients.length} ingredienser${p.portions ? ' och ' + p.portions + ' portioner' : ''}. Kontrollera fälten nedan och tryck Spara recept.`;
  $('#rcf-paste-box').open = false; $('#rcf-name').focus();
};
$('#rc-sort').onchange = renderList;
$('#rc-items').onclick = e => { const b = e.target.closest('.rc-item'); if (b) { V.detail = b.dataset.id; V.portions = null; V.confirmDelete = false; msg(''); render(); window.scrollTo(0, 0); } };
$('#rc-new').onclick = () => openForm(null);
$('#rc-import-btn').onclick = () => $('#rc-import').click();
$('#rc-import').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importFile(f); };
$('#rc-export').onclick = exportFile;
$('#rc-form').onsubmit = submitForm;
$('#rcf-cancel').onclick = closeForm;
window.__recipes = { get data() { return D; }, render };
