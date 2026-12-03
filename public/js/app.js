/* quiz.7mit — single-page app (vanilla JS, no build step) */
(() => {
const { url: SB_URL, key: SB_KEY } = window.Q7_CONFIG;
const $app = document.getElementById('app');
const SHAPES = ['▲', '◆', '●', '■', '★', '⬟'];
const TEAMS = [{ n: 'Merah', e: '🔴', c: '#d6336c' }, { n: 'Biru', e: '🔵', c: '#2563eb' }, { n: 'Hijau', e: '🟢', c: '#0f7a4a' }, { n: 'Kuning', e: '🟡', c: '#b45309' }];
const teamChip = t => t == null ? '' : `<span class="chip" style="background:${TEAMS[t].c};color:#fff">${TEAMS[t].e} Tim ${TEAMS[t].n}</span>`;
function teamBoard(teams) {
  return `<ol class="board">${(teams || []).map((t, i) => `<li><span class="rk">${i + 1}</span>${TEAMS[t.team].e} Tim ${TEAMS[t.team].n} <span class="muted">(${t.count})</span><b>${t.score}</b></li>`).join('')}</ol>`;
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, el = document) => el.querySelector(sel);

/* ---------- storage (safe) ---------- */
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
function hostKey() {
  let k = store.get('q7_hostkey');
  if (!k || k.length < 16) {
    const a = new Uint8Array(24); crypto.getRandomValues(a);
    k = Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
    store.set('q7_hostkey', k);
  }
  return k;
}

/* ---------- api ---------- */
async function rpc(fn, args = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && (j.message || j.error)) || 'Terjadi kesalahan jaringan');
  return j;
}
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3200);
}
const fail = e => toast(e.message || String(e));

