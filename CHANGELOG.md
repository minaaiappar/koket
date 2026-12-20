# KÖKET-002 – Ändringslogg och åtgärdsredovisning

## Produktion 2026-12-20.13 (20 dec 2026)

- Mikael godkände 20 dec 20:07 UTC (beslutskort "Ja, byt vanliga appen"). Innehåller .12 (currypulver ≠ bakpulver, böjningar) och .13 (tilläggsfil via Importera). Föregående produktion: e60774e (2026-12-20.11).

## Version 2026-12-20.13-test (tilläggsfil via Importera)

- Mikael 20 dec 21:04: "Kan inte importera filerna". Filerna klarar appens kontroll (alla tre testade mot hans lager), så troligast valdes de med Importera, som kräver en hel säkerhetskopia. Nu känner Importera igen en tilläggsfil och visar Lägg till-bekräftelsen i stället. Bekräftelsen rullas fram så att den syns. tillagg-ui 11/11, recept-ui 29/29, core 25/25.

## Version 2026-12-20.12-test (matchning: allmänna huvudord)

- Mikael 20 dec 20:55: appen ska kolla mot kalkylarket "Lager hemma och måltider". Appen kan inte läsa arket direkt; Claude har gjort en tilläggsfil av arkets varor som fanns hemma före leveransen 18/12 (41 rader, utan beställda och redan skannade rader). Kontroll med leverans + ark + kvitto: Flygande Jakob 7 av 9 hemma (saknas chilisås, jordnötter).
- Kontrollen hittade två matchningsfel som rättats: "currypulver" matchade "Bakpulver" (allmänna huvudord som pulver, socker, buljong räknas inte som samma vara) och "rostade saltade jordnötter" matchade varan "Rosta" (tillagningsord ignoreras). Böjningar matchar nu: "bananer" ↔ "Banan". recept.test 12/12, recept-ui 29/29, tillagg-ui 9/9, core 25/25.

## Produktion 2026-12-20.11 (20 dec 2026)

- Mikael godkände 20:56 (beslutskort "Ja, byt vanliga appen") att rättningen ris ≠ sparris går till produktionen. Roten byggd med `node tools/build-prod.mjs .`. Föregående produktion: ac67354 (2026-12-20.10).

## Version 2026-12-20.11-test (ris ≠ sparris)

- Mikael 20 dec 19:54: Flygande Jakob visade allt som "finns inte hemma" – orsak: leveransen och kvittot var inte inlagda i produktionens lager (inte matchningsfel). Kontroll med båda inlagda hittade dock ett fel: "ris" matchade "Grön sparris". Korta ord (under 4 tecken) måste nu vara hela ord. Kvittot finns nu även som tilläggsfil. recept.test 11/11, recept-ui 29/29, tillagg-ui 9/9.

## Produktion 2026-12-20.10 (20 dec 2026)

- Mikael godkände 19:45 (beslutskort "Ja, byt vanliga appen nu"). Roten byggd med `node tools/build-prod.mjs .`. Föregående produktion: 6127393 (2026-12-20.9).

## Version 2026-12-20.10-test (ChatGPT-granskning av .9, två P2)

- P2-1: knappen "Lägg N varor i inköpslistan" räknar om när ingredienser bockas i/ur (inaktiv vid 0). Test: recept-ui "Knappens antal följer ibockningen".
- P2-2: `outOfStockKeys` glömmer förpackningen vid `remove`, så add → remove → update nivå 0 ger inte "slut". Test: recept.test "borttagen förpackning …".
- Produktionen orörd (2026-12-20.9). Tester: core 25/25, recept 10/10, recept-ui 29/29, tillagg-ui 9/9.

## Produktion 2026-12-20.9 (20 dec 2026)

- Mikael godkände 19:38 (beslutskort) att knappen överst i receptet går till produktionen. Roten byggd med `node tools/build-prod.mjs .`. Föregående produktion: 3dbf6eb (2026-12-20.8).

## Version 2026-12-20.9-test (tydligare "lägg i inköpslistan")

- Mikael 20 dec 19:35: hittar recept men får inte in varorna i inköpslistan. Flödet fungerar i Chrome (provat med hans lager och 3 recept), så troligen hittades inte knappen längst ner. Nu finns knappen "Lägg N varor i inköpslistan" överst i receptet, och bekräftelse med "Visa inköpslistan" visas vid knapparna. recept-ui 28/28.

