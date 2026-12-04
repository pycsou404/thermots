'use strict';
/* Thermots — jeu de mots sémantique (solo).
   Données préparées par tools/build.py :
     data/words.txt     dictionnaire jouable (ordre de fréquence décroissante)
     data/vectors.bin   vecteurs des mots compressés (int8 + échelle par mot)
     data/secrets.json  mots secrets (index masqué), tags, nature, thèmes
   Les températures sont calculées dans le navigateur au début de chaque partie. */

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, d = 2) => n.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
const KEY = 0x5A5A5A5A;
const LAUNCH = Date.UTC(2026, 10, 1); // Mot du jour n°1 = 1er novembre 2026
const COMMON_LIMIT = 30000;           // mots « courants » utilisables comme indices

/* ---------- Stockage local ---------- */
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem('brulant:' + k)); return v ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem('brulant:' + k, JSON.stringify(v)); },
};
const settings = Object.assign({ theme: null, fs: 16, sound: true, vibrate: true, sort: 'temp' }, store.get('settings', {}));
const saveSettings = () => store.set('settings', settings);

/* ---------- Aléatoire ---------- */
function mulberry32(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function shuffle(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const pickOne = arr => arr[Math.floor(Math.random() * arr.length)];

/* ---------- Données ---------- */
let WORDS = [], WIDX = new Map(), FOLD = new Map(), SECRETS = [];
const fold = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

let VEC = null, SCALE = null, DIM = 0;

// Téléchargement avec progression (vectors.bin fait ≈ 16 Mo)
async function fetchBuffer(url, onProgress) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url);
  // Content-Length peut être la taille compressée (GitHub Pages) : on ne s'en sert que pour la progression
  const total = Number(r.headers.get('Content-Length')) || 0;
  if (!r.body || !total) return r.arrayBuffer();
  const reader = r.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress && onProgress(Math.min(got / total, 0.99));
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out.buffer;
}

async function loadData() {
  const progress = p => { const el = $('#load-pct'); if (el) el.textContent = Math.round(p * 100) + ' %'; };
  const [txt, js, vec] = await Promise.all([
    fetch('data/words.txt').then(r => { if (!r.ok) throw new Error('words'); return r.text(); }),
    fetch('data/secrets.json').then(r => { if (!r.ok) throw new Error('secrets'); return r.json(); }),
    fetchBuffer('data/vectors.bin', progress),
  ]);
  WORDS = txt.split('\n');
  WORDS.forEach((w, i) => {
    WIDX.set(w, i);
    const f = fold(w);
    if (!FOLD.has(f)) FOLD.set(f, i); // le plus fréquent l'emporte
  });
  const dv = new DataView(vec);
  const n = dv.getUint32(0, true);
  DIM = dv.getUint32(4, true);
  SCALE = new Float32Array(vec, 8, n);
  VEC = new Int8Array(vec, 8 + 4 * n, n * DIM);
  SECRETS = js.secrets.map(m => ({ ...m, i: (m.i ^ KEY) >>> 0 }));
  THEMES = Object.fromEntries((js.themes || []).map(t => [t.k, t.label]));
}

// Similarité de chaque mot du dictionnaire avec le mot idx, en Int16 (cosinus × 10000)
function computeSims(idx) {
  const n = SCALE.length, sims = new Int16Array(n);
  const q = new Float32Array(DIM);
  for (let d = 0; d < DIM; d++) q[d] = VEC[idx * DIM + d];
  const s0 = SCALE[idx] * 10000;
  for (let i = 0, b = 0; i < n; i++, b += DIM) {
    let acc = 0;
    for (let d = 0; d < DIM; d++) acc += VEC[b + d] * q[d];
    sims[i] = Math.round(acc * SCALE[i] * s0);
  }
  return sims;
}

const secretCache = new Map();
async function loadSecret(meta) {
  if (secretCache.has(meta.i)) return secretCache.get(meta.i);
  const idx = meta.i;
  const sims = computeSims(idx);
  const all = new Uint32Array(sims.length);
  for (let i = 0; i < all.length; i++) all[i] = i;
  all.sort((a, b) => sims[b] - sims[a]);
  const order = [];
  for (let i = 0; i < all.length && order.length < 1000; i++) if (all[i] !== idx) order.push(all[i]);
  const rank = new Map(order.map((w, r) => [w, r + 1]));
  const sec = { meta, idx, word: WORDS[idx], sims, order, rank };
  secretCache.set(meta.i, sec);
  if (secretCache.size > 30) secretCache.delete(secretCache.keys().next().value);
  return sec;
}

let BANNED = new Set(); // mots retirés par l'admin (reçus du serveur)
const pool = tag => { const p = SECRETS.filter(s => s.t.includes(tag)); const ok = p.filter(s => !BANNED.has(s.i)); return ok.length ? ok : p; };
function pickSecret(tag) {
  const recent = store.get('recent', []);
  const p = pool(tag);
  const fresh = p.filter(s => !recent.includes(s.i));
  const m = pickOne(fresh.length ? fresh : p);
  store.set('recent', [m.i, ...recent].slice(0, 300));
  return m;
}

/* ---------- Mot du jour ---------- */
function todayNum() {
  const d = new Date();
  return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - LAUNCH) / 864e5) + 1;
}
let DAILY_ORDER = null;
function dailyMeta(n) {
  if (!DAILY_ORDER) {
    // Mot du jour : uniquement les mots choisis à la main (tag main)
    const base = SECRETS.filter(s => s.t.includes('main'));
    DAILY_ORDER = shuffle(base, mulberry32(20261101));
  }
  return DAILY_ORDER[(n - 1) % DAILY_ORDER.length];
}
const dayDate = n => new Date(LAUNCH + (n - 1) * 864e5).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/* ---------- Températures et zones (GDD §2) ---------- */
const ZONES = {
  glacial: { label: 'Glacial', emo: '🧊', sq: '🟦' },
  froid:   { label: 'Froid',   emo: '❄️', sq: '🟦' },
  tiede:   { label: 'Tiède',   emo: '🌤️', sq: '🟨' },
  chaud:   { label: 'Chaud',   emo: '🔥', sq: '🟧' },
  brulant: { label: 'Brûlant', emo: '🌋', sq: '🟥' },
  trouve:  { label: 'Trouvé !', emo: '🎉', sq: '🟩' },
};
const ZONE_RANK = { glacial: 0, froid: 1, tiede: 2, chaud: 3, brulant: 4, trouve: 5 };

