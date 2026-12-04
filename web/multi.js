'use strict';
/* Thermots — multijoueur entre amis (GDD §4, phase 2).
   Le serveur (server/server.py) garde le mot secret et calcule tout ;
   le navigateur envoie ses mots en POST et reçoit l'état du salon en temps réel (SSE).
   S'appuie sur les utilitaires de game.js ($, esc, fmt, store, ZONES, proxCell, toast, tone…). */

const API = String(window.THERMOTS_API || '').replace(/\/+$/, '');

const MMODES = {
  course: { name: 'Course', icon: '', desc: 'Même mot pour tous : le premier qui trouve gagne. On voit (ou pas) les mots des autres.' },
  coop:   { name: 'Coopération', icon: '', desc: 'Tout le monde alimente un historique commun pour trouver ensemble.' },
  duel:   { name: '10 mots duel', icon: '', desc: '10 coups chacun : celui qui finit le plus chaud gagne.' },
  chrono: { name: 'Contre-la-montre', icon: '', desc: 'La même série de mots pour tous : celui qui en trouve le plus avant la fin du temps gagne.' },
  inverse: { name: 'Défi inversé', icon: '', desc: 'Le mot est donné : le premier à trouver 5 mots entre 40 et 60 °C gagne.' },
};
const PRIVATE_MODES = ['chrono', 'inverse']; // chacun ne voit que ses propres mots
const isDaily = st => st.source === 'daily' && ['course', 'coop', 'duel'].includes(st.mode);
const PCOLORS = ['#ff6b2c', '#5b8def', '#3fbf7f', '#e5484d', '#b07cff', '#f3cd57', '#2ec4c4', '#ff8fc7'];

// Jeton et salon par onglet : un rechargement retrouve sa partie, un nouvel onglet = un nouveau joueur
const tabStore = {
  get(k, d) { try { return JSON.parse(sessionStorage.getItem('brulant:' + k)) ?? d; } catch { return d; } },
  set(k, v) { sessionStorage.setItem('brulant:' + k, JSON.stringify(v)); },
};

// Une couleur fixe par joueur (à la place d'un avatar)
const pcolor = pid => PCOLORS[(parseInt(String(pid).slice(1), 10) - 1) % PCOLORS.length];
const pdot = (pid, name, sm = false) => `<span class="pdot${sm ? ' sm' : ''}" style="--pc:${pcolor(pid)}" aria-hidden="true">${esc((name || '?')[0])}</span>`;

const M = {
  code: null, S: null, es: null, lastMine: null, tick: null, deadline: 0,
  endShown: 0, chatKey: '', top100: false, reconnectTimer: null, filter: 'all',
};

function myToken() {
  let t = tabStore.get('token', null);
  if (!t) {
    t = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    tabStore.set('token', t);
  }
  return t;
}
async function api(path, body = {}) {
  let r;
  try {
    r = await fetch(API + '/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, code: body.code ?? M.code, token: myToken(), auth: window.ACC?.token || undefined }),
    });
  } catch { throw new Error('Serveur injoignable.'); }
  let data = {};
  try { data = await r.json(); } catch { /* réponse non JSON */ }
  if (!r.ok) throw new Error(data.error || (r.status === 404 || r.status === 501 ? 'NO_SERVER' : 'Erreur serveur.'));
  return data;
}
const serverMsg = e => e.message === 'NO_SERVER'
  ? (API ? 'Le serveur multijoueur ne répond pas (il se réveille peut-être : réessaie dans 30 secondes).'
         : 'Le multijoueur a besoin du serveur Thermots : lance « python server/server.py », ou renseigne son adresse dans config.js.')
  : e.message;

/* ---------- Accueil multi ---------- */
function openMultiHome(code = '') {
  showView('mhome');
  const acc = window.ACC?.user;
  $('#m-name').value = acc ? acc.name : store.get('name', '');
  $('#m-name').readOnly = !!acc;
  $('#m-name').title = acc ? 'Pseudo de ton compte' : '';
  $('#m-code').value = code;
  $('#m-home-msg').textContent = '';
  (store.get('name', '') ? (code ? $('#m-code') : $('#m-create')) : $('#m-name')).focus();
  fetch(API + '/api/ping').then(r => { if (!r.ok) throw 0; }).catch(() => {
    $('#m-home-msg').textContent = serverMsg(new Error('NO_SERVER'));
  });
}
function readName() {
  const n = $('#m-name').value.trim();
  if (!n) { $('#m-home-msg').textContent = 'Choisis d\'abord un pseudo.'; shake($('#m-name')); $('#m-name').focus(); return null; }
  store.set('name', n);
  return n;
}
$('#home-friends').addEventListener('click', () => openMultiHome());
$('#m-create').addEventListener('click', async () => {
  const name = readName(); if (!name) return;
  try { const r = await api('create', { name, code: '' }); enterRoom(r.code); }
  catch (e) { $('#m-home-msg').textContent = serverMsg(e); }
});
$('#m-join-form').addEventListener('submit', async e => {
  e.preventDefault();
  const name = readName(); if (!name) return;
  const code = $('#m-code').value.trim().toUpperCase();
  if (code.length !== 4) { $('#m-home-msg').textContent = 'Le code fait 4 lettres.'; shake($('#m-code')); return; }
  try { const r = await api('join', { name, code }); enterRoom(r.code); }
  catch (err) { $('#m-home-msg').textContent = serverMsg(err); }
});
$('#m-code').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, ''); });

