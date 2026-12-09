import { parseLabel, buildQuery, ebaySoldUrl, certUrl, estimate, extractPrices, labelTitle, cardFromPsaCert, parseSoldListings } from './parse.js?v=9';

const $ = (id) => document.getElementById(id);
const FIELDS = ['name', 'number', 'set', 'year', 'grader', 'grade', 'variant', 'cert', 'language'];
const HISTORY_KEY = 'lastSold.history';
const KEY_KEY = 'lastSold.pptKey';

let current = { thumb: '', raw: '' };
let queryEdited = false;

// ---------- image handling ----------

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

// Grayscale + contrast stretch + upscale small images: helps OCR on slab labels.
function prepareForOcr(img, labelOnly) {
  const srcH = labelOnly ? Math.round(img.naturalHeight * 0.3) : img.naturalHeight;
  const scale = Math.min(2.5, Math.max(1, 1800 / img.naturalWidth));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(srcH * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, img.naturalWidth, srcH, 0, 0, c.width, c.height);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const px = data.data;
  let min = 255, max = 0;
  for (let i = 0; i < px.length; i += 4) {
    const g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    px[i] = g;
    if (g < min) min = g;
    if (g > max) max = g;
  }
  const range = Math.max(1, max - min);
  for (let i = 0; i < px.length; i += 4) {
    const v = ((px[i] - min) / range) * 255;
    px[i] = px[i + 1] = px[i + 2] = v;
  }
  ctx.putImageData(data, 0, 0);
  return c;
}

function makeThumb(img) {
  const c = document.createElement('canvas');
  const s = 160 / Math.max(img.naturalWidth, img.naturalHeight);
  c.width = Math.round(img.naturalWidth * s);
  c.height = Math.round(img.naturalHeight * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.7);
}

function setStatus(html) {
  const el = $('status');
  el.hidden = !html;
  el.innerHTML = html || '';
}

async function scan(file) {
  if (!file) return;
  const img = await loadImage(file);
  $('preview').src = img.src;
  $('preview').hidden = false;
  $('dropText').hidden = true;
  current.thumb = makeThumb(img);

  if (!window.Tesseract) {
    setStatus('The text reader is still loading. Check your connection and try again.');
    return;
  }
  setStatus('Reading the label… <progress max="1" value="0"></progress>');
  try {
    const canvas = prepareForOcr(img, $('labelOnly').checked);
    const { data } = await window.Tesseract.recognize(canvas, 'eng', {
      logger: (m) => {
        const bar = document.querySelector('#status progress');
        if (bar && m.status === 'recognizing text') bar.value = m.progress;
      },
    });
    current.raw = data.text;
    setStatus('');
    const card = parseLabel(data.text);
    showCard(card);
    if (card.cert && (!card.grader || card.grader === 'PSA')) lookupCert(card.cert);
  } catch (err) {
    console.error(err);
    setStatus('Could not read the photo. You can type the card details below.');
    current.raw = '';
    showCard(parseLabel(''));
  }
}

// ---------- PSA cert lookup (exact card name from PSA) ----------

const PSA_TOKEN_KEY = 'lastSold.psaToken';
const PSA_CACHE_KEY = 'lastSold.psaCache';

function certNote(text) {
  $('certNote').hidden = !text;
  $('certNote').innerHTML = text || '';
}