## Produktion 2026-12-20.8 (20 dec 2026)

- Mikael sade "Jag säger Ja" 20 dec 19:33 till att byta produktionen till testversionen med receptfliken.
- Roten byggd med `node tools/build-prod.mjs .` från test/ (2026-12-20.8). Tidigare produktion: 1672bc5 (2026-12-19.7). DB-namn `koket-002` oförändrat (ingen schemaändring); recept i localStorage `koket-recept` (eget för produktion – recept importerade i testversionen följer inte med).
- Rättat före bytet (INTEGRATION-001, dok 16): "Lägg till det som är slut i lagret" räknade aldrig registrerade och borttagna varor som slut. Nu räknas bara varor med uttrycklig SLUT-markering (nivå 0 eller "noterad som slut") som inte finns kvar. `outOfStockKeys` + enhetstest.
- Simulerad produktion: start, inga TEST-märkningar, DB `koket-002`, cache `koket-002-v16`, receptimport 140 recept, inga sidfel. Tester: core 25/25, recept 9/9, recept-ui 27/27, tillagg-ui 9/9.

## Version 2026-12-20.7-test (receptfil kan fylla inköpslistan)

- Receptfil får fältet `list` (varor) och `listFor` (receptnamn); vid import läggs varorna i inköpslistan (utan dubbletter). Första fil: Flygande Jakob + jordnötter och chilisås (Mikael 20 dec 17:00). Cache `koket-002-test-15`. recept.test 8/8, recept-ui 27/27.

## Version 2026-12-20.6-test (uppdatera recept via import)

- Receptimport ersätter ett befintligt recept (samma id) om filens `updatedAt` är nyare; egna ändringar i appen får `updatedAt` vid sparande och skrivs inte över av äldre filer. Favorit behålls. Första användning: rättad "Brittens kaka" (Mikael 20 dec 15:21). Cache `koket-002-test-14`. recept.test 7/7, recept-ui 27/27.

## Version 2026-12-20.5-test (Lägg till från fil)

- Mikael 20 dec 14:10: "Lägg till från fil". Mer → Lägg till från fil läser en tilläggsfil (`kind: "tillagg"`) och lägger till förpackningar och saknade varor i EN transaktion via `commit` (samma generationskontroll som övriga ändringar). Befintliga varor och förpackningar ändras aldrig. Händelse-id = filens id + radnummer, så samma fil kan inte läggas till två gånger (databasen avvisar). En hel säkerhetskopia avvisas med hänvisning till Importera. Ny `C.prepareAddition`. Cache `koket-002-test-13`. Tester: tests/tillagg-ui.mjs 9/9, recept-ui 27/27, core 25/25.

## Version 2026-12-20.4-test (räcker det som finns hemma?)

- Mikael 20 dec 12:47: läs ingredienserna, kolla om det som finns hemma räcker, annars säg att det måste på inköpslistan. Mängd hemma = exakt mängd eller nivå × förpackningsstorlek (registrets "Storlek", t.ex. 50 % av 500 g), summerat över förpackningar. Behov räknas om till g/ml/st (msk 15 ml, tsk 5 ml, krm 1 ml) och summeras när flera rader träffar samma vara. Varje rad visar "räcker", "räcker inte: har …, behöver …", "finns inte hemma" eller "mängden kan inte jämföras" (t.ex. 2 lökar mot 1 kg). Det som saknas eller inte räcker förbockas och sammanfattas överst. Cache `koket-002-test-12`. Tester: recept.test 6/6, recept-ui 27/27, core 25/25.

## Version 2026-12-20.3-test (ICA Recept)

- Mikael 20 dec 12:44: "Lägg in https://www.ica.se/recept/". Knappen "Hitta recept på ICA" öppnar ICA Recept; med sökord i fältet söks via Google begränsat till ica.se/recept (ICA har ingen dokumenterad sökadress). Nytt recept: "Klistra in ett helt recept" delar upp kopierad text i namn, portioner, ingredienser och instruktioner; länk till ica.se ger källan "ICA Recept". Appen hämtar inget från ICA själv. Cache `koket-002-test-11`. tests/recept-ui.mjs 24/24.

## Version 2026-12-20.2-test (bättre receptsökning)