/* ---------- Connexion au salon ---------- */
function enterRoom(code) {
  M.code = code; M.S = null; M.endShown = 0; M.lastMine = null; M.chatKey = '';
  tabStore.set('room', code);
  history.replaceState(null, '', '?salon=' + code);
  connect();
}
function connect() {
  if (M.es) M.es.close();
  const es = new EventSource(`${API}/api/events?code=${encodeURIComponent(M.code)}&token=${myToken()}`);
  M.es = es;
  es.addEventListener('state', e => onState(JSON.parse(e.data)));
  es.addEventListener('notice', e => toast(JSON.parse(e.data).text));
  es.addEventListener('kicked', e => { let t = ''; try { t = JSON.parse(e.data).text; } catch { /* rien */ } leaveLocal(t || 'Tu as quitté le salon.'); });
  es.onerror = () => {
    if (es.readyState === EventSource.CLOSED) {
      // le serveur a refusé (salon disparu) ou a redémarré : on vérifie une fois
      clearTimeout(M.reconnectTimer);
      M.reconnectTimer = setTimeout(async () => {
        if (M.es !== es) return;
        try { await api('join', { name: store.get('name', ''), code: M.code }); connect(); }
        catch { leaveLocal('Le salon n\'existe plus.'); }
      }, 1500);
    }
  };
}
async function leaveRoom() {
  try { await api('leave'); } catch { /* déjà parti */ }
  leaveLocal();
}
function leaveLocal(message) {
  if (M.es) M.es.close();
  M.es = null; M.code = null; M.S = null;
  clearInterval(M.tick); M.tick = null;
  tabStore.set('room', null);
  history.replaceState(null, '', location.pathname);
  $('#chat').hidden = true;
  if (dlg.open) closeDialog();
  goHome();
  if (message) toast(message);
}

function onState(s) {
  const prev = M.S;
  M.S = s;
  if (prev && prev.round !== s.round) { M.lastMine = null; M.top100 = false; }
  M.deadline = s.endsIn != null ? Date.now() + s.endsIn : 0;
  if (s.phase === 'lobby') {
    if (dlg.open && M.endShown) closeDialog();
    renderLobby();
  } else {
    renderMGame(prev && prev.phase === 'lobby' || prev?.round !== s.round);
    if (s.phase === 'ended' && M.endShown !== s.round) {
      M.endShown = s.round;
      if (s.end && s.end.winner === s.me) { setHeat(1); playWin(); vibrate([60, 40, 120]); }
      setTimeout(openMultiEnd, 700);
    }
  }
  renderChat();
  ensureTick();
}
function ensureTick() {
  const need = M.S && M.S.phase === 'playing';
  if (need && !M.tick) M.tick = setInterval(renderMCounter, 250);
  if (!need && M.tick) { clearInterval(M.tick); M.tick = null; }
}
const meP = () => M.S.players.find(p => p.pid === M.S.me);
const isHost = () => M.S && M.S.host === M.S.me;

