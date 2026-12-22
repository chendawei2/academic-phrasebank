#!/usr/bin/env node
/**
 * phrasebank.mjs - offline query CLI for the Academic Phrasebank skill.
 * Zero dependencies. Node.js >= 18. All output is ASCII-safe.
 *
 * Commands:
 *   toc [--json]
 *   outline <sectionId> [--json]
 *   search <query...> [--section id[,id]] [--sub id] [--limit N] [--notes] [--no-expand] [--json]
 *   get <sectionId> [--sub id[,id]] [--page N] [--max-chars N]
 *   phrases <sectionId> [--sub id] [--limit N]
 *   stats
 *
 * Page numbers are PRINTED book page numbers (PDF page - 1).
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');

function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(DATA, name), 'utf8'));
}

// ---------- ASCII-safe output ----------
const UNI_MAP = {
  '\u2018': "'", '\u2019': "'", '\u201a': "'", '\u201b': "'",
  '\u201c': '"', '\u201d': '"', '\u201e': '"',
  '\u2026': '...', '\u2013': '-', '\u2014': '-', '\u2212': '-',
  '\u2022': '*', '\u00a0': ' ', '\u2039': '<', '\u203a': '>',
  '\u2192': '->', '\u00d7': 'x', '\u00a9': '(c)', '\u00ae': '(R)',
};
function ascii(s) {
  return String(s).replace(/[\u2018\u2019\u201a\u201b\u201c\u201d\u201e\u2026\u2013\u2014\u2212\u2022\u00a0\u2039\u203a\u2192\u00d7\u00a9\u00ae]/g, (c) => UNI_MAP[c] || c)
    .replace(/[^\x00-\x7F]/g, (c) => '?');
}
function jsonAscii(obj) {
  return JSON.stringify(obj, null, 1).replace(/[\u007F-\uFFFF]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
const out = (s = '') => console.log(ascii(s));

// ---------- argument parsing ----------
function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { opt[k] = next; i++; }
      else opt[k] = true;
    } else pos.push(a);
  }
  return { pos, opt };
}

// ---------- text processing ----------
const STOP = new Set(('a an the of to in on for and or is are was were be been being that this these those with as by at from it its ' +
  'your you i we our their can how do does did what which when where who will would should could may might about into if then than ' +
  'there here so such not no but have has had using used use some any all more most very also me my').split(' '));

const IRREG = {
  studies: 'study', hypotheses: 'hypothesis', analyses: 'analysis', criteria: 'criterion', phenomena: 'phenomenon',
  data: 'data', found: 'found', findings: 'finding', results: 'result', summaries: 'summary', theories: 'theory',
  categories: 'category', variables: 'variable', respondents: 'respondent', participants: 'participant',
  phrases: 'phrase', sentences: 'sentence', paragraphs: 'paragraph', examples: 'example', reasons: 'reason',
  causes: 'cause', limitations: 'limitation', implications: 'implication', conclusions: 'conclusion',
  differences: 'difference', similarities: 'similarity', methods: 'method', sections: 'section', chapters: 'chapter',
};

function stem(w) {
  if (IRREG[w]) return IRREG[w];
  if (w.length <= 3) return w;
  if (/ies$/.test(w) && w.length > 4) w = w.slice(0, -3) + 'y';
  else if (/sses$/.test(w)) w = w.slice(0, -2);
  else if (/(ches|shes|xes|zes)$/.test(w)) w = w.slice(0, -2);
  else if (/s$/.test(w) && !/ss$/.test(w) && !/us$/.test(w)) w = w.slice(0, -1);
  if (/ing$/.test(w) && w.length > 5) w = w.slice(0, -3);
  else if (/ed$/.test(w) && w.length > 4) w = w.slice(0, -2);
  if (/ly$/.test(w) && w.length > 5) w = w.slice(0, -2);
  if (/([b-df-hj-np-tv-z])\1$/.test(w)) w = w.slice(0, -1);
  return w;
}
function tokenize(text) {
  const raw = String(text || '').toLowerCase().replace(/e\.g\./g, ' for example ').replace(/i\.e\./g, ' that is ')
    .replace(/\bet al\b/g, ' et al ').match(/[a-z][a-z'-]*/g) || [];
  const res = [];
  for (let w of raw) {
    w = w.replace(/^'+|'+$/g, '').replace(/'s$/, '');
    if (!w || w.length < 2) continue;
    if (STOP.has(w)) continue;
    res.push(stem(w));
  }
  return res;
}

