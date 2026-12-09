import { parseLabel, buildQuery, ebaySoldUrl, certUrl, estimate, extractPrices, labelTitle, cardFromPsaCert } from './parse.js?v=7';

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
  $('manualEstimate').hidden = true;
  $('apiEstimate').hidden = true;
  $('confirm').hidden = false;
  $('fixBox').open = !card.name;
  refreshLinks();
  $('confirm').scrollIntoView({ behavior: 'smooth', block: 'start' });
  autoEstimate(card);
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
async function updateManualEstimate() {
  const box = $('manualEstimate');
  const converted = await toCad(extractPrices($('prices').value));
  if (converted.error) {
    lastEstimate = null;
    box.hidden = false;
    box.textContent = converted.error;
    return;
  }
  const e = estimate(converted.prices);
  lastEstimate = e;
  box.hidden = !e;
  if (!e) return;
  box.innerHTML = `<strong>${money(e.median)}</strong>
    Median of ${e.count} sale${e.count === 1 ? '' : 's'} · range ${money(e.low)} to ${money(e.high)}
    ${e.dropped ? `· ${e.dropped} outlier${e.dropped === 1 ? '' : 's'} ignored` : ''}
    ${converted.note ? `<div class="hint">${converted.note}</div>` : ''}`;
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

async function autoEstimate(card) {
  const key = localStorage.getItem(KEY_KEY);
  const box = $('apiEstimate');
  box.hidden = !key;
  if (!key) return; // Optional: paste flow below is the main path.
  if (!card.name) {
    box.textContent = 'Enter the card name above to get an estimate.';
    return;
  }
  box.textContent = 'Looking up recent eBay graded sales…';
  try {
    const p = new URLSearchParams({ search: card.name, limit: '10', includeEbay: 'true', days: '90' });
    if (card.language === 'Japanese') p.set('language', 'japanese');
    const res = await fetch(`https://www.pokemonpricetracker.com/api/v2/cards?${p}`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (res.status === 401 || res.status === 403) throw new Error('the API key was rejected. Check it in Settings');
    if (res.status === 429) throw new Error('the free daily limit is used up. It resets tomorrow');
    if (!res.ok) throw new Error(`the price service answered ${res.status}`);
    const json = await res.json();
    const list = Array.isArray(json) ? json : json.data || json.cards || [];
    const num = (card.number || '').split('/')[0].replace(/^0+/, '');
    const match =
      list.find((c) => String(c.cardNumber ?? c.number ?? '').split('/')[0].replace(/^0+/, '') === num) || list[0];
    if (!match) throw new Error('no match');
    const gradeKey = `${(card.grader || 'psa').toLowerCase()}${card.grade}`;
    const hit = findGradePrice(match.ebay || match, gradeKey);
    if (!hit) {
      box.textContent = `No recent ${card.grader || 'PSA'} ${card.grade} sales found for ${match.name || card.name}.`;
      return;
    }
    const fx = await loadRate();
    if (!fx) throw new Error('the exchange rate could not be loaded');
    box.innerHTML = `<strong>${money(hit.price * fx.rate)}</strong>
      ${card.grader || 'PSA'} ${card.grade} · ${match.name || card.name}${match.setName ? ` (${match.setName})` : ''}
      ${hit.count ? `· ${hit.count} recent eBay sales` : ''} · via PokemonPriceTracker`;
  } catch (err) {
    console.warn(err);
    const why = err instanceof TypeError ? 'the price service could not be reached from this browser' : err.message;
    box.textContent = `Automatic estimate unavailable: ${why}. Use the eBay button or paste prices below.`;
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
  const e = $('prices').value.trim() ? lastEstimate : null;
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
