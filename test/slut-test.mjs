import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 412, height: 900 } });
const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.route('https://world.openfoodfacts.org/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 1, product: { product_name_sv: 'Mellanmjölk', categories_tags: ['en:dairies'] } }) }));
await p.goto('http://localhost:8765/'); await p.waitForTimeout(400);
const scan = async c => { await p.fill('#manual-code', c); await p.click('#manual-form button'); await p.waitForSelector('#card:not([hidden])'); };
// A: SLUT utan lager
await scan('7310865004703'); await p.click('#level-buttons button:nth-child(1)'); await p.waitForTimeout(300);
console.log('A:', await p.textContent('#toast-text'), '| kort stängt:', await p.isHidden('#card'));
// B: lägg in 2 i kyl, SLUT med plats skafferi vald
await scan('7310865004703'); await p.click('#qty-plus'); await p.click('#level-buttons button:nth-child(5)'); await p.waitForTimeout(300);
await p.waitForTimeout(2600);
await scan('7310865004703'); await p.click('#place-buttons button[data-p=skafferi]'); await p.click('#level-buttons button:nth-child(1)'); await p.waitForTimeout(300);
console.log('B:', await p.textContent('#toast-text'));
await p.click('nav button[data-view=stock]'); console.log('lager kvar:', await p.locator('#stock-list .item').count());
// C: SLUT i lagervyn
await p.click('#stock-list .item .mini button[data-l="0"]'); await p.waitForTimeout(300);
console.log('C lager kvar:', await p.locator('#stock-list .item').count());
await p.click('nav button[data-view=settings]'); console.log('hist:', (await p.textContent('#history')).replace(/\s+/g,' ').slice(0,250));
console.log('fel:', errs); await b.close();