function evaluate(sec, i) {
  if (i === sec.idx) return { temp: 100, rank: 0, zone: 'trouve' };
  const temp = sec.sims[i] / 100;
  const rank = sec.rank.get(i) || null;
  let zone;
  if (rank) zone = rank < 100 ? 'brulant' : rank < 500 ? 'chaud' : 'tiede';
  else zone = temp >= 0 ? 'froid' : 'glacial';
  return { temp, rank, zone };
}

/* ---------- Modes ---------- */
const MODES = {
  daily:   { name: 'Mot du jour',      icon: '', desc: 'Le même mot pour tout le monde, change à minuit.' },
  libre:   { name: 'Libre',            icon: '', desc: 'Mot aléatoire, indices à volonté, abandon possible.' },
  dix:     { name: '10 mots',          icon: '', desc: '10 propositions, pas une de plus.' },
  chrono:  { name: 'Contre-la-montre', icon: '', desc: '3 minutes, un max de mots. +20 s par mot trouvé.' },
  theme:   { name: 'Thème',            icon: '', desc: 'Le mot secret appartient à un thème annoncé.' },
  inverse: { name: 'Défi inversé',     icon: '', desc: 'On te donne le mot : trouve 5 mots entre 40 et 60 °C.' },
};
let THEMES = {}; // rempli depuis secrets.json (clé → libellé)
const weeklyTheme = () => { const k = Object.keys(THEMES); return k[Math.floor(todayNum() / 7) % k.length]; };
const CHRONO_TIME = 180, CHRONO_BONUS = 20, CHRONO_HINT = 15, CHRONO_SKIP = 20, COMBO_WINDOW = 30;

/* ---------- État de partie ---------- */
let G = null;
let timerId = null;

function newState(mode, opts = {}) {
  return {
    mode, opts, sec: null, guesses: [], count: 0, hints: [], start: Date.now(),
    over: false, won: false, lastIdx: null, top100: false,
    // contre-la-montre
    deadline: 0, found: [], lastFoundAt: 0, combo: 0, wordHint: false, nextSec: null,
    // défi inversé
    targets: [],
  };
}

async function startGame(mode, opts = {}) {
  stopTimer();
  G = newState(mode, opts);
  showView('game');
  setHeat(0);
  $('#g-msg').textContent = 'Chargement du mot secret…';
  $('#g-msg').className = 'g-msg';
  let meta;
  if (mode === 'daily') meta = dailyMeta(opts.day);
  else if (mode === 'libre') meta = pickSecret(opts.level === 'difficile' ? 'difficile' : 'courant');
  else if (mode === 'theme') meta = pickSecret('theme:' + opts.theme);
  else meta = pickSecret('courant');
  try {
    G.sec = await loadSecret(meta);
  } catch (e) {
    $('#g-msg').textContent = 'Impossible de charger le mot secret. Vérifie que le jeu est servi par un serveur web.';
    return;
  }
  if (mode === 'daily') restoreDaily();
  if (mode === 'chrono') {
    G.deadline = Date.now() + CHRONO_TIME * 1000;
    G.nextSec = loadSecret(pickSecret('courant'));
    startTimer();
  }
  $('#g-msg').textContent = '';
  renderGame();
  if (G.over) openEnd(); else focusInput();
}

