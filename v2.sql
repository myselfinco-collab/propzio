-- PROPZIO v2: Reels, Stories, Follow, Enquiry status.
-- schema.sql ke BAAD, Supabase SQL Editor mein ek baar Run karein.

create table public.public_profiles (
  id uuid primary key references public.profiles(id) on delete cascade,
  name text not null default 'User' check (char_length(name) between 2 and 50),
  avatar text,
  check (avatar is null or avatar like id::text || '/%')
);
insert into public.public_profiles (id) select id from public.profiles;

create function public.new_public_profile() returns trigger language plpgsql security definer set search_path = '' as $$
begin insert into public.public_profiles (id) values (new.id); return new; end $$;
create trigger on_profile after insert on public.profiles for each row execute function public.new_public_profile();

create table public.reels (
  id bigint generated always as identity primary key,
  owner uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  property_id bigint not null references public.properties(id) on delete cascade,
  video text not null,
  caption text not null default '' check (char_length(caption) <= 300),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  likes int not null default 0,
  created_at timestamptz not null default now(),
  check (video like owner::text || '/%')
);

create table public.likes (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  reel_id bigint not null references public.reels(id) on delete cascade,
  primary key (user_id, reel_id)
);
create function public.count_likes() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then update public.reels set likes = likes + 1 where id = new.reel_id;
  else update public.reels set likes = likes - 1 where id = old.reel_id; end if;
  return null;
end $$;
create trigger on_like after insert or delete on public.likes for each row execute function public.count_likes();

create table public.follows (
  follower uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  followee uuid not null references public.profiles(id) on delete cascade,
  primary key (follower, followee),
  check (follower <> followee)
);
create function public.follower_count(p_user uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from public.follows where followee = p_user
$$;

create table public.stories (
  id bigint generated always as identity primary key,
  owner uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  media text not null,
  kind text not null check (kind in ('image','video')),
  caption text not null default '' check (char_length(caption) <= 150),
  created_at timestamptz not null default now(),
  check (media like owner::text || '/%')
);

create table public.reel_reports (
  id bigint generated always as identity primary key,
  reel_id bigint not null references public.reels(id) on delete cascade,
  sender uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  reason text not null check (char_length(reason) between 3 and 300),
  created_at timestamptz not null default now()
);

alter table public.enquiries add column status text not null default 'new' check (status in ('new','contacted','closed'));

alter table public.public_profiles enable row level security;
alter table public.reels enable row level security;
alter table public.likes enable row level security;
alter table public.follows enable row level security;
alter table public.stories enable row level security;
alter table public.reel_reports enable row level security;

revoke all on public.public_profiles, public.reels, public.likes, public.follows, public.stories, public.reel_reports from anon, authenticated;
grant select on public.public_profiles, public.reels, public.stories to anon, authenticated;
grant update (name, avatar) on public.public_profiles to authenticated;
grant insert (property_id, video, caption), delete on public.reels to authenticated;
grant select, insert (reel_id), delete on public.likes to authenticated;
grant select, insert (followee), delete on public.follows to authenticated;
grant insert (media, kind, caption), delete on public.stories to authenticated;
grant select, insert (reel_id, reason) on public.reel_reports to authenticated;

create policy read_public_profile on public.public_profiles for select using (true);
create policy edit_public_profile on public.public_profiles for update to authenticated
  using (id = auth.uid() and public.is_active()) with check (id = auth.uid());

create policy read_reel on public.reels for select using (
  owner = auth.uid() or public.is_staff()
  or (status = 'approved' and exists (select 1 from public.properties p where p.id = property_id and p.status = 'approved')));
create policy add_reel on public.reels for insert to authenticated with check (
  owner = auth.uid() and status = 'pending' and public.is_active()
  and exists (select 1 from public.properties p where p.id = property_id and p.owner = auth.uid()));
create policy delete_reel on public.reels for delete to authenticated using (owner = auth.uid() or public.is_staff());

create policy own_likes on public.likes for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.is_active());

create policy read_follow on public.follows for select to authenticated using (follower = auth.uid());
create policy add_follow on public.follows for insert to authenticated with check (follower = auth.uid() and public.is_active());
create policy delete_follow on public.follows for delete to authenticated using (follower = auth.uid());

create policy read_story on public.stories for select using (
  created_at > now() - interval '24 hours' or owner = auth.uid() or public.is_staff());
create policy add_story on public.stories for insert to authenticated with check (owner = auth.uid() and public.is_active());
create policy delete_story on public.stories for delete to authenticated using (owner = auth.uid() or public.is_staff());

create policy read_reel_report on public.reel_reports for select to authenticated using (public.is_staff());
create policy add_reel_report on public.reel_reports for insert to authenticated with check (sender = auth.uid() and public.is_active());

create function public.moderate_reel(p_id bigint, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'Reason zaroori hai'; end if;
  update public.reels set status = case when p_approve then 'approved' else 'rejected' end where id = p_id;
  if not found then raise exception 'Not found'; end if;
  insert into public.audit_log (admin, action, target, detail)
  values (auth.uid(), case when p_approve then 'approve' else 'reject' end, 'reel ' || p_id, p_reason);
end $$;

create function public.set_enquiry_status(p_id bigint, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  update public.enquiries set status = p_status where id = p_id;
  if not found then raise exception 'Not found'; end if;
  insert into public.audit_log (admin, action, target, detail) values (auth.uid(), 'enquiry', 'enquiry ' || p_id, p_status);
end $$;

-- User block hone par uski reels aur stories bhi hatein
create function public.on_block() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.blocked then
    update public.reels set status = 'rejected' where owner = new.id;
    delete from public.stories where owner = new.id;
  end if;
  return new;
end $$;
create trigger blocked_cleanup after update of blocked on public.profiles for each row execute function public.on_block();

revoke execute on function public.moderate_reel, public.set_enquiry_status from public, anon;
grant execute on function public.moderate_reel, public.set_enquiry_status to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 31457280, array['video/mp4','video/webm','image/jpeg','image/png','image/webp']);
create policy upload_own_media on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text and public.is_active());
