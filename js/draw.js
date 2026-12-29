// Zbiera kandydatów z TMDB i bazy, sprawdza dostępność i losuje; także lista nowości
import * as tmdb from './tmdb.js';
import * as pick from './pick.js';

const cache = new Map();   // szczegóły na czas sesji
export async function full(type, id, hid) {
  const k = `${type}:${id}`;
  if (!cache.has(k)) cache.set(k, tmdb.toTitle(await tmdb.details(id, type), hid, type));
  return cache.get(k);
}
const rand = (n) => 1 + Math.floor(Math.random() * n);
const shuffle = (a) => a.map((v) => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);

async function fullAll(refs, hid) {
  const out = [];
  for (let i = 0; i < refs.length; i += 6)
    out.push(...await Promise.all(refs.slice(i, i + 6).map((r) => full(r.media_type, r.tmdb_id, hid).catch(() => null))));
  return out.filter(Boolean);
}

function context(state, together) {
  const { data, userId } = state;
  const byKey = new Map(data.titles.map((t) => [pick.key(t), t]));
  const users = together ? data.members.map((m) => m.user_id) : [userId];
  const tastes = users.map((u) => pick.buildTaste(
    data.ratings.filter((r) => r.user_id === u), byKey,
    data.profiles.find((p) => p.user_id === u), data.people.filter((p) => p.user_id === u)));
  const seen = new Set(data.ratings.filter((r) => users.includes(r.user_id)).map(pick.key));
  return { users, tastes, seen, hidden: pick.hiddenFor(data, users) };
}

// ocena dopasowania na samych gatunkach, zanim pobierzemy szczegóły
const rough = (r, tastes, favor = -1) => {
  const t = { genre_ids: pick.normGenres(r.genre_ids), tmdb_vote: r.vote_average };
  return pick.combine(tastes.map((x) => pick.score(t, x)), favor);
};

const TV_NOISE = [10762, 10763, 10764, 10766, 10767];   // dla dzieci, newsy, reality, telenowele, talk-show

export async function draw(state, opts) {
  const { data, userId } = state;
  const providers = data.settings.provider_ids;
  if (!providers.length) throw new Error('Zaznacz abonamenty w Ustawieniach');
  const type = opts.series ? 'tv' : 'movie';
  const themes = (opts.themes || []).filter((k) => type === 'movie' || pick.TV_THEMES[k]);
  opts = { ...opts, themes, short: type === 'movie' && opts.short };

  const { users, tastes, seen, hidden } = context(state, opts.together);
  const favor = opts.together && opts.favor ? Math.floor(Math.random() * users.length) : -1;
  const rewatch = data.profiles.find((p) => p.user_id === userId)?.allow_rewatch;
  const skipped = new Set(data.skips.filter((s) => s.skipped_on === pick.today()).map(pick.key));
  const free = (r) => r.media_type === type && !skipped.has(pick.key(r)) && !hidden.has(pick.key(r)) && (rewatch || !seen.has(pick.key(r)));
  const listed = () => shuffle(data.watchlist.filter(free));
  const world = Boolean(data.profiles.find((p) => p.user_id === userId)?.occasions?.world);

  let refs;
  if (opts.fromList) {
    refs = listed().slice(0, 40);
  } else {
    const base = {
      watch_region: 'PL', with_watch_providers: providers.join('|'), with_watch_monetization_types: 'flatrate',
      include_adult: false, 'vote_count.gte': type === 'tv' ? 100 : 200, 'vote_average.gte': 6.2,
    };
    const themeIds = themes.flatMap((k) => (type === 'tv' ? pick.TV_THEMES[k] : pick.THEMES[k].ids));
    const without = type === 'tv' ? [...TV_NOISE, 16] : themeIds.includes(27) ? [] : [27];
    if (opts.evening) without.push(type === 'tv' ? 10759 : 28);
    if (type === 'movie') Object.assign(base, { 'with_runtime.gte': 60, 'with_runtime.lte': opts.short ? 105 : undefined });
    base.without_genres = without.filter((g) => !themeIds.includes(g)).join(',');
    if (themes.length) base.with_genres = themes.map((k) => (type === 'tv' ? pick.TV_THEMES[k] : pick.THEMES[k].ids).join('|')).join(',');

    const queries = [
      { ...base, sort_by: 'vote_average.desc', page: rand(3) },
      { ...base, sort_by: 'popularity.desc', page: rand(4) },
      { ...base, sort_by: 'vote_count.desc', page: rand(5) },
    ];
    if (!world) queries.push({ ...base, with_original_language: 'en', sort_by: 'popularity.desc', page: rand(6) },
      { ...base, with_original_language: 'en', sort_by: 'vote_count.desc', page: rand(8) });
    if (type === 'movie') {   // po ulubionych aktorach i reżyserach (TMDB nie umie tego dla seriali)
      const favActors = shuffle(data.people.filter((p) => users.includes(p.user_id) && p.role === 'actor')).slice(0, 5);
      if (favActors.length) queries.push({ ...base, with_cast: favActors.map((p) => p.person_id).join('|') });
      const directors = tastes.flatMap((t) => [...t.weights].filter(([f, w]) => f[0] === 'd' && w > 0.4)
        .sort((a, b) => b[1] - a[1]).slice(0, 12).map(([f]) => f.slice(1)));
      if (directors.length) queries.push({ ...base, with_crew: shuffle(directors).slice(0, 6).join('|'), 'vote_count.gte': 50 });
    }
    let results = (await Promise.all(queries.map((q) => tmdb.get(`/discover/${type}`, q)))).flatMap((r) => r.results);
    if (!results.length)   // wąski temat: losowa strona mogła być pusta
      results = (await tmdb.get(`/discover/${type}`, { ...base, sort_by: 'popularity.desc', 'vote_count.gte': 50 })).results;

    const best = new Map();
    for (const r of results) {
      if (!pick.homeLang(r, world)) continue;
      const ref = { media_type: type, tmdb_id: r.id };
      if (free(ref)) best.set(r.id, [rough(r, tastes, favor) + Math.random(), ref]);
    }
    refs = [...best.values()].sort((a, b) => b[0] - a[0]).slice(0, 24).map((x) => x[1]);
    refs.push(...listed().slice(0, 4));
    if (rewatch) refs.push(...shuffle(data.ratings.filter((r) => r.user_id === userId && r.rating >= 8 && r.media_type === type && !skipped.has(pick.key(r)) && !hidden.has(pick.key(r)))).slice(0, 4));
  }

  const unique = [...new Map(refs.map((r) => [pick.key(r), r])).values()];
  const candidates = [];
  for (const t of await fullAll(unique, data.hid)) {
    if (!pick.onSubscription(t, providers).length || !pick.allowed(t, opts, tastes)) continue;
    let s = pick.combine(tastes.map((x) => pick.score(t, x)), favor);
    if (opts.evening) s += pick.eveningBonus(t);
    if (data.watchlist.some((w) => pick.key(w) === pick.key(t))) s += 0.3;
    candidates.push({ title: t, score: s });
  }
  const chosen = pick.weightedPick(candidates);
  if (!chosen) return null;
  return { title: chosen.title, favored: favor < 0 ? null : data.members.find((m) => m.user_id === users[favor])?.display_name };
}

