import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../test/core.js';

test('V01 checksiffra EAN-13/EAN-8/UPC-A', () => {
  assert.equal(C.gtinCheckDigitOk('7310865004703'), true);  // giltig EAN-13
  assert.equal(C.gtinCheckDigitOk('7310865004704'), false); // fel checksiffra
  assert.equal(C.gtinCheckDigitOk('96385074'), true);       // giltig EAN-8
  assert.equal(C.gtinCheckDigitOk('036000291452'), true);   // giltig UPC-A
  assert.equal(C.gtinCheckDigitOk('12345'), false);
  assert.equal(C.gtinCheckDigitOk('abc'), false);
});

test('V01 UPC-A normaliseras till EAN-13', () => {
  assert.equal(C.parseCode('036000291452').key, '0036000291452');
});

test('V01 butiksintern kod 2x: nyckel = 7 första siffror, värde separat', () => {
  // bygg giltig kod 2312345 01990 + checksiffra
  const base = '231234501990';
  let s = 0; base.split('').map(Number).reverse().forEach((d, i) => s += d * (i % 2 ? 1 : 3));
  const code = base + ((10 - s % 10) % 10);
  const r = C.parseCode(code);
  assert.equal(r.ok, true); assert.equal(r.internal, true);
  assert.equal(r.key, 'int:2312345'); assert.equal(r.embedded, 1990);
});

test('V05 platsförslag: senaste val > kategoristatistik > kategoritabell', () => {
  assert.equal(C.suggestPlace({ categories: ['en:frozen-foods'] }, {}), 'frys');
  assert.equal(C.suggestPlace({ categories: ['en:dairies', 'en:milks'] }, {}), 'kyl');
  assert.equal(C.suggestPlace({ categories: ['en:pastas'] }, {}), 'skafferi');
  assert.equal(C.suggestPlace({ category: 'en:breads', categories: ['en:breads'] }, { 'en:breads': { frys: 3, skafferi: 1 } }), 'frys');
  assert.equal(C.suggestPlace({ lastPlace: 'kyl', category: 'en:breads' }, { 'en:breads': { frys: 3 } }), 'kyl');
  assert.equal(C.suggestPlace(null, {}), 'skafferi');
});

test('V05 lär sig av val', () => {
  let st = {};
  st = C.recordPlaceChoice(st, 'en:breads', 'frys');
  st = C.recordPlaceChoice(st, 'en:breads', 'frys');
  assert.deepEqual(st, { 'en:breads': { frys: 2 } });
  assert.deepEqual(C.recordPlaceChoice(st, '', 'kyl'), st);
});

test('V14 dubbelskydd inom 10 s', () => {
  const last = { key: 'A', at: 1000 };
  assert.equal(C.isProbableDuplicate(last, 'A', 5000), true);
  assert.equal(C.isProbableDuplicate(last, 'A', 11001), false);
  assert.equal(C.isProbableDuplicate(last, 'B', 5000), false);
  assert.equal(C.isProbableDuplicate(null, 'A', 5000), false);
});

const ev = (id, type, itemId, data, target) => ({ id, at: Number(id.slice(1)) * 1000, type, itemId, data, target });

test('V06/V15 händelselogg, flera förpackningar och ångra', () => {
  const log = [
    ev('e1', 'add', 'i1', { key: 'A', place: 'kyl', level: 100 }),
    ev('e2', 'add', 'i2', { key: 'A', place: 'kyl', level: 100 }),
    ev('e3', 'update', 'i1', { level: 50 }),
  ];
  let inv = C.buildInventory(log);
  assert.equal(inv.length, 2);
  assert.equal(inv.find(i => i.id === 'i1').level, 50);
  log.push(ev('e4', 'undo', null, null, 'e3'));
  inv = C.buildInventory(log);
  assert.equal(inv.find(i => i.id === 'i1').level, 100);
  assert.equal(C.lastUndoable(log).id, 'e2');
  log.push(ev('e5', 'undo', null, null, 'e2'));
  assert.equal(C.buildInventory(log).length, 1);
});

