-- PROPIZO v4: chat, block/report, BHK/PIN, views, admin dashboard, account delete.
-- schema.sql aur v3.sql ke BAAD, Supabase SQL Editor mein ek baar Run karein.
alter table public.properties add column if not exists bhk int check (bhk between 1 and 20);
alter table public.properties add column if not exists pin text check (pin ~ '^[1-9][0-9]{5}$');
alter table public.properties add column if not exists views int not null default 0;
grant insert (bhk, pin) on public.properties to authenticated;

create table public.user_blocks (
  blocker uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  blocked uuid not null references public.profiles(id) on delete cascade,
  primary key (blocker, blocked), check (blocker <> blocked)
);
create table public.messages (
  id bigint generated always as identity primary key,
  property_id bigint not null references public.properties(id) on delete cascade,
  sender uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  recipient uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 1000),
  read boolean not null default false,
  created_at timestamptz not null default now(),
  check (sender <> recipient)
);
create index on public.messages (sender, created_at);
create index on public.messages (recipient, created_at);
create table public.chat_reports (
  id bigint generated always as identity primary key,
  reporter uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  reported uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (char_length(reason) between 3 and 500),
  created_at timestamptz not null default now()
);

create function public.can_message(p_property bigint, p_to uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_active()
    and not exists (select 1 from public.user_blocks where (blocker = auth.uid() and blocked = p_to) or (blocker = p_to and blocked = auth.uid()))
    and exists (select 1 from public.properties p where p.id = p_property and p.status = 'approved' and (
      (p.owner = p_to and p.owner <> auth.uid())
      or (p.owner = auth.uid() and exists (select 1 from public.messages m where m.property_id = p.id and m.sender = p_to and m.recipient = auth.uid()))))
$$;

-- Spam rokne ke liye: ek minute mein 20 se zyada message nahi
create function public.limit_messages() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.messages where sender = new.sender and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Too many messages. Wait a minute.';
  end if;
  return new;
end $$;
create trigger message_limit before insert on public.messages for each row execute function public.limit_messages();

alter table public.user_blocks enable row level security;
alter table public.messages enable row level security;
alter table public.chat_reports enable row level security;
revoke all on public.user_blocks, public.messages, public.chat_reports from anon, authenticated;
grant select, insert (blocked), delete on public.user_blocks to authenticated;
grant select, insert (property_id, recipient, body) on public.messages to authenticated;
grant select, insert (reported, reason) on public.chat_reports to authenticated;

create policy own_blocks on public.user_blocks for all to authenticated using (blocker = auth.uid()) with check (blocker = auth.uid());
create policy read_messages on public.messages for select to authenticated using (auth.uid() in (sender, recipient));
create policy send_message on public.messages for insert to authenticated with check (sender = auth.uid() and public.can_message(property_id, recipient));
create policy add_chat_report on public.chat_reports for insert to authenticated with check (reporter = auth.uid());
create policy read_chat_report on public.chat_reports for select to authenticated using (public.is_staff());

create function public.mark_read(p_property bigint, p_other uuid) returns void language sql security definer set search_path = '' as $$
  update public.messages set read = true where property_id = p_property and sender = p_other and recipient = auth.uid() and not read
$$;

create function public.set_property_extra(p_id bigint, p_bhk int, p_pin text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active() then raise exception 'Not allowed'; end if;
  update public.properties set bhk = p_bhk, pin = p_pin, status = 'pending'
  where id = p_id and owner = auth.uid() and status <> 'closed';
  if not found then raise exception 'Not allowed'; end if;
end $$;

create function public.add_view(p_id bigint) returns void language sql security definer set search_path = '' as $$
  update public.properties set views = views + 1 where id = p_id and status = 'approved' and owner is distinct from auth.uid()
$$;

create function public.admin_stats() returns json language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  return json_build_object(
    'Users', (select count(*) from public.profiles),
    'Properties', (select count(*) from public.properties),
    'Live', (select count(*) from public.properties where status = 'approved'),
    'Pending', (select count(*) from public.properties where status = 'pending'),
    'Enquiries', (select count(*) from public.enquiries),
    'Reports', (select count(*) from public.reports) + (select count(*) from public.chat_reports));
end $$;

create function public.admin_users() returns table (id uuid, email text, role text, blocked boolean, listings bigint)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  return query select p.id, u.email::text, p.role, p.blocked, (select count(*) from public.properties x where x.owner = p.id)
    from public.profiles p join auth.users u on u.id = p.id order by p.created_at desc limit 500;
end $$;

create function public.set_blocked(p_user uuid, p_blocked boolean) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  update public.profiles set blocked = p_blocked where id = p_user and role = 'user';
  if not found then raise exception 'Not allowed'; end if;
  if p_blocked then update public.properties set status = 'rejected', reject_reason = 'User blocked' where owner = p_user; end if;
  insert into public.audit_log (admin, action, target) values (auth.uid(), case when p_blocked then 'block' else 'unblock' end, 'user ' || p_user);
end $$;

create function public.delete_my_account() returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not allowed'; end if;
  if exists (select 1 from public.profiles where id = auth.uid() and role = 'super_admin') then
    raise exception 'A super admin account cannot be deleted here';
  end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke execute on function public.mark_read, public.set_property_extra, public.admin_stats, public.admin_users, public.set_blocked, public.delete_my_account from public, anon;
grant execute on function public.mark_read, public.set_property_extra, public.admin_stats, public.admin_users, public.set_blocked, public.delete_my_account to authenticated;

-- Account delete karte waqt user apni photos hata sake
create policy list_own_photos on storage.objects for select to authenticated using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy delete_own_photos on storage.objects for delete to authenticated using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
