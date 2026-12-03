-- quiz.7mit PUBLIC schema. All objects use the prefix qpub_ and are fully
-- separate from the existing quiz_* / q7_* tables used by the school portal.
-- Access only via SECURITY DEFINER RPC functions; RLS on, no table policies.

create table public.qpub_quizzes (
  id uuid primary key default gen_random_uuid(),
  owner_hash text not null,
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 500),
  emoji text not null default '🧠' check (char_length(emoji) <= 8),
  is_public boolean not null default true,
  play_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index qpub_quizzes_owner_idx on public.qpub_quizzes(owner_hash);
create index qpub_quizzes_public_idx on public.qpub_quizzes(is_public, play_count desc);

create table public.qpub_questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.qpub_quizzes(id) on delete cascade,
  position int not null,
  kind text not null check (kind in ('choice','tf','type')),
  prompt text not null check (char_length(prompt) between 1 and 400),
  image_url text check (image_url is null or char_length(image_url) <= 500),
  options jsonb not null default '[]',
  correct jsonb not null default '[]',
  time_limit int not null default 20 check (time_limit between 5 and 240),
  points int not null default 1000 check (points between 0 and 5000)
);
create index qpub_questions_quiz_idx on public.qpub_questions(quiz_id, position);

create table public.qpub_games (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.qpub_quizzes(id) on delete cascade,
  pin text not null,
  host_hash text not null,
  status text not null default 'lobby' check (status in ('lobby','question','reveal','finished')),
  current_index int not null default -1,
  question_started_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index qpub_games_pin_idx on public.qpub_games(pin) where status <> 'finished';

create table public.qpub_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.qpub_games(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 20),
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  score int not null default 0,
  streak int not null default 0,
  joined_at timestamptz not null default now()
);
create unique index qpub_players_nick_idx on public.qpub_players(game_id, lower(nickname));

create table public.qpub_answers (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.qpub_games(id) on delete cascade,
  player_id uuid not null references public.qpub_players(id) on delete cascade,
  q_index int not null,
  answer jsonb not null,
  correct boolean not null,
  points int not null default 0,
  elapsed_ms int not null default 0,
  unique (player_id, q_index)
);
create index qpub_answers_game_idx on public.qpub_answers(game_id, q_index);

alter table public.qpub_quizzes enable row level security;
alter table public.qpub_questions enable row level security;
alter table public.qpub_games enable row level security;
alter table public.qpub_players enable row level security;
alter table public.qpub_answers enable row level security;
revoke all on public.qpub_quizzes, public.qpub_questions, public.qpub_games, public.qpub_players, public.qpub_answers from public, anon, authenticated;

-- helpers --------------------------------------------------------------
create function public.qpub_hash(p_key text) returns text language sql immutable
as $$ select encode(sha256(convert_to(coalesce(p_key,''), 'utf8')), 'hex') $$;

create function public.qpub_grade(p_kind text, p_correct jsonb, p_ans jsonb) returns boolean
language plpgsql immutable as $$
declare t text;
begin
  if p_kind in ('choice','tf') then
    if p_ans ? 'i' then
      return exists (select 1 from jsonb_array_elements(p_correct) e where e = to_jsonb((p_ans->>'i')::int));
    end if;
    return false;
  end if;
  t := lower(btrim(coalesce(p_ans->>'t','')));
  if t = '' then return false; end if;
  return exists (select 1 from jsonb_array_elements_text(p_correct) e where lower(btrim(e)) = t);
exception when others then
  return false;
end $$;

