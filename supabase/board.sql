-- 풍선 크기 랭킹 (Supabase → SQL Editor에 통째로 붙여넣고 Run). 여러 번 실행해도 안전.
-- '누르지 마시오'와 같은 Supabase 프로젝트를 쓴다. 닉네임 금칙어 검사는 그 게임의 dontpush_nick_bad()를 같이 씀.
-- 표는 아무도 직접 못 건드리고, 아래 두 함수(balloon_save, balloon_top)로만 읽고 씀.

create table if not exists public.balloon_board (
  id         uuid primary key,               -- 브라우저마다 만든 고유 번호
  secret     uuid not null,                  -- 그 브라우저만 아는 열쇠 (남이 내 기록을 못 덮게)
  nickname   text not null,
  size       numeric(6,2) not null,          -- 터뜨리지 않고 챙긴 최고 크기(배수)
  sized_at   timestamptz not null default now(),  -- 이 크기를 세운 때. 같은 크기면 먼저 세운 사람이 위
  created_at timestamptz not null default now()
);
create unique index if not exists balloon_board_nick_uniq on public.balloon_board (lower(nickname));
create index if not exists balloon_board_size_idx on public.balloon_board (size desc, sized_at);

alter table public.balloon_board enable row level security;   -- 정책 없음 = 직접 접근 전부 막힘
revoke all on public.balloon_board from anon, authenticated;

-- 기록 올리기 (처음이면 등록). 크기는 최고 기록만 남김
create or replace function public.balloon_save(p_id uuid, p_secret uuid, p_nick text, p_size numeric)
returns json language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r balloon_board%rowtype;
  nick text := btrim(regexp_replace(coalesce(p_nick, ''), '\s+', ' ', 'g'));
  sz numeric := trunc(p_size, 2);
begin
  if p_id is null or p_secret is null then return json_build_object('ok', false, 'err', 'bad'); end if;
  if char_length(nick) < 1 or char_length(nick) > 12 then return json_build_object('ok', false, 'err', 'nick'); end if;
  if dontpush_nick_bad(nick) then return json_build_object('ok', false, 'err', 'banned'); end if;
  if sz is null or not (sz >= 1 and sz <= 1000) then return json_build_object('ok', false, 'err', 'bad'); end if;   -- 1000 = 게임의 CONFIG.maxPop

  select * into r from balloon_board where id = p_id for update;
  begin
    if not found then
      insert into balloon_board (id, secret, nickname, size) values (p_id, p_secret, nick, sz);
      return json_build_object('ok', true);
    end if;
    if r.secret <> p_secret then return json_build_object('ok', false, 'err', 'secret'); end if;
    update balloon_board set nickname = nick, size = greatest(r.size, sz),
      sized_at = case when sz > r.size then now() else r.sized_at end
    where id = p_id;
  exception when unique_violation then return json_build_object('ok', false, 'err', 'taken');
  end;
  return json_build_object('ok', true);
end $$;

-- 순위 보기: 상위 50명 + 내 순위 + 참가 인원
create or replace function public.balloon_top(p_id uuid default null)
returns json language sql stable security definer set search_path = public, pg_temp as $$
  with ranked as (
    select id, nickname, size, row_number() over (order by size desc, sized_at, id) as rk from balloon_board
  )
  select json_build_object(
    'top',   coalesce((select json_agg(json_build_object('rank', rk, 'nick', nickname, 'size', size, 'me', id is not distinct from p_id) order by rk)
                       from ranked where rk <= 50), '[]'::json),
    'me',    (select json_build_object('rank', rk, 'nick', nickname, 'size', size) from ranked where id = p_id),
    'total', (select count(*) from balloon_board)
  );
$$;

revoke all on function public.balloon_save(uuid, uuid, text, numeric) from public, anon, authenticated;
revoke all on function public.balloon_top(uuid) from public, anon, authenticated;
grant execute on function public.balloon_save(uuid, uuid, text, numeric) to anon;
grant execute on function public.balloon_top(uuid) to anon;
