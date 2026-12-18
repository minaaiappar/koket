# Köket – virtuellt kök (KÖKET-002, prototyp fas 2A)

Webbapp (PWA) för lagerhantering av hushållets livsmedel: skanna EAN med mobilkameran,
välj plats (kyl, frys, skafferi) och hur mycket som finns kvar.

- All lagerdata sparas lokalt i webbläsaren (IndexedDB) på telefonen. Inget lagras i detta repo.
- Produktuppslag: eget register först, sedan Open Food Facts (ODbL).
- Kräver Chrome på Android för kameraskanning (BarcodeDetector).

Tester: se CHANGELOG.md (testkommandon).

## Versioner
- Produktion: https://minaaiappar.github.io/koket/ (rotkatalogen)
- Testversion: https://minaaiappar.github.io/koket/test/ (katalogen `test/`, egen databas), bygg 2026-12-18.4-test
- Ändringslogg och åtgärder: CHANGELOG.md. Tester: `tests/`.
