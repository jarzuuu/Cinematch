const BASE = 'https://api.themoviedb.org/3';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let token = '';
export const setToken = (t) => { token = (t || '').trim(); };
export const hasToken = () => Boolean(token);

export async function get(path, params = {}, tries = 4) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries({ language: 'pl-PL', ...params }))
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  const headers = {};
  if (token.length > 40) headers.Authorization = `Bearer ${token}`;   // "API Read Access Token"
  else url.searchParams.set('api_key', token);                         // krótki "API Key"
  for (let i = 0; ; i++) {
    let res;
    try { res = await fetch(url, { headers }); }
    catch (e) { if (i >= tries) throw new Error('Brak połączenia z TMDB'); await sleep(800 * (i + 1)); continue; }
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && i < tries) {
      await sleep((Number(res.headers.get('Retry-After')) || i + 1) * 1000);
      continue;
    }
    throw new Error(res.status === 401 ? 'TMDB odrzuca token — sprawdź go w Ustawieniach' : `Błąd TMDB (${res.status})`);
  }
}

export const poster = (p, w = 342) => (p ? `https://image.tmdb.org/t/p/w${w}${p}` : '');
export const details = (id) => get(`/movie/${id}`, { append_to_response: 'credits,keywords,watch/providers' });

export const info = (id) => get(`/movie/${id}`, { append_to_response: 'credits,videos,watch/providers', include_video_language: 'pl,en,null' });

export function toTitle(d, hid) {
  const pl = d['watch/providers']?.results?.PL;
  return {
    household_id: hid, media_type: 'movie', tmdb_id: d.id,
    title_pl: d.title || d.original_title, title_original: d.original_title,
    year: d.release_date ? Number(d.release_date.slice(0, 4)) : null,
    runtime_min: d.runtime || null, overview: d.overview || null, poster_path: d.poster_path || null,
    genre_ids: (d.genres || []).map((g) => g.id),
    keyword_ids: (d.keywords?.keywords || []).map((k) => k.id),
    director_ids: (d.credits?.crew || []).filter((c) => c.job === 'Director').map((c) => c.id),
    cast_ids: (d.credits?.cast || []).slice(0, 8).map((c) => c.id),
    tmdb_vote: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
    providers: pl || null, providers_checked_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

export async function plProviders() {
  const r = await get('/watch/providers/movie', { watch_region: 'PL' });
  return r.results.sort((a, b) => (a.display_priorities?.PL ?? 999) - (b.display_priorities?.PL ?? 999));
}
