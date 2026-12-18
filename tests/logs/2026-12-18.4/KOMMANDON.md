# Reproducerbara kommandon (2026-12-18.4-test)

Miljö: Node v22.23.5, playwright-core 1.63.0, Chrome for Testing 158.0.8127.88 (headless), Linux.

```
npm i playwright-core                                   # en gång; Chrome/Chromium via CHROME=/sökväg
git archive 6479544 | tar -x -C /tmp/ref3               # granskad version (dok 11)
git archive 41c5912 | tar -x -C /tmp/ref                # äldre testversion (exportkompatibilitet)
git show ed9c126:<fil> > /tmp/ed9/<fil>                 # produktionsfilerna (index.html app.js core.js style.css manifest.webmanifest icon.svg sw.js README.md)
python3 -m http.server 8770                             # repots rot: rot = produktion ed9c126, test/ = kandidat
(cd /tmp/ref  && python3 -m http.server 8771)           # 41c5912 (roten = ed9c126)
(cd /tmp/ref3 && python3 -m http.server 8773)           # 6479544

# Simulerad produktionssättning av kandidaten på :8772
node tools/build-prod.mjs /tmp/promo                    # skriver SHA-256 för produktionsfilerna
mkdir -p /tmp/promo/test && cp test/* /tmp/promo/test/ && rm /tmp/promo/test/manifest.prod.webmanifest
cp /tmp/ed9/README.md /tmp/promo/
node tools/make-rollback.mjs /tmp/ed9 /tmp/promo/rollback
(cd /tmp/promo && python3 -m http.server 8772)

# Simulerad produktionssättning av 6479544 enligt dok 10 (test/* till roten) på :8774
mkdir -p /tmp/ref4sim/test && cp /tmp/ref3/test/* /tmp/ref4sim/ && cp /tmp/ref3/test/* /tmp/ref4sim/test/
cp /tmp/ed9/README.md /tmp/ref4sim/ && node tools/make-rollback.mjs /tmp/ed9 /tmp/ref4sim/rollback
(cd /tmp/ref4sim && python3 -m http.server 8774)

# Enhetstester
(cp tests/core.test.mjs /tmp/ref3/tests/core.test.11.mjs && cd /tmp/ref3 && node tests/core.test.11.mjs)  # FÖRE: 21/25
node tests/core.test.mjs                                                                                 # EFTER: 25/25

# Nya regressionstester (dok 11)
BASE=http://localhost:8773/test/ PROMO=http://localhost:8774/ OLD=http://localhost:8771/ node tests/n11-regressions.mjs  # FÖRE: 3/18
BASE=http://localhost:8770/test/ PROMO=http://localhost:8772/ OLD=http://localhost:8771/ node tests/n11-regressions.mjs  # EFTER: 18/18

# Tidigare sviter i full omfattning
BASE=http://localhost:8770/test/ node tests/regression.mjs            # 13/13 (P0-01 = 80 körningar)
BASE=http://localhost:8770/test/ node tests/n-regressions.mjs         # 14/16; N05-B/C gäller koden i roten (ed9c126)
BASE=http://localhost:8772/test/ ONLY=N05,N05-B,N05-C node tests/n-regressions.mjs   # 3/3 i simulerad produktion
BASE=http://localhost:8770/test/ N=30 node tests/n08-diagnose.mjs
```

Loggar i denna katalog:
- core-fore-6479544.log, core-efter.log
- n11-fore-6479544.log, n11-efter-kandidat.log
- regression-efter.log, n-regressions-efter.log, n05-produktionssimulering.log, n08-diagnos-efter.log
