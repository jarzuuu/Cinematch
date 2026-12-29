import * as db from './db.js';
import { icon } from './icons.js';
import * as tmdb from './tmdb.js';
import * as pick from './pick.js';
import { draw, news, full } from './draw.js';
import { parseFile, importRatings, saveMatch } from './import.js';
import { onShake, askMotionPermission } from './shake.js';

const VERSION = '0.5.0';
const $ = (s, el = document) => el.querySelector(s);
const view = $('#view'), tabs = $('#tabs'), dialog = $('#dialog'), pop = $('#pop');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const state = { userId: null, data: null, tab: 'draw', result: null, busy: false, importing: false, providers: null,
  news: null, opts: { series: false, together: false, favor: false, evening: false, short: false, fromList: false, themes: [] } };

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
}
const ERRORS = {
  'Invalid login credentials': 'Zły e-mail lub hasło', 'Email not confirmed': 'Najpierw potwierdź e-mail',
  'User already registered': 'To konto już istnieje',
};
function fail(e) {
  console.error(e);
  const m = e?.message || String(e);
  toast(ERRORS[m] || (/film_/.test(m) && /(not exist|schema cache)/.test(m) ? 'Brak tabel: uruchom plik SQL w Supabase' : m));
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { fail(e); } };

async function refresh() {
  state.data = await db.loadHousehold(state.userId);
  if (!state.data) state.news = null;
  if (state.data) tmdb.setToken(state.data.settings.tmdb_token);
  render();
}
const myRatings = () => state.data.ratings.filter((r) => r.user_id === state.userId);
const sameAs = (a) => (b) => pick.key(a) === pick.key(b);
const titleOf = (ref) => state.data.titles.find(sameAs(ref));
const myProfile = () => state.data.profiles.find((p) => p.user_id === state.userId) || {};

function render() {
  tabs.hidden = !state.data;
  if (!state.userId) return renderAuth();
  if (!state.data) return renderHousehold();
  for (const b of tabs.children) {
    if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  ({ draw: renderDraw, news: renderNews, library: renderLibrary, profile: renderProfile, settings: renderSettings })[state.tab]();
}

/* ---------- logowanie i dom ---------- */
function renderAuth() {
  view.innerHTML = `<form class="card" id="auth">
    <h2 style="margin-top:0">Zaloguj się</h2><p class="muted">To samo konto co w Chef.</p>
    <input name="email" type="email" placeholder="E-mail" autocomplete="email" required>
    <input name="password" type="password" placeholder="Hasło" autocomplete="current-password" minlength="6" required>
    <div class="row"><button class="primary" value="in">Zaloguj</button><button value="up">Załóż konto</button></div></form>`;
  $('#auth').onsubmit = guard(async (ev) => {
    ev.preventDefault();
    const { email, password } = Object.fromEntries(new FormData(ev.target));
    const up = ev.submitter?.value === 'up';
    const { error } = up
      ? await db.sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } })
      : await db.sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (up) toast('Sprawdź skrzynkę i potwierdź e-mail');
  });
}

function renderHousehold() {
  view.innerHTML = `<p class="muted">Jeśli masz już dom w Chef, pojawi się tu sam. Nie zakładaj drugiego.</p>
    <form class="card" id="join"><h2 style="margin-top:0">Dołącz po kodzie</h2>
      <input name="code" placeholder="Kod zaproszenia" required><input name="name" placeholder="Twoje imię" required>
      <button class="primary">Dołącz</button></form>
    <form class="card" id="create"><h2 style="margin-top:0">Nowy dom</h2>
      <input name="home" placeholder="Nazwa domu" required><input name="name" placeholder="Twoje imię" required>
      <button>Utwórz</button></form>
    <p class="center"><button id="logout">Wyloguj</button></p>`;
  $('#join').onsubmit = guard(async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    await db.rpc('join_household', { p_code: f.get('code').trim(), p_display_name: f.get('name').trim() });
    await refresh();
  });
  $('#create').onsubmit = guard(async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    await db.rpc('create_household', { p_name: f.get('home').trim(), p_adults: 2, p_kids: 0, p_display_name: f.get('name').trim() });
    await refresh();
  });
  $('#logout').onclick = () => db.sb.auth.signOut();
}

/* ---------- losowanie ---------- */
const chip = (attr, value, label, on) => `<button class="chip" ${attr}="${value}" aria-pressed="${on}">${esc(label)}</button>`;