/* ---------- Salon ---------- */
function renderLobby() {
  const s = M.S;
  if ($('#view-lobby').hidden) showView('lobby');
  placeChat('#l-chat-slot');
  if (s.stream) $('#chat').hidden = true;
  $('#l-code').textContent = s.stream ? s.stream.name : s.code;
  $('.lobby-code .section-label').textContent = s.stream ? 'Partie du live' : 'Code du salon';
  $('#l-copy').textContent = s.stream ? 'Copier le lien pour le chat' : 'Copier le lien d\'invitation';
  $('#l-count').textContent = s.stream ? `(${s.stream.n})` : `(${s.players.length}/8)`;
  const more = s.stream && s.stream.n > s.players.length ? `<li class="muted small">et ${s.stream.n - s.players.length} autres…</li>` : '';
  $('#l-players').innerHTML = s.players.map(p =>
    `<li class="${p.connected ? '' : 'offline'}">${pdot(p.pid, p.name)}<b>${esc(p.name)}</b>`
    + `${p.host ? ' <span class="badge">Hôte</span>' : ''}${p.pid === s.me ? ' <span class="badge alt">toi</span>' : ''}`
    + `${p.connected ? '' : ' <span class="muted small">déconnecté</span>'}</li>`).join('') + more;
  const host = isHost();
  $('#l-hostonly').textContent = host ? '' : '(choisis par l\'hôte)';
  renderSettings(host);
  $('#l-start').hidden = !host;
  $('#l-wait').textContent = s.stream
    ? (host ? `Donne ce lien à ton chat : ${liveLink(s)} (les viewers se connectent avec Twitch). Lance quand tu veux, ceux qui arrivent après peuvent encore jouer.`
      : `En attente que ${s.stream.name} lance la partie…`)
    : host
    ? (s.players.length < 2 ? 'Partage le lien à tes amis… (tu peux aussi lancer seul pour tester)' : '')
    : 'En attente que l\'hôte lance la partie…';
}
function renderSettings(host) {
  const st = M.S.settings;
  const dis = host ? '' : 'disabled';
  const seg = (key, opts, cur = st[key]) => `<span class="seg" data-key="${key}">${opts.map(([v, l]) =>
    `<button type="button" data-v="${v}" aria-pressed="${String(cur) === String(v)}" ${dis}>${l}</button>`).join('')}</span>`;
  const modes = Object.entries(MMODES).filter(([k]) => !M.S.stream || k === 'course' || k === 'coop').map(([k, m]) =>
    `<button type="button" class="pick mode-pick" data-mode="${k}" aria-pressed="${st.mode === k}" ${dis}>`
    + `<span><b>${m.name}</b><br><small>${m.desc}</small></span></button>`).join('');
  const themes = `<select id="l-theme" class="field" ${dis}><option value="">Aucun thème</option>`
    + Object.entries(THEMES).map(([k, l]) => `<option value="${k}" ${st.theme === k ? 'selected' : ''}>${l}</option>`).join('') + '</select>';
  const mode = st.mode, daily = isDaily(st);
  const time = mode === 'chrono'
    ? seg('time', [[3, '3 min'], [5, '5 min'], [10, '10 min']], st.time || 3)
    : seg('time', [[0, 'Aucune'], [3, '3 min'], [5, '5 min'], [10, '10 min']]);
  $('#l-settings').innerHTML = `<div class="pick-list">${modes}</div>`
    + (['course', 'coop', 'duel'].includes(mode) ? `<div class="setting"><span>Mot secret</span>${seg('source', [['random', 'Au hasard'], ['daily', `Mot du jour n°${todayNum()}`]])}</div>` : '')
    + (daily ? '' : `<div class="setting"><span>Mots</span>${st.theme ? '<span class="muted small">selon le thème</span>' : seg('level', [['courant', 'Courants'], ['difficile', 'Rares']])}</div>`
      + `<div class="setting"><span>Thème</span>${themes}</div>`)
    + (mode === 'coop' || PRIVATE_MODES.includes(mode) || M.S.stream ? '' : `<div class="setting"><span>Mots des autres</span>${seg('reveal', [[true, 'Visibles'], [false, 'Cachés']])}</div>`)
    + `<div class="setting"><span>${mode === 'chrono' ? 'Durée' : 'Limite de temps'}</span>${time}</div>`
    + (mode === 'duel' || mode === 'inverse' ? '' : `<div class="setting"><span>Indices</span>${seg('hints', [[true, 'Oui'], [false, 'Non']])}</div>`)
    + (daily ? '<p class="muted small">Le même mot que le Mot du jour en solo : à éviter si vous voulez y jouer chacun de votre côté.</p>' : '');
}
$('#l-settings').addEventListener('click', e => {
  if (!isHost()) return;
  const m = e.target.closest('[data-mode]');
  if (m) return pushSettings({ mode: m.dataset.mode });
  const b = e.target.closest('.seg button');
  if (!b) return;
  const key = b.parentElement.dataset.key, v = b.dataset.v;
  if (key === 'source') return pushSettings({ source: v, day: todayNum() });
  pushSettings({ [key]: key === 'time' ? Number(v) : (key === 'hints' || key === 'reveal') ? v === 'true' : v });
});
$('#l-settings').addEventListener('change', e => { if (e.target.id === 'l-theme') pushSettings({ theme: e.target.value }); });
async function pushSettings(patch) {
  try { await api('settings', { settings: { ...M.S.settings, ...patch } }); } catch (e) { toast(serverMsg(e)); }
}
async function startRound() {
  // Mot du jour : on recale le numéro sur la date du jour de l'hôte
  if (isDaily(M.S.settings) && M.S.settings.day !== todayNum()) await api('settings', { settings: { ...M.S.settings, day: todayNum() } });
  await api('start');
}
$('#l-start').addEventListener('click', async () => { try { await startRound(); } catch (e) { toast(serverMsg(e)); } });
$('#l-leave').addEventListener('click', leaveRoom);
const liveLink = s => `${location.origin}${location.pathname}?live=${encodeURIComponent(s.stream.login)}`;
$('#l-copy').addEventListener('click', () => copy(M.S?.stream ? liveLink(M.S) : `${location.origin}${location.pathname}?salon=${M.code}`));