test('V03 SLUT tar bort förpackningen', () => {
  const log = [ev('e1', 'add', 'i1', { key: 'A', place: 'kyl', level: 100 }), ev('e2', 'update', 'i1', { level: 0 })];
  assert.equal(C.buildInventory(log).length, 0);
});

test('V07 exakt mängd ersätter nivå', () => {
  const log = [ev('e1', 'add', 'i1', { key: 'A', place: 'skafferi', level: null, amount: 750, unit: 'g' })];
  assert.equal(C.buildInventory(log)[0].amount, 750);
});

test('V16/V17 osäkra och gamla saldon', () => {
  const D = 86400000, now = 200 * D;
  assert.deepEqual(C.itemFlags({ place: 'kyl', confirmedAt: now - 15 * D, createdAt: now - 15 * D }, now), ['osäker', 'gammal']);
  assert.deepEqual(C.itemFlags({ place: 'frys', confirmedAt: now - 15 * D, createdAt: now - 15 * D }, now), []);
  assert.deepEqual(C.itemFlags({ place: 'skafferi', confirmedAt: now, createdAt: now, bestBefore: '1970-01-02' }, now), ['passerat bäst före']);
});

test('V20 median', () => {
  assert.equal(C.median([]), null);
  assert.equal(C.median([3, 1, 2]), 2);
  assert.equal(C.median([1, 2, 3, 4]), 3);
});

test('V02 OFF-svar tolkas, okänt ger null', () => {
  assert.equal(C.productFromOFF('X', { status: 0 }), null);
  const p = C.productFromOFF('X', { status: 1, product: { product_name_sv: 'Mellanmjölk', brands: 'Arla, Arla Ko', quantity: '1,5 l', categories_tags: ['en:dairies', 'en:milks'] } });
  assert.equal(p.name, 'Mellanmjölk'); assert.equal(p.brand, 'Arla'); assert.equal(p.category, 'en:milks');
  assert.equal(C.suggestPlace(p, {}), 'kyl');
});