// ---------- data loading ----------
const index = readJson('index.json');
const phrases = readJson('phrases.json');
let aliases = { intents: [] };
try { aliases = JSON.parse(fs.readFileSync(path.join(DATA, 'aliases.json'), 'utf8')); } catch { /* optional */ }

const secById = new Map(index.sections.map((s) => [s.id, s]));
const subByKey = new Map(); // "sec/sub" -> sub
for (const s of index.sections) {
  if (s.subsections) for (const sub of s.subsections) subByKey.set(`${s.id}/${sub.id}`, sub);
}

let _texts = null;
function getTexts() {
  if (!_texts) _texts = readJson('texts.json');
  return _texts;
}

// ---------- search index (built lazily once per process) ----------
let _docs = null;
let _df = null;
let _avgdl = 0;
function buildDocs() {
  if (_docs) return;
  _docs = [];
  _df = new Map();
  let total = 0;
  phrases.forEach((d, i) => {
    const sub = subByKey.get(`${d.sec}/${d.sub}`);
    const pToks = tokenize(d.p);
    const hToks = tokenize(sub ? sub.title : '');
    const tf = new Map();
    for (const t of pToks) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of hToks) tf.set(t, (tf.get(t) || 0) + 0.5);
    let len = 0;
    for (const v of tf.values()) len += v;
    for (const t of tf.keys()) _df.set(t, (_df.get(t) || 0) + 1);
    total += len;
    _docs.push({ i, sec: d.sec, sub: d.sub, p: d.p, tf, len, hToks: new Set(hToks) });
  });
  _avgdl = total / Math.max(1, _docs.length);
}

// ---------- intent matching ----------
function matchIntents(query) {
  const qLower = ' ' + query.toLowerCase().replace(/[^a-z0-9\s-]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  const qToks = new Set(tokenize(query));
  const matched = [];
  for (const intent of aliases.intents || []) {
    let hit = false;
    for (const trig of intent.triggers || []) {
      const tToks = tokenize(trig);
      if (!tToks.length) continue;
      if (trig.includes(' ') || trig.includes('-')) {
        if (tToks.every((t) => qToks.has(t))) { hit = true; break; }
        const plain = ' ' + trig.toLowerCase().replace(/[^a-z0-9\s-]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
        if (plain.trim().length >= 4 && qLower.includes(plain.trim())) { hit = true; break; }
      } else if (qToks.has(tToks[0])) { hit = true; break; }
    }
    if (hit) matched.push(intent);
  }
  return matched;
}

// standard BM25 score for one query term
function bm25Score(doc, t, D) {
  const df = _df.get(t) || 0;
  if (!df) return 0;
  const idf = Math.log(1 + (D - df + 0.5) / (df + 0.5));
  const k1 = 1.2, b = 0.6;
  const f = doc.tf.get(t);
  if (!f) return 0;
  return idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (doc.len / _avgdl))));
}

