/**
 * JungleChess AI — Dou Shou Qi (Animal Chess · 斗兽棋) in the browser.
 *
 * The module follows the path a move takes through the app:
 *
 *   board geometry → move generation → search → game state → rendering
 *   → the AI turn → the model bridge → page chrome → wiring
 *
 * Two opponents share one interface. The built-in engine is a negamax
 * alpha-beta search over a piece-square evaluation; it always exists and
 * always produces a legal move. An optional OpenAI-compatible endpoint can
 * play instead — but every reply it gives is validated against the legal
 * move list before it is allowed on the board, so a bad model can never
 * corrupt the game.
 *
 * @module app
 */

import { t, applyStaticI18n } from './i18n.js';

/* ================================================================== *
 * 1. Board geometry and the rules constants
 * ================================================================== */

/** Board width in files (a–g). */
const NX = 7;
/** Board height in ranks (1–9). */
const NY = 9;
/** Total squares. */
const CELLS = NX * NY;

/** Rank numbers. Higher wins, with the rat/elephant inversion below. */
const RAT = 1, CAT = 2, DOG = 3, WOLF = 4, LEOPARD = 5, TIGER = 6, LION = 7, ELEPHANT = 8;

/** The two sides. Jade sits at rank 1 and moves first. */
const JADE = 'jade', RED = 'red';

/** Orthogonal neighbours: right, up, left, down. Never diagonal. */
const DIRS = [[0, 1], [1, 0], [0, -1], [-1, 0]];

/** File letters, indexed by x. */
const FILES = 'abcdefg';

/* ================================================================== *
 * 2. Piece artwork
 * ================================================================== */

/**
 * Rank → asset filename. The SVGs live in `assets/` so the artwork is
 * cached once by the browser instead of being inlined into every page.
 */
const PIECE_FILE = {
  1: 'rat.svg', 2: 'cat.svg', 3: 'dog.svg', 4: 'wolf.svg',
  5: 'leopard.svg', 6: 'tiger.svg', 7: 'lion.svg', 8: 'elephant.svg',
};

/** Rank → i18n key suffix, so piece names translate. */
const PIECE_KEY = {
  1: 'rat', 2: 'cat', 3: 'dog', 4: 'wolf',
  5: 'leopard', 6: 'tiger', 7: 'lion', 8: 'elephant',
};

/** Ranks in ascending order — used by the legends and the rules sheet. */
const RANKS = [1, 2, 3, 4, 5, 6, 7, 8];

/**
 * The translated name of a rank, e.g. "Leopard" / "豹".
 *
 * @param {number} rank - 1–8.
 * @returns {string} Localised piece name.
 */
function pieceName(rank) {
  return t('piece.' + PIECE_KEY[rank]);
}

/**
 * Build the `<img>` for one animal.
 *
 * `deco` marks a decorative use — a name is printed beside it — in which
 * case the alt text is dropped so screen readers do not read it twice.
 * The elephant is scaled up slightly because its silhouette is narrower
 * than the other seven and reads as smaller at the same box size.
 *
 * @param {number} rank - 1–8.
 * @param {boolean} [deco=false] - True when a visible label accompanies it.
 * @returns {string} HTML string.
 */
function art(rank, deco) {
  const alt = deco ? '' : esc(pieceName(rank));
  const cls = rank === ELEPHANT ? ' class="sc8"' : '';
  return '<img src="assets/' + PIECE_FILE[rank] + '" alt="' + alt + '"' + cls + '>';
}

/* ================================================================== *
 * 3. Coordinates and the fixed board furniture
 * ================================================================== */

/**
 * @param {string} side
 * @returns {string} The opposing side.
 */
function other(side) { return side === JADE ? RED : JADE; }

/**
 * @param {number} x - File index 0–6.
 * @param {number} y - Rank index 0–8.
 * @returns {boolean} True when the square is on the board.
 */
function inB(x, y) { return x >= 0 && x < NX && y >= 0 && y < NY; }

/**
 * @param {number} x - File index.
 * @param {number} y - Rank index.
 * @returns {number} Flat square index.
 */
function idx(x, y) { return y * NX + x; }

/**
 * @param {number} i - Flat square index.
 * @returns {string} Algebraic name, e.g. "c3".
 */
function sqName(i) { return FILES[i % NX] + (Math.floor(i / NX) + 1); }

/**
 * Parse an algebraic square name back to a flat index. Tolerant of case
 * and inner spaces because model replies are not always tidy.
 *
 * @param {string} name - e.g. "c3", "C 3".
 * @returns {number} Flat index, or -1 when unparseable.
 */
function sqIndex(name) {
  const m = String(name || '').trim().toLowerCase().match(/^([a-g])\s*([1-9])$/);
  if (!m) return -1;
  return idx('abcdefg'.indexOf(m[1]), Number(m[2]) - 1);
}

/**
 * The river occupies four files across the middle three ranks, split by
 * the central land column (file d) that a lion or tiger can walk along.
 *
 * @param {number} i - Flat square index.
 * @returns {boolean} True when the square is water.
 */
function isWater(i) {
  const x = i % NX, y = (i / NX) | 0;
  return (x === 1 || x === 2 || x === 4 || x === 5) && y >= 3 && y <= 5;
}

/** Each side's den — the square it must defend and the enemy must reach. */
const DENS = { [JADE]: idx(3, 0), [RED]: idx(3, 8) };

/** The three traps around each den. A piece standing in an enemy trap is rank 0. */
const TRAPS = {
  [JADE]: [idx(2, 0), idx(4, 0), idx(3, 1)],
  [RED]: [idx(2, 8), idx(4, 8), idx(3, 7)],
};

/**
 * @param {number} i - Square.
 * @param {string} side - Whose den to test.
 * @returns {boolean} True when `i` is that side's den.
 */
function isDen(i, side) { return DENS[side] === i; }

/**
 * @param {number} i - Square.
 * @param {string} side - Whose traps to test.
 * @returns {boolean} True when `i` is one of that side's traps.
 */
function isTrapFor(i, side) { return TRAPS[side].indexOf(i) >= 0; }

/**
 * The opening array: [side, rank, x, y]. Mirrored, with the cat and dog
 * swapped between the front and back rows so neither side starts with an
 * identical silhouette.
 */
const SETUP = [
  [JADE, ELEPHANT, 0, 2], [JADE, WOLF, 2, 2], [JADE, LEOPARD, 4, 2], [JADE, RAT, 6, 2],
  [JADE, CAT, 1, 1], [JADE, DOG, 5, 1], [JADE, TIGER, 1, 0], [JADE, LION, 5, 0],
  [RED, ELEPHANT, 6, 6], [RED, WOLF, 4, 6], [RED, LEOPARD, 2, 6], [RED, RAT, 0, 6],
  [RED, CAT, 5, 7], [RED, DOG, 1, 7], [RED, TIGER, 5, 8], [RED, LION, 1, 8],
];

/**
 * @returns {Array<{s:number,c:string}|null>} A fresh opening board.
 */
function initialBoard() {
  const b = new Array(CELLS).fill(null);
  for (const p of SETUP) b[idx(p[2], p[3])] = { s: p[1], c: p[0] };
  return b;
}

/* ================================================================== *
 * 4. Move generation
 * ================================================================== */

