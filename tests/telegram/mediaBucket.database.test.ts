import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const migration=readFileSync('supabase/migrations/20261218130000_signal_media_bucket.sql','utf8');
const baseline=`
create role anon;create role authenticated;create role service_role bypassrls;
create role supabase_storage_admin;
create schema storage;
create table storage.buckets(id text primary key,name text not null,public boolean default false,allowed_mime_types text[],file_size_limit bigint);
create table storage.objects(id text primary key,bucket_id text references storage.buckets(id),name text);
alter table storage.objects owner to supabase_storage_admin;
alter table storage.objects enable row level security;
grant usage on schema storage to anon,authenticated,service_role;
grant select,insert,update,delete on storage.objects to anon,authenticated,service_role;
create policy "Public read images 1xs2w12_0" on storage.objects for select to anon,authenticated using(true);
create policy "INSERT 1xs2w12_0" on storage.objects for insert to authenticated with check(true);
insert into storage.buckets values('menu-images','menu-images',true,array['image/jpeg'],1024);
insert into storage.objects values('menu-original','menu-images','grill.jpg');
`;
const rows=async(db:PGlite,sql:string,args:unknown[]=[]) => (await db.query(sql,args)).rows;
async function asRole<T>(db:PGlite,role:'anon'|'authenticated'|'service_role',run:()=>Promise<T>):Promise<T>{
  await db.exec(`set role ${role}`);
  try{return await run();}finally{await db.exec('reset role');}
}
const policies=(db:PGlite)=>rows(db,"select policyname,permissive,roles,cmd,qual,with_check from pg_policies where schemaname='storage' and tablename='objects' order by policyname");

test('private media withstands the live broad Storage policies while other buckets and service workers keep access',async()=>{
  const db=new PGlite();try{
    await db.exec(baseline);
    const oldPolicies=await policies(db),oldBuckets=await rows(db,'select * from storage.buckets');
    assert.equal((await asRole(db,'anon',()=>rows(db,'select * from storage.objects'))).length,1);
    await asRole(db,'authenticated',()=>db.exec("insert into storage.objects values('menu-before','menu-images','before.jpg')"));
    await db.exec(migration);
    assert.deepEqual((await policies(db)).filter(p=>p.policyname!=='hashibot_media_service_only'),oldPolicies);
    assert.deepEqual(await rows(db,"select * from storage.buckets where id='menu-images'"),oldBuckets);
    assert.deepEqual(await rows(db,"select id,name,public,allowed_mime_types from storage.buckets where id='phase-o-artifacts'"),[
      {id:'phase-o-artifacts',name:'phase-o-artifacts',public:false,allowed_mime_types:['image/png','image/svg+xml']},
    ]);
    await asRole(db,'service_role',async()=>{
      await db.exec("insert into storage.objects values('media-png','phase-o-artifacts','tp1.png'),('media-svg','phase-o-artifacts','proof.svg')");
      assert.equal((await rows(db,"select * from storage.objects where bucket_id='phase-o-artifacts'")).length,2);
      assert.equal((await rows(db,"update storage.objects set name='updated.svg' where id='media-svg' returning id")).length,1);
      assert.equal((await rows(db,"delete from storage.objects where id='media-svg' returning id")).length,1);
    });
    for(const role of ['anon','authenticated'] as const)await asRole(db,role,async()=>{
      assert.deepEqual((await rows(db,'select id from storage.objects order by id')).map(r=>r.id),['menu-before','menu-original']);
      await assert.rejects(db.exec(`insert into storage.objects values('${role}-media','phase-o-artifacts','forged.png')`),/row-level security/);
    });
    await asRole(db,'authenticated',()=>db.exec("insert into storage.objects values('menu-after','menu-images','after.jpg')"));
    await asRole(db,'anon',()=>assert.rejects(db.exec("insert into storage.objects values('anon-menu','menu-images','denied.jpg')"),/row-level security/));

    // A future permissive policy cannot reopen private reads, writes or moves.
    await db.exec('create policy fixture_future_broad_access on storage.objects for all to anon,authenticated using(true) with check(true)');
    for(const role of ['anon','authenticated'] as const)await asRole(db,role,async()=>{
      assert.equal((await rows(db,"select * from storage.objects where bucket_id='phase-o-artifacts'")).length,0);
      await assert.rejects(db.exec(`insert into storage.objects values('${role}-future','phase-o-artifacts','forged.svg')`),/row-level security/);
      assert.equal((await rows(db,"update storage.objects set bucket_id='menu-images' where id='media-png' returning id")).length,0);
      assert.equal((await rows(db,"delete from storage.objects where id='media-png' returning id")).length,0);
      await assert.rejects(db.exec("update storage.objects set bucket_id='phase-o-artifacts' where id='menu-original'"),/row-level security/);
      assert.equal((await rows(db,"update storage.objects set name='allowed.jpg' where id='menu-original' returning id")).length,1);
    });
    await asRole(db,'service_role',async()=>{
      assert.equal((await rows(db,"select * from storage.objects where id='media-png'")).length,1);
      await db.exec("insert into storage.objects values('media-later','phase-o-artifacts','later.png')");
    });
    assert.equal((await rows(db,"select * from storage.objects where bucket_id='menu-images'")).length,3);
  }finally{await db.close();}
});

