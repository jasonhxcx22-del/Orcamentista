-- ==============================================================================
-- Migration 005 — Login Multi-Tenant (usuarios_painel) + Demanda Não Atendida
-- Compatível com Supabase / PostgreSQL (100% idempotente: pode rodar mais de 1x)
-- Execute no SQL Editor do Supabase após 001, 002 e 004.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Tabela public.usuarios_painel (acesso seguro multi-loja com PBKDF2-SHA256)
-- ------------------------------------------------------------------------------
create table if not exists public.usuarios_painel (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  nome text not null,
  senha_hash text not null,
  role text not null default 'loja' check (role in ('superadmin', 'loja')),
  loja_id uuid references public.lojas(id) on delete set null,
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_usuarios_painel_loja
  on public.usuarios_painel (loja_id)
  where loja_id is not null;

-- RLS ativo (acesso exclusivamente via API serverless com service_role)
alter table public.usuarios_painel enable row level security;

-- Contas iniciais:
--   admin@orcametal.com.br  / orcametal2026  (superadmin - vê todas as lojas)
--   jc@orcametal.com.br     / jc2026         (loja - isolado em Ferro e Aço JC)
insert into public.usuarios_painel (email, nome, senha_hash, role, loja_id, ativo)
values (
  'admin@orcametal.com.br',
  'Administrador OrçaMetal',
  'pbkdf2$100000$962c6983fe69c6eeed2311593e5df322$a8635ac579c8be904f473c9d12a03317446aacf45a5394f90b8160e885289d03',
  'superadmin',
  null,
  true
)
on conflict (email) do nothing;

with loja_jc as (
  select id from public.lojas where slug = 'ferro-aco-jc' limit 1
)
insert into public.usuarios_painel (email, nome, senha_hash, role, loja_id, ativo)
select
  'jc@orcametal.com.br',
  'Ferro e Aço JC',
  'pbkdf2$100000$e9e5c96479a7bb99e91f2c77407175c3$361ea810ea882147204bff4c839c6c2a2a8143d30097a865ed7f7b1844804459',
  'loja',
  loja_jc.id,
  true
from loja_jc
on conflict (email) do nothing;

-- ------------------------------------------------------------------------------
-- 2. Tabela public.demanda_nao_atendida (radar de compras / itens pedidos em falta)
-- ------------------------------------------------------------------------------
create table if not exists public.demanda_nao_atendida (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references public.lojas(id) on delete cascade,
  telefone text,
  cliente text,
  item_solicitado text not null,
  sku_relacionado text,
  motivo text not null default 'sem_estoque' check (motivo in ('sem_estoque', 'fora_catalogo', 'sem_preco')),
  created_at timestamptz not null default now()
);

create index if not exists idx_demanda_nao_atendida_loja_created
  on public.demanda_nao_atendida (loja_id, created_at desc);

alter table public.demanda_nao_atendida enable row level security;

-- Seed inicial demonstrativo apenas se a tabela estiver vazia para ferro-aco-jc
with loja_jc as (
  select id from public.lojas where slug = 'ferro-aco-jc' limit 1
)
insert into public.demanda_nao_atendida (loja_id, telefone, cliente, item_solicitado, sku_relacionado, motivo, created_at)
select
  loja_jc.id, v.telefone, v.cliente, v.item_solicitado, v.sku_relacionado, v.motivo, v.created_at
from loja_jc
cross join (
  values
    ('5511985211209', 'Cliente WhatsApp', 'Cadeado Latão 30mm', 'ff-017', 'sem_estoque', now() - interval '2 days'),
    ('5511971234455', 'Serralheria União', 'Dobradiça de Pressão p/ Portão', 'ff-029', 'sem_estoque', now() - interval '3 days'),
    ('5511966558899', 'Obra Guarulhos', 'Metalon 60x40 #18', null, 'fora_catalogo', now() - interval '4 days'),
    ('5511985211209', 'Cliente WhatsApp', 'Cadeado Latão 30mm', 'ff-017', 'sem_estoque', now() - interval '5 days')
) as v(telefone, cliente, item_solicitado, sku_relacionado, motivo, created_at)
where not exists (
  select 1 from public.demanda_nao_atendida d where d.loja_id = loja_jc.id
);
