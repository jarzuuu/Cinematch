// Import ocen z pliku JSON (Filmweb)
import * as tmdb from './tmdb.js';
import * as db from './db.js';

const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, '');

// seriale mają w TMDB inne nazwy pól
const asMovie = (r) => ({ ...r, title: r.title ?? r.name, original_title: r.original_title ?? r.original_name, release_date: r.release_date ?? r.first_air_date });

export function chooseMatch(results, title, year) {
  const near = results.filter((r) => !year || (r.release_date && Math.abs(Number(r.release_date.slice(0, 4)) - year) <= 1));
  const exact = near.filter((r) => [r.title, r.original_title].some((t) => norm(t) && norm(t) === norm(title)));
  const pool = exact.length ? exact : near;
  return [...pool].sort((a, b) =>
    (Number(b.release_date?.slice(0, 4)) === year) - (Number(a.release_date?.slice(0, 4)) === year) ||
    (b.vote_count || 0) - (a.vote_count || 0))[0] || null;
}

async function find(item, type) {
  const tries = [...new Set([item.title_original, item.title_pl].map((t) => (t || '').trim()).filter(Boolean))];
  for (const query of tries) {
    for (const year of item.year ? [item.year, undefined] : [undefined]) {
      const yearParam = type === 'tv' ? { first_air_date_year: year } : { year };
      const r = await tmdb.get(`/search/${type}`, { query, ...yearParam, include_adult: false });
      const m = chooseMatch(r.results.map(asMovie), query, item.year);
      if (m) return m;
    }
  }
  return null;
}

const day = (v) => {
  const s = String(v || '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;
};

export function parseFile(text) {
  const data = JSON.parse(text);
  if (!Array.isArray(data) || !data.every((x) => x && (x.title_pl || x.title_original)))
    throw new Error('To nie wygląda na plik z ocenami');
  return data;
}

export async function saveMatch(state, tmdbId, item, type = item.media_type || 'movie') {
  const { data, userId } = state;
  const old = data.ratings.find((r) => r.user_id === userId && r.media_type === type && r.tmdb_id === tmdbId);
  if (old?.source === 'app') return;   // ocena wystawiona w apce ma pierwszeństwo
  await db.saveTitle(tmdb.toTitle(await tmdb.details(tmdbId, type), data.hid, type));
  const rating = Number(item.my_rating);
  await db.saveRating({
    user_id: userId, household_id: data.hid, media_type: type, tmdb_id: tmdbId,
    rating: rating >= 1 && rating <= 10 ? Math.round(rating) : null,
    favorite: item.favorite === true, rated_at: day(item.rated_at), watched_at: day(item.view_date), source: 'filmweb',
  });
}

export async function importRatings(state, items, type, onProgress) {
  const { data, userId } = state;
  const key = `cinematch.import.${userId}${type === 'tv' ? '.tv' : ''}`;
  let done = new Set();
  try { done = new Set(JSON.parse(localStorage.getItem(key)) || []); } catch {}
  if (!data.ratings.some((r) => r.user_id === userId && r.media_type === type && r.source === 'filmweb')) done = new Set();
  // czyścimy tylko niedopasowane tego samego rodzaju
  for (const row of await db.listUnmatched(userId))
    if ((row.raw.media_type || 'movie') === type) await db.dropUnmatched(row.id);
  let n = 0, ok = 0, missed = 0, failed = 0, next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      const id = String(item.filmweb_id ?? `${item.title_pl}|${item.year}`);
      try {
        if (!done.has(id)) {
          const m = await find(item, type);
          if (m) { await saveMatch(state, m.id, item, type); done.add(id); ok++; }
          else { await db.addUnmatched({ user_id: userId, household_id: data.hid, raw: { ...item, media_type: type } }); missed++; }
        } else ok++;
      } catch (e) {
        failed++;
        if (failed > 8 && ok === 0) throw e;
      }
      onProgress(++n, items.length);
      if (n % 10 === 0) try { localStorage.setItem(key, JSON.stringify([...done])); } catch {}
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  try { localStorage.setItem(key, JSON.stringify([...done])); } catch {}
  return { ok, missed, failed };
}