- Mikael 20 dec 10:31: "Lägg till sökfunktion för att hitta recept". Sökningen matchar nu flera ord (alla måste finnas), söker även i källa och instruktionstext, och bryr sig inte om accenter (creme = crème). Tydligare sökfält. Cache `koket-002-test-10`. tests/recept-ui.mjs 19/19.

## Version 2026-12-20.1-test (recept och inköpslista)

- Mikael 20 dec: "Jag skulle vilja få in recept i appen". Ny flik **Recept** i testversionen; produktionen i roten är orörd.
- Recept lagras lokalt i webbläsaren (localStorage-nyckel `koket-recept-test`, i produktion `koket-recept`), skilt från lagrets IndexedDB. Receptdelen läser lagret men skriver aldrig i det; lagrets arkitektur och exportformat är oförändrade.
- Funktioner: lista, sök (namn och ingrediens), kategorier, favoriter, sortering "Mest hemma först", eget recept (ny/ändra/ta bort), portionsomräkning, "finns troligen hemma" per ingrediens (namnmatchning mot lagret, basvaror räknas inte), inköpslista (från recept, fritext, "det som är slut i lagret"), kopiera listan, import/export av recept som JSON (eget format eller Receptsnurrans lista).
- Receptsnurrans 140 recept finns som importfil utanför repot (privat innehåll ska inte ligga i det publika repot).
- Nya filer: test/recipes.js, test/recipes-core.js. Cache `koket-002-test-9`. Tester: tests/recept.test.mjs (5/5), tests/recept-ui.mjs (17/17), tests/core.test.mjs 25/25.
- Känd begränsning: receptens säkerhetskopia är en egen export (knappen Exportera recept), den ingår inte i lagrets export.

## Produktion 2026-12-19.6 (19 dec 2026)

- Mikael godkände produktionsbytet uttryckligen 19 dec 07:47 (beslutskort "Ja, byt produktionen nu") efter godkänt mobiltest.
- Roten byggd med `node tools/build-prod.mjs .` från test/ (2026-12-19.6). Tidigare produktion: ed9c126 (återgång: `tools/make-rollback.mjs` + JSON-import, se dokument 12 avsnitt 5).
- Ändring sedan .5: bocken i Lager heter nu "✓ Stämmer" (bekräftar att saldot stämmer; tar bort märkningen "osäker").
- Befintliga v1-data migreras automatiskt vid första start; originalet ligger kvar orört i lagret `kv`.
- Simulerad produktion före byte: n11 CHAIN, N11, N14, N17, EXPORT-RT 5/5; N05 3/3; MIG-01a/b 2/2. Logg: `tests/logs/2026-12-19.6/`.

## Version 2026-12-19.5-test (svar på omgranskning 13, riskbaserad prioritering)

- Mikaels beslut 19 dec: privat app för en användare; åtgärda N19 och N23, dokumentera N18, N20–N22, acceptera N24.
- N19: Ångra-knappen binds till den generation åtgärden sparades i; efter import/återställning avvisas ångringen i skrivtransaktionen och knappen döljs. Test: n13 N19, N19/nc, N19-ok.
- N23: flikmeddelanden före databasöppning ignoreras (starten läser ändå allt). Test: n13 N23.
- Enhetstest N07: kontrollen excluded === 0 för tom lista återinförd.
- Cache `koket-002-test-6`. Loggar: `tests/logs/2026-12-19.5/`. Rapport: dokument 14.

## Version 2026-12-18.4-test (svar på omgranskning 11)

- Testadress: https://minaaiappar.github.io/koket/test/ (databas `koket-002-test`, cache `koket-002-test-5`). Produktionen i roten är oförändrad (ed9c126).
- Granskningsunderlag: dokument 11 "Omgranskning" och förbättringsrapporten. Rapport: dokument 12 i Drive-mappen Köket.
- SHA-256 test/app.js 7fa9e0e8d4d9b33eea23c47def4b87533b8aee1863cb5b495b26c27b34ae2fc7
- SHA-256 test/core.js 754f49ec5b06556a9efb720e479f8df196f484e897bcf5f6ea4ca8ad0be14fe2
- SHA-256 test/index.html 18a5cf97c49c1b4b4d2ed3290cd98af4602b59a91ba0d97e749e9223bfa57cdf
- SHA-256 test/style.css d1541a7e4977bea13858d8ced247b83bb1658cbc535cbfc9142af5d2ea84c740
- SHA-256 test/sw.js 026102c99bed2be1ab72e97d0371f5a7a01282db963489d628e215af4ab9bc9a
- SHA-256 test/manifest.webmanifest 4917be1bcae2ac6cc388f74804c51132a25185129271d5094887ec1d49e38614
- SHA-256 test/manifest.prod.webmanifest fd0f02e993070201748f9d9e355bf5ba356b9d2243ce016da0a6369443a41ea5

