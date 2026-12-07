create table public.epilogue_documents (
 id uuid primary key,
 submission_id uuid not null references public.epilogue_submissions(id),
 slot smallint not null check (slot between 1 and 20),
 filename text not null check (length(filename) between 1 and 180),
 kind text not null check (kind in ('ownership','investment','permission','other')),
 media_type text not null check (media_type in ('application/pdf','image/png','image/jpeg')),
 declared_size integer not null check (declared_size between 1 and 10485760),
 status text not null default 'pending' check (status in ('pending','uploaded')),
 created_at timestamptz not null default now(),
 uploaded_at timestamptz,
 unique(submission_id,slot)
);
alter table public.epilogue_documents enable row level security;
revoke all on public.epilogue_documents from public, anon, authenticated;
grant select,insert,update on public.epilogue_documents to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('epilogue-documents','epilogue-documents',false,10485760,array['application/pdf','image/png','image/jpeg']);

create table public.epilogue_staging_documents (
 id uuid primary key,
 submission_id uuid not null references public.epilogue_staging_submissions(id),
 slot smallint not null check (slot between 1 and 20),
 filename text not null check (length(filename) between 1 and 180),
 kind text not null check (kind in ('ownership','investment','permission','other')),
 media_type text not null check (media_type in ('application/pdf','image/png','image/jpeg')),
 declared_size integer not null check (declared_size between 1 and 10485760),
 status text not null default 'pending' check (status in ('pending','uploaded')),
 created_at timestamptz not null default now(),
 uploaded_at timestamptz,
 unique(submission_id,slot)
);
alter table public.epilogue_staging_documents enable row level security;
revoke all on public.epilogue_staging_documents from public, anon, authenticated;
grant select,insert,update on public.epilogue_staging_documents to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('epilogue-staging-documents','epilogue-staging-documents',false,10485760,array['application/pdf','image/png','image/jpeg']);