/* ---------- Partie ---------- */
function myBest() {
  let b = null;
  for (const g of M.S.guesses) if ((M.S.settings.mode === 'coop' || g.pid === M.S.me) && !g.hint && (!b || g.temp > b.temp)) b = g;
  return b;
}
function renderMGame(fresh) {
  const s = M.S, mode = s.settings.mode, m = MMODES[mode];
  if ($('#view-mgame').hidden) showView('mgame');
  placeChat('#mg-chat-slot');
  if (s.stream) $('#chat').hidden = true;
  $('#mg-title').textContent = s.ranked ? 'Ranked' : s.stream ? `Live de ${s.stream.name}` : m.name;
  const theme = isDaily(s.settings) ? ` · Mot du jour n°${s.settings.day}` : s.settings.theme ? ' · ' + THEMES[s.settings.theme] : '';
  $('#mg-sub').textContent = s.ranked ? `Partie classée à ${s.players.length} · sans indice · mots des autres cachés`
    : s.stream ? `${m.name} · ${s.stream.n} joueur${s.stream.n > 1 ? 's' : ''} · partie ${s.round}${theme}`
    : `Salon ${s.code} · partie ${s.round}${theme}`;
  renderMCounter();

  // Bandeau des joueurs : température max de chacun
  const players = s.players.slice().sort(PRIVATE_MODES.includes(mode)
    ? (a, b) => b.score - a.score || (b.best ?? -999) - (a.best ?? -999)
    : (a, b) => (b.best ?? -999) - (a.best ?? -999));
  $('#mg-band').innerHTML = players.map(p => {
    let t = p.best == null ? '–' : fmt(p.best, 1) + '°';
    if (mode === 'chrono') t = `${p.score} mot${p.score > 1 ? 's' : ''}`;
    if (mode === 'inverse') t = `${p.score}/5`;
    const state = mode === 'chrono' ? '' : p.finished ? (p.zone === 'trouve' || mode === 'inverse' ? ' · trouvé' : ' · fini') : '';
    const rank = p.rank ? `#${p.rank}` : '';
    return `<div class="pchip ${p.zone ? 'z-' + p.zone : ''} ${p.pid === s.me ? 'me' : ''} ${p.connected ? '' : 'offline'}">`
      + `${pdot(p.pid, p.name)}<span class="pn">${esc(p.name)}${state}</span>`
      + `<span class="pt">${t}</span><span class="pc">${p.count} coup${p.count > 1 ? 's' : ''} ${rank}${s.ranked && p.tier ? ' · ' + esc(p.tier) : ''}</span></div>`;
  }).join('') + (s.stream && s.stream.n > s.players.length ? `<span class="more">+ ${s.stream.n - s.players.length} joueurs</span>` : '');

  // Bandeau : mot donné (défi inversé) ou numéro du mot (contre-la-montre)
  const banner = $('#mg-banner');
  if (mode === 'inverse' && s.given) {
    const mine = s.guesses.filter(g => g.target && g.pid === s.me);
    const slots = Array.from({ length: 5 }, (_, k) => mine[k]
      ? `<span class="slot ok">${esc(mine[k].word)} · ${fmt(mine[k].temp, 1)}°</span>` : '<span class="slot">?</span>').join('');
    banner.innerHTML = `<div class="muted">Le mot donné est</div><div class="secret-word">${esc(s.given)}</div><div class="slots">${slots}</div>`;
    banner.hidden = false;
  } else if (mode === 'chrono' && s.phase === 'playing') {
    banner.innerHTML = `<div class="muted">Mot n°${s.wordNo} · ${s.found.length} trouvé${s.found.length > 1 ? 's' : ''}</div>`
      + (s.found.length ? `<div class="slots">${s.found.map(w => `<span class="slot ok">${esc(w)}</span>`).join('')}</div>` : '');
    banner.hidden = false;
  } else banner.hidden = true;

  const input = $('#mg-input');
  const blocked = s.phase !== 'playing' || s.finished;
  input.disabled = blocked;
  input.placeholder = s.phase !== 'playing' ? 'Partie terminée' : s.finished ? 'Tu as fini : attends les autres…' : 'Propose un mot…';
  if (fresh) { $('#mg-msg').textContent = ''; if (!blocked) input.focus({ preventScroll: true }); }

  // Dernier coup : le mien, ou en coop le plus récent de l'équipe
  let last = M.lastMine != null ? s.guesses.find(g => g.idx === M.lastMine && g.pid === s.me) : null;
  if (mode === 'coop') last = s.guesses[s.guesses.length - 1] || null;
  const lastBox = $('#mg-last');
  if (last) {
    const z = ZONES[last.zone];
    const rankTxt = last.zone === 'trouve' ? 'Mot secret !' : last.rank ? `${last.rank}<sup>e</sup> mot le plus proche` : 'hors des 1 000 plus proches';
    const by = mode === 'coop' ? `<span class="by">${pdot(last.pid, last.by, true)}${esc(last.by)}</span>` : '';
    const anim = M.animIdx === last.idx ? `anim-${last.zone}` : '';
    M.animIdx = null;
    lastBox.innerHTML = `<div class="last-card z-${last.zone} ${anim}"><div class="lw">${esc(last.word)}${by}</div>`
      + `<div class="lt">${fmt(last.temp)} °C</div><div class="lz"><span class="sw" aria-hidden="true"></span><span>${z.label}</span><span>·</span><span>${rankTxt}</span>`
      + (last.rank ? `<span class="gauge"><i style="width:${((1001 - last.rank) / 10).toFixed(1)}%"></i></span>` : '') + '</div></div>';
  } else lastBox.innerHTML = '';

  // Outils
  const tools = [];
  if (s.phase === 'playing' && s.settings.hints && mode !== 'duel' && mode !== 'inverse' && !s.finished) {
    tools.push('<button class="btn btn-small" data-hint="voisin">Mot voisin</button>');
    tools.push(`<button class="btn btn-small" data-hint="cat" ${s.revealed.cat ? 'disabled' : ''}>Catégorie</button>`);
    tools.push(`<button class="btn btn-small" data-hint="lettre" ${s.revealed.lettre ? 'disabled' : ''}>1re lettre</button>`);
  }
  if (s.phase === 'playing' && mode === 'chrono') tools.push('<button class="btn btn-small" data-act="skip">Passer ce mot</button>');
  tools.push('<span class="spacer"></span>');
  const shared = mode !== 'coop' && !PRIVATE_MODES.includes(mode) && s.settings.reveal;
  if (shared) tools.push(`<span class="seg seg-filter" role="group" aria-label="Mots affichés"><button data-filter="all" aria-pressed="${M.filter === 'all'}">Tous</button><button data-filter="me" aria-pressed="${M.filter === 'me'}">Les miens</button></span>`);
  tools.push(`<button class="btn btn-small" data-act="sort">${settings.sort === 'temp' ? 'Tri : température' : 'Tri : chronologique'}</button>`);
  if (s.phase === 'ended') {
    tools.push('<button class="btn btn-small btn-primary" data-act="result">Voir le résultat</button>');
    if (s.ranked) tools.push('<button class="btn btn-small" data-act="requeue">Rejouer en ranked</button>');
    if (isHost()) {
      tools.push('<button class="btn btn-small" data-act="again">Nouveau mot</button>');
      tools.push('<button class="btn btn-small" data-act="lobby">Salon</button>');
    }
  } else if (isHost()) tools.push('<button class="btn btn-small" data-act="stop">Arrêter</button>');
  tools.push('<button class="btn btn-small" data-act="leave">Quitter</button>');
  $('#mg-tools').innerHTML = tools.join('');

  const hl = [];
  if (s.revealed.cat) hl.push(`<div class="hint-line">C'est ${POS_LABEL[s.revealed.cat] || 'un nom'}.</div>`);
  if (s.revealed.lettre) hl.push(`<div class="hint-line">Il commence par « ${esc(s.revealed.lettre[0])} » et fait ${s.revealed.lettre[1]} lettres.</div>`);
  if (s.hints) hl.push(`<div class="hint-line muted">${s.hints} indice${s.hints > 1 ? 's' : ''} utilisé${s.hints > 1 ? 's' : ''}${mode === 'coop' ? ' par l\'équipe' : ''}.</div>`);
  $('#mg-hints').innerHTML = hl.join('');

  // Historique
  let list = s.guesses.slice();
  if (shared && M.filter === 'me') list = list.filter(g => g.pid === s.me);
  if (settings.sort === 'temp') list.sort((a, b) => b.temp - a.temp); else list.reverse();
  $('#mg-hist tbody').innerHTML = list.map(g => {
    const other = mode !== 'coop' && g.pid !== s.me;
    const cls = [`z-${g.zone}`, last && g.idx === last.idx && g.pid === last.pid ? 'is-last' : '', g.hint ? 'hint-row' : '', g.target ? 'target-row' : '', other ? 'other' : ''].join(' ');
    const by = mode === 'coop' || other ? `<span class="by">${pdot(g.pid, g.by, true)}${esc(g.by)}</span>` : '';
    return `<tr class="${cls}" data-idx="${g.idx}" data-pid="${g.pid}"><td class="n">${g.hint ? '–' : g.n}</td><td class="w">${esc(g.word)}${by}</td>`
      + `<td class="t"><span>${fmt(g.temp)}</span></td><td class="r">${proxCell(g)}</td></tr>`;
  }).join('');
  $('#mg-hist').hidden = !list.length;
  $('#mg-empty').hidden = !!list.length;
  $('#mg-empty').textContent = mode === 'coop' ? 'L\'historique est commun : chaque mot proposé aide toute l\'équipe.'
    : mode === 'chrono' ? 'Trouve un maximum de mots avant la fin du temps. Bloqué ? Passe au suivant.'
    : mode === 'inverse' ? 'Propose des mots tièdes : ni trop proches, ni trop loin. Entre 40 et 60 °C, ça compte !'
    : (mode === 'duel' ? 'Tu as 10 coups. Fais-les compter !' : 'Le premier qui trouve gagne. Lance-toi !')
      + (shared ? ' Les mots des autres s’afficheront ici aussi.' : '');

  const b = myBest();
  if (mode === 'inverse') setHeat(s.targets / 5);
  else if (s.phase === 'ended' && s.end && s.end.winner === s.me) setHeat(1);
  else if (!b) setHeat(0);
  else setHeat(b.zone === 'trouve' ? 1 : b.rank ? 0.35 + 0.6 * (1 - b.rank / 1000) : Math.max(0, b.temp / 70 * 0.4));
}
function renderMCounter() {
  if (!M.S || $('#view-mgame').hidden) return;
  const s = M.S, c = $('#mg-counter');
  c.className = 'g-counter';
  const coups = s.settings.mode === 'coop' ? s.guesses.filter(g => !g.hint).length : s.myCount;
  let small = `${coups} coup${coups > 1 ? 's' : ''}${s.settings.mode === 'coop' ? ' (équipe)' : ''}`;
  let big = String(coups);
  if (s.settings.mode === 'chrono') { big = String(s.found.length); small = `mot${s.found.length > 1 ? 's' : ''} trouvé${s.found.length > 1 ? 's' : ''}`; }
  if (s.settings.mode === 'inverse') { big = `${s.targets}/5`; small = `cibles · ${coups} coup${coups > 1 ? 's' : ''}`; }
  if (s.settings.mode === 'duel') { const left = 10 - s.myCount; big = String(left); small = `coup${left > 1 ? 's' : ''} restant${left > 1 ? 's' : ''}`; if (left <= 3 && s.phase === 'playing') c.classList.add('danger'); }
  if (M.deadline && s.phase === 'playing') {
    const left = Math.max(0, Math.ceil((M.deadline - Date.now()) / 1000));
    small = `${big} · ${small}`;
    big = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    if (left <= 20) c.classList.add('danger');
  }
  c.innerHTML = `<span class="big">${big}</span><span class="small">${small}</span>`;
}

