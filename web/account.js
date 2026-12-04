'use strict';
/* Thermots — comptes, profil et statistiques, ranked, classements, tableau de bord admin.
   S'appuie sur game.js ($, esc, fmt, store, showView, toast, openDialog…) et multi.js (API, myToken, enterRoom). */

const ACC = window.ACC = { token: store.get('auth', ''), user: null, mail: false, poll: null, size: 4, boardKind: 'week' };
const VID = (() => {
  let v = store.get('vid', '');
  if (!v) { v = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join(''); store.set('vid', v); }
  return v;
})();

// Retour de la connexion Twitch : le serveur renvoie ici avec #twitch=JETON (ou #twitch_error=message)
(() => {
  const h = new URLSearchParams(location.hash.slice(1));
  if (!h.has('twitch') && !h.has('twitch_error')) return;
  if (h.get('twitch')) { ACC.token = h.get('twitch'); store.set('auth', ACC.token); ACC.twitchWelcome = true; }
  ACC.twitchError = h.get('twitch_error') || '';
  history.replaceState(null, '', location.pathname + location.search);
})();
const TW_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.3 3 3 6.4v13.3h4.6V22h2.6l2.4-2.3h3.7l5-4.9V3H4.3zm15.4 10.9-2.9 2.9h-4.6l-2.4 2.3v-2.3H5.9V4.7h13.8v9.2zM16.8 8h-1.7v4.9h1.7V8zm-4.6 0h-1.7v4.9h1.7V8z"/></svg>';
async function twitchConnect(btn) {
  if (btn) btn.disabled = true;
  store.set('afterTwitch', $('#view-stream').hidden ? '' : 'stream');
  try {
    const r = await aapi('auth/twitch/url', { back: location.href.split('#')[0] });
    location.href = r.url;
  } catch (e) { toast(accMsg(e)); if (btn) btn.disabled = false; }
}
const twitchBtn = (label = 'Se connecter avec Twitch') => ACC.twitch
  ? `<button type="button" class="btn btn-twitch btn-block" data-twitch>${TW_ICON}${label}</button>` : '';

async function aapi(path, body = {}) {
  let r;
  try {
    r = await fetch(API + '/api/' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, auth: ACC.token || undefined }),
    });
  } catch { throw new Error('NO_SERVER'); }
  let data = {};
  try { data = await r.json(); } catch { /* réponse non JSON */ }
  if (!r.ok) throw new Error(data.error || (r.status === 404 || r.status === 501 ? 'NO_SERVER' : 'Erreur serveur.'));
  return data;
}
const accMsg = e => e.message === 'NO_SERVER'
  ? 'Serveur injoignable (il se réveille peut-être : réessaie dans 30 secondes).' : e.message;

function setUser(user, token) {
  if (token !== undefined) { ACC.token = token || ''; store.set('auth', ACC.token); }
  ACC.user = user || null;
  const b = $('#btn-account');
  b.textContent = ACC.user ? ACC.user.name : 'Compte';
  b.classList.toggle('logged', !!ACC.user);
  const sub = $('#home-ranked-sub');
  if (sub) sub.textContent = ACC.user
    ? `${ACC.user.rank.name}${ACC.user.rank.tier === 'none' ? '' : ' · ' + ACC.user.mmr + ' MMR'} · parties à 4 ou 8`
    : 'Parties à 4 ou 8, MMR et rangs · compte requis';
}

const rankBadge = r => `<span class="rank-badge tier-${r.tier}">${esc(r.name)}</span>`;
const rankProgress = u => u.rank.next && u.rank.floor != null
  ? `<span class="rank-prog" title="Progression vers ${esc(u.rank.nextName)}"><i style="width:${Math.max(3, Math.min(100, (u.mmr - u.rank.floor) / (u.rank.next - u.rank.floor) * 100)).toFixed(0)}%"></i></span>` : '';
