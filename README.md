# Köket – virtuellt kök (KÖKET-002, prototyp fas 2A)

Webbapp (PWA) för lagerhantering av hushållets livsmedel: skanna EAN med mobilkameran,
välj plats (kyl, frys, skafferi) och hur mycket som finns kvar.

- All lagerdata sparas lokalt i webbläsaren (IndexedDB) på telefonen. Inget lagras i detta repo.
- Produktuppslag: eget register först, sedan Open Food Facts (ODbL).
- Kräver Chrome på Android för kameraskanning (BarcodeDetector).

Tester: `node --test core.test.mjs` (logik). `test/webbtest.mjs` kör hela flödet i Chrome via Playwright.
