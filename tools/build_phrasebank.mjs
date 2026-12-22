#!/usr/bin/env node
/**
 * build_phrasebank.mjs
 * Rebuilds the offline data files (data/index.json, data/phrases.json, data/texts.json)
 * from the Academic Phrasebank PDF (Morley, 2023, 5th ed., navigable PDF).
 *
 * One-time packaging tool only. The installed skill does NOT need this script,
 * pdfjs-dist, or pdftotext at runtime.
 *
 * Requirements:
 *   - Node.js >= 18
 *   - pdfjs-dist (npm install pdfjs-dist) — used to read font information so
 *     headings, linear phrases and table/grid blocks can be told apart.
 *   - pdftotext (poppler/xpdf, on PATH or via --pdftotext) — used to produce the
 *     layout-preserving text that is stored per subsection for `get` lookups.
 *
 * Usage:
 *   node tools/build_phrasebank.mjs --pdf "<path to phrasebank.pdf>" [--out ../data] [--pdftotext pdftotext]
 */
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------- CLI ----------
function parseCli(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      args[k] = v;
    }
  }
  return args;
}
const cli = parseCli(process.argv.slice(2));
if (!cli.pdf) {
  console.error('Usage: node tools/build_phrasebank.mjs --pdf <phrasebank.pdf> [--out <data-dir>] [--pdftotext <exe>]');
  process.exit(1);
}
const PDF_PATH = path.resolve(cli.pdf);
const OUT_DIR = path.resolve(cli.out || path.join(__dirname, '..', 'data'));
const PDFTOTEXT = typeof cli.pdftotext === 'string' ? cli.pdftotext : 'pdftotext';