const fmtDate = t => new Date(t * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const fmtAgo = t => {
  const s = Date.now() / 1000 - t;
  if (s < 3600) return `il y a ${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return `il y a ${Math.round(s / 86400)} j`;
};
const fmtDur = s => s >= 3600 ? `${Math.floor(s / 3600)} h ${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}` : `${Math.round(s / 60)} min`;
const pct = (a, b) => b ? Math.round(a / b * 100) + ' %' : '–';

/* ---------- Connexion / inscription ---------- */
function openAccount(tab = 'login', note = '') {
  if (ACC.user && tab !== 'reset') return openProfile();
  showView('account');
  const v = $('#view-account');
  const forms = {
    login: `<form class="card acc-form" data-f="login">
        <label class="lbl" for="a-email">E-mail</label><input id="a-email" class="field" type="email" autocomplete="email" required>
        <label class="lbl" for="a-pw">Mot de passe</label><input id="a-pw" class="field" type="password" autocomplete="current-password" required>
        <button class="btn btn-primary btn-block">Se connecter</button>
        <button type="button" class="link-btn" data-tab="forgot">Mot de passe oublié ?</button></form>`,
    register: `<form class="card acc-form" data-f="register">
        <label class="lbl" for="a-email">E-mail</label><input id="a-email" class="field" type="email" autocomplete="email" required>
        <label class="lbl" for="a-name">Pseudo</label><input id="a-name" class="field" maxlength="16" autocomplete="nickname" required placeholder="3 à 16 caractères">
        <label class="lbl" for="a-pw">Mot de passe</label><input id="a-pw" class="field" type="password" autocomplete="new-password" minlength="8" required placeholder="8 caractères minimum">
        <button class="btn btn-primary btn-block">Créer mon compte</button>
        <p class="muted small">Ton e-mail sert uniquement à te connecter et à récupérer ton mot de passe. Il n'est jamais affiché.</p></form>`,
    forgot: `<form class="card acc-form" data-f="forgot">
        <p>Entre l'e-mail de ton compte : on t'envoie un lien pour choisir un nouveau mot de passe.</p>
        <label class="lbl" for="a-email">E-mail</label><input id="a-email" class="field" type="email" autocomplete="email" required>
        <button class="btn btn-primary btn-block">Envoyer le lien</button>
        <button type="button" class="link-btn" data-tab="login">Retour à la connexion</button></form>`,
    reset: `<form class="card acc-form" data-f="reset">
        <p>Choisis ton nouveau mot de passe.</p>
        <label class="lbl" for="a-pw">Nouveau mot de passe</label><input id="a-pw" class="field" type="password" autocomplete="new-password" minlength="8" required placeholder="8 caractères minimum">
        <button class="btn btn-primary btn-block">Enregistrer</button></form>`,
  };
  const tabs = tab === 'login' || tab === 'register'
    ? `<span class="seg acc-tabs"><button type="button" data-tab="login" aria-pressed="${tab === 'login'}">Connexion</button><button type="button" data-tab="register" aria-pressed="${tab === 'register'}">Inscription</button></span>` : '';
  const tw = (tab === 'login' || tab === 'register') && ACC.twitch
    ? `<div class="card">${twitchBtn(tab === 'register' ? 'Créer mon compte avec Twitch' : 'Se connecter avec Twitch')}<p class="muted small">Le plus rapide : pas de mot de passe, ton pseudo Twitch est repris.</p></div><div class="or-sep">ou avec un e-mail</div>` : '';
  v.innerHTML = `<h1 class="g-title">${tab === 'reset' ? 'Nouveau mot de passe' : 'Ton compte'}</h1>`
    + `<p class="pitch">${note || 'Un compte garde tes statistiques, ton MMR et donne accès à la ranked. On peut toujours jouer sans.'}</p>`
    + tw + tabs + forms[tab] + '<p id="acc-msg" class="g-msg warn" role="status"></p>';
  v.querySelector('input')?.focus();
}
$('#main').addEventListener('click', e => {
  const t = e.target.closest('#view-account [data-tab]');
  if (t) openAccount(t.dataset.tab);
  const tw = e.target.closest('[data-twitch]');
  if (tw) twitchConnect(tw);
});
// Après une connexion : reprendre ce qu'on voulait faire (rejoindre un live…), sinon le profil
function afterLogin() {
  const f = ACC.after; ACC.after = null;
  return f ? f() : openProfile();
}
$('#main').addEventListener('submit', async e => {
  const f = e.target.closest('.acc-form');
  if (!f) return;
  e.preventDefault();
  const val = id => f.querySelector('#' + id)?.value || '';
  const out = $('#acc-msg');
  const btn = f.querySelector('.btn-primary');
  out.className = 'g-msg warn'; out.textContent = '';
  btn.disabled = true;
  try {
    if (f.dataset.f === 'login') {
      const r = await aapi('auth/login', { email: val('a-email'), password: val('a-pw') });
      setUser(r.user, r.auth); toast(`Bienvenue ${r.user.name} !`); afterLogin();
    } else if (f.dataset.f === 'register') {
      const r = await aapi('auth/register', { email: val('a-email'), name: val('a-name'), password: val('a-pw') });
      setUser(r.user, r.auth); toast('Compte créé !'); afterLogin();
    } else if (f.dataset.f === 'forgot') {
      const r = await aapi('auth/forgot', { email: val('a-email') });
      out.className = 'g-msg';
      out.textContent = r.mail
        ? 'Si un compte existe avec cette adresse, un e-mail vient de partir. Pense à regarder dans les spams.'
        : 'L\'envoi d\'e-mails n\'est pas encore activé sur ce serveur : demande à l\'admin de te générer un lien.';
    } else if (f.dataset.f === 'reset') {
      const r = await aapi('auth/reset', { token: ACC.resetToken, password: val('a-pw') });
      ACC.resetToken = null;
      history.replaceState(null, '', location.pathname);
      setUser(r.user, r.auth); toast('Mot de passe changé.'); openProfile();
    }
  } catch (err) { out.textContent = accMsg(err); shake(f); }
  btn.disabled = false;
});

