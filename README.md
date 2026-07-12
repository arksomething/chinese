# Mandarin Reader

A local-first mobile web reader for Chinese EPUBs.

## What it does

- Imports `.epub` files directly in the browser.
- Stores books in IndexedDB, so nothing is uploaded.
- Shows Chinese text as tappable words.
- Opens pinyin and definitions in a mobile-friendly bottom sheet.
- Uses a small starter dictionary immediately.
- Loads a bundled CC-CEDICT dictionary on demand.
- Supports manual CC-CEDICT import as a fallback.

## Run locally

```bash
npm install
npm run dev
```

Then open `http://localhost:3000`.

## Dictionary

For useful coverage, open the dictionary button and choose `Download CC-CEDICT`. The parsed dictionary is stored locally in the same browser.

The bundled dictionary file is `public/cedict_ts.u8`. CC-CEDICT is published by MDBG under Creative Commons Attribution-ShareAlike 4.0.

## Build

```bash
npm run typecheck
npm run build
```

## Future chat hook

The reader keeps lookup state with the active word and paragraph text. That can become the context payload for an LLM chat panel later without changing EPUB parsing or dictionary storage.