// ---------- Regressionstester enligt dokument 07 (logik) ----------
test('P0-02 validateBackup: giltig fil godkänns', () => {
  const d = { app: 'koket-002', version: 1, products: { A: { key: 'A', name: 'Mjölk' } },
    events: [ev('e1', 'add', 'i1', { key: 'A', place: 'kyl', level: 75 })], placeStats: {}, timings: [1200] };
  const v = C.validateBackup(d);
  assert.equal(v.ok, true); assert.deepEqual(v.summary, { products: 1, events: 1, items: 1 });
});
test('P0-02 validateBackup: events [null], fel version, okänd typ, dubbla id, brutna referenser avvisas', () => {
  const base = () => ({ app: 'koket-002', version: 1, products: { A: { key: 'A', name: 'Mjölk' } }, events: [ev('e1', 'add', 'i1', { key: 'A', place: 'kyl', level: 75 })] });
  const bad = [
    d => { d.events = [null]; }, d => { d.version = 2; }, d => { delete d.version; }, d => { d.app = 'x'; },
    d => { d.events.push({ ...d.events[0] }); }, d => { d.events[0].type = 'hack'; }, d => { d.events[0].data.place = 'garage'; },
    d => { d.events[0].data.level = 33; }, d => { d.events[0].data.key = 'B'; }, d => { d.events.push(ev('e2', 'update', 'iX', { level: 50 })); },
    d => { d.events.push(ev('e2', 'undo', null, null, 'nope')); }, d => { d.products.A.name = '   '; }, d => { d.products = []; },
    d => { d.events = {}; }, d => { d.timings = ['x']; }, d => { d.events[0].at = 'igår'; }, d => { d.events[0].data.amount = 12.5; d.events[0].data.level = null; },
  ];
  bad.forEach((mut, i) => { const d = base(); mut(d); assert.equal(C.validateBackup(d).ok, false, 'fall ' + i); });
  assert.equal(C.validateBackup(null).ok, false); assert.equal(C.validateBackup([]).ok, false);
});
test('P1-01 lastUndoable respekterar importgräns och undoTargets bara vald grupp', () => {
  const log = [{ ...ev('e1', 'add', 'i1', { key: 'A', place: 'kyl', level: 100 }), group: 'g1' }];
  assert.equal(C.lastUndoable(log, 5000), null);       // importerad händelse (at=1000) får inte ångras
  log.push({ ...ev('e9', 'add', 'i2', { key: 'A', place: 'kyl', level: 100 }), group: 'g2' });
  assert.equal(C.lastUndoable(log, 5000).id, 'e9');
  assert.deepEqual(C.undoTargets(log, 'g1').map(e => e.id), ['e1']);
  log.push(ev('e10', 'undo', null, null, 'e9'));
  assert.deepEqual(C.undoTargets(log, 'g2'), []);     // försenat klick ångrar inget annat
});
test('P1-02 planSlut tar bara från vald plats', () => {
  const inv = [{ id: 'k1', key: 'A', place: 'kyl', level: 100, createdAt: 1 }, { id: 'k2', key: 'A', place: 'kyl', level: 25, createdAt: 2 }];
  assert.deepEqual(C.planSlut(inv, 'A', 'frys', 1), { take: [], available: 0, requested: 1, elsewhere: { kyl: 2 } });
  assert.deepEqual(C.planSlut(inv, 'A', 'kyl', 1).take, ['k2']);           // lägst nivå först
  const p = C.planSlut(inv, 'A', 'kyl', 5); assert.equal(p.take.length, 2); assert.equal(p.available, 2); // fler än saldo
});
test('P1-04 parseAmount: ingen tyst avkortning', () => {
  assert.deepEqual(C.parseAmount('500', 'g'), { ok: true, value: 500 });
  assert.deepEqual(C.parseAmount('12,0', 'ml'), { ok: true, value: 12 });
  for (const s of ['12,5', '12.5', '0', '-3', 'abc', '', '1e3']) assert.equal(C.parseAmount(s, 'g').ok, false, s);
  for (const u of ['g', 'ml', 'st']) assert.equal(C.parseAmount('7', u).value, 7);
  assert.match(C.parseAmount('12.5', 'g').error, /hela gram/);
});
test('P2-01 cleanName avvisar tomt namn', () => {
  assert.equal(C.cleanName('    '), null); assert.equal(C.cleanName(''), null);
  assert.equal(C.cleanName('  Mjölk   1,5 % '), 'Mjölk 1,5 %');
});
test('P0-01 sortEvents ger samma ordning oavsett skrivordning', () => {
  const a = [ev('e2', 'add', 'i2', { key: 'B', place: 'kyl', level: 100 }), ev('e1', 'add', 'i1', { key: 'A', place: 'kyl', level: 100 })];
  assert.deepEqual(C.sortEvents(a).map(e => e.id), C.sortEvents([...a].reverse()).map(e => e.id));
});

// ---------- Omgranskning 09 ----------
const base09 = () => ({ app: 'koket-002', version: 1,
  products: { A: { key: 'A', name: 'Ost' } },
  events: [{ id: 'e1', at: 1, type: 'add', itemId: 'i1', data: { key: 'A', place: 'kyl', level: null, amount: 500, unit: 'g', bestBefore: null } }],
  placeStats: {}, timings: [] });
