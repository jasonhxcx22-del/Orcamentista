-- ==============================================================================
-- Migration 006 — Perfis IAM (superadmin / demo / loja) + Lojas Modelo 1 e 2
-- Compatível com Supabase / PostgreSQL (100% idempotente: pode rodar mais de 1x)
-- Execute no SQL Editor do Supabase após 001, 002, 004 e 005.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Marcação de lojas de demonstração (is_demo) em public.lojas
-- ------------------------------------------------------------------------------
alter table public.lojas
  add column if not exists is_demo boolean not null default false;

-- Mantém os slugs internos intactos para não quebrar webhook / Evolution API,
-- mas exibe nomes neutros de apresentação comercial no painel.
update public.lojas
set nome = 'Loja Modelo 1',
    is_demo = true
where slug = 'ferro-aco-jc';

update public.lojas
set nome = 'Loja Modelo 2',
    is_demo = true
where slug = 'faguifer';

-- ------------------------------------------------------------------------------
-- 2. Atualiza constraint de role em public.usuarios_painel (superadmin | demo | loja)
-- ------------------------------------------------------------------------------
do $$
declare
  c_name text;
begin
  for c_name in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'usuarios_painel'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%role%'
  loop
    execute format('alter table public.usuarios_painel drop constraint if exists %I', c_name);
  end loop;
end $$;

alter table public.usuarios_painel
  add constraint usuarios_painel_role_check
  check (role in ('superadmin', 'demo', 'loja'));

-- ------------------------------------------------------------------------------
-- 3. Separação de usuários:
--   - admin@orcametal.com.br  / orcametal2026     (role: demo — vê SOMENTE lojas is_demo = true)
--   - master@orcametal.com.br / OrcaMaster#2026   (role: superadmin — vê TODAS as lojas reais e modelo)
--   - jc@orcametal.com.br     / jc2026            (role: loja — isolado em sua própria loja)
-- ------------------------------------------------------------------------------
update public.usuarios_painel
set role = 'demo',
    nome = 'Demonstração OrçaMetal',
    loja_id = null,
    updated_at = now()
where email = 'admin@orcametal.com.br';

insert into public.usuarios_painel (email, nome, senha_hash, role, loja_id, ativo)
values (
  'master@orcametal.com.br',
  'Admin Geral · OrçaMetal',
  'pbkdf2$100000$c0e8c36e578927327a10a56179386bd9$c03e765e89f7bba22149f509451675f80908f735f885ad5773af285fb6abcbe1',
  'superadmin',
  null,
  true
)
on conflict (email) do update
set role = 'superadmin',
    nome = excluded.nome,
    ativo = true,
    updated_at = now();
