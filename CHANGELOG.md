# KÖKET-002 – Ändringslogg och åtgärdsredovisning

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
