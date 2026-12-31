-- ==============================================================================
-- Migration 007 — Segurança P0 + P1 (session_version, rate_limits, RLS deny-all)
-- Compatível com Supabase / PostgreSQL (100% idempotente: pode rodar mais de 1x)
--
-- Modelo de acesso (defesa em profundidade):
--   SOMENTE a chave `service_role` usada no backend serverless da Vercel
--   acessa estas tabelas (o `service_role` ignora RLS por design no Supabase).
--   As roles públicas `anon` e `authenticated` têm acesso explicitamente NEGADO
--   por policy deny-all em todas as tabelas do schema `public`.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Controle de revogação de sessão em usuarios_painel
--    Para derrubar todas as sessões ativas de um usuário:
--      update public.usuarios_painel set session_version = session_version + 1 where email = '...';
-- ------------------------------------------------------------------------------
alter table public.usuarios_painel
  add column if not exists session_version integer not null default 1;

-- ------------------------------------------------------------------------------
-- 2. Tabela distribuída de rate limit (login, webhook por telefone e por loja)
-- ------------------------------------------------------------------------------
create table if not exists public.rate_limits (
  chave text primary key,
  contagem integer not null default 0,
  janela_inicio timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_rate_limits_updated_at
  on public.rate_limits (updated_at);

-- ------------------------------------------------------------------------------
-- 3. RLS + Policies explícitas "deny all" para anon e authenticated em todas as tabelas
-- ------------------------------------------------------------------------------
do $$
declare
  t text;
  tabelas text[] := array[
    'lojas',
    'produtos',
    'orcamentos',
    'sessoes_whatsapp',
    'mensagens',
    'resumos_semanais',
    'usuarios_painel',
    'demanda_nao_atendida',
    'rate_limits'
  ];
begin
  foreach t in array tabelas loop
    if exists (
      select 1
      from information_schema.tables
      where table_schema = 'public' and table_name = t
    ) then
      execute format('alter table public.%I enable row level security', t);
      execute format('drop policy if exists %I on public.%I', t || '_deny_anon_auth', t);
      execute format(
        'create policy %I on public.%I for all to anon, authenticated using (false) with check (false)',
        t || '_deny_anon_auth',
        t
      );
    end if;
  end loop;
end $$;
