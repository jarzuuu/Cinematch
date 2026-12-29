import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const configured = Boolean(SUPABASE_URL && SUPABASE_KEY);
export const sb = configured ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;

const must = ({ data, error }) => { if (error) throw error; return data; };

// Supabase oddaje najwyżej 1000 wierszy naraz
async function all(table, hid) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const q = sb.from(table).select('*').eq('household_id', hid);
    const order = { film_titles: ['media_type', 'tmdb_id'], film_ratings: ['user_id', 'media_type', 'tmdb_id'] }[table] || [];
    for (const c of order) q.order(c);
    const rows = must(await q.range(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

export async function loadHousehold(userId) {
  const me = must(await sb.from('household_members').select('household_id, role, display_name').eq('user_id', userId).maybeSingle());
  if (!me) return null;
  const hid = me.household_id;
  const [members, home, settings, titles, ratings, profiles, people, watchlist, skips] = await Promise.all([
    sb.from('household_members').select('user_id, display_name').eq('household_id', hid).then(must),
    sb.from('households').select('name, invite_code').eq('id', hid).maybeSingle().then(must),
    sb.from('film_household_settings').select('*').eq('household_id', hid).maybeSingle().then(must),
    all('film_titles', hid), all('film_ratings', hid), all('film_profiles', hid),
    all('film_people', hid), all('film_watchlist', hid), all('film_skips', hid),
  ]);
  return { hid, me, members, home, settings: settings || { provider_ids: [], tmdb_token: '' }, titles, ratings, profiles, people, watchlist, skips };
}

export const saveSettings = async (hid, patch) =>
  must(await sb.from('film_household_settings').upsert({ household_id: hid, ...patch, updated_at: new Date().toISOString() }));
export const saveTitle = async (row) =>
  must(await sb.from('film_titles').upsert(row, { onConflict: 'household_id,media_type,tmdb_id' }));
export const saveRating = async (row) =>
  must(await sb.from('film_ratings').upsert(row, { onConflict: 'user_id,media_type,tmdb_id' }));
export const deleteRating = async (userId, type, tmdbId) =>
  must(await sb.from('film_ratings').delete().eq('user_id', userId).eq('media_type', type).eq('tmdb_id', tmdbId));
export const saveProfile = async (row) => must(await sb.from('film_profiles').upsert(row, { onConflict: 'user_id' }));
export const addPerson = async (row) => must(await sb.from('film_people').upsert(row, { onConflict: 'user_id,person_id,role' }));
export const removePerson = async (userId, personId) =>
  must(await sb.from('film_people').delete().eq('user_id', userId).eq('person_id', personId));
export const addWatch = async (row) => must(await sb.from('film_watchlist').upsert(row, { onConflict: 'household_id,media_type,tmdb_id' }));
export const removeWatch = async (hid, type, tmdbId) =>
  must(await sb.from('film_watchlist').delete().eq('household_id', hid).eq('media_type', type).eq('tmdb_id', tmdbId));
export const addSkip = async (row) => must(await sb.from('film_skips').upsert(row, { onConflict: 'household_id,media_type,tmdb_id,skipped_on' }));
export const removeForever = async (hid, type, tmdbId) =>
  must(await sb.from('film_skips').delete().eq('household_id', hid).eq('media_type', type).eq('tmdb_id', tmdbId).eq('skipped_on', '9999-12-31'));
export const addUnmatched = async (row) => must(await sb.from('film_import_unmatched').insert(row));
export const listUnmatched = async (userId) =>
  must(await sb.from('film_import_unmatched').select('*').eq('user_id', userId));
export const dropUnmatched = async (id) => must(await sb.from('film_import_unmatched').delete().eq('id', id));
export const rpc = async (name, args) => must(await sb.rpc(name, args));