/* ---------- Profil et statistiques ---------- */
function mmrCurve(hist) {
  if (!hist || hist.length < 2) return '';
  const W = 340, H = 110, P = 22;
  const lo = Math.min(...hist), hi = Math.max(...hist), span = Math.max(20, hi - lo);
  const x = i => P + i * (W - 2 * P) / (hist.length - 1);
  const y = v => H - P - (v - lo) / span * (H - 2 * P);
  const pts = hist.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const dots = hist.map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="9" fill="transparent"><title>Partie ${i}: ${v} MMR</title></circle>`).join('');
  return `<svg class="curve" viewBox="0 0 ${W} ${H}" role="img" aria-label="Évolution du MMR sur les dernières parties classées">`
    + `<line x1="${P}" x2="${W - P}" y1="${y(lo)}" y2="${y(lo)}" stroke="var(--line-soft)" stroke-dasharray="3 3"/>`
    + `<text x="2" y="${y(hi) + 3}">${hi}</text><text x="2" y="${y(lo) + 3}">${lo}</text>`
    + `<polyline points="${pts}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>`
    + `<circle cx="${x(hist.length - 1)}" cy="${y(hist[hist.length - 1])}" r="4" fill="var(--accent)"/>${dots}</svg>`;
}
function statsHtml(st, own) {
  const u = st.user, t = st.total;
  const modes = st.modes.map(m => `<tr><td>${esc(m.label)}</td><td>${m.played}</td><td>${m.key === 'chrono' ? '–' : pct(m.won, m.played)}</td>`
    + `<td>${m.played ? fmt(m.guesses / m.played, 1) : '–'}</td><td>${m.best ?? '–'}</td></tr>`).join('');
  const recent = st.recent.map(r => `<tr><td>${esc(r.mode)}${r.word && r.kind !== 'ranked' ? ` <span class="muted small">« ${esc(r.word)} »</span>` : ''}</td>`
    + `<td>${r.players > 1 ? `${r.place}<sup>e</sup>/${r.players}` : r.won ? 'Gagné' : '–'}</td><td>${r.guesses}</td>`
    + `<td>${r.mmrDelta != null ? `<span class="delta ${r.mmrDelta >= 0 ? 'up' : 'down'}">${r.mmrDelta >= 0 ? '+' : ''}${r.mmrDelta}</span>` : ''}</td>`
    + `<td class="muted small">${fmtAgo(r.at)}</td></tr>`).join('');
  const nextRank = u.rank.tier === 'none'
    ? `<span class="muted small">Placement : encore ${u.rank.left} partie${u.rank.left > 1 ? 's' : ''} classée${u.rank.left > 1 ? 's' : ''} avant d'avoir un rang</span>`
    : u.rank.next ? `<span class="muted small">${esc(u.rank.nextName)} à ${u.rank.next} MMR (encore ${u.rank.next - u.mmr})</span>${rankProgress(u)}` : '';
  return `<div class="card rank-card"><div>${rankBadge(u.rank)}<div class="mmr-big">${u.mmr}<small> MMR</small></div>${nextRank}</div>`
    + `<div class="rank-side"><div class="stat"><b>${u.rankedGames}</b><span>parties classées</span></div>`
    + `<div class="stat"><b class="${st.weekly >= 0 ? 'up' : 'down'}">${st.weekly >= 0 ? '+' : ''}${st.weekly}</b><span>cette semaine</span></div></div>`
    + (st.mmrHistory.length > 1 ? `<div class="rank-curve">${mmrCurve(st.mmrHistory)}</div>` : '') + '</div>'
    + `<div class="statrow"><div class="stat"><b>${t.played}</b><span>parties</span></div><div class="stat"><b>${pct(t.won, t.played)}</b><span>victoires</span></div>`
    + `<div class="stat"><b>${t.guesses}</b><span>mots proposés</span></div><div class="stat"><b>${fmtDur(t.time)}</b><span>de jeu</span></div></div>`
    + (modes ? `<h3>Par mode</h3><table class="mode-table"><thead><tr><th>Mode</th><th>Parties</th><th>Victoires</th><th>Coups moy.</th><th>Record</th></tr></thead><tbody>${modes}</tbody></table>` : '')
    + (recent ? `<h3>Dernières parties</h3><table class="mode-table"><thead><tr><th>Partie</th><th>Résultat</th><th>Coups</th><th>MMR</th><th></th></tr></thead><tbody>${recent}</tbody></table>`
      : `<p class="muted">${own ? 'Aucune partie enregistrée pour l\'instant : lance une partie, elle apparaîtra ici.' : 'Aucune partie enregistrée.'}</p>`);
}
async function openProfile() {
  if (!ACC.user) return openAccount('login');
  showView('profile');
  const v = $('#view-profile');
  const u = ACC.user;
  v.innerHTML = `<div class="profile-head"><h1 class="g-title">${esc(u.name)}</h1>`
    + `<div class="profile-actions"><button class="btn btn-small btn-primary" data-p="ranked">Ranked</button><button class="btn btn-small" data-p="board">Classement</button>`
    + (u.admin ? '<button class="btn btn-small" data-p="admin">Admin</button>' : '')
    + '<button class="btn btn-small" data-p="logout">Se déconnecter</button></div></div>'
    + '<div id="p-stats"><p class="muted">Chargement des statistiques…</p></div>'
    + `<details class="card acc-edit"><summary class="card-title">Modifier mon compte</summary>
        <form class="acc-inline" data-e="name"><label class="lbl" for="p-name">Pseudo</label><div class="row"><input id="p-name" class="field" maxlength="16" value="${esc(u.name)}"><button class="btn">Changer</button></div></form>`
    + (u.email ? `<form class="acc-inline" data-e="password"><label class="lbl" for="p-old">Mot de passe actuel</label><input id="p-old" class="field" type="password" autocomplete="current-password">
        <label class="lbl" for="p-new">Nouveau mot de passe</label><div class="row"><input id="p-new" class="field" type="password" autocomplete="new-password" minlength="8"><button class="btn">Changer</button></div></form>
        <p class="muted small">E-mail du compte : ${esc(u.email)}</p>` : '')
    + (u.twitch ? `<p class="tw-name">${u.avatar ? `<img src="${esc(u.avatar)}" alt="">` : ''}<span>Compte Twitch lié : <b>${esc(u.twitch)}</b></span></p>`
      : ACC.twitch ? `<div class="acc-inline">${twitchBtn('Lier mon compte Twitch')}<p class="muted small">Pour te connecter aussi avec Twitch et lancer des parties avec ton chat.</p></div>` : '')
    + '</details>';
  try { $('#p-stats').innerHTML = statsHtml(await aapi('stats/me'), true); }
  catch (e) { $('#p-stats').innerHTML = `<p class="g-msg warn">${esc(accMsg(e))}</p>`; }
}
$('#view-profile').addEventListener('click', async e => {
  const b = e.target.closest('[data-p]'); if (!b) return;
  const a = b.dataset.p;
  if (a === 'ranked') openRanked();
  else if (a === 'board') openBoard();
  else if (a === 'admin') openAdmin();
  else if (a === 'logout') {
    try { await aapi('auth/logout'); } catch { /* déjà déconnecté */ }
    setUser(null, ''); toast('Déconnecté.'); goHome();
  }
});
$('#view-profile').addEventListener('submit', async e => {
  const f = e.target.closest('.acc-inline'); if (!f) return;
  e.preventDefault();
  try {
    if (f.dataset.e === 'name') { const r = await aapi('auth/name', { name: $('#p-name').value }); setUser(r.user); toast('Pseudo changé.'); openProfile(); }
    else { await aapi('auth/password', { old: $('#p-old').value, password: $('#p-new').value }); toast('Mot de passe changé.'); f.reset(); }
  } catch (err) { toast(accMsg(err)); }
});
async function openPlayer(id) {
  try {
    const st = await aapi('stats/player', { id });
    openDialog(`<h2>${esc(st.user.name)}</h2>${statsHtml(st, false)}`);
  } catch (e) { toast(accMsg(e)); }
}