function renderDraw() {
  const o = state.opts, { data } = state;
  const ready = tmdb.hasToken() && data.settings.provider_ids.length;
  const themes = Object.entries(pick.THEMES).filter(([k]) => !o.series || pick.TV_THEMES[k]);
  const tile = (attr, value, ic, label, sub, on, cls = '') =>
    `<button class="tile ${cls}" ${attr}="${value}" aria-pressed="${on}">${icon(ic)}<span>${label}${sub ? `<small>${sub}</small>` : ''}</span></button>`;
  view.innerHTML = `<div class="draw">
    ${ready ? '' : '<div class="card">Zanim wylosujesz: w <b>Ustawieniach</b> wklej token TMDB i zaznacz abonamenty.</div>'}
    <div class="duo">
      <section class="panel"><h2 class="cyan">Format</h2><div class="pair">
        ${tile('data-kind', 'movie', 'film', 'Film', '', !o.series, 'tall cyan')}${tile('data-kind', 'tv', 'tv', 'Serial', '', o.series, 'tall cyan')}</div></section>
      <section class="panel"><h2 class="pink">Kto ogląda?</h2><div class="pair">
        ${tile('data-who', 'me', 'user', 'Tylko ja', '', !o.together, 'tall violet')}
        ${data.members.length > 1 ? tile('data-who', 'all', 'users', 'Oboje', '', o.together, 'tall violet') : ''}</div></section>
    </div>
    <section class="panel"><h2>Tryb</h2><div class="pair">
      ${tile('data-flag', 'evening', 'moon', 'Spokojny wieczór', 'bez akcji', o.evening, 'pink')}
      ${o.series ? '' : tile('data-flag', 'short', 'clock', 'Krótki film', 'do 105 min', o.short, 'pink')}
      ${tile('data-flag', 'fromList', 'bookmark', 'Do obejrzenia', 'tylko z listy', o.fromList, 'pink')}
      ${o.together ? tile('data-flag', 'favor', 'heart', 'Ukłon', 'w czyjąś stronę', o.favor, 'pink') : ''}</div></section>
    <section class="panel"><h2>Temat <small>(maks. 2)</small></h2>
      <div class="chips">${themes.map(([k, t]) => `<button class="chip theme" data-theme="${k}" aria-pressed="${o.themes.includes(k)}">${icon(k)}${t.label}</button>`).join('')}</div></section>
    <div class="gobar"><button class="go" id="go" ${state.busy ? 'disabled' : ''}>${icon('dice')}<span>${state.busy ? 'Losuję…' : 'Potrząśnij lub Losuj'}</span></button></div></div>`;

  view.querySelectorAll('[data-kind]').forEach((b) => b.onclick = () => {
    o.series = b.dataset.kind === 'tv';
    if (o.series) o.themes = o.themes.filter((k) => pick.TV_THEMES[k]);
    renderDraw();
  });
  view.querySelectorAll('[data-who]').forEach((b) => b.onclick = () => { o.together = b.dataset.who === 'all'; renderDraw(); });
  view.querySelectorAll('[data-flag]').forEach((b) => b.onclick = () => { o[b.dataset.flag] = !o[b.dataset.flag]; renderDraw(); });
  view.querySelectorAll('[data-theme]').forEach((b) => b.onclick = () => {
    const k = b.dataset.theme;
    o.themes = o.themes.includes(k) ? o.themes.filter((x) => x !== k) : [...o.themes, k].slice(-2);
    renderDraw();
  });
  $('#go').onclick = () => { askMotionPermission(); roll(); };
}

const roll = guard(async () => {
  if (state.busy || state.tab !== 'draw' || !state.data || dialog.open) return;
  if (!tmdb.hasToken()) return toast('Najpierw token TMDB w Ustawieniach');
  state.busy = true;
  navigator.vibrate?.(60);
  try {
    if (state.result) await skip(state.result.title);
    state.result = null;
    if (pop.open) pop.innerHTML = '<p class="loading">Losuję…</p>';
    renderDraw();
    state.result = await draw(state, state.opts);
    if (!state.result) { pop.close(); toast('Nic nie pasuje — poluzuj filtry'); }
    else { navigator.vibrate?.([40, 60, 120]); showResult(); }
  } catch (e) {
    pop.close();
    throw e;
  } finally {
    state.busy = false;
    if (state.tab === 'draw') renderDraw();
  }
});

/* ---------- nie interesuje mnie ---------- */
function hideDialog(t, after) {
  const two = state.data.members.length > 1;
  dialog.innerHTML = `<h2 style="margin-top:0">${esc(t.title_pl)}</h2><p class="muted">Nie będzie więcej losowany ani pokazywany w Nowościach. Cofniesz to w Profilu.</p>
    <div class="actions-col"><button data-hide="me">${two ? 'Nie interesuje mnie' : 'Ukryj'}</button>
    ${two ? '<button data-hide="all">Nie interesuje nas obojga</button>' : ''}<button id="close">Anuluj</button></div>`;
  dialog.querySelectorAll('[data-hide]').forEach((b) => b.onclick = guard(async () => {
    dialog.querySelectorAll('button').forEach((x) => { x.disabled = true; });
    try {
      await hide(t, b.dataset.hide === 'all');
    } finally {
      dialog.close();
    }
    after?.();
  }));
  $('#close', dialog).onclick = () => dialog.close();
  dialog.showModal();
}

const saveHidden = async (change) => {
  const occasions = myProfile().occasions || {};
  await db.saveProfile({ user_id: state.userId, household_id: state.data.hid,
    occasions: { ...occasions, hidden: change(occasions.hidden || []) }, updated_at: new Date().toISOString() });
};

async function hide(t, both) {
  const ref = { media_type: t.media_type, tmdb_id: t.tmdb_id };
  await db.saveTitle(t);   // żeby w Profilu był tytuł, nie sam numer
  if (both) {
    await db.addSkip({ household_id: state.data.hid, ...ref, skipped_on: pick.FOREVER });
    await db.removeWatch(state.data.hid, t.media_type, t.tmdb_id);
  } else await saveHidden((list) => [...new Set([...list, pick.key(t)])]);
  state.news = null;
  await refresh();
}

async function skip(t) {
  const row = { household_id: state.data.hid, media_type: t.media_type, tmdb_id: t.tmdb_id, skipped_on: pick.today() };
  await db.addSkip(row);
  state.data.skips.push(row);
}

