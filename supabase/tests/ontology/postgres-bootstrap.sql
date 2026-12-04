-- Supabase supplies these roles and auth symbols. This fixture uses a disposable Postgres database.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable
return nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
