-- =====================================================================
-- CINEMATCH: migracja 1 (tabele film_*, RLS, uprawnienia)
-- Supabase -> SQL Editor -> wklej -> Run  (można uruchomić wielokrotnie)
-- Korzysta z istniejących: public.households, public.is_member(uuid)
-- Nie zmienia żadnej tabeli ani funkcji apki Chef.
-- =====================================================================

-- Ustawienia domu: abonamenty (ID platform z TMDB) i token TMDB.
-- Token siedzi w bazie, a nie w publicznym repozytorium.
create table if not exists public.film_household_settings (
  household_id uuid primary key references public.households(id) on delete cascade,
  provider_ids integer[] not null default '{}',
  tmdb_token   text,
  updated_at   timestamptz not null default now()
);

-- Metadane filmów i seriali z TMDB
create table if not exists public.film_titles (
  household_id   uuid not null references public.households(id) on delete cascade,
  media_type     text not null check (media_type in ('movie','tv')),
  tmdb_id        integer not null,
  title_pl       text not null,
  title_original text,
  year           integer,
  runtime_min    integer,
  overview       text,
  poster_path    text,
  genre_ids      integer[] not null default '{}',
  keyword_ids    integer[] not null default '{}',
  director_ids   integer[] not null default '{}',
  cast_ids       integer[] not null default '{}',
  tmdb_vote      numeric(3,1),
  providers      jsonb,          -- ostatnio sprawdzona dostępność w PL
  providers_checked_at timestamptz,
  updated_at     timestamptz not null default now(),
  primary key (household_id, media_type, tmdb_id)
);

-- Oceny: każdy ma swoje, domownik może je czytać (tryb we dwoje)
create table if not exists public.film_ratings (
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  household_id uuid not null,
  media_type   text not null,
  tmdb_id      integer not null,
  rating       smallint check (rating between 1 and 10),  -- null = widziane bez oceny
  favorite     boolean not null default false,
  rated_at     date,             -- od tego liczy się waga "świeżości"
  watched_at   date,
  source       text not null default 'app' check (source in ('app','filmweb','tmdb')),
  primary key (user_id, media_type, tmdb_id),
  foreign key (household_id, media_type, tmdb_id)
    references public.film_titles on delete cascade
);
create index if not exists film_ratings_hh on public.film_ratings (household_id);

-- Pozycje z pliku, których nie udało się dopasować (do ręcznej poprawki)
create table if not exists public.film_import_unmatched (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  raw          jsonb not null,
  created_at   timestamptz not null default now()
);

-- Profil deklarowany
create table if not exists public.film_profiles (
  user_id       uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  household_id  uuid not null references public.households(id) on delete cascade,
  about         text check (char_length(about) <= 2000),
  liked_genres  integer[] not null default '{}',
  banned_genres integer[] not null default '{}',
  occasions     jsonb not null default '{}',   -- np. {"weekend":"...","swieta":"..."}
  allow_rewatch boolean not null default false,
  updated_at    timestamptz not null default now()
);

-- Ulubieni aktorzy i reżyserzy
create table if not exists public.film_people (
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  person_id    integer not null,
  name         text not null,
  role         text not null default 'actor' check (role in ('actor','director')),
  primary key (user_id, person_id, role)
);

-- Do obejrzenia: wspólne
create table if not exists public.film_watchlist (
  household_id uuid not null,
  media_type   text not null,
  tmdb_id      integer not null,
  added_by     uuid default auth.uid() references auth.users(id) on delete set null,
  added_at     timestamptz not null default now(),
  primary key (household_id, media_type, tmdb_id),
  foreign key (household_id, media_type, tmdb_id)
    references public.film_titles on delete cascade
);

-- Pominięte na dziś: wspólne, liczy się data w Polsce
create table if not exists public.film_skips (
  household_id uuid not null references public.households(id) on delete cascade,
  media_type   text not null check (media_type in ('movie','tv')),
  tmdb_id      integer not null,
  skipped_on   date not null default ((now() at time zone 'Europe/Warsaw')::date),
  primary key (household_id, media_type, tmdb_id, skipped_on)
);

-- ---------- uprawnienia i RLS ----------
do $$
declare t text;
begin
  foreach t in array array['film_household_settings','film_titles','film_ratings',
    'film_import_unmatched','film_profiles','film_people','film_watchlist','film_skips']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists film_read on public.%I', t);
    execute format('drop policy if exists film_write on public.%I', t);
  end loop;

  -- wspólne dla domu: czytają i zapisują domownicy
  foreach t in array array['film_household_settings','film_titles','film_watchlist','film_skips']
  loop
    execute format('create policy film_write on public.%I for all to authenticated
      using (public.is_member(household_id)) with check (public.is_member(household_id))', t);
  end loop;

  -- osobiste: domownicy czytają, zapisuje tylko właściciel
  foreach t in array array['film_ratings','film_profiles','film_people']
  loop
    execute format('create policy film_read on public.%I for select to authenticated
      using (public.is_member(household_id))', t);
    execute format('create policy film_write on public.%I for all to authenticated
      using (user_id = auth.uid() and public.is_member(household_id))
      with check (user_id = auth.uid() and public.is_member(household_id))', t);
  end loop;
end $$;

-- niedopasowane z importu widzi tylko właściciel
create policy film_write on public.film_import_unmatched for all to authenticated
  using (user_id = auth.uid() and public.is_member(household_id))
  with check (user_id = auth.uid() and public.is_member(household_id));
