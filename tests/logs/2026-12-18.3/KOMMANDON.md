# Reproducerbara kommandon (2026-12-18.3-test)

```
npm i playwright-core                                  # en gång; Chrome/Chromium via CHROME=/sökväg
git archive 41c5912 | tar -x -C /tmp/ref               # granskad version
(cd /tmp/ref && python3 -m http.server 8771 &)         # granskad version på :8771
python3 -m http.server 8770 &                          # rättad version (repots rot) på :8770
node --test tests/core.test.mjs                        # 22 enhetstester
BASE=http://localhost:8771/test/ node tests/n-regressions.mjs   # FÖRE (förväntas fälla)
BASE=http://localhost:8770/test/ node tests/n-regressions.mjs   # EFTER
BASE=http://localhost:8770/test/ node tests/regression.mjs      # tidigare 13 tester
BASE=http://localhost:8771/test/ N=30 node tests/n08-diagnose.mjs
# Simulerad produktionssättning för N05: kopiera test/* till både rot och test/ i en katalog, servera på :8772
BASE=http://localhost:8772/test/ ONLY=N05,N05-B,N05-C node tests/n-regressions.mjs
```
Hela kampanjen: se loggfilerna 01–14 i denna katalog.