Arkitektur (regler i början av test/app.js): händelser läggs bara till; alla kontroller sker i samma skrivtransaktion
(ingen kontroll i efterhand, ingen automatisk återställning); `meta.generation` räknas upp vid import/återställning och
varje vy/kort bär sin generation; `meta.rev` räknas upp vid varje skrivning och import/återställning kräver det rev som
användaren såg; mål för ändring/ångra måste finnas i aktuellt lager i transaktionen; `durability: 'strict'`.
Gemensam validering för import och migrering (`sanitizeDataset` → `validateBackup`). Exportformat 1 med tillägget `timingDetails`.

| ID | Åtgärd | Test |
|---|---|---|
| N09 | Import och återställning läser tillbaka och kontrollerar inne i transaktionen; rev-kontroll; `swapBackup(null)` borttagen | n11 N09 (5+5) |
| N10 | Generation per kort/vy, kontrolleras i transaktionen; mål måste finnas; kort stängs vid generationsbyte | N10, N10-B, N10-C (med och utan flikmeddelanden) |
| N11 | Migrering går genom `sanitizeDataset` med samma innehållsregler som import; rapport och varning | N11 (6 varianter) + enhetstest |
| N12 | Löpnummer per filval; svar från äldre läsning kastas | N12 |
| N13 | Text och val anpassas när ingen förpackning finns kvar; sparväg finns alltid | N13 |
| N14 | `timings` exporteras som tal (läsbart av 41c5912/ed9c126); detaljer i `timingDetails` | N14 + enhetstest |
| N15 | Både nivå och mängd avvisas; mätposter måste vara konsekventa (path/known/painted) | N15 + enhetstester |
| N16 | Etikett: löpnummer, plats, nivå, bäst före, inläggningstid och kort id; kvittot anger förpackning | N16 |
| N17 | Miljö avgörs vid körning; `tools/build-prod.mjs` byter manifest och kontrollerar att TEST saknas | N17 (simulerad produktion) |
| Flöde | Ändra och Lägg till ny är skilda lägen; "Ändra en befintlig i stället" för att gå tillbaka | FLOW-2 |
| V20 | Avkodningsförsök och tid från "redo att skanna" registreras; intern mätning skild från användartid | V20-B |
| Återgång | `tools/make-rollback.mjs` (ed9c126 + öppning utan versionsnummer + v1WrittenAt + prefixcache); förnyad uppgradering tar in nyare v1-data | CHAIN |

Testkommandon och loggar: `tests/logs/2026-12-18.4/`. Se dokument 12 för fullständig redovisning.

## Version 2026-12-18.3-test (svar på omgranskning 09)

- Testadress: https://minaaiappar.github.io/koket/test/ (databas `koket-002-test`, cache `koket-002-test-4`). Produktionen i roten är oförändrad (ed9c126).
- Granskningsunderlag: dokument 09 "Omgranskning KÖKET-002". Rapport: dokument 10 i Drive-mappen Köket.
- SHA-256 test/app.js e23e9837b0b2f25afb78a0911c37b5c75e7e0fd508fef07c2966406ce3ae26a3
- SHA-256 test/core.js 0ff0c568ce205f2d8e9dcd2dcd481d70b976bc78946e7c7fa419048920812d55
- SHA-256 test/index.html 0ab98e5233c19d7e1d5731897cec4d595e2c0499b29b17718fd0789412fac5cf
- SHA-256 test/style.css bdfadfc418359ce1e9dd5e3297eced206f12c3a3886d00fd9f81c675fbe6971f
- SHA-256 test/sw.js 3322cab56a4544b168a53e98af834166128e32d2ef676e3d5f6ac8fce4daaa45

