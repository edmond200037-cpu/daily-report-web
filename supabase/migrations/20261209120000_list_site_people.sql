-- Only site administrators may resolve member and pending applicant identities.
create or replace function public.list_site_people(p_site_id uuid)
returns table(user_id uuid, email text)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not public.can_manage_site(p_site_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
    select people.user_id, u.email::text
    from (
      select m.user_id from public.site_members m where m.site_id = p_site_id
      union
      select r.user_id from public.join_requests r
      where r.site_id = p_site_id and r.status = 'pending'
    ) people
    join auth.users u on u.id = people.user_id;
end $$;

revoke all on function public.list_site_people(uuid) from public, anon;
grant execute on function public.list_site_people(uuid) to authenticated;

notify pgrst, 'reload schema';