-- authoring ------------------------------------------------------------
create function public.qpub_save_quiz(p_key text, p_quiz jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_hash text; v_id uuid; q jsonb; n int := 0; v_kind text; v_opts jsonb; v_corr jsonb;
begin
  if length(coalesce(p_key,'')) < 16 then raise exception 'Kunci perangkat tidak valid'; end if;
  v_hash := qpub_hash(p_key);
  if jsonb_typeof(p_quiz->'questions') <> 'array' or jsonb_array_length(p_quiz->'questions') not between 1 and 100 then
    raise exception 'Kuis harus punya 1-100 soal';
  end if;
  if nullif(btrim(p_quiz->>'title'),'') is null then raise exception 'Judul wajib diisi'; end if;

  if nullif(p_quiz->>'id','') is not null then
    v_id := (p_quiz->>'id')::uuid;
    update qpub_quizzes set title = left(btrim(p_quiz->>'title'),120),
      description = left(coalesce(p_quiz->>'description',''),500),
      emoji = left(coalesce(nullif(p_quiz->>'emoji',''),'🧠'),8),
      is_public = coalesce((p_quiz->>'is_public')::boolean, true), updated_at = now()
     where id = v_id and owner_hash = v_hash;
    if not found then raise exception 'Bukan pemilik kuis ini'; end if;
    delete from qpub_questions where quiz_id = v_id;
  else
    insert into qpub_quizzes(owner_hash,title,description,emoji,is_public)
    values (v_hash, left(btrim(p_quiz->>'title'),120), left(coalesce(p_quiz->>'description',''),500),
            left(coalesce(nullif(p_quiz->>'emoji',''),'🧠'),8), coalesce((p_quiz->>'is_public')::boolean, true))
    returning id into v_id;
  end if;

  for q in select * from jsonb_array_elements(p_quiz->'questions') loop
    n := n + 1;
    v_kind := q->>'kind';
    if v_kind not in ('choice','tf','type') then raise exception 'Soal % : tipe tidak valid', n; end if;
    if nullif(btrim(q->>'prompt'),'') is null then raise exception 'Soal % : pertanyaan kosong', n; end if;
    v_corr := coalesce(q->'correct','[]'::jsonb);
    if jsonb_typeof(v_corr) <> 'array' or jsonb_array_length(v_corr) = 0 then raise exception 'Soal % : jawaban benar belum dipilih', n; end if;
    if v_kind = 'tf' then
      v_opts := '["Benar","Salah"]'::jsonb;
    elsif v_kind = 'choice' then
      v_opts := coalesce(q->'options','[]'::jsonb);
      if jsonb_typeof(v_opts) <> 'array' or jsonb_array_length(v_opts) not between 2 and 6 then raise exception 'Soal % : butuh 2-6 pilihan', n; end if;
      if exists (select 1 from jsonb_array_elements_text(v_opts) o where btrim(o)='') then raise exception 'Soal % : ada pilihan kosong', n; end if;
    else
      v_opts := '[]'::jsonb;
    end if;
    insert into qpub_questions(quiz_id, position, kind, prompt, image_url, options, correct, time_limit, points)
    values (v_id, n, v_kind, left(btrim(q->>'prompt'),400), nullif(left(btrim(coalesce(q->>'image_url','')),500),''),
            v_opts, v_corr, greatest(5, least(240, coalesce((q->>'time_limit')::int, 20))),
            greatest(0, least(5000, coalesce((q->>'points')::int, 1000))));
  end loop;
  return v_id;
end $$;

create function public.qpub_delete_quiz(p_key text, p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  delete from qpub_quizzes where id = p_id and owner_hash = qpub_hash(p_key);
  return found;
end $$;

create function public.qpub_my_quizzes(p_key text) returns jsonb
language sql security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'title',q.title,'description',q.description,'emoji',q.emoji,
    'is_public',q.is_public,'play_count',q.play_count,'updated_at',q.updated_at,
    'q_count',(select count(*) from qpub_questions x where x.quiz_id=q.id)) order by q.updated_at desc), '[]'::jsonb)
  from qpub_quizzes q where q.owner_hash = qpub_hash(p_key) $$;

