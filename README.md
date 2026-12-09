# Last Sold

A free, phone-friendly web app for pricing graded Pokémon cards.

1. Take a photo (or pick a screenshot) of a PSA, BGS, CGC, SGC or TAG slab.
2. The label is read **on your phone** with free text recognition ([Tesseract.js](https://github.com/naptha/tesseract.js)). No API key, no cost, nothing uploaded.
3. If the slab is PSA, the app looks up the cert number with PSA (free token in Settings) to get the exact card name. Then it shows the full card title the way PSA prints it, e.g. "Card scanned: 2026 POKEMON ASC EN-ASCENDED HEROES #226 PSYDUCK ILLUSTRATION RARE · PSA 10". If it misread something, open "Wrong card? Fix it".
4. One tap opens **eBay sold listings** for that exact card and grade, newest first. There's also a link to verify the cert with the grader.
5. Optional price estimate:
   - Copy the eBay sold page (or just the prices), paste it in, and get a median with outliers removed, or
   - Add a free [PokemonPriceTracker](https://www.pokemonpricetracker.com/) key in Settings for an automatic estimate from recent eBay graded sales.
6. All prices show in Canadian dollars. US prices from eBay are converted with a free daily exchange rate ([Frankfurter](https://frankfurter.dev/)); "C $" prices are used as-is.
7. Save cards to your history (stored only on that device).

## Run it

It's plain HTML and JavaScript with no build step.

```bash
npm start        # serves on http://localhost:5173
npm test         # label parser tests
```

To use it on your phone, host the folder on any free static host (Vercel, Netlify, GitHub Pages, Cloudflare Pages), open the link in Safari or Chrome and choose "Add to Home Screen".

## Tips for better scans

- Fill the frame with the slab and avoid glare on the label.
- Tick "Only read the top of the photo" when the photo is a straight-on slab shot; it ignores the card art.
- Free text recognition is less accurate than paid AI vision, so expect to fix a word now and then.

## Files

- `index.html`, `src/style.css`: the app screen
- `src/app.js`: photo handling, text recognition, confirm screen, estimate, history
- `src/parse.js`: turns label text into card fields and builds the eBay search
- `test/parse.test.js`: parser tests
