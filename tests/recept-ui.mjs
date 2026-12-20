// Webbläsartest för receptfliken (node tests/recept-ui.mjs [importfil]). Server: python3 -m http.server 8770 i repots rot.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('playwright-core'); }
const BASE = process.env.BASE || 'http://localhost:8770/test/';
const FILE = process.argv[2];
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FEL  ') + m); if (!c) process.exitCode = 1; };
const browser = await pw.chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 412, height: 900 }, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
await ctx.addInitScript(() => { window.__KOKET_TEST = true; });
await ctx.route('https://world.openfoodfacts.org/**', r => r.request().url().includes('7310865004703')
  ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 1, product: { product_name_sv: 'Mellanmjölk 1,5 %', brands: 'Arla', quantity: '1,5 l', categories_tags: ['en:dairies'] } }) })
  : r.fulfill({ status: 404, body: '{}' }));
const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(BASE); await p.waitForFunction(() => document.documentElement.dataset.ready === '1');
// lägg mjölk i lagret
await p.fill('#manual-code', '7310865004703'); await p.click('#manual-form button[type=submit]');
await p.waitForSelector('#card:not([hidden])'); await p.click('#level-buttons button:has-text("50")');
await p.waitForTimeout(400);
await p.click('nav button[data-view=recipes]');
ok(await p.isVisible('#view-recipes'), 'Receptfliken visas');
ok((await p.textContent('#rc-items')).includes('Inga recept ännu'), 'Tom lista förklarar vad man kan göra');
// eget recept
await p.click('#rc-new'); await p.click('#rc-form button[type=submit]');
ok(await p.isVisible('#rcf-error'), 'Namn krävs');
await p.fill('#rcf-name', 'Pannkakor'); await p.fill('#rcf-portions', '4');
await p.fill('#rcf-ings', '3 ägg\n3 dl vetemjöl\n6 dl mjölk\n½ tsk salt'); await p.fill('#rcf-text', 'Vispa <b>ihop</b>.');
await p.click('#rc-form button[type=submit]');
await p.waitForSelector('#rc-detail:not([hidden])');
const det = await p.textContent('#rc-detail');
ok(det.includes('räcker: Mellanmjölk 1,5 %, ca 7½ dl'), 'Mjölk matchas och räcker (6 dl av 7,5 dl): ' + det.match(/räck[^\n]*/)?.[0]);
ok(det.includes('Vispa <b>ihop</b>.'), 'Instruktionstext visas som text (ingen HTML)');
await p.click('#rc-pplus'); await p.click('#rc-pplus'); await p.click('#rc-pplus'); await p.click('#rc-pplus');
ok((await p.textContent('#rc-ings')).includes('6 dl vetemjöl'), 'Portioner 4→8 dubblar mängder');
ok((await p.textContent('#rc-ings')).includes('räcker inte: har Mellanmjölk 1,5 %, ca 7½ dl, behöver 12 dl'), 'Vid 8 portioner räcker mjölken inte');
ok(await p.isChecked('#rc-ings input[data-i="2"]'), 'Mjölken förbockas för köp');
ok((await p.textContent('#rc-sum')).includes('varav 1 som finns hemma men inte räcker'), 'Sammanfattning om det som inte räcker');
const topBefore = await p.textContent('.rc-tolist-top');
await p.uncheck('#rc-ings input[data-i="0"]');
ok(/Lägg 2 varor/.test(await p.textContent('.rc-tolist-top')) && /Lägg 3 varor/.test(topBefore), 'Knappens antal följer ibockningen (P2-1): ' + topBefore + ' → ' + await p.textContent('.rc-tolist-top'));
await p.check('#rc-ings input[data-i="0"]');
await p.click('.rc-tolist-top'); await p.waitForTimeout(100);
ok((await p.textContent('#rc-detail')).includes('varor lades i inköpslistan'), 'Bekräftelse vid knappen');
await p.click('#rc-tabs [data-t=shop]');
const shop = await p.textContent('#rc-shop-pane');
ok(shop.includes('6 ägg') && shop.includes('6 dl vetemjöl') && shop.includes('12 dl mjölk (hemma ca 7½ dl)') && !shop.includes('salt'), 'Inköpslistan får saknade varor och mjölken som inte räcker, inte salt');
await p.click('#rc-copy'); const clip = await p.evaluate(() => navigator.clipboard.readText());
ok(clip.startsWith('- 6 ägg (Pannkakor)'), 'Kopiera listan ger text');
await p.click('#rc-shop-pane input[type=checkbox]'); ok((await p.textContent('#rc-shop-pane')).includes('Avbockat (1)'), 'Avbockning');
// lagring överlever omladdning
await p.reload(); await p.waitForFunction(() => document.documentElement.dataset.ready === '1');
await p.click('nav button[data-view=recipes]');
ok((await p.textContent('#rc-items')).includes('Pannkakor'), 'Receptet finns kvar efter omladdning');
if (FILE) {
  await p.setInputFiles('#rc-import', FILE); await p.waitForTimeout(500);
  const m1 = await p.textContent('#rc-msg'); ok(/140 nya recept/.test(m1), 'Import: ' + m1);
  await p.setInputFiles('#rc-import', FILE); await p.waitForTimeout(500);
  ok(/0 nya recept.*140 fanns redan/.test(await p.textContent('#rc-msg')), 'Ny import ger inga dubbletter');
  await p.click('#rc-cats [data-c=fika]'); ok(/56 recept/.test(await p.textContent('#rc-items')), 'Kategorifilter fika');
  await p.click('#rc-cats [data-c=alla]'); await p.fill('#rc-filter', 'köttfärs');
  const n = (await p.textContent('#rc-items')).match(/(\d+) recept/); ok(n && +n[1] > 3, 'Sök på ingrediens: ' + (n && n[0]));
  await p.fill('#rc-filter', 'köttfärs grädde'); const n2 = (await p.textContent('#rc-items')).match(/(\d+) recept/);
  ok(n2 && +n2[1] >= 1 && +n2[1] < +n[1], 'Sök på två ord smalnar av: ' + (n2 && n2[0]));
  await p.fill('#rc-filter', 'creme fraiche'); ok(/\d+ recept/.test(await p.textContent('#rc-items')), 'Sök utan accent hittar crème fraiche');
  await p.fill('#rc-filter', ''); await p.selectOption('#rc-sort', 'have');
  await p.click('.rc-item >> nth=0'); await p.click('#rc-fav');
  await p.click('#rc-back'); await p.click('#rc-cats [data-c=fav]'); ok(/1 recept/.test(await p.textContent('#rc-items')), 'Favorit');
  await p.screenshot({ path: '/tmp/rc-list.png', fullPage: false });
  await p.click('#rc-cats [data-c=alla]'); await p.fill('#rc-filter', 'Festbiffar'); await p.click('.rc-item >> nth=0');
  await p.screenshot({ path: '/tmp/rc-detail.png', fullPage: true });
}
// klistra in recept från ICA
await p.click('nav button[data-view=recipes]'); await p.click('#rc-tabs [data-t=list]');
if (await p.isVisible('#rc-back')) await p.click('#rc-back');
await p.fill('#rc-filter', 'lax');
ok((await p.getAttribute('#rc-ica', 'href')).includes('site%3Aica.se%2Frecept%20lax'), 'ICA-sökning följer sökfältet');
await p.fill('#rc-filter', '');
ok(await p.getAttribute('#rc-ica', 'href') === 'https://www.ica.se/recept/', 'ICA-länk utan sökord');
await p.click('#rc-new'); ok(await p.isVisible('#rcf-paste'), 'Inklistringsrutan är öppen för nytt recept');
await p.fill('#rcf-paste', 'Krämig kycklinggryta\n4.5\nSpara\n4 portioner\nIngredienser\n600 g kycklingfilé\n2 dl grädde\nGör så här\n1. Stek kycklingen.\n2. Häll på grädde.');
await p.fill('#rcf-paste-url', 'https://www.ica.se/recept/kramig-kycklinggryta-123/');
await p.click('#rcf-paste-go');
ok(await p.inputValue('#rcf-name') === 'Krämig kycklinggryta' && await p.inputValue('#rcf-portions') === '4' && await p.inputValue('#rcf-ings') === '600 g kycklingfilé\n2 dl grädde' && await p.inputValue('#rcf-source') === 'ICA Recept', 'Inklistrat ICA-recept fyller fälten');
await p.click('#rc-form button[type=submit]'); await p.waitForSelector('#rc-detail:not([hidden])');
ok((await p.textContent('#rc-detail')).includes('ICA Recept'), 'ICA-recept sparat med källa och länk');
// lagret orört av receptdelen; övriga flikar fungerar
await p.click('nav button[data-view=stock]'); ok((await p.textContent('#stock-list')).includes('Mellanmjölk'), 'Lagret visas som förut');
ok(errs.length === 0, 'Inga sidfel ' + errs.join('; '));
await browser.close();
