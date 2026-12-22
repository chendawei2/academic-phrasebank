# academic-phrasebank - a locally installable Claude Code skill

An offline, low-context interface to the **Academic Phrasebank** (John Morley, 2023, 5th edition,
University of Manchester; enhanced navigable PDF). Instead of pasting the 159-page PDF into a chat,
the book is pre-indexed into small data files and queried on demand with a zero-dependency Node CLI.

- **Runtime requirements:** Node.js >= 18 only (no npm packages, no network).
- **What is indexed:** 34 sections, 192 subsections, 2,095 linear phrases, plus the layout-preserving raw
  text of every subsection (multi-column grid sentence-builders keep their columns) and the Notes on
  Academic Writing / Useful Lists sections (punctuation, articles, sentence structure, connecting words,
  academic verbs, confused words, *evidence* collocations, ...).

## Install

User-level (available in all projects):

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
# replace an existing install:
powershell -ExecutionPolicy Bypass -File install.ps1 -Force
```

This copies the folder to `%USERPROFILE%\.claude\skills\academic-phrasebank` and runs a smoke test.

Project-level (only one project): copy this folder into `<project>\.claude\skills\academic-phrasebank`,
or pass `-Destination "<project>\.claude\skills\academic-phrasebank"` to `install.ps1`.

Restart Claude Code (or open a new session) afterwards; the skill is discovered from its `SKILL.md`
front matter and triggered when a task involves academic phrasing/writing.

## Use

Run from this folder (or call `scripts/phrasebank.mjs` by absolute path):

```bash
node scripts/phrasebank.mjs toc
node scripts/phrasebank.mjs outline reviewing-the-literature
node scripts/phrasebank.mjs search "research gap"
node scripts/phrasebank.mjs search "hedging" --limit 6
node scripts/phrasebank.mjs search "future work" --section writing-conclusions
node scripts/phrasebank.mjs search "punctuation" --notes
node scripts/phrasebank.mjs get being-cautious --sub being-cautious-when-giving-explanations
node scripts/phrasebank.mjs get punctuation --max-chars 800
node scripts/phrasebank.mjs phrases introducing-work --sub identifying-a-knowledge-gap-in-the-field-of-study
```

Commands: `toc`, `outline`, `search`, `get`, `phrases`, `stats`, `help`. Output is ASCII-safe;
`--json` returns machine-readable results (non-ASCII escaped as `\uXXXX`). Page numbers are printed book
page numbers.

How search works: BM25 over phrase + subsection-title tokens with light stemming, plus an intent layer
(`data/aliases.json`) that maps words such as *hedging*, *research gap*, *future work*, *compare*,
*limitation*, *connector*, *punctuation* to synonym expansion terms and section/subsection boosts. Results
are grouped by subsection with a ready-to-run `get` command. Grid/table subsections (which are sentence
builders rather than single phrases) are surfaced under "Related subsections" and read via `get`.

## Folder layout

```
academic-phrasebank/
  SKILL.md                    skill instructions (front matter + workflow + section map)
  README.md                   this file
  install.ps1                 installer (user-level or custom destination)
  scripts/
    phrasebank.mjs            query CLI, zero dependencies
  data/
    index.json                section/subsection metadata (~50 KB)
    phrases.json              linear phrases (~320 KB)
    texts.json                raw layout text per subsection / notes section (~350 KB)
    aliases.json              intent -> expansion terms / section & subsection boosts
  tools/
    build_phrasebank.mjs      one-time rebuilder from the source PDF (not needed at runtime)
    package.json              declares the build-time dependency pdfjs-dist
```

## Rebuilding the data from the PDF (optional)

`tools/build_phrasebank.mjs` regenerates `data/index.json`, `data/phrases.json` and `data/texts.json` from
the original PDF.

Requirements (build time only):

1. Node.js >= 18.
2. `pdfjs-dist` installed in `tools/` (`cd tools; npm install`), used to read font information so headings,
   linear phrases, footnote markers, prose paragraphs and grid/table blocks can be separated.
3. `pdftotext` (xpdf/poppler) on `PATH`, or pass `--pdftotext <path-to-exe>`; it produces the
   layout-preserving text of each subsection (tables keep their columns).

```powershell
cd tools
npm install
node build_phrasebank.mjs --pdf "..\..\..\..\academic-phrasebank-navigable-pdf-2023-5nbsped-9781315166148.pdf" --out ..\data
```

(`data/aliases.json` is maintained by hand and is not overwritten by the builder.) `tools/node_modules`
is only needed for rebuilding and can be deleted afterwards; the installer never copies it.

Source PDF used for the bundled data:

`academic-phrasebank-navigable-pdf-2023-5nbsped-9781315166148.pdf` (159 pages, PDF page = printed page + 1).

## Extraction notes / known limitations

- Linear phrases are rows set at the left text margin in the regular body font; wrapped continuation rows
  (starting in lower case after a line that did not end a sentence) are merged back; bullet example
  lists, prose paragraphs, footnote markers and page footers are excluded.
- Multi-column grid "sentence builders" are deliberately not flattened into fake phrase sentences - they
  are indexed at subsection level and returned as raw aligned text via `get`. A few grid rows rely on
  reading the columns vertically.
- Quotes/ellipses are normalised to ASCII in terminal output (`'`, `"`, `...`) but kept verbatim in the
  JSON data.

## Copyright

The text content is (c) 2023 The University of Manchester (Academic Phrasebank, John Morley), licensed
for the sole use of the individual who downloaded it from phrasebankresearch.net. This folder is a
private local index for that user: do not redistribute the data files or the source PDF, and do not use
the skill to bulk-reproduce the book. The About section (`get about-academic-phrasebank`) summarises the
author's guidance on acceptable reuse of phrases.