/* ---------- Ranked ---------- */
function stopPoll() { clearTimeout(ACC.poll); ACC.poll = null; }
function openRanked(size, autoJoin = false) {
  stopPoll();
  if (size) ACC.size = size;
  showView('ranked');
  const v = $('#view-ranked');
  const head = '<h1 class="g-title">Ranked</h1>';
  if (!ACC.user) {
    v.innerHTML = head + '<div class="card"><p>La ranked demande un compte : c\'est lui qui garde ton MMR et ton rang.</p>'
      + '<div class="row"><button class="btn btn-primary" data-r="login">Se connecter</button><button class="btn" data-r="register">Créer un compte</button></div></div>';
    return;
  }
  const u = ACC.user;
  v.innerHTML = head
    + `<div class="card rank-card"><div>${rankBadge(u.rank)}<div class="mmr-big">${u.mmr}<small> MMR</small></div>${rankProgress(u)}</div>`
    + `<div class="rank-side muted small">Course classique, chacun pour soi : le premier qui trouve le mot gagne. ${10} minutes, sans indice, mots des autres cachés.
       Tu gagnes ou perds du MMR selon ta place, le niveau des autres et ta performance. <button class="link-btn" data-r="rules">Comment est calculé le MMR ?</button></div></div>`
    + `<div class="card"><h2 class="card-title">Taille de la partie</h2>`
    + `<span class="seg" id="r-size"><button type="button" data-size="4" aria-pressed="${ACC.size === 4}">4 joueurs</button><button type="button" data-size="8" aria-pressed="${ACC.size === 8}">8 joueurs</button></span>`
    + `<div id="r-state" class="r-state"></div>`
    + `<div class="row"><button class="btn btn-primary" id="r-go">Lancer la recherche</button><button class="btn" id="r-cancel" hidden>Annuler</button></div></div>`
    + `<p class="muted small">Pas assez de monde ? Après 1 minute d'attente, la partie démarre avec les joueurs présents (2 minimum).</p>`;
  if (autoJoin) joinRanked(); else pollRanked(false);
}
async function joinRanked() {
  try { renderRanked(await aapi('ranked/join', { size: ACC.size, token: myToken() })); }
  catch (e) { $('#r-state').innerHTML = `<p class="g-msg warn">${esc(accMsg(e))}</p>`; }
}
async function pollRanked(loop = true) {
  if ($('#view-ranked').hidden) { aapi('ranked/leave').catch(() => {}); return stopPoll(); }
  try { renderRanked(await aapi('ranked/status')); }
  catch (e) { if (!loop) return; }
}
function renderRanked(st) {
  stopPoll();
  if ($('#view-ranked').hidden) return;
  const box = $('#r-state'), go = $('#r-go'), cancel = $('#r-cancel');
  if (st.state === 'matched') {
    box.innerHTML = '<p class="r-found">Partie trouvée !</p>';
    playWin(); vibrate([60, 40, 60]);
    setTimeout(() => enterRoom(st.code), 600);
    return;
  }
  if (st.state === 'waiting') {
    const left = Math.max(0, st.fallback - st.waited);
    box.innerHTML = `<div class="r-wait"><span class="spinner small" aria-hidden="true"></span><b>${st.count}/${st.size} joueurs</b>`
      + `<span class="muted small">${fmtTime(st.waited * 1000)} d'attente${st.count >= 2 && left > 0 ? ` · départ dans ${left} s au plus tard` : ''}</span></div>`;
    go.hidden = true; cancel.hidden = false;
    ACC.poll = setTimeout(pollRanked, 2000);
    return;
  }
  const q = st.queues || {};
  box.innerHTML = `<p class="muted small">En file en ce moment : ${q['4'] || 0} pour les parties à 4, ${q['8'] || 0} pour les parties à 8.</p>`;
  go.hidden = false; cancel.hidden = true;
}
$('#view-ranked').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.r === 'rules') { openHelp(); setTimeout(() => $('.rank-rules')?.scrollIntoView({ block: 'start' }), 50); return; }
  if (b.dataset.r) return openAccount(b.dataset.r, 'Connecte-toi pour jouer en ranked.');
  if (b.dataset.size) {
    ACC.size = Number(b.dataset.size);
    for (const x of document.querySelectorAll('#r-size button')) x.setAttribute('aria-pressed', String(x === b));
    if (!$('#r-cancel').hidden) joinRanked(); // déjà en file : on change de file
    return;
  }
  if (b.id === 'r-go') joinRanked();
  if (b.id === 'r-cancel') { stopPoll(); try { await aapi('ranked/leave'); } catch { /* rien */ } pollRanked(false); }
});
window.openRanked = openRanked;
Object.assign(OPENERS, { stream: () => openStream(), account: () => openAccount('login'), profile: () => openProfile(), ranked: () => openRanked(),
  board: () => openBoard(), admin: () => openAdmin() });

