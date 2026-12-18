import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from './core.js';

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
