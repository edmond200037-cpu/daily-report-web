begin;

-- The app calls the owner role「管理員」; editor/viewer cannot rename a site.
create or replace function public.rename_site(p_site_id uuid, p_new_name text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_name text;
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not public.can_manage_site(p_site_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('audit-site:' || p_site_id::text, 0));
  -- Membership may have changed while waiting for another site write.
  if not public.can_manage_site(p_site_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  v_name := regexp_replace(p_new_name, '^[[:space:]　]+|[[:space:]　]+$', '', 'g');
  if v_name is null or char_length(v_name) not between 1 and 100 then
    raise exception 'invalid site name' using errcode = '22023';
  end if;
  update public.sites set name = v_name, updated_at = now() where id = p_site_id;
end $$;

revoke all on function public.rename_site(uuid, text) from public, anon;
grant execute on function public.rename_site(uuid, text) to authenticated;
notify pgrst, 'reload schema';

commit;