async function lookupCert(cert) {
  cert = String(cert || '').replace(/\D/g, '');
  if (!cert) return;
  const cache = JSON.parse(localStorage.getItem(PSA_CACHE_KEY) || '{}');
  let psa = cache[cert];
  if (!psa) {
    const token = localStorage.getItem(PSA_TOKEN_KEY);
    if (!token) {
      certNote('For the exact card name, add your free PSA token in <a href="#" id="openSettings">Settings</a>.');
      $('openSettings').onclick = (e) => { e.preventDefault(); $('settingsBtn').click(); };
      return;
    }
    certNote(`Looking up PSA cert ${cert}…`);
    try {
      const res = await fetch(`https://api.psacard.com/publicapi/cert/GetByCertNumber/${cert}`, {
        headers: { Authorization: `bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) throw new Error('PSA rejected the token. Copy a fresh one into Settings');
      if (res.status === 429) throw new Error("PSA's free daily lookup limit is used up. It resets tomorrow");
      if (!res.ok) throw new Error(`PSA answered ${res.status}`);
      const json = await res.json();
      psa = json.PSACert;
      if (!psa) throw new Error(`PSA has no record for cert ${cert}`);
      cache[cert] = psa;
      localStorage.setItem(PSA_CACHE_KEY, JSON.stringify(cache));
    } catch (err) {
      console.warn(err);
      const why = err instanceof TypeError ? 'PSA blocked the lookup from this browser' : err.message;
      certNote(`Cert lookup didn't work: ${why}. Tap Verify cert to see the card on PSA's site.`);
      autoEstimate(readCard());
      return;
    }
  }
  const card = cardFromPsaCert(psa);
  if ($('confirm').hidden || readCard().cert.replace(/\D/g, '') !== cert) return; // user moved on
  certNote('✓ Card name from PSA cert record');
  fillCard(card);
}

// ---------- confirm screen ----------

function fillCard(card) {
  for (const f of FIELDS) $(`f-${f}`).value = card[f] || '';
  queryEdited = false;
  refreshLinks();
  autoEstimate(card);
}

function readCard() {
  const card = {};
  for (const f of FIELDS) card[f] = $(`f-${f}`).value.trim();
  return card;
}

function showCard(card, query) {
  for (const f of FIELDS) $(`f-${f}`).value = card[f] || '';
  $('rawText').textContent = current.raw || '(nothing read)';
  certNote('');
  queryEdited = Boolean(query);
  $('f-query').value = query || buildQuery(card);
  $('prices').value = '';
  lastEstimate = null;
  $('manualEstimate').hidden = true;
  $('apiEstimate').hidden = true;
  $('confirm').hidden = false;
  $('fixBox').open = !card.name;
  refreshLinks();
  $('confirm').scrollIntoView({ behavior: 'smooth', block: 'start' });
  const psaComing = card.cert && (!card.grader || card.grader === 'PSA') && localStorage.getItem(PSA_TOKEN_KEY) && !query;
  if (psaComing) $('apiEstimate').textContent = 'Getting recent eBay sales…';
  else autoEstimate(card);
}

function refreshLinks() {
  const card = readCard();
  $('scannedText').textContent = card.name ? labelTitle(card) : 'Unknown card. Tap "Wrong card? Fix it" below.';
  if (!queryEdited) $('f-query').value = buildQuery(card);
  $('ebayBtn').href = ebaySoldUrl($('f-query').value);
  const cu = certUrl(card.grader, card.cert);
  $('certBtn').hidden = !cu;
  if (cu) $('certBtn').href = cu;
}

// ---------- price estimate ----------

const money = (n) => `C$${Number(n).toLocaleString('en-CA', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;

// Free USD -> CAD rate (Frankfurter, no key). Cached for 12 hours on the device.
const FX_KEY = 'lastSold.usdcad';
let usdCad = JSON.parse(localStorage.getItem(FX_KEY) || 'null');
async function loadRate() {
  if (usdCad && Date.now() - usdCad.at < 12 * 3600 * 1000) return usdCad;
  try {
    const res = await fetch('https://api.frankfurter.dev/v1/latest?base=USD&symbols=CAD');
    const json = await res.json();
    if (json?.rates?.CAD) {
      usdCad = { rate: json.rates.CAD, date: json.date, at: Date.now() };
      localStorage.setItem(FX_KEY, JSON.stringify(usdCad));
    }
  } catch (err) {
    console.warn('exchange rate unavailable', err);
  }
  return usdCad;
}
loadRate();

// Converts pasted prices to CAD. Returns { prices, note } or { error }.
async function toCad({ currency, prices }) {
  if (currency === 'CAD') return { prices, note: '' };
  const fx = await loadRate();
  if (!fx) return { error: 'These prices are in US dollars and the exchange rate could not be loaded. Check your connection and paste again.' };
  return { prices: prices.map((p) => p * fx.rate), note: `Converted from US$ at ${fx.rate.toFixed(4)} (${fx.date})` };
}

let lastEstimate = null;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

async function updateManualEstimate() {
  const box = $('manualEstimate');
  const text = $('prices').value;
  const { listings, skipped } = parseSoldListings(text, readCard());
  let converted;
  let sales = [];
  if (listings.length) {
    // A copied eBay sold page: use one price per sold listing.
    const usd = listings.some((l) => l.currency === 'USD');
    const fx = usd ? await loadRate() : null;
    if (usd && !fx) converted = { error: 'Some prices are in US dollars and the exchange rate could not be loaded. Check your connection and paste again.' };
    else {
      sales = listings.map((l) => ({ ...l, cad: l.currency === 'USD' ? l.amount * fx.rate : l.amount }));
      converted = { prices: sales.map((l) => l.cad), note: usd ? `US$ prices converted at ${fx.rate.toFixed(4)} (${fx.date})` : '' };
    }
  } else {
    converted = await toCad(extractPrices(text));
  }
  if (converted.error) {
    lastEstimate = null;
    box.hidden = false;
    box.textContent = converted.error;
    return;
  }
  const e = estimate(converted.prices);
  lastEstimate = e;
  box.hidden = !text.trim();
  if (!e) {
    box.textContent = "No sale prices found in what you pasted. On eBay's sold listings page, select all (Ctrl+A or Cmd+A), copy, and paste again.";
    return;
  }
  const list = sales.slice(0, 15).map((l) => `<li><span>${esc(l.date)}</span><b>${money(l.cad)}</b><small>${esc(l.title.slice(0, 80))}</small></li>`).join('');
  box.innerHTML = `<strong>${money(e.median)}</strong>
    Median of ${e.count} sale${e.count === 1 ? '' : 's'} · range ${money(e.low)} to ${money(e.high)}
    ${e.dropped ? `· ${e.dropped} outlier${e.dropped === 1 ? '' : 's'} ignored` : ''}
    ${skipped ? `· ${skipped} other-grade listing${skipped === 1 ? '' : 's'} skipped` : ''}
    ${converted.note ? `<div class="hint">${converted.note}</div>` : ''}
    ${list ? `<div class="hint" style="margin-top:8px">Last sold</div><ul class="sales">${list}</ul>` : ''}`;
}

// Finds a price for e.g. "psa10" anywhere in the PokemonPriceTracker response.
function findGradePrice(obj, gradeKey) {
  let found = null;
  const priceOf = (v) => {
    if (typeof v === 'number') return { price: v };
    if (!v || typeof v !== 'object') return null;
    const price = v.smartMarketPrice ?? v.medianPrice ?? v.median ?? v.averagePrice ?? v.avg ?? v.average ?? v.price;
    return typeof price === 'number' ? { price, count: v.salesCount ?? v.count ?? v.sales } : null;
  };
  const walk = (o, depth) => {
    if (found || !o || typeof o !== 'object' || depth > 6) return;
    for (const [k, v] of Object.entries(o)) {
      if (k.toLowerCase().replace(/[^a-z0-9.]/g, '') === gradeKey) {
        const p = priceOf(v);
        if (p) { found = p; return; }
      }
      walk(v, depth + 1);
    }
  };
  walk(obj, 0);
  return found;
}

const PRICE_CACHE_KEY = 'lastSold.priceCache';
let estimateSeq = 0;

function gradeStats(ebay, card) {
  const grader = (card.grader || 'PSA').toLowerCase();
  const g = String(card.grade || '');
  const keys = [`${grader}${g}`, `${grader}${g.replace('.', '')}`, `${grader}${g.replace('.', '_')}`, `${grader}_${g}`];
  const byGrade = ebay?.salesByGrade || {};
  for (const k of keys) {
    const v = byGrade[k];
    if (v && typeof v === 'object') {
      const price = v.smartMarketPrice ?? v.medianPrice ?? v.averagePrice ?? v.avg;
      if (typeof price === 'number') return { price, count: v.count ?? v.salesCount, min: v.minPrice, max: v.maxPrice };
    }
  }
  return findGradePrice(ebay, keys[0]);
}

function gradeListings(ebay, card) {
  const list = Array.isArray(ebay?.soldListings) ? ebay.soldListings : [];
  const grader = (card.grader || 'PSA').toLowerCase();
  return list
    .filter((l) => typeof l.price === 'number')
    .filter((l) => !l.gradingCompany || String(l.gradingCompany).toLowerCase().startsWith(grader))
    .filter((l) => l.grade == null || String(l.grade) === String(card.grade))
    .map((l) => ({ ...l, when: l.soldDate || l.dateSold || l.date || l.endDate || l.endTime || l.soldAt || '' }))
    .sort((x, y) => String(y.when).localeCompare(String(x.when)))
    .slice(0, 10);
}

async function fetchCards(key, search, card) {
  const p = new URLSearchParams({ search, limit: '20', includeEbay: 'true', days: '90' });
  if (card.language === 'Japanese') p.set('language', 'japanese');
  const res = await fetch(`https://www.pokemonpricetracker.com/api/v2/cards?${p}`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  if (res.status === 401 || res.status === 403) throw new Error('the key was rejected. Check it in Settings');
  if (res.status === 429) throw new Error('the free daily limit is used up. It resets tomorrow');
  if (!res.ok) throw new Error(`the price service answered ${res.status}`);
  const json = await res.json();
  return Array.isArray(json) ? json : json.data || json.cards || [];
}

async function autoEstimate(card) {
  const seq = ++estimateSeq;
  const key = localStorage.getItem(KEY_KEY);
  const box = $('apiEstimate');
  box.hidden = false;
  if (!key) {
    box.innerHTML = `To see the price right after each scan, add your free PokemonPriceTracker key in
      <a href="#" id="openSettings2">Settings</a>.`;
    $('openSettings2').onclick = (e) => { e.preventDefault(); $('settingsBtn').click(); };
    return;
  }
  if (!card.name) {
    box.textContent = 'Waiting for the card name…';
    return;
  }
  const num = (card.number || '').split('/')[0].replace(/^0+(?=\d)/, '');
  const cacheId = [card.name, num, card.set, card.grader, card.grade, card.language].join('|').toLowerCase();
  const cache = JSON.parse(localStorage.getItem(PRICE_CACHE_KEY) || '{}');
  let match = cache[cacheId] && Date.now() - cache[cacheId].at < 6 * 3600 * 1000 ? cache[cacheId].card : null;
  box.textContent = 'Getting recent eBay sales…';
  try {
    if (!match) {
      let list = await fetchCards(key, [card.name, num].filter(Boolean).join(' '), card);
      if (!list.length && num) list = await fetchCards(key, card.name, card);
      const sameNum = (c) => String(c.cardNumber ?? c.number ?? '').split('/')[0].replace(/^0+(?=\d)/, '') === num;
      const setWords = (card.set || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
      const setScore = (c) => setWords.filter((w) => String(c.setName ?? c.set?.name ?? c.set ?? '').toLowerCase().includes(w)).length;
      const candidates = num ? list.filter(sameNum) : list;
      match = (candidates.length ? candidates : list).slice().sort((x, y) => setScore(y) - setScore(x))[0];
      if (!match) throw new Error(`no card called ${card.name} was found`);
      cache[cacheId] = { at: Date.now(), card: match };
      localStorage.setItem(PRICE_CACHE_KEY, JSON.stringify(cache));
    }
    if (seq !== estimateSeq) return; // a newer scan replaced this one
    const label = `${card.grader || 'PSA'} ${card.grade}`;
    const stats = gradeStats(match.ebay || match, card);
    const sold = gradeListings(match.ebay, card);
    const fx = await loadRate();
    if (!fx) throw new Error('the exchange rate could not be loaded');
    if (!stats && !sold.length) {
      box.textContent = `No ${label} sales in the last 90 days for ${match.name || card.name}. Check eBay sold listings above.`;
      return;
    }
    const price = stats ? stats.price : sold.map((l) => l.price).sort((x, y) => x - y)[Math.floor(sold.length / 2)];
    lastEstimate = { median: price * fx.rate };
    const range = stats && stats.min != null && stats.max != null ? ` · range ${money(stats.min * fx.rate)} to ${money(stats.max * fx.rate)}` : '';
    const rows = sold.map((l) => {
      const d = l.when ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(l.when) ? `${l.when}T12:00` : l.when) : null;
      const when = d && !isNaN(d) ? d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
      const link = l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${money(l.price * fx.rate)}</a>` : money(l.price * fx.rate);
      return `<li><span>${esc(when)}${l.bestOfferAccepted ? ' · best offer' : ''}</span><b>${link}</b></li>`;
    }).join('');
    box.innerHTML = `<strong>${money(price * fx.rate)}</strong>
      ${label} · ${esc(match.name || card.name)}${match.setName ? ` (${esc(match.setName)})` : ''}
      ${stats?.count ? `· ${stats.count} sale${stats.count === 1 ? '' : 's'} in 90 days` : ''}${range}
      <div class="hint">eBay sales via PokemonPriceTracker · US$ converted at ${fx.rate.toFixed(4)}</div>
      ${rows ? `<div class="hint" style="margin-top:8px">Last sold</div><ul class="sales">${rows}</ul>` : ''}`;
  } catch (err) {
    if (seq !== estimateSeq) return;
    console.warn(err);
    const why = err instanceof TypeError ? 'the price service could not be reached from this browser' : err.message;
    box.textContent = `Automatic price unavailable: ${why}. Use the eBay button, or paste the eBay page below.`;
  }
}

// ---------- history ----------

const loadHistory = () => JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
const saveHistory = (h) => localStorage.setItem(HISTORY_KEY, JSON.stringify(h.slice(0, 200)));

function renderHistory() {
  const items = loadHistory();
  $('historyEmpty').hidden = items.length > 0;
  const ul = $('history');
  ul.innerHTML = '';
  items.forEach((it, i) => {
    const li = document.createElement('li');
    const img = document.createElement('img');
    img.src = it.thumb || 'icon.svg';
    img.alt = '';
    const text = document.createElement('div');
    const title = document.createElement('div');
    title.textContent = [it.card.name || 'Unknown card', it.card.number && `#${it.card.number}`].filter(Boolean).join(' ');
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = [
      [it.card.grader, it.card.grade].filter(Boolean).join(' '),
      it.estimate && `est. ${money(it.estimate)}`,
      new Date(it.at).toLocaleDateString(),
    ].filter(Boolean).join(' · ');
    text.append(title, meta);
    const del = document.createElement('button');
    del.className = 'del';
    del.setAttribute('aria-label', 'Remove');
    del.textContent = '×';
    del.onclick = (e) => {
      e.stopPropagation();
      const h = loadHistory();
      h.splice(i, 1);
      saveHistory(h);
      renderHistory();
    };
    li.append(img, text, del);
    li.onclick = () => {
      current = { thumb: it.thumb, raw: it.raw || '' };
      $('preview').src = it.thumb;
      $('preview').hidden = false;
      $('dropText').hidden = true;
      showCard(it.card, it.query);
    };
    ul.append(li);
  });
}

function saveCurrent() {
  const e = lastEstimate;
  const h = loadHistory();
  h.unshift({ at: Date.now(), card: readCard(), query: queryEdited ? $('f-query').value : '', thumb: current.thumb, raw: current.raw, estimate: e?.median });
  saveHistory(h);
  renderHistory();
  $('saveBtn').textContent = 'Saved ✓';
  setTimeout(() => ($('saveBtn').textContent = 'Save to history'), 1500);
}

function reset() {
  $('file').value = '';
  $('preview').hidden = true;
  $('dropText').hidden = false;
  $('confirm').hidden = true;
  setStatus('');
  current = { thumb: '', raw: '' };
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------- wiring ----------

$('file')?.addEventListener('change', (e) => scan(e.target.files[0]));
const drop = $('drop');
drop.addEventListener('dragover', (e) => e.preventDefault());
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  scan(e.dataTransfer.files[0]);
});
// Paste a screenshot straight from the clipboard on desktop.
window.addEventListener('paste', (e) => {
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
  if (item) scan(item.getAsFile());
});

let estTimer;
for (const f of FIELDS) $(`f-${f}`)?.addEventListener('input', () => {
  refreshLinks();
  clearTimeout(estTimer);
  estTimer = setTimeout(() => autoEstimate(readCard()), 900);
});
let certTimer;
$('f-cert')?.addEventListener('input', () => {
  clearTimeout(certTimer);
  certTimer = setTimeout(() => lookupCert($('f-cert').value), 900);
});
$('f-query')?.addEventListener('input', () => {
  queryEdited = true;
  refreshLinks();
});
$('prices')?.addEventListener('input', updateManualEstimate);
$('pasteBtn')?.addEventListener('click', async () => {
  try {
    $('prices').value = await navigator.clipboard.readText();
    updateManualEstimate();
  } catch {
    $('prices').focus(); // Clipboard read blocked: let them long-press and paste.
  }
});
$('saveBtn')?.addEventListener('click', saveCurrent);
$('newBtn')?.addEventListener('click', reset);

function openSettings() {
  const panel = $('settings');
  if (!panel.hidden) { panel.hidden = true; return; }
  if ($('pptKey')) $('pptKey').value = localStorage.getItem(KEY_KEY) || '';
  if ($('psaToken')) $('psaToken').value = localStorage.getItem(PSA_TOKEN_KEY) || '';
  panel.hidden = false;
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('settingsBtn')?.addEventListener('click', openSettings);
$('settingsClose')?.addEventListener('click', () => ($('settings').hidden = true));
$('settingsSave')?.addEventListener('click', () => {
  const v = $('pptKey').value.trim();
  if (v) localStorage.setItem(KEY_KEY, v);
  else localStorage.removeItem(KEY_KEY);
  const t = $('psaToken').value.trim().replace(/^bearer\s+/i, '');
  if (t) localStorage.setItem(PSA_TOKEN_KEY, t);
  else localStorage.removeItem(PSA_TOKEN_KEY);
  $('settings').hidden = true;
  if (!$('confirm').hidden) {
    autoEstimate(readCard());
    if (readCard().cert) lookupCert(readCard().cert);
  }
});

renderHistory();