// ---------- command: search ----------
function cmdSearch(args) {
  const { pos, opt } = parseArgs(args);
  const query = pos.join(' ').trim();
  if (!query) { out('Usage: search <query...> [--section id[,id]] [--sub id] [--limit N] [--notes] [--no-expand] [--json]'); process.exit(1); }
  buildDocs();
  const D = _docs.length;
  const qTerms = [...new Set(tokenize(query))];
  const qLower = query.toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();

  const intents = opt['no-expand'] ? [] : matchIntents(query);
  const expandTerms = new Set();
  const boostSecs = new Set();
  const boostSubs = new Set();
  for (const it of intents) {
    for (const e of it.expand || []) for (const t of tokenize(e)) if (!qTerms.includes(t)) expandTerms.add(t);
    for (const s of it.sections || []) boostSecs.add(s);
    for (const s of it.subs || []) boostSubs.add(String(s).toLowerCase());
  }

  const secFilter = opt.section ? String(opt.section).split(',').map((s) => s.trim()).filter(Boolean) : null;
  const subFilter = opt.sub ? String(opt.sub).trim() : null;
  const limit = opt.limit !== undefined ? Math.max(1, parseInt(opt.limit, 10) || 8) : 8;

  if (!qTerms.length) { out('Query has no searchable words after stop-word removal. Try more specific words.'); process.exit(1); }

  // Count docs that match an original query term. If none do (e.g. pure-synonym
  // queries such as "hedging"), allow expansion-only matches from intent sections.
  let qMatchCount = 0;
  for (const doc of _docs) {
    if (secFilter && !secFilter.includes(doc.sec)) continue;
    if (subFilter && doc.sub !== subFilter) continue;
    let hasQ = false;
    for (const t of qTerms) if (doc.tf.has(t)) { hasQ = true; break; }
    const pLower = doc.p.toLowerCase();
    const exactSub = qLower.length >= 3 && pLower.includes(qLower);
    if (hasQ || exactSub) qMatchCount++;
  }
  const allowExpansionOnly = qMatchCount === 0;

  const scored = [];
  for (const doc of _docs) {
    if (secFilter && !secFilter.includes(doc.sec)) continue;
    if (subFilter && doc.sub !== subFilter) continue;
    // At least one original query term must match the phrase or its subsection title.
    let hasQ = false;
    for (const t of qTerms) if (doc.tf.has(t)) { hasQ = true; break; }
    const pLower = doc.p.toLowerCase();
    const exactSub = qLower.length >= 3 && pLower.includes(qLower);
    const expansionOnly = !hasQ && !exactSub;
    const subInfo = subByKey.get(`${doc.sec}/${doc.sub}`);
    const subText = ((subInfo ? subInfo.title : '') + ' ' + doc.sub).toLowerCase();
    let subBoostHit = false;
    for (const pat of boostSubs) if (subText.includes(pat)) { subBoostHit = true; break; }
    if (expansionOnly && !(allowExpansionOnly && (boostSecs.has(doc.sec) || subBoostHit))) continue;

    let s = 0;
    for (const t of qTerms) s += bm25Score(doc, t, D);
    for (const t of expandTerms) s += 0.25 * bm25Score(doc, t, D);
    // title match bonus
    let titleHits = 0; for (const t of qTerms) if (doc.hToks.has(t)) titleHits++;
    s += 1.2 * (titleHits / qTerms.length);
    // exact phrase substring bonus
    if (exactSub) s += 2.5;
    // intent section / subsection boost
    if (boostSecs.has(doc.sec)) s *= 1.8;
    if (subBoostHit) s *= 1.8;
    if (s > 0) scored.push({ doc, score: s });
  }
  scored.sort((a, b) => b.score - a.score || a.doc.p.length - b.doc.p.length || a.doc.p.localeCompare(b.doc.p));

  // pick top hits, dedupe identical (section, phrase) pairs
  const picked = [];
  const seen = new Set();
  for (const h of scored) {
    const key = h.doc.sec + '|' + h.doc.p;
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(h);
    if (picked.length >= limit) break;
  }

  // related subsections (tables/grids or title matches) not already in picked groups
  const pickedKeys = new Set(picked.map((h) => `${h.doc.sec}/${h.doc.sub}`));
  const related = [];
  const texts = getTexts();
  for (const s of index.sections) {
    if (s.kind !== 'phrases' || !s.subsections) continue;
    if (secFilter && !secFilter.includes(s.id)) continue;
    for (const sub of s.subsections) {
      const key = `${s.id}/${sub.id}`;
      if (pickedKeys.has(key)) continue;
      const subToks = new Set(tokenize(sub.title));
      let titleHits = 0; for (const t of qTerms) if (subToks.has(t)) titleHits++;
      let score = titleHits / qTerms.length;
      let why = titleHits ? 'title' : '';
      if (sub.grid) {
        const txt = (texts[s.id] && texts[s.id].subs && texts[s.id].subs[sub.id]) || '';
        const tLower = txt.toLowerCase();
        let textHits = 0; for (const t of qTerms) { if (tLower.includes(t)) textHits++; }
        if (qLower.length >= 4 && tLower.includes(qLower)) textHits = qTerms.length;
        if (textHits / qTerms.length > score && textHits / qTerms.length >= 0.5) { score = textHits / qTerms.length; why = 'table'; }
      }
      if (score >= 0.5) related.push({ sec: s.id, secTitle: s.title, sub: sub.id, subTitle: sub.title, page: sub.page, grid: !!sub.grid, score, why });
    }
  }
  related.sort((a, b) => b.score - a.score || a.page - b.page);
  const relatedTop = related.slice(0, 4);

  // Intent-mapped notes / lists sections (prose style guides, verb lists, etc.)
  const intentNotesSections = [...boostSecs]
    .map((id) => secById.get(id))
    .filter((s) => s && s.kind !== 'phrases')
    .map((s) => ({ id: s.id, title: s.title, printedStart: s.printedStart, printedEnd: s.printedEnd }));

  // optional notes/lists matches
  const notesMatches = [];
  if (opt.notes) {
    for (const s of index.sections) {
      if (s.kind === 'phrases') continue;
      const txt = (texts[s.id] && texts[s.id].text) || '';
      const lines = txt.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i].trim();
        if (ln.length < 12) continue;
        const lToks = new Set(tokenize(ln));
        let hits = 0; for (const t of qTerms) if (lToks.has(t)) hits++;
        const exact = qLower.length >= 4 && ln.toLowerCase().includes(qLower);
        if (exact || hits === qTerms.length) {
          notesMatches.push({ sec: s.id, secTitle: s.title, line: ln });
          if (notesMatches.length >= 6) break;
        }
      }
      if (notesMatches.length >= 6) break;
    }
  }

  if (opt.json) {
    console.log(jsonAscii({
      query,
      intents: intents.map((i) => ({ id: i.id, sections: i.sections })),
      expandedTerms: [...expandTerms],
      results: picked.map((h) => ({
        section: h.doc.sec, sectionTitle: (secById.get(h.doc.sec) || {}).title,
        subsection: h.doc.sub, subsectionTitle: (subByKey.get(`${h.doc.sec}/${h.doc.sub}`) || {}).title,
        page: (subByKey.get(`${h.doc.sec}/${h.doc.sub}`) || {}).page,
        score: +h.score.toFixed(3), phrase: h.doc.p,
      })),
      relatedSubsections: relatedTop,
      intentNotesSections,
      notesMatches,
    }));
    return;
  }

  // human/LLM-readable output
  let head = `Query: "${query}"`;
  if (intents.length) head += `  |  intent: ${intents.map((i) => i.id).join(', ')}`;
  if (expandTerms.size) head += `  |  expanded: ${[...expandTerms].slice(0, 12).join(', ')}${expandTerms.size > 12 ? ', ...' : ''}`;
  out(head);
  if (!picked.length) {
    out('No phrase matches. Try fewer or different keywords (e.g. drop X/Y placeholders), or use `toc` / `outline <section>`.');
  } else {
    // group by subsection, preserving score order of groups
    const groups = new Map();
    for (const h of picked) {
      const key = `${h.doc.sec}/${h.doc.sub}`;
      if (!groups.has(key)) groups.set(key, { sec: h.doc.sec, sub: h.doc.sub, hits: [] });
      groups.get(key).hits.push(h);
    }
    let gi = 0;
    for (const g of groups.values()) {
      gi++;
      const s = secById.get(g.sec) || {};
      const sub = subByKey.get(`${g.sec}/${g.sub}`) || {};
      out('');
      out(`${gi}) ${s.title} > ${sub.title}  (p. ${sub.page})`);
      out(`   [get: ${g.sec} --sub ${g.sub}]`);
      for (const h of g.hits) out(`   - ${h.doc.p}`);
    }
  }
  if (relatedTop.length) {
    out('');
    out('Related subsections (tables / grid phrase-builders / heading matches):');
    for (const r of relatedTop) out(`   - ${r.secTitle} > ${r.subTitle} (p. ${r.page})${r.grid ? ' [table/grid]' : ''}  [get: ${r.sec} --sub ${r.sub}]`);
  }
  if (intentNotesSections.length) {
    out('');
    out('See also (Notes / Useful Lists sections matched by intent):');
    for (const s of intentNotesSections) out(`   - ${s.title} (p.${s.printedStart}-${s.printedEnd})  [get: ${s.id}]`);
  }
  if (notesMatches.length) {
    out('');
    out('Matches in Notes / Useful Lists:');
    for (const n of notesMatches) out(`   - ${n.secTitle}: ${n.line}  [get: ${n.sec}]`);
  }
  if (picked.length) {
    out('');
    out(`View the full raw text (tables, sentence builders, notes): get <sectionId> --sub <subsectionId>`);
  }
}