/* ---------- Saisie ---------- */
function normalize(raw) {
  return raw.trim().toLowerCase()
    .replace(/[’`]/g, "'").replace(/œ/g, 'oe').replace(/æ/g, 'ae')
    .replace(/\s+/g, '-');
}
function lookup(w) {
  if (WIDX.has(w)) return WIDX.get(w);
  const f = FOLD.get(fold(w));
  return f === undefined ? null : f;
}
const commonPrefix = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
const tooClose = (sec, w) => w !== sec.word && commonPrefix(fold(w), fold(sec.word)) >= Math.min(5, sec.word.length);

function submitGuess(raw) {
  if (!G || !G.sec || G.over) return;
  const w = normalize(raw);
  if (!w) return;
  const i = lookup(w);
  const input = $('#g-input');
  if (i === null) {
    msg(`« ${raw.trim()} » : mot inconnu, coup non compté.`, true);
    shake(input);
    return;
  }
  const dup = G.guesses.find(g => g.idx === i);
  if (dup) {
    msg(`« ${dup.word} » déjà proposé.`);
    input.value = '';
    flashRow(i);
    return;
  }
  if (G.mode === 'inverse') {
    if (i === G.sec.idx) { msg('C\'est le mot secret lui-même : interdit ici !', true); shake(input); return; }
    if (tooClose(G.sec, WORDS[i])) { msg(`« ${WORDS[i]} » a la même racine que le mot secret : refusé.`, true); shake(input); return; }
  }
  input.value = '';
  msg(i !== WIDX.get(w) ? `Compris comme « ${WORDS[i]} ».` : '');
  addGuess(i, false);
}

function addGuess(i, isHint) {
  const ev = evaluate(G.sec, i);
  if (!isHint) G.count++;
  const g = { idx: i, word: WORDS[i], n: isHint ? null : G.count, hint: isHint, at: Date.now() - G.start, ...ev };
  G.guesses.push(g);
  G.lastIdx = i;
  if (!isHint) feedback(g);

  if (G.mode === 'inverse' && !isHint && g.temp >= 40 && g.temp <= 60) {
    g.target = true;
    G.targets.push(g);
    toast(`Cible ${G.targets.length}/5 : ${g.word}`);
  }
  if (G.mode === 'daily') saveDaily();

  if (g.zone === 'trouve' && G.mode !== 'inverse') {
    if (G.mode === 'chrono') return chronoFound(g);
    renderGame(true);
    return finish(true);
  }
  if (G.mode === 'inverse' && G.targets.length >= 5) { renderGame(true); return finish(true); }
  if (G.mode === 'dix' && G.count >= 10) { renderGame(true); return finish(false); }
  renderGame(true);
}

/* ---------- Indices (GDD §2) ---------- */
function hintsAllowed() {
  if (!G || G.over) return false;
  switch (G.mode) {
    case 'daily': return G.count >= 50;
    case 'libre': case 'theme': return true;
    case 'chrono': return !G.wordHint;
    default: return false;
  }
}
function useHint(type) {
  if (!hintsAllowed()) return;
  const sec = G.sec;
  if (type === 'voisin') {
    const guessed = new Set(G.guesses.map(g => g.idx));
    const cands = sec.order.slice(15, 100).filter(i => !guessed.has(i) && i < COMMON_LIMIT && !tooClose(sec, WORDS[i]));
    const fallback = sec.order.slice(0, 100).filter(i => !guessed.has(i));
    const pick = cands.length ? pickOne(cands) : fallback.length ? pickOne(fallback) : null;
    if (pick === null) return toast('Plus de voisins à révéler.');
    G.hints.push('voisin');
    addGuess(pick, true);
    toast(`Mot voisin : ${WORDS[pick]}`);
  } else if (type === 'cat') {
    if (G.hints.includes('cat')) return;
    G.hints.push('cat');
  } else if (type === 'lettre') {
    if (G.hints.includes('lettre')) return;
    G.hints.push('lettre');
  }
  if (G.mode === 'chrono') { G.wordHint = true; G.deadline -= CHRONO_HINT * 1000; toast(`−${CHRONO_HINT} s`); }
  if (G.mode === 'daily') saveDaily();
  renderGame();
}
const RANK_TIERS = [ // identique à server/accounts.py (TIERS)
  { n: 'Iron', k: 'iron', min: 0, div: true }, { n: 'Bronze', k: 'bronze', min: 600, div: true },
  { n: 'Silver', k: 'silver', min: 800, div: true }, { n: 'Gold', k: 'gold', min: 1000, div: true },
  { n: 'Platinum', k: 'platinum', min: 1200, div: true }, { n: 'Emerald', k: 'emerald', min: 1400, div: true },
  { n: 'Diamond', k: 'diamond', min: 1600, div: true }, { n: 'Master', k: 'master', min: 1800, div: false },
  { n: 'Grandmaster', k: 'grandmaster', min: 2000, div: false }, { n: 'Challenger', k: 'challenger', min: 2200, div: false },
];
const POS_LABEL = { nom: 'un nom', verbe: 'un verbe (à l\'infinitif)', adjectif: 'un adjectif' };

/* ---------- Contre-la-montre ---------- */
function startTimer() {
  stopTimer();
  timerId = setInterval(() => {
    if (!G || G.mode !== 'chrono' || G.over) return stopTimer();
    if (G.deadline - Date.now() <= 0) { finish(false); return; }
    renderCounter();
  }, 250);
}
function stopTimer() { if (timerId) clearInterval(timerId); timerId = null; }

async function chronoFound(g) {
  const now = Date.now();
  const combo = G.lastFoundAt && now - G.lastFoundAt < COMBO_WINDOW * 1000;
  G.combo = combo ? G.combo + 1 : 0;
  G.lastFoundAt = now;
  G.found.push({ word: g.word, coups: G.count, hints: G.wordHint });
  G.deadline += (CHRONO_BONUS + (combo ? 10 : 0)) * 1000;
  toast(combo ? `COMBO ×${G.combo + 1} ! « ${g.word} » +${CHRONO_BONUS + 10} s` : `« ${g.word} » trouvé ! +${CHRONO_BONUS} s`);
  vibrate([40, 40, 80]);
  await nextChronoWord();
}
async function chronoSkip() {
  if (!G || G.mode !== 'chrono' || G.over) return;
  G.deadline -= CHRONO_SKIP * 1000;
  G.combo = 0; G.lastFoundAt = 0;
  toast(`Le mot était « ${G.sec.word} » (−${CHRONO_SKIP} s)`);
  await nextChronoWord();
}
async function nextChronoWord() {
  $('#g-input').disabled = true;
  G.sec = await G.nextSec;
  G.nextSec = loadSecret(pickSecret('courant'));
  G.guesses = []; G.count = 0; G.hints = []; G.wordHint = false; G.lastIdx = null; G.top100 = false;
  G.wordStart = Date.now();
  setHeat(0);
  $('#g-input').disabled = false;
  renderGame();
  focusInput();
}

/* ---------- Persistance du Mot du jour ---------- */
function saveDaily() {
  const prog = store.get('daily', {});
  prog[G.opts.day] = {
    g: G.guesses.map(g => [g.idx, g.hint ? 1 : 0, g.at]),
    h: G.hints, won: G.won, score: G.score ?? null, t: G.endTime ?? null,
  };
  store.set('daily', prog);
}
function restoreDaily() {
  const p = store.get('daily', {})[G.opts.day];
  if (!p) return;
  G.hints = p.h || [];
  for (const [idx, h, at] of p.g) {
    const ev = evaluate(G.sec, idx);
    if (!h) G.count++;
    G.guesses.push({ idx, word: WORDS[idx], n: h ? null : G.count, hint: !!h, at, ...ev });
  }
  G.lastIdx = G.guesses.length ? G.guesses[G.guesses.length - 1].idx : null;
  if (p.won) { G.over = true; G.won = true; G.score = p.score; G.endTime = p.t; }
  G.top100 = G.guesses.some(g => g.rank && g.rank < 100);
}

/* ---------- Fin de partie ---------- */
function computeScore(won) {
  const best = bestGuess();
  switch (G.mode) {
    case 'dix': return won ? 1000 - 10 * (G.count - 1) : Math.max(0, Math.round(best ? best.temp : 0));
    case 'chrono': return G.found.length;
    case 'inverse': return Math.max(0, 1000 - 20 * (G.count - 5));
    default: return won ? Math.max(0, 1000 - 10 * (G.count - 1) - 100 * G.hints.length) : 0;
  }
}
function finish(won) {
  if (G.over) return;
  G.over = true; G.won = won;
  G.endTime = Date.now() - G.start;
  stopTimer();
  G.score = computeScore(won);
  if (won && G.mode !== 'chrono') { setHeat(1); vibrate([60, 40, 60, 40, 120]); playWin(); }
  recordStats();
  if (G.mode === 'daily') saveDaily();
  if (window.onSoloEnd) window.onSoloEnd(G); // statistiques du compte (account.js)
  renderGame();
  setTimeout(openEnd, won ? 900 : 300);
}
function giveUp() {
  if (!G || G.over) return;
  if (!confirm('Abandonner et voir le mot secret ?')) return;
  G.gaveUp = true;
  finish(false);
}

function recordStats() {
  const st = store.get('stats', { modes: {}, streak: { cur: 0, best: 0, last: 0, jokers: 0 } });
  const m = st.modes[G.mode] || (st.modes[G.mode] = { played: 0, won: 0, guesses: 0, best: 0 });
  m.played++;
  if (G.won || G.mode === 'chrono') {
    if (G.won) m.won++;
    m.guesses += G.count;
    m.best = Math.max(m.best, G.score);
  }
  if (G.mode === 'daily' && G.won && G.opts.day === todayNum()) {
    const s = st.streak, d = G.opts.day;
    if (s.last === d - 1) s.cur++;
    else if (s.last === d - 2 && s.jokers > 0) { s.jokers--; s.cur++; toast('Joker de série utilisé !'); }
    else if (s.last !== d) s.cur = 1;
    if (s.last !== d && s.cur > 0 && s.cur % 7 === 0) s.jokers = Math.min(3, s.jokers + 1);
    s.best = Math.max(s.best, s.cur);
    s.last = d;
  }
  store.set('stats', st);
}

function bestGuess() {
  let b = null;
  for (const g of G.guesses) if (!b || g.temp > b.temp) b = g;
  return b;
}

/* ---------- Rendu ---------- */
// Navigation : pile des écrans visités, pour le bouton « Retour »
const NAV = { cur: 'loading', stack: [], skip: false };
const OPENERS = { home: () => goHome() }; // écran -> fonction qui le réaffiche (complété par multi.js et account.js)
function showView(name) {
  if (name !== NAV.cur) {
    if (!NAV.skip && NAV.cur !== 'loading') { NAV.stack.push(NAV.cur); if (NAV.stack.length > 30) NAV.stack.shift(); }
    NAV.cur = name;
  }
  NAV.skip = false;
  if (name === 'home') NAV.stack = [];
  for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== 'view-' + name;
  $('#backbar').hidden = name === 'home' || name === 'loading';
  if (name !== 'game') { stopTimer(); setHeat(0); }
}
function goBack() {
  const cur = NAV.cur;
  if (cur === 'game' && G && !G.over && G.mode === 'chrono' && !confirm('Quitter la partie en cours ?')) return;
  if ((cur === 'lobby' || cur === 'mgame') && window.backFromRoom) return window.backFromRoom();
  while (NAV.stack.length) {
    const v = NAV.stack.pop();
    if (v !== cur && OPENERS[v]) { NAV.skip = true; return OPENERS[v](); }
  }
  goHome();
}
function msg(text, warn = false) { const m = $('#g-msg'); m.textContent = text; m.className = 'g-msg' + (warn ? ' warn' : ''); }
function shake(el) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }
function focusInput() { const i = $('#g-input'); if (!i.disabled) i.focus({ preventScroll: true }); }
let toastT;
function toast(text) {
  const t = $('#toast'); t.textContent = text; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200);
}
function setHeat(h) { document.documentElement.style.setProperty('--heat', Math.max(0, Math.min(1, h)).toFixed(3)); }
function updateHeat() {
  const b = bestGuess();
  if (!b) return setHeat(0);
  if (b.zone === 'trouve') return setHeat(1);
  const byRank = b.rank ? 0.35 + 0.6 * (1 - b.rank / 1000) : 0;
  setHeat(Math.max(byRank, b.temp / 70 * 0.4));
}

function proxCell(g) {
  const z = ZONES[g.zone];
  let gauge = '';
  if (g.zone === 'trouve') gauge = `<span class="rank">#0</span><span class="gauge"><i style="width:100%"></i></span>`;
  else if (g.rank) gauge = `<span class="rank">#${g.rank}</span><span class="gauge"><i style="width:${((1001 - g.rank) / 10).toFixed(1)}%"></i></span>`;
  return `<span class="prox"><span class="sw" aria-hidden="true"></span><span class="lab">${z.label}</span>${gauge}</span>`;
}
function rowHtml(g, isLast) {
  const cls = [`z-${g.zone}`, isLast ? 'is-last' : '', g.hint ? 'hint-row' : '', g.target ? 'target-row' : ''].join(' ');
  return `<tr class="${cls}" data-idx="${g.idx}"><td class="n">${g.hint ? '–' : g.n}</td><td class="w">${esc(g.word)}</td>`
    + `<td class="t"><span>${fmt(g.temp)}</span></td><td class="r">${proxCell(g)}</td></tr>`;
}

function renderGame(animateLast = false) {
  if (!G) return;
  const m = MODES[G.mode];
  let title = m.name, sub = '';
  if (G.mode === 'daily') { title = `Mot du jour #${G.opts.day}`; sub = dayDate(G.opts.day) + (G.opts.day !== todayNum() ? ' · archive' : ''); }
  else if (G.mode === 'libre') sub = G.opts.level === 'difficile' ? 'Mots rares' : 'Mots courants';
  else if (G.mode === 'theme') sub = 'Thème : ' + THEMES[G.opts.theme];
  else if (G.mode === 'chrono') sub = `${G.found.length} mot${G.found.length > 1 ? 's' : ''} trouvé${G.found.length > 1 ? 's' : ''}`;
  else if (G.mode === 'dix') sub = 'Chaque coup compte';
  else if (G.mode === 'inverse') sub = 'Trouve 5 mots entre 40 et 60 °C';
  $('#g-title').textContent = title;
  $('#g-sub').textContent = sub;
  renderCounter();

  // Bandeau (défi inversé)
  const banner = $('#g-banner');
  if (G.mode === 'inverse') {
    banner.hidden = false;
    const slots = Array.from({ length: 5 }, (_, k) => {
      const t = G.targets[k];
      return t ? `<span class="slot ok">${esc(t.word)} · ${fmt(t.temp, 1)}°</span>` : `<span class="slot">?</span>`;
    }).join('');
    banner.innerHTML = `<div class="muted">Le mot secret est</div><div class="secret-word">${esc(G.sec.word)}</div><div class="slots">${slots}</div>`;
  } else banner.hidden = true;

  // Dernier coup
  const last = G.guesses.find(g => g.idx === G.lastIdx);
  const lastBox = $('#g-last');
  if (last) {
    const z = ZONES[last.zone];
    const rankTxt = last.zone === 'trouve' ? 'Mot secret !' : last.rank ? `${last.rank}<sup>e</sup> mot le plus proche` : 'hors des 1 000 plus proches';
    lastBox.innerHTML = `<div class="last-card z-${last.zone} ${animateLast ? 'anim-' + last.zone : ''}">`
      + `<div class="lw">${esc(last.word)}${last.hint ? ' ' : ''}</div><div class="lt">${fmt(last.temp)} °C</div>`
      + `<div class="lz"><span class="sw" aria-hidden="true"></span><span>${z.label}</span><span>·</span><span>${rankTxt}</span>`
      + (last.rank ? `<span class="gauge"><i style="width:${((1001 - last.rank) / 10).toFixed(1)}%"></i></span>` : '')
      + `</div></div>`;
  } else lastBox.innerHTML = '';

  // Outils
  const tools = [];
  const allowed = hintsAllowed();
  const hintModes = ['daily', 'libre', 'theme', 'chrono'];
  if (hintModes.includes(G.mode) && !G.over) {
    const lockTxt = G.mode === 'daily' && !allowed ? ` title="Indices disponibles après 50 coups (${G.count}/50)"` : '';
    const cost = G.mode === 'chrono' ? ` (−${CHRONO_HINT} s)` : '';
    tools.push(`<button class="btn btn-small" data-hint="voisin" ${allowed ? '' : 'disabled'}${lockTxt}>Mot voisin${cost}</button>`);
    tools.push(`<button class="btn btn-small" data-hint="cat" ${allowed && !G.hints.includes('cat') ? '' : 'disabled'}${lockTxt}>Catégorie</button>`);
    tools.push(`<button class="btn btn-small" data-hint="lettre" ${allowed && !G.hints.includes('lettre') ? '' : 'disabled'}${lockTxt}>1re lettre</button>`);
  }
  tools.push('<span class="spacer"></span>');
  tools.push(`<button class="btn btn-small" data-act="sort" aria-label="Changer le tri">${settings.sort === 'temp' ? 'Tri : température' : 'Tri : chronologique'}</button>`);
  if (G.mode === 'libre' && !G.over) tools.push('<button class="btn btn-small" data-act="giveup">Abandonner</button>');
  if (G.mode === 'chrono' && !G.over) tools.push(`<button class="btn btn-small" data-act="skip">Passer (−${CHRONO_SKIP} s)</button>`);
  if (G.over) tools.push('<button class="btn btn-small btn-primary" data-act="result">Voir le résultat</button>');
  $('#g-tools').innerHTML = tools.join('');

  // Indices révélés
  const hl = [];
  if (G.mode === 'daily' && !allowed && !G.over) hl.push(`<div class="hint-line muted">Indices débloqués après 50 coups (${G.count}/50).</div>`);
  if (G.hints.includes('cat')) hl.push(`<div class="hint-line">C'est ${POS_LABEL[G.sec.meta.p] || 'un nom'}.</div>`);
  if (G.hints.includes('lettre')) hl.push(`<div class="hint-line">Il commence par « ${esc(G.sec.word[0].toUpperCase())} » et fait ${G.sec.word.length} lettres.</div>`);
  if (G.hints.length) hl.push(`<div class="hint-line muted">${G.hints.length} indice${G.hints.length > 1 ? 's' : ''} utilisé${G.hints.length > 1 ? 's' : ''}${G.mode === 'chrono' ? '' : ' (−100 points chacun)'}.</div>`);
  $('#g-hints').innerHTML = hl.join('');

  // Historique
  const list = G.guesses.slice();
  if (settings.sort === 'temp') list.sort((a, b) => b.temp - a.temp);
  else list.reverse();
  $('#g-hist tbody').innerHTML = list.map(g => rowHtml(g, g.idx === G.lastIdx)).join('');
  $('#g-hist').hidden = !list.length;
  $('#g-empty').hidden = !!list.length;
  $('#g-input').disabled = G.over;
  updateHeat();
}

function renderCounter() {
  const c = $('#g-counter');
  c.className = 'g-counter';
  if (!G) return;
  if (G.mode === 'chrono') {
    const left = Math.max(0, Math.ceil((G.deadline - Date.now()) / 1000));
    c.innerHTML = `<span class="big">${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</span><span class="small">${G.count} coup${G.count > 1 ? 's' : ''} sur ce mot</span>`;
    if (left <= 20 && !G.over) c.classList.add('danger');
  } else if (G.mode === 'dix') {
    const left = 10 - G.count;
    c.innerHTML = `<span class="big">${left}</span><span class="small">coup${left > 1 ? 's' : ''} restant${left > 1 ? 's' : ''}</span>`;
    if (left <= 3 && !G.over) c.classList.add('danger');
  } else {
    c.innerHTML = `<span class="big">${G.count}</span><span class="small">coup${G.count > 1 ? 's' : ''}</span>`;
  }
}

function flashRow(i) {
  const tr = document.querySelector(`#g-hist tr[data-idx="${i}"]`);
  if (!tr) return;
  tr.classList.remove('flash'); void tr.offsetWidth; tr.classList.add('flash');
  tr.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/* ---------- Juice : son et vibration ---------- */
let actx = null;
function tone(freq, dur = 0.12, type = 'sine', vol = 0.06, when = 0) {
  if (!settings.sound) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const t0 = actx.currentTime + when;
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(actx.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  } catch { /* audio indisponible */ }
}
function playWin() { [523, 659, 784, 1047].forEach((f, k) => tone(f, 0.25, 'triangle', 0.07, k * 0.1)); }
function vibrate(p) { if (settings.vibrate && navigator.vibrate) navigator.vibrate(p); }
function feedback(g) {
  if (g.zone === 'trouve') return;
  const t = Math.max(-20, Math.min(100, g.temp));
  tone(180 + (t + 20) * 7, 0.13, g.zone === 'brulant' ? 'triangle' : 'sine');
  if (g.rank && g.rank < 100 && !G.top100) {
    G.top100 = true;
    vibrate(120);
    if (G.mode !== 'inverse') toast('Tu es dans le top 100 !');
  }
}

/* ---------- Écran de fin ---------- */
function curveSvg(guesses) {
  const pts = guesses.filter(g => !g.hint);
  const W = 340, H = 130, P = 22;
  if (!pts.length) return '';
  const n = pts.length;
  const x = k => P + (n === 1 ? (W - 2 * P) / 2 : k * (W - 2 * P) / (n - 1));
  const y = t => H - P - (Math.max(-20, Math.min(100, t)) + 20) / 120 * (H - 2 * P);
  let best = -Infinity;
  const line = pts.map((g, k) => { best = Math.max(best, g.temp); return `${x(k).toFixed(1)},${y(best).toFixed(1)}`; }).join(' ');
  const dots = pts.map((g, k) => `<circle cx="${x(k).toFixed(1)}" cy="${y(g.temp).toFixed(1)}" r="${n > 80 ? 1.6 : 2.6}" fill="var(--${g.zone})"/>`).join('');
  const grid = [0, 50, 100].map(t => `<line x1="${P}" x2="${W - P}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)" stroke-dasharray="3 3"/><text x="2" y="${y(t) + 3}">${t}°</text>`).join('');
  return `<svg class="curve" viewBox="0 0 ${W} ${H}" role="img" aria-label="Courbe de température au fil des coups">${grid}`
    + `<polyline points="${line}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>${dots}`
    + `<text x="${W - P}" y="${H - 6}" text-anchor="end">${n} coup${n > 1 ? 's' : ''}</text></svg>`;
}
function progressSquares(guesses) {
  const pts = guesses.filter(g => !g.hint);
  if (!pts.length) return '';
  const buckets = Math.min(10, pts.length), out = [];
  let best = 'glacial';
  for (let b = 0; b < buckets; b++) {
    const slice = pts.slice(Math.floor(b * pts.length / buckets), Math.floor((b + 1) * pts.length / buckets));
    for (const g of slice) if (ZONE_RANK[g.zone] > ZONE_RANK[best]) best = g.zone;
    out.push(ZONES[best].sq);
  }
  return out.join('');
}
function shareText() {
  const sq = progressSquares(G.chronoAll || G.guesses);
  const h = G.hints.length ? ` · ${G.hints.length} indice${G.hints.length > 1 ? 's' : ''}` : '';
  switch (G.mode) {
    case 'daily': return `Thermots n°${G.opts.day}\n${G.won ? `Trouvé en ${G.count} coups${h}` : `Pas encore trouvé après ${G.count} coups`}\n${sq}`;
    case 'dix': return `Thermots · 10 mots \n${G.won ? `Trouvé en ${G.count}/10 !` : `Raté… meilleure température : ${fmt(bestGuess()?.temp ?? 0, 1)} °C`}\n${sq}`;
    case 'chrono': return `Thermots · Contre-la-montre \n${G.found.length} mot${G.found.length > 1 ? 's' : ''} trouvé${G.found.length > 1 ? 's' : ''} en 3 minutes`;
    case 'inverse': return `Thermots · Défi inversé \n5 cibles en ${G.count} coups`;
    case 'theme': return `Thermots · Thème ${THEMES[G.opts.theme]}\n${G.won ? `Trouvé en ${G.count} coups${h}` : 'Abandonné'}\n${sq}`;
    default: return `Thermots · Libre \n${G.won ? `Trouvé en ${G.count} coups${h}` : 'Abandonné'}\n${sq}`;
  }
}
const fmtTime = ms => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function openEnd() {
  if (!G || !G.over) return;
  const sec = G.sec;
  let head = '', stats = '', extra = '';
  if (G.mode === 'chrono') {
    head = `<h2>Temps écoulé !</h2><p class="muted">Le dernier mot était « ${esc(sec.word)} ».</p>`;
    stats = `<div class="stat"><b>${G.found.length}</b><span>mots trouvés</span></div>`
      + `<div class="stat"><b>${G.found.reduce((a, f) => a + f.coups, 0)}</b><span>coups au total</span></div>`;
    extra = G.found.length ? `<h3>Mots trouvés</h3><ul class="top-list">${G.found.map(f => `<li>${esc(f.word)}<span>${f.coups} coups</span></li>`).join('')}</ul>` : '';
  } else if (G.mode === 'inverse') {
    head = `<h2>Défi réussi !</h2><p class="muted">Autour de</p><div class="end-word">${esc(sec.word)}</div>`;
    stats = `<div class="stat"><b>${G.count}</b><span>coups</span></div><div class="stat"><b>${G.score}</b><span>score</span></div>`;
    extra = `<h3>Tes 5 cibles</h3><ul class="top-list">${G.targets.map(t => `<li>${esc(t.word)}<span>${fmt(t.temp)} °C</span></li>`).join('')}</ul>`;
  } else {
    const best = bestGuess();
    if (G.won) head = `<h2>Trouvé !</h2><p class="muted">Le mot secret était</p><div class="end-word">${esc(sec.word)}</div>`;
    else if (G.mode === 'dix') head = `<h2>Plus de coups…</h2><p class="muted">Le mot secret était</p><div class="end-word lost">${esc(sec.word)}</div>`;
    else head = `<h2>Abandon</h2><p class="muted">Le mot secret était</p><div class="end-word lost">${esc(sec.word)}</div>`;
    stats = `<div class="stat"><b>${G.count}</b><span>coups</span></div>`
      + `<div class="stat"><b>${G.hints.length}</b><span>indices</span></div>`
      + (G.endTime ? `<div class="stat"><b>${fmtTime(G.endTime)}</b><span>durée</span></div>` : '')
      + `<div class="stat"><b>${G.mode === 'dix' && !G.won ? fmt(best ? best.temp : 0, 1) + '°' : G.score}</b><span>${G.mode === 'dix' && !G.won ? 'meilleure temp.' : 'score'}</span></div>`;
    extra = `<h3>Ta progression</h3>${curveSvg(G.guesses)}`;
  }
  if (G.mode === 'daily') {
    const s = store.get('stats', {}).streak;
    if (s && s.cur) stats += `<div class="stat"><b>${s.cur} </b><span>série</span></div>`;
  }
  const top = sec.order.slice(0, 10).map(i => `<li>${esc(WORDS[i])}<span>${fmt(sec.sims[i] / 100)}</span></li>`).join('');
  extra += `<h3>Les 10 mots les plus proches</h3><ul class="top-list">${top}</ul>`;
  const share = shareText();
  const again = G.mode === 'daily'
    ? `<button class="btn" data-end="archives">Archives</button>`
    : `<button class="btn btn-primary" data-end="again">Rejouer</button>`;
  openDialog(`${head}<div class="statrow">${stats}</div>${extra}`
    + `<h3>Partager</h3><div class="share-box">${esc(share)}</div>`
    + `<div class="dlg-actions"><button class="btn btn-primary" data-end="share">Copier le résultat</button>${again}<button class="btn" data-end="home">Accueil</button></div>`,
    dlg => dlg.addEventListener('click', e => {
      const b = e.target.closest('[data-end]');
      if (!b) return;
      const a = b.dataset.end;
      if (a === 'share') copy(share);
      else if (a === 'again') { closeDialog(); startGame(G.mode, G.opts); }
      else if (a === 'archives') openArchives();
      else if (a === 'home') { closeDialog(); goHome(); }
    }));
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Résultat copié !'); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.append(ta); ta.select();
    try { document.execCommand('copy'); toast('Résultat copié !'); } catch { toast('Copie impossible'); }
    ta.remove();
  }
}

/* ---------- Dialogues ---------- */
const dlg = $('#dlg');
let dlgCleanup = null;
function openDialog(html, bind) {
  closeDialog();
  const body = $('#dlg-body');
  const fresh = body.cloneNode(false); // retire les anciens écouteurs
  body.replaceWith(fresh);
  fresh.innerHTML = html;
  if (bind) bind(fresh);
  dlg.showModal();
}
function closeDialog() { if (dlg.open) dlg.close(); if (dlgCleanup) { dlgCleanup(); dlgCleanup = null; } }
dlg.addEventListener('close', () => { if (G && !G.over && !$('#view-game').hidden) focusInput(); });
dlg.addEventListener('click', e => { if (e.target === dlg) closeDialog(); });

function openHelp() {
  const z = (k, t, r) => `<tr class="z-${k}"><td><span class="sw"></span> ${ZONES[k].label}</td><td>${t}</td><td>${r}</td></tr>`;
  openDialog(`<h2>Comment jouer</h2>
    <p>Devine le <b>mot secret</b>. Chaque mot proposé reçoit une <b>température</b> : plus son sens est proche du mot secret, plus il est chaud.</p>
    <p>Appuie-toi sur tes mots les plus chauds pour trouver le suivant. Le mot exact vaut <b>100 °C</b>.</p>
    <h3>L'échelle</h3>
    <table class="zone-table">
      ${z('glacial', '&lt; 0 °C', 'hors top 1 000')}
      ${z('froid', '0 °C et plus', 'hors top 1 000')}
      ${z('tiede', '', 'rang 999 à 500')}
      ${z('chaud', '', 'rang 499 à 100')}
      ${z('brulant', '', 'rang 99 à 1')}
      ${z('trouve', '100 °C', 'le mot secret')}
    </table>
    <p class="muted">Le <b>rang</b> compte plus que la température : « #37 » veut dire que ton mot est le 37<sup>e</sup> plus proche du mot secret sur tout le dictionnaire.</p>
    <p class="muted">Les pluriels et verbes conjugués sont acceptés, ce sont des mots à part entière. Les accents sont facultatifs.</p>
    <h3>Ranked : rangs et MMR</h3>
    <p>La ranked est une Course chacun pour soi à 4 ou 8 joueurs (10 min, sans indice, mots des autres cachés). Chaque partie fait monter ou descendre ton <b>MMR</b>, qui donne ton <b>rang</b>.
    Tout le monde commence à <b>900 MMR</b> (Silver II) ; le rang s'affiche après <b>5 parties de placement</b>.</p>
    <table class="mode-table rank-rules"><thead><tr><th>Rang</th><th>MMR</th><th>Divisions</th></tr></thead><tbody>${RANK_TIERS.map((t, i) =>
      `<tr><td><span class="rank-badge tier-${t.k}">${t.n}</span></td><td>${i === 0 ? 'moins de 600' : RANK_TIERS[i + 1] ? `${t.min} – ${RANK_TIERS[i + 1].min - 1}` : `${t.min} et plus`}</td>`
      + `<td>${t.div ? 'IV → I, une tous les 50 MMR' : '–'}</td></tr>`).join('')}</tbody></table>
    <p><b>Calcul du MMR après une partie :</b></p>
    <ul class="rules-list">
      <li><b>Résultat face aux attentes</b> : on compare ta place (1<sup>er</sup> = tu bats tout le monde) à ce que prévoyait l'écart de MMR. Battre plus fort que soi rapporte beaucoup, perdre contre plus faible coûte cher.</li>
      <li><b>Performance</b> : même sans trouver, être passé tout près du mot (meilleur rang atteint) limite la perte ou augmente le gain par rapport aux autres joueurs de la partie.</li>
      <li><b>Série de victoires</b> : +2 par victoire classée d'affilée (jusqu'à +8).</li>
      <li><b>Calibration</b> : les écarts sont plus grands pendant les premières parties, puis se stabilisent. Les parties à 8 pèsent un peu plus que celles à 4.</li>
      <li><b>Abandon</b> : quitter une partie en cours te classe dernier, avec 10 MMR de pénalité en plus.</li>
    </ul>`);
}

function openStats() {
  const st = store.get('stats', { modes: {}, streak: { cur: 0, best: 0, jokers: 0 } });
  const s = st.streak;
  const rows = Object.entries(MODES).map(([k, m]) => {
    const d = st.modes[k] || { played: 0, won: 0, guesses: 0, best: 0 };
    const avg = k === 'chrono' ? (d.played ? fmt(d.guesses / d.played, 0) : '–') : d.won ? fmt(d.guesses / d.won, 1) : '–';
    return `<tr><td>${m.name}</td><td>${d.played}</td><td>${k === 'chrono' ? '–' : d.won}</td><td>${avg}</td><td>${d.best || '–'}</td></tr>`;
  }).join('');
  const daily = store.get('daily', {});
  const wonDays = Object.values(daily).filter(d => d.won).length;
  openDialog(`<h2>Statistiques</h2>
    <div class="statrow">
      <div class="stat"><b>${s.cur} </b><span>série actuelle</span></div>
      <div class="stat"><b>${s.best}</b><span>meilleure série</span></div>
      <div class="stat"><b>${s.jokers} </b><span>jokers de série</span></div>
      <div class="stat"><b>${wonDays}</b><span>mots du jour trouvés</span></div>
    </div>
    <p class="muted">Un joker de série est gagné tous les 7 jours de série : il te protège d'un jour oublié.</p>
    <h3>Par mode</h3>
    <table class="mode-table"><thead><tr><th>Mode</th><th>Parties</th><th>Gagnées</th><th>Coups moy.</th><th>Meilleur score</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="muted" style="margin-top:12px">Contre-la-montre : « coups moy. » = coups par partie, score = mots trouvés.</p>`);
}

function applySettings() {
  const root = document.documentElement;
  const theme = settings.theme || 'light';
  root.dataset.theme = theme;
  root.style.setProperty('--fs', settings.fs + 'px');
}
function openSettings() {
  const seg = (key, opts) => `<span class="seg" data-key="${key}">${opts.map(([v, l]) => `<button data-v="${v}" aria-pressed="${String(settings[key]) === String(v)}">${l}</button>`).join('')}</span>`;
  const theme = settings.theme || document.documentElement.dataset.theme;
  openDialog(`<h2>Réglages</h2>
    <div class="setting"><span>Thème</span><span class="seg" data-key="theme">
      <button data-v="dark" aria-pressed="${theme === 'dark'}">Sombre</button><button data-v="light" aria-pressed="${theme === 'light'}">Clair</button></span></div>
    <div class="setting"><span>Taille du texte</span><span class="seg" data-key="fs">
      <button data-v="-1" aria-label="Réduire">A−</button><button data-v="0" aria-pressed="true" disabled>${settings.fs}px</button><button data-v="1" aria-label="Agrandir">A+</button></span></div>
    <div class="setting"><span>Son</span>${seg('sound', [[true, 'Activé'], [false, 'Coupé']])}</div>
    <div class="setting"><span>Vibrations (mobile)</span>${seg('vibrate', [[true, 'Activées'], [false, 'Coupées']])}</div>
    <p class="muted" style="margin-top:12px">Tes parties et statistiques sont gardées sur cet appareil, sans compte.</p>`,
    body => body.addEventListener('click', e => {
      const b = e.target.closest('.seg button'); if (!b) return;
      const key = b.parentElement.dataset.key, v = b.dataset.v;
      if (key === 'fs') settings.fs = Math.max(13, Math.min(22, settings.fs + Number(v)));
      else if (key === 'theme') settings.theme = v;
      else settings[key] = v === 'true';
      saveSettings(); applySettings(); openSettings();
    }));
}

function openArchives() {
  const today = todayNum();
  const prog = store.get('daily', {});
  const items = [];
  for (let n = today; n >= 1; n--) {
    const p = prog[n];
    const st = p ? (p.won ? `${p.g.filter(x => !x[1]).length} coups` : `en cours`) : '';
    items.push(`<button class="pick" data-day="${n}"><span><b>#${n}</b> <small>${dayDate(n)}</small></span><span>${n === today ? '<span class="tag">Aujourd\'hui</span> ' : ''}<small>${st}</small></span></button>`);
  }
  openDialog(`<h2>Archives</h2><p class="muted">Rejoue les mots des jours passés.</p><div class="pick-list archive">${items.join('')}</div>`,
    body => body.addEventListener('click', e => {
      const b = e.target.closest('[data-day]'); if (!b) return;
      closeDialog(); startGame('daily', { day: Number(b.dataset.day) });
    }));
}
function openLibrePicker() {
  openDialog(`<h2>Libre</h2><p class="muted">Choisis la difficulté.</p><div class="pick-list">
    <button class="pick" data-lv="courant"><span><b>Mots courants</b><br><small>maison, soleil, guitare…</small></span><span></span></button>
    <button class="pick" data-lv="difficile"><span><b>Mots rares</b><br><small>mélancolie, astrolabe, utopie…</small></span><span></span></button></div>`,
    body => body.addEventListener('click', e => {
      const b = e.target.closest('[data-lv]'); if (!b) return;
      closeDialog(); startGame('libre', { level: b.dataset.lv });
    }));
}
function openThemePicker() {
  const wk = weeklyTheme();
  const items = Object.entries(THEMES).sort(([a], [b]) => (b === wk) - (a === wk))
    .map(([k, l]) => `<button class="pick" data-th="${k}"><span><b>${l}</b><br><small>${pool('theme:' + k).length} mots possibles</small></span>${k === wk ? '<span class="tag">Thème de la semaine</span>' : ''}</button>`).join('');
  openDialog(`<h2>Thème</h2><p class="muted">Le mot secret appartient au thème choisi.</p><div class="pick-list">${items}</div>`,
    body => body.addEventListener('click', e => {
      const b = e.target.closest('[data-th]'); if (!b) return;
      closeDialog(); startGame('theme', { theme: b.dataset.th });
    }));
}

/* ---------- Accueil ---------- */
function goHome() {
  stopTimer();
  G = null;
  const n = todayNum();
  const p = store.get('daily', {})[n];
  $('#daily-num').textContent = String(n);
  $('#daily-status').textContent = p?.won
    ? `Trouvé en ${p.g.filter(x => !x[1]).length} coups — voir mon résultat`
    : p?.g?.length ? `En cours · ${p.g.filter(x => !x[1]).length} coups — reprendre` : `${dayDate(n)} · À toi de jouer`;
  $('#mode-grid').innerHTML = Object.entries(MODES).filter(([k]) => k !== 'daily').map(([k, m]) =>
    `<button class="mode-card" data-mode="${k}"><span class="mc-name">${m.name}</span><span class="mc-desc">${m.desc}</span></button>`
  ).join('') + `<button class="mode-card" data-mode="archives"><span class="mc-name">Archives</span><span class="mc-desc">Rejoue les mots du jour passés.</span></button>`;
  showView('home');
}

/* ---------- Événements ---------- */
$('#g-form').addEventListener('submit', e => { e.preventDefault(); submitGuess($('#g-input').value); });
$('#g-tools').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  if (b.dataset.hint) useHint(b.dataset.hint);
  const a = b.dataset.act;
  if (a === 'sort') { settings.sort = settings.sort === 'temp' ? 'chrono' : 'temp'; saveSettings(); renderGame(); }
  else if (a === 'giveup') giveUp();
  else if (a === 'skip') chronoSkip();
  else if (a === 'result') openEnd();
  if (!G?.over) focusInput();
});
$('#home-daily').addEventListener('click', () => startGame('daily', { day: todayNum() }));
$('#mode-grid').addEventListener('click', e => {
  const b = e.target.closest('[data-mode]'); if (!b) return;
  const m = b.dataset.mode;
  if (m === 'libre') openLibrePicker();
  else if (m === 'theme') openThemePicker();
  else if (m === 'archives') openArchives();
  else startGame(m);
});
$('#btn-home').addEventListener('click', () => {
  if (G && !G.over && G.mode === 'chrono' && !confirm('Quitter la partie en cours ?')) return;
  goHome();
});
$('#btn-help').addEventListener('click', openHelp);
$('#btn-back').addEventListener('click', goBack);
$('#btn-stats').addEventListener('click', openStats);
$('#btn-settings').addEventListener('click', openSettings);

/* ---------- Démarrage ---------- */
applySettings();
loadData().then(() => {
  goHome();
  if (window.onBrulantReady && window.onBrulantReady()) return; // le multi reprend la main (lien d'invitation, reconnexion)
  if (!store.get('seenHelp', false)) { store.set('seenHelp', true); openHelp(); }
}).catch(() => {
  $('#view-loading').innerHTML = '<p>Impossible de charger les données du jeu.</p><p class="muted">' + (location.protocol === 'file:' ? 'Lance-le via un serveur web local (voir README), pas en ouvrant le fichier directement.' : 'Recharge la page avec Ctrl+F5. Si ça persiste, vérifie ta connexion.') + '</p>';
});