/**
 * Can `att` take `def` moving from `from` to `to`?
 *
 * Three rules interact here:
 *  - a capture never crosses the shoreline (land↔water is impossible);
 *  - rat beats elephant, elephant never beats rat;
 *  - a defender standing in a trap owned by the attacker counts as rank 0.
 *
 * @param {{s:number,c:string}} att - Attacking piece.
 * @param {{s:number,c:string}} def - Defending piece.
 * @param {number} from - Origin square.
 * @param {number} to - Target square.
 * @returns {boolean}
 */
function canCapture(att, def, from, to) {
  const aw = isWater(from), dw = isWater(to);
  if (aw !== dw) return false;                // no captures across the shore
  if (att.s === RAT && def.s === ELEPHANT) return true;
  if (att.s === ELEPHANT && def.s === RAT) return false;
  const eff = isTrapFor(to, att.c) ? 0 : def.s; // enemy trap drops a piece to rank 0
  return att.s >= eff;
}

/**
 * Every legal move for one side.
 *
 * Each entry is `{from, to, cap, jump, win}`. `win` is precomputed because
 * "walked into the enemy den" ends the game immediately and the search
 * needs to see that without re-deriving it.
 *
 * @param {Array<{s:number,c:string}|null>} b - Board.
 * @param {string} side - Side to move.
 * @returns {Array<{from:number,to:number,cap:?object,jump?:boolean,win:boolean}>}
 */
function genMoves(b, side) {
  const out = [];
  for (let i = 0; i < CELLS; i++) {
    const p = b[i];
    if (!p || p.c !== side) continue;
    const x = i % NX, y = (i / NX) | 0;

    // Orthogonal one-square steps.
    for (let d = 0; d < 4; d++) {
      const nx = x + DIRS[d][0], ny = y + DIRS[d][1];
      if (!inB(nx, ny)) continue;
      const j = idx(nx, ny);
      if (isDen(j, side)) continue;           // own den is closed
      if (p.s !== RAT && isWater(j)) continue; // only the rat swims
      const target = b[j];
      if (!target) {
        out.push({ from: i, to: j, cap: null, win: isDen(j, other(side)) });
      } else if (target.c !== side && canCapture(p, target, i, j)) {
        out.push({ from: i, to: j, cap: target, win: isDen(j, other(side)) });
      }
    }

    // Lions and tigers leap a whole river in a straight line.
    if (p.s === LION || p.s === TIGER) {
      for (let d = 0; d < 4; d++) {
        const dx = DIRS[d][0], dy = DIRS[d][1];
        let cx = x + dx, cy = y + dy;
        if (!inB(cx, cy) || !isWater(idx(cx, cy))) continue;
        let blocked = false;
        while (inB(cx, cy) && isWater(idx(cx, cy))) {
          if (b[idx(cx, cy)]) { blocked = true; break; } // a rat in the water blocks it
          cx += dx; cy += dy;
        }
        if (blocked || !inB(cx, cy)) continue;
        const j = idx(cx, cy);
        if (isDen(j, side)) continue;
        const target = b[j];
        if (!target) {
          out.push({ from: i, to: j, cap: null, jump: true, win: isDen(j, other(side)) });
        } else if (target.c !== side && canCapture(p, target, i, j)) {
          out.push({ from: i, to: j, cap: target, jump: true, win: isDen(j, other(side)) });
        }
      }
    }
  }
  return out;
}

/**
 * Play a move on a board in place.
 *
 * @param {Array} b - Board, mutated.
 * @param {{from:number,to:number}} mv - Move to play.
 * @returns {{from:number,to:number,taken:?object}} Undo record.
 */
function applyOn(b, mv) {
  const moved = b[mv.from], taken = b[mv.to];
  b[mv.to] = moved; b[mv.from] = null;
  return { from: mv.from, to: mv.to, taken: taken };
}

/**
 * Reverse an `applyOn`.
 *
 * @param {Array} b - Board, mutated.
 * @param {{from:number,to:number,taken:?object}} u - Undo record.
 * @returns {void}
 */
function undoOn(b, u) {
  b[u.from] = b[u.to]; b[u.to] = u.taken;
}

/* ================================================================== *
 * 5. Evaluation and search
 * ================================================================== */

/** Material values, tuned so the elephant is only slightly ahead of the lion. */
const PIECE_VAL = { 1: 62, 2: 26, 3: 34, 4: 46, 5: 58, 6: 84, 7: 94, 8: 100 };

/**
 * Static evaluation from `side`'s point of view, in centipawns.
 *
 * Four terms, all cheap: material, a penalty for standing in an enemy trap,
 * a bonus for staying back (own den defence), and a bonus for approaching
 * the enemy den. Two small shape terms reward a rat in the water and a
 * lion/tiger parked on the bank where it can leap.
 *
 * @param {Array} b - Board.
 * @param {string} side - Side to score for.
 * @returns {number} Positive is good for `side`.
 */
function evaluate(b, side) {
  let sc = 0;
  for (let i = 0; i < CELLS; i++) {
    const p = b[i];
    if (!p) continue;
    let v = PIECE_VAL[p.s];
    if (isTrapFor(i, other(p.c))) v = 6;

    const x = i % NX, y = (i / NX) | 0;
    const ownBack = p.c === JADE ? y : (NY - 1 - y);
    v += ownBack * 0.9;

    const dy = Math.abs((p.c === JADE ? NY - 1 : 0) - y), dx = Math.abs(x - 3);
    v += Math.max(0, 8 - (dx + dy)) * 0.7;

    if (p.s === RAT && isWater(i)) v += 6;
    if ((p.s === LION || p.s === TIGER) && Math.abs(y - 4) <= 1) v += 3;

    sc += p.c === side ? v : -v;
  }
  return sc;
}

/** Move ordering score: winning moves first, then captures by value. */
function orderScore(m) {
  return m.win ? 9999 : (m.cap ? PIECE_VAL[m.cap.s] : 0);
}

/**
 * Negamax with alpha-beta pruning and a node-counted deadline.
 *
 * `ctx.stop` is checked on every 512th node rather than every node: calling
 * `performance.now()` that often costs more than it saves.
 *
 * @param {Array} b - Board, mutated and restored.
 * @param {string} side - Side to move.
 * @param {number} depth - Remaining plies.
 * @param {number} alpha - Lower bound.
 * @param {number} beta - Upper bound.
 * @param {{nodes:number,stop:boolean,deadline:number}} ctx - Search context.
 * @returns {number} Score from `side`'s point of view.
 */
function negamax(b, side, depth, alpha, beta, ctx) {
  if (ctx.stop) return 0;
  if ((++ctx.nodes & 511) === 0 && performance.now() > ctx.deadline) { ctx.stop = true; return 0; }

  const moves = genMoves(b, side);
  if (!moves.length) return -9000 - depth;   // stalemate is a loss in Dou Shou Qi
  if (depth <= 0) return evaluate(b, side);

  moves.sort(function (a, c) { return orderScore(c) - orderScore(a); });

  let best = -Infinity;
  for (let k = 0; k < moves.length; k++) {
    const mv = moves[k];
    if (mv.win) return 9000 + depth;          // prefer the quickest den entry
    const u = applyOn(b, mv);
    const sc = -negamax(b, other(side), depth - 1, -beta, -alpha, ctx);
    undoOn(b, u);
    if (ctx.stop) return 0;
    if (sc > best) best = sc;
    if (sc > alpha) alpha = sc;
    if (alpha >= beta) break;
  }
  return best;
}

