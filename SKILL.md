---
name: academic-phrasebank
description: Offline phrase-finding toolkit built from the Academic Phrasebank (Morley, 2023, 5th ed.). Use when drafting, revising, or polishing academic papers, theses, abstracts, or dissertations and you need ready-made English sentence frames, phrase templates, or academic language for a rhetorical move - introducing work, reviewing literature, describing methods, reporting results, discussing findings, writing conclusions, being cautious (hedging), being critical, classifying and listing, comparing and contrasting, defining terms, describing trends, projections or quantities, explaining causality, giving examples, indicating shared knowledge, signalling transitions, writing about the past, abstracts, acknowledgements - or when the user asks how to phrase something in academic style (hedging, signposting, linking words, academic verbs, punctuation, article use, sentence or paragraph structure, British/US spelling, gender-neutral language, evidence collocations). Searches a local prebuilt index on demand and returns only a handful of matching phrases or one subsection of text, so the full PDF never has to be loaded into context.
---

# Academic Phrasebank - offline phrase finder

A local, low-context interface to *Academic Phrasebank* (John Morley, 2023, 5th edition, University of Manchester).
The book is pre-indexed on disk as 34 sections, 192 subsections, ~2,100 linear phrases, plus the full raw text
of every subsection and the Notes / Useful Lists sections. **Query the index with the CLI; never read the PDF
or data files directly into the conversation.**

All commands below are run with Node from this skill's folder (use the absolute path to `scripts/phrasebank.mjs`
if your working directory is elsewhere). Output is plain ASCII.

## Quick start

```bash
node scripts/phrasebank.mjs toc                          # list 34 sections with ids and printed pages
node scripts/phrasebank.mjs outline introducing-work     # list subsections of a section
node scripts/phrasebank.mjs search "research gap" --limit 8
node scripts/phrasebank.mjs get introducing-work --sub identifying-a-knowledge-gap-in-the-field-of-study
node scripts/phrasebank.mjs search "hedging" --limit 6
node scripts/phrasebank.mjs search "punctuation" --notes
node scripts/phrasebank.mjs get punctuation              # notes / lists sections are read as a whole
```

## Commands

| Command | What it returns |
|---|---|
| `toc` | Section ids, titles, printed page ranges, subsection/phrase counts |
| `outline <sectionId>` | Subsections of one section: id, title, page, phrase count, `has table/grid` flag |
| `search "<query>" [--section id[,id]] [--sub id] [--limit N] [--notes] [--no-expand] [--json]` | Ranked phrase hits grouped by subsection, plus related table/grid subsections and intent-matched notes sections. Default `--limit 8` |
| `get <sectionId> [--sub id[,id]] [--page N] [--max-chars N]` | Raw layout text of a subsection (grid sentence-builders keep their columns); notes/lists sections return whole-section text |
| `phrases <sectionId> [--sub id] [--limit N]` | Flat list of the linear phrases in a section/subsection |
| `stats` | Dataset metadata |

Page numbers are **printed book page numbers**.

## Workflow

1. **Route to a section.** Match the writing problem to a section in the map below, or just call `search`
   with 2-4 intent words: `search` maps intents (hedging, gap, future work, compare, cause, trend, ...) via
   `data/aliases.json`, boosts the matching section/subsection, and adds low-weight synonym expansion.
2. **Read the hits.** Each hit is grouped as `Section > Subsection (p. N)` with the `get` command to use;
   keep the default limit of 8 unless the user asks for more.
3. **Handle table/grid subsections.** Some subsections are multi-column sentence-builders (listed under
   "Related subsections ... [table/grid]"). Search cannot show them as phrases - run
   `get <sectionId> --sub <subsectionId>` and read the columns: pick one option per column to assemble a
   sentence. Example: `get being-cautious --sub being-cautious-when-giving-explanations`.
4. **Notes and lists.** Style guides, punctuation, articles, sentence/paragraph structure, writing process,
   connecting words, verbs, confused words and *evidence* collocations are notes/lists sections: run
   `get <sectionId>` (intent-mapped automatically by `search`, or found with `search "..." --notes`).
5. **Adapt, don't paste.** Replace `X`, `Y`, `Smith (2020)` etc. with the user's content and adjust
   tense/article/number. The book advises that reused phrases stay short and generic (roughly up to nine
   words, generic content words), so blend candidates into the user's own sentences rather than copying
   long runs verbatim.

## Keep context lean

