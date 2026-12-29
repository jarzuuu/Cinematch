// Logika losowania. Czyste funkcje, bez sieci.
export const GENRES = {
  28: 'Akcja', 12: 'Przygodowy', 16: 'Animacja', 35: 'Komedia', 80: 'Kryminał', 99: 'Dokument', 18: 'Dramat',
  10751: 'Familijny', 14: 'Fantasy', 36: 'Historyczny', 27: 'Horror', 10402: 'Muzyczny', 9648: 'Tajemnica',
  10749: 'Romans', 878: 'Sci-Fi', 10770: 'Film TV', 53: 'Thriller', 10752: 'Wojenny', 37: 'Western',
};
export const THEMES = {
  thriller: { label: 'Thriller', ids: [53, 9648] }, crime: { label: 'Kryminał', ids: [80] },
  scifi: { label: 'Sci-Fi', ids: [878] }, epic: { label: 'Przygoda', ids: [12, 14] },
  drama: { label: 'Dramat', ids: [18] }, comedy: { label: 'Komedia', ids: [35] },
  music: { label: 'Z muzyką', ids: [10402] }, history: { label: 'Historyczne', ids: [36, 10752] },
  horror: { label: 'Horror', ids: [27] },
};
const HORROR = 27, ACTION = 28;

// domyślnie bez kina azjatyckiego i egzotycznego; włącza się w Profilu
export const HOME_LANGS = ['en', 'pl', 'fr', 'es', 'it', 'de', 'da', 'sv', 'no', 'nl', 'cs'];
export const homeLang = (r, world) => world || !r.original_language || HOME_LANGS.includes(r.original_language);

// numery TMDB są osobne dla filmów i seriali, więc klucz ma oba
export const key = (x) => `${x.media_type || 'movie'}:${x.tmdb_id}`;

// gatunki seriali sprowadzone do filmowych, żeby gust działał na obu
const TV_TO_MOVIE = { 10759: [28, 12], 10765: [878, 14], 10768: [10752] };
export const normGenres = (ids = []) => [...new Set(ids.flatMap((id) => TV_TO_MOVIE[id] || [id]))];
// i w drugą stronę, do wyszukiwania seriali (brak wpisu = TMDB nie ma takiego gatunku dla seriali)
export const TV_THEMES = { thriller: [9648], crime: [80], scifi: [10765], epic: [10759, 10765], drama: [18], comedy: [35] };

// świeża ocena waży 1, po 6 latach połowę, nigdy mniej niż 0.25
export function recency(date, now = Date.now()) {
  if (!date) return 0.5;
  const years = Math.max(0, (now - Date.parse(date)) / 31557600000);
  return Math.max(0.25, 0.5 ** (years / 6));
}

const features = (t) => [
  ...(t.genre_ids || []).map((id) => `g${id}`), ...(t.director_ids || []).map((id) => `d${id}`),
  ...(t.cast_ids || []).map((id) => `a${id}`), ...(t.keyword_ids || []).map((id) => `k${id}`),
];

export function buildTaste(ratings, titlesByKey, profile = {}, people = [], now = Date.now()) {
  const rated = ratings.filter((r) => r.rating && titlesByKey.has(key(r)));
  const mean = rated.length ? rated.reduce((s, r) => s + r.rating, 0) / rated.length : 7;
  const acc = new Map();
  for (const r of rated) {
    const w = recency(r.rated_at, now);
    const dev = r.rating - mean + (r.favorite ? 1 : 0);
    for (const f of features(titlesByKey.get(key(r)))) {
      const a = acc.get(f) || [0, 0];
      a[0] += dev * w; a[1] += w;
      acc.set(f, a);
    }
  }
  // +3: pojedynczy film nie może przesądzić o całym gatunku
  const weights = new Map([...acc].map(([f, [s, w]]) => [f, s / (w + 3)]));
  return {
    weights,
    liked: new Set(profile.liked_genres || []),
    banned: new Set(profile.banned_genres || []),
    fav: new Set(people.map((p) => `${p.role === 'director' ? 'd' : 'a'}${p.person_id}`)),
    count: rated.length,
  };
}