/* ---------- Classements ---------- */
async function openBoard(kind = ACC.boardKind) {
  ACC.boardKind = kind;
  showView('board');
  const v = $('#view-board');
  v.innerHTML = `<h1 class="g-title">Classement</h1><span class="seg" id="b-kind"><button type="button" data-k="week" aria-pressed="${kind === 'week'}">Cette semaine</button><button type="button" data-k="all" aria-pressed="${kind === 'all'}">Général</button></span>`
    + '<div id="b-list" class="card"><p class="muted">Chargement…</p></div>';
  try {
    const r = await aapi('leaderboard', { kind });
    const me = ACC.user?.id;
    const rows = r.rows.map((x, i) => `<tr class="${x.id === me ? 'me' : ''}" data-id="${x.id}"><td>${i + 1}</td><td><button class="link-btn" data-player="${x.id}">${esc(x.name)}</button></td>`
      + `<td>${rankBadge(x.rank)}</td><td>${kind === 'week' ? `<b class="${x.points >= 0 ? 'up' : 'down'}">${x.points >= 0 ? '+' : ''}${x.points}</b>` : `<b>${x.mmr}</b>`}</td>`
      + `<td>${x.games}${kind === 'week' ? ` <span class="muted small">(${x.wins} V)</span>` : ''}</td></tr>`).join('');
    const since = r.since ? `<p class="muted small">Points de MMR gagnés en ranked depuis lundi ${fmtDate(r.since)}. Remise à zéro chaque lundi.</p>` : '<p class="muted small">MMR actuel des joueurs ayant joué au moins une partie classée.</p>';
    $('#b-list').innerHTML = rows
      ? since + `<table class="mode-table board"><thead><tr><th>#</th><th>Joueur</th><th>Rang</th><th>${kind === 'week' ? 'Points' : 'MMR'}</th><th>Parties</th></tr></thead><tbody>${rows}</tbody></table>`
      : since + '<p>Personne pour l\'instant. Lance une ranked pour ouvrir le bal !</p>';
  } catch (e) { $('#b-list').innerHTML = `<p class="g-msg warn">${esc(accMsg(e))}</p>`; }
}
$('#view-board').addEventListener('click', e => {
  const k = e.target.closest('[data-k]'); if (k) return openBoard(k.dataset.k);
  const p = e.target.closest('[data-player]'); if (p) openPlayer(Number(p.dataset.player));
});

