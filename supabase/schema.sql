-- Run It Again — database schema (spec §4).
-- Paste into Supabase → SQL Editor → Run. Safe to re-run: it only creates what's missing.
--
-- Access model:
--   * Film tables (orgs, games, clips, clip_actions) are readable by anyone with the
--     site's public key, so the M1 demo works without accounts.
--   * org_codes and the M2+ tables have row-level security on and no public policies:
--     only the server (service role key) can touch them until accounts exist.
--   * ingest/publish.py writes with the service role key, which bypasses RLS.

-- Film data ------------------------------------------------------------------

create table if not exists orgs (
	id text primary key,                          -- 'cmu'
	name text not null,
	home_team text not null,                      -- Synergy Team value for this program
	home_code text not null,                      -- Synergy game-code abbreviation, e.g. 'CMT'
	self_scout_enabled boolean not null default false,
	upcoming_opponent text                        -- default team for new quizzes
);

create table if not exists org_codes (
	org_id text primary key references orgs on delete cascade,
	player_code text not null unique,
	coach_code text not null unique
);

create table if not exists games (
	id text primary key,                          -- '2026-02-22-eue-at-cmt'
	org_id text not null references orgs on delete cascade,
	game_code text not null,                      -- 'EUE@CMT'
	date date not null,
	opponent text not null,
	location text check (location in ('home', 'away')),
	folder text not null,
	clip_count int not null
);
create index if not exists games_org_opponent on games (org_id, opponent);

create table if not exists clips (
	id text primary key,                          -- '<game id>-<clip no>'
	game_id text not null references games on delete cascade,
	clip_no int not null,                         -- row position in Export.csv = video/N.mp4
	offense_team text,
	period int,
	clock text,
	duration_s real,
	result_raw text,
	result_bucket text check (result_bucket in ('make', 'miss', 'turnover', 'fouled')),
	synergy_string text not null,
	quizzable boolean not null,
	video_key text not null,                      -- object key in the R2 bucket
	video_uploaded boolean not null default false,
	unique (game_id, clip_no)
);
create index if not exists clips_game on clips (game_id);
create index if not exists clips_offense on clips (offense_team) where quizzable;

create table if not exists clip_actions (
	clip_id text not null references clips on delete cascade,
	seq int not null,                             -- 1 = primary player
	jersey text,
	player text not null,
	play_type text not null,
	primary key (clip_id, seq)
);
create index if not exists clip_actions_player on clip_actions (player);

-- One row per (team, player): who appears on film for each team, and how often.
create or replace view team_players as
select g.org_id, c.offense_team as team, a.player, max(a.jersey) as jersey, count(*) as actions
from clip_actions a
join clips c on c.id = a.clip_id
join games g on g.id = c.game_id
where c.quizzable
group by g.org_id, c.offense_team, a.player;

-- App users and results (M2+) ---------------------------------------------------

create table if not exists members (
	id uuid primary key default gen_random_uuid(),
	org_id text not null references orgs on delete cascade,
	display_name text not null,
	role text not null check (role in ('player', 'coach')),
	created_at timestamptz not null default now(),
	unique (org_id, display_name)
);

create table if not exists live_sessions (
	id uuid primary key default gen_random_uuid(),
	org_id text not null references orgs on delete cascade,
	host_member_id uuid references members on delete set null,
	team text not null,
	join_code text not null,
	status text not null default 'lobby' check (status in ('lobby', 'question', 'reveal', 'finished')),
	current_question int not null default 0,
	questions jsonb not null default '[]',
	created_at timestamptz not null default now()
);

create table if not exists quiz_attempts (
	id uuid primary key default gen_random_uuid(),
	org_id text not null references orgs on delete cascade,
	member_id uuid references members on delete set null,    -- null = anonymous demo
	team text not null,
	mode text not null check (mode in ('solo', 'live')),
	live_session_id uuid references live_sessions on delete set null,
	started_at timestamptz not null default now(),
	finished_at timestamptz,
	score int,
	total int not null
);

create table if not exists answers (
	attempt_id uuid not null references quiz_attempts on delete cascade,
	question_idx int not null,
	question_type text not null,       -- 'name_play_type' | 'name_player' | 'predict_result' | 'predict_action' | 'stat_*'
	fact_key text not null,            -- tendency tested, e.g. 'player:Darren Rubin:top_action'
	clip_id text references clips on delete set null,
	chosen text,                       -- null = timed out
	correct_answer text not null,
	is_correct boolean not null,
	answered_ms int,
	primary key (attempt_id, question_idx)
);
create index if not exists answers_fact on answers (fact_key);

-- Row-level security -------------------------------------------------------------

alter table orgs enable row level security;
alter table org_codes enable row level security;
alter table games enable row level security;
alter table clips enable row level security;
alter table clip_actions enable row level security;
alter table members enable row level security;
alter table live_sessions enable row level security;
alter table quiz_attempts enable row level security;
alter table answers enable row level security;

drop policy if exists "film is public" on orgs;
create policy "film is public" on orgs for select using (true);
drop policy if exists "film is public" on games;
create policy "film is public" on games for select using (true);
drop policy if exists "film is public" on clips;
create policy "film is public" on clips for select using (true);
drop policy if exists "film is public" on clip_actions;
create policy "film is public" on clip_actions for select using (true);

-- The view runs with the caller's permissions, so it follows the policies above.
alter view team_players set (security_invoker = true);