const withUpdate = data => { const d = base09(); d.events.push({ id: 'e2', at: 2, type: 'update', itemId: 'i1', data }); return d; };
test('N03 validateBackup avvisar ogiltiga ändringar', () => {
  assert.equal(C.validateBackup(base09()).ok, true);
  assert.equal(C.validateBackup(withUpdate({ amount: 250, unit: 'g', level: null })).ok, true);
  assert.equal(C.validateBackup(withUpdate({ level: 50, amount: null })).ok, true);
  assert.equal(C.validateBackup(withUpdate({})).ok, true); // bekräfta saldo
  for (const bad of [{ amount: -5, unit: 'g' }, { amount: 0, unit: 'g' }, { amount: 1.5, unit: 'g' }, { amount: '12', unit: 'g' },
    { amount: 5, unit: 'kg' }, { amount: 5 }, { bestBefore: 'igår' }, { bestBefore: '2026-02-30' }, { level: 50, rabatt: 1 }, [50], { level: 33 }, { place: 'källare' }]) {
    assert.equal(C.validateBackup(withUpdate(bad)).ok, false, JSON.stringify(bad));
  }
  const d = base09(); d.events[0].data.extra = 1; assert.equal(C.validateBackup(d).ok, false, 'okänt fält i add');
});
test('N03 itemProblem: slutligt lager kontrolleras', () => {
  assert.equal(C.itemProblem({ key: 'A', place: 'kyl', level: 50, amount: null }), null);
  assert.equal(C.itemProblem({ key: 'A', place: 'kyl', level: null, amount: 3, unit: 'st' }), null);
  assert.notEqual(C.itemProblem({ key: 'A', place: 'kyl', level: null, amount: -3, unit: 'st' }), null);
  assert.notEqual(C.itemProblem({ key: 'A', place: 'kyl', level: null, amount: null }), null);
  assert.notEqual(C.itemProblem({ key: 'A', place: 'vind', level: 50 }), null);
});
test('N07/N15 v20Stats räknar bara kamera + känd vara + ritad bekräftelse; validTiming kräver konsekventa poster', () => {
  const ok = (ms, x = {}) => ({ ms, method: 'camera', known: true, path: 'known', painted: true, ...x });
  const t = [900, ok(1000), ok(3000), { ms: 200, method: 'manual', known: true, path: 'known', painted: true },
    { ms: 5000, method: 'camera', known: false, path: 'new', painted: true }, ok(50, { painted: false })];
  const v = C.v20Stats(t);
  assert.equal(v.n, 2); assert.equal(v.median, 2000); assert.equal(v.p95, 3000); assert.equal(v.excluded, 4);
  const e = C.v20Stats([]); assert.equal(e.n, 0); assert.equal(e.median, null); assert.equal(e.p95, null); assert.equal(e.excluded, 0); // dok 13 avsnitt 7: återinförd
  assert.equal(C.validTiming(900), true); assert.equal(C.validTiming(ok(1)), true);
  assert.equal(C.validTiming(ok(-1)), false); assert.equal(C.validTiming(ok(1, { method: 'tv' })), false);
  // N15: motstridiga eller ofullständiga poster
  assert.equal(C.validTiming({ ms: 10, method: 'camera', known: true, path: 'new' }), false, 'path new men known, utan painted');
  assert.equal(C.validTiming({ ms: 1, method: 'camera', known: true }), false, 'saknar path och painted');
  assert.equal(C.validTiming(ok(1, { known: false })), false, 'known false men path known');
  assert.equal(C.validTiming(ok(1, { extra: 1 })), false, 'okänt fält');
  assert.equal(C.validTiming(ok(100, { attempts: 0 })), false); assert.equal(C.validTiming(ok(100, { attempts: 3, readyMs: 99 })), false);
  assert.equal(C.validTiming(ok(100, { attempts: 3, readyMs: 400 })), true);
  const d = base09(); d.timings = [900, ok(1000, { at: 1 })];
  assert.equal(C.validateBackup(d).ok, true, 'export med nya mätposter måste kunna importeras');
});

