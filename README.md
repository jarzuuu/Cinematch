# CineMatch

Domowa filmoteka i losowanie filmu na wieczór.

## Uruchomienie
1. Supabase (ten sam projekt co Chef): SQL Editor → wklej `sql/film_01_schema.sql` → Run.
2. `js/config.js` ma już URL i klucz publiczny z Chef.
3. Wrzuć wszystko do nowego repozytorium, np. `cinematch`; Settings → Pages → Deploy from branch `main`.
4. Supabase → Authentication → URL Configuration → Redirect URLs: dodaj adres apki (dla nowych kont i resetu hasła).
5. TMDB: załóż konto, Settings → API, skopiuj "API Read Access Token" i wklej w apce w Ustawieniach.
6. W apce: Ustawienia → wczytaj plik z ocenami.

Plik z ocenami trzymaj poza repozytorium (jest publiczne).

TMDB wymaga też swojego logo w apce: pobierz SVG z themoviedb.org (About → Logos) i zapisz jako `icons/tmdb.svg`.

## Na później
Seriale, pojedynek 2–4 tytułów, Gemini.