/**
 * Pick a move by iterative deepening under a time budget.
 *
 * The previous iteration's best move is searched first, which makes the
 * alpha bound tight immediately and is most of the speed here. Results are
 * kept even when the clock runs out mid-iteration, so the returned move is
 * always a fully scored one.
 *
 * @param {Array} b - Board.
 * @param {string} side - Side to move.
 * @param {number} [budget=800] - Milliseconds to spend.
 * @returns {?object} The chosen move, or null when the side has none.
 */
function searchMove(b, side, budget) {
  const ctx = { nodes: 0, stop: false, deadline: performance.now() + (budget || 800) };
  const roots = genMoves(b, side);
  if (!roots.length) return null;
  roots.sort(function (a, c) { return orderScore(c) - orderScore(a); });

  let best = roots[0];
  for (let d = 1; d <= 6; d++) {
    let iterBest = null, iterScore = -Infinity, alpha = -Infinity;
    const ordered = best ? [best].concat(roots.filter(function (m) { return m !== best; })) : roots;

    for (let k = 0; k < ordered.length; k++) {
      const mv = ordered[k];
      let sc;
      if (mv.win) sc = 9000 + d;
      else {
        const u = applyOn(b, mv);
        sc = -negamax(b, other(side), d - 1, -Infinity, -alpha, ctx);
        undoOn(b, u);
      }
      if (ctx.stop) break;
      if (sc > iterScore) { iterScore = sc; iterBest = mv; }
      if (sc > alpha) alpha = sc;
    }
    if (iterBest && !ctx.stop) best = iterBest;
    if (ctx.stop || performance.now() > ctx.deadline) break;
  }
  return best;
}

/* ================================================================== *
 * 6. Small DOM helpers
 * ================================================================== */

/**
 * @param {string} s - Selector.
 * @param {ParentNode} [r=document] - Root.
 * @returns {?Element}
 */
const $ = function (s, r) { return (r || document).querySelector(s); };

/**
 * @param {string} s - Selector.
 * @param {ParentNode} [r=document] - Root.
 * @returns {Array<Element>}
 */
const $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

/**
 * Escape text for interpolation into HTML.
 *
 * @param {*} s - Anything; null and undefined become "".
 * @returns {string}
 */
const esc = function (s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
};

/**
 * @param {number} ms - Delay.
 * @returns {Promise<void>}
 */
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

/* ================================================================== *
 * 7. Stored settings and endpoint resolution
 * ================================================================== */

/**
 * Storage key. The single-file predecessor of this page used
 * `aikit.jungle`; that key is still read once so an existing configuration
 * survives the migration.
 */
const LS_KEY = 'junglechess.ai';
const LS_LEGACY = 'aikit.jungle';

/** @type {{baseUrl:string,apiKey:string,model:string,temperature:number}} */
const DEFAULT_CFG = { baseUrl: '', apiKey: '', model: '', temperature: 0.2 };

/** Application state that is not part of the game: currently just settings. */
const S = { cfg: Object.assign({}, DEFAULT_CFG) };

/**
 * Persist settings. Silently ignored when storage is unavailable
 * (private browsing, file:// in some browsers).
 *
 * @returns {void}
 */
function saveCfg() {
  try { localStorage.setItem(LS_KEY, JSON.stringify({ cfg: S.cfg })); } catch (e) { /* ignore */ }
}

/**
 * Load settings, falling back to the pre-migration key.
 *
 * @returns {void}
 */
function loadCfg() {
  let d = null;
  try {
    d = JSON.parse(localStorage.getItem(LS_KEY) || localStorage.getItem(LS_LEGACY) || 'null');
  } catch (e) { d = null; }
  if (d && d.cfg) S.cfg = Object.assign({}, DEFAULT_CFG, d.cfg);
}

/**
 * Is a model configured well enough to try?
 *
 * A key is required for a hosted endpoint but not for a local server, which
 * is why an empty key is only fatal when the URL points at OpenAI itself.
 *
 * @returns {boolean}
 */
function modelReady() {
  const c = S.cfg;
  if (!String(c.baseUrl || '').trim() || !String(c.model || '').trim()) return false;
  if (c.apiKey && c.apiKey.trim()) return true;
  return !/api\.openai\.com/i.test(c.baseUrl);
}

/**
 * Turn whatever the user typed into a chat-completions URL.
 *
 * Accepts a bare host, a versioned root, or the full endpoint, so
 * "https://api.openai.com", ".../v1" and ".../v1/chat/completions" all work.
 *
 * @param {string} raw - User input.
 * @returns {string} Endpoint, or "" when the input is empty.
 */
function resolveEndpoint(raw) {
  let u = String(raw || '').trim().replace(/\s+/g, '');
  if (!u) return '';
  u = u.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(u)) return u;
  if (/\/v\d+[a-z0-9]*$/i.test(u)) return u + '/chat/completions';
  return u + '/v1/chat/completions';
}

/**
 * @returns {string} The models-list endpoint derived from the base URL.
 */
function modelsEndpoint() {
  return resolveEndpoint(S.cfg.baseUrl).replace(/\/chat\/completions$/i, '') + '/models';
}

/**
 * @param {{apiKey:string}} cfg - Configuration.
 * @returns {Object} Headers for a request, with auth only when a key exists.
 */
function authHeaders(cfg) {
  const h = { 'Content-Type': 'application/json' };
  if (cfg.apiKey && cfg.apiKey.trim()) h.Authorization = 'Bearer ' + cfg.apiKey.trim();
  return h;
}

/**
 * Turn a fetch failure into a sentence a player can act on.
 *
 * @param {Error} err - Whatever was thrown.
 * @returns {string} Localised message.
 */
function describeFetchError(err) {
  if (err && err.name === 'AbortError') return t('err.timeout');
  if (err && err.status) return err.message;
  if (err instanceof TypeError) return t('err.unreachable');
  return (err && err.message) || t('err.generic');
}

/* ================================================================== *
 * 8. The chat-completions client
 * ================================================================== */

/**
 * One blocking chat-completions call against the configured endpoint.
 *
 * @param {Array<{role:string,content:string}>} messages - Conversation.
 * @param {{temperature?:number,maxTokens?:number}} [opts] - Overrides.
 * @returns {Promise<string>} The assistant's text.
 * @throws {Error} On network failure, non-2xx status, bad JSON, or empty text.
 */