// Premiery z ostatnich miesięcy, ułożone pod gust
export async function news(state, together) {
  const { data } = state;
  const providers = data.settings.provider_ids;
  const { tastes, seen, hidden } = context(state, together);
  const ago = (days) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const now = ago(0);
  const world = Boolean(data.profiles.find((p) => p.user_id === state.userId)?.occasions?.world);

  const byKey = new Map(data.titles.map((t) => [pick.key(t), t]));
  const mine = data.ratings.filter((r) => r.user_id === state.userId && r.rating && byKey.has(pick.key(r)))
    .map((r) => ({ title: byKey.get(pick.key(r)), rating: r.rating }));
  const mean = mine.reduce((s, x) => s + x.rating, 0) / (mine.length || 1);

  const rank = async (results, type, need, limit = 30) => {
    const refs = [...new Map(results.map((r) => [r.id, r])).values()]
      .filter((r) => !seen.has(`${type}:${r.id}`) && !hidden.has(`${type}:${r.id}`) && !(r.genre_ids || []).some((g) => TV_NOISE.includes(g)))
      .filter((r) => !need || pick.homeLang(r, world))
      .sort((a, b) => rough(b, tastes) - rough(a, tastes)).slice(0, limit)
      .map((r) => ({ media_type: type, tmdb_id: r.id }));
    return (await fullAll(refs, data.hid))
      .filter((t) => pick.allowed(t, {}, tastes) && (!need || pick.onSubscription(t, providers).length))
      .map((t) => {
        const near = pick.similar(t, mine);
        const avg = near.reduce((s, x) => s + x.rating, 0) / (near.length || 1);
        // podobieństwo do lubianych podbija, do nielubianych obniża
        const bonus = near.length ? (avg - mean) * 0.5 + Math.min(near.length, 3) * 0.4 : 0;
        return {
          title: t, score: pick.combine(tastes.map((x) => pick.score(t, x))) + bonus,
          because: near.filter((x) => x.rating >= 7).slice(0, 2).map((x) => `${x.title.title_pl} (${x.rating})`).join(', '),
        };
      });
  };
  const top = (list, n = 12) => list.sort((a, b) => b.score - a.score).slice(0, n);

  const pages = async (path, params) => (await Promise.all([1, 2, 3].map((page) => tmdb.get(path, { ...params, page })))).flatMap((r) => r.results);
  const sub = { watch_region: 'PL', with_watch_providers: providers.join('|'), with_watch_monetization_types: 'flatrate', include_adult: false, sort_by: 'popularity.desc', 'vote_count.gte': 20 };

  const [movies, shows, cinema] = await Promise.all([
    providers.length ? pages('/discover/movie', { ...sub, 'primary_release_date.gte': ago(270), 'primary_release_date.lte': now }) : [],
    providers.length ? pages('/discover/tv', { ...sub, 'first_air_date.gte': ago(270), 'first_air_date.lte': now }) : [],
    pages('/movie/now_playing', { region: 'PL' }),
  ]);
  const [a, b, c] = await Promise.all([
    rank(movies, 'movie', true), rank(shows, 'tv', true),
    rank(cinema.filter((m) => m.release_date >= ago(120)), 'movie', false, 60),
  ]);
  return { movies: top(a), shows: top(b), cinema: top(c, 60) };
}