// Skąd ta propozycja: co w obsadzie i gatunkach wynika z Waszych ocen
function reasons(t, credits) {
  const users = state.opts.together ? state.data.members : state.data.members.filter((m) => m.user_id === state.userId);
  const people = [
    ...(credits?.crew || []).filter((c) => c.job === 'Director').map((c) => ({ ...c, key: 'director_ids', role: 'reżyser' })),
    ...(credits?.cast || []).slice(0, 8).map((c) => ({ ...c, key: 'cast_ids', role: 'gra' })),
  ];
  const lines = [];
  for (const user of users) {
    const rated = state.data.ratings.filter((r) => r.user_id === user.user_id && r.rating)
      .map((r) => ({ r, title: titleOf(r) })).filter((x) => x.title);
    const found = people.map((p) => {
      const mine = rated.filter((x) => (x.title[p.key] || []).includes(p.id));
      return { p, n: mine.length, avg: mine.reduce((s, x) => s + x.r.rating, 0) / (mine.length || 1) };
    }).filter((x) => x.n >= 2 && x.avg >= 7).sort((a, b) => b.avg * Math.min(b.n, 5) - a.avg * Math.min(a.n, 5)).slice(0, 2);
    const who = users.length > 1 ? `${esc(user.display_name)}: ` : '';
    for (const x of found) lines.push(`${who}${x.p.role} <b>${esc(x.p.name)}</b>, średnia ${x.avg.toFixed(1).replace('.', ',')} z ${x.n} ocen`);
    const genres = (t.genre_ids || []).map((g) => {
      const mine = rated.filter((x) => (x.title.genre_ids || []).includes(g));
      return { g, n: mine.length, avg: mine.reduce((s, x) => s + x.r.rating, 0) / (mine.length || 1) };
    }).filter((x) => x.n >= 5).sort((a, b) => b.avg - a.avg)[0];
    if (genres) lines.push(`${who}${esc(pick.GENRES[genres.g])}: średnia ${genres.avg.toFixed(1).replace('.', ',')} z ${genres.n} ocen`);
  }
  return lines;
}

function showResult() {
  const { title: t, favored } = state.result;
  const mine = myRatings().find(sameAs(t))?.rating;
  const listed = state.data.watchlist.some(sameAs(t));
  pop.innerHTML = `<div class="result">
    <button class="x" id="popx" aria-label="Zamknij">✕</button>
    ${t.poster_path ? `<img class="poster" src="${tmdb.poster(t.poster_path, 500)}" alt="Plakat: ${esc(t.title_pl)}">` : ''}
    <h2>${esc(t.title_pl)}</h2>
    <p class="muted">${t.title_original !== t.title_pl ? esc(t.title_original) + ' · ' : ''}${t.year ?? ''}</p>
    <p>${mine ? `Twoja ocena: <b>${mine}/10</b> · ` : ''}TMDB ${t.tmdb_vote ?? '–'}${t.runtime_min ? ` · ${t.media_type === 'tv' ? 'odcinek ' : ''}${t.runtime_min} min` : ''}</p>
    <p class="muted">${(t.genre_ids || []).map((g) => esc(pick.GENRES[g])).filter(Boolean).join(', ')}</p>
    <p class="chips" style="margin:8px 0">${badges(pick.onSubscription(t, state.data.settings.provider_ids), [])}</p>
    ${favored ? `<p class="muted">Tym razem ukłon dla: ${esc(favored)}</p>` : ''}
    <p>${esc(t.overview || '')}</p>
    <div id="why"></div><div id="more"></div>
    <p class="muted" style="margin:8px 0">Dostępność: JustWatch</p>
    <div class="actions"><div class="row"><button id="seen">Obejrzane</button><button id="later" ${listed ? 'disabled' : ''}>${listed ? 'Na liście' : 'Do obejrzenia'}</button></div>
      <button class="primary" id="again">Wylosuj ponownie</button>
      <button class="nope" id="nope">Nie interesuje mnie</button></div></div>`;
  $('#popx').onclick = () => pop.close();
  $('#again').onclick = () => roll();
  $('#nope').onclick = () => hideDialog(t, () => { state.result = null; roll(); });
  $('#later').onclick = guard(async () => {
    await db.saveTitle(t);
    await db.addWatch({ household_id: state.data.hid, media_type: t.media_type, tmdb_id: t.tmdb_id, added_by: state.userId });
    await refresh();
    $('#later').textContent = 'Na liście';
    $('#later').disabled = true;
  });
  $('#seen').onclick = () => rateDialog(t, () => { state.result = null; pop.close(); }, { details: false });
  if (!pop.open) pop.showModal();
  pop.scrollTop = 0;
  fillWhy(t);
}

async function fillWhy(t) {
  try {
    const d = await tmdb.info(t.tmdb_id, t.media_type);
    if (state.result?.title !== t || !$('#why')) return;
    const lines = reasons(t, d.credits);
    $('#why').innerHTML = `<h3>Dlaczego to?</h3>${lines.length ? `<ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>`
      : '<p class="muted">Mało wspólnego z Waszymi ocenami, głównie ocena TMDB.</p>'}`;
    const video = (d.videos?.results || []).find((v) => v.site === 'YouTube' && v.type === 'Trailer');
    const cast = (d.credits?.cast || []).slice(0, 5).map((c) => esc(c.name)).join(', ');
    $('#more').innerHTML = `${cast ? `<p><span class="muted">Obsada:</span> ${cast}</p>` : ''}
      ${video ? `<a class="btn" href="https://www.youtube.com/watch?v=${encodeURIComponent(video.key)}" target="_blank" rel="noopener">▶ Zwiastun</a>` : ''}`;
  } catch (e) { console.error(e); }
}