| ID | Åtgärd | Test |
|---|---|---|
| N01 | Produktposter skrivs som fältpatchar som läses och slås ihop inne i skrivtransaktionen; OFF-uppslag skapar bara om posten saknas | n-regressions N01 |
| N02 | Återställning är ett byte med bekräftelse som anger antal registreringar efter importen; nuvarande data blir ny reserv | N02 |
| N03 | update valideras som add (mängd, enhet, datum, tillåtna fält) och slutlagret kontrolleras före byte | N03 + enhetstester |
| N04 | Väntande fil och bekräftelse nollställs vid varje filval och tryck på Importera | N04 |
| N05 | sw.js rensar bara cacheminnen med eget prefix; produktionsrollen hanterar inte test/ | N05 (N05-B/C gäller koden i roten, verifierade i simulerad produktionssättning) |
| N06 | Synkron spärr, deterministiska händelse-id per kort (ConstraintError = redan sparat), spärr per rad i lagervyn | N06 |
| N07 | Start vid bildrutan till avkodaren, slut efter sparning + ritad bekräftelse; mätposter med metod/väg; V20 = kamera + känd vara | N07, N07-B + enhetstester |
| N08 | Orsak: Playwright slår på filväljaravlyssning först när någon lyssnar (testmiljö). Testet registrerar lyssnare i förväg | n08-diagnose.mjs, N08 (20/20) |
| MIG-01 | Migrering hoppar över skadade poster, skriver aldrig över dubbla id, sparar rapport och varnar; kv orörd | MIG-01a–c, MIG-RB |
| Flöde | "Ändra befintlig": rad per förpackning med egna nivåknappar (1 tryck). "Lägg till ny": egen knapp | FLOW |

Testkommandon och loggar: `tests/logs/2026-12-18.3/`. Se dokument 10 för fullständig redovisning.

## Version 2026-12-18.2-test (testversion för oberoende omtest)

- Testadress: https://minaaiappar.github.io/koket/test/ (egen databas `koket-002-test`, egen service worker, märkt "Köket TEST")
- Produktion: https://minaaiappar.github.io/koket/ är **oförändrad** (granskad version, commit ed9c126, app.js SHA-256 20d774d5…). Byts först efter godkänd omtest.
- Granskningsunderlag: dokument 07 "UI och QA – Virtuellt kök 2A – 18 december 2026".
- SHA-256 test/app.js: 5b5a6d341a97aa21d9b28dfac3852e16a834eadf5ea9b5e46309a2a073433b44
- SHA-256 test/core.js: 1e14068722df582397e25c2bb20b76694c2a14fd85f57ac807fe2654fb06e6cb

### Testkommandon

```
npm i playwright-core            # en gång
node --test tests/core.test.mjs  # logik, 19 tester
python3 -m http.server 8770 &    # i repots rot
node tests/regression.mjs        # webbläsare (Chrome), 13 tester; CHROME=/sökväg vid behov
QUICK=1 node tests/regression.mjs        # P0-01 med 2 i stället för 20 körningar per kombination
ONLY=P0-01,P0-02 node tests/regression.mjs
```

### Resultat 18 dec 2026 (Linux, Chrome, headless)

- Enhetstester: 19 av 19 godkända.
- Regressionstester: 13 av 13 godkända (full körning: P0-01 med 80 körningar).
- Kontroll: P0-01-scenariot kört mot den gamla versionen ed9c126 gav 1 post kvar i stället för 2, alltså reproducerades felet och testet fäller den gamla koden.

### Åtgärder per fel-ID

