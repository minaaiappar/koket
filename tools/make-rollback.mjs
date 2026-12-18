// Bygger ett ÅTERGÅNGSBYGGE av produktionsversionen ed9c126 (v1-format) som kan öppna en databas som
// uppgraderats till v2. Används bara om den nya versionen måste dras tillbaka. Publiceras inte.
// Användning: node tools/make-rollback.mjs <katalog med ed9c126-filer> <utkatalog>
// Ändringar mot ed9c126 (inga andra):
//  1. indexedDB.open(DB_NAME, 1) -> indexedDB.open(DB_NAME): öppnar v2-databasen utan VersionError
//     (ed9c126 läser och skriver bara lagret 'kv', som v2 lämnar orört).
//  2. persist() skriver även kv 'v1WrittenAt' = Date.now(), så att en förnyad uppgradering ser att
//     återgångsbygget har registrerat något och tar in det.
//  3. Service workern rensar bara sina egna cacheversioner (samma prefixregel som N05-rättningen).
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
const [src, out] = process.argv.slice(2);
if (!src || !out) { console.error('Ange källa och utkatalog'); process.exit(2); }
mkdirSync(out, { recursive: true });
const must = (s, a, b, what) => { if (!s.includes(a)) { console.error('Hittar inte: ' + what); process.exit(1); } return s.replace(a, b); };
for (const f of ['index.html', 'core.js', 'style.css', 'manifest.webmanifest', 'icon.svg']) writeFileSync(join(out, f), readFileSync(join(src, f)));
let app = readFileSync(join(src, 'app.js'), 'utf8');
app = must(app, 'indexedDB.open(DB_NAME, 1)', 'indexedDB.open(DB_NAME)', 'indexedDB.open');
app = must(app, "const persist = () => Promise.all([", "const persist = () => Promise.all([kvSet('v1WrittenAt', Date.now()), ", 'persist');
writeFileSync(join(out, 'app.js'), app);
let sw = readFileSync(join(src, 'sw.js'), 'utf8');
sw = must(sw, "const CACHE = 'koket-002-v2';", "const PREFIX = 'koket-002-v';\nconst CACHE = PREFIX + 'rb1';", 'CACHE');
sw = must(sw, 'ks.filter(k => k !== CACHE)', 'ks.filter(k => k.startsWith(PREFIX) && k !== CACHE)', 'cache-filter');
writeFileSync(join(out, 'sw.js'), sw);
for (const f of readdirSync(out).sort()) console.log(createHash('sha256').update(readFileSync(join(out, f))).digest('hex') + '  ' + f);