function mmsg(text, warn = false) { const m = $('#mg-msg'); m.textContent = text; m.className = 'g-msg' + (warn ? ' warn' : ''); }
$('#mg-form').addEventListener('submit', async e => {
  e.preventDefault();
  const input = $('#mg-input'), raw = input.value;
  if (!raw.trim() || !M.S || M.S.phase !== 'playing') return;
  input.value = '';
  try {
    const r = await api('guess', { word: raw });
    if (r.unknown) { mmsg(r.msg, true); shake(input); input.value = raw; input.select(); return; }
    if (r.dup) { mmsg(r.msg); mflash(r.idx); return; }
    mmsg(r.msg || '');
    const g = r.guess;
    M.lastMine = g.idx; M.animIdx = g.idx;
    if (r.next) { M.lastMine = null; M.top100 = false; setHeat(0); playWin(); vibrate([40, 40, 80]); toast(`« ${g.word} » trouvé ! Mot suivant.`); renderMGame(false); input.focus({ preventScroll: true }); return; }
    if (r.target) toast(`Cible ${r.target}/5 : ${g.word}`);
    if (M.S.guesses.some(x => x.idx === g.idx)) renderMGame(false); // l'état SSE est arrivé avant la réponse
    if (g.zone !== 'trouve') tone(180 + (Math.max(-20, Math.min(100, g.temp)) + 20) * 7, 0.13, g.zone === 'brulant' ? 'triangle' : 'sine');
    if (g.rank && g.rank < 100 && !M.top100) { M.top100 = true; vibrate(120); toast('Tu es dans le top 100 !'); }
  } catch (err) { mmsg(serverMsg(err), true); input.value = raw; }
  input.focus({ preventScroll: true });
});
function mflash(i) {
  const tr = document.querySelector(`#mg-hist tr[data-idx="${i}"]`);
  if (!tr) return;
  tr.classList.remove('flash'); void tr.offsetWidth; tr.classList.add('flash');
  tr.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
$('#mg-tools').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  if (b.dataset.filter) { M.filter = b.dataset.filter; renderMGame(false); return; }
  try {
    if (b.dataset.hint) {
      const r = await api('hint', { kind: b.dataset.hint });
      if (r.guess) { M.lastMine = r.guess.idx; toast(`Mot voisin : ${r.guess.word}`); }
    }
    const a = b.dataset.act;
    if (a === 'sort') { settings.sort = settings.sort === 'temp' ? 'chrono' : 'temp'; saveSettings(); renderMGame(false); }
    else if (a === 'result') openMultiEnd();
    else if (a === 'again') await startRound();
    else if (a === 'skip') { await api('skip'); M.lastMine = null; M.top100 = false; setHeat(0); toast('Mot passé.'); }
    else if (a === 'lobby') await api('lobby');
    else if (a === 'stop') { if (confirm('Arrêter la partie pour tout le monde ?')) await api('lobby'); }
    else if (a === 'requeue') requeueRanked();
    else if (a === 'leave') { if (confirm(M.S.ranked && M.S.phase === 'playing' ? 'Quitter la partie classée ? Elle compte comme une défaite.' : 'Quitter le salon ?')) leaveRoom(); }
  } catch (err) { toast(serverMsg(err)); }
  if (!$('#mg-input').disabled) $('#mg-input').focus({ preventScroll: true });
});

