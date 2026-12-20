// Enhetstester för receptlogiken (node tests/recept.test.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../test/recipes-core.js';

test('mängder: bråk, intervall, ca', () => {
  assert.equal(R.scaleLine('3½ dl vetemjöl', 2), '7 dl vetemjöl');
  assert.equal(R.scaleLine('½–1 dl grädde', 2), '1–2 dl grädde');
  assert.equal(R.scaleLine('ca 8 dl mjöl', 0.5), 'ca 4 dl mjöl');
  assert.equal(R.scaleLine('0,75 dl crème fraiche', 1), '0,75 dl crème fraiche');
  assert.equal(R.scaleLine('salt', 3), 'salt');
  assert.equal(R.scaleLine('400 g nötfärs', 1.5), '600 g nötfärs');
});
test('ingrediensnamn', () => {
  assert.equal(R.ingredientName('1 bit ädelost, ca 150 g'), 'ädelost');
  assert.equal(R.ingredientName('1 liten gul lök'), 'gul lök');
  assert.equal(R.ingredientName('200 g smör (smältes)'), 'smör');
  assert.ok(R.isBasic('svartpeppar eller vitpeppar'));
  assert.ok(!R.isBasic('smör'));
});
test('matchning mot lagret (huvudordet sist)', () => {
  const stock = [{ name: 'Arla Mellanmjölk 1,5 %', level: 50 }, { name: 'Matlagningsgrädde 15%', level: 75 }, { name: 'Lökpulver', level: 100 }];
  assert.equal(R.matchStock('mjölk', stock).name, 'Arla Mellanmjölk 1,5 %');
  assert.equal(R.matchStock('vispgrädde', stock).name, 'Matlagningsgrädde 15%');
  assert.equal(R.matchStock('gul lök', stock), null);
  const s = R.recipeStatus({ ingredients: ['2 dl mjölk', 'salt', '1 gul lök'] }, stock);
  assert.deepEqual([s.have, s.total], [1, 2]);
});
test('import: Receptsnurran, eget format, skräp', () => {
  const sn = [{ n: 'Test', c: 'mat', b: 4, i: ['1 dl mjölk'], h: '<p>Koka<script>x</script></p>', r: 'sida 1', o: ['Not'] }];
  const { recipes } = R.parseImport(sn, h => h.replace(/<[^>]+>/g, ''));
  assert.equal(recipes[0].name, 'Test'); assert.equal(recipes[0].portions, 4); assert.match(recipes[0].instructions, /Obs: Not/);
  const again = R.parseImport(sn, h => h).recipes;
  assert.equal(again[0].id, recipes[0].id, 'samma id vid ny import');
  const m = R.mergeRecipes(recipes, again); assert.deepEqual([m.added, m.kept], [0, 1]);
  assert.throws(() => R.parseImport({ x: 1 }, h => h));
  assert.throws(() => R.parseImport([{ name: '' }], h => h));
  const own = R.parseImport(R.exportRecipes(recipes, 0), h => h).recipes;
  assert.equal(own[0].id, recipes[0].id);
  assert.equal(R.cleanRecipe({ name: 'x', url: 'javascript:alert(1)' }).url, '');
});
test('inköpslista: inga dubbletter, text för kopiering', () => {
  let { list, added } = R.addToList([], ['1 dl mjölk', '1 DL mjölk', ''], 'Pannkakor');
  assert.equal(added, 1);
  ({ list, added } = R.addToList(list, ['smör'], ''));
  assert.equal(R.listAsText(list), '- 1 dl mjölk (Pannkakor)\n- smör');
});

test('mängd hemma räcker / räcker inte', () => {
  assert.deepEqual(R.parseSize('12×33 cl'), { unit: 'ml', value: 3960 });
  assert.deepEqual(R.parseSize('ca 1 kg'), { unit: 'g', value: 1000 });
  assert.equal(R.parseSize('1 påse'), null);
  assert.deepEqual(R.needOf('2 msk smör'), { unit: 'ml', value: 30 });
  assert.deepEqual(R.needOf('3 ägg'), { unit: 'st', value: 3 });
  assert.equal(R.needOf('1 paket smördeg'), null);
  const st = R.stockByProduct([{ key: 'a', level: 25 }, { key: 'b', level: 50 }, { key: 'c', level: 100 }, { key: 'c', level: 50 }],
    { a: { name: 'Nötfärs 12%', size: '1 kg' }, b: { name: 'Vispgrädde 35%', size: '5 dl' }, c: { name: 'Ägg 10-p', size: '10 st' } });
  const s = R.recipeStatus({ ingredients: ['400 g nötfärs', '1 dl grädde', '2 dl grädde', '3 ägg', 'salt'] }, st);
  assert.deepEqual(s.rows.map(r => r.enough), [false, false, false, true, null]);
  assert.deepEqual([s.have, s.short, s.total], [1, 3, 4]);
});

