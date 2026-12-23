# JungleChess AI

Dou Shou Qi — Animal Chess · 斗兽棋 — on a 7×9 board, in the browser. Play Jade or Red
against a built-in engine, or connect any OpenAI-compatible model and let it play.

**Live:** https://jctansg.github.io/junglechess-ai/

Built with Astro as a static site. No backend.

---

## Features

**The game.** The complete Dou Shou Qi rule set: eight ranked animals a side, the rat that
beats the elephant and the elephant that can never take it, a river only the rat may enter,
lions and tigers leaping a whole river in a straight line, traps that drop a piece to rank 0,
and three ways to win — take the den, take every animal, or leave the opponent with no legal
move.

**Two opponents.**

- *Built-in engine* — negamax with alpha-beta pruning and iterative deepening under a time
  budget, scored by material plus piece-square terms. It needs no account, no key and no
  network, and it is what you get out of the box.
- *Your own model* — point it at any OpenAI-compatible `chat/completions` endpoint (OpenAI,
  OpenRouter, Groq, LM Studio, Ollama, vLLM…) and give it a model id. The key is stored in
  your browser's `localStorage` and sent only to the endpoint you enter.

**A model cannot cheat.** Every reply is parsed, matched against the legal move list for the
current position, and re-validated immediately before it is played. An illegal move is
rejected and re-asked with a concrete example, up to three times; if nothing legal comes
back, the built-in engine answers instead. A model that is wrong, slow or unreachable costs
you a turn of engine play, never a corrupt board.

**Built for playing.** Legal-move dots on tap, capture rings, a last-move highlight, a move
list in algebraic notation, round-based undo (it takes back both plies so you are never handed
a position the AI has already answered), and a result sheet that says which of the three
conditions ended the game.

**Private.** The page has no backend, no analytics and no accounts. Nothing leaves the browser
except the request you configure yourself.

---

## Languages
English lives at `/`; the other eleven languages get their own routes (`/zh/`, `/hi/`, `/es/`, `/fr/`, `/id/`, `/pt/`, `/ru/`, `/ar/`, `/ja/`, `/ko/`, `/vi/`). `vn` is the internal code; it maps to the ISO `vi` prefix. Pick a language in the topbar to switch. Arabic renders right-to-left.

---

## Play

Pick **Jade** to move first or **Red** to move second. Tap an animal — the squares it may
reach light up — then tap a destination. Tapping the same animal again deselects it.

| Action | Where |
| --- | --- |
| How to play, and the rank legend | `?` in the header |
| Connect an AI model | **Connect your AI**, or the opponent card |
| Change language | The selector in the header |
| Undo a round | **Undo** |

---

## Requirements
- Node.js `>=22.23.4`
- npm

## Commands
Run these from the project root:

```sh
npm install
npm run dev       # local dev server at localhost:4321/junglechess-ai/
npm run build     # production build into dist/
npm run preview   # preview dist/ locally
npm run astro ... # run Astro CLI commands
```

The deployable site is the `dist/` directory. It is deployed at `https://jctansg.github.io/junglechess-ai/`, so `astro.config.mjs` sets `site` and `base`.

The contact endpoint only accepts requests from the GitHub Pages origin, so contact delivery works on the deployed site; local previews show the endpoint error by design.

## Project structure
```text
src/
├── pageComponents/   Page body (JungleChess.astro)
├── layouts/          Base HTML document and head metadata
├── lib/              i18n dictionaries, locale helpers, SEO, sitemap
├── pages/            Routes (/ and /[locale]/), 404 and sitemap.xml endpoint
├── scripts/          Game engine and AI logic (app.js)
├── styles/           Global CSS
├── data/             Per-language head copy and JSON-LD metadata
└── content.js        Site identity and canonical URL
public/
├── icon.svg
├── og-image.png
├── manifest.webmanifest
├── assets/           Animal artwork (SVG)
└── sw.js             Service worker (PWA offline cache)
```

All twelve routes share one page component, one stylesheet and the same two ES modules; changing game logic or a translation is a single-file edit that takes effect on every language.

## Updating content
- Site identity and canonical URL: `SITE` in `src/content.js`
- Languages and URL prefixes: `src/lib/locales.js`
- Translations: `STR` in `src/lib/i18n.js`
- Per-language head copy and JSON-LD metadata: `SEO` and `JSONLD` in `src/data/seo.js`
- Page copy and markup: `src/pageComponents/JungleChess.astro`
- Game logic, engine and prompts: `src/scripts/app.js`

## Deployment
1. Run `npm run build`.
2. Upload the contents of `dist/` to the static host.
3. Confirm `SITE.url` in `src/content.js` and `base` in `astro.config.mjs` match the final public URL.

---
## Credits

Animal artwork is [Twemoji](https://github.com/jdecked/twemoji), CC BY 4.0, recoloured only
where a piece needed to read at board size.

## License

MIT