async function chat(messages, opts) {
  opts = opts || {};
  const url = resolveEndpoint(S.cfg.baseUrl);
  if (!url) throw new Error(t('err.noEndpoint'));

  const body = {
    model: S.cfg.model,
    messages: messages,
    temperature: opts.temperature != null ? opts.temperature : Number(S.cfg.temperature),
    max_tokens: opts.maxTokens || 220,
    stream: false,
  };

  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 25000) : null;

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: authHeaders(S.cfg),
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined,
    });
  } catch (err) {
    if (timer) clearTimeout(timer);
    throw new Error(describeFetchError(err));
  }
  if (timer) clearTimeout(timer);

  if (!res.ok) {
    // Providers disagree on the error shape; dig out the most useful field.
    let detail = '';
    try {
      const txt = await res.text();
      try {
        const j = JSON.parse(txt);
        detail = (j && j.error && (j.error.message || j.error)) || j.message || '';
      } catch (e2) { detail = txt; }
    } catch (e3) { /* body unreadable — status alone will do */ }
    const err = new Error(t('err.requestFailed', { status: res.status }) + (detail ? ': ' + String(detail).slice(0, 240) : ''));
    err.status = res.status;
    throw err;
  }

  let data;
  try { data = await res.json(); } catch (e4) { throw new Error(t('err.notJson')); }

  const msg = data && data.choices && data.choices[0] && data.choices[0].message;
  let content = msg ? msg.content : '';
  // Some providers return content as an array of parts.
  if (Array.isArray(content)) content = content.map(function (c) { return (c && (c.text || c.content)) || ''; }).join('');
  content = String(content || '').trim();
  if (!content) throw new Error(t('err.empty'));
  return content;
}

/* ================================================================== *
 * 9. Game state
 * ================================================================== */

/**
 * Everything about the position on the board.
 *
 * `b` is mutated in place by moves, so anything holding a reference to it
 * (the search, for instance) must restore it before returning.
 */
const G = {
  b: initialBoard(),
  turn: JADE,
  player: JADE,
  started: false,
  over: false,
  winner: null,
  thinking: false,
  sel: -1,
  lastFrom: -1,
  lastTo: -1,
  moves: [],
  history: [],
  note: '',
  thought: '',
};

/** Pending timer for the AI's move, so a reset can cancel it. */
let aiTimer = null;

/**
 * @param {string} side
 * @returns {string} Localised side name.
 */
function nameOf(side) { return side === JADE ? t('side.jade') : t('side.red'); }

/**
 * The three pieces of the turn card: headline, sub-line, and the state
 * class that colours the dot.
 *
 * @returns {[string,string,string]} `[chip, sub, dotClass]`.
 */
function statusText() {
  if (!G.started) return [t('status.ready'), t('status.choose'), ''];
  if (G.over) {
    return [
      G.winner ? (G.winner === G.player ? t('status.youWin') : t('status.aiWins')) : t('status.draw'),
      t('status.over'),
      'done',
    ];
  }
  const yours = G.turn === G.player;
  return [
    yours ? t('status.yourMove') : (G.thinking ? t('status.aiThinking') : t('status.aiToMove')),
    t('status.toPlay', { side: nameOf(G.turn) }),
    (G.turn === JADE ? 'jade' : 'red') + (G.thinking ? ' thinking' : ''),
  ];
}

/* ================================================================== *
 * 10. Rendering
 * ================================================================== */

/**
 * Redraw the board from `G`. Cheap enough to run on every interaction:
 * 63 cells of string concatenation.
 *
 * Rows are emitted top-down (rank 9 first) because the DOM flows downward.
 * Coordinates are drawn on the left and bottom edges only.
 *
 * @returns {void}
 */
function render() {
  const host = $('#squares');
  const active = G.started && !G.over && !G.thinking && G.turn === G.player;

  // Legal destinations for the selected piece, keyed by square.
  const targets = {};
  if (active && G.sel >= 0) {
    const list = genMoves(G.b, G.turn);
    for (let k = 0; k < list.length; k++) if (list[k].from === G.sel) targets[list[k].to] = list[k];
  }

  let html = '';
  for (let y = NY - 1; y >= 0; y--) {
    for (let x = 0; x < NX; x++) {
      const i = idx(x, y), p = G.b[i];
      const cls = ['cell'];
      if (isWater(i)) cls.push('water');
      if (isTrapFor(i, JADE)) cls.push('trap', 'trap-jade');
      if (isTrapFor(i, RED)) cls.push('trap', 'trap-red');
      if (isDen(i, JADE)) cls.push('den', 'den-jade');
      if (isDen(i, RED)) cls.push('den', 'den-red');
      if (targets[i]) cls.push(targets[i].cap ? 'cap' : 'move');
      if (i === G.lastFrom || i === G.lastTo) cls.push('last');

      let inner = '';
      if (x === 0) inner += '<span class="coord rank">' + (y + 1) + '</span>';
      if (y === 0) inner += '<span class="coord file">' + FILES[x] + '</span>';
      if (targets[i]) inner += '<i class="tg"></i>';
      if (p) {
        inner += '<span class="pc ' + (p.c === JADE ? 'jade' : 'red') + (G.sel === i ? ' sel' : '') +
          '" title="' + esc(pieceName(p.s)) + '">' + art(p.s) + '</span>';
      }
      html += '<div class="' + cls.join(' ') + '" data-i="' + i + '">' + inner + '</div>';
    }
  }
  host.innerHTML = html;

  renderStatus();
  renderLog();
}

/**
 * Update the turn card, the thought box, the hint line and the button states.
 *
 * @returns {void}
 */
function renderStatus() {
  const st = statusText();
  $('#turnChip').textContent = st[0];
  $('#turnSub').textContent = st[1];
  $('#turnDot').className = 'turnDot' + (st[2] ? ' ' + st[2] : '');

  const thought = $('#thought');
  const text = G.note || (G.started && !G.over ? G.thought : '');
  if (text) {
    thought.hidden = false;
    thought.innerHTML = '<b>' + (G.note ? t('thought.note') : t('thought.ai')) + '</b>' + esc(text);
  } else {
    thought.hidden = true;
    thought.textContent = '';
  }

  const active = G.started && !G.over && !G.thinking && G.turn === G.player;
  $('#hintLine').textContent = !G.started
    ? t('hint.pick')
    : (G.over ? t('hint.over')
      : (G.thinking ? t('hint.thinking')
        : (active ? (G.sel >= 0 ? t('hint.target') : t('hint.piece'))
          : t('hint.ai'))));

  $('#undoBtn').disabled = !G.history.length || G.thinking;
  $('#aiBadge').textContent = modelReady() ? t('badge.model') : t('badge.engine');
}

/**
 * Redraw the move list and keep it scrolled to the newest entry.
 *
 * @returns {void}
 */
function renderLog() {
  const list = $('#moveList');
  if (!G.moves.length) {
    list.innerHTML = '<li class="mvEmpty">' + esc(t('moves.empty')) + '</li>';
  } else {
    const rows = [];
    for (let k = 0; k < G.moves.length; k++) {
      const m = G.moves[k];
      rows.push('<li class="mv">'
        + '<span class="mvNo">' + (k + 1) + '</span>'
        + '<span class="mvGlyph ' + (m.c === JADE ? 'jade' : 'red') + '">' + art(m.s) + '</span>'
        + '<span class="mvTxt">' + esc(sqName(m.from) + '→' + sqName(m.to))
        + (m.take ? ' <span class="mvTake">×' + art(m.take) + '</span>' : '')
        + (m.jump ? ' <span class="mvTake">' + esc(t('moves.leap')) + '</span>' : '')
        + '</span>'
        + '</li>');
    }
    list.innerHTML = rows.join('');
    list.scrollTop = list.scrollHeight;
  }
  $('#moveCount').textContent = String(G.moves.length);
}

/**
 * Build the two rank legends: the compact strip beside the board and the
 * fuller list inside the rules sheet.
 *
 * @returns {void}
 */
