-- ==============================================================================
-- Migration 002 — FerroFlow Multi-Loja, Provedores WhatsApp e Resumo Semanal
-- Compatível com Supabase / PostgreSQL (100% idempotente: pode rodar mais de 1x)
-- Execute no SQL Editor do Supabase após o 001_schema_inicial.sql.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Evolução da tabela public.lojas para multi-tenant SaaS
-- ------------------------------------------------------------------------------
alter table public.lojas
  add column if not exists whatsapp_provider text not null default 'evolution'
    check (whatsapp_provider in ('evolution', 'meta', 'zapi'));

alter table public.lojas
  add column if not exists whatsapp_instance text;

alter table public.lojas
  add column if not exists whatsapp_api_url text;

alter table public.lojas
  add column if not exists whatsapp_api_key text;

alter table public.lojas
  add column if not exists dono_whatsapp text;

alter table public.lojas
  add column if not exists plano text not null default 'essencial'
    check (plano in ('piloto', 'essencial', 'pro'));

alter table public.lojas
  add column if not exists limite_orcamentos_mes integer not null default 300
    check (limite_orcamentos_mes > 0);

alter table public.lojas
  add column if not exists cidade text not null default 'Guarulhos / SP';

alter table public.lojas
  add column if not exists ativo boolean not null default true;

-- ------------------------------------------------------------------------------
-- 2. Sessões: registro opcional de última interação/encerramento
-- ------------------------------------------------------------------------------
alter table public.sessoes_whatsapp
  add column if not exists encerrada_em timestamptz;

-- ------------------------------------------------------------------------------
-- 3. Índices de performance (contadores mensais, roteamento por instância e resumo)
-- ------------------------------------------------------------------------------
create index if not exists idx_mensagens_loja_created
  on public.mensagens (loja_id, created_at desc);

create index if not exists idx_lojas_wa_instance
  on public.lojas (whatsapp_instance)
  where whatsapp_instance is not null;

create index if not exists idx_lojas_wa_phone_number_id
  on public.lojas (whatsapp_phone_number_id)
  where whatsapp_phone_number_id is not null;

create index if not exists idx_orcamentos_loja_created_historico
  on public.orcamentos (loja_id, historico, created_at desc);

-- ------------------------------------------------------------------------------
-- 4. Tabela public.resumos_semanais (auditoria e idempotência do cron segunda 08h)
-- ------------------------------------------------------------------------------
create table if not exists public.resumos_semanais (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references public.lojas(id) on delete cascade,
  semana_ref date not null,
  destinatario text not null,
  metricas jsonb not null default '{}'::jsonb,
  status text not null default 'enviado' check (status in ('enviado', 'erro', 'simulado')),
  erro text,
  created_at timestamptz not null default now(),
  unique (loja_id, semana_ref)
);

create index if not exists idx_resumos_loja_semana
  on public.resumos_semanais (loja_id, semana_ref desc);

-- Segurança por padrão (RLS ativo; leitura/escrita apenas via server/service_role)
alter table public.resumos_semanais enable row level security;

-- ------------------------------------------------------------------------------
-- 5. Seed multi-loja com dados reais de Guarulhos (JC + Faguifer)
-- ------------------------------------------------------------------------------
update public.lojas
set
  horario = 'Seg a Sex 07h30 às 17h30 · Sáb 07h30 às 12h00',
  whatsapp_provider = coalesce(whatsapp_provider, 'evolution'),
  whatsapp_instance = coalesce(whatsapp_instance, 'MetalFlow'),
  plano = 'piloto',
  limite_orcamentos_mes = 300,
  cidade = 'Pimentas · Guarulhos - SP',
  ativo = true,
  updated_at = now()
where slug = 'ferro-aco-jc';

insert into public.lojas (
  slug, nome, cidade, proxima_entrega, desconto_vista, validade_dias,
  parcelamento, horario, esp_padrao, copiloto, seq_orcamento,
  whatsapp_provider, plano, limite_orcamentos_mes, ativo
)
values (
  'faguifer',
  'Faguifer Ferros e Telas',
  'Guarulhos - SP',
  'Próximo dia útil',
  5.00,
  5,
  'Cartão em até 6x ou faturamento CNPJ (sujeito a análise)',
  'Seg a Sex 08h00 às 18h00 · Sáb 08h00 às 12h00 (ilustrativo)',
  20,
  false,
  104500,
  'evolution',
  'pro',
  1000,
  true
)
on conflict (slug) do nothing;

-- Catálogo base da Faguifer (isolamento multi-tenant por loja_id)
with loja as (
  select id from public.lojas where slug = 'faguifer' limit 1
)
insert into public.produtos (
  loja_id, id, cat, nome, secao, bitola, esp, regex_apelidos, preco_metro, preco, unidade, fonte, obs
)
select
  loja.id, v.id, v.cat, v.nome, v.secao, v.bitola, v.esp, v.regex_apelidos, v.preco_metro, v.preco, v.unidade, v.fonte, v.obs
