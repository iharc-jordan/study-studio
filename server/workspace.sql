-- Run once in an empty Supabase project as its owner. No public registration.
-- A public API key alone can neither discover nor modify a study record.
begin;
create table public.study_records (
  id uuid primary key default gen_random_uuid(),
  access_hash text not null unique check (access_hash ~ '^[0-9a-f]{64}$'),
  revision integer not null default 0 check (revision >= 0),
  payload text,
  updated_at timestamptz not null default clock_timestamp(),
  constraint encrypted_record check (
    (revision = 0 and payload is null) or
    (revision > 0 and payload is not null and octet_length(payload) between 44 and 8388608
      and left(payload,3) = 'v1.' and substring(payload,20,1)='.')
  )
);
alter table public.study_records enable row level security;
revoke all on public.study_records from public, anon, authenticated;
grant select (id,revision,payload,updated_at), update (revision,payload) on public.study_records to anon;

-- Proof is a client-derived access token. The client never sends the pairing
-- code or content key. The access token is passed in a header, never a URL.
create policy read_owned on public.study_records for select to anon using (
  access_hash = (select encode(sha256(convert_to(
    (nullif((select current_setting('request.headers',true)),'')::jsonb ->> 'x-studio-proof'),'UTF8')),'hex'))
);
create policy write_owned on public.study_records for update to anon using (
  access_hash = (select encode(sha256(convert_to(
    (nullif((select current_setting('request.headers',true)),'')::jsonb ->> 'x-studio-proof'),'UTF8')),'hex'))
) with check (
  access_hash = (select encode(sha256(convert_to(
    (nullif((select current_setting('request.headers',true)),'')::jsonb ->> 'x-studio-proof'),'UTF8')),'hex'))
);

create schema if not exists studio_private;
revoke all on schema studio_private from public,anon,authenticated;
create function studio_private.track_progress() returns trigger
  language plpgsql security invoker set search_path = '' as $$
begin
  if new.access_hash <> old.access_hash or new.revision <> old.revision + 1 then
    raise exception 'Version conflict' using errcode='40001';
  end if;
  new.updated_at = clock_timestamp();
  return new;
end $$;
revoke all on function studio_private.track_progress() from public, anon, authenticated;
create trigger check_revision before update on public.study_records
  for each row execute function studio_private.track_progress();
commit;
