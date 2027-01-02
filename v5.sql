-- PROPIZO v5: plans (49/99/149), launch free offer, verified badge, notifications.
-- v4.sql ke BAAD, Supabase SQL Editor mein ek baar Run karein.
create table public.app_settings (id boolean primary key default true check (id), free_until timestamptz not null);
insert into public.app_settings (free_until) values (now() + interval '3 months');
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;

alter table public.profiles add column plan text check (plan in ('starter','standard','premium'));
alter table public.profiles add column plan_until timestamptz;
alter table public.properties add column verified boolean not null default false;
alter table public.properties drop constraint if exists properties_photos_check;
alter table public.properties add constraint properties_photos_check check (cardinality(photos) <= 15);

create function public.active_plan(p_user uuid) returns text language sql stable security definer set search_path = '' as $$
  select plan from public.profiles where id = p_user and plan_until > now()
$$;
-- Launch offer ke dauran sabko Premium jitni limit; admin ko koi limit nahi
create function public.listing_limit(p_user uuid) returns int language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.profiles where id = p_user and role <> 'user') then 100000
    when (select free_until from public.app_settings) > now() then 10
    else case public.active_plan(p_user) when 'starter' then 2 when 'standard' then 5 when 'premium' then 10 else 0 end end
$$;
create function public.photo_limit(p_user uuid) returns int language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.profiles where id = p_user and role <> 'user') then 15
    when (select free_until from public.app_settings) > now() then 15
    else case public.active_plan(p_user) when 'starter' then 5 when 'standard' then 10 when 'premium' then 15 else 0 end end
$$;
create function public.my_plan() returns json language sql stable security definer set search_path = '' as $$
  select json_build_object('plan', public.active_plan(auth.uid()), 'until', (select plan_until from public.profiles where id = auth.uid()),
    'listings', public.listing_limit(auth.uid()), 'photos', public.photo_limit(auth.uid()), 'free_until', (select free_until from public.app_settings))
$$;

create function public.check_limits() returns trigger language plpgsql security definer set search_path = '' as $$
declare was_active boolean := false;
begin
  if tg_op = 'UPDATE' then
    was_active := old.status in ('pending','approved');
    if (new.title, new.description, new.city, new.locality, new.price, new.area, new.purpose, new.type, new.photos, new.lat, new.lng)
       is distinct from (old.title, old.description, old.city, old.locality, old.price, old.area, old.purpose, old.type, old.photos, old.lat, old.lng) then
      new.verified := false;
    end if;
  end if;
  -- Limit sirf owner ke apne kaam par (admin ke approve par nahi)
  if new.owner = auth.uid() then
    if new.status in ('pending','approved') and not was_active
       and (select count(*) from public.properties where owner = new.owner and status in ('pending','approved') and id is distinct from new.id)
           >= public.listing_limit(new.owner) then
      raise exception 'Your plan listing limit is reached. See Menu > Plans.';
    end if;
    if (tg_op = 'INSERT' or new.photos is distinct from old.photos) and cardinality(new.photos) > public.photo_limit(new.owner) then
      raise exception 'Too many photos for your plan. See Menu > Plans.';
    end if;
  end if;
  return new;
end $$;
create trigger plan_limits before insert or update on public.properties for each row execute function public.check_limits();

-- Plan khatam hone par extra listings chhup jati hain (delete nahi). Purani wali pehle dikhti hain.
create function public.within_limit(p_owner uuid, p_id bigint) returns boolean language sql stable security definer set search_path = '' as $$
  select (select count(*) from public.properties where owner = p_owner and status = 'approved' and id < p_id) < public.listing_limit(p_owner)
$$;
drop policy read_property on public.properties;
create policy read_property on public.properties for select using (
  owner = auth.uid() or public.is_staff() or (status = 'approved' and public.within_limit(owner, id)));

create function public.premium_owners() returns setof uuid language sql stable security definer set search_path = '' as $$
  select id from public.profiles where plan = 'premium' and plan_until > now() and not blocked
$$;

create table public.plan_requests (
  user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  plan text not null check (plan in ('starter','standard','premium')),
  created_at timestamptz not null default now()
);
create table public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null, link text not null default '',
  read boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.plan_requests enable row level security;
alter table public.notifications enable row level security;
revoke all on public.plan_requests, public.notifications from anon, authenticated;
grant select, insert (plan), delete on public.plan_requests to authenticated;
grant select on public.notifications to authenticated;
create policy read_request on public.plan_requests for select to authenticated using (user_id = auth.uid() or public.is_staff());
create policy add_request on public.plan_requests for insert to authenticated with check (user_id = auth.uid() and public.is_active());
create policy drop_request on public.plan_requests for delete to authenticated using (user_id = auth.uid() or public.is_staff());
create policy own_notifications on public.notifications for select to authenticated using (user_id = auth.uid());

create function public.notify_enquiry() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, body, link)
  select owner, 'New enquiry on ' || title, '#mine' from public.properties where id = new.property_id;
  return new;
end $$;
create trigger enquiry_alert after insert on public.enquiries for each row execute function public.notify_enquiry();

create function public.notify_status() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status in ('approved','rejected') then
    insert into public.notifications (user_id, body, link)
    values (new.owner, 'Your listing "' || new.title || '" was ' || new.status, '#mine');
  end if;
  if new.status = 'approved' and old.status <> 'approved' then
    -- Jinhone aisi hi property save ki thi
    insert into public.notifications (user_id, body, link)
    select distinct f.user_id, 'New matching property: ' || new.title, '#property/' || new.id
    from public.favourites f join public.properties s on s.id = f.property_id
    where s.city = new.city and s.type = new.type and s.purpose = new.purpose and f.user_id <> new.owner
      and not exists (select 1 from public.notifications n where n.user_id = f.user_id and n.link = '#property/' || new.id);
  end if;
  return new;
end $$;
create trigger status_alert after update on public.properties for each row execute function public.notify_status();

create function public.read_notifications() returns void language sql security definer set search_path = '' as $$
  update public.notifications set read = true where user_id = auth.uid() and not read
$$;

create function public.set_plan(p_user uuid, p_plan text, p_months int) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  if p_plan is not null and (p_months is null or p_months not between 1 and 24) then raise exception 'Not allowed'; end if;
  update public.profiles set plan = p_plan,
    plan_until = case when p_plan is null then null else now() + make_interval(months => p_months) end where id = p_user;
  if not found then raise exception 'Not allowed'; end if;
  delete from public.plan_requests where user_id = p_user;
  insert into public.notifications (user_id, body, link) values (p_user, coalesce('Your ' || initcap(p_plan) || ' plan is active', 'Your plan was removed'), '#plans');
  insert into public.audit_log (admin, action, target, detail) values (auth.uid(), 'plan', 'user ' || p_user, coalesce(p_plan, 'none'));
end $$;

create function public.set_verified(p_id bigint, p_verified boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  update public.properties set verified = p_verified where id = p_id and status = 'approved';
  if not found then raise exception 'Not allowed'; end if;
  insert into public.audit_log (admin, action, target) values (auth.uid(), case when p_verified then 'verify' else 'unverify' end, 'property ' || p_id);
end $$;

revoke execute on function public.my_plan, public.read_notifications, public.set_plan, public.set_verified from public, anon;
grant execute on function public.my_plan, public.read_notifications, public.set_plan, public.set_verified to authenticated;