/* ---------- ocena ---------- */
function badges(list, mine) {
  return list.map((p) => `<span class="badge ${mine.includes(p.provider_id) ? 'mine' : ''}">${p.logo_path ? `<img src="${tmdb.poster(p.logo_path, 92)}" alt="">` : ''}${esc(p.provider_name)}</span>`).join('');
}

// opis, obsada, zwiastun i dostępność dociągane po otwarciu karty filmu
async function fillInfo(id, type) {
  const box = $('#info', dialog);
  try {
    const d = await tmdb.info(id, type);
    if (!box.isConnected) return;
    const names = (list) => list.map((c) => esc(c.name)).join(', ');
    const directors = type === 'tv' ? d.created_by || [] : (d.credits?.crew || []).filter((c) => c.job === 'Director');
    const cast = (d.credits?.cast || []).slice(0, 6);
    const videos = (d.videos?.results || []).filter((v) => v.site === 'YouTube' && ['Trailer', 'Teaser'].includes(v.type))
      .sort((x, y) => (y.type === 'Trailer') - (x.type === 'Trailer') || (y.iso_639_1 === 'pl') - (x.iso_639_1 === 'pl'));
    const flat = d['watch/providers']?.results?.PL?.flatrate || [];
    box.innerHTML = `
      ${d.overview ? '' : '<p class="muted">Brak opisu po polsku.</p>'}
      ${directors.length ? `<p><span class="muted">${type === 'tv' ? 'Twórcy' : 'Reżyseria'}:</span> ${names(directors)}</p>` : ''}
      ${type === 'tv' && d.number_of_seasons ? `<p><span class="muted">Sezony:</span> ${d.number_of_seasons} · odcinki: ${d.number_of_episodes}</p>` : ''}
      ${cast.length ? `<p><span class="muted">Obsada:</span> ${names(cast)}</p>` : ''}
      <p class="chips" style="margin:10px 0">${flat.length ? badges(flat, state.data.settings.provider_ids) : '<span class="muted">Teraz bez abonamentu w Polsce</span>'}</p>
      ${flat.length ? '<p class="muted">Dostępność: JustWatch</p>' : ''}
      ${videos.length ? `<a class="btn" href="https://www.youtube.com/watch?v=${encodeURIComponent(videos[0].key)}" target="_blank" rel="noopener">▶ Zwiastun</a>` : ''}`;
  } catch (e) {
    if (box.isConnected) box.innerHTML = `<p class="muted">${esc(e.message)}</p>`;
  }
}

function rateDialog(title, after, { details = true } = {}) {
  const { tmdb_id: id, media_type: type } = title;
  const mine = myRatings().find(sameAs(title));
  const listed = state.data.watchlist.some(sameAs(title));
  const genres = (title.genre_ids || []).map((g) => pick.GENRES[g]).filter(Boolean).join(', ');
  dialog.innerHTML = `<button id="x" class="x" aria-label="Zamknij">✕</button>
    ${details && title.poster_path ? `<img class="poster" src="${tmdb.poster(title.poster_path, 500)}" alt="">` : ''}
    <h2 style="margin-top:0">${esc(title.title_pl)} <span class="muted">${title.year ?? ''}</span></h2>
    ${details ? `${title.title_original && title.title_original !== title.title_pl ? `<p class="muted">${esc(title.title_original)}</p>` : ''}
      <p class="muted">${[genres, title.runtime_min ? `${title.runtime_min} min` : '', title.tmdb_vote ? `TMDB ${title.tmdb_vote}` : ''].filter(Boolean).join(' · ')}</p>
      <p style="margin:10px 0">${esc(title.overview || '')}</p><div id="info"><p class="muted">Wczytuję szczegóły…</p></div>` : ''}
    <h2>Twoja ocena</h2>
    <div class="stars">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `<button data-n="${n}" class="${mine?.rating === n ? 'primary' : ''}">${n}</button>`).join('')}</div>
    <label class="check"><input type="checkbox" id="fav" ${mine?.favorite ? 'checked' : ''}> Ulubiony</label>
    <div class="row"><button data-n="0">Bez oceny</button>
      ${mine ? '<button id="unrate">Usuń ocenę</button>' : `<button id="want">${listed ? 'Zdejmij z listy' : 'Do obejrzenia'}</button>`}
      <button id="close">Anuluj</button></div>
    ${mine ? '' : '<button class="nope" id="hide">Nie interesuje mnie</button>'}`;
  const done = guard(async (fn) => {
    await fn();
    dialog.close();
    after?.();
    await refresh();
  });
  dialog.querySelectorAll('[data-n]').forEach((b) => b.onclick = () => done(async () => {
    await db.saveTitle(title);
    await db.saveRating({ user_id: state.userId, household_id: state.data.hid, media_type: type, tmdb_id: id,
      rating: Number(b.dataset.n) || null, favorite: $('#fav').checked,
      rated_at: pick.today(), watched_at: mine?.watched_at || pick.today(), source: 'app' });
    if (listed) await db.removeWatch(state.data.hid, type, id);
  }));
  $('#unrate', dialog)?.addEventListener('click', () => done(() => db.deleteRating(state.userId, type, id)));
  $('#want', dialog)?.addEventListener('click', () => done(async () => {
    if (listed) return db.removeWatch(state.data.hid, type, id);
    await db.saveTitle(title);
    await db.addWatch({ household_id: state.data.hid, media_type: type, tmdb_id: id, added_by: state.userId });
  }));
  $('#close', dialog).onclick = () => dialog.close();
  $('#x', dialog).onclick = () => dialog.close();
  $('#hide', dialog)?.addEventListener('click', () => { dialog.close(); hideDialog(title, () => { if (state.tab === 'news') render(); }); });
  dialog.showModal();
  dialog.scrollTop = 0;
  if (details) fillInfo(id, type);
}