// ---------- resolution helpers ----------
function resolveSection(q) {
  if (!q) return null;
  const exact = secById.get(q);
  if (exact) return { sec: exact };
  const lq = q.toLowerCase();
  const cands = index.sections.filter((s) => s.id.includes(lq) || s.title.toLowerCase().includes(lq));
  if (cands.length === 1) return { sec: cands[0] };
  return { cands };
}
function resolveSub(sec, q) {
  if (!sec.subsections) return { cands: [] };
  const exact = sec.subsections.find((s) => s.id === q);
  if (exact) return { sub: exact };
  const lq = q.toLowerCase();
  const cands = sec.subsections.filter((s) => s.id.includes(lq) || s.title.toLowerCase().includes(lq));
  if (cands.length === 1) return { sub: cands[0] };
  return { cands };
}

// ---------- command: toc ----------
function cmdToc(args) {
  const { opt } = parseArgs(args);
  if (opt.json) { console.log(jsonAscii({ meta: index.meta, parts: index.parts, sections: index.sections.map(({ id, title, part, kind, printedStart, printedEnd, subsections, phraseCount }) => ({ id, title, part, kind, printedStart, printedEnd, subsections: subsections ? subsections.length : 0, phrases: phraseCount ?? 0 })) })); return; }
  out(`${index.meta.title}`);
  out(`Sections: ${index.meta.counts.sections} | Subsections: ${index.meta.counts.subsections} | Phrases: ${index.meta.counts.phrases} | Page numbers are printed book pages.`);
  for (const part of index.parts) {
    const secs = index.sections.filter((s) => s.part === part.id);
    if (!secs.length) continue;
    out('');
    out(`[${part.title}]`);
    for (const s of secs) {
      const subs = s.subsections ? `${s.subsections.length} subs, ${s.phraseCount} phrases` : `${s.textLength || 0} chars`;
      out(`  ${s.id.padEnd(34)} ${s.title}  (p.${s.printedStart}-${s.printedEnd})  [${subs}]`);
    }
  }
}

