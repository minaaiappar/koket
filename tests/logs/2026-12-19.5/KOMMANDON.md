# Reproducerbara kommandon (2026-12-19.5-test)

Som tests/logs/2026-12-18.4/KOMMANDON.md, plus:
```
git archive f7605a7 | tar -x -C /tmp/ref5 && (cd /tmp/ref5 && python3 -m http.server 8775)   # granskad version (dok 13)
BASE=http://localhost:8775/test/ node tests/n13-regressions.mjs   # FÖRE: 1/4 (N19, N19/nc, N23 underkända)
BASE=http://localhost:8770/test/ node tests/n13-regressions.mjs   # EFTER: 4/4
node tests/core.test.mjs                                          # 25/25
BASE=http://localhost:8770/test/ PROMO=http://localhost:8772/ OLD=http://localhost:8771/ node tests/n11-regressions.mjs  # 18/18
BASE=http://localhost:8770/test/ node tests/regression.mjs        # 13/13 (P0-01 80 körningar)
BASE=http://localhost:8770/test/ node tests/n-regressions.mjs     # 14/16 (N05-B/C gäller rotkoden ed9c126)
BASE=http://localhost:8772/test/ ONLY=N05,N05-B,N05-C node tests/n-regressions.mjs   # 3/3
```
Miljö: Node v22.23.5, playwright-core 1.63.0, Chrome for Testing 158.0.8127.88 headless.