from loja
cross join (
  values
    ('col-9x14-25', 'coluna', null, '9x14', 10::numeric, 25, null, 18.2000::numeric, null::numeric, 'm', 'estimado', 'Tabela demo Faguifer'),
    ('col-9x14-20', 'coluna', null, '9x14', 10::numeric, 20, null, 19.4000::numeric, null::numeric, 'm', 'estimado', 'Tabela demo Faguifer'),
    ('col-9x15-20', 'coluna', null, '9x15', 10::numeric, 20, null, 19.9000::numeric, null::numeric, 'm', 'estimado', 'Tabela demo Faguifer'),
    ('bal-10x20-20', 'baldrame', null, '10x20', 10::numeric, 20, null, 18.6000::numeric, null::numeric, 'm', 'estimado', 'Tabela demo Faguifer'),
    ('sap-50x50', 'sapata', null, '50x50', null::numeric, null::integer, null, null::numeric, 46.80::numeric, 'un', 'estimado', null),
    ('sap-60x60', 'sapata', null, '60x60', null::numeric, null::integer, null, null::numeric, 61.50::numeric, 'un', 'estimado', null),
    ('bar-10', 'barra', 'Vergalhão CA-50 10 mm 3/8" (barra 12 m)', null, 10::numeric, null::integer, null, null::numeric, 47.90::numeric, 'barra', 'estimado', null),
    ('bar-12.5', 'barra', 'Vergalhão CA-50 12,5 mm 1/2" (barra 12 m)', null, 12.5::numeric, null::integer, null, null::numeric, 73.50::numeric, 'barra', 'estimado', null),
    ('arame', 'arame', 'Arame recozido BWG 18', null, null::numeric, null::integer, null, null::numeric, 13.50::numeric, 'kg', 'estimado', null),
    ('div-metalon-50x30', 'diverso', 'Metalon galvanizado 50 × 30 (6 m)', null, null::numeric, null::integer, 'metalons?\s*50\s*x\s*30|tubos?\s*50\s*x\s*30', null::numeric, 91.50::numeric, 'barra', 'estimado', null),
    ('div-tela-q92', 'diverso', 'Tela soldada Q92 (2,45 × 6 m)', null, null::numeric, null::integer, 'telas?\s*(?:soldadas?\s*)?q\s*92|malha\s*pop', null::numeric, 138.00::numeric, 'un', 'estimado', null),
    ('div-chapa-galv', 'diverso', 'Chapa galvanizada #22 (2000 × 1200)', null, null::numeric, null::integer, 'chapas?\s*galv\w*', null::numeric, 169.90::numeric, 'un', 'estimado', null),
    ('div-perfil-aluminio', 'diverso', 'Perfil de alumínio anodizado (6 m)', null, null::numeric, null::integer, '(?:perfil\s*(?:de\s*)?)?aluminio', null::numeric, 118.00::numeric, 'barra', 'estimado', null)
) as v(id, cat, nome, secao, bitola, esp, regex_apelidos, preco_metro, preco, unidade, fonte, obs)
on conflict (loja_id, id) do nothing;

-- Orçamentos de demonstração da Faguifer
with loja as (
  select id from public.lojas where slug = 'faguifer' limit 1
)
insert into public.orcamentos (
  loja_id, numero, telefone_cliente, cliente, resumo, subtotal, desconto, total, status, tempo_resposta, historico, aprovado, created_at
)
select
  loja.id, v.numero, v.telefone_cliente, v.cliente, v.resumo, v.subtotal, v.desconto, v.total, v.status, v.tempo_resposta, false, v.aprovado, v.created_at
from loja
cross join (
  values
    (104497, '5511991112233', 'Construtora Vila Galvão', '20 telas soldadas Q92 · 12 barras 10 mm', 3334.80::numeric, 166.74::numeric, 3168.06::numeric, 'Fechado', 3, true, now() - interval '6 days'),
    (104498, '5511992223344', 'Serralheria Bonsucesso', '18 metalons 50x30 · 6 chapas galv.', 2666.40::numeric, 133.32::numeric, 2533.08::numeric, 'Enviado', 2, true, now() - interval '3 days'),
    (104499, '5511993334455', 'Obra Pimentas (Ricardo)', '16 colunas 9x14 de 3,00 m · 8 sapatas', 1248.00::numeric, 62.40::numeric, 1185.60::numeric, 'Aguardando aprovação', 0, false, now() - interval '4 hours'),
    (104500, '5511994445566', 'Esquadrias Cumbica', '10 perfis de alumínio anodizado', 1180.00::numeric, 0::numeric, 1180.00::numeric, 'Com atendente', 0, false, now() - interval '1 hour')
) as v(numero, telefone_cliente, cliente, resumo, subtotal, desconto, total, status, tempo_resposta, aprovado, created_at)
on conflict (loja_id, numero) do nothing;