/* ---------- Écran de fin ---------- */
function multiCurve(end, players) {
  const W = 340, H = 140, P = 22;
  const series = players.map((p, k) => ({ p, k, pts: end.curves[p.pid] || [] })).filter(s => s.pts.length);
  if (!series.length) return '';
  const n = Math.max(...series.map(s => s.pts.length));
  const x = i => P + (n === 1 ? (W - 2 * P) / 2 : i * (W - 2 * P) / (n - 1));
  const y = t => H - P - (Math.max(-20, Math.min(100, t)) + 20) / 120 * (H - 2 * P);
  const grid = [0, 50, 100].map(t => `<line x1="${P}" x2="${W - P}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)" stroke-dasharray="3 3"/><text x="2" y="${y(t) + 3}">${t}°</text>`).join('');
  const lines = series.map(({ p, pts }) => {
    let best = -Infinity;
    const d = pts.map((t, i) => { best = Math.max(best, t); return `${x(i).toFixed(1)},${y(best).toFixed(1)}`; }).join(' ');
    return `<polyline points="${d}" fill="none" stroke="${pcolor(p.pid)}" stroke-width="2.2" stroke-linejoin="round"/>`;
  }).join('');
  const legend = series.map(({ p, k }) => `<span class="leg"><i style="background:${pcolor(p.pid)}"></i>${esc(p.name)}</span>`).join('');
  return `<svg class="curve" viewBox="0 0 ${W} ${H}" role="img" aria-label="Meilleure température de chaque joueur au fil des coups">${grid}${lines}`
    + `<text x="${W - P}" y="${H - 6}" text-anchor="end">coups</text></svg><div class="legend">${legend}</div>`;
}
function openMultiEnd() {
  const s = M.S;
  if (!s || !s.end) return;
  const e = s.end, mode = s.settings.mode;
  const medals = ['', '', ''];
  const scoreCol = mode === 'chrono' ? 'Mots trouvés' : mode === 'inverse' ? 'Cibles' : 'Meilleure temp.';
  const scoreOf = r => mode === 'chrono' ? `${r.score}${r.words.length ? ` <span class="muted small">(${r.words.map(esc).join(', ')})</span>` : ''}`
    : mode === 'inverse' ? `${r.score}/5` : r.best > -100 ? fmt(r.best, 1) + ' °C' : '–';
  const badge = r => r.forfeit ? ' <span class="badge alt">abandon</span>' : mode === 'chrono' ? '' : r.found ? ` <span class="badge">${mode === 'inverse' ? '5 cibles' : 'trouvé'}</span>` : '';
  const delta = r => e.mmr?.[r.pid] ? ` <span class="delta ${e.mmr[r.pid].delta >= 0 ? 'up' : 'down'}">${e.mmr[r.pid].delta >= 0 ? '+' : ''}${e.mmr[r.pid].delta}</span>` : '';
  const row = (r, i) => `<tr class="${r.pid === s.me ? 'me' : ''}"><td>${mode === 'coop' ? '' : medals[i] || i + 1}</td>`
    + `<td>${pdot(r.pid, r.name, true)} ${esc(r.name)}${badge(r)}${delta(r)}</td><td>${scoreOf(r)}</td><td>${r.count}</td></tr>`;
  let rows = e.ranking.map(row).join('');
  const total = e.n || e.ranking.length;
  if (s.myPlace && !e.ranking.some(r => r.pid === s.me)) rows += `<tr><td colspan="4" class="muted center">…</td></tr>` + row(s.myPlace[1], s.myPlace[0] - 1);
  const fun = e.funniest ? `<p class="fun">Mot le plus à côté de la plaque : <b>« ${esc(e.funniest.word)} »</b> par ${esc(e.funniest.by)} (${fmt(e.funniest.temp, 1)} °C)</p>` : '';
  const top = e.top.map(([w, t]) => `<li>${esc(w)}<span>${fmt(t)}</span></li>`).join('');
  const me = s.myPlace ? s.myPlace[0] - 1 : e.ranking.findIndex(r => r.pid === s.me);
  const myRow = s.myPlace ? s.myPlace[1] : e.ranking[me];
  const share = mode === 'coop'
    ? `Thermots · Coopération${s.stream ? ` · live de ${s.stream.name}` : ''}\nTrouvé à ${total} en ${e.total} coups`
    : `Thermots · ${MMODES[mode].name}${s.stream ? ` · live de ${s.stream.name}` : ''}\n${me === 0 ? 'Victoire' : `${me + 1}e sur ${total}`} · `
      + (mode === 'chrono' ? `${myRow?.score ?? 0} mots trouvés` : mode === 'inverse' ? `${myRow?.score ?? 0}/5 cibles`
        : `meilleure température ${fmt(myRow?.best ?? 0, 1)} °C`);
  const host = isHost();
  const mm = e.mmr?.[s.me];
  const sgn = v => (v >= 0 ? '+' : '') + v;
  const partsTxt = mm?.parts ? [['Résultat', mm.parts.result], ['Performance', mm.parts.perf], ['Série', mm.parts.streak], ['Abandon', mm.parts.forfeit]]
    .filter(([, v]) => v).map(([l, v]) => `${l} ${sgn(v)}`).join(' · ') : '';
  const mmrLine = mm ? `<div class="mmr-line ${mm.delta >= 0 ? 'up' : 'down'}"><b>${sgn(mm.delta)} MMR</b>`
    + `<span>${mm.before} → ${mm.mmr} · <span class="rank-badge tier-${mm.tier || 'none'}">${esc(mm.rank)}</span></span>`
    + (mm.change ? `<span class="rank-change">${mm.change === 'up' ? 'Promotion' : 'Rétrogradation'} : ${esc(mm.rank)} !</span>` : '')
    + (partsTxt ? `<span class="mmr-parts">${partsTxt} · chances de victoire estimées ${mm.expected} %</span>` : '') + '</div>' : '';
  const actions = s.ranked
    ? '<button class="btn btn-primary" data-e="requeue">Rejouer en ranked</button><button class="btn" data-e="home">Accueil</button>'
    : (host ? '<button class="btn btn-primary" data-e="again">Nouveau mot</button><button class="btn" data-e="lobby">Retour au salon</button>'
      : `<p class="muted small">${s.stream ? `${esc(s.stream.name)} peut relancer une partie : reste là !` : 'L\'hôte peut relancer une partie.'}</p>`);
  const secretLabel = mode === 'chrono' ? 'Les mots de la série étaient' : mode === 'inverse' ? 'Le mot donné était' : 'Le mot secret était';
  openDialog(`<h2>${esc(e.title)}</h2><p class="muted">${secretLabel}</p><div class="end-word${mode === 'chrono' ? ' small-words' : ''}">${esc(e.secret)}</div>`
    + mmrLine
    + `<div class="statrow"><div class="stat"><b>${e.total}</b><span>mots proposés</span></div><div class="stat"><b>${fmtTime(e.duration * 1000)}</b><span>durée</span></div></div>`
    + `<h3>${mode === 'coop' ? 'L\'équipe' : 'Classement'}${total > e.ranking.length ? ` <span class="muted small">(${total} joueurs)</span>` : ''}</h3><table class="mode-table rank-table"><thead><tr><th></th><th>Joueur</th><th>${scoreCol}</th><th>Coups</th></tr></thead><tbody>${rows}</tbody></table>`
    + fun
    + (mode === 'chrono' ? '' : `<h3>Progression de chacun</h3>${multiCurve(e, e.ranking)}`)
    + (e.top.length ? `<h3>Les 10 mots les plus proches</h3><ul class="top-list">${top}</ul>` : '')
    + `<div class="dlg-actions">`
    + actions
    + `<button class="btn" data-e="share">Copier</button></div>`,
    body => body.addEventListener('click', async ev => {
      const b = ev.target.closest('[data-e]'); if (!b) return;
      try {
        if (b.dataset.e === 'share') copy(share);
        else if (b.dataset.e === 'again') { closeDialog(); await startRound(); }
        else if (b.dataset.e === 'lobby') { closeDialog(); await api('lobby'); }
        else if (b.dataset.e === 'requeue') { closeDialog(); requeueRanked(); }
        else if (b.dataset.e === 'home') { closeDialog(); leaveRoom(); }
      } catch (err) { toast(serverMsg(err)); }
    }));
}

