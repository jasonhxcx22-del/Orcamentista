-- ==============================================================================
-- Migration 005 — Login Multi-Tenant (usuarios_painel) + Demanda Não Atendida
-- Compatível com Supabase / PostgreSQL (100% idempotente: pode rodar mais de 1x)
-- Execute no SQL Editor do Supabase após 001, 002 e 004.
--
-- IMPORTANTE: Nenhum usuário ou senha fixa fica salvo neste repositório.
-- Para criar ou redefinir usuários com hash PBKDF2-SHA256 (600.000 iterações),
-- execute localmente:
--   NOVA_SENHA='...' node scripts/criar-usuario.js --email ... --nome ... --role ...
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Tabela public.usuarios_painel (acesso seguro multi-loja com PBKDF2-SHA256)
-- ------------------------------------------------------------------------------
create table if not exists public.usuarios_painel (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  nome text not null,
  senha_hash text not null,
  role text not null default 'loja' check (role in ('superadmin', 'demo', 'loja')),
  loja_id uuid references public.lojas(id) on delete set null,
  session_version integer not null default 1,
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_usuarios_painel_loja
  on public.usuarios_painel (loja_id)
  where loja_id is not null;

-- RLS ativo (acesso exclusivamente via API serverless com service_role)
alter table public.usuarios_painel enable row level security;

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