test('an existing public bucket fails atomically; an existing private bucket keeps its metadata and objects',async()=>{
  const db=new PGlite();try{
    await db.exec(baseline+"insert into storage.buckets values('phase-o-artifacts','phase-o-artifacts',true,null,8192);insert into storage.objects values('existing-media','phase-o-artifacts','existing.svg');");
    const oldPolicies=await policies(db),oldObjects=await rows(db,'select * from storage.objects order by id');
    await assert.rejects(db.exec(migration),/MEDIA_PRIVATE_ARTIFACT_BUCKET_REQUIRED/);
    assert.deepEqual(await policies(db),oldPolicies);
    assert.deepEqual(await rows(db,'select * from storage.objects order by id'),oldObjects);
    assert.equal((await rows(db,"select public from storage.buckets where id='phase-o-artifacts'"))[0].public,true);
    await db.exec("update storage.buckets set public=false where id='phase-o-artifacts'");
    const privateBucket=await rows(db,"select * from storage.buckets where id='phase-o-artifacts'");
    assert.equal((await asRole(db,'anon',()=>rows(db,"select * from storage.objects where id='existing-media'"))).length,1,'private alone leaks under the legacy SELECT policy');
    await db.exec(migration);
    assert.deepEqual(await rows(db,"select * from storage.buckets where id='phase-o-artifacts'"),privateBucket);
    assert.deepEqual(await rows(db,'select * from storage.objects order by id'),oldObjects);
    assert.equal((await asRole(db,'anon',()=>rows(db,"select * from storage.objects where id='existing-media'"))).length,0);
  }finally{await db.close();}
});

test('non-Storage fixtures are skipped but a present Storage service must enforce the verified role boundary',async()=>{
  const db=new PGlite();try{
    await db.exec(migration);
    assert.equal((await rows(db,"select to_regnamespace('storage') as schema"))[0].schema,null);
    await db.exec(baseline);
    await db.exec('alter table storage.objects disable row level security');
    await assert.rejects(db.exec(migration),/MEDIA_STORAGE_RLS_REQUIRED/);
    await db.exec('alter table storage.objects enable row level security;alter role authenticated bypassrls');
    await assert.rejects(db.exec(migration),/MEDIA_CLIENT_ROLES_MUST_ENFORCE_RLS/);
    await db.exec('alter role authenticated nobypassrls;alter role service_role nobypassrls');
    await assert.rejects(db.exec(migration),/MEDIA_STORAGE_SERVICE_ROLE_REQUIRED/);
    assert.equal((await rows(db,"select * from storage.buckets where id='phase-o-artifacts'")).length,0);
  }finally{await db.close();}
});
