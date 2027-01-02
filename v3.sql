-- PROPZIO v3: Map location, listing edit, enquiry status. Supabase SQL Editor mein ek baar Run karein.
alter table public.properties add column if not exists lat double precision check (lat between -90 and 90);
alter table public.properties add column if not exists lng double precision check (lng between -180 and 180);
grant insert (lat, lng) on public.properties to authenticated;

-- Owner apni listing badle: dobara admin approval lagega
create or replace function public.edit_property(p_id bigint, p_title text, p_description text, p_city text, p_locality text,
  p_purpose text, p_type text, p_price bigint, p_area int, p_phone text, p_lat double precision default null,
  p_lng double precision default null, p_photos text[] default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active() then raise exception 'Not allowed'; end if;
  if p_photos is not null and exists (select 1 from unnest(p_photos) x where x is null or x not like auth.uid()::text || '/%') then
    raise exception 'Not allowed';
  end if;
  update public.properties set title = p_title, description = p_description, city = p_city, locality = p_locality,
    purpose = p_purpose, type = p_type, price = p_price, area = p_area, lat = p_lat, lng = p_lng,
    photos = coalesce(p_photos, photos), status = 'pending', reject_reason = null
  where id = p_id and owner = auth.uid() and status <> 'closed';
  if not found then raise exception 'Not allowed'; end if;
  insert into public.contacts (property_id, phone) values (p_id, p_phone)
  on conflict (property_id) do update set phone = excluded.phone;
end $$;

alter table public.enquiries add column if not exists status text not null default 'new' check (status in ('new','contacted','closed'));

create or replace function public.set_enquiry_status(p_id bigint, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  update public.enquiries set status = p_status where id = p_id;
  if not found then raise exception 'Not found'; end if;
  insert into public.audit_log (admin, action, target, detail) values (auth.uid(), 'enquiry', 'enquiry ' || p_id, p_status);
end $$;

revoke execute on function public.edit_property, public.set_enquiry_status from public, anon;
grant execute on function public.edit_property, public.set_enquiry_status to authenticated;
