-- TP1 PNGs and Phase O SVGs are retained privately for service workers only.
-- A private bucket is insufficient when older shared-project policies allow
-- every object. Restrict this bucket without changing those policies or data.
do $media_bucket$
begin
  -- Standalone database fixtures do not install the Supabase Storage service.
  if to_regnamespace('storage') is null then return; end if;
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise exception 'MEDIA_STORAGE_TABLES_REQUIRED';
  end if;
  if not (select relrowsecurity from pg_class where oid='storage.objects'::regclass) then
    raise exception 'MEDIA_STORAGE_RLS_REQUIRED';
  end if;
  if (select count(*) from pg_roles where rolname in ('anon','authenticated')) <> 2
    or exists(select 1 from pg_roles r where r.rolname in ('anon','authenticated')
      and (r.rolsuper or r.rolbypassrls or r.oid=(select relowner from pg_class where oid='storage.objects'::regclass))) then
    raise exception 'MEDIA_CLIENT_ROLES_MUST_ENFORCE_RLS';
  end if;
  if not exists(select 1 from pg_roles where rolname='service_role' and rolbypassrls) then
    raise exception 'MEDIA_STORAGE_SERVICE_ROLE_REQUIRED';
  end if;

  -- Bucket creation by SQL is documented by Supabase. Never mutate objects
  -- here, and do not silently change a pre-existing public bucket's behavior.
  insert into storage.buckets(id,name,public,allowed_mime_types)
  values('phase-o-artifacts','phase-o-artifacts',false,array['image/png','image/svg+xml'])
  on conflict(id) do nothing;
  if exists(select 1 from storage.buckets where id='phase-o-artifacts' and public is distinct from false) then
    raise exception 'MEDIA_PRIVATE_ARTIFACT_BUCKET_REQUIRED';
  end if;

  create policy hashibot_media_service_only on storage.objects
    as restrictive for all to anon,authenticated
    using (bucket_id <> 'phase-o-artifacts')
    with check (bucket_id <> 'phase-o-artifacts');
end
$media_bucket$;