create function public.qpub_get_quiz_for_edit(p_key text, p_id uuid) returns jsonb
language sql security definer set search_path = public as $$
  select jsonb_build_object('id',q.id,'title',q.title,'description',q.description,'emoji',q.emoji,'is_public',q.is_public,
    'questions',(select coalesce(jsonb_agg(jsonb_build_object('kind',x.kind,'prompt',x.prompt,'image_url',x.image_url,
        'options',x.options,'correct',x.correct,'time_limit',x.time_limit,'points',x.points) order by x.position),'[]'::jsonb)
      from qpub_questions x where x.quiz_id=q.id))
  from qpub_quizzes q where q.id = p_id and q.owner_hash = qpub_hash(p_key) $$;

-- discovery + solo play ------------------------------------------------
create function public.qpub_discover(p_search text default '') returns jsonb
language sql security definer set search_path = public as $$
  select coalesce(jsonb_agg(r), '[]'::jsonb) from (
    select jsonb_build_object('id',q.id,'title',q.title,'description',q.description,'emoji',q.emoji,
      'play_count',q.play_count,'q_count',c.n) as r
    from qpub_quizzes q
    join lateral (select count(*) n from qpub_questions x where x.quiz_id=q.id) c on c.n > 0
    where q.is_public and (coalesce(p_search,'') = '' or q.title ilike '%'||replace(replace(p_search,'%',''),'_','')||'%')
    order by q.play_count desc, q.updated_at desc limit 60) t $$;

create function public.qpub_play_quiz(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  update qpub_quizzes set play_count = play_count + 1 where id = p_id;
  select jsonb_build_object('id',q.id,'title',q.title,'emoji',q.emoji,
    'questions',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'prompt',x.prompt,'image_url',x.image_url,
        'options',x.options,'time_limit',x.time_limit,'points',x.points) order by x.position),'[]'::jsonb)
      from qpub_questions x where x.quiz_id=q.id)) into v
  from qpub_quizzes q where q.id = p_id;
  if v is null then raise exception 'Kuis tidak ditemukan'; end if;
  return v;
end $$;