/* ---------- filmoteka ---------- */
const item = (t, extra, k, why = '') => `<button class="item" data-key="${k}">
  ${t.poster_path ? `<img loading="lazy" src="${tmdb.poster(t.poster_path, 92)}" alt="">` : '<span class="noimg"></span>'}
  <div>${esc(t.title_pl)}<br><span class="muted">${[t.year, t.media_type === 'tv' ? 'serial' : ''].filter(Boolean).join(' · ')}</span>${why ? `<span class="why">${esc(why)}</span>` : ''}</div>${extra}</button>`;

// lista pozycji, które po dotknięciu otwierają kartę
function bindItems(el, refs) {
  el.querySelectorAll('[data-key]').forEach((b) => b.onclick = guard(async () => {
    const ref = refs.get(b.dataset.key);
    rateDialog(titleOf(ref) || await full(ref.media_type, ref.tmdb_id, state.data.hid));
  }));
}

const SORTS = {
  added: ['Ostatnio oceniane', (a, b) => String(b.r?.rated_at || b.added || '').localeCompare(String(a.r?.rated_at || a.added || ''))],
  best: ['Ocena: od najwyższej', (a, b) => (b.r?.rating ?? b.t.tmdb_vote ?? 0) - (a.r?.rating ?? a.t.tmdb_vote ?? 0)],
  worst: ['Ocena: od najniższej', (a, b) => (a.r?.rating ?? a.t.tmdb_vote ?? 11) - (b.r?.rating ?? b.t.tmdb_vote ?? 11)],
  newest: ['Rok: najnowsze', (a, b) => (b.t.year || 0) - (a.t.year || 0)],
  oldest: ['Rok: najstarsze', (a, b) => (a.t.year || 9999) - (b.t.year || 9999)],
  name: ['Tytuł A–Z', (a, b) => a.t.title_pl.localeCompare(b.t.title_pl, 'pl')],
};
const lib = { mode: 'rated', sort: 'added', type: '', genre: '' };
try { lib.sort = SORTS[localStorage.getItem('cinematch.sort')] ? localStorage.getItem('cinematch.sort') : 'added'; } catch {}

