// Zbiera kandydatów z TMDB i bazy, sprawdza dostępność i losuje
import * as tmdb from './tmdb.js';
import * as pick from './pick.js';

const cache = new Map();   // szczegóły filmów na czas sesji
async function full(id, hid) {
  if (!cache.has(id)) cache.set(id, tmdb.toTitle(await tmdb.details(id), hid));
  return cache.get(id);
}
const rand = (n) => 1 + Math.floor(Math.random() * n);
const shuffle = (a) => a.map((v) => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);

export async function draw(state, opts) {
  const { data, userId } = state;
  const providers = data.settings.provider_ids;
  if (!providers.length) throw new Error('Zaznacz abonamenty w Ustawieniach');

  const byId = new Map(data.titles.filter((t) => t.media_type === 'movie').map((t) => [t.tmdb_id, t]));
  const users = opts.together ? data.members.map((m) => m.user_id) : [userId];
  const tastes = users.map((u) => pick.buildTaste(
    data.ratings.filter((r) => r.user_id === u), byId,
    data.profiles.find((p) => p.user_id === u), data.people.filter((p) => p.user_id === u)));
  const favor = opts.together && opts.favor ? Math.floor(Math.random() * users.length) : -1;

  const rewatch = data.profiles.find((p) => p.user_id === userId)?.allow_rewatch;
  const seen = new Set(data.ratings.filter((r) => users.includes(r.user_id)).map((r) => r.tmdb_id));
  const skipped = new Set(data.skips.filter((s) => s.skipped_on === pick.today()).map((s) => s.tmdb_id));
  const free = (id) => !skipped.has(id) && (rewatch || !seen.has(id));

  let ids;
  if (opts.fromList) {
    ids = shuffle(data.watchlist.map((w) => w.tmdb_id).filter(free)).slice(0, 40);
  } else {
    const base = {
      watch_region: 'PL', with_watch_providers: providers.join('|'), with_watch_monetization_types: 'flatrate',
      include_adult: false, 'vote_count.gte': 200, 'vote_average.gte': 6.2,
      'with_runtime.lte': opts.short ? 105 : undefined, 'with_runtime.gte': 60,
    };
    const without = [];
    const themeIds = (opts.themes || []).flatMap((k) => pick.THEMES[k].ids);
    if (!themeIds.includes(27)) without.push(27);
    if (opts.evening) without.push(28);
    base.without_genres = without.join(',');
    const themed = (opts.themes || []).map((k) => pick.THEMES[k].ids.join('|'));
    if (themed.length) base.with_genres = themed.join(',');

    const queries = [
      { ...base, sort_by: 'vote_average.desc', page: rand(3) },
      { ...base, sort_by: 'popularity.desc', page: rand(4) },
      { ...base, sort_by: 'vote_count.desc', page: rand(5) },
    ];
    // po ulubionych aktorach i najlepiej ocenianych reżyserach
    const favActors = shuffle(data.people.filter((p) => users.includes(p.user_id) && p.role === 'actor')).slice(0, 5);
    if (favActors.length) queries.push({ ...base, with_cast: favActors.map((p) => p.person_id).join('|') });
    const directors = tastes.flatMap((t) => [...t.weights].filter(([f, w]) => f[0] === 'd' && w > 0.4)
      .sort((a, b) => b[1] - a[1]).slice(0, 12).map(([f]) => f.slice(1)));
    if (directors.length) queries.push({ ...base, with_crew: shuffle(directors).slice(0, 6).join('|'), 'vote_count.gte': 50 });

    let results = (await Promise.all(queries.map((q) => tmdb.get('/discover/movie', q)))).flatMap((r) => r.results);
    if (!results.length)   // wąski temat: losowa strona mogła być pusta
      results = (await tmdb.get('/discover/movie', { ...base, sort_by: 'popularity.desc', 'vote_count.gte': 50 })).results;

    const rough = new Map();
    for (const r of results) if (free(r.id)) {
      const t = { genre_ids: r.genre_ids, tmdb_vote: r.vote_average };
      rough.set(r.id, pick.combine(tastes.map((x) => pick.score(t, x)), favor) + Math.random());
    }
    ids = [...rough].sort((a, b) => b[1] - a[1]).slice(0, 24).map(([id]) => id);
    // z listy "do obejrzenia" i (opcjonalnie) ulubione do powtórki
    ids.push(...shuffle(data.watchlist.map((w) => w.tmdb_id).filter(free)).slice(0, 4));
    if (rewatch) ids.push(...shuffle(data.ratings.filter((r) => r.user_id === userId && r.rating >= 8 && !skipped.has(r.tmdb_id))).slice(0, 4).map((r) => r.tmdb_id));
  }

  const candidates = [];
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 6) {
    const batch = await Promise.all(unique.slice(i, i + 6).map((id) => full(id, data.hid).catch(() => null)));
    for (const t of batch) {
      if (!t || !pick.onSubscription(t, providers).length || !pick.allowed(t, opts, tastes)) continue;
      let s = pick.combine(tastes.map((x) => pick.score(t, x)), favor);
      if (opts.evening) s += pick.eveningBonus(t);
      if (data.watchlist.some((w) => w.tmdb_id === t.tmdb_id)) s += 0.3;
      candidates.push({ title: t, score: s });
    }
  }
  const chosen = pick.weightedPick(candidates);
  if (!chosen) return null;
  return { title: chosen.title, favored: favor < 0 ? null : data.members.find((m) => m.user_id === users[favor])?.display_name };
}