// Bouton « Retour » dans un salon : quitter (avec confirmation)
window.backFromRoom = () => {
  const ranked = M.S?.ranked && M.S.phase === 'playing';
  const endLive = M.S?.stream && isHost();
  if (confirm(ranked ? 'Quitter la partie classée ? Elle compte comme une défaite.' : endLive ? 'Terminer la partie du live pour tout le monde ?' : 'Quitter le salon ?')) leaveRoom();
};
OPENERS.mhome = () => openMultiHome();

// Ranked : quitter la partie terminée et repartir en file d'attente (même taille)
async function requeueRanked() {
  const size = M.S?.players.length > 4 ? 8 : 4;
  await leaveRoom();
  if (window.openRanked) openRanked(size, true);
}

/* ---------- Chat ---------- */
function placeChat(slot) {
  const chat = $('#chat'), target = $(slot);
  if (chat.parentElement !== target) target.append(chat);
  chat.hidden = false;
  const hidden = store.get('chatHidden', false);
  $('#chat-body').hidden = hidden;
  $('#chat-toggle').textContent = hidden ? 'Afficher' : 'Masquer';
  $('#chat-toggle').setAttribute('aria-pressed', String(hidden));
}
function renderChat() {
  const s = M.S; if (!s) return;
  const key = s.chat.length + ':' + (s.chat[s.chat.length - 1]?.at || 0);
  if (key === M.chatKey) return;
  M.chatKey = key;
  const log = $('#chat-log');
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.innerHTML = s.chat.map(c => c.sys
    ? `<div class="cm sys">${esc(c.text)}</div>`
    : `<div class="cm ${c.pid === s.me ? 'mine' : ''}">${pdot(c.pid, c.name, true)} <b>${esc(c.name)}</b> ${/^\p{Extended_Pictographic}+$/u.test(c.text) ? `<span class="react">${esc(c.text)}</span>` : esc(c.text)}</div>`).join('');
  if (atBottom) log.scrollTop = log.scrollHeight;
}
$('#chat-form').addEventListener('submit', async e => {
  e.preventDefault();
  const i = $('#chat-input'), text = i.value.trim();
  if (!text) return;
  i.value = '';
  try { await api('chat', { text }); } catch (err) { toast(serverMsg(err)); }
});
$('#chat-react').addEventListener('click', async e => {
  const b = e.target.closest('[data-r]'); if (!b) return;
  try { await api('chat', { text: b.dataset.r }); } catch (err) { toast(serverMsg(err)); }
});
$('#chat-toggle').addEventListener('click', () => {
  store.set('chatHidden', !store.get('chatHidden', false));
  placeChat('#' + $('#chat').parentElement.id);
});

/* ---------- Navigation ---------- */
$('#btn-home').addEventListener('click', e => {
  if (!M.code) return;
  e.stopImmediatePropagation();
  if (confirm(M.S?.ranked && M.S.phase === 'playing' ? 'Quitter la partie classée ? Elle compte comme une défaite.' : 'Quitter le salon ?')) leaveRoom();
}, { capture: true });

// Au chargement : lien d'invitation (?salon=ABCD) ou reconnexion après un rechargement de page
window.onBrulantReady = () => {
  const code = (new URLSearchParams(location.search).get('salon') || tabStore.get('room', '') || '').toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) return false;
  const name = window.ACC?.user?.name || store.get('name', '');
  if (!name) { openMultiHome(code); return true; }
  api('join', { name, code })
    .then(r => enterRoom(r.code))
    .catch(e => { tabStore.set('room', null); openMultiHome(code); $('#m-home-msg').textContent = serverMsg(e); });
  return true;
};