/* ---------- Tableau de bord admin ---------- */
function barChart(data, key, label, hours = false) {
  // une seule série : barres fines à bout arrondi, valeur au survol
  const W = 340, H = 120, P = 18, n = data.length;
  const max = Math.max(1, ...data.map(d => d[key]));
  const bw = (W - 2 * P) / n;
  const bars = data.map((d, i) => {
    const h = d[key] / max * (H - 2 * P), x = P + i * bw + 2, w = Math.max(2, bw - 4), y = H - P - h;
    return `<g><rect class="hit" x="${P + i * bw}" y="${P}" width="${bw}" height="${H - 2 * P}" fill="transparent"/>`
      + (d[key] ? `<path d="M${x},${H - P}V${y + 3}q0,-3 3,-3h${w - 6}q3,0 3,3V${H - P}Z" fill="var(--ink)"/>` : '')
      + `<title>${hours ? d.label : d.day.slice(5).split('-').reverse().join('/')} : ${d[key]} ${label}</title></g>`;
  }).join('');
  const tickAt = hours ? [0, 6, 12, 18, 23] : [0, n - 1];
  const ticks = tickAt.map(i => `<text x="${P + i * bw + bw / 2}" y="${H - 4}" text-anchor="middle">${hours ? data[i].label : data[i].day.slice(5).split('-').reverse().join('/')}</text>`).join('');
  return `<svg class="curve bars" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label} ${hours ? 'par heure' : 'par jour sur 14 jours'}">`
    + `<line x1="${P}" x2="${W - P}" y1="${H - P}" y2="${H - P}" stroke="var(--line-soft)"/><text x="2" y="${P + 3}">${max}</text>${bars}${ticks}</svg>`;
}
function hoursChart(utc) {
  const off = -new Date().getTimezoneOffset() / 60; // heure locale = UTC + décalage
  const local = Array.from({ length: 24 }, (_, h) => utc[((h - off) % 24 + 24) % 24] || 0);
  return barChart(local.map((n, h) => ({ day: `0000-00-${String(h).padStart(2, '0')}`, n, label: `${h} h` })), 'n', 'parties', true);
}
function hbars(rows, labelKey, valKey) {
  const max = Math.max(1, ...rows.map(r => r[valKey]));
  return `<div class="hbars">${rows.map(r => `<div class="hb"><span class="hb-l">${esc(r[labelKey])}</span>`
    + `<span class="hb-bar"><i style="width:${(r[valKey] / max * 100).toFixed(1)}%"></i></span><b>${r[valKey]}</b></div>`).join('')}</div>`;
}
async function openAdmin() {
  if (!ACC.user?.admin) return openProfile();
  showView('admin');
  const v = $('#view-admin');
  v.innerHTML = '<div class="profile-head"><h1 class="g-title">Tableau de bord</h1><div class="profile-actions"><button class="btn btn-small" data-a="refresh">Actualiser</button></div></div><div id="ad-body"><p class="muted">Chargement…</p></div>';
  let d;
  try { d = await aapi('admin/dashboard'); }
  catch (e) { $('#ad-body').innerHTML = `<p class="g-msg warn">${esc(accMsg(e))}</p>`; return; }
  const L = d.live, U = d.users, G = d.games;
  const tile = (n, l) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`;
  const kindLabel = { solo: 'Solo', multi: 'Multi', ranked: 'Ranked' };
  const wordTable = (rows, title) => `<div class="card"><h2 class="card-title">${title}</h2>${rows.length
    ? `<table class="mode-table"><thead><tr><th>Mot</th><th>Parties</th><th>Trouvé</th><th>Coups moy.</th></tr></thead><tbody>${rows.map(r =>
      `<tr><td>${esc(r.word)}</td><td>${r.plays}</td><td>${r.winRate} %</td><td>${r.avgGuesses}</td></tr>`).join('')}</tbody></table>`
    : '<p class="muted small">Il faut au moins 3 parties sur un même mot.</p>'}</div>`;
  $('#ad-body').innerHTML =
    `<h2 class="section-label">En direct</h2><div class="statrow">${tile(L.online, 'joueurs connectés')}${tile(L.playing, 'parties en cours')}${tile(L.ranked, 'ranked en cours')}${tile((L.queue['4'] || 0) + (L.queue['8'] || 0), 'en file ranked')}${tile(d.visitorsToday, 'visiteurs aujourd\'hui')}</div>`
    + `<h2 class="section-label">Joueurs</h2><div class="statrow">${tile(U.total, 'comptes')}${tile(U.new7, 'nouveaux (7 j)')}${tile(U.active1, 'actifs (24 h)')}${tile(U.active7, 'actifs (7 j)')}${tile(U.banned, 'suspendus')}</div>`
    + `<h2 class="section-label">Parties</h2><div class="statrow">${tile(G.total, 'parties')}${tile(G.today, 'dernières 24 h')}${tile(G.week, '7 jours')}${tile(G.plays, 'participations')}${tile(G.guesses, 'mots proposés')}${tile(G.avgGuessesWin ?? '–', 'coups moyens pour trouver')}</div>`
    + `<div class="m-split"><div class="card"><h2 class="card-title">Parties par jour</h2>${barChart(d.daily.map(x => ({ ...x, games: x.solo + x.multi + x.ranked })), 'games', 'parties')}`
    + `<p class="muted small">14 derniers jours · ${d.daily.reduce((a, x) => a + x.solo, 0)} solo, ${d.daily.reduce((a, x) => a + x.multi, 0)} multi, ${d.daily.reduce((a, x) => a + x.ranked, 0)} ranked</p></div>`
    + `<div class="card"><h2 class="card-title">Visiteurs uniques par jour</h2>${barChart(d.daily, 'visitors', 'visiteurs')}<p class="muted small">Navigateurs différents ayant ouvert le jeu.</p></div></div>`
    + `<div class="m-split"><div class="card"><h2 class="card-title">Joueurs par rang</h2>${hbars(d.rankDist.filter(r => r.n || r.tier !== 'none'), 'name', 'n')}<p class="muted small">Comptes ayant joué au moins une ranked.</p></div>`
    + `<div class="card"><h2 class="card-title">Heures de pointe</h2>${hoursChart(d.hoursUtc)}<p class="muted small">Parties lancées par heure (30 derniers jours, ton heure locale).</p></div></div>`
    + `<div class="card"><h2 class="card-title">Parties par mode</h2>${d.modes.length ? hbars(d.modes.map(m => ({ l: `${kindLabel[m.kind] || m.kind} · ${m.mode}`, n: m.n })), 'l', 'n') : '<p class="muted small">Aucune partie.</p>'}</div>`
    + `<div class="m-split">${wordTable(d.wordsHard, 'Mots les plus durs')}${wordTable(d.wordsEasy, 'Mots les plus faciles')}</div>`
    + `<div class="m-split">${wordTable(d.wordsPlayed, 'Mots secrets les plus joués')}`
    + `<div class="card"><h2 class="card-title">Mots les plus proposés</h2>${d.guessedTop.length ? `<div class="chips">${d.guessedTop.map(w => `<span class="chip">${esc(w.word)} <b>${w.n}</b></span>`).join('')}</div>` : '<p class="muted small">Rien pour l\'instant.</p>'}</div></div>`
    + `<div class="card"><h2 class="card-title">Mots retirés</h2><p class="muted small">Un mot retiré ne sort plus comme mot secret (solo et multi). Il reste jouable comme proposition.</p>`
    + `<form id="ad-word" class="row"><input class="field" id="ad-word-in" placeholder="Mot à retirer"><button class="btn">Retirer</button></form>`
    + `<div class="chips">${d.bannedWords.map(w => `<span class="chip">${esc(w.word)} <button class="link-btn" data-unban-word="${esc(w.word)}" aria-label="Remettre ${esc(w.word)}">✕</button></span>`).join('') || '<span class="muted small">Aucun.</span>'}</div></div>`
    + `<div class="card"><h2 class="card-title">Joueurs</h2><form id="ad-search" class="row"><input class="field" id="ad-q" placeholder="Pseudo ou e-mail"><button class="btn">Chercher</button></form><div id="ad-users">${usersTable(d.recentUsers)}</div></div>`
    + `<div class="card"><h2 class="card-title">Joueurs les plus actifs</h2>${d.topPlayers.length ? hbars(d.topPlayers, 'name', 'games') : '<p class="muted small">Aucun.</p>'}</div>`;
}
function usersTable(users) {
  if (!users.length) return '<p class="muted small">Aucun joueur.</p>';
  return `<div class="table-scroll"><table class="mode-table"><thead><tr><th>Joueur</th><th>E-mail</th><th>Parties</th><th>MMR</th><th>Vu</th><th></th></tr></thead><tbody>${users.map(u =>
    `<tr class="${u.banned ? 'banned' : ''}"><td><button class="link-btn" data-player="${u.id}">${esc(u.name)}</button>${u.admin ? ' <span class="badge">admin</span>' : ''}${u.banned ? ' <span class="badge alt">suspendu</span>' : ''}</td>`
    + `<td class="small">${String(u.email).startsWith('twitch:') ? 'Twitch' : esc(u.email)}</td><td>${u.games}</td><td>${u.mmr}</td><td class="small muted">${fmtAgo(u.lastSeen)}</td>`
    + `<td class="actions">${u.admin ? '' : `<button class="btn btn-small" data-ban="${u.id}" data-v="${u.banned ? 0 : 1}">${u.banned ? 'Réactiver' : 'Suspendre'}</button>`}`
    + `<button class="btn btn-small" data-reset="${u.id}">Lien mot de passe</button></td></tr>`).join('')}</tbody></table></div>`;
}
$('#view-admin').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  try {
    if (b.dataset.a === 'refresh') return openAdmin();
    if (b.dataset.player) return openPlayer(Number(b.dataset.player));
    if (b.dataset.ban) {
      if (b.dataset.v === '1' && !confirm('Suspendre ce joueur ? Il sera déconnecté et ne pourra plus se connecter.')) return;
      await aapi('admin/ban', { id: Number(b.dataset.ban), banned: b.dataset.v === '1' });
      toast(b.dataset.v === '1' ? 'Joueur suspendu.' : 'Joueur réactivé.');
      return searchUsers();
    }
    if (b.dataset.reset) {
      const r = await aapi('admin/reset_link', { id: Number(b.dataset.reset) });
      openDialog(`<h2>Lien de nouveau mot de passe</h2><p>Valable 24 h. Envoie-le au joueur (par message privé).</p><input class="field" readonly value="${esc(r.link)}"><div class="dlg-actions"><button class="btn btn-primary" data-copy>Copier</button></div>`,
        body => body.addEventListener('click', ev => { if (ev.target.closest('[data-copy]')) copy(r.link); }));
      return;
    }
    if (b.dataset.unbanWord) {
      const r = await aapi('admin/word', { word: b.dataset.unbanWord, banned: false });
      toast(`« ${r.word} » remis.`); return openAdmin();
    }
  } catch (err) { toast(accMsg(err)); }
});
$('#view-admin').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    if (e.target.id === 'ad-word') {
      const w = $('#ad-word-in').value.trim(); if (!w) return;
      const r = await aapi('admin/word', { word: w, banned: true });
      toast(`« ${r.word} » ne sortira plus comme mot secret.`); openAdmin();
    } else if (e.target.id === 'ad-search') searchUsers();
  } catch (err) { toast(accMsg(err)); }
});
async function searchUsers() {
  const r = await aapi('admin/users', { q: $('#ad-q')?.value || '' });
  $('#ad-users').innerHTML = usersTable(r.users);
}

/* ---------- Statistiques des parties solo ---------- */
window.onSoloEnd = G => {
  if (!API && location.protocol === 'file:') return;
  const found = G.found || [];
  aapi('solo', {
    vid: VID, mode: G.mode,
    word: G.mode === 'chrono' ? null : G.sec?.idx ?? null,
    won: !!G.won, score: G.score || 0,
    guesses: G.count + found.reduce((a, f) => a + (f.coups || 0), 0),
    hints: G.hints.length, duration: Math.round((G.endTime || 0) / 1000),
    words: G.guesses.filter(g => !g.hint).map(g => g.idx).slice(0, 300),
  }).then(() => { if (ACC.user) ACC.statsDirty = true; }).catch(() => { /* hors ligne : tant pis pour la stat */ });
};

/* ---------- Navigation et démarrage ---------- */
$('#btn-account').addEventListener('click', () => (ACC.user ? openProfile() : openAccount('login')));
$('#home-ranked').addEventListener('click', () => openRanked());
$('#home-board').addEventListener('click', () => openBoard());
$('#home-stream').addEventListener('click', () => openStream());

/* ---------- Mode streamer ---------- */
const STREAM = { mode: 'course', level: 'courant', time: 0, hints: true };
function openStream() {
  showView('stream');
  const v = $('#view-stream'), u = ACC.user;
  const seg = (key, opts) => `<span class="seg" data-skey="${key}">${opts.map(([val, l]) =>
    `<button type="button" data-v="${val}" aria-pressed="${String(STREAM[key]) === String(val)}">${l}</button>`).join('')}</span>`;
  let body;
  if (!ACC.twitch) body = '<div class="card"><p>La connexion Twitch n\'est pas encore activée sur ce serveur.</p></div>';
  else if (!u || !u.twitch) {
    body = `<div class="card"><h2 class="card-title">1. Connecte ta chaîne Twitch</h2>`
      + `<p class="muted small">Ton lien de partie sera à ton nom de chaîne, et tes viewers se connectent eux aussi avec Twitch en un clic.</p>`
      + twitchBtn(u ? 'Lier mon compte Twitch' : 'Se connecter avec Twitch') + '</div>';
  } else {
    const link = `${location.origin}${location.pathname}?live=${encodeURIComponent(u.twitch)}`;
    body = `<div class="card"><h2 class="card-title">Ta partie</h2>`
      + `<p class="tw-name">${u.avatar ? `<img src="${esc(u.avatar)}" alt="">` : ''}<span>Chaîne <b>${esc(u.twitch)}</b></span></p>`
      + `<div class="setting"><span>Format</span>${seg('mode', [['course', 'Course'], ['coop', 'Coop']])}</div>`
      + `<p class="muted small">${STREAM.mode === 'course' ? 'Course : chaque viewer joue pour lui, le premier qui trouve gagne. Les mots des autres sont cachés.'
        : 'Coop : tout le chat cherche ensemble, l\'historique est commun et chaque mot affiche son auteur.'}</p>`
      + `<div class="setting"><span>Mots</span>${seg('level', [['courant', 'Courants'], ['difficile', 'Rares']])}</div>`
      + `<div class="setting"><span>Limite de temps</span>${seg('time', [[0, 'Aucune'], [3, '3 min'], [5, '5 min'], [10, '10 min']])}</div>`
      + `<div class="setting"><span>Indices</span>${seg('hints', [[true, 'Oui'], [false, 'Non']])}</div>`
      + `<button class="btn btn-primary btn-block" data-s="create">Ouvrir la partie</button></div>`
      + `<div class="card"><h2 class="card-title">Le lien pour ton chat</h2><div class="live-link"><code>${esc(link)}</code><button class="btn btn-small" data-s="copy">Copier</button></div>`
      + `<p class="muted small">Le lien reste le même à chaque live : tu peux le mettre dans une commande de ton bot (!thermots).</p></div>`;
  }
  v.innerHTML = '<h1 class="g-title">Mode streamer</h1>'
    + '<p class="pitch">Ton chat joue avec toi, sur le site : chacun propose ses mots de son côté et tu vois le classement en direct à l\'écran.</p>'
    + body
    + `<div class="card"><h2 class="card-title">Comment ça marche</h2><ol class="stream-steps">`
    + '<li>Tu ouvres la partie et tu partages le lien dans ton chat.</li>'
    + '<li>Les viewers l\'ouvrent et se connectent avec Twitch (un clic, pas de mot de passe).</li>'
    + '<li>Tu lances : jusqu\'à 500 joueurs, le bandeau affiche le top 30 en direct.</li>'
    + '<li>À la fin, tout le monde voit le classement et sa place. Tu relances un mot quand tu veux.</li></ol></div>';
}
$('#view-stream').addEventListener('click', async e => {
  const sb = e.target.closest('[data-skey] button');
  if (sb) {
    const key = sb.parentElement.dataset.skey, val = sb.dataset.v;
    STREAM[key] = key === 'time' ? Number(val) : key === 'hints' ? val === 'true' : val;
    return openStream();
  }
  const b = e.target.closest('[data-s]'); if (!b) return;
  const u = ACC.user;
  if (b.dataset.s === 'copy') return copy(`${location.origin}${location.pathname}?live=${encodeURIComponent(u.twitch)}`);
  b.disabled = true;
  try {
    const r = await aapi('stream/create', { token: myToken(), settings: { ...STREAM } });
    enterRoom(r.code);
  } catch (err) { toast(accMsg(err)); b.disabled = false; }
});
// Viewer : ?live=chaine → on retrouve la partie du streamer et on la rejoint (compte requis)
async function joinLive(login) {
  if (!ACC.user) {
    ACC.after = () => joinLive(login);
    return openAccount('login', `Connecte-toi pour jouer avec <b>${esc(login)}</b> : avec Twitch, c'est un clic.`);
  }
  try {
    const r = await aapi('stream/find', { login });
    const j = await api('join', { name: ACC.user.name, code: r.code });
    enterRoom(j.code);
  } catch (e) {
    goHome();
    toast(accMsg(e));
  }
}
window.openStream = openStream;

