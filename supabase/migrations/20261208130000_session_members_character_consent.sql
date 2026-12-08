-- ============================================================================
-- A roster seat that points at a character makes every GM of that session a
-- GM of the character (`is_character_gm`), which grants direct writes to its
-- inventory, resources, conditions and notes. Only the character's owner may
-- create that link.
--
-- Any user can own a campaign, so "the campaign owner may link the member's
-- own character" let anyone who learned a character id (every roster shows
-- them) seat it in a campaign of their own and take GM control of it.
--
-- Through the API a campaign owner may now only link a character to their
-- own seat. Players link theirs through `join_campaign` /
-- `set_my_campaign_character`, which run as SECURITY DEFINER with the caller
-- as the character owner and are not subject to these policies.
-- ============================================================================

drop policy "session_members_insert_campaign_owner" on public.session_members;
drop policy "session_members_update_campaign_owner" on public.session_members;

create policy "session_members_insert_campaign_owner"
  on public.session_members for insert
  to authenticated
  with check (
    public.is_campaign_owner(
      (select s.campaign_id from public.sessions s where s.id = session_id)
    )
    and (
      character_id is null
      or (
        user_id = (select auth.uid())
        and public.character_owned_by(character_id, user_id)
      )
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
    and (
      character_id is null
      or (
        user_id = (select auth.uid())
        and public.character_owned_by(character_id, user_id)
      )
    )
  );