function renderLegends() {
  $('#rankKey').innerHTML = RANKS.map(function (r) {
    return '<span>' + art(r, true) + '<b>' + r + '</b>' + esc(pieceName(r).toLowerCase()) + '</span>';
  }).join('');

  $('#pieceKey').innerHTML = RANKS.slice().reverse().map(function (r) {
    return '<div class="pk"><i>' + art(r, true) + '</i><div><b>' + esc(pieceName(r)) + '</b><small>'
      + esc(t('rules.rank', { n: r })) + '</small></div></div>';
  }).join('');
}

/**
 * Reflect the AI configuration across the header, the opponent card and the
 * badge under the board.
 *
 * @returns {void}
 */
function syncAiLabels() {
  const ready = modelReady();
  const name = ready ? String(S.cfg.model || 'AI') : t('opp.builtin');

  $('#statusText').textContent = name;
  $('#statusPill').classList.toggle('on', ready);
  $('#statusPill').hidden = !ready;
  $('#settingsBtn').hidden = !ready;
  $('#connectBtn').hidden = ready;

  $('#aiState').textContent = ready ? t('opp.model') : t('opp.local');
  $('#aiLine').textContent = ready
    ? t('opp.lineModel', { name: name })
    : t('opp.lineLocal');
  $('#aiBadge').textContent = ready ? t('badge.model') : t('badge.engine');
}

/* ================================================================== *
 * 11. Playing
 * ================================================================== */

/**
 * Shake a square to reject the tap.
 *
 * The class is removed, layout is forced, then the class is re-added —
 * otherwise a second tap while the animation is still running does nothing.
 *
 * @param {number} i - Square index.
 * @returns {void}
 */
function flashBad(i) {
  const el = $('#squares [data-i="' + i + '"]');
  if (!el) return;
  el.classList.remove('bad');
  void el.offsetWidth;
  el.classList.add('bad');
  setTimeout(function () { el.classList.remove('bad'); }, 400);
}

/**
 * Handle a tap on a square: select, deselect, move, or complain.
 *
 * @param {number} i - Square index.
 * @returns {void}
 */
function attempt(i) {
  if (!G.started || G.over || G.thinking) return;
  if (G.turn !== G.player) { toast(t('toast.waitAi')); return; }

  const p = G.b[i];

  // A piece is selected: try to move there.
  if (G.sel >= 0) {
    const list = genMoves(G.b, G.turn);
    const mv = list.filter(function (m) { return m.from === G.sel && m.to === i; })[0];
    if (mv) { commit(mv); return; }
    if (G.sel === i) { G.sel = -1; render(); return; }   // tapping it again deselects
  }

  if (p && p.c === G.player) { G.sel = i; render(); return; }
  if (p && p.c !== G.player) { toast(t('toast.notYours')); flashBad(i); return; }
  if (G.sel >= 0) { toast(t('toast.notLegal')); flashBad(i); }
}

/**
 * Play a move for the side to move and hand over to `finishTurn`.
 *
 * @param {object} mv - Move from `genMoves`.
 * @returns {void}
 */
function commit(mv) {
  const p = G.b[mv.from];
  const u = applyOn(G.b, mv);
  G.history.push({ from: mv.from, to: mv.to, taken: u.taken, turn: G.turn });
  G.moves.push({
    from: mv.from, to: mv.to, s: p.s, c: G.turn,
    take: mv.cap ? mv.cap.s : 0, jump: !!mv.jump,
  });
  G.lastFrom = mv.from; G.lastTo = mv.to;
  G.sel = -1; G.note = ''; G.turn = other(G.turn);
  render();
  finishTurn();
}

/**
 * Check the three win conditions after a move, then give the turn to the AI
 * if it is now its turn.
 *
 * @returns {void}
 */
function finishTurn() {
  const mover = other(G.turn);           // the side that just moved
  if (G.lastTo === DENS[other(mover)]) { endGame(mover, 'den'); return; }

  const mine = G.b.filter(function (p) { return p && p.c === mover; }).length;
  if (!mine) { endGame(mover, 'all'); return; }

  const reply = genMoves(G.b, G.turn);
  if (!reply.length) { endGame(mover, 'stuck'); return; }

  maybeAI();
  renderStatus();
}

/**
 * Stop the game and show the result sheet.
 *
 * @param {string} winner - Side that won.
 * @param {'den'|'all'|'stuck'} why - Which condition ended it.
 * @returns {void}
 */
function endGame(winner, why) {
  G.over = true;
  G.thinking = false;
  G.winner = winner;
  clearTimeout(aiTimer);
  render();

  const you = winner === G.player;
  const body = why === 'den'
    ? t('end.body.den', { side: nameOf(winner) })
    : why === 'all'
      ? t('end.body.all', { side: nameOf(winner) })
      : t('end.body.stuck', { side: nameOf(winner) });

  $('#endKicker').textContent = why === 'den' ? t('end.kicker.den')
    : (why === 'all' ? t('end.kicker.all') : t('end.kicker.stuck'));
  $('#endHeadline').textContent = you ? t('end.win') : t('end.lose');
  $('#endBody').textContent = body;
  $('#endDialog').hidden = false;
  $('#endClose').focus();
  toast(you ? t('toast.youWin') : t('toast.aiWins'));
}

/**
 * Clear the board and every piece of per-game state, keeping `started`.
 *
 * @returns {void}
 */
function resetState() {
  clearTimeout(aiTimer);
  G.b = initialBoard();
  G.turn = JADE;
  G.over = false;
  G.winner = null;
  G.thinking = false;
  G.sel = -1;
  G.lastFrom = -1;
  G.lastTo = -1;
  G.moves = [];
  G.history = [];
  G.note = '';
  G.thought = '';
  $('#endDialog').hidden = true;
}

/**
 * Return to the side-picker card.
 *
 * @returns {void}
 */
function resetToStart() {
  resetState();
  G.started = false;
  G.player = JADE;
  render();
  $('#startOverlay').hidden = false;
}

/**
 * Begin a game as `side`.
 *
 * @param {string} side - JADE or RED.
 * @returns {void}
 */
function startGame(side) {
  resetState();
  G.player = side;
  G.started = true;
  $('#startOverlay').hidden = true;
  render();
  toast(side === JADE ? t('toast.youJade') : t('toast.youRed'));
  if (G.turn !== G.player) maybeAI();
}

/**
 * Take back moves until it is the player's turn again.
 *
 * Undo is round-based: against the AI it pops two plies, so the player is
 * never handed a position where the AI has already replied. It also clears
 * a finished game, which makes undo the gentlest way to explore a lost
 * position.
 *
 * @returns {void}
 */
function undo() {
  if (!G.started || G.thinking || !G.history.length) return;
  clearTimeout(aiTimer);

  let count = 0;
  do {
    const h = G.history.pop();
    undoOn(G.b, { from: h.from, to: h.to, taken: h.taken });
    G.moves.pop();
    G.turn = h.turn;
    count++;
  } while (G.history.length && G.turn !== G.player);

  if (!G.history.length) G.turn = JADE;
  const last = G.moves[G.moves.length - 1];
  G.lastFrom = last ? last.from : -1;
  G.lastTo = last ? last.to : -1;
  G.over = false;
  G.winner = null;
  G.sel = -1;
  G.note = '';
  G.thought = '';
  $('#endDialog').hidden = true;
  render();
  toast(count > 1 ? t('toast.undoRound') : t('toast.undoOne'));
  if (G.turn !== G.player) maybeAI();
}

