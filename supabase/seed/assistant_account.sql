-- The @politique fact-checking assistant's account (lib/assistant.ts posts its answers
-- from it). Nobody signs in to it. Created in production on 2 December 2026, when the
-- editorial account moved to @redaction. Safe to re-run.
set search_path = politique, extensions, public;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change)
select '00000000-0000-0000-0000-000000000000', '5f0b1e3c-7a52-4c1e-9d0a-70011c0e0002', 'authenticated', 'authenticated',
  'assistant@politique-ci.com', '', now(),
  '{"provider":"email","providers":["email"]}'::jsonb, '{"app":"politique","handle":"politique"}'::jsonb, now(), now(), '', '', '', ''
where not exists (select 1 from auth.users where email = 'assistant@politique-ci.com');

insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', null, now(), now()
from auth.users u where u.email = 'assistant@politique-ci.com'
  and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'email');

insert into profiles (id, handle, display_name, bio, website, avatar_url, account_type, verified, verified_at, onboarded_at)
select u.id, 'politique', 'POLITIQUE Vérification',
  'L''assistant de vérification de POLITIQUE. Écrivez @politique sous une publication : je vérifie l''affirmation dans les textes officiels de Côte d''Ivoire et je réponds avec mes sources. Aucun parti pris.',
  'https://www.politique-ci.com', 'https://www.politique-ci.com/icons/icon-512.png', 'institution', true, now(), now()
from auth.users u where u.email = 'assistant@politique-ci.com'
on conflict do nothing;

insert into private_profiles (user_id) select id from profiles where handle = 'politique' on conflict do nothing;