// ---------- command: outline ----------
function cmdOutline(args) {
  const { pos, opt } = parseArgs(args);
  const r = resolveSection(pos[0]);
  if (!r || (!r.sec && !r.cands)) { out('Usage: outline <sectionId>'); process.exit(1); }
  if (!r.sec) { out('Ambiguous or unknown section. Candidates:'); r.cands.slice(0, 15).forEach((s) => out(`  ${s.id}  ${s.title}`)); process.exit(1); }
  const s = r.sec;
  if (opt.json) { console.log(jsonAscii(s)); return; }
  if (s.kind !== 'phrases') {
    out(`${s.title}  [${s.id}]  (p.${s.printedStart}-${s.printedEnd})  notes/lists section - use: get ${s.id}`);
    return;
  }
  out(`${s.title}  [${s.id}]  (p.${s.printedStart}-${s.printedEnd})  ${s.subsections.length} subsections, ${s.phraseCount} phrases`);
  s.subsections.forEach((sub, i) => {
    out(`  ${String(i + 1).padStart(2)}. ${sub.id}  |  ${sub.title}  (p.${sub.page})  [${sub.phraseCount} phrases${sub.grid ? ', has table/grid' : ''}]`);
  });
}

// ---------- command: get ----------
function cmdGet(args) {
  const { pos, opt } = parseArgs(args);
  const r = resolveSection(pos[0]);
  if (!r || (!r.sec && !r.cands)) { out('Usage: get <sectionId> [--sub <subsectionId>] [--page N]'); process.exit(1); }
  if (!r.sec) { out('Ambiguous or unknown section. Candidates:'); r.cands.slice(0, 15).forEach((s) => out(`  ${s.id}  ${s.title}`)); process.exit(1); }
  const s = r.sec;
  const texts = getTexts();
  const maxChars = opt['max-chars'] ? parseInt(opt['max-chars'], 10) : 0;
  const clamp = (t) => (maxChars && t.length > maxChars ? t.slice(0, maxChars) + `\n...[truncated ${t.length - maxChars} chars; pass --max-chars 0 for all]` : t);

  if (s.kind !== 'phrases') {
    const t = (texts[s.id] && texts[s.id].text) || '';
    out(`=== ${s.title}  [${s.id}]  (p.${s.printedStart}-${s.printedEnd}) ===`);
    out(clamp(t));
    return;
  }

  const subs = s.subsections || [];
  let targets = [];
  if (opt.sub) {
    const qs = String(opt.sub).split(',').map((x) => x.trim()).filter(Boolean);
    for (const q of qs) {
      const rr = resolveSub(s, q);
      if (rr.sub) targets.push(rr.sub);
      else {
        out(`Subsection "${q}" not found/ambiguous in ${s.id}. Candidates:`);
        (rr.cands.length ? rr.cands : subs).slice(0, 20).forEach((x) => out(`  ${x.id}  |  ${x.title}  (p.${x.page})`));
        process.exit(1);
      }
    }
  } else if (opt.page !== undefined) {
    const pn = parseInt(opt.page, 10);
    if (Number.isNaN(pn)) { out('--page expects a printed page number (e.g. 21).'); process.exit(1); }
    targets = subs.filter((x) => pn >= x.page && pn <= (x.endPage || x.page));
    const intro = texts[s.id] && texts[s.id].intro;
    if (!targets.length && intro && pn >= s.printedStart && pn < (subs[0] ? subs[0].page : Infinity)) {
      out(`=== ${s.title}  [${s.id}]  intro (p.${s.printedStart}-${(subs[0] ? subs[0].page - 1 : s.printedEnd)}) ===`);
      out(clamp(intro));
      return;
    }
    if (!targets.length) {
      out(`No subsection of ${s.id} covers printed page ${pn}. Subsections start at pages: ${subs.map((x) => x.page).join(', ')}`);
      process.exit(1);
    }
  } else {
    if (subs.length === 1) targets = subs;
    else {
      out(`${s.title}  [${s.id}]  (p.${s.printedStart}-${s.printedEnd}) - ${subs.length} subsections. Specify --sub <id> or --page <printed page>. Use outline ${s.id} to list them.`);
      const intro = texts[s.id] && texts[s.id].intro;
      if (intro) { out(''); out('--- intro ---\n' + clamp(intro)); }
      return;
    }
  }

  const all = texts[s.id] && texts[s.id].subs || {};
  for (const sub of targets) {
    out('');
    out(`=== ${s.title} > ${sub.title}  [${s.id} --sub ${sub.id}]  (p.${sub.page}${sub.endPage && sub.endPage !== sub.page ? '-' + sub.endPage : ''}) ===`);
    let t = all[sub.id] || '';
    if (t) out(clamp(t));
    else {
      out('[raw layout text unavailable; phrases from index:]');
      for (const p of phrases.filter((x) => x.sec === s.id && x.sub === sub.id)) out('  - ' + p.p);
    }
  }
}