create function public.qpub_solo_check(p_question_id uuid, p_answer jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x qpub_questions;
begin
  select * into x from qpub_questions where id = p_question_id;
  if not found then raise exception 'Soal tidak ditemukan'; end if;
  return jsonb_build_object('correct', qpub_grade(x.kind, x.correct, p_answer), 'answer', x.correct);
end $$;

-- live games -----------------------------------------------------------
create function public.qpub_host_game(p_key text, p_quiz_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_hash text; v_pin text; v_id uuid; tries int := 0;
begin
  if length(coalesce(p_key,'')) < 16 then raise exception 'Kunci perangkat tidak valid'; end if;
  v_hash := qpub_hash(p_key);
  if not exists (select 1 from qpub_quizzes where id = p_quiz_id and (owner_hash = v_hash or is_public)) then
    raise exception 'Kuis tidak ditemukan';
  end if;
  if not exists (select 1 from qpub_questions where quiz_id = p_quiz_id) then raise exception 'Kuis belum punya soal'; end if;
  delete from qpub_games where created_at < now() - interval '1 day';
  loop
    v_pin := lpad((floor(random()*1000000))::int::text, 6, '0');
    begin
      insert into qpub_games(quiz_id, pin, host_hash) values (p_quiz_id, v_pin, v_hash) returning id into v_id;
      exit;
    exception when unique_violation then
      tries := tries + 1;
      if tries > 20 then raise exception 'Gagal membuat PIN, coba lagi'; end if;
    end;
  end loop;
  update qpub_quizzes set play_count = play_count + 1 where id = p_quiz_id;
  return jsonb_build_object('game_id', v_id, 'pin', v_pin);
end $$;

create function public.qpub_join(p_pin text, p_nick text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g qpub_games; p qpub_players; v_nick text := btrim(coalesce(p_nick,''));
begin
  if char_length(v_nick) not between 1 and 20 then raise exception 'Nama panggilan 1-20 karakter'; end if;
  select * into g from qpub_games where pin = btrim(p_pin) and status <> 'finished';
  if not found then raise exception 'PIN tidak ditemukan atau game sudah selesai'; end if;
  begin
    insert into qpub_players(game_id, nickname) values (g.id, v_nick) returning * into p;
  exception when unique_violation then
    raise exception 'Nama itu sudah dipakai di game ini';
  end;
  return jsonb_build_object('game_id', g.id, 'token', p.token, 'player_id', p.id, 'nickname', p.nickname);
end $$;

create function public.qpub_game_state(p_game_id uuid, p_who text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g qpub_games; me qpub_players; is_host boolean; q qpub_questions;
  v_total int; v_players int; v_answered int; v_elapsed numeric; v_title text; v_emoji text;
  res jsonb; qv jsonb; board jsonb; myans qpub_answers; v_rank int; v_dist jsonb;
begin
  select * into g from qpub_games where id = p_game_id;
  if not found then raise exception 'Game tidak ditemukan'; end if;
  is_host := qpub_hash(p_who) = g.host_hash;
  if not is_host then
    select * into me from qpub_players where game_id = g.id and token = p_who;
    if not found then raise exception 'Kamu tidak ada di game ini'; end if;
  end if;
  select count(*) into v_total from qpub_questions where quiz_id = g.quiz_id;
  select count(*) into v_players from qpub_players where game_id = g.id;
  select title, emoji into v_title, v_emoji from qpub_quizzes where id = g.quiz_id;

  if g.status = 'question' then
    select * into q from qpub_questions where quiz_id = g.quiz_id order by position offset g.current_index limit 1;
    select count(*) into v_answered from qpub_answers where game_id = g.id and q_index = g.current_index;
    v_elapsed := extract(epoch from (now() - g.question_started_at));
    if v_elapsed >= q.time_limit + 0.5 or (v_players > 0 and v_answered >= v_players) then
      update qpub_games set status = 'reveal', updated_at = now() where id = g.id and status = 'question';
      g.status := 'reveal';
    end if;
  end if;

  res := jsonb_build_object('status', g.status, 'pin', g.pin, 'index', g.current_index, 'total', v_total,
     'title', v_title, 'emoji', v_emoji, 'player_count', v_players, 'is_host', is_host);

  select coalesce(jsonb_agg(jsonb_build_object('id',id,'nickname',nickname,'score',score,'streak',streak) order by score desc, joined_at), '[]'::jsonb)
    into board from (select * from qpub_players where game_id = g.id order by score desc, joined_at limit 200) s;
  res := res || jsonb_build_object('players', board);

  if g.status in ('question','reveal') then
    select * into q from qpub_questions where quiz_id = g.quiz_id order by position offset g.current_index limit 1;
    select count(*) into v_answered from qpub_answers where game_id = g.id and q_index = g.current_index;
    v_elapsed := extract(epoch from (now() - g.question_started_at));
    qv := jsonb_build_object('kind', q.kind, 'prompt', q.prompt, 'image_url', q.image_url, 'options', q.options,
       'time_limit', q.time_limit, 'points', q.points,
       'remaining_ms', greatest(0, round((q.time_limit - v_elapsed) * 1000)));
    res := res || jsonb_build_object('question', qv, 'answered', v_answered);
    if g.status = 'reveal' then
      select coalesce(jsonb_object_agg(k, c), '{}'::jsonb) into v_dist from (
        select coalesce(answer->>'i', lower(btrim(answer->>'t'))) k, count(*) c
        from qpub_answers where game_id = g.id and q_index = g.current_index group by 1) d;
      res := jsonb_set(res, '{question}', qv || jsonb_build_object('correct', q.correct, 'distribution', v_dist));
    end if;
  end if;

  if not is_host then
    select 1 + count(*) into v_rank from qpub_players where game_id = g.id and score > me.score;
    res := res || jsonb_build_object('me', jsonb_build_object('id', me.id, 'nickname', me.nickname, 'score', me.score, 'streak', me.streak, 'rank', v_rank));
    if g.status in ('question','reveal') then
      select * into myans from qpub_answers where player_id = me.id and q_index = g.current_index;
      if found then
        res := jsonb_set(res, '{me}', (res->'me') || jsonb_build_object('answered', true,
          'correct', case when g.status = 'reveal' then to_jsonb(myans.correct) else null end,
          'points', case when g.status = 'reveal' then myans.points else null end));
      else
        res := jsonb_set(res, '{me}', (res->'me') || jsonb_build_object('answered', false));
      end if;
    end if;
  end if;
  return res;
end $$;

create function public.qpub_host_action(p_key text, p_game_id uuid, p_action text, p_arg text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g qpub_games; v_total int;
begin
  select * into g from qpub_games where id = p_game_id and host_hash = qpub_hash(p_key);
  if not found then raise exception 'Bukan host game ini'; end if;
  select count(*) into v_total from qpub_questions where quiz_id = g.quiz_id;
  if p_action = 'start' then
    if g.status <> 'lobby' then raise exception 'Game sudah dimulai'; end if;
    update qpub_games set status='question', current_index=0, question_started_at=now(), updated_at=now() where id=g.id;
  elsif p_action = 'reveal' then
    if g.status = 'question' then update qpub_games set status='reveal', updated_at=now() where id=g.id; end if;
  elsif p_action = 'next' then
    if g.status = 'question' then
      update qpub_games set status='reveal', updated_at=now() where id=g.id;
    elsif g.status = 'reveal' then
      if g.current_index + 1 >= v_total then
        update qpub_games set status='finished', updated_at=now() where id=g.id;
      else
        update qpub_games set status='question', current_index=g.current_index+1, question_started_at=now(), updated_at=now() where id=g.id;
      end if;
    end if;
  elsif p_action = 'end' then
    update qpub_games set status='finished', updated_at=now() where id=g.id;
  elsif p_action = 'kick' then
    delete from qpub_players where game_id = g.id and id = p_arg::uuid;
  else
    raise exception 'Aksi tidak dikenal';
  end if;
  return jsonb_build_object('ok', true);
end $$;

create function public.qpub_submit(p_token text, p_game_id uuid, p_answer jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g qpub_games; me qpub_players; q qpub_questions; v_ms int; v_ok boolean; v_pts int := 0;
begin
  select * into g from qpub_games where id = p_game_id;
  if not found then raise exception 'Game tidak ditemukan'; end if;
  select * into me from qpub_players where game_id = g.id and token = p_token;
  if not found then raise exception 'Kamu tidak ada di game ini'; end if;
  if g.status <> 'question' then return jsonb_build_object('accepted', false); end if;
  select * into q from qpub_questions where quiz_id = g.quiz_id order by position offset g.current_index limit 1;
  v_ms := round(extract(epoch from (now() - g.question_started_at)) * 1000);
  if v_ms > q.time_limit * 1000 + 1500 then return jsonb_build_object('accepted', false); end if;
  v_ms := greatest(0, least(v_ms, q.time_limit * 1000));
  v_ok := qpub_grade(q.kind, q.correct, p_answer);
  if v_ok then
    v_pts := round(q.points * (1 - 0.5 * v_ms::numeric / (q.time_limit * 1000))) + least(me.streak, 5) * 50;
  end if;
  begin
    insert into qpub_answers(game_id, player_id, q_index, answer, correct, points, elapsed_ms)
    values (g.id, me.id, g.current_index, p_answer, v_ok, v_pts, v_ms);
  exception when unique_violation then
    return jsonb_build_object('accepted', false);
  end;
  update qpub_players set score = score + v_pts, streak = case when v_ok then streak + 1 else 0 end where id = me.id;
  return jsonb_build_object('accepted', true);
end $$;

-- grants: only the public qpub_ RPCs are callable from the client
revoke execute on function public.qpub_hash(text), public.qpub_grade(text,jsonb,jsonb) from public, anon, authenticated;
do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('qpub_save_quiz','qpub_delete_quiz','qpub_my_quizzes','qpub_get_quiz_for_edit',
      'qpub_discover','qpub_play_quiz','qpub_solo_check','qpub_host_game','qpub_join','qpub_game_state','qpub_host_action','qpub_submit')
  loop
    execute format('revoke execute on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