// ---------- Omgranskning 11 ----------
const P11 = { key: '2000000', name: 'Ost', category: 'local:mejeri', categories: ['local:mejeri'], source: 'egen', confirmed: true };
const ADD11 = (id, itemId, data, at = 1000) => ({ id, at, group: id, type: 'add', itemId, data: { key: '2000000', place: 'kyl', level: 50, amount: null, unit: null, bestBefore: null, ...data } });
const DS = events => ({ app: 'koket-002', version: 1, products: { '2000000': P11 }, events, placeStats: {}, timings: [] });
test('N15 eventErrors/validateBackup: nivå och mängd samtidigt avvisas', () => {
  assert.equal(C.validateBackup(DS([ADD11('a', 'i1', { level: 100, amount: 55, unit: 'g' })])).ok, false);
  assert.equal(C.validateBackup(DS([ADD11('a', 'i1', {}), { id: 'b', at: 2, group: 'b', type: 'update', itemId: 'i1', data: { level: 50, amount: 30, unit: 'g' } }])).ok, false);
  assert.equal(C.validateBackup(DS([ADD11('a', 'i1', { level: null, amount: 55, unit: 'g' })])).ok, true, 'enbart mängd är giltigt');
});
test('N11 sanitizeDataset: skadat innehåll rensas, rapporteras och resultatet klarar validateBackup', () => {
  const cases = {
    'update −5': [ADD11('a', 'i1', {}), { id: 'b', at: 2000, group: 'b', type: 'update', itemId: 'i1', data: { level: null, amount: -5, unit: 'g' } }],
    'nivå 33': [ADD11('a', 'i1', { level: 33 })],
    'enhet kg': [ADD11('a', 'i1', {}), { id: 'b', at: 2000, group: 'b', type: 'update', itemId: 'i1', data: { level: null, amount: 5, unit: 'kg' } }],
    'add utan produkt': [ADD11('a', 'i1', {}), ADD11('b', 'i2', { key: '9999999' })],
    'nivå+mängd': [ADD11('a', 'i1', { level: 50, amount: 5, unit: 'g' })],
    'okänt ångramål': [ADD11('a', 'i1', {}), { id: 'b', at: 2000, group: 'b', type: 'undo', target: 'zzz' }],
  };
  for (const [name, ev] of Object.entries(cases)) {
    const raw = { products: { '2000000': P11 }, events: ev, placeStats: {}, timings: [] };
    const { data, report } = C.sanitizeDataset(raw);
    assert.equal(C.reportHasIssues(report), true, name + ': ingen rapport');
    assert.equal(C.validateBackup(data).ok, true, name + ': ' + C.validateBackup(data).errors);
  }
  const clean = C.sanitizeDataset({ products: { '2000000': P11 }, events: [ADD11('a', 'i1', {})], placeStats: {}, timings: [] });
  assert.equal(C.reportHasIssues(clean.report), false, 'ren data får ingen varning');
  assert.equal(clean.data.events.length, 1);
});
test('N14 exportPayload: timings är tal (äldre versioner), timingDetails bär detaljer; återläsning ger samma', () => {
  const det = { ms: 800, method: 'camera', known: true, path: 'known', painted: true, at: 5, attempts: 2, readyMs: 900 };
  const S = { products: { '2000000': P11 }, events: [{ ...ADD11('a', 'i1', {}), seq: 0 }], placeStats: {}, timings: [700, det] };
  const out = C.exportPayload(S, '2026-12-18T00:00:00Z');
  assert.deepEqual(out.timings, [700, 800]); assert.deepEqual(out.timingDetails, [700, det]);
  assert.equal('seq' in out.events[0], false);
  assert.equal(C.validateBackup(out).ok, true);
  assert.deepEqual(C.importTimings(out), [700, det]);
  const bad = { ...out, timingDetails: [700, { ...det, ms: 801 }] };
  assert.equal(C.validateBackup(bad).ok, false, 'timingDetails som inte motsvarar timings avvisas');
  assert.deepEqual(C.importTimings({ timings: [1, 2] }), [1, 2]);
});
