-- ============================================================================
-- Etapa -1 / Migration 2: Row Level Security for the multiplayer skeleton
--
-- Security model (see Supabase security checklist):
--   * RLS enabled on every table in the exposed `public` schema.
--   * Grants are least-privilege per operation; `anon` gets nothing.
--   * Every policy uses `TO authenticated` (never the deprecated
--     `auth.role()` check) combined with an ownership/membership
--     predicate on `auth.uid()` — role alone is authentication, not
--     authorization (BOLA/IDOR protection).
--   * UPDATE policies always carry both USING and WITH CHECK, so a row
--     cannot be reassigned to another user.
--   * Policies wrap `auth.uid()` in `(select ...)` so Postgres evaluates
--     it once per query instead of once per row.
--
-- Why SECURITY DEFINER helpers exist here:
--   Policies on campaigns/sessions/session_members must read each other
--   (owner/member lookups). Plain invoker queries would recurse
--   infinitely (campaigns -> session_members -> sessions -> campaigns).
--   The three `is_*` helpers below break the cycle: they run as the
--   owner and only return a boolean for the *calling* user.
--   Mitigations applied (per Supabase guidance for definer functions):
--     - EXECUTE revoked from PUBLIC, granted to `authenticated` only.
--     - `search_path` locked to '' (no hijackable object resolution).
--     - Body requires a non-null `auth.uid()` before any lookup.
--     - Functions return booleans only; they never expose row data.
-- ============================================================================

create or replace function public.is_campaign_owner(p_campaign_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and exists (
       select 1
       from public.campaigns c
       where c.id = p_campaign_id
         and c.owner_id = (select auth.uid())
     );
$$;

create or replace function public.is_campaign_member(p_campaign_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and exists (
       select 1
       from public.session_members sm
       join public.sessions s on s.id = sm.session_id
       where s.campaign_id = p_campaign_id
         and sm.user_id = (select auth.uid())
     );
$$;

create or replace function public.is_session_member(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and exists (
       select 1
       from public.session_members sm
       where sm.session_id = p_session_id
         and sm.user_id = (select auth.uid())
     );
$$;

revoke all on function public.is_campaign_owner(uuid) from public;
revoke all on function public.is_campaign_member(uuid) from public;
revoke all on function public.is_session_member(uuid) from public;
grant execute on function public.is_campaign_owner(uuid) to authenticated;
grant execute on function public.is_campaign_member(uuid) to authenticated;
grant execute on function public.is_session_member(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- profiles: public directory (display data only) + own-row writes.
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;

revoke all on table public.profiles from anon, authenticated;
grant select, insert, update on table public.profiles to authenticated;

create policy "profiles_select_authenticated"
  on public.profiles for select
  to authenticated
  using (true);

create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check ((select auth.uid()) = id);

create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- ---------------------------------------------------------------------------
-- campaigns: owner writes; owner + session members read.
-- Etapa -1 keeps UPDATE owner-only. GM-role edits arrive with real
-- multiplayer (P0 Etapa 5+); membership read already works today.
-- ---------------------------------------------------------------------------
alter table public.campaigns enable row level security;

revoke all on table public.campaigns from anon, authenticated;
grant select, insert, update on table public.campaigns to authenticated;

create policy "campaigns_select_owner_or_member"
  on public.campaigns for select
  to authenticated
  using (
    owner_id = (select auth.uid())
    or public.is_campaign_member(id)
  );

create policy "campaigns_insert_own"
  on public.campaigns for insert
  to authenticated
  with check (owner_id = (select auth.uid()));

create policy "campaigns_update_owner"
  on public.campaigns for update
  to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- sessions: campaign owner writes; owner + session members read.
-- ---------------------------------------------------------------------------
alter table public.sessions enable row level security;

revoke all on table public.sessions from anon, authenticated;
grant select, insert, update on table public.sessions to authenticated;

create policy "sessions_select_owner_or_member"
  on public.sessions for select
  to authenticated
  using (
    public.is_session_member(id)
    or public.is_campaign_owner(campaign_id)
  );

create policy "sessions_insert_campaign_owner"
  on public.sessions for insert
  to authenticated
  with check (public.is_campaign_owner(campaign_id));

create policy "sessions_update_campaign_owner"
  on public.sessions for update
  to authenticated
  using (public.is_campaign_owner(campaign_id))
  with check (public.is_campaign_owner(campaign_id));

-- ---------------------------------------------------------------------------
-- session_members: campaign owner manages membership; members read
-- their own session's roster.
-- ---------------------------------------------------------------------------
alter table public.session_members enable row level security;

revoke all on table public.session_members from anon, authenticated;
grant select, insert, update, delete on table public.session_members to authenticated;

create policy "session_members_select_roster_or_owner"
  on public.session_members for select
  to authenticated
  using (
    public.is_session_member(session_id)
    or public.is_campaign_owner(
         (select s.campaign_id from public.sessions s where s.id = session_id)
       )
  );

create policy "session_members_insert_campaign_owner"
  on public.session_members for insert
  to authenticated
  with check (
    public.is_campaign_owner(
      (select s.campaign_id from public.sessions s where s.id = session_id)
    )
  );

create policy "session_members_update_campaign_owner"
  on public.session_members for update
  to authenticated
  using (
    public.is_campaign_owner(
      (select s.campaign_id from public.sessions s where s.id = session_id)
    )
  )
  with check (
    public.is_campaign_owner(
      (select s.campaign_id from public.sessions s where s.id = session_id)
    )
  );

create policy "session_members_delete_campaign_owner"
  on public.session_members for delete
  to authenticated
  using (
    public.is_campaign_owner(
      (select s.campaign_id from public.sessions s where s.id = session_id)
    )
  );