// ---------- command: phrases ----------
function cmdPhrases(args) {
  const { pos, opt } = parseArgs(args);
  const r = resolveSection(pos[0]);
  if (!r || !r.sec) {
    out('Usage: phrases <sectionId> [--sub <subsectionId>] [--limit N]');
    if (r && r.cands) r.cands.slice(0, 15).forEach((s) => out(`  ${s.id}  ${s.title}`));
    process.exit(1);
  }
  const s = r.sec;
  if (s.kind !== 'phrases') { out(`${s.id} is a notes/lists section - use: get ${s.id}`); return; }
  let subs = s.subsections || [];
  if (opt.sub) {
    const rr = resolveSub(s, opt.sub);
    if (!rr.sub) { out('Subsection not found/ambiguous. Use outline ' + s.id); process.exit(1); }
    subs = [rr.sub];
  }
  const limit = opt.limit ? parseInt(opt.limit, 10) : 0;
  let count = 0;
  for (const sub of subs) {
    const list = phrases.filter((x) => x.sec === s.id && x.sub === sub.id);
    out(`## ${s.title} > ${sub.title}  [${s.id} --sub ${sub.id}]  (p.${sub.page})  ${list.length} phrases`);
    for (const d of list) {
      if (limit && count >= limit) return;
      out('  - ' + d.p);
      count++;
    }
  }
}

