-- PROPZIO v1: Supabase SQL Editor mein poori file ek baar Run karein.

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'user' check (role in ('user','moderator','super_admin')),
  blocked boolean not null default false,
  created_at timestamptz not null default now()
);

create function public.new_profile() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end $$;
create trigger on_signup after insert on auth.users for each row execute function public.new_profile();

create function public.is_staff() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role in ('moderator','super_admin') and not blocked)
$$;
create function public.is_active() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and not blocked)
$$;

create table public.properties (
  id bigint generated always as identity primary key,
  owner uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 100),
  description text not null default '' check (char_length(description) <= 2000),
  city text not null check (city in ('Raipur','Bilaspur')),
  locality text not null check (char_length(locality) between 2 and 80),
  purpose text not null check (purpose in ('sale','rent')),
  type text not null check (type in ('flat','house','plot','commercial')),
  price bigint not null check (price > 0),
  area int not null check (area > 0),
  photos text[] not null default '{}' check (cardinality(photos) <= 5),
  status text not null default 'pending' check (status in ('pending','approved','rejected','closed')),
  reject_reason text,
  created_at timestamptz not null default now()
);

-- Phone number alag table mein, taaki bina login wale use na dekh sakein
create table public.contacts (
  property_id bigint primary key references public.properties(id) on delete cascade,
  phone text not null check (phone ~ '^[6-9][0-9]{9}$')
);

create table public.enquiries (
  id bigint generated always as identity primary key,
  property_id bigint not null references public.properties(id) on delete cascade,
  sender uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 60),
  phone text not null check (phone ~ '^[6-9][0-9]{9}$'),
  message text not null default '' check (char_length(message) <= 500),
  created_at timestamptz not null default now()
);

create table public.favourites (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  property_id bigint not null references public.properties(id) on delete cascade,
  primary key (user_id, property_id)
);

create table public.reports (
  id bigint generated always as identity primary key,
  property_id bigint not null references public.properties(id) on delete cascade,
  sender uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  reason text not null check (char_length(reason) between 3 and 300),
  created_at timestamptz not null default now()
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  admin uuid not null,
  action text not null,
  target text not null,
  detail text,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.properties enable row level security;
alter table public.contacts enable row level security;
alter table public.enquiries enable row level security;
alter table public.favourites enable row level security;
alter table public.reports enable row level security;
alter table public.audit_log enable row level security;

-- Pehle sab band, phir zaroorat bhar kholna
revoke all on public.profiles, public.properties, public.contacts, public.enquiries,
  public.favourites, public.reports, public.audit_log from anon, authenticated;
grant select on public.properties to anon, authenticated;
grant select on public.profiles, public.contacts, public.enquiries, public.favourites, public.reports, public.audit_log to authenticated;
grant insert (title, description, city, locality, purpose, type, price, area, photos) on public.properties to authenticated;
grant insert (property_id, phone) on public.contacts to authenticated;
grant insert (property_id, name, phone, message) on public.enquiries to authenticated;
grant insert (property_id), delete on public.favourites to authenticated;
grant insert (property_id, reason) on public.reports to authenticated;

create policy read_profile on public.profiles for select to authenticated using (id = auth.uid() or public.is_staff());

create policy read_property on public.properties for select using (status = 'approved' or owner = auth.uid() or public.is_staff());
create policy add_property on public.properties for insert to authenticated
  with check (owner = auth.uid() and status = 'pending' and public.is_active());

create policy read_contact on public.contacts for select to authenticated using (
  exists (select 1 from public.properties p where p.id = property_id and (p.status = 'approved' or p.owner = auth.uid() or public.is_staff())));
create policy add_contact on public.contacts for insert to authenticated with check (
  exists (select 1 from public.properties p where p.id = property_id and p.owner = auth.uid() and p.status = 'pending'));

create policy read_enquiry on public.enquiries for select to authenticated using (
  sender = auth.uid() or public.is_staff()
  or exists (select 1 from public.properties p where p.id = property_id and p.owner = auth.uid()));
create policy add_enquiry on public.enquiries for insert to authenticated with check (
  sender = auth.uid() and public.is_active()
  and exists (select 1 from public.properties p where p.id = property_id and p.status = 'approved'));

create policy own_favourites on public.favourites for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy read_report on public.reports for select to authenticated using (public.is_staff());
create policy add_report on public.reports for insert to authenticated with check (sender = auth.uid() and public.is_active());

create policy read_audit on public.audit_log for select to authenticated using (public.is_staff());

-- Admin ke kaam sirf in functions se hote hain, taaki har action log mein aaye
create function public.moderate(p_id bigint, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'Reason zaroori hai'; end if;
  update public.properties
     set status = case when p_approve then 'approved' else 'rejected' end,
         reject_reason = case when p_approve then null else p_reason end
   where id = p_id;
  if not found then raise exception 'Property nahi mili'; end if;
  insert into public.audit_log (admin, action, target, detail)
  values (auth.uid(), case when p_approve then 'approve' else 'reject' end, 'property ' || p_id, p_reason);
end $$;

create function public.block_owner(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_owner uuid;
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  select owner into v_owner from public.properties where id = p_id;
  if v_owner is null then raise exception 'Property nahi mili'; end if;
  if exists (select 1 from public.profiles where id = v_owner and role <> 'user') then
    raise exception 'Admin ko block nahi kar sakte';
  end if;
  update public.profiles set blocked = true where id = v_owner;
  update public.properties set status = 'rejected', reject_reason = 'User blocked' where owner = v_owner;
  insert into public.audit_log (admin, action, target) values (auth.uid(), 'block', 'user ' || v_owner);
end $$;

create function public.close_property(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.properties set status = 'closed' where id = p_id and owner = auth.uid() and status = 'approved';
  if not found then raise exception 'Not allowed'; end if;
end $$;

revoke execute on function public.moderate, public.block_owner, public.close_property from public, anon;
grant execute on function public.moderate, public.block_owner, public.close_property to authenticated;

-- Photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 5242880, array['image/jpeg','image/png','image/webp']);
create policy upload_own_photos on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text and public.is_active());
