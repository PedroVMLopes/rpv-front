-- ============================================================================
-- Co-GM: campaign guides (owner or seat.role = gm) may run the play table.
-- Owner-only admin actions (invite regenerate, kick, set role) stay separate.
-- ============================================================================

create or replace function public.play_require_guide(p_campaign_id uuid)
returns public.campaigns
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_campaign public.campaigns%rowtype;
  v_is_guide boolean := false;
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_campaign_id is null then
    raise exception 'invalid input: campaign id is required' using errcode = '22023';
  end if;

  select * into v_campaign
    from public.campaigns c
   where c.id = p_campaign_id;

  if not found or v_campaign.deleted_at is not null or v_campaign.is_solo then
    raise exception 'campaign not found' using errcode = 'P0002';
  end if;

  if v_campaign.owner_id = v_user then
    v_is_guide := true;
  else
    select exists (
      select 1
        from public.session_members sm
        join public.sessions s on s.id = sm.session_id
       where s.campaign_id = v_campaign.id
         and s.status = 'active'
         and s.deleted_at is null
         and sm.user_id = v_user
         and sm.role = 'gm'
    ) into v_is_guide;
  end if;

  if not v_is_guide then
    raise exception 'only a campaign guide may do this' using errcode = '42501';
  end if;

  return v_campaign;
end;
$$;

comment on function public.play_require_guide(uuid) is
  'Gate for play-table RPCs: campaign owner or a gm seat on an active roster session.';

revoke all on function public.play_require_guide(uuid) from public, anon, authenticated;

-- Keep the old name as a thin wrapper so existing play_* RPCs pick up the
-- guide rule without rewriting every function body in older migrations.
create or replace function public.play_require_owner(p_campaign_id uuid)
returns public.campaigns
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return public.play_require_guide(p_campaign_id);
end;
$$;

comment on function public.play_require_owner(uuid) is
  'Deprecated alias for play_require_guide. Prefer play_require_guide.';

revoke all on function public.play_require_owner(uuid) from public, anon, authenticated;

-- opened_by should be the guide who opened the sitting, not always the owner.
create or replace function public.open_play_session(
  p_campaign_id uuid,
  p_name text,
  p_played_on date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campaign public.campaigns%rowtype;
  v_user uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  v_campaign := public.play_require_guide(p_campaign_id);

  if v_name = '' or char_length(v_name) > 120 then
    raise exception 'invalid input: name is required' using errcode = '22023';
  end if;
  if p_played_on is null then
    raise exception 'invalid input: played_on is required' using errcode = '22023';
  end if;

  if exists (
    select 1
      from public.play_sessions s
     where s.campaign_id = v_campaign.id
       and s.status = 'open'
  ) then
    raise exception 'a session is already open' using errcode = '23505';
  end if;

  begin
    insert into public.play_sessions (campaign_id, name, played_on, opened_by)
    values (v_campaign.id, v_name, p_played_on, v_user)
    returning id into v_id;
  exception
    when unique_violation then
      raise exception 'a session is already open' using errcode = '23505';
  end;

  return jsonb_build_object(
    'play_session_id', v_id,
    'campaign_id', v_campaign.id,
    'name', v_name,
    'played_on', p_played_on,
    'status', 'open'
  );
end;
$$;

comment on function public.open_play_session(uuid, text, date) is
  'A campaign guide opens the single sitting of a non-solo campaign. Does not touch the roster session.';

-- ---------------------------------------------------------------------------
-- Owner promotes / demotes roster seats between gm and player.
-- The campaign owner always counts as a guide even without a gm seat, so
-- demoting other guides cannot orphan the table.
-- ---------------------------------------------------------------------------
create or replace function public.set_campaign_member_role(
  p_campaign_id uuid,
  p_user_id uuid,
  p_role text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_campaign public.campaigns%rowtype;
  v_session_id uuid;
  v_member public.session_members%rowtype;
  v_role text := lower(btrim(coalesce(p_role, '')));
begin
  if v_user is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_campaign_id is null or p_user_id is null then
    raise exception 'invalid input: campaign and user are required' using errcode = '22023';
  end if;
  if v_role not in ('gm', 'player') then
    raise exception 'invalid input: role must be gm or player' using errcode = '22023';
  end if;

  select * into v_campaign
    from public.campaigns c
   where c.id = p_campaign_id;

  if not found or v_campaign.deleted_at is not null or v_campaign.is_solo then
    raise exception 'campaign not found' using errcode = 'P0002';
  end if;
  if v_campaign.owner_id <> v_user then
    raise exception 'only the campaign owner may do this' using errcode = '42501';
  end if;
  if p_user_id = v_campaign.owner_id then
    raise exception 'cannot change the campaign owner seat role' using errcode = '22023';
  end if;

  select s.id into v_session_id
    from public.sessions s
   where s.campaign_id = v_campaign.id
     and s.status = 'active'
     and s.deleted_at is null
   order by s.created_at asc
   limit 1;

  if v_session_id is null then
    raise exception 'campaign session not found' using errcode = 'P0002';
  end if;

  select * into v_member
    from public.session_members sm
   where sm.session_id = v_session_id
     and sm.user_id = p_user_id;

  if not found then
    raise exception 'member not found' using errcode = 'P0002';
  end if;

  update public.session_members
     set role = v_role
   where session_id = v_session_id
     and user_id = p_user_id;

  return jsonb_build_object(
    'campaign_id', v_campaign.id,
    'user_id', p_user_id,
    'role', v_role
  );
end;
$$;

comment on function public.set_campaign_member_role(uuid, uuid, text) is
  'Owner sets a roster seat to gm or player. Observer is out of scope.';

revoke all on function public.set_campaign_member_role(uuid, uuid, text)
  from public, anon;
grant execute on function public.set_campaign_member_role(uuid, uuid, text)
  to authenticated;