/* ================================================================== *
 * 12. The AI turn
 * ================================================================== */

/**
 * Schedule the AI's move if it is on turn. The short delay is deliberate:
 * an instant reply feels like a bug rather than an opponent.
 *
 * @returns {void}
 */
function maybeAI() {
  if (!G.started || G.over || G.thinking) return;
  if (G.turn === G.player) return;
  clearTimeout(aiTimer);
  aiTimer = setTimeout(function () { aiTurn(); }, 420);
}

/**
 * Take one AI turn: ask the model if there is one, otherwise search.
 *
 * The model's move is re-validated here against the current legal list even
 * though `requestModelMove` already matched it — the board may have changed
 * while the request was in flight. If anything at all goes wrong the engine
 * answers instead, so the game never stalls.
 *
 * @returns {Promise<void>}
 */
async function aiTurn() {
  if (!G.started || G.over || G.thinking || G.turn === G.player) return;

  const legal = genMoves(G.b, G.turn);
  if (!legal.length) { finishTurn(); return; }

  G.thinking = true;
  G.note = '';
  renderStatus();

  const t0 = performance.now();
  let mv = null, thought = '', warn = '';

  if (modelReady()) {
    try {
      const reply = await requestModelMove(legal);
      if (reply) { mv = reply.mv; thought = reply.thought; }
      else {
        warn = t('ai.rejected');
        G.note = warn;
        toast(t('toast.modelRejected'));
      }
    } catch (err) {
      warn = t('ai.endpointError', { msg: describeFetchError(err) });
      G.note = warn;
      toast(t('toast.endpointError'));
    }
  }

  if (!mv) {
    if (!G.note) G.note = t('ai.note');
    renderStatus();
    await sleep(40);                       // let the note paint before we block
    mv = searchMove(G.b, G.turn, 780);
  }

  // Hold the "thinking" state for a moment so the board does not flicker.
  const wait = Math.max(0, 520 - (performance.now() - t0));
  if (wait > 0) await sleep(wait);

  const now = genMoves(G.b, G.turn);
  let chosen = null;
  for (let k = 0; k < now.length; k++) {
    if (mv && now[k].from === mv.from && now[k].to === mv.to) { chosen = now[k]; break; }
  }

  G.thinking = false;
  if (!chosen) {
    G.note = t('ai.illegalPos');
    renderStatus();
    chosen = searchMove(G.b, G.turn, 500) || now[0];
    if (!chosen) { render(); return; }
  }

  G.thought = thought || G.thought;
  G.note = '';
  commit(chosen);
  if (warn) { G.note = warn; renderStatus(); }
}

/* ================================================================== *
 * 13. Asking the model
 * ================================================================== */

/**
 * The system prompt. English on purpose: the model reads it, not the player,
 * and one stable prompt is easier to reason about than twelve.
 */
const AI_SYSTEM = [
  'You are a strong Dou Shou Qi (Jungle Chess) player on a 7x9 board.',
  'Ranks low to high: rat 1, cat 2, dog 3, wolf 4, leopard 5, tiger 6, lion 7, elephant 8. A piece may capture an enemy of equal or lower rank. The rat may capture the elephant; the elephant may never capture the rat.',
  'Only the rat may enter a river square. A land piece cannot capture a piece in the water, and a rat in the water cannot capture onto land. A lion or tiger leaps straight across a whole river to the first land square beyond (jade traps: c1, e1, d2; red traps: c9, e9, d8), but only when no rat is in the water it crosses.',
  'A piece standing in a trap owned by the opponent has rank 0 and can be captured by anything.',
  'A piece may not enter its own den. You win by moving into the enemy den, by capturing every enemy piece, or by leaving the enemy with no legal move.',
  'You will get the position and the complete list of legal moves. Choose exactly one of them.',
  'Reply with one JSON object and nothing else: {"from":"c3","to":"c4","thought":"12 words at most"}',
].join('\n');

/**
 * Render the board as fixed-width text for the prompt.
 *
 * A grid is far more reliable for a language model than algebraic notation:
 * it can see the river and the piece counts directly. Jade pieces are
 * prefixed J, Red R, with the rank as a digit; `~~` is water, `..` empty land.
 *
 * @returns {string}
 */
function boardText() {
  const rows = ['      a    b    c    d    e    f    g'];
  for (let y = NY - 1; y >= 0; y--) {
    let line = (' ' + String(y + 1) + '  ').padEnd(5, ' ');
    for (let x = 0; x < NX; x++) {
      const i = idx(x, y), p = G.b[i];
      let cell;
      if (p) cell = (p.c === JADE ? 'J' : 'R') + p.s;
      else cell = isWater(i) ? '~~' : '..';
      line += cell.padEnd(5, ' ');
    }
    rows.push(line.replace(/\s+$/, ''));
  }
  return rows.join('\n');
}

/**
 * Build the user message: position, traps, recent history, legal moves.
 *
 * @param {Array<object>} legal - Legal moves from `genMoves`.
 * @returns {string}
 */
function aiPrompt(legal) {
  const mine = G.turn;
  const recent = G.moves.slice(-8)
    .map(function (m) { return pieceName(m.s) + ' ' + sqName(m.from) + '-' + sqName(m.to); })
    .join(', ');
  const list = legal.map(function (m) { return sqName(m.from) + '-' + sqName(m.to); }).join(' ');

  return [
    'You are ' + nameOf(mine) + ' (J = Jade, R = Red, number = rank). Move ' + String(G.moves.length + 1) + '.',
    '',
    'POSITION — rank 9 at the top, file a on the left. ~~ water, .. empty land. Jade moves toward rank 9 and its den is d1; Red moves toward rank 1 and its den is d9.',
    boardText(),
    '',
    'TRAPS — red traps c9, e9, d8 weaken Jade pieces; jade traps c1, e1, d2 weaken Red pieces.',
    'LAST MOVES: ' + (recent || '(none)'),
    '',
    'LEGAL MOVES (copy one exactly, in from-to form):',
    list,
    '',
    'Reply with JSON only: {"from":"<square>","to":"<square>","thought":"<12 words>"}',
  ].join('\n');
}

/**
 * Pull a move out of a model reply.
 *
 * Three fallbacks, cheapest first: a balanced-brace JSON scan (which copes
 * with prose or fences around the object), the named fields, then a regex
 * over the whole text for something that looks like "c3-c4". Providers are
 * inconsistent about the field names, hence the aliases.
 *
 * @param {string} raw - Model output.
 * @returns {{from:string,to:string,thought:string}}
 */
