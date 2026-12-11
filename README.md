# JungleChess AI

Dou Shou Qi — Animal Chess · 斗兽棋 — on a 7×9 board, in the browser. Play Jade or Red
against a built-in engine, or connect any OpenAI-compatible model and let it play.

**Live:** https://jctansg.github.io/junglechess-ai/

No build step, no framework, no backend. Open `index.html` from a static server and it runs.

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

Twelve, each as its own HTML file with its own `hreflang`, `og:locale` and JSON-LD
`inLanguage`, plus a selector in the header:

`en` English · `zh` 中文 · `hi` हिन्दी · `es` Español · `fr` Français · `id` Bahasa Indonesia ·
`pt` Português · `ru` Русский · `ar` العربية · `ja` 日本語 · `ko` 한국어 · `vi` Tiếng Việt

Arabic ships as `ar.html` with `dir="rtl"`. The surrounding chrome mirrors; the board does not —
a 7×9 grid with lettered files has to keep its orientation to stay readable.

Each page is a standalone static file: its `<head>` copy and language metadata are written
into that file, and its visible strings come from `i18n.js` at runtime. To add a language, add
an entry to `LANGS` and `META` and a dictionary to `STR` in `i18n.js`, then copy an existing
page and update its `<html lang>`, `title` and head metadata.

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

## Run locally

ES modules will not load over `file://`, so serve the directory:

```bash
python3 -m http.server 8000
# then open http://localhost:8000/
```

---

## Structure

```
junglechess-ai/
├── index.html            English page
├── zh.html … vn.html     the other eleven languages
├── app.js                rules, engine, AI turn, rendering, wiring (ES module)
├── i18n.js               LANGS, META and the twelve string dictionaries
├── style.css             all styling, including the RTL overrides
├── assets/               rat, cat, dog, wolf, leopard, tiger, lion, elephant (SVG)
└── og-image.png          social preview
```

There is no build step and no tooling directory — deploy the folder as-is. The twelve pages
share one stylesheet, one stylesheet's worth of markup, and the same two ES modules; changing
game logic or a translation is a single-file edit that takes effect on every language.

The rules, the search and the move generator live in the first five sections of `app.js`;
`evaluate()` and `searchMove()` are the two functions worth reading if you want to make the
engine stronger.

---

## Credits

Animal artwork is [Twemoji](https://github.com/jdecked/twemoji), CC BY 4.0, recoloured only
where a piece needed to read at board size. The leopard is derived from the tiger's head
geometry — every emoji set draws 🐆 as a full-body side view, which reads as a tiny animal
next to seven portraits.

## License

MIT