- Pass `--section` or `--sub` to narrow searches; use `--limit` (e.g. 4-6) when you only need a few options.
- Fetch raw text for one subsection at a time; avoid `get` on a whole phrase section without `--sub`.
- Use `--max-chars 600` on `get` when a glance at the top of a subsection is enough.
- `--json` gives machine-readable results (ASCII-escaped) for further filtering in your own shell one-liners.

## Section map (ids for `outline` / `get` / `--section`)

**Major sections** (research paper / thesis parts)

| id | title | pages |
|---|---|---|
| `introducing-work` | Introducing Work | 7-31 |
| `reviewing-the-literature` | Reviewing the Literature | 32-46 |
| `describing-methods` | Describing Methods | 47-56 |
| `reporting-results` | Reporting Results | 57-64 |
| `discussing-findings` | Discussing Findings | 65-72 |
| `writing-conclusions` | Writing Conclusions | 73-82 |

**General functions**

| id | title | pages |
|---|---|---|
| `being-cautious` | Being Cautious (hedging, avoiding over-generalisation) | 84-87 |
| `being-critical` | Being Critical | 88-98 |
| `classifying-and-listing` | Classifying and Listing | 99-101 |
| `comparing-and-contrasting` | Comparing and Contrasting | 102-105 |
| `defining-terms` | Defining Terms | 106-110 |
| `describing-trends-and-projections` | Describing Trends and Projections | 111-112 |
| `describing-quantities` | Describing Quantities | 113-114 |
| `explaining-causality` | Explaining Causality | 115-118 |
| `giving-examples-as-support` | Giving Examples as Support | 119-120 |
| `indicating-shared-knowledge` | Indicating Shared Knowledge or Understanding | 121-122 |
| `signalling-transition` | Signalling Transition | 123-126 |
| `writing-about-the-past` | Writing about the Past | 127-128 |
| `writing-abstracts` | Writing Abstracts | 129-131 |
| `writing-acknowledgements` | Writing Acknowledgements (single virtual subsection `general-phrases`) | 132-133 |

**Notes on academic writing** (prose; use `get`)

| id | title | pages |
|---|---|---|
| `academic-style` | A Note on Academic Style | 135-137 |
| `style-in-academic-presentations` | A Note on Style in Academic Presentations | 138-140 |
| `british-and-us-spelling` | A Note on British and US Spelling | 141 |
| `gender-neutral-language` | A Note on Using Gender-Neutral Language | 142 |
| `punctuation` | A Note on Punctuation | 143 |
| `article-use` | A Note on Article Use | 144-145 |
| `sentence-structure` | A Note on Sentence Structure | 146-147 |
| `paragraph-structure` | A Note on Paragraph Structure | 148 |
| `the-writing-process` | A Note on the Writing Process | 149-150 |

**Useful lists**

| id | title | pages |
|---|---|---|
| `connecting-ideas` | A List of Words and Phrases for Connecting Ideas | 152 |
| `commonly-used-verbs` | A List of Commonly Used Verbs | 153-154 |
| `commonly-confused-words` | A List of Commonly Confused Words | 155-156 |
| `evidence-and-collocations` | The Word Evidence and some of its Common Collocations | 157-158 |
| `about-academic-phrasebank` | About Academic Phrasebank (front matter, preface, reuse guidance) | 4-5 |

## If a search comes back empty or noisy

- Use fewer, more contentful words (2-3), e.g. `search "compare differences"` rather than a full sentence.
- Try the wording of the relevant subsection title from `toc` / `outline` (phrases themselves may not contain
  the abstract word, e.g. "gap" lives in phrases like "far too little attention has been paid to ...").
- `--no-expand` disables intent alias expansion (useful for literal keyword search).
- Short section names are resolved by substring; ambiguous names print the candidate ids.

## Files

- `scripts/phrasebank.mjs` - the zero-dependency query CLI (Node >= 18).
- `data/index.json` - sections/subsections metadata; `data/phrases.json` - linear phrases;
  `data/texts.json` - raw layout text per subsection / notes section; `data/aliases.json` - intent map.
- `tools/build_phrasebank.mjs` - optional one-time rebuilder from the source PDF (needs `pdfjs-dist` and
  `pdftotext`); not used at runtime. See `README.md`.
- `install.ps1` - copies this folder to `%USERPROFILE%\.claude\skills\academic-phrasebank` (user-level skill).

## Copyright

The extracted text is from the Academic Phrasebank enhanced PDF (c) 2023 The University of Manchester,
licensed for the sole use of the individual who downloaded it. This skill is a private, local index for that
user; do not redistribute the data files or bulk-print the book's text.