function parseReply(raw) {
  const s = String(raw || '').replace(/```(?:json)?/gi, '');
  let obj = null;

  const start = s.indexOf('{');
  if (start >= 0) {
    let depth = 0, end = -1;
    for (let i = start; i < s.length; i++) {
      if (s[i] === '{') depth++;
      else if (s[i] === '}') { depth--; if (!depth) { end = i; break; } }
    }
    if (end > start) { try { obj = JSON.parse(s.slice(start, end + 1)); } catch (e) { obj = null; } }
  }

  let from = obj && (obj.from || obj.start || obj.source);
  let to = obj && (obj.to || obj.end || obj.dest || obj.target || obj.move);
  const thought = obj && (obj.thought || obj.reason || obj.why || '');

  if (!from || !to) {
    const m = s.match(/([a-g])\s*([1-9])\s*(?:-|–|—|>|to|→)\s*([a-g])\s*([1-9])/i);
    if (m) { from = m[1] + m[2]; to = m[3] + m[4]; }
  }

  return {
    from: String(from || '').trim(),
    to: String(to || '').trim(),
    thought: String(thought || '').slice(0, 200),
  };
}

/**
 * Match a parsed reply against the legal list.
 *
 * @param {{from:string,to:string}} parsed - Output of `parseReply`.
 * @param {Array<object>} legal - Legal moves.
 * @returns {?object} The legal move, or null.
 */
function matchLegal(parsed, legal) {
  const f = sqIndex(parsed.from), t2 = sqIndex(parsed.to);
  if (f < 0 || t2 < 0) return null;
  for (let k = 0; k < legal.length; k++) if (legal[k].from === f && legal[k].to === t2) return legal[k];
  return null;
}

/**
 * Ask the model for a move, retrying up to three times.
 *
 * Each failed attempt is fed back into the conversation together with a
 * concrete example, which is what usually fixes an off-by-one rank or a
 * reply wrapped in prose.
 *
 * @param {Array<object>} legal - Legal moves.
 * @returns {Promise<?{mv:object,thought:string}>} Null when nothing legal came back.
 */
async function requestModelMove(legal) {
  const msgs = [
    { role: 'system', content: AI_SYSTEM },
    { role: 'user', content: aiPrompt(legal) },
  ];
  const example = sqName(legal[0].from) + '-' + sqName(legal[0].to);

  for (let attempt = 1; attempt <= 3; attempt++) {
    const raw = await chat(msgs, { temperature: Number(S.cfg.temperature), maxTokens: 200 });
    const parsed = parseReply(raw);
    const mv = matchLegal(parsed, legal);
    if (mv) return { mv: mv, thought: parsed.thought };

    G.note = t('ai.attempt', {
      n: attempt,
      mv: (parsed.from || '?') + '-' + (parsed.to || '?'),
    });
    renderStatus();
    msgs.push({ role: 'assistant', content: String(raw).slice(0, 400) });
    msgs.push({
      role: 'user',
      content: 'That move is not in the LEGAL MOVES list. Reply with one from-to pair copied verbatim (for example "'
        + example + '"). JSON only.',
    });
  }
  return null;
}

/* ================================================================== *
 * 14. Toast and sheets
 * ================================================================== */

let toastTimer = null;

/**
 * Show a transient message at the bottom of the screen.
 *
 * @param {string} msg - Text.
 * @param {number} [ms=2600] - How long to keep it.
 * @returns {void}
 */
function toast(msg, ms) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.classList.remove('show'); }, ms || 2600);
}

/**
 * Open the AI settings sheet, seeded from the saved configuration.
 *
 * @returns {void}
 */
function openSettings() {
  $('#cfgUrl').value = S.cfg.baseUrl || '';
  $('#cfgKey').value = S.cfg.apiKey || '';
  $('#cfgModel').value = S.cfg.model || '';
  $('#cfgTemp').value = String(S.cfg.temperature);
  $('#cfgTempVal').textContent = Number(S.cfg.temperature).toFixed(2);
  $('#cfgResolved').textContent = resolveEndpoint(S.cfg.baseUrl) || '—';
  $('#testResult').textContent = '';
  $('#testResult').className = 'testResult';
  $('#modelChips').hidden = true;
  $('#modelChips').innerHTML = '';
  $('#cfgKey').type = 'password';
  $('#toggleKey').textContent = t('settings.show');
  $('#settingsSheet').hidden = false;
  $('#cfgUrl').focus();
}

/** @returns {void} */
function closeSettings() { $('#settingsSheet').hidden = true; }

/** @returns {void} */
function openRules() {
  $('#rulesSheet').hidden = false;
  $('#rulesSheet .sheetPanel').scrollTop = 0;
}

/** @returns {void} */
function closeRules() { $('#rulesSheet').hidden = true; }

/**
 * Read the form into `S.cfg`, persist it, and refresh every label that
 * depends on it.
 *
 * @returns {void}
 */
function saveSettings() {
  S.cfg = {
    baseUrl: $('#cfgUrl').value.trim(),
    apiKey: $('#cfgKey').value,
    model: $('#cfgModel').value.trim(),
    temperature: Number($('#cfgTemp').value),
  };
  saveCfg();
  syncAiLabels();
  renderStatus();
  closeSettings();
  toast(modelReady() ? t('toast.saved', { model: S.cfg.model }) : t('toast.local'));
}

/**
 * Fire one tiny request to prove the endpoint, key and model work together.
 *
 * The form values are used without saving them, so testing never silently
 * commits a broken configuration.
 *
 * @returns {Promise<void>}
 */
async function testConnection() {
  const btn = $('#testConn'), out = $('#testResult');
  const cfg = {
    baseUrl: $('#cfgUrl').value.trim(),
    apiKey: $('#cfgKey').value,
    model: $('#cfgModel').value.trim(),
    temperature: 0.2,
  };

  if (!cfg.baseUrl || !cfg.model) {
    out.textContent = t('settings.needCfg');
    out.className = 'testResult bad';
    return;
  }

  const prev = Object.assign({}, S.cfg);
  S.cfg = cfg;
  btn.disabled = true;
  out.textContent = t('settings.testing');
  out.className = 'testResult';

  try {
    await chat([{ role: 'user', content: 'Reply with the single word: ready' }], { maxTokens: 12, temperature: 0 });
    out.textContent = t('settings.connected');
    out.className = 'testResult ok';
  } catch (err) {
    out.textContent = describeFetchError(err);
    out.className = 'testResult bad';
  } finally {
    S.cfg = prev;
    btn.disabled = false;
  }
}

/**
 * Fetch the endpoint's model list and offer it as clickable chips.
 *
 * @returns {Promise<void>}
 */
async function fetchModels() {
  const btn = $('#fetchModels'), box = $('#modelChips');
  btn.disabled = true;
  try {
    const res = await fetch(modelsEndpoint(), { headers: authHeaders(S.cfg) });
    if (!res.ok) throw new Error(t('err.requestFailed', { status: res.status }));
    const data = await res.json();
    const ids = (data && data.data ? data.data : [])
      .map(function (m) { return m && m.id; })
      .filter(Boolean)
      .slice(0, 60);

    if (!ids.length) { toast(t('settings.noModels')); return; }
    box.innerHTML = ids.map(function (id) {
      return '<button type="button" data-model="' + esc(id) + '">' + esc(id) + '</button>';
    }).join('');
    box.hidden = false;
    $$('#modelChips button').forEach(function (b) {
      b.onclick = function () { $('#cfgModel').value = b.dataset.model; };
    });
  } catch (err) {
    toast(describeFetchError(err));
  } finally {
    btn.disabled = false;
  }
}

/* ================================================================== *
 * 15. Page chrome — language menu and share
 * ================================================================== */

/**
 * Mark the current page in the language menu and copy its own label onto
 * the button. Each `<li>` carries the language's endonym in `data-full` and
 * a short code in `data-code`, so the button reads "Español / ES" without
 * the script needing a second copy of the language table.
 *
 * @returns {void}
 */
function markLang() {
  const curFile = location.pathname.split('/').pop() || 'index.html';
  const langFull = $('#langFull'), langCode = $('#langCode');

  $$('#langMenu li').forEach(function (li) {
    const on = li.dataset.value === curFile;
    li.setAttribute('aria-selected', on ? 'true' : 'false');
    if (on && langFull && langCode) {
      langFull.textContent = li.dataset.full || '';
      langCode.textContent = li.dataset.code || '';
    }
  });
}

/**
 * Share the page: the native sheet where available, otherwise the clipboard.
 *
 * Aborting the share sheet throws, and that is not an error worth reporting.
 *
 * @returns {Promise<void>}
 */
async function sharePage() {
  const data = { title: document.title, url: location.href };
  try {
    if (navigator.share) await navigator.share(data);
    else {
      await navigator.clipboard.writeText(location.href);
      toast(t('nav.copied'));
    }
  } catch (e) { /* dismissed */ }
}

/**
 * Wire the header language selector: toggle the menu, follow a choice,
 * and close on outside click or Escape.
 *
 * @returns {void}
 */
function wireLang() {
  const btn = $('#langBtn'), menu = $('#langMenu');
  if (!btn || !menu) return;

  markLang();

  btn.addEventListener('click', function (ev) {
    ev.stopPropagation();
    const open = menu.hidden;
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });

  $$('#langMenu li').forEach(function (li) {
    li.addEventListener('click', function () { location.href = li.dataset.value; });
  });

  document.addEventListener('click', function (ev) {
    if (menu.hidden) return;
    if (btn.contains(ev.target) || menu.contains(ev.target)) return;
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  });

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !menu.hidden) {
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    }
  });
}

/* ================================================================== *
 * 16. Wiring and boot
 * ================================================================== */

/**
 * Attach every listener. Called once, after the static translation pass so
 * that labels created here are already in the right language.
 *
 * @returns {void}
 */
function wire() {
  $('#connectBtn').onclick = openSettings;
  $('#settingsBtn').onclick = openSettings;
  $('#aiSettingsBtn').onclick = openSettings;
  $('#statusPill').onclick = openSettings;
  $('#rulesBtn').onclick = openRules;
  $('#newBtn').onclick = resetToStart;
  $('#undoBtn').onclick = undo;

  // One delegated listener on the board rather than 63 on the squares.
  $('#board').addEventListener('click', function (ev) {
    const cell = ev.target.closest ? ev.target.closest('.cell') : null;
    if (!cell || !$('#board').contains(cell)) return;
    attempt(Number(cell.dataset.i));
  });

  $$('[data-close-settings]').forEach(function (b) { b.onclick = closeSettings; });
  $$('[data-close-rules]').forEach(function (b) { b.onclick = closeRules; });
  $$('[data-close-end]').forEach(function (b) { b.onclick = function () { $('#endDialog').hidden = true; }; });

  $('#settingsForm').addEventListener('submit', function (ev) { ev.preventDefault(); saveSettings(); });

  $('#toggleKey').onclick = function () {
    const k = $('#cfgKey');
    k.type = k.type === 'password' ? 'text' : 'password';
    $('#toggleKey').textContent = k.type === 'password' ? t('settings.show') : t('settings.hide');
  };
  $('#cfgTemp').oninput = function () {
    $('#cfgTempVal').textContent = Number($('#cfgTemp').value).toFixed(2);
  };
  $('#cfgUrl').oninput = function () {
    $('#cfgResolved').textContent = resolveEndpoint($('#cfgUrl').value) || '—';
  };
  $('#testConn').onclick = testConnection;
  $('#fetchModels').onclick = fetchModels;

  $$('.startBtns [data-side]').forEach(function (b) {
    b.onclick = function () { startGame(b.dataset.side); };
  });

  $('#endClose').onclick = function () { $('#endDialog').hidden = true; };
  $('#endNew').onclick = function () { $('#endDialog').hidden = true; resetToStart(); };

  /* ---------- Contact dialog ---------- */
  const contactSheet = $('#contactSheet');
  const contactForm = $('#contactForm');
  const contactStatus = $('#contactStatus');
  const cfSend = $('#cfSend');

  /** Hide the contact dialog. */
  function closeContact() { if (contactSheet) contactSheet.hidden = true; }

  $$('[data-contact-open]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (!contactSheet) return;
      contactStatus.hidden = true;
      contactStatus.textContent = '';
      contactStatus.className = 'cStatus';
      contactSheet.hidden = false;
      const n = $('#cfName');
      if (n) n.focus();
    });
  });
  $$('[data-close-contact]').forEach(function (el) { el.addEventListener('click', closeContact); });

  if (contactForm) contactForm.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    if (cfSend.disabled) return;
    /**
     * Show a message inside the contact form.
     * @param {string} msg - message text
     * @param {boolean} ok - true for success styling, false for error
     */
    function status(msg, ok) {
      contactStatus.hidden = false;
      contactStatus.textContent = msg;
      contactStatus.className = 'cStatus ' + (ok ? 'ok' : 'err');
    }
    const name = $('#cfName').value.trim();
    const email = $('#cfEmail').value.trim();
    const message = $('#cfMessage').value.trim();
    if (!name) { status(t('contact.errName'), false); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { status(t('contact.errEmail'), false); return; }
    if (message.length < 10) { status(t('contact.errMessage'), false); return; }
    cfSend.disabled = true;
    const sendLabel = cfSend.querySelector('span');
    const oldLabel = sendLabel ? sendLabel.textContent : '';
    if (sendLabel) sendLabel.textContent = t('contact.sending');
    try {
      const body = new URLSearchParams({
        name: name, email: email, message: message,
        website: contactForm.querySelector('[name="website"]').value || ''
      });
      const res = await fetch('https://jctansg.alwaysdata.net/contact/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: body
      });
      const data = await res.json().catch(function () { return {}; });
      if (res.ok && data.ok) {
        contactForm.reset();
        status(t('contact.success'), true);
        setTimeout(closeContact, 2200);
      } else {
        status(t('contact.error'), false);
      }
    } catch (e) {
      status(t('contact.error'), false);
    } finally {
      cfSend.disabled = false;
      if (sendLabel) sendLabel.textContent = oldLabel;
    }
  });

  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape') return;
    if (!$('#settingsSheet').hidden) { closeSettings(); return; }
    if (!$('#rulesSheet').hidden) { closeRules(); return; }
    if (contactSheet && !contactSheet.hidden) { closeContact(); return; }
    if (!$('#endDialog').hidden) $('#endDialog').hidden = true;
  });

  const shareBtn = $('#shareBtn');
  if (shareBtn) shareBtn.onclick = sharePage;
  const footShare = $('#footShare');
  if (footShare) footShare.onclick = sharePage;

  wireLang();
}

/* Boot: translate the static markup first, then build the dynamic parts. */
applyStaticI18n();
loadCfg();
renderLegends();
syncAiLabels();
wire();
render();
resetToStart();
