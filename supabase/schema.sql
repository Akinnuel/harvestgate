-- HarvestGate demo persistence schema.
-- DEMO ONLY: every farmer, call, tonnage, reward, and receipt is synthetic.
-- Do not store real farmer data, phone numbers, payment data, or secrets here.
--
-- The app writes one jsonb row with id like 'visitor-%' through the Supabase REST API.
-- RLS policies below allow the public anon key to read/write only visitor rows.

create table if not exists public.harvestgate_state (
  id text primary key,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.harvestgate_state enable row level security;

-- Supabase's anon role needs table privileges in addition to RLS policies.
grant select, insert, update, delete on table public.harvestgate_state to anon;

-- Idempotent demo-only policies: anon may touch only visitor rows.
drop policy if exists "harvestgate_demo_select" on public.harvestgate_state;
create policy "harvestgate_demo_select"
  on public.harvestgate_state
  for select
  to anon
  using (id like 'visitor-%');

drop policy if exists "harvestgate_demo_insert" on public.harvestgate_state;
create policy "harvestgate_demo_insert"
  on public.harvestgate_state
  for insert
  to anon
  with check (id like 'visitor-%');

drop policy if exists "harvestgate_demo_update" on public.harvestgate_state;
create policy "harvestgate_demo_update"
  on public.harvestgate_state
  for update
  to anon
  using (id like 'visitor-%')
  with check (id like 'visitor-%');

drop policy if exists "harvestgate_demo_delete" on public.harvestgate_state;
create policy "harvestgate_demo_delete"
  on public.harvestgate_state
  for delete
  to anon
  using (id like 'visitor-%');

-- Optional cleanup:
-- delete from public.harvestgate_state where id like 'visitor-%';