export function score(title, taste) {
  const avg = (prefix, top) => {
    const v = features(title).filter((f) => f[0] === prefix && taste.weights.has(f))
      .map((f) => taste.weights.get(f)).sort((a, b) => Math.abs(b) - Math.abs(a)).slice(0, top);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
  };
  // gust ma ważyć więcej niż średnia z TMDB
  let s = 0.5 * ((title.tmdb_vote || 6) - 6.5);
  s += 2.2 * avg('g', 3) + 2.5 * avg('d', 1) + 1.5 * avg('a', 3) + 2.0 * avg('k', 6);
  // znani z Waszych ocen aktorzy i reżyserzy
  s += 0.15 * Math.min(3, features(title).filter((f) => (f[0] === 'a' || f[0] === 'd') && taste.weights.has(f)).length);
  s += (title.genre_ids || []).filter((g) => taste.liked.has(g)).length * 0.3;
  if (features(title).some((f) => taste.fav.has(f))) s += 0.8;
  return s;
}

// We dwoje: liczy się głównie ten, komu pasuje mniej; "favor" przechyla na czyjąś korzyść
export function combine(scores, favor = -1) {
  if (scores.length === 1) return scores[0];
  const min = Math.min(...scores), mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const base = 0.6 * min + 0.4 * mean;
  return favor < 0 ? base : 0.6 * base + 0.4 * scores[favor];
}

export function allowed(title, opts, tastes) {
  const g = title.genre_ids || [];
  const wanted = (opts.themes || []).map((k) => THEMES[k].ids);
  if (wanted.some((ids) => !ids.some((id) => g.includes(id)))) return false;   // każdy temat musi pasować
  const askedFor = new Set(wanted.flat());
  if (g.includes(HORROR) && !askedFor.has(HORROR)) return false;
  if (tastes.some((t) => g.some((id) => t.banned.has(id) && !askedFor.has(id)))) return false;
  if (opts.evening && g.includes(ACTION)) return false;
  if (opts.short && title.runtime_min && title.runtime_min > 105) return false;
  return true;
}

export const eveningBonus = (t) =>
  (t.genre_ids || []).filter((g) => [18, 53, 9648].includes(g)).length * 0.3;

export function onSubscription(title, providerIds) {
  return (title.providers?.flatrate || []).filter((p) => providerIds.includes(p.provider_id));
}

// losowanie z wagami: lepsze częściej, ale nie zawsze to samo
export function weightedPick(items, rnd = Math.random) {
  if (!items.length) return null;
  const max = Math.max(...items.map((i) => i.score));
  const w = items.map((i) => Math.exp((i.score - max) / 0.45));
  let x = rnd() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < items.length; i++) if ((x -= w[i]) <= 0) return items[i];
  return items.at(-1);
}

export const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date());

// Najbliższe tytuły z Twoich ocen: wspólny reżyser, obsada, motywy (np. ta sama saga)
export function similar(title, rated) {
  const shared = (a = [], b = []) => a.filter((x) => b.includes(x)).length;
  return rated
    .filter((x) => key(x.title) !== key(title))
    .map((x) => ({ ...x, overlap: 3 * shared(title.director_ids, x.title.director_ids) + 1.5 * shared(title.cast_ids, x.title.cast_ids) +
      Math.min(3, 0.5 * shared(title.keyword_ids, x.title.keyword_ids)) }))
    .filter((x) => x.overlap >= 3)
    .sort((a, b) => b.overlap - a.overlap || b.rating - a.rating)
    .slice(0, 5);
}

// "Nie interesuje mnie": moje trafiają do profilu, wspólne do film_skips z datą "na zawsze"
export const FOREVER = '9999-12-31';
export function hiddenFor(data, userIds) {
  return new Set([
    ...data.skips.filter((s) => s.skipped_on === FOREVER).map(key),
    ...data.profiles.filter((p) => userIds.includes(p.user_id)).flatMap((p) => p.occasions?.hidden || []),
  ]);
}
