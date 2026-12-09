// Parses OCR text from a graded Pokémon slab label into structured fields,
// and builds search queries/links from those fields. Works in the browser and Node.

const GRADE_WORDS = [
  'GEM MT', 'GEM MINT', 'PRISTINE', 'BLACK LABEL', 'NM-MT', 'NM MT', 'NEAR MINT-MINT', 'NEAR MINT',
  'EX-MT', 'EX MT', 'VG-EX', 'MINT', 'NM', 'EX', 'VG', 'GOOD', 'FAIR', 'PR', 'POOR', 'AUTHENTIC',
];

const VARIANT_PATTERNS = [
  /1ST\s*EDITION/, /SHADOWLESS/, /REVERSE\s*HOLO/, /REV\.?\s*FOIL/, /HOLO(?:FOIL)?/, /FULL\s*ART/,
  /SPECIAL\s*ILLUSTRATION\s*RARE/, /ILLUSTRATION\s*RARE/, /SECRET\s*RARE/, /ALT(?:ERNATE)?\s*ART/,
  /GOLD\s*STAR/, /STAFF/, /PRERELEASE/, /CRYSTAL/, /PROMO/, /HYPER\s*RARE/, /ULTRA\s*RARE/,
];

const GRADER_PATTERNS = [
  ['BGS', /BECKETT|\bBGS\b|\bBVG\b/],
  ['CGC', /\bCGC\b|CERTIFIED\s*GUARANTY/],
  ['SGC', /\bSGC\b/],
  ['TAG', /\bTAG\b\s*GRADING|\bTAG\b/],
  ['PSA', /\bPSA\b|PROFESSIONAL\s*SPORTS\s*AUTH/],
];

function clean(text) {
  return String(text || '')
    .toUpperCase()
    .replace(/[“”"`´‘’|]/g, ' ')
    .replace(/[ \t]+/g, ' ');
}

function titleCase(s) {
  return s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Ex|Gx|Vmax|Vstar|V)\b/g, (m) => m.toUpperCase());
}

export function detectGrader(text) {
  for (const [name, re] of GRADER_PATTERNS) if (re.test(text)) return name;
  // PSA labels often OCR without the logo; their grade wording is distinctive.
  if (/GEM\s*MT|NM-MT|EX-MT|VG-EX/.test(text)) return 'PSA';
  if (/PRISTINE|GEM\s*MINT/.test(text)) return 'CGC';
  return '';
}