const select = (id, label, options, value) => `<select id="${id}" aria-label="${label}">${options.map(([v, n]) =>
  `<option value="${v}" ${String(v) === String(value) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;

function renderLibrary() {
  view.innerHTML = `<input id="q" type="search" placeholder="Szukaj filmu lub serialu">
    <div class="chips" style="margin:8px 0">${chip('data-mode', 'rated', `Ocenione (${myRatings().length})`, lib.mode === 'rated')}
      ${chip('data-mode', 'list', `Do obejrzenia (${state.data.watchlist.length})`, lib.mode === 'list')}</div>
    <div id="filters">${select('sort', 'Sortowanie', Object.entries(SORTS).map(([v, s]) => [v, s[0]]), lib.sort)}
      <div class="row nowrap">${select('type', 'Rodzaj', [['', 'Filmy i seriale'], ['movie', 'Filmy'], ['tv', 'Seriale']], lib.type)}
        ${select('genre', 'Gatunek', [['', 'Każdy gatunek'], ...Object.entries(pick.GENRES).sort((a, b) => a[1].localeCompare(b[1], 'pl'))], lib.genre)}</div></div>
    <div id="list"></div>`;
  const list = $('#list');
  const show = (refs, extra) => {
    const map = new Map(refs.map((t) => [pick.key(t), t]));
    list.innerHTML = refs.map((t) => item(t, extra(t), pick.key(t))).join('');
    bindItems(list, map);
  };
  const local = () => {
    $('#filters').hidden = false;
    const rows = (lib.mode === 'rated'
      ? myRatings().map((r) => ({ t: titleOf(r), r }))
      : state.data.watchlist.map((w) => ({ t: titleOf(w), added: w.added_at })))
      .filter(({ t }) => t && (!lib.type || t.media_type === lib.type) && (!lib.genre || (t.genre_ids || []).includes(+lib.genre)))
      .sort(SORTS[lib.sort][1]);
    const rating = new Map(rows.map((x) => [pick.key(x.t), x.r]));
    show(rows.map((x) => x.t), (t) => {
      const r = rating.get(pick.key(t));
      return r ? `<b class="score">${r.favorite ? '♥ ' : ''}${r.rating ?? '✓'}</b>` : '';
    });
    if (!rows.length) list.innerHTML = '<p class="muted center">Nic tu nie ma przy tych filtrach.</p>';
  };
  view.querySelectorAll('[data-mode]').forEach((b) => b.onclick = () => { lib.mode = b.dataset.mode; renderLibrary(); });
  for (const id of ['sort', 'type', 'genre']) $(`#${id}`).onchange = (ev) => {
    lib[id] = ev.target.value;
    if (id === 'sort') try { localStorage.setItem('cinematch.sort', lib.sort); } catch {}
    local();
  };
  let timer, seq = 0;
  $('#q').oninput = (ev) => {
    clearTimeout(timer);
    const query = ev.target.value.trim(), mine = ++seq;
    timer = setTimeout(guard(async () => {
      if (query.length < 2) return local();
      const r = await tmdb.get('/search/multi', { query, include_adult: false });
      if (mine !== seq) return;
      $('#filters').hidden = true;
      show(r.results.filter((m) => m.media_type === 'movie' || m.media_type === 'tv').map((m) => tmdb.brief(m)), (t) => {
        const own = myRatings().find(sameAs(t));
        return own ? `<b class="score">${own.rating ?? '✓'}</b>` : '';
      });
      if (!list.children.length) list.innerHTML = '<p class="muted center">Brak wyników</p>';
    }), 350);
  };
  local();
}

/* ---------- nowości ---------- */
let newsTogether = false;
function renderNews() {
  if (!tmdb.hasToken()) { view.innerHTML = '<div class="card">Najpierw wklej token TMDB w <b>Ustawieniach</b>.</div>'; return; }
  const two = state.data.members.length > 1;
  view.innerHTML = `${two ? `<div class="chips" style="margin-top:8px">${chip('data-n', 'me', 'Dla mnie', !newsTogether)}${chip('data-n', 'all', 'Dla nas obojga', newsTogether)}</div>` : ''}
    <div id="news"><p class="muted center" style="margin-top:20px">Szukam premier pod Twój gust…</p></div>`;
  view.querySelectorAll('[data-n]').forEach((b) => b.onclick = () => { newsTogether = b.dataset.n === 'all'; state.news = null; renderNews(); });
  loadNews();
}

const loadNews = guard(async () => {
  const together = newsTogether;
  if (!state.news) {
    const job = news(state, together);
    state.news = job;
    job.catch(() => { if (state.news === job) state.news = null; });
  }
  const job = state.news;
  let res;
  try { res = await job; }
  catch (e) { const el = $('#news'); if (el) el.innerHTML = '<p class="muted center">Nie udało się pobrać. Wejdź w zakładkę jeszcze raz.</p>'; throw e; }
  const el = $('#news');
  if (!el || state.tab !== 'news' || job !== state.news) return;
  const seen = new Set(state.data.ratings.filter((r) => together || r.user_id === state.userId).map(pick.key));
  const refs = new Map();
  const hidden = pick.hiddenFor(state.data, together ? state.data.members.map((m) => m.user_id) : [state.userId]);
  const fresh = (list) => list.filter((x) => !seen.has(pick.key(x.title)) && !hidden.has(pick.key(x.title)));
  const rows = (list) => list.map(({ title: t, because }) => {
    refs.set(pick.key(t), t);
    return item(t, `<span class="muted">${pick.onSubscription(t, state.data.settings.provider_ids).map((p) => esc(p.provider_name)).join(', ')}</span>`,
      pick.key(t), because ? `Podobne do: ${because}` : '');
  }).join('') || '<p class="muted">Nic nowego pod Twoje filtry.</p>';
  // w kinach: najpierw to, co łączy się z Twoimi ocenami, reszta zwinięta
  const cinema = fresh(res.cinema);
  const yours = cinema.filter((x) => x.because).slice(0, 10);
  const rest = cinema.filter((x) => !yours.includes(x));
  el.innerHTML = `<h2>W kinach dla Ciebie</h2>${rows(yours)}
    ${rest.length ? `<details><summary>Pozostałe w kinach (${rest.length})</summary>${rows(rest)}</details>` : ''}
    <h2>Filmy na Waszych abonamentach</h2>${rows(fresh(res.movies))}
    <h2>Nowe seriale</h2>${rows(fresh(res.shows))}
    <p class="muted" style="margin-top:12px">Premiery z ostatnich miesięcy. Dostępność: JustWatch.</p>`;
  bindItems(el, refs);
});

/* ---------- profil ---------- */
function hiddenList() {
  const keys = [...pick.hiddenFor(state.data, [state.userId])];
  if (!keys.length) return '';
  const name = (k) => state.data.titles.find((t) => pick.key(t) === k)?.title_pl || k;
  return `<details><summary>Ukryte tytuły (${keys.length})</summary><p class="muted">Dotknij, żeby przywrócić.</p>
    <div class="chips">${keys.map((k) => `<button class="chip" data-unhide="${k}">${esc(name(k))} ↺</button>`).join('')}</div></details>`;
}

function renderProfile() {
  const p = myProfile();
  const liked = new Set(p.liked_genres || []), banned = new Set(p.banned_genres || []);
  const people = state.data.people.filter((x) => x.user_id === state.userId);
  view.innerHTML = `<h2>Ulubieni aktorzy i reżyserzy</h2>
    <div class="chips">${people.map((x) => `<button class="chip" data-del="${x.person_id}">${esc(x.name)} ✕</button>`).join('') || '<span class="muted">Jeszcze nikogo</span>'}</div>
    <input id="person" type="search" placeholder="Dodaj po nazwisku"><div id="found" class="chips"></div>
    <h2>Gatunki</h2><p class="muted">Dotknij: lubię → nie proponuj → obojętne</p>
    <div class="chips">${Object.entries(pick.GENRES).map(([id, n]) =>
      `<button class="chip" data-g="${id}" aria-pressed="${liked.has(+id)}" style="${banned.has(+id) ? 'text-decoration:line-through;color:var(--pink)' : ''}">${n}</button>`).join('')}</div>
    <h2>O mnie</h2><textarea id="about" rows="4" maxlength="2000" placeholder="Co lubię w kinie">${esc(p.about)}</textarea>
    <textarea id="weekend" rows="2" placeholder="Na co mam ochotę w weekend">${esc(p.occasions?.weekend)}</textarea>
    <textarea id="holidays" rows="2" placeholder="A na święta">${esc(p.occasions?.holidays)}</textarea>
    <p class="muted">Te opisy zacznie czytać AI w kolejnym etapie. Losowanie korzysta już z ocen, gatunków i ulubionych osób.</p>
    <label class="check"><input type="checkbox" id="rewatch" ${p.allow_rewatch ? 'checked' : ''}> Proponuj też powtórki</label>
    <label class="check"><input type="checkbox" id="world" ${p.occasions?.world ? 'checked' : ''}> Proponuj też kino azjatyckie i z reszty świata</label>
    <button class="primary big" id="save">Zapisz profil</button>
    ${hiddenList()}`;
  view.querySelectorAll('[data-unhide]').forEach((b) => b.onclick = guard(async () => {
    const [type, id] = b.dataset.unhide.split(':');
    await db.removeForever(state.data.hid, type, +id);
    await saveHidden((list) => list.filter((k) => k !== b.dataset.unhide));
    state.news = null;
    await refresh();
  }));

  const save = async () => {
    await db.saveProfile({ user_id: state.userId, household_id: state.data.hid, about: $('#about').value,
      liked_genres: [...liked], banned_genres: [...banned],
      occasions: { ...p.occasions, weekend: $('#weekend').value, holidays: $('#holidays').value, world: $('#world').checked },
      allow_rewatch: $('#rewatch').checked, updated_at: new Date().toISOString() });
    state.news = null;
    await refresh();
  };
  $('#save').onclick = guard(async () => { await save(); toast('Zapisane'); });
  view.querySelectorAll('[data-g]').forEach((b) => b.onclick = () => {
    const id = +b.dataset.g;
    if (liked.has(id)) { liked.delete(id); banned.add(id); }
    else if (banned.has(id)) banned.delete(id);
    else liked.add(id);
    b.setAttribute('aria-pressed', liked.has(id));
    b.style.cssText = banned.has(id) ? 'text-decoration:line-through;color:var(--pink)' : '';
  });
  view.querySelectorAll('[data-del]').forEach((b) => b.onclick = guard(async () => { await db.removePerson(state.userId, +b.dataset.del); await save(); }));
  let timer;
  $('#person').oninput = (ev) => {
    clearTimeout(timer);
    const query = ev.target.value.trim();
    timer = setTimeout(guard(async () => {
      if (query.length < 3) return;
      const found = (await tmdb.get('/search/person', { query })).results.slice(0, 6);
      $('#found').innerHTML = found.map((x, i) => `<button class="chip" data-i="${i}">+ ${esc(x.name)}</button>`).join('');
      view.querySelectorAll('[data-i]').forEach((b) => b.onclick = guard(async () => {
        const x = found[+b.dataset.i];
        await db.addPerson({ user_id: state.userId, household_id: state.data.hid, person_id: x.id, name: x.name,
          role: x.known_for_department === 'Directing' ? 'director' : 'actor' });
        await save();
      }));
    }), 350);
  };
}

/* ---------- ustawienia ---------- */
const DEFAULT_SERVICES = /^(netflix|max|hbo max|amazon prime video|skyshowtime)$/i;

function renderSettings() {
  const { data } = state;
  view.innerHTML = `<h2>Abonamenty <span class="muted">(wspólne dla domu)</span></h2><div id="providers" class="muted">${tmdb.hasToken() ? 'Wczytuję…' : 'Najpierw wklej token TMDB poniżej.'}</div>
    <h2>Oceny z pliku</h2><p class="muted">Plik JSON z Filmweba. Trafia na konto <b>${esc(data.me.display_name)}</b>, więc każdy wgrywa swoje ze swojego logowania. Nie zamykaj apki w trakcie.</p>
    <select id="filetype" aria-label="Co jest w pliku" ${state.importing ? 'disabled' : ''}><option value="movie">W pliku są filmy</option><option value="tv">W pliku są seriale</option></select>
    <input type="file" id="file" accept=".json,application/json" ${state.importing ? 'disabled' : ''}>
    <div id="progress"></div><div id="unmatched"></div>
    <h2>Token TMDB</h2><input id="token" type="password" placeholder="API Read Access Token" value="${esc(data.settings.tmdb_token)}">
    <button id="saveToken">Zapisz token</button>
    <p class="muted">Wersja apki: ${VERSION}</p>
    <h2>Dom: ${esc(data.home?.name)}</h2><p>${data.members.map((m) => esc(m.display_name)).join(', ')}</p>
    ${data.home?.invite_code ? `<p class="muted">Kod zaproszenia: <b>${esc(data.home.invite_code)}</b></p>` : ''}
    <p style="margin-top:12px"><button id="logout">Wyloguj</button> <span class="muted">(także z Chef na tym telefonie)</span></p>
    <footer class="attr"><img src="icons/tmdb.svg" alt="TMDB" width="90" onerror="this.remove()">
      <p>This product uses the TMDB API but is not endorsed or certified by TMDB. Dane o dostępności: JustWatch.</p></footer>`;

  $('#saveToken').onclick = guard(async () => {
    const value = $('#token').value.trim();
    tmdb.setToken(value);
    const list = value ? await tmdb.plProviders() : [];   // od razu sprawdza token
    const patch = { tmdb_token: value };
    if (!data.settings.provider_ids.length) patch.provider_ids = list.filter((p) => DEFAULT_SERVICES.test(p.provider_name)).map((p) => p.provider_id);
    state.providers = list;
    await db.saveSettings(data.hid, patch);
    await refresh();
    toast('Token działa');
  });
  $('#logout').onclick = () => db.sb.auth.signOut();
  $('#file').onchange = guard(async (ev) => {
    if (!tmdb.hasToken()) throw new Error('Najpierw token TMDB');
    const items = parseFile(await ev.target.files[0].text());
    const type = $('#filetype').value;
    state.importing = true; ev.target.disabled = true;
    let lock;
    try { lock = await navigator.wakeLock?.request('screen'); } catch {}
    try {
      const res = await importRatings(state, items, type, (n, all) => {
        const el = $('#progress');
        if (el) el.innerHTML = `<progress max="${all}" value="${n}"></progress><p class="muted">${n} z ${all}</p>`;
      });
      toast(`Dopasowane: ${res.ok}, do poprawki: ${res.missed}${res.failed ? `, błędy: ${res.failed} (wczytaj plik jeszcze raz)` : ''}`);
    } finally {
      state.importing = false;
      lock?.release();
    }
    await refresh();
  });
  if (tmdb.hasToken()) loadProviders();
  loadUnmatched();
}

const loadProviders = guard(async () => {
  state.providers ||= await tmdb.plProviders();
  const el = $('#providers');
  if (!el) return;
  const on = new Set(state.data.settings.provider_ids);
  const shown = state.providers.filter((p, i) => i < 20 || on.has(p.provider_id));
  el.className = '';
  el.innerHTML = shown.map((p) => `<label class="check"><input type="checkbox" value="${p.provider_id}" ${on.has(p.provider_id) ? 'checked' : ''}> ${esc(p.provider_name)}</label>`).join('');
  el.onchange = guard(async () => {
    const ids = [...el.querySelectorAll('input:checked')].map((i) => +i.value);
    await db.saveSettings(state.data.hid, { provider_ids: ids });
    state.news = null;
    state.data.settings.provider_ids = ids;
  });
});

const loadUnmatched = guard(async () => {
  const rows = await db.listUnmatched(state.userId);
  const el = $('#unmatched');
  if (!el || !rows.length) return;
  el.innerHTML = `<p class="muted">Niedopasowane (${rows.length}) — dotknij, żeby wskazać ręcznie:</p>` +
    rows.map((r, i) => `<button class="item" data-u="${i}"><div>${esc(r.raw.title_pl)} <span class="muted">${esc(r.raw.year)} · ocena ${esc(r.raw.my_rating)}</span></div></button>`).join('');
  el.querySelectorAll('[data-u]').forEach((b) => b.onclick = () => matchDialog(rows[+b.dataset.u]));
});

function matchDialog(row) {
  dialog.innerHTML = `<p>${esc(row.raw.title_pl)} <span class="muted">${esc(row.raw.year)}</span></p>
    <input id="mq" type="search" value="${esc(row.raw.title_pl)}"><div class="row"><button id="search">Szukaj</button><button id="close">Zamknij</button></div><div id="mr"></div>`;
  const search = guard(async () => {
    const type = row.raw.media_type || 'movie';
    const r = await tmdb.get(`/search/${type}`, { query: $('#mq').value });
    $('#mr').innerHTML = r.results.slice(0, 8).map((m) => item(tmdb.brief(m, type), '', m.id)).join('') || '<p class="muted">Brak wyników</p>';
    dialog.querySelectorAll('[data-key]').forEach((b) => b.onclick = guard(async () => {
      await saveMatch(state, +b.dataset.key, row.raw);
      await db.dropUnmatched(row.id);
      dialog.close();
      await refresh();
    }));
  });
  $('#search', dialog).onclick = search;
  $('#close', dialog).onclick = () => dialog.close();
  dialog.showModal();
  search();
}

/* ---------- start ---------- */
tabs.onclick = (ev) => {
  const tab = ev.target.closest('[data-tab]')?.dataset.tab;
  if (!tab) return;
  if (state.importing) return toast('Poczekaj, aż skończy się import');
  pop.close();
  state.tab = tab;
  render();
  scrollTo(0, 0);
};
onShake(() => roll());
if ('serviceWorker' in navigator) {
  // po aktualizacji przeładuj raz, żeby nie mieszać starego kodu z nowym
  if (navigator.serviceWorker.controller)
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!state.importing) location.reload(); }, { once: true });
  navigator.serviceWorker.register('sw.js');
}

if (!db.configured) {
  view.innerHTML = '<div class="card">Brakuje adresu i klucza Supabase w pliku <b>js/config.js</b>.</div>';
} else {
  db.sb.auth.onAuthStateChange((_e, session) => {
    const id = session?.user.id || null;
    if (id === state.userId && (state.data || !id)) { if (!id) render(); return; }
    state.userId = id; state.data = null; state.result = null; state.providers = null; state.news = null;
    // bez setTimeout zapytania wewnątrz tego callbacku potrafią się zawiesić
    setTimeout(guard(async () => (id ? refresh() : render())), 0);
  });
}