// ---------- pdfjs-dist resolution ----------
// Try local node_modules first, then tools/node_modules, then NODE_PATH / global.
let pdfjs;
for (const spec of ['pdfjs-dist/legacy/build/pdf.mjs', path.join(__dirname, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs')]) {
  try {
    pdfjs = await import(spec.startsWith('pdfjs-dist') ? spec : 'file:///' + spec.replace(/\\/g, '/'));
    break;
  } catch (e) { /* try next */ }
}
if (!pdfjs) {
  console.error('Cannot find pdfjs-dist. Run: npm install pdfjs-dist  (inside tools/ or in a folder above this script).');
  process.exit(1);
}

// ---------- helpers ----------
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const slugify = (s) =>
  s.toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
const isFooter = (s) => /^\d+\s*\|\s*P\s*a\s*g\s*e\s*$/.test(s);
const cleanHeading = (s) => s.replace(/\s+\)/g, ')').replace(/\(\s+/g, '(').replace(/\s+/g, ' ').trim();

// ---------- PDF via pdfjs ----------
const data = new Uint8Array(fs.readFileSync(PDF_PATH));
const doc = await pdfjs.getDocument({ data, useSystemFonts: false, verbosity: 0 }).promise;
console.error(`[pdfjs] pages: ${doc.numPages}`);

function rowsFromPage(page) {
  const items = page.items.filter((it) => it.str != null && it.str !== '');
  const clusters = [];
  for (const it of items) {
    const y = it.transform[5];
    let r = clusters.find((r) => Math.abs(r.y - y) <= 1.8);
    if (!r) { r = { y, items: [] }; clusters.push(r); }
    r.items.push(it);
  }
  clusters.sort((a, b) => b.y - a.y);
  const rows = [];
  for (const cl of clusters) {
    cl.items.sort((a, b) => a.transform[4] - b.transform[4]);
    const cells = [];
    let cur = null;
    let pendingSpace = false;
    for (const it of cl.items) {
      const s = it.str;
      const x = it.transform[4];
      const w = it.width || 0;
      const H = Math.hypot(it.transform[2], it.transform[3]) || it.height || 11;
      const end = x + w;
      if (!s.trim()) {
        if (cur && s.includes(' ')) { pendingSpace = true; cur.x1 = Math.max(cur.x1, end); }
        continue;
      }
      if (!cur) {
        cur = { text: s.trim(), x0: x, x1: end, fonts: [it.fontName] };
      } else {
        const gap = x - cur.x1;
        if (gap > Math.max(7, H * 0.7)) {
          cells.push(cur);
          cur = { text: s.trim(), x0: x, x1: end, fonts: [it.fontName] };
        } else {
          const needSpace = (pendingSpace || gap > H * 0.18) && !/\s$/.test(cur.text) && !/^\s/.test(s);
          cur.text += (needSpace ? ' ' : '') + s.trim();
          cur.x1 = Math.max(cur.x1, end);
          cur.fonts.push(it.fontName);
        }
      }
      pendingSpace = false;
    }
    if (cur) cells.push(cur);
    if (!cells.length) continue;
    for (const c of cells) c.text = c.text.replace(/\s+/g, ' ').trim();
    const text = cells.map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim();
    const x0 = cells[0].x0;
    const x1 = cells[cells.length - 1].x1;
    rows.push({ y: cl.y, cells, text, x0, x1, width: x1 - x0 });
  }
  return rows;
}

const pages = [];
for (let pn = 1; pn <= doc.numPages; pn++) {
  const page = await doc.getPage(pn);
  const tc = await page.getTextContent();
  const fc = {};
  for (const it of tc.items) if (it.str && it.str.trim()) fc[it.fontName] = (fc[it.fontName] || 0) + it.str.length;
  const bodyFont = Object.entries(fc).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const rows = rowsFromPage(tc);
  for (const r of rows) {
    r.isFooter = isFooter(r.text);
    r.heading = !r.isFooter && r.cells[0].fonts[0] !== bodyFont && r.x0 < 86 &&
      !/[.…:;,!]$/.test(r.text) && !/^[•\-–—]/.test(r.text) && r.text.split(/\s+/).length >= 2;
  }
  pages.push({ page: pn, bodyFont, rows });
}

// ---------- layout text via pdftotext ----------
let layoutPages = null;
try {
  const tmpLayout = path.join(os.tmpdir(), `phrasebank_layout_${process.pid}.txt`);
  execFileSync(PDFTOTEXT, ['-enc', 'UTF-8', '-layout', PDF_PATH, tmpLayout], { stdio: ['ignore', 'ignore', 'pipe'] });
  const raw = fs.readFileSync(tmpLayout, 'utf8');
  try { fs.unlinkSync(tmpLayout); } catch {}
  layoutPages = raw.split('\f');
  // strip trailing empty page if present
  while (layoutPages.length && layoutPages[layoutPages.length - 1].trim() === '') layoutPages.pop();
  console.error(`[pdftotext] layout pages: ${layoutPages.length}`);
  if (layoutPages.length !== doc.numPages) {
    console.error(`[warn] layout page count (${layoutPages.length}) != pdf page count (${doc.numPages}); falling back to pdfjs row text`);
    layoutPages = null;
  }
} catch (e) {
  console.error('[warn] pdftotext not available — raw subsection text will be built from pdfjs rows (tables may be less readable).', e.message);
  layoutPages = null;
}
const layoutLines = (pn) => {
  if (layoutPages) return layoutPages[pn - 1].replace(/\r/g, '').split('\n');
  return pages[pn - 1].rows.map((r) => r.cells.map((c) => c.text).join('   '));
};
const cleanLayoutLines = (lines) => {
  const out = [];
  for (const ln of lines) {
    if (isFooter(ln.trim())) continue;
    out.push(ln.replace(/\s+$/, ''));
  }
  // trim leading/trailing blank lines
  while (out.length && !out[0].trim()) out.shift();
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out;
};

// ---------- section catalogue (curated from the book's contents / bookmarks) ----------
const PARTS = [
  { id: 'about', title: 'Front matter' },
  { id: 'major-sections', title: 'Major Sections (research paper / thesis sections)' },
  { id: 'general-functions', title: 'General Functions of Academic Writing' },
  { id: 'notes', title: 'Notes on Academic Writing' },
  { id: 'useful-lists', title: 'Useful Lists' },
];

const SECTIONS = [
  { id: 'about-academic-phrasebank', title: 'About Academic Phrasebank', part: 'about', kind: 'notes', page: 5 },
  { id: 'introducing-work', title: 'Introducing Work', part: 'major-sections', kind: 'phrases', page: 8 },
  { id: 'reviewing-the-literature', title: 'Reviewing the Literature', part: 'major-sections', kind: 'phrases', page: 33 },
  { id: 'describing-methods', title: 'Describing Methods', part: 'major-sections', kind: 'phrases', page: 48 },
  { id: 'reporting-results', title: 'Reporting Results', part: 'major-sections', kind: 'phrases', page: 58 },
  { id: 'discussing-findings', title: 'Discussing Findings', part: 'major-sections', kind: 'phrases', page: 66 },
  { id: 'writing-conclusions', title: 'Writing Conclusions', part: 'major-sections', kind: 'phrases', page: 74 },
  { id: 'being-cautious', title: 'Being Cautious', part: 'general-functions', kind: 'phrases', page: 85 },
  { id: 'being-critical', title: 'Being Critical', part: 'general-functions', kind: 'phrases', page: 89 },
  { id: 'classifying-and-listing', title: 'Classifying and Listing', part: 'general-functions', kind: 'phrases', page: 100 },
  { id: 'comparing-and-contrasting', title: 'Comparing and Contrasting', part: 'general-functions', kind: 'phrases', page: 103 },
  { id: 'defining-terms', title: 'Defining Terms', part: 'general-functions', kind: 'phrases', page: 107 },
  { id: 'describing-trends-and-projections', title: 'Describing Trends and Projections', part: 'general-functions', kind: 'phrases', page: 112 },
  { id: 'describing-quantities', title: 'Describing Quantities', part: 'general-functions', kind: 'phrases', page: 114 },
  { id: 'explaining-causality', title: 'Explaining Causality', part: 'general-functions', kind: 'phrases', page: 116 },
  { id: 'giving-examples-as-support', title: 'Giving Examples as Support', part: 'general-functions', kind: 'phrases', page: 120 },
  { id: 'indicating-shared-knowledge', title: 'Indicating Shared Knowledge or Understanding', part: 'general-functions', kind: 'phrases', page: 122 },
  { id: 'signalling-transition', title: 'Signalling Transition', part: 'general-functions', kind: 'phrases', page: 124 },
  { id: 'writing-about-the-past', title: 'Writing about the Past', part: 'general-functions', kind: 'phrases', page: 128 },
  { id: 'writing-abstracts', title: 'Writing Abstracts', part: 'general-functions', kind: 'phrases', page: 130 },
  { id: 'writing-acknowledgements', title: 'Writing Acknowledgements', part: 'general-functions', kind: 'phrases', page: 133 },
  { id: 'academic-style', title: 'A Note on Academic Style', part: 'notes', kind: 'notes', page: 136 },
  { id: 'style-in-academic-presentations', title: 'A Note on Style in Academic Presentations', part: 'notes', kind: 'notes', page: 139 },
  { id: 'british-and-us-spelling', title: 'A Note on British and US Spelling', part: 'notes', kind: 'notes', page: 142 },
  { id: 'gender-neutral-language', title: 'A Note on Using Gender-Neutral Language', part: 'notes', kind: 'notes', page: 143 },
  { id: 'punctuation', title: 'A Note on Punctuation', part: 'notes', kind: 'notes', page: 144 },
  { id: 'article-use', title: 'A Note on Article Use', part: 'notes', kind: 'notes', page: 145 },
  { id: 'sentence-structure', title: 'A Note on Sentence Structure', part: 'notes', kind: 'notes', page: 147 },
  { id: 'paragraph-structure', title: 'A Note on Paragraph Structure', part: 'notes', kind: 'notes', page: 149 },
  { id: 'the-writing-process', title: 'A Note on the Writing Process', part: 'notes', kind: 'notes', page: 150 },
  { id: 'connecting-ideas', title: 'A List of Words and Phrases for Connecting Ideas', part: 'useful-lists', kind: 'notes', page: 153 },
  { id: 'commonly-used-verbs', title: 'A List of Commonly Used Verbs', part: 'useful-lists', kind: 'notes', page: 154 },
  { id: 'commonly-confused-words', title: 'A List of Commonly Confused Words', part: 'useful-lists', kind: 'notes', page: 156 },
  { id: 'evidence-and-collocations', title: 'The Word Evidence and some of its Common Collocations', part: 'useful-lists', kind: 'notes', page: 158 },
];

// ---------- flatten rows and locate section starts ----------
const flat = [];
for (const p of pages) for (const r of p.rows) flat.push({ pn: p.page, row: r });
const flatIdx = new Map(); // row object -> index
flat.forEach((e, i) => flatIdx.set(e.row, i));

function findSectionStart(sec) {
  const target = norm(sec.title);
  for (const delta of [0, -1, 1]) {
    const p = pages[sec.page + delta - 1];
    if (!p) continue;
    const r = p.rows.find((r) => r.heading && norm(r.text) === target);
    if (r) return { pn: p.page, row: r };
  }
  for (const delta of [0, -1, 1]) {
    const p = pages[sec.page + delta - 1];
    if (!p) continue;
    const r = p.rows.find((r) => r.heading && Math.abs(norm(r.text).length - target.length) < 15 &&
      (norm(r.text).includes(target) || target.includes(norm(r.text))));
    if (r) return { pn: p.page, row: r };
  }
  return null;
}
for (const sec of SECTIONS) {
  const st = findSectionStart(sec);
  if (!st) { console.error('!! section title not found:', sec.id, sec.title); continue; }
  sec.startFlat = flatIdx.get(st.row);
  sec.startPage = st.pn;
}

const DIVIDER_TITLES = new Set(['major sections', 'general functions of academic writing', 'notes on academic writing', 'useful lists'].map(norm));
const isDividerPage = (pn) => {
  const rows = pages[pn - 1].rows.filter((r) => !r.isFooter);
  return rows.length === 1 && DIVIDER_TITLES.has(norm(rows[0].text));
};

for (let i = 0; i < SECTIONS.length; i++) {
  const sec = SECTIONS[i];
  if (sec.startFlat == null) continue;
  let end = i + 1 < SECTIONS.length ? SECTIONS[i + 1].startFlat - 1 : flat.length - 1;
  // trim trailing part-divider pages (e.g. "General Functions of Academic Writing")
  while (end >= sec.startFlat && isDividerPage(flat[end].pn)) {
    const pn = flat[end].pn;
    while (end >= sec.startFlat && flat[end].pn === pn) end--;
  }
  sec.endFlat = end;
  sec.endPage = flat[end].pn;
}

// ---------- layout helpers ----------
// Find heading lines of a title on a layout page; returns {lineIdx, endLineIdx}
function locateTitleInLayout(pn, title, fromIdx = 0) {
  const lines = layoutLines(pn);
  const nTitle = norm(title);
  for (let i = fromIdx; i < lines.length; i++) {
    const nl = norm(lines[i]);
    if (!nl || nl.length < 6) continue;
    if (nl === nTitle) return { lineIdx: i, endLineIdx: i };
    if (nTitle.startsWith(nl) && nl.length >= 10) {
      // heading wrapped over multiple lines
      let acc = nl;
      for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
        const nj = norm(lines[j]);
        if (!nj) continue;
        acc += nj;
        if (acc === nTitle) return { lineIdx: i, endLineIdx: j };
        if (!nTitle.startsWith(acc)) break;
      }
    }
  }
  // fuzzy: exact match ignoring case of leading spaces already handled; try substring
  for (let i = fromIdx; i < lines.length; i++) {
    const nl = norm(lines[i]);
    if (nl.length >= 12 && (nl.includes(nTitle) || nTitle.includes(nl))) return { lineIdx: i, endLineIdx: i };
  }
  return null;
}

function layoutBlock(entries) {
  // raw text from pdftotext for a list of flat entries (may span pages); fallback to pdfjs rows
  if (!layoutPages) {
    return entries.filter((e) => !e.row.isFooter).map((e) => e.row.cells.map((c) => c.text).join('   ')).join('\n');
  }
  const byPage = new Map();
  for (const e of entries) {
    if (!byPage.has(e.pn)) byPage.set(e.pn, []);
    byPage.get(e.pn).push(e);
  }
  const chunks = [];
  for (const [pn, es] of byPage) {
    const all = cleanLayoutLines(layoutLines(pn));
    const rows = es.map((e) => e.row);
    // find first and last row text in layout lines
    let start = -1, end = all.length - 1;
    const normLine = (l) => norm(l);
    const firstTxt = norm(rows[0].text).slice(0, 24);
    for (let i = 0; i < all.length; i++) {
      if (firstTxt && normLine(all[i]).includes(firstTxt)) { start = i; break; }
    }
    const lastTxt = norm(rows[rows.length - 1].text).slice(0, 24);
    if (start >= 0 && lastTxt) {
      for (let i = all.length - 1; i >= start; i--) {
        if (normLine(all[i]).includes(lastTxt)) { end = i; break; }
      }
    }
    if (start < 0) {
      // fallback: pdfjs rows for this page
      chunks.push(es.filter((e) => !e.row.isFooter).map((e) => e.row.cells.map((c) => c.text).join('   ')).join('\n'));
    } else {
      chunks.push(all.slice(start, end + 1).join('\n'));
    }
  }
  return chunks.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- build sections ----------
const outSections = [];
const phraseDocs = [];
const texts = {};

for (const sec of SECTIONS) {
  if (sec.startFlat == null) continue;
  const startRow = flat[sec.startFlat].row;
  const entries = flat.slice(sec.startFlat, sec.endFlat + 1);
  const startPage = entries[0].pn;
  const endPage = entries[entries.length - 1].pn;
  const secOut = {
    id: sec.id, title: sec.title, part: sec.part, kind: sec.kind,
    startPage, endPage, printedStart: startPage - 1, printedEnd: endPage - 1,
  };

  if (sec.kind === 'phrases') {
    // --- headings (merge wrapped heading rows) ---
    const heads = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e.row.heading) continue;
      if (heads.length) {
        const prev = heads[heads.length - 1];
        const prevLastIdx = prev.endIdx;
        if (i + sec.startFlat === prevLastIdx + 1 &&
            (/^[a-z(]/.test(e.row.text) || /(the|of|and|or|a|an|to|in|for|with|on|by|using|from)\s*$/i.test(prev.text))) {
          prev.text = cleanHeading(prev.text + ' ' + e.row.text);
          prev.endIdx = i + sec.startFlat;
          continue;
        }
      }
      heads.push({ text: cleanHeading(e.row.text), startIdx: i + sec.startFlat, endIdx: i + sec.startFlat, page: e.pn });
    }
    const titleHeadIdx = heads.findIndex((h) => norm(h.text) === norm(sec.title) || norm(h.text).startsWith(norm(sec.title)));
    if (titleHeadIdx < 0) console.error('!! section title heading not found:', sec.id);
    const subHeads = heads.filter((h, i) => i !== titleHeadIdx);

    // --- raw layout intro text ---
    let intro = '';
    if (layoutPages) {
      const firstSubPage = subHeads.length ? subHeads[0].page : null;
      const introChunks = [];
      const titleLoc = locateTitleInLayout(startPage, sec.title) || { endLineIdx: 0 };
      if (firstSubPage === startPage) {
        const loc = locateTitleInLayout(startPage, subHeads[0].text, titleLoc.endLineIdx + 1);
        if (loc) introChunks.push(cleanLayoutLines(layoutLines(startPage).slice(titleLoc.endLineIdx + 1, loc.lineIdx)).join('\n'));
      } else if (!firstSubPage) {
        // no subsections: raw handled by subsection fallback below
      } else {
        introChunks.push(cleanLayoutLines(layoutLines(startPage).slice(titleLoc.endLineIdx + 1)).join('\n'));
        for (let pn = startPage + 1; pn < firstSubPage; pn++) introChunks.push(cleanLayoutLines(layoutLines(pn)).join('\n'));
      }
      intro = introChunks.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    }

    // --- collect subsections ---
    const subs = [];
    const parseBlock = (bodyEntries) => {
      const phrases = [];
      const gridLines = [];
      let prevWasPhrase = false;
      const endsTerminal = (s) => /[.…:?!]["'”’)\]]*$/.test(s.trim());
      for (const be of bodyEntries) {
        const r = be.row;
        if (r.isFooter) continue;
        const firstText = r.cells[0].text;
        if (/^[•▪◦‣–—\-*]\s?/.test(firstText)) { prevWasPhrase = false; continue; } // bullet example line
        if (/^\d{1,3}$/.test(r.text.trim())) { prevWasPhrase = false; continue; }  // footnote marker
        const longProse = r.x0 >= 80.5 && r.cells.length === 1 && (r.text.length >= 50 || r.width >= 300);
        if (longProse) { prevWasPhrase = false; continue; }
        if (r.cells.length === 1 && r.x0 < 80.5) {
          // wrapped phrase line: previous phrase row did not finish and this row continues in lower case
          if (prevWasPhrase && phrases.length && !endsTerminal(phrases[phrases.length - 1]) && /^[a-z0-9]/.test(r.text)) {
            phrases[phrases.length - 1] = phrases[phrases.length - 1] + ' ' + r.text;
          } else {
            phrases.push(r.text);
          }
          prevWasPhrase = true;
        } else {
          gridLines.push(r.text);
          prevWasPhrase = false;
        }
      }
      return { phrases, gridLines };
    };

    // Unified list: real subheadings, or one virtual "General phrases" block
    // (e.g. Writing Acknowledgements has phrases directly under the section title).
    const headList = subHeads.length
      ? subHeads.map((h) => ({ text: h.text, page: h.page, startIdx: h.startIdx, endIdx: h.endIdx, virtual: false }))
      : [{ text: 'General phrases', page: startPage, startIdx: sec.startFlat, endIdx: sec.startFlat, virtual: true }];

    const subTextArr = [];
    for (let h = 0; h < headList.length; h++) {
      const head = headList[h];
      const nextHead = headList[h + 1];
      const bodyStart = head.virtual ? sec.startFlat + 1 : head.endIdx + 1;
      const bodyEnd = nextHead ? (nextHead.virtual ? sec.endFlat : nextHead.startIdx - 1) : sec.endFlat;
      const bodyEntries = flat.slice(bodyStart, bodyEnd + 1);
      const { phrases, gridLines } = parseBlock(bodyEntries);
      const subEndPage = bodyEntries.length ? bodyEntries[bodyEntries.length - 1].pn : head.page;
      subs.push({ id: null, title: head.text, page: head.page, endPage: subEndPage, phrases, grid: gridLines.length > 0 });

      // raw layout text for this subsection
      if (!layoutPages) {
        subTextArr.push(layoutBlock(bodyEntries));
        continue;
      }
      const chunks = [];
      const loc = locateTitleInLayout(head.page, sec.title && head.virtual ? sec.title : head.text) || (head.virtual ? locateTitleInLayout(startPage, sec.title) : null);
      if (!loc) {
        subTextArr.push(layoutBlock(bodyEntries));
        continue;
      }
      const lastPage = nextHead ? (nextHead.page) : endPage;
      if (nextHead && nextHead.page === head.page) {
        const locNext = nextHead.virtual ? null : locateTitleInLayout(head.page, nextHead.text, loc.endLineIdx + 1);
        const endLine = locNext ? locNext.lineIdx : layoutLines(head.page).length;
        chunks.push(cleanLayoutLines(layoutLines(head.page).slice(loc.endLineIdx + 1, endLine)).join('\n'));
      } else {
        chunks.push(cleanLayoutLines(layoutLines(head.page).slice(loc.endLineIdx + 1)).join('\n'));
        for (let pn = head.page + 1; pn <= lastPage; pn++) {
          if (nextHead && pn === nextHead.page) {
            const locNext = nextHead.virtual ? null : locateTitleInLayout(pn, nextHead.text);
            const endLine = locNext ? locNext.lineIdx : layoutLines(pn).length;
            chunks.push(cleanLayoutLines(layoutLines(pn).slice(0, endLine)).join('\n'));
          } else {
            chunks.push(cleanLayoutLines(layoutLines(pn)).join('\n'));
          }
        }
      }
      subTextArr.push(chunks.join('\n').replace(/\n{3,}/g, '\n\n').trim());
    }

    // --- subsection ids + docs ---
    const used = new Map();
    const subTexts = {};
    subs.forEach((s, idx) => {
      const base = slugify(s.title) || `sub-${idx + 1}`;
      let id = base;
      let n = 2;
      while (used.has(id)) { id = `${base}-${n++}`; }
      used.set(id, true);
      s.id = id;
      subTexts[id] = subTextArr[idx];
      for (const ph of s.phrases) phraseDocs.push({ sec: sec.id, sub: s.id, p: ph });
    });
    texts[sec.id] = intro ? { intro, subs: subTexts } : { subs: subTexts };
    secOut.subsections = subs.map((s) => ({ id: s.id, title: s.title, page: s.page, endPage: s.endPage, phraseCount: s.phrases.length, grid: s.grid }));
    secOut.phraseCount = subs.reduce((a, s) => a + s.phrases.length, 0);
    if (intro) secOut.hasIntro = true;
  } else {
    // notes / lists: raw layout text of the whole section
    let raw = '';
    if (layoutPages) {
      const chunks = [];
      for (let pn = startPage; pn <= endPage; pn++) chunks.push(cleanLayoutLines(layoutLines(pn)).join('\n'));
      raw = chunks.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    } else {
      raw = layoutBlock(entries);
    }
    texts[sec.id] = { text: raw };
    secOut.textLength = raw.length;
  }
  outSections.push(secOut);
}

// ---------- write files ----------
fs.mkdirSync(OUT_DIR, { recursive: true });
const index = {
  meta: {
    title: 'Academic Phrasebank (5th edition, 2023 enhanced navigable PDF)',
    author: 'Dr John Morley, The University of Manchester',
    copyright: '©2023 The University of Manchester. For the sole use of the individual who downloaded it. Do not redistribute.',
    pages: doc.numPages,
    note: 'Page numbers are printed book page numbers (PDF page - 1).',
    generated: new Date().toISOString(),
    counts: {
      sections: outSections.length,
      subsections: outSections.reduce((a, s) => a + (s.subsections ? s.subsections.length : 0), 0),
      phrases: phraseDocs.length,
    },
  },
  parts: PARTS,
  sections: outSections,
};
fs.writeFileSync(path.join(OUT_DIR, 'index.json'), JSON.stringify(index, null, 1), 'utf8');
fs.writeFileSync(path.join(OUT_DIR, 'phrases.json'), JSON.stringify(phraseDocs), 'utf8');
fs.writeFileSync(path.join(OUT_DIR, 'texts.json'), JSON.stringify(texts), 'utf8');

console.error('Sections:', outSections.length, 'phrases:', phraseDocs.length);
for (const s of outSections) {
  const subs = s.subsections ? s.subsections.length : 0;
  const gridSubs = s.subsections ? s.subsections.filter((x) => x.grid).length : 0;
  console.error(`  ${s.id.padEnd(34)} p${String(s.printedStart).padStart(3)}-${String(s.printedEnd).padEnd(3)} ${s.kind.padEnd(7)} subs=${String(subs).padStart(2)} phrases=${String(s.phraseCount ?? '-').padStart(3)} gridSubs=${gridSubs}`);
}
console.error('Wrote:', OUT_DIR);
