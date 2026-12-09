import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLabel, buildQuery, ebaySoldUrl, estimate, extractPrices, labelTitle } from '../src/parse.js';

test('PSA modern label', () => {
  const c = parseLabel(`2023 POKEMON SV PAL EN-PALDEA EVOLVED #203        GEM MT
MAGIKARP                                     10
SPECIAL ILLUSTRATION RARE                85412367`);
  assert.equal(c.grader, 'PSA');
  assert.equal(c.grade, '10');
  assert.equal(c.cert, '85412367');
  assert.equal(c.year, '2023');
  assert.equal(c.number, '203');
  assert.equal(c.name, 'Magikarp');
  assert.match(c.set, /Paldea Evolved/);
  assert.match(c.variant, /Special Illustration Rare/);
  assert.equal(buildQuery(c), 'Pokemon Magikarp 203 PSA 10');
});

test('PSA vintage label with grade on same line', () => {
  const c = parseLabel(`1999 POKEMON GAME #4 MINT 9
CHARIZARD-HOLO
1ST EDITION 12345678
PSA`);
  assert.equal(c.grader, 'PSA');
  assert.equal(c.grade, '9');
  assert.equal(c.number, '4');
  assert.equal(c.cert, '12345678');
  assert.match(c.name, /Charizard/);
  assert.match(c.variant, /1st Edition/);
  assert.equal(buildQuery(c), 'Pokemon Charizard 4 PSA 9');
});

test('BGS label', () => {
  const c = parseLabel(`BECKETT GRADING
2021 Pokemon Evolving Skies #215/203
Umbreon VMAX Alternate Art
9.5 GEM MINT
0012345678`);
  assert.equal(c.grader, 'BGS');
  assert.equal(c.grade, '9.5');
  assert.equal(c.number, '215/203');
  assert.match(c.name, /Umbreon VMAX/);
  assert.equal(buildQuery(c), 'Pokemon Umbreon VMAX 215 BGS 9.5');
});

test('CGC label, Japanese', () => {
  const c = parseLabel(`CGC 10 PRISTINE
Pokémon (2023) Japanese
Shiny Treasure ex #327 Charizard ex
4123456001`);
  assert.equal(c.grader, 'CGC');
  assert.equal(c.grade, '10');
  assert.equal(c.cert, '4123456001');
  assert.equal(c.language, 'Japanese');
});

test('eBay URL filters to sold and completed', () => {
  const u = new URL(ebaySoldUrl('Pokemon Magikarp 203 PSA 10'));
  assert.equal(u.searchParams.get('LH_Sold'), '1');
  assert.equal(u.searchParams.get('LH_Complete'), '1');
  assert.equal(u.searchParams.get('_nkw'), 'Pokemon Magikarp 203 PSA 10');
});

test('estimate trims outliers', () => {
  const e = estimate([100, 105, 110, 98, 102, 900]);
  assert.equal(e.dropped, 1);
  assert.equal(e.median, 102);
  assert.equal(estimate([]), null);
});

test('OCR that loses the grade words still finds PSA 10 from cert and lone number', () => {
  const c = parseLabel(`2023 POKEMON SV PAL EN-PALDEA EVOLVERGEROBIT
MAGIKARP 10
SPECIAL ILLUSTRATION RARE 85412367`);
  assert.equal(c.grader, 'PSA');
  assert.equal(c.grade, '10');
  assert.equal(c.name, 'Magikarp');
});

test('extractPrices reads $ amounts from pasted eBay text and ignores other numbers', () => {
  const pasted = `Sold  Dec 3, 2026\n2023 Pokemon Magikarp #203 PSA 10\n$1,215.00\nor Best Offer\n+$5.99 delivery\nSold Dec 1, 2026\nMagikarp 203 PSA 10\n$1,180.50`;
  assert.deepEqual(extractPrices(pasted), { currency: 'USD', prices: [1215, 1180.5] });
  assert.deepEqual(extractPrices('120 115.50 98'), { currency: 'CAD', prices: [120, 115.5, 98] });
});

test('extractPrices prefers C $ amounts and does not double count', () => {
  const pasted = `Sold Dec 3\nUS $100.00\napproximately C $139.00\n+C $8.00 shipping\nSold Dec 2\nC $150.00`;
  assert.deepEqual(extractPrices(pasted), { currency: 'CAD', prices: [139, 150] });
});

test('labelTitle matches the PSA label wording', () => {
  const c = parseLabel(`2026 POKEMON ASC EN-ASCENDED HEROES #226        GEM MT
PSYDUCK                                      10
ILLUSTRATION RARE                        12345678`);
  assert.equal(labelTitle(c), '2026 POKEMON ASC EN-ASCENDED HEROES #226 PSYDUCK ILLUSTRATION RARE · PSA 10');
});

test('cardFromPsaCert builds the PSA label title', async () => {
  const { cardFromPsaCert } = await import('../src/parse.js');
  const c = cardFromPsaCert({
    CertNumber: '123456789', Year: '2026', Brand: 'POKEMON ASC EN-ASCENDED HEROES', CardNumber: '226',
    Subject: 'PSYDUCK', Variety: 'ILLUSTRATION RARE', CardGrade: 'GEM MT 10', GradeDescription: 'GEM MT 10',
  });
  assert.equal(labelTitle(c), '2026 POKEMON ASC EN-ASCENDED HEROES #226 PSYDUCK ILLUSTRATION RARE · PSA 10');
  assert.equal(buildQuery(c), 'Pokemon PSYDUCK 226 PSA 10');
});

test('parseSoldListings takes one price per sold listing and skips other grades', async () => {
  const { parseSoldListings } = await import('../src/parse.js');
  const page = `Filter Under C $50.00 C $50.00 to C $150.00
Shop on eBay Brand New C $20.00
Sold Dec 3, 2026
2026 Pokemon Ascended Heroes Psyduck #226 PSA 10 GEM MINT
C $185.00
or Best Offer
+C $6.00 shipping
Sold Dec 2, 2026
Psyduck 226 Illustration Rare PSA 9
C $90.00
Sold Nov 30, 2026
PSA 10 Psyduck 226/217 Ascended Heroes
US $120.00
approximately C $166.80
Results matching fewer words
Sold Nov 1, 2026 Psyduck PSA 10 C $999.00`;
  const r = parseSoldListings(page, { grader: 'PSA', grade: '10' });
  assert.equal(r.skipped, 1);
  assert.deepEqual(r.listings.map((l) => [l.date, l.currency, l.amount]), [['Dec 3, 2026', 'CAD', 185], ['Nov 30, 2026', 'CAD', 166.8]]);
});
