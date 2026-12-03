-- ============================================================================
-- SUPABASE SETUP: public.backtests TABLE & ROW LEVEL SECURITY (RLS)
-- Paste and run this script in your Supabase SQL Editor.
-- Safe to re-run (uses IF NOT EXISTS / DROP POLICY IF EXISTS).
-- Does NOT modify settings, days, or storage tables.
-- ============================================================================

-- 1. Create public.backtests table
create table if not exists public.backtests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date text not null,
  symbol text not null,
  data jsonb not null default '{"attempts":[]}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, date, symbol)
);

-- 2. Index for fast chronological listing per user
create index if not exists idx_backtests_user_date
  on public.backtests (user_id, date desc);

-- 3. Enable Row Level Security (RLS)
alter table public.backtests enable row level security;

-- 4. Clean up policies if re-running
drop policy if exists "Users can select own backtests" on public.backtests;
drop policy if exists "Users can insert own backtests" on public.backtests;
drop policy if exists "Users can update own backtests" on public.backtests;
drop policy if exists "Users can delete own backtests" on public.backtests;

-- 5. RLS Policies (authenticated user can only access their own rows)
create policy "Users can select own backtests"
  on public.backtests
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can insert own backtests"
  on public.backtests
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update own backtests"
  on public.backtests
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete own backtests"
  on public.backtests
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 6. Reload PostgREST schema cache immediately so the API sees public.backtests right away
notify pgrst, 'reload schema';