/* ---------- router ---------- */
let cleanup = null;
function setView(html, wide) {
  $app.className = wide ? 'wide' : '';
  $app.innerHTML = html;
  window.scrollTo(0, 0);
}
async function route() {
  if (cleanup) { cleanup(); cleanup = null; }
  const [, name = '', a, b] = location.hash.replace(/^#\/?/, '/').split('/');
  const views = { '': home, discover, join, play, host, edit, mine, solo, study, about };
  try { await (views[name] || home)(a ? decodeURIComponent(a) : undefined, b); }
  catch (e) { setView(`<div class="card"><h2>Ups</h2><p class="err">${esc(e.message)}</p><a class="btn" href="#/">Kembali</a></div>`); }
}
window.addEventListener('hashchange', route);

/* ---------- shared bits ---------- */
function quizCard(q, mine) {
  return `<article class="card qcard">
    <div class="emoji">${esc(q.emoji)}</div><h3>${esc(q.title)}</h3>
    <p class="muted">${esc(q.description || '')}</p>
    <div class="row"><span class="chip">${q.q_count} soal</span><span class="chip">${q.play_count}× dimainkan</span>${mine ? `<span class="chip">${q.is_public ? 'Publik' : 'Tidak terdaftar'}</span>` : ''}</div>
    <div class="row">
      <button class="btn sm" data-host="${q.id}">Host live</button>
      <button class="btn sm ghost" data-host="${q.id}" data-mode="team">Mode tim</button>
      <a class="btn sm ghost" href="#/solo/${q.id}">Main solo</a>${q.is_public !== false ? `<a class="btn sm ghost" href="#/study/${q.id}">Kartu belajar</a>` : ''}
      ${mine ? `<a class="btn sm ghost" href="#/edit/${q.id}">Edit</a><button class="btn sm ghost" data-copy="${q.id}">Salin tautan</button><button class="btn sm danger" data-del="${q.id}">Hapus</button>` : ''}
    </div></article>`;
}
function wireCards(root, reload) {
  root.addEventListener('click', async e => {
    const t = e.target.closest('button'); if (!t) return;
    try {
      if (t.dataset.host) { t.disabled = true; const g = await rpc('qpub_host_game', { p_key: hostKey(), p_quiz_id: t.dataset.host, p_mode: t.dataset.mode || 'classic' }); location.hash = `#/host/${g.game_id}`; }
      if (t.dataset.copy) { const link = `${location.origin}${location.pathname}#/solo/${t.dataset.copy}`; await navigator.clipboard?.writeText(link); toast('Tautan disalin'); }
      if (t.dataset.del && confirm('Hapus kuis ini selamanya?')) { await rpc('qpub_delete_quiz', { p_key: hostKey(), p_id: t.dataset.del }); reload(); }
    } catch (err) { t.disabled = false; fail(err); }
  });
}
function board(players, limit = 10, meId) {
  return `<ol class="board">${players.slice(0, limit).map((p, i) => `<li><span class="rk">${i + 1}</span>${esc(p.nickname)}${p.id === meId ? ' (kamu)' : ''}<b>${p.score}</b></li>`).join('')}</ol>`;
}
function podium(players) {
  const [a, b, c] = players;
  const cell = (p, cls, m) => p ? `<div class="${cls}">${m}<br>${esc(p.nickname)}<br>${p.score}</div>` : '';
  return `<div class="podium">${cell(b, 'p2', '🥈')}${cell(a, 'p1', '🥇')}${cell(c, 'p3', '🥉')}</div>`;
}
function timerBar(ms, total) {
  return `<div class="tnum" id="tnum">${Math.ceil(ms / 1000)}</div><div class="timer"><i id="tbar" style="width:${Math.min(100, ms / (total * 10))}%"></i></div>`;
}
/* local countdown synced to the server's remaining_ms */
function startTimer(ms, total) {
  const end = performance.now() + ms; let h;
  const tick = () => {
    const left = Math.max(0, end - performance.now());
    const n = $('#tnum'), b = $('#tbar'); if (n) n.textContent = Math.ceil(left / 1000); if (b) b.style.width = (left / (total * 1000) * 100) + '%';
    if (left > 0) h = setTimeout(tick, 200);
  };
  tick(); return () => clearTimeout(h);
}

/* ---------- views ---------- */
async function home() {
  setView(`<section class="hero"><h1>Belajar jadi <span style="color:var(--brand)">permainan</span> 🎮</h1>
    <p>Buat kuis, mainkan bareng satu kelas, lihat siapa juaranya. Gratis, tanpa daftar.</p></section>
    <form class="join card" id="pinform"><label for="pin" class="muted" style="font-weight:800">Punya PIN dari host?</label>
      <input id="pin" class="pin-input" inputmode="numeric" maxlength="6" placeholder="000000" autocomplete="off" aria-label="PIN game">
      <button class="btn big">Gabung</button></form>
    <div class="row" style="justify-content:center;margin:20px 0"><a class="btn ghost" href="#/edit">✏️ Buat kuis</a><a class="btn ghost" href="#/discover">🔎 Jelajahi kuis</a></div>
    <h2>Kuis populer</h2><div id="list" class="grid"><p class="muted">Memuat…</p></div>`);
  $('#pinform').onsubmit = e => { e.preventDefault(); const p = $('#pin').value.replace(/\D/g, ''); if (p.length === 6) location.hash = `#/join/${p}`; else toast('PIN terdiri dari 6 angka'); };
  const list = await rpc('qpub_discover', { p_search: '' });
  const el = $('#list'); if (!el) return;
  el.innerHTML = list.slice(0, 6).map(q => quizCard(q)).join('') || '<p class="muted">Belum ada kuis publik. Jadilah yang pertama!</p>';
  wireCards(el, home);
}

async function discover() {
  setView(`<h1>Jelajahi kuis</h1><input id="s" type="search" placeholder="Cari judul kuis…" aria-label="Cari kuis"><div id="list" class="grid" style="margin-top:16px"></div>`);
  const el = $('#list'); wireCards(el, discover);
  let t, seq = 0;
  const load = async () => { const n = ++seq; const l = await rpc('qpub_discover', { p_search: $('#s').value.trim() }); if (n !== seq) return;
    el.innerHTML = l.map(q => quizCard(q)).join('') || '<p class="muted">Tidak ada kuis yang cocok.</p>'; };
  $('#s').oninput = () => { clearTimeout(t); t = setTimeout(() => load().catch(fail), 250); };
  await load();
}

async function mine() {
  setView(`<div class="row" style="justify-content:space-between"><h1>Kuis saya</h1><a class="btn" href="#/edit">+ Buat kuis</a></div>
    <p class="muted">Kuis disimpan atas perangkat ini (tanpa akun). Jangan hapus data browser jika ingin tetap bisa mengedit.</p><div id="list" class="grid"></div>
    <h2>Pindah perangkat</h2><div class="card"><p class="muted">Salin kode pemulihan ini ke perangkat lain agar kuismu tetap bisa diedit. Rahasiakan kodenya!</p>
    <div class="row"><input id="rk" readonly value="${esc(hostKey())}" aria-label="Kode pemulihan"><button class="btn sm" id="rkc">Salin</button></div>
    <div class="row" style="margin-top:10px"><input id="rki" placeholder="Tempel kode dari perangkat lain" aria-label="Kode impor"><button class="btn sm ghost" id="rkb">Pulihkan</button></div></div>`);
  $('#rkc').onclick = async () => { await navigator.clipboard?.writeText(hostKey()); toast('Kode disalin'); };
  $('#rkb').onclick = () => { const v = $('#rki').value.trim(); if (!/^[0-9a-f]{32,64}$/.test(v)) return toast('Kode tidak valid'); if (confirm('Ganti identitas perangkat ini dengan kode tersebut?')) { store.set('q7_hostkey', v); mine(); toast('Dipulihkan ✔'); } };
  const l = await rpc('qpub_my_quizzes', { p_key: hostKey() });
  const el = $('#list');
  el.innerHTML = l.map(q => quizCard(q, true)).join('') || '<p class="muted">Belum ada kuis. Yuk buat yang pertama!</p>';
  wireCards(el, mine);
}

function join(pin = '') {
  setView(`<form class="join card" id="f"><h2 style="text-align:center;margin:0">Gabung game</h2>
    <input id="pin" class="pin-input" inputmode="numeric" maxlength="6" value="${esc(pin)}" placeholder="PIN" aria-label="PIN">
    <input id="nick" maxlength="20" placeholder="Nama panggilan" autocomplete="nickname" aria-label="Nama panggilan">
    <button class="btn big">Masuk</button></form>`);
  $(pin ? '#nick' : '#pin').focus();
  $('#f').onsubmit = async e => {
    e.preventDefault(); const b = $('button', e.target); b.disabled = true;
    try {
      const r = await rpc('qpub_join', { p_pin: $('#pin').value.trim(), p_nick: $('#nick').value });
      store.set('q7_player_' + r.game_id, r.token); location.hash = `#/play/${r.game_id}`;
    } catch (err) { b.disabled = false; fail(err); }
  };
}

/* generic poller */
function poll(fn, ms = 1000) {
  let alive = true, busy = false;
  const run = async () => { if (!alive || busy) return; busy = true; try { await fn(); } catch (e) { if (alive) fail(e); } busy = false; };
  const h = setInterval(run, ms); run();
  return () => { alive = false; clearInterval(h); };
}

function powerHtml(me) {
  if (me.armed) return `<p class="chip">${me.armed === 'double' ? '⚡ Poin ×2 aktif' : '🛡️ Pelindung beruntun aktif'}</p>`;
  return `<div class="row" style="justify-content:center">
    <button class="btn sm ghost" data-pu="double" ${me.double_left ? '' : 'disabled'}>⚡ Poin ×2 (${me.double_left})</button>
    <button class="btn sm ghost" data-pu="shield" ${me.shield_left ? '' : 'disabled'}>🛡️ Pelindung (${me.shield_left})</button></div>`;
}
function optionsHtml(q, mode, st = {}) {
  /* mode: 'play' (clickable) | 'show' (static) | 'reveal' */
  if (q.kind === 'type') {
    if (mode === 'play') return `<form id="tf" class="join"><input id="ans" placeholder="Ketik jawabanmu" autocomplete="off" aria-label="Jawaban"><button class="btn big">Kirim</button></form>`;
    if (mode === 'reveal') return `<p class="prompt">Jawaban: ${(q.correct || []).map(esc).join(' / ')}</p>`;
    return '';
  }
  return `<div class="opts">${q.options.map((o, i) => {
    const right = mode === 'reveal' && q.correct.includes(i);
    const dim = mode === 'reveal' && !right ? ' dim' : '';
    const cnt = mode === 'reveal' && q.distribution ? `<span class="cnt">${q.distribution[i] || 0}</span>` : '';
    return `<button class="opt${right ? ' right' : ''}${dim}" data-i="${i}" ${mode === 'play' ? '' : 'disabled'} aria-label="${esc(o)}"><span class="sh">${SHAPES[i]}</span>${esc(o)}${cnt}</button>`;
  }).join('')}</div>`;
}

async function play(gid) {
  const token = store.get('q7_player_' + gid);
  if (!token) { location.hash = '#/join'; return; }
  let sig = '', stopTimer = null;
  const stopPoll = poll(async () => {
    const s = await rpc('qpub_game_state', { p_game_id: gid, p_who: token });
    const me = s.me, q = s.question;
    const nsig = [s.status, s.index, me.answered, me.rank, me.armed, me.double_left, me.shield_left, s.status === 'lobby' ? s.player_count : ''].join('|');
    if (nsig === sig) return; sig = nsig;
    if (stopTimer) { stopTimer(); stopTimer = null; }
    let h = '';
    if (s.status === 'lobby') h = `<h1>Kamu masuk! 🎉</h1><p class="prompt">${esc(me.nickname)}</p><p>${teamChip(me.team)}</p><p class="muted">Menunggu host memulai… (${s.player_count} pemain)</p>`;
    else if (s.status === 'question') {
      h = `<p class="muted">Soal ${s.index + 1} / ${s.total}</p>` + timerBar(q.remaining_ms, q.time_limit) + (q.image_url ? `<img class="qimg" src="${esc(q.image_url)}" alt="">` : '') + `<div class="prompt">${esc(q.prompt)}</div>` +
        (me.answered ? `<p class="result">✅ Jawaban terkirim</p><p class="muted">Menunggu pemain lain…</p>` : powerHtml(me) + optionsHtml(q, 'play'));
    } else if (s.status === 'reveal') {
      h = `<p class="muted">Soal ${s.index + 1} / ${s.total}</p><div class="prompt">${esc(q.prompt)}</div>` +
        (!me.answered ? `<p class="result no">⏰ Tidak menjawab</p>` : me.correct ? `<p class="result ok">✔ Benar! +${me.points}</p>` : `<p class="result no">✖ Kurang tepat</p>`) +
        optionsHtml(q, 'reveal') + (s.mode === 'team' ? teamBoard(s.teams) : '') + `<p>${teamChip(me.team)} Skor <b>${me.score}</b> · Peringkat <b>#${me.rank}</b>${me.streak > 1 ? ` · 🔥 ${me.streak} beruntun` : ''}</p>`;
    } else {
      h = `<h1>Selesai! 🏁</h1><p class="result">Peringkat #${me.rank} · ${me.score} poin</p>${s.mode === 'team' ? teamBoard(s.teams) : ''}${podium(s.players)}${board(s.players, 10, me.id)}<a class="btn" href="#/">Beranda</a>`;
    }
    setView(`<div class="stage">${h}</div>`);
    if (s.status === 'question') {
      stopTimer = startTimer(q.remaining_ms, q.time_limit);
      const send = async ans => { $app.querySelectorAll('button').forEach(b => b.disabled = true);
        try { await rpc('qpub_submit', { p_token: token, p_game_id: gid, p_answer: ans }); sig = ''; } catch (e) { fail(e); sig = ''; } };
      $app.querySelectorAll('.opt').forEach(b => b.onclick = () => send({ i: +b.dataset.i }));
      const f = $('#tf'); if (f) f.onsubmit = e => { e.preventDefault(); const v = $('#ans').value.trim(); if (v) send({ t: v }); };
      $app.querySelectorAll('[data-pu]').forEach(b => b.onclick = async () => { b.disabled = true; try { await rpc('qpub_use_powerup', { p_token: token, p_game_id: gid, p_kind: b.dataset.pu }); } catch (e) { fail(e); } sig = ''; });
    }
  });
  cleanup = () => { stopPoll(); if (stopTimer) stopTimer(); };
}

async function host(gid) {
  const key = hostKey(); let sig = '', stopTimer = null;
  const act = async (a, arg) => { try { await rpc('qpub_host_action', { p_key: key, p_game_id: gid, p_action: a, p_arg: arg ?? null }); sig = ''; } catch (e) { fail(e); } };
  const stopPoll = poll(async () => {
    const s = await rpc('qpub_game_state', { p_game_id: gid, p_who: key });
    const q = s.question;
    const nsig = [s.status, s.index, s.answered, s.player_count, s.status === 'lobby' ? s.players.map(p => p.id).join() : ''].join('|');
    if (nsig === sig) { if (s.status === 'question') { const a = $('#ans-count'); if (a) a.textContent = `${s.answered}/${s.player_count}`; } return; }
    sig = nsig; if (stopTimer) { stopTimer(); stopTimer = null; }
    const joinUrl = `${location.origin}${location.pathname}#/join/${s.pin}`;
    let h = '';
    if (s.status === 'lobby') {
      h = `<p class="muted">Buka <b>${esc(location.host + location.pathname.replace(/\/$/, ''))}</b> lalu masukkan PIN</p><div class="pin-big">${esc(s.pin)}</div>
        <p><a href="${esc(joinUrl)}" target="_blank" rel="noopener">${esc(joinUrl)}</a></p><h2>${esc(s.emoji)} ${esc(s.title)} · ${s.total} soal${s.mode === 'team' ? ' · Mode tim' : ''}</h2>
        <div class="players">${s.players.map(p => `<span class="chip"${p.team != null ? ` style="background:${TEAMS[p.team].c};color:#fff"` : ''}>${esc(p.nickname)} <button class="btn sm danger" data-kick="${p.id}" aria-label="Keluarkan ${esc(p.nickname)}" style="padding:0 8px">×</button></span>`).join('') || '<span class="muted">Menunggu pemain bergabung…</span>'}</div>
        <button class="btn big" id="start" ${s.player_count ? '' : 'disabled'}>Mulai (${s.player_count} pemain)</button>`;
    } else if (s.status === 'question') {
      h = `<p class="muted">Soal ${s.index + 1} / ${s.total} · terjawab <b id="ans-count">${s.answered}/${s.player_count}</b></p>` + timerBar(q.remaining_ms, q.time_limit) +
        (q.image_url ? `<img class="qimg" src="${esc(q.image_url)}" alt="">` : '') + `<div class="prompt">${esc(q.prompt)}</div>` + optionsHtml(q, 'show') +
        `<button class="btn" id="next">Tampilkan jawaban</button>`;
    } else if (s.status === 'reveal') {
      h = `<p class="muted">Soal ${s.index + 1} / ${s.total}</p><div class="prompt">${esc(q.prompt)}</div>` + optionsHtml(q, 'reveal') + `<h2>Papan skor</h2>` + (s.mode === 'team' ? teamBoard(s.teams) : board(s.players, 5)) +
        `<button class="btn big" id="next">${s.index + 1 >= s.total ? 'Lihat hasil akhir' : 'Soal berikutnya'}</button>`;
    } else {
      h = `<h1>Hasil akhir 🏆</h1>${s.mode === 'team' ? '<h2>Tim juara</h2>' + teamBoard(s.teams) : ''}${podium(s.players)}${board(s.players, 50)}<div class="row" style="justify-content:center"><button class="btn ghost" id="csv">Unduh CSV</button><a class="btn" href="#/mine">Selesai</a></div>`;
    }
    h += s.status !== 'finished' ? `<p><button class="btn sm ghost" id="end">Akhiri game</button></p>` : '';
    setView(`<div class="stage">${h}</div>`, true);
    if (s.status === 'question') stopTimer = startTimer(q.remaining_ms, q.time_limit);
    const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
    on('#start', () => act('start')); on('#next', () => act('next'));
    on('#end', () => confirm('Akhiri game sekarang?') && act('end'));
    on('#csv', () => {
      const rows = [['Peringkat', 'Nama', 'Tim', 'Skor'], ...s.players.map((p, i) => [i + 1, p.nickname, p.team == null ? '' : TEAMS[p.team].n, p.score])];
      const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""').replace(/^[=+\-@]/, "'$&")}"`).join(',')).join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'hasil-quiz7mit.csv'; a.click();
    });
    $app.querySelectorAll('[data-kick]').forEach(b => b.onclick = () => act('kick', b.dataset.kick));
  });
  cleanup = () => { stopPoll(); if (stopTimer) stopTimer(); };
}

/* ---------- editor ---------- */
async function uploadImage(file) {
  const bmp = await createImageBitmap(file); const sc = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
  if (!blob || blob.size > 500 * 1024) throw new Error('Gambar terlalu besar (maks 500 KB setelah dikecilkan)');
  const path = `${crypto.randomUUID()}.jpg`;
  const r = await fetch(`${SB_URL}/storage/v1/object/qpub-images/${path}`, { method: 'POST', headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, 'Content-Type': 'image/jpeg' }, body: blob });
  if (!r.ok) throw new Error('Gagal mengunggah gambar');
  return `${SB_URL}/storage/v1/object/public/qpub-images/${path}`;
}
const blankQ = () => ({ kind: 'choice', prompt: '', image_url: '', options: ['', '', '', ''], correct: [0], time_limit: 20, points: 1000 });
async function edit(id) {
  let quiz = { title: '', description: '', emoji: '🧠', is_public: true, questions: [blankQ()] };
  if (id) { quiz = await rpc('qpub_get_quiz_for_edit', { p_key: hostKey(), p_id: id }); if (!quiz) throw new Error('Kuis tidak ditemukan di perangkat ini'); }
  const draftKey = 'q7_draft_' + (id || 'new');
  const draft = !id && store.get(draftKey); if (draft) { try { quiz = JSON.parse(draft); } catch {} }
  const save = () => store.set(draftKey, JSON.stringify(quiz));
  const render = () => {
    setView(`<h1>${id ? 'Edit' : 'Buat'} kuis</h1><form id="f" class="card" style="display:grid;gap:12px">
      <div class="two"><div class="field"><label for="title">Judul</label><input id="title" maxlength="120" value="${esc(quiz.title)}" required></div>
      <div class="field"><label for="emoji">Emoji</label><input id="emoji" maxlength="4" value="${esc(quiz.emoji)}"></div></div>
      <div class="field"><label for="desc">Deskripsi</label><textarea id="desc" maxlength="500" rows="2">${esc(quiz.description)}</textarea></div>
      <label class="row"><input type="checkbox" id="pub" style="width:22px;height:22px" ${quiz.is_public ? 'checked' : ''}> Tampilkan di halaman Jelajahi</label>
      <div id="qs">${quiz.questions.map(qHtml).join('')}</div>
      <div class="row"><button type="button" class="btn ghost" id="addq">+ Tambah soal</button><button class="btn" id="savebtn">💾 Simpan kuis</button></div></form>`);
    const bind = (sel, fn) => $app.querySelectorAll(sel).forEach(fn);
    $('#title').oninput = e => { quiz.title = e.target.value; save(); };
    $('#emoji').oninput = e => { quiz.emoji = e.target.value; save(); };
    $('#desc').oninput = e => { quiz.description = e.target.value; save(); };
    $('#pub').onchange = e => { quiz.is_public = e.target.checked; save(); };
    $('#addq').onclick = () => { quiz.questions.push(blankQ()); save(); render(); };
    bind('[data-f]', el => el.oninput = el.onchange = e => { const [i, f] = el.dataset.f.split(':'); const q = quiz.questions[i];
      let v = el.value; if (f === 'time_limit' || f === 'points') v = +v || 0;
      if (f === 'kind') { q.kind = v; q.correct = v === 'type' ? [''] : [0]; if (v === 'choice' && q.options.length < 2) q.options = ['', '', '', '']; save(); render(); return; }
      q[f] = v; save(); });
    bind('[data-up]', el => el.onchange = async () => { const f = el.files[0]; if (!f) return; try { toast('Mengunggah…'); quiz.questions[+el.dataset.up].image_url = await uploadImage(f); save(); render(); toast('Gambar terunggah ✔'); } catch (e) { fail(e); } });
    bind('[data-opt]', el => el.oninput = () => { const [i, j] = el.dataset.opt.split(':'); quiz.questions[i].options[j] = el.value; save(); });
    bind('[data-ok]', el => el.onchange = () => { const [i, j] = el.dataset.ok.split(':').map(Number); const q = quiz.questions[i];
      q.correct = el.type === 'radio' ? [j] : (el.checked ? [...new Set([...q.correct, j])] : q.correct.filter(x => x !== j)); save(); });
    bind('[data-acc]', el => el.oninput = () => { quiz.questions[el.dataset.acc].correct = el.value.split(',').map(s => s.trim()).filter(Boolean); save(); });
    bind('[data-del]', el => el.onclick = () => { if (quiz.questions.length > 1) { quiz.questions.splice(+el.dataset.del, 1); save(); render(); } else toast('Minimal 1 soal'); });
    bind('[data-addopt]', el => el.onclick = () => { const q = quiz.questions[+el.dataset.addopt]; if (q.options.length < 6) { q.options.push(''); save(); render(); } });
    bind('[data-rmopt]', el => el.onclick = () => { const i = +el.dataset.rmopt, q = quiz.questions[i]; if (q.options.length > 2) { q.options.pop(); q.correct = q.correct.filter(x => x < q.options.length); if (!q.correct.length) q.correct = [0]; save(); render(); } });
    $('#f').onsubmit = async e => {
      e.preventDefault(); const b = $('#savebtn'); b.disabled = true;
      try {
        const payload = { ...quiz, id: id || undefined, questions: quiz.questions.map(q => ({ ...q, correct: q.kind === 'type' ? q.correct : q.correct })) };
        await rpc('qpub_save_quiz', { p_key: hostKey(), p_quiz: payload });
        try { localStorage.removeItem(draftKey); } catch {}
        toast('Kuis tersimpan ✔'); location.hash = '#/mine';
      } catch (err) { b.disabled = false; fail(err); }
    };
  };
  const qHtml = (q, i) => {
    const multi = q.kind === 'choice';
    let body = '';
    if (q.kind === 'choice') body = q.options.map((o, j) => `<div class="opt-row"><input type="checkbox" data-ok="${i}:${j}" ${q.correct.includes(j) ? 'checked' : ''} aria-label="Pilihan ${j + 1} benar"><input type="text" data-opt="${i}:${j}" value="${esc(o)}" placeholder="Pilihan ${j + 1}" maxlength="150"></div>`).join('') +
      `<div class="row"><button type="button" class="btn sm ghost" data-addopt="${i}">+ Pilihan</button><button type="button" class="btn sm ghost" data-rmopt="${i}">− Pilihan</button><span class="muted">Centang jawaban yang benar</span></div>`;
    else if (q.kind === 'tf') body = ['Benar', 'Salah'].map((o, j) => `<div class="opt-row"><input type="radio" name="tf${i}" data-ok="${i}:${j}" ${q.correct.includes(j) ? 'checked' : ''} aria-label="${o} adalah jawaban"> ${o}</div>`).join('');
    else body = `<div class="field"><label>Jawaban yang diterima (pisahkan dengan koma)</label><input data-acc="${i}" value="${esc((q.correct || []).join(', '))}" placeholder="jakarta, dki jakarta"></div>`;
    return `<fieldset class="card qedit"><legend><b>Soal ${i + 1}</b></legend>
      <div class="two"><div class="field"><label>Tipe</label><select data-f="${i}:kind"><option value="choice" ${q.kind === 'choice' ? 'selected' : ''}>Pilihan ganda</option><option value="tf" ${q.kind === 'tf' ? 'selected' : ''}>Benar / Salah</option><option value="type" ${q.kind === 'type' ? 'selected' : ''}>Ketik jawaban</option></select></div>
      <div class="field"><label>Gambar (opsional)</label><input data-f="${i}:image_url" value="${esc(q.image_url || '')}" placeholder="https://… atau unggah"><div class="row"><input type="file" accept="image/*" data-up="${i}" aria-label="Unggah gambar soal" style="padding:6px">${q.image_url ? `<img src="${esc(q.image_url)}" alt="" style="height:40px;border-radius:6px">` : ''}</div></div></div>
      <div class="field"><label>Pertanyaan</label><textarea data-f="${i}:prompt" rows="2" maxlength="400" required>${esc(q.prompt)}</textarea></div>${body}
      <div class="two"><div class="field"><label>Waktu (detik)</label><select data-f="${i}:time_limit">${[5, 10, 20, 30, 60, 120].map(t => `<option ${q.time_limit === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="field"><label>Poin</label><select data-f="${i}:points">${[0, 500, 1000, 2000].map(t => `<option ${q.points === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>
      <button type="button" class="btn sm danger" data-del="${i}">Hapus soal</button></fieldset>`;
  };
  render();
}

/* ---------- solo practice ---------- */
async function solo(id) {
  const quiz = await rpc('qpub_play_quiz', { p_id: id });
  let i = 0, score = 0, stopTimer = null; const qs = quiz.questions;
  cleanup = () => stopTimer && stopTimer();
  const show = () => {
    if (stopTimer) stopTimer();
    if (i >= qs.length) { setView(`<div class="stage"><h1>Selesai! 🏁</h1><p class="result">${score} / ${qs.length} benar</p><div class="row" style="justify-content:center"><button class="btn" id="again">Main lagi</button><a class="btn ghost" href="#/discover">Kuis lain</a></div></div>`); $('#again').onclick = () => { i = 0; score = 0; show(); }; return; }
    const q = qs[i]; let done = false;
    setView(`<div class="stage"><p class="muted">${esc(quiz.emoji)} ${esc(quiz.title)} · Soal ${i + 1} / ${qs.length}</p>${timerBar(q.time_limit * 1000, q.time_limit)}${q.image_url ? `<img class="qimg" src="${esc(q.image_url)}" alt="">` : ''}<div class="prompt">${esc(q.prompt)}</div><div id="body">${optionsHtml(q, 'play')}</div><div id="fb"></div></div>`);
    const finish = async ans => {
      if (done) return; done = true; if (stopTimer) stopTimer();
      let r = { correct: false, answer: [] };
      try { r = await rpc('qpub_solo_check', { p_question_id: q.id, p_answer: ans }); } catch (e) { fail(e); }
      if (r.correct) score++;
      $('#body').innerHTML = optionsHtml({ ...q, correct: r.answer }, 'reveal');
      $('#fb').innerHTML = `<p class="result ${r.correct ? 'ok' : 'no'}">${ans === null ? '⏰ Waktu habis' : r.correct ? '✔ Benar!' : '✖ Kurang tepat'}</p><button class="btn big" id="nx">${i + 1 >= qs.length ? 'Lihat hasil' : 'Lanjut'}</button>`;
      $('#nx').onclick = () => { i++; show(); };
    };
    $app.querySelectorAll('.opt').forEach(b => b.onclick = () => finish({ i: +b.dataset.i }));
    const f = $('#tf'); if (f) f.onsubmit = e => { e.preventDefault(); finish({ t: $('#ans').value }); };
    stopTimer = startTimer(q.time_limit * 1000, q.time_limit);
    const to = setTimeout(() => finish(null), q.time_limit * 1000); const prev = stopTimer; stopTimer = () => { prev(); clearTimeout(to); };
  };
  show();
}

async function study(id) {
  const quiz = await rpc('qpub_study_quiz', { p_id: id });
  if (!quiz) throw new Error('Kuis tidak tersedia untuk kartu belajar (hanya kuis publik)');
  let i = 0, flipped = false, order = quiz.questions.map((_, k) => k), known = new Set();
  const ans = q => q.kind === 'tf' || q.kind === 'choice' ? q.correct.map(k => q.options[k]).join(' / ') : q.correct.join(' / ');
  const show = () => {
    const q = quiz.questions[order[i]];
    setView(`<div class="stage"><p class="muted">${esc(quiz.emoji)} ${esc(quiz.title)} · Kartu ${i + 1} / ${order.length} · Hafal: ${known.size}</p>
      <button class="card" id="card" style="width:100%;min-height:240px;cursor:pointer;font:inherit;color:inherit" aria-live="polite">${flipped
        ? `<div class="muted">Jawaban</div><div class="prompt">${esc(ans(q))}</div>` : `${q.image_url ? `<img class="qimg" src="${esc(q.image_url)}" alt="">` : ''}<div class="muted">Pertanyaan (ketuk untuk membalik)</div><div class="prompt">${esc(q.prompt)}</div>`}</button>
      <div class="row" style="justify-content:center;margin-top:14px"><button class="btn ghost" id="prev" ${i ? '' : 'disabled'}>← Sebelumnya</button>
      <button class="btn ghost" id="know">${known.has(order[i]) ? '✓ Hafal' : 'Tandai hafal'}</button>
      <button class="btn ghost" id="shuf">🔀 Acak</button><button class="btn" id="nx" ${i + 1 < order.length ? '' : 'disabled'}>Berikutnya →</button></div></div>`);
    $('#card').onclick = () => { flipped = !flipped; show(); };
    $('#prev').onclick = () => { i--; flipped = false; show(); }; $('#nx').onclick = () => { i++; flipped = false; show(); };
    $('#know').onclick = () => { known.has(order[i]) ? known.delete(order[i]) : known.add(order[i]); show(); };
    $('#shuf').onclick = () => { order.sort(() => Math.random() - .5); i = 0; flipped = false; show(); };
  };
  show();
}

function about() {
  setView(`<h1>Tentang &amp; privasi</h1><div class="card"><p><b>quiz.7mit</b> adalah platform kuis gratis. Tidak perlu akun.</p>
    <ul><li>Nama panggilan pemain hanya dipakai selama game berlangsung; game otomatis dihapus setelah 24 jam.</li>
    <li>Kuis kamu terikat pada kunci acak yang disimpan di browser ini (bukan email/kata sandi). Menghapus data browser berarti kehilangan akses edit.</li>
    <li>Kuis berstatus publik bisa dilihat dan dimainkan siapa saja. Jangan menaruh data pribadi di dalam kuis.</li>
    <li>Data kuis publik disimpan di tabel terpisah (<code>qpub_*</code>) dan tidak bercampur dengan data kelas/portal 7MIT.</li></ul></div>`);
}

route();
})();
