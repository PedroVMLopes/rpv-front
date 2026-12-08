-- ============================================================================
-- Rolls made while a play session is open are stamped onto that sitting,
-- and onto the open encounter when there is one.
-- Visibility (private / party / gm) is unchanged: the existing select policy
-- still decides who sees each row.
-- ============================================================================

alter table public.roll_log
  add column play_session_id uuid references public.play_sessions (id) on delete set null,
  add column play_encounter_id uuid references public.play_encounters (id) on delete set null;

create index roll_log_play_session_seq_idx
  on public.roll_log (play_session_id, seq);

create index roll_log_play_encounter_seq_idx
  on public.roll_log (play_encounter_id, seq);

comment on column public.roll_log.play_session_id is
  'Sitting this roll belongs to. Null rolls stay out of the table feed.';
comment on column public.roll_log.play_encounter_id is
  'Open encounter at roll time. The same row also carries play_session_id.';

create or replace function public.roll_log_play_stamp_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.play_sessions%rowtype;
  v_encounter public.play_encounters%rowtype;
begin
  if new.play_session_id is null and new.play_encounter_id is null then
    return new;
  end if;

  if new.play_session_id is null then
    raise exception 'roll campaign does not match the play session'
      using errcode = '22023';
  end if;

  select * into v_session
    from public.play_sessions s
   where s.id = new.play_session_id;

  if not found then
    raise exception 'play session not found' using errcode = 'P0002';
  end if;
  if v_session.status <> 'open' then
    raise exception 'play session is not open' using errcode = '22023';
  end if;
  if new.campaign_id is distinct from v_session.campaign_id then
    raise exception 'roll campaign does not match the play session'
      using errcode = '22023';
  end if;
  if not (
    public.is_campaign_member(v_session.campaign_id)
    or public.is_campaign_owner(v_session.campaign_id)
  ) then
    raise exception 'not a member of this campaign' using errcode = '42501';
  end if;

  if new.play_encounter_id is not null then
    select * into v_encounter
      from public.play_encounters e
     where e.id = new.play_encounter_id;
    if not found
       or v_encounter.play_session_id <> v_session.id
       or v_encounter.status <> 'open' then
      raise exception 'encounter is not in this play session' using errcode = '22023';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.roll_log_play_stamp_guard() from public, anon, authenticated;

create trigger roll_log_play_stamp_guard
  before insert on public.roll_log
  for each row execute function public.roll_log_play_stamp_guard();
