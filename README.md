# quiz.7mit
Free live quiz platform (host with a PIN, players join with a nickname, solo practice, public quiz library).

- `public/` – static frontend. Serve with any static host, e.g. `python3 -m http.server -d public`.
- `supabase/migrations/` – schema for the **new, separate** `qpub_*` tables on server.7mit.
- `replica/` – recon, features, architecture notes.

Config: `public/js/config.js` (publishable key only; safe to ship).
Deploy: Cloudflare Pages, build output directory `public`, custom domain `quiz.7mit`.
