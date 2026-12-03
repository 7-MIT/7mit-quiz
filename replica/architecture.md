# Architecture
- Frontend: static vanilla-JS SPA in `public/` (hash router, no build). Deploy to any static host (Cloudflare Pages: output dir `public`).
- Backend: existing server.7mit Supabase project. NEW tables only, prefix `qpub_` (quizzes, questions, games, players, answers). Existing `quiz_*` / `q7_*` tables are never touched.
- Access model: RLS enabled, no table policies, table privileges revoked from anon/authenticated. All access via SECURITY DEFINER RPCs (`qpub_*`).
- Identity: hosts = random device key (stored hashed, sha256); players = per-game opaque token. Correct answers never sent to players before reveal; grading + timing happen server-side.
- Realtime: 1 s polling of `qpub_game_state` (lazy reveal when time is up or all answered). No paid services.
- Migrations: `supabase/migrations/001_qpub_schema.sql` (applied as qpub_01/qpub_02).
