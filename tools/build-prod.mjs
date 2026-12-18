// Bygger produktionsfilerna ur test/ utan att röra något annat.
// Användning: node tools/build-prod.mjs <utkatalog>
// Koden är identisk med testversionen; miljön (DB-namn, cache, TEST-märkning, BUILD-suffix) avgörs av
// sökvägen vid körning. Enda filskillnaden är manifestet (namn utan TEST).
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'test');
const out = process.argv[2];
if (!out) { console.error('Ange utkatalog'); process.exit(2); }
mkdirSync(out, { recursive: true });
const files = readdirSync(src).filter(f => f !== 'manifest.prod.webmanifest');
const sha = b => createHash('sha256').update(b).digest('hex');
const sums = [];
for (const f of files) {
  const b = f === 'manifest.webmanifest' ? readFileSync(join(src, 'manifest.prod.webmanifest')) : readFileSync(join(src, f));
  writeFileSync(join(out, f), b);
  sums.push(`${sha(b)}  ${f}`);
}
// index.html får inte innehålla synlig TEST-text utanför det dolda märket som JS styr.
const html = readFileSync(join(out, 'index.html'), 'utf8').replace(/<span id="env-badge"[^>]*hidden>TEST<\/span>/, '');
if (/TEST/.test(html) || /TEST/.test(readFileSync(join(out, 'manifest.webmanifest'), 'utf8'))) { console.error('FEL: TEST-märkning i produktionsfiler'); process.exit(1); }
console.log(sums.join('\n'));
