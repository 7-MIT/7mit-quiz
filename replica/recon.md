# Recon (feature-level, from public knowledge of the genre)
Scope: a free, account-less live quiz platform for classrooms (genre: Kahoot/Blooket/Gimkit/Wayground). Only generic mechanics are reimplemented; no branding, content, code or assets from any product.
Sources: public help/marketing descriptions of the genre only. No logins, no scraping.

## Screens
S01-home (PIN entry, popular quizzes) · S02-discover · S03-join (PIN+nickname) · S04-player (lobby/question/answered/reveal/final)
S05-host (lobby/question/reveal/final+CSV) · S06-editor · S07-mine · S08-solo · S09-about/privacy

## Data model (own design, prefix qpub_)
quizzes 1-N questions; games N-1 quizzes; players N-1 games; answers = player x question.

## Out of scope (v1)
Accounts/SSO, image upload, AI generation, team modes/power-ups/game economy (Blooket/Gimkit style), reports dashboard, payments.
Sizing: M. Hardest: server-authoritative timing and scoring without realtime sockets (solved with RPC polling).