// ---------- command: stats ----------
function cmdStats() {
  out(`${index.meta.title}`);
  out(`Author: ${index.meta.author}`);
  out(`Copyright: ${index.meta.copyright}`);
  out(`Pages: ${index.meta.pages} | Sections: ${index.meta.counts.sections} | Subsections: ${index.meta.counts.subsections} | Linear phrases: ${index.meta.counts.phrases}`);
  out(`Generated: ${index.meta.generated}`);
}

// ---------- help ----------
function usage() {
  out(`Academic Phrasebank offline query tool (no network, no dependencies).

Usage:
  node scripts/phrasebank.mjs toc [--json]
  node scripts/phrasebank.mjs outline <sectionId> [--json]
  node scripts/phrasebank.mjs search "<query>" [--section id[,id]] [--sub id] [--limit N] [--notes] [--no-expand] [--json]
  node scripts/phrasebank.mjs get <sectionId> [--sub id[,id]] [--page N] [--max-chars N]
  node scripts/phrasebank.mjs phrases <sectionId> [--sub id] [--limit N]
  node scripts/phrasebank.mjs stats

Notes:
  - Page numbers are printed book page numbers.
  - \`search\` matches individual linear phrases and is intent-aware via data/aliases.json.
  - Table / grid phrase-builders (multi-column sentence frames) are NOT in the phrase index;
    use the "Related subsections" pointers from search, then \`get <section> --sub <id>\`.
  - \`--notes\` also searches the Notes on Academic Writing and Useful Lists sections.
  - Output is ASCII-safe; --json escapes non-ASCII as \\uXXXX.`);
}

// ---------- main ----------
const [cmd, ...rest] = process.argv.slice(2);
switch (cmd) {
  case 'toc': cmdToc(rest); break;
  case 'outline': cmdOutline(rest); break;
  case 'search': case 's': case 'find': cmdSearch(rest); break;
  case 'get': cmdGet(rest); break;
  case 'phrases': cmdPhrases(rest); break;
  case 'stats': cmdStats(); break;
  case 'help': case '--help': case '-h': case undefined: usage(); break;
  default:
    out(`Unknown command: ${cmd}`);
    usage();
    process.exit(1);
}