export function detectGrade(text) {
  const words = GRADE_WORDS.map((w) => w.replace(/[-\s]+/g, '[-\\s]*')).join('|');
  // "GEM MT 10" (PSA style) or "10 GEM MINT" / "9.5 GEM MINT" (BGS/CGC style).
  const after = new RegExp(`(?:${words})\\s*(10|[1-9](?:[.,]5)?)\\b`);
  const before = new RegExp(`\\b(10|[1-9](?:[.,]5)?)\\s*(?:${words})`);
  const m = text.match(after) || text.match(before);
  if (m) return m[1].replace(',', '.');
  // PSA prints "GEM MT" on one row and "10" on the next, so OCR splits them.
  const word = text.match(new RegExp(`\\b(${words})\\b`));
  if (word) {
    const rest = text.slice(word.index + word[0].length, word.index + word[0].length + 80);
    const n = rest.replace(/#\s*\S+/g, ' ').match(/(?:^|[\s])(10|[1-9](?:[.,]5)?)(?=\s|$)/);
    if (n) return n[1].replace(',', '.');
    const implied = { 'GEM MT': '10', 'GEM MINT': '10', PRISTINE: '10', 'NM-MT': '8', 'NM MT': '8', 'EX-MT': '6', 'EX MT': '6', 'VG-EX': '4' };
    const key = word[1].replace(/\s+/g, ' ');
    if (implied[key]) return implied[key];
  }
  if (/AUTHENTIC/.test(text)) return 'Authentic';
  // Last resort: a lone grade number at the end of a line ("MAGIKARP 10").
  const lone = text.match(/[A-Z]\s+(10|[1-9](?:[.,]5)?)\s*$/m);
  return lone ? lone[1].replace(',', '.') : '';
}

export function detectCert(text) {
  // The cert is normally the longest run of 7-10 digits on the label.
  const runs = (text.replace(/(\d)\s(?=\d{3}\b)/g, '$1').match(/\b\d{7,10}\b/g) || [])
    .filter((d) => !/^(19|20)\d{2}$/.test(d));
  runs.sort((a, b) => b.length - a.length);
  return runs[0] || '';
}

export function detectYear(text) {
  const m = text.match(/\b(199[6-9]|20[0-3]\d)\b/);
  return m ? m[1] : '';
}

export function detectNumber(text) {
  const hash = text.match(/#\s*([A-Z]{0,5}-?\d{1,4}[A-Z]?(?:\s*\/\s*[A-Z]{0,3}\d{1,4})?)/);
  if (hash) return hash[1].replace(/\s+/g, '');
  const slash = text.match(/\b(\d{1,3}\s*\/\s*\d{2,3})\b/);
  if (slash) return slash[1].replace(/\s+/g, '');
  return '';
}

export function detectVariant(text) {
  const found = [];
  for (const re of VARIANT_PATTERNS) {
    const m = text.match(re);
    if (m && !found.some((f) => f.includes(m[0].replace(/\s+/g, ' ')))) found.push(m[0].replace(/\s+/g, ' '));
  }
  return found.map(titleCase).join(' ');
}

function isNoiseLine(line) {
  return (
    !/[A-Z]{3,}/.test(line) ||
    /\b(PSA|BGS|BECKETT|CGC|SGC|CERT|GRADING|AUTHENTIC|GUARANTY|COLLECTIBLES|\.COM|WWW)\b/.test(line)
  );
}

function stripGradeWords(line) {
  let s = line;
  for (const w of GRADE_WORDS) s = s.replace(new RegExp(`\\b${w.replace(/[-\s]+/g, '[-\\s]*')}\\b\\s*(10|[1-9](?:[.,]5)?)?`, 'g'), ' ');
  return s.replace(/\b\d{6,}\b/g, ' ').replace(/\s+(10|[1-9](?:[.,]5)?)\s*$/, ' ').replace(/\s+/g, ' ').trim();
}

// Returns { set, name } using the usual label layout:
// line 1: "2023 POKEMON <SET> #<NUM>", line 2: "<CARD NAME>", line 3: variant.
export function detectSetAndName(text) {
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  let set = '';
  let name = '';
  const headerIdx = lines.findIndex((l) => /POKEMON|POKÉMON|\b(19|20)\d{2}\b/.test(l) && !isNoiseLine(l));
  if (headerIdx >= 0) {
    const header = stripGradeWords(lines[headerIdx]);
    const m = header.match(/POK[EÉ]MON\s+(.*?)(?:#|$)/);
    set = (m ? m[1] : header.replace(/\b(19|20)\d{2}\b/, '').split('#')[0]).trim();
    for (let i = headerIdx + 1; i < lines.length; i++) {
      const candidate = stripGradeWords(lines[i]).replace(/#.*$/, '').trim();
      if (isNoiseLine(candidate) || candidate.length < 3) continue;
      const variantOnly = VARIANT_PATTERNS.some((re) => re.test(candidate)) && candidate.replace(new RegExp(VARIANT_PATTERNS.map((r) => r.source).join('|'), 'g'), '').trim().length < 3;
      if (variantOnly) continue;
      name = candidate;
      break;
    }
  }
  if (!name) {
    const fallback = lines.map(stripGradeWords).find((l) => !isNoiseLine(l) && !/POK[EÉ]MON/.test(l) && l.length >= 3);
    name = fallback || '';
  }
  // Drop variant words from the name; they are kept separately.
  for (const re of VARIANT_PATTERNS) name = name.replace(re, ' ');
  name = name.replace(/(^|\s)-+|-+(\s|$)/g, ' ');
  set = set.replace(/\bJAPANESE\b/, ' ');
  return { set: titleCase(set.replace(/\s+/g, ' ').trim()), name: titleCase(name.replace(/[^A-Z0-9'&.\- ]/g, ' ').replace(/\s+/g, ' ').trim()) };
}

export function parseLabel(rawText) {
  const text = clean(rawText);
  const { set, name } = detectSetAndName(text);
  const cert = detectCert(text);
  // PSA certs are 8-9 digits; CGC and BGS are 10. Used only when no logo text was read.
  const grader = detectGrader(text) || (/^\d{8,9}$/.test(cert) ? 'PSA' : '');
  return {
    grader,
    grade: detectGrade(text),
    cert,
    year: detectYear(text),
    set,
    name,
    number: detectNumber(text),
    variant: detectVariant(text),
    language: /JAPANESE|\bJPN\b|\bJP\b/.test(text) ? 'Japanese' : '',
  };
}

// Turns PSA's cert record (the PSACert object from the PSA Public API) into card fields.
// PSA's Brand already holds "POKEMON <SET>", e.g. "POKEMON ASC EN-ASCENDED HEROES".
export function cardFromPsaCert(psa) {
  if (!psa) return null;
  const brand = String(psa.Brand || '').trim();
  const japanese = /JAPANESE/i.test(brand);
  const set = brand.replace(/^POK[EÉ]MON\s*/i, '').replace(/^JAPANESE\s*/i, '').trim();
  const gradeText = String(psa.CardGrade || psa.GradeDescription || '').toUpperCase();
  const g = gradeText.match(/(10|[1-9](?:\.5)?)\s*$/) || gradeText.match(/\b(10|[1-9](?:\.5)?)\b/);
  return {
    grader: 'PSA',
    grade: g ? g[1] : (/AUTHENTIC/.test(gradeText) ? 'Authentic' : ''),
    cert: String(psa.CertNumber || ''),
    year: String(psa.Year || '').trim(),
    set: set.toUpperCase(),
    name: String(psa.Subject || '').trim().toUpperCase(),
    number: String(psa.CardNumber || '').trim(),
    variant: String(psa.Variety || '').trim().toUpperCase(),
    language: japanese ? 'Japanese' : '',
  };
}

// Full card title the way PSA prints it, e.g.
// "2026 POKEMON ASC EN-ASCENDED HEROES #226 PSYDUCK ILLUSTRATION RARE", then the slab grade.
export function labelTitle(card) {
  const title = [
    card.year,
    'POKEMON',
    card.language === 'Japanese' ? 'JAPANESE' : '',
    card.set,
    card.number && `#${card.number}`,
    card.name,
    card.variant,
  ].filter(Boolean).join(' ').replace(/\s+/g, ' ').toUpperCase();
  const slab = [card.grader, card.grade].filter(Boolean).join(' ');
  return slab ? `${title} · ${slab}` : title;
}

// Search text used for eBay. Kept short on purpose: very long
// queries return nothing on eBay because seller titles vary.
export function buildQuery(card) {
  const num = (card.number || '').split('/')[0].replace(/^0+(?=\d)/, '');
  const parts = ['Pokemon', card.name, num && /\d/.test(num) ? num : '', card.language === 'Japanese' ? 'Japanese' : ''];
  if (card.grader && card.grade && card.grade !== 'Authentic') parts.push(`${card.grader} ${card.grade}`);
  else if (card.grader) parts.push(card.grader);
  return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

export function ebaySoldUrl(query) {
  const p = new URLSearchParams({ _nkw: query, LH_Sold: '1', LH_Complete: '1', _sop: '13' });
  return `https://www.ebay.com/sch/i.html?${p.toString()}`;
}

export function psaCertUrl(cert) {
  return `https://www.psacard.com/cert/${encodeURIComponent(cert)}`;
}

export function certUrl(grader, cert) {
  if (!cert) return '';
  switch (grader) {
    case 'PSA': return psaCertUrl(cert);
    case 'CGC': return `https://www.cgccards.com/certlookup/${encodeURIComponent(cert)}/`;
    case 'BGS': return 'https://www.beckett.com/grading/card-lookup';
    case 'SGC': return 'https://gosgc.com/card-lookup';
    default: return '';
  }
}

// Pulls sale prices out of pasted text and says which currency they are in.
// eBay shows Canadian prices as "C $120.00" and US prices as "$120.00" or "US $120.00".
// When a page shows both (a US price with "approximately C $..."), the C $ amounts win,
// so nothing is counted twice. "+$5.99 delivery" style shipping is skipped.
export function extractPrices(text) {
  const s = String(text || '');
  const re = /(\+\s?)?(C|CA|CAD|US|USD)?\s?\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\s*(?:delivery|shipping|postage))/gi;
  const found = [...s.matchAll(re)]
    .filter((m) => !m[1])
    .map((m) => ({
      currency: /^C/i.test(m[2] || '') ? 'CAD' : 'USD',
      amount: Number(`${m[3].replace(/,/g, '')}.${m[4] || 0}`),
    }));
  if (found.length) {
    const cad = found.filter((f) => f.currency === 'CAD');
    if (cad.length) return { currency: 'CAD', prices: cad.map((f) => f.amount) };
    return { currency: 'USD', prices: found.map((f) => f.amount) };
  }
  // Plain numbers with no $ sign: treat as already in CAD (typed by hand).
  return { currency: 'CAD', prices: (s.match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => Number(x.replace(/,/g, ''))) };
}

// Reads individual sold listings out of a copied eBay "Sold items" results page.
// Each listing starts with "Sold Dec 3, 2026", then the title, then the price and shipping.
// Only the first price after each "Sold" date counts, so filter buttons, sponsored items and
// shipping amounts elsewhere on the page are ignored. With a grader and grade, listings whose
// title shows a different grade (eBay mixes in PSA 9s when you search PSA 10) are skipped.
export function parseSoldListings(text, card = {}) {
  let s = String(text || '');
  const cut = s.search(/results matching fewer words/i);
  if (cut > 0) s = s.slice(0, cut);
  const marker = /\bSold\s+([A-Z][a-z]{2})\.?\s+(\d{1,2}),?\s+(\d{4})/g;
  const marks = [...s.matchAll(marker)];
  const priceRe = /(\+\s?)?(C|CA|CAD|US|USD)?\s?\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\s*(?:delivery|shipping|postage))/gi;
  const listings = [];
  marks.forEach((m, i) => {
    const seg = s.slice(m.index + m[0].length, i + 1 < marks.length ? marks[i + 1].index : s.length);
    const prices = [...seg.matchAll(priceRe)].filter((p) => !p[1]);
    if (!prices.length) return;
    // A US listing seen from Canada shows "US $100.00" and "approximately C $139.00": prefer the C $ one.
    const near = prices.filter((p) => p.index - prices[0].index < 60);
    const pick = near.find((p) => /^C/i.test(p[2] || '')) || prices[0];
    const title = seg.slice(0, prices[0].index).replace(/\s+/g, ' ').replace(/^(new listing|sponsored)\s*/i, '').trim();
    listings.push({
      date: `${m[1]} ${m[2]}, ${m[3]}`,
      title,
      currency: /^C/i.test(pick[2] || '') ? 'CAD' : 'USD',
      amount: Number(`${pick[3].replace(/,/g, '')}.${pick[4] || 0}`),
    });
  });
  if (!listings.length) return { listings, skipped: 0 };
  let kept = listings;
  if (card.grader && card.grade && card.grade !== 'Authentic') {
    const g = card.grade.replace('.', '\\.');
    const want = new RegExp(`\\b${card.grader}\\s*-?\\s*${g}(?![\\d.])`, 'i');
    const anyGrade = new RegExp(`\\b(PSA|BGS|CGC|SGC|TAG|BECKETT)\\s*-?\\s*\\d`, 'i');
    // Keep titles with the right grade; drop titles that clearly name a different grade.
    const filtered = listings.filter((l) => want.test(l.title) || !anyGrade.test(l.title));
    if (filtered.length) kept = filtered;
  }
  return { listings: kept, skipped: listings.length - kept.length };
}

// Robust median of sold prices with outliers trimmed (used for manual price entry).
export function estimate(prices) {
  const xs = prices.map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (!xs.length) return null;
  const q = (p) => {
    const i = (xs.length - 1) * p;
    const lo = Math.floor(i);
    return xs[lo] + (xs[Math.ceil(i)] - xs[lo]) * (i - lo);
  };
  const q1 = q(0.25), q3 = q(0.75), iqr = q3 - q1;
  const kept = xs.length >= 4 ? xs.filter((x) => x >= q1 - 1.5 * iqr && x <= q3 + 1.5 * iqr) : xs;
  const mid = Math.floor(kept.length / 2);
  const median = kept.length % 2 ? kept[mid] : (kept[mid - 1] + kept[mid]) / 2;
  return { median, low: kept[0], high: kept[kept.length - 1], count: kept.length, dropped: xs.length - kept.length };
}
