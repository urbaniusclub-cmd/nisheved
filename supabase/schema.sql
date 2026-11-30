-- Схема базы «Нишевед» (Supabase → SQL Editor → вставить целиком → Run).
-- Повторный запуск безопасен: всё создаётся через IF NOT EXISTS.
-- Доступ к таблицам — только с сервера (service_role). RLS включён без политик:
-- анонимный ключ Supabase ничего не видит.

create table if not exists users (
  id                bigint primary key,            -- id пользователя Telegram
  username          text,
  first_name        text,
  created_at        timestamptz not null default now(),
  onboarded         boolean not null default false,
  access_until      timestamptz,                   -- полный доступ действует до
  bonus_claimed     boolean not null default false,
  referrer_id       bigint,                        -- кто пригласил (ref_<id>)
  referral_credited boolean not null default false,-- пригласившему уже начислен день
  digest            boolean not null default false,-- еженедельная сводка включена
  last_digest_at    timestamptz,
  bot_started       boolean not null default false,-- бот может писать пользователю
  blocked           boolean not null default false,-- пользователь заблокировал бота
  migrated          boolean not null default false -- данные из CloudStorage перенесены
);
create index if not exists users_referrer_idx on users (referrer_id);

create table if not exists profiles (
  user_id    bigint primary key references users(id) on delete cascade,
  data       jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

create table if not exists reports (
  id          text primary key,
  user_id     bigint not null references users(id) on delete cascade,
  params      jsonb not null,                      -- ниша, цель, профиль на момент запуска
  status      text not null default 'pending',     -- pending | ready | error
  stage       int not null default 0,              -- этап генерации 0..8
  content     jsonb,                               -- содержимое отчёта (null — демо)
  done        jsonb not null default '[]',         -- отмеченные шаги плана
  share_token text unique,                         -- секрет для страницы печати
  error       text,
  attempts    int not null default 0,
  created_at  timestamptz not null default now(),
  started_at  timestamptz,
  ready_at    timestamptz
);
create index if not exists reports_user_idx on reports (user_id, created_at desc);

create table if not exists saved_news (
  user_id  bigint not null references users(id) on delete cascade,
  key      text not null,
  item     jsonb not null,
  saved_at timestamptz not null default now(),
  primary key (user_id, key)
);

create table if not exists news_cache (
  niche_key  text primary key,                     -- 'dental', 'dental:Имплантация', 'c:автосервис', 'all-business'
  label      text,
  items      jsonb not null default '[]',
  week_tip   text,
  updated_at timestamptz not null default now()
);

create table if not exists audit_requests (
  id         bigserial primary key,
  user_id    bigint references users(id) on delete set null,
  data       jsonb not null,
  delivered  boolean not null default false,
  status     text not null default 'new',
  created_at timestamptz not null default now()
);

create table if not exists payments (
  id         bigserial primary key,
  user_id    bigint references users(id) on delete set null,
  plan       text not null,
  days       int not null,
  stars      int not null default 0,
  demo       boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists settings (
  key   text primary key,
  value text
);

alter table users          enable row level security;
alter table profiles       enable row level security;
alter table reports        enable row level security;
alter table saved_news     enable row level security;
alter table news_cache     enable row level security;
alter table audit_requests enable row level security;
alter table payments       enable row level security;
alter table settings       enable row level security;

-- Расходы на Claude (plan.md, B2): каждый ответ модели; kind — news, strategy, news_refresh (ручное обновление, cost 0)
create table if not exists ai_usage (
  id            bigserial primary key,
  created_at    timestamptz not null default now(),
  kind          text not null,
  model         text not null default '',
  user_id       bigint,
  input_tokens  int not null default 0,
  output_tokens int not null default 0,
  cache_read    int not null default 0,
  cache_write   int not null default 0,
  searches      int not null default 0,
  cost_usd      numeric(10,5) not null default 0
);
create index if not exists ai_usage_created on ai_usage (created_at);
create index if not exists ai_usage_user on ai_usage (user_id, kind, created_at);
alter table ai_usage enable row level security;

-- Потрачено за текущие сутки по Москве, $
create or replace function ai_spent_today() returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(cost_usd), 0) from ai_usage
  where created_at >= (date_trunc('day', now() at time zone 'Europe/Moscow') at time zone 'Europe/Moscow');
$$;
revoke execute on function ai_spent_today() from public, anon, authenticated;
grant execute on function ai_spent_today() to service_role;
