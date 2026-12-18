import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 412, height: 900 } });
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
// OFF blockeras i denna miljö -> simulera svar
await p.route('https://world.openfoodfacts.org/**', r => {
  if (r.request().url().includes('7310865004703')) r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 1, product: { product_name_sv: 'Mellanmjölk 1,5 %', brands: 'Arla', quantity: '1,5 l', categories_tags: ['en:dairies', 'en:milks'] } }) });
  else r.fulfill({ status: 404, body: '{}' });
});
await p.goto('http://localhost:8765/');
await p.waitForTimeout(500);
// 1) känd i OFF
await p.fill('#manual-code', '7310865004703'); await p.click('#manual-form button');
await p.waitForSelector('#card:not([hidden])');
console.log('kort:', await p.textContent('#p-name'), '|', await p.textContent('#p-source'), '| plats:', await p.textContent('#place-buttons .on'));
await p.click('#level-buttons button:nth-child(5)');
await p.waitForTimeout(300); console.log('toast:', await p.textContent('#toast-text'));
// 2) samma igen -> dubbelvarning
await p.fill('#manual-code', '7310865004703'); await p.click('#manual-form button');
await p.waitForSelector('#card:not([hidden])');
console.log('dubbelvarning synlig:', await p.isVisible('#dup-warning'), '| källa nu:', await p.textContent('#p-source'));
await p.click('#qty-plus'); await p.click('#level-buttons button:nth-child(3)');
// ångra
await p.click('#toast-undo');
// 3) okänd vara
await p.fill('#manual-code', '96385074'); await p.click('#manual-form button');
await p.waitForSelector('#new-product:not([hidden])');
await p.fill('#np-name', 'Frysta ärtor'); await p.selectOption('#np-cat', 'frys'); await p.click('#new-product button[type=submit]');
await p.waitForSelector('#card:not([hidden])');
console.log('ny vara plats:', await p.textContent('#place-buttons .on'));
await p.click('#level-buttons button:nth-child(4)');
// 4) ogiltig
await p.fill('#manual-code', '7310865004704'); await p.click('#manual-form button');
console.log('ogiltig:', await p.textContent('#scan-status'));
// lager
await p.click('nav button[data-view=stock]');
console.log('lager:', (await p.textContent('#stock-list')).replace(/\s+/g, ' ').slice(0, 200));
await p.screenshot({ path: '/home/user/ptest/lager.png' });
await p.click('nav button[data-view=settings]');
console.log('mer:', (await p.textContent('#view-settings')).replace(/\s+/g, ' ').slice(0, 400));
// reload -> persistens
await p.reload(); await p.waitForTimeout(500); await p.click('nav button[data-view=stock]');
console.log('efter omladdning, antal poster:', await p.locator('#stock-list .item').count());
await p.click('nav button[data-view=scan]');
await p.fill('#manual-code', '7310865004703'); await p.click('#manual-form button'); await p.waitForSelector('#card:not([hidden])');
await p.screenshot({ path: '/home/user/ptest/kort.png' });
console.log('fel:', errs);
await b.close();