async function hello(tries = 0) {
  try {
    const r = await aapi('hello', { vid: VID });
    if (Array.isArray(r.banned)) BANNED = new Set(r.banned);
    ACC.mail = !!r.mail;
    ACC.twitch = !!r.twitch;
    if (ACC.token && !r.user) setUser(null, ''); // session expirée
    else setUser(r.user);
    if (ACC.twitchError) { toast(ACC.twitchError); ACC.twitchError = ''; }
    if (ACC.twitchWelcome && r.user) { toast(`Connecté avec Twitch : bienvenue ${r.user.name} !`); ACC.twitchWelcome = false; }
    if (!$('#view-stream').hidden) openStream();
    if (!$('#view-account').hidden && !ACC.user) openAccount('login');
  } catch {
    // serveur endormi (offre gratuite) : on réessaie le temps qu'il se réveille
    if (tries < 4) setTimeout(() => hello(tries + 1), 15000);
  }
}
setUser(null);
const prevReady = window.onBrulantReady;
window.onBrulantReady = () => {
  const reset = new URLSearchParams(location.search).get('reset');
  const p = hello();
  if (reset) {
    ACC.resetToken = reset;
    openAccount('reset', 'Choisis ton nouveau mot de passe Thermots.');
    return true;
  }
  const live = new URLSearchParams(location.search).get('live');
  if (live && !tabStore.get('room', '')) {
    p.finally(() => joinLive(live.slice(0, 30)));
    return true;
  }
  if (ACC.twitchWelcome && !ACC.after) {
    // retour de Twitch sans live à rejoindre : on montre le profil (ou le mode streamer si on en venait)
    p.finally(() => { if (ACC.user) (store.get('afterTwitch', '') === 'stream' ? openStream() : openProfile()); store.set('afterTwitch', ''); });
    return true;
  }
  if (ACC.token) {
    // on attend de savoir qui est connecté avant de rejoindre un salon (pseudo du compte)
    const code = new URLSearchParams(location.search).get('salon') || tabStore.get('room', '');
    if (code && prevReady) { p.finally(() => prevReady()); return true; }
  }
  return prevReady ? prevReady() : false;
};