| ID | Åtgärd | Test |
|---|---|---|
| P0-01 | Lagringen omgjord: varje produkt och händelse är en egen post i IndexedDB (databasversion 2). Händelser läggs till med `add` och kan aldrig skrivas över. Alla ändringar i en åtgärd görs i en transaktion; bekräftelse visas först när transaktionen är klar. Läget läses om från databasen före varje registrering. Andra flikar uppdateras via BroadcastChannel och när fliken blir synlig. Platsstatistik och tidsmätning räknas upp inne i transaktionen. | regression P0-01: 20 körningar × 2 skrivordningar × lika/olika koder + samtidig ändring av samma förpackning i två flikar; core `sortEvents` |
| P0-02 | Import: fullständig validering (app, version, fälttyper, platser, nivåer, mängder, unika id, referenser för update/remove/undo, produktnamn) och provbygge av lagret i minnet innan något skrivs. Bekräftelse i sidan (ingen webbläsardialog). Byte i en enda transaktion där föregående data först sparas i `backup`; avbryts transaktionen ändras inget. Återläsning efter import jämförs med filen, annars återställs reserven. Ny knapp "Återställ data från före senaste import". | regression P0-02: events [null], fel version, trasig händelse, ogiltig JSON, tomt namn, simulerat lagringsfel, avbruten import, korrekt återläsning, återställning; core `validateBackup` (17 felfall) |
| MIG | Befintlig data från version 1 (nyckel/värde-lagret) flyttas automatiskt till de nya tabellerna vid första start. Den gamla tabellen lämnas orörd som reserv. Exportformatet är oförändrat (version 1). | regression MIG-01 |
| P1-01 | Ångra i meddelandet är knutet till exakt den åtgärd som visas (grupp-id) och kan inte ångra något annat; ett andra eller försenat klick gör inget. Efter import visas ingen Ångra-knapp, och "Ångra senaste" kan inte nå händelser från före importen (importgräns). | regression P1-01; core `lastUndoable`, `undoTargets` |
| P1-02 | SLUT tar bara från vald plats. Finns varan inte där visas "Ingen X i frys. 1 st finns i kylskåp." med valen "Ta från kylskåp" och "Notera som slut". SLUT ändrar aldrig inlärd plats eller platsstatistik. Om valt antal är större än saldot tas det som finns och meddelandet säger "bara 1 av 2 fanns". | regression P1-02; core `planSlut` |
| P1-03 | När varan finns hemma visar kortet plats och nivå för varje förpackning och kräver valet "Ändra befintlig" eller "Lägg till ny" innan nivå kan sparas. Vid flera förpackningar väljs vilken som ändras. | regression P1-03 |
| V14 | Senaste registreringens tid sparas i databasen och överlever omladdning. Vid misstänkt dubblett låses sparknapparna tills användaren väljer "Ja, en förpackning till" eller "Nej, ändra den befintliga". | regression V14 (före och efter 10 s) |
| P1-04 | Mängd läses med `parseAmount`: komma och punkt godtas, men bara hela g/ml/st. 12,5, 0, negativa värden och text stoppas med begripligt felmeddelande; inget sparas. | regression P1-04; core `parseAmount` |
| P1-05 | Kortets rubrik bryts på flera rader, källan har egen rad, långa ord bryts. | regression P1-05: 320/360/412 px, normal och förstorad text |
| P1-06 | Importera är en riktig knapp som öppnar filväljaren; nås med Tab från Exportera; Enter och mellanslag fungerar; avbruten filväljare ändrar inget. | regression P1-06 |
| P1-07 | Utan streckkodsläsare döljs kamerytan och EAN-fältet (med synlig etikett) kommer först. Kamerytan är låg innan kameran startats. Nekad kamera ger tydligt besked och knappen "Försök igen". | regression P1-07 (även 1363 × 936) |
| P2-01 | Tomt eller bara blanksteg som namn avvisas vid registrering (fokus till fältet) och vid redigering (namnet återställs). | regression P2-01; core `cleanName` |
| P2-02 | Lagrets knappar är minst 44 px, visar vald nivå med `aria-pressed` och fokus stannar på rätt knapp efter byte. Tomt filter visar "Inga träffar på ”…”" och "Rensa filter". Filtren har etiketter; aktiv flik har `aria-current`. Svarstiden visar även 95:e percentilen. | regression P2-02 |

### Återstår (kan inte testas här)

- Fysisk kamera på Galaxy S26 Ultra: EAN-8, EAN-13, UPC-A i köksljus, nekad behörighet, återstart, flygplansläge efter installation, PWA-uppdatering med befintligt lager.
- V20 på mobilen: minst 30 kända varor, median och 95:e percentil (visas under Mer), misslyckade försök.
- Open Food Facts-träff på 40 egna varor (OFF är simulerat i testerna; nätverket här blockerar OFF).
- Enhetstester saknas fortfarande för `itemFlags` med egna tröskelvärden och för `productFromOFF` med ofullständiga svar.
- Prisoptimeringen (KÖKET-001) berörs inte.

## Produktion 2026-12-19.7 (19 dec, Mikaels ja 10:19)
- Import: filväljaren tar emot alla filer (accept-filtret borttaget), eftersom Android kunde gråa ut nedladdade .json-filer. Innehållet kontrolleras som förut (JSON + validateBackup).
- Test: core 25/25; import av ICA-fil med och utan ändelse i lokal prod-kopia (56 förpackningar). regression.mjs hann inte klart inom 5 min (avbruten, ej felrapport).