test('import uppdaterar bara när filen är nyare', () => {
  const a = R.cleanRecipe({ id: 'r1', name: 'Kaka', favorite: true });
  const newer = R.cleanRecipe({ id: 'r1', name: 'Kaka v2', updatedAt: 100 });
  let m = R.mergeRecipes([a], [newer]);
  assert.deepEqual([m.added, m.updated, m.kept], [0, 1, 0]);
  assert.equal(m.recipes[0].name, 'Kaka v2'); assert.equal(m.recipes[0].favorite, true);
  const own = { ...m.recipes[0], name: 'Egen', updatedAt: 200 };
  m = R.mergeRecipes([own], [newer]);
  assert.deepEqual([m.updated, m.kept], [0, 1]); assert.equal(m.recipes[0].name, 'Egen');
});

test('import kan lägga varor i inköpslistan', () => {
  const r = R.parseImport({ format: 'koket-recept', recipes: [{ name: 'X' }], list: ['Chilisås', 3, ''] }, h => h);
  assert.deepEqual(r.list, ['Chilisås']);
});

test('slut i lagret: bara uttryckligen slutmarkerade varor (INTEGRATION-001)', () => {
  const ev = [
    { id: '1', type: 'add', itemId: 'a', data: { key: 'mjolk', level: 100 } },
    { id: '2', type: 'update', itemId: 'a', data: { level: 0 } },          // mjölk slut
    { id: '3', type: 'add', itemId: 'b', data: { key: 'smor', level: 50 } },
    { id: '4', type: 'remove', itemId: 'b' },                               // borttagen, inte slut
    { id: '5', type: 'add', itemId: 'c', data: { key: 'ost', level: 100 } },
    { id: '6', type: 'update', itemId: 'c', data: { level: 0 } },
    { id: '7', type: 'undo', target: '6' },                                 // ångrad slutmarkering
    { id: '8', type: 'out', data: { key: 'lok' } },                         // noterad som slut
    { id: '9', type: 'add', itemId: 'd', data: { key: 'agg', level: 100 } },
    { id: '10', type: 'update', itemId: 'd', data: { level: 0 } },
    { id: '11', type: 'add', itemId: 'e', data: { key: 'agg', level: 100 } }, // ny förpackning finns → inte slut
  ];
  assert.deepEqual(R.outOfStockKeys(ev, new Set(['ost', 'agg'])).sort(), ['lok', 'mjolk']);
});

test('borttagen förpackning blir inte slut av en senare nivå 0 (ChatGPT P2-2)', () => {
  const ev = [
    { id: '1', type: 'add', itemId: 'a', data: { key: 'mjolk', level: 100 } },
    { id: '2', type: 'remove', itemId: 'a' },
    { id: '3', type: 'update', itemId: 'a', data: { level: 0 } },
  ];
  assert.deepEqual(R.outOfStockKeys(ev, new Set()), []);
});

test('korta ingrediensord matchar bara hela ord (ris ≠ sparris)', () => {
  const stock = [{ name: 'Grön sparris fryst', level: 100 }, { name: 'Jasminris', level: 100 }];
  assert.equal(R.matchStock('ris', [stock[0]]), null);
  assert.equal(R.matchStock('ris', [{ name: 'Ris jasmin', level: 100 }]).name, 'Ris jasmin');
});
test('matchning: allmänna huvudord, böjningar, tillagningsord', () => {
  const stock = [{ name: 'Bakpulver', level: 100 }, { name: 'Banan i klase', level: 100 }, { name: 'Rosta', level: 100 }, { name: 'Vaniljsocker', level: 100 }];
  assert.equal(R.matchStock('currypulver', stock), null, 'currypulver är inte bakpulver');
  assert.equal(R.matchStock('strösocker', stock), null, 'strösocker är inte vaniljsocker');
  assert.equal(R.matchStock('bananer', stock).name, 'Banan i klase');
  assert.equal(R.matchStock('rostade saltade jordnötter', stock), null, '"rostade" är inte varan Rosta');
});
