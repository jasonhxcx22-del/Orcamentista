-- ==============================================================================
-- Schema inicial multi-tenant — Orçamentista JC (Supabase / Postgres)
-- Como executar: abra o SQL Editor no painel do Supabase, cole todo este
-- conteúdo e clique em "Run". O script é idempotente (pode rodar mais de 1 vez).
-- ==============================================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------------------
-- 1. Lojas (isolamento multi-tenant)
-- ------------------------------------------------------------------------------
create table if not exists public.lojas (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  nome text not null,
  proxima_entrega text not null default '06/01',
  desconto_vista numeric(5,2) not null default 3.00 check (desconto_vista >= 0 and desconto_vista <= 50),
  validade_dias integer not null default 5 check (validade_dias >= 1 and validade_dias <= 60),
  parcelamento text not null default 'Cartão em até 3x sem juros (a confirmar com a loja)',
  horario text not null default 'Seg a sex, 8h às 17h · Sáb, 8h às 12h (a confirmar)',
  esp_padrao integer not null default 25 check (esp_padrao in (15, 20, 25)),
  copiloto boolean not null default false,
  seq_orcamento integer not null default 287306,
  whatsapp_phone_number_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------------------------
-- 2. Produtos e preços da loja (fonte única da verdade — o LLM nunca inventa preço)
-- ------------------------------------------------------------------------------
create table if not exists public.produtos (
  loja_id uuid not null references public.lojas(id) on delete cascade,
  id text not null,
  cat text not null check (cat in ('coluna', 'baldrame', 'sapata', 'barra', 'arame', 'diverso')),
  nome text,
  secao text,
  bitola numeric(5,2),
  esp integer,
  regex_apelidos text,
  preco_metro numeric(12,4),
  preco numeric(12,2),
  unidade text not null check (unidade in ('m', 'un', 'barra', 'kg')),
  fonte text not null default 'estimado' check (fonte in ('print', 'estimado', 'editado', 'oficial')),
  obs text,
  ativo boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (loja_id, id)
);

create index if not exists idx_produtos_loja on public.produtos (loja_id);
create index if not exists idx_produtos_loja_cat on public.produtos (loja_id, cat);

-- ------------------------------------------------------------------------------
-- 3. Sessões de conversa no WhatsApp (uma por loja + telefone)
-- ------------------------------------------------------------------------------
create table if not exists public.sessoes_whatsapp (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references public.lojas(id) on delete cascade,
  telefone text not null,
  nome_cliente text,
  pendentes jsonb,
  numero_pendente integer,
  ultimo jsonb,
  com_atendente boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (loja_id, telefone)
);

create index if not exists idx_sessoes_loja_tel on public.sessoes_whatsapp (loja_id, telefone);

-- ------------------------------------------------------------------------------
-- 4. Orçamentos gerados e histórico
-- ------------------------------------------------------------------------------
create table if not exists public.orcamentos (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references public.lojas(id) on delete cascade,
  numero integer not null,
  telefone_cliente text,
  cliente text not null default 'Cliente WhatsApp',
  resumo text not null,
  subtotal numeric(12,2) not null default 0,
  desconto numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  status text not null default 'Enviado' check (
    status in ('Aguardando aprovação', 'Com atendente', 'Enviado', 'Fechado', 'Perdido')
  ),
  tempo_resposta integer not null default 0,
  historico boolean not null default false,
  aprovado boolean not null default true,
  linhas jsonb not null default '[]'::jsonb,
  sem_preco jsonb not null default '[]'::jsonb,
  avisos jsonb not null default '[]'::jsonb,
  texto_whatsapp text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (loja_id, numero)
);

create index if not exists idx_orcamentos_loja_created on public.orcamentos (loja_id, created_at desc);
create index if not exists idx_orcamentos_loja_status on public.orcamentos (loja_id, status);

-- ------------------------------------------------------------------------------
-- 5. Mensagens do WhatsApp (com idempotência via wa_message_id)
-- ------------------------------------------------------------------------------
create table if not exists public.mensagens (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references public.lojas(id) on delete cascade,
  telefone text not null,
  autor text not null check (autor in ('cliente', 'bot', 'atendente', 'sistema')),
  tipo text not null default 'text' check (tipo in ('text', 'audio', 'image', 'sistema')),
  texto text not null,
  wa_message_id text,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_mensagens_loja_wa_id
  on public.mensagens (loja_id, wa_message_id)
  where wa_message_id is not null;

create index if not exists idx_mensagens_loja_tel_created
  on public.mensagens (loja_id, telefone, created_at desc);

-- ------------------------------------------------------------------------------
-- 6. Row Level Security (RLS) — Segurança por padrão
-- O acesso real acontece pelas rotas /api/* na Vercel usando service_role.
-- Nenhuma leitura ou escrita pública via anon fica aberta.
-- ------------------------------------------------------------------------------
alter table public.lojas enable row level security;
alter table public.produtos enable row level security;
alter table public.sessoes_whatsapp enable row level security;
alter table public.orcamentos enable row level security;
alter table public.mensagens enable row level security;

-- ------------------------------------------------------------------------------
-- 7. Carga inicial (Seed) — Ferro e Aço JC
-- ------------------------------------------------------------------------------
insert into public.lojas (
  slug, nome, proxima_entrega, desconto_vista, validade_dias,
  parcelamento, horario, esp_padrao, copiloto, seq_orcamento
)
values (
  'ferro-aco-jc',
  'Ferro e Aço JC',
  '06/01',
  3.00,
  5,
  'Cartão em até 3x sem juros (a confirmar com a loja)',
  'Seg a sex, 8h às 17h · Sáb, 8h às 12h (a confirmar)',
  25,
  false,
  287306
)
on conflict (slug) do nothing;

-- Produtos do catálogo (espelho exato de prototipo/catalogo.js)
with loja as (
  select id from public.lojas where slug = 'ferro-aco-jc' limit 1
)
insert into public.produtos (
  loja_id, id, cat, nome, secao, bitola, esp, regex_apelidos, preco_metro, preco, unidade, fonte, obs
)
select
  loja.id, v.id, v.cat, v.nome, v.secao, v.bitola, v.esp, v.regex_apelidos, v.preco_metro, v.preco, v.unidade, v.fonte, v.obs
from loja
cross join (
  values
    -- Colunas (preço por metro)
    ('col-9x14-25', 'coluna', null, '9x14', 10::numeric, 25, null, 18.5660::numeric, null::numeric, 'm', 'print', 'Orçamento JC 287306 (18/12/2026): 14 × R$ 59,41'),
    ('col-9x14-20', 'coluna', null, '9x14', 10::numeric, 20, null, 19.8500::numeric, null::numeric, 'm', 'estimado', null),
    ('col-9x15-25', 'coluna', null, '9x15', 10::numeric, 25, null, 18.9040::numeric, null::numeric, 'm', 'estimado', 'Referência de mercado (mai/2025)'),
    ('col-9x15-20', 'coluna', null, '9x15', 10::numeric, 20, null, 20.1500::numeric, null::numeric, 'm', 'estimado', null),

    -- Baldrames / vigas (preço por metro)
    ('bal-10x20-25', 'baldrame', null, '10x20', 10::numeric, 25, null, 17.7348::numeric, null::numeric, 'm', 'print', 'Orçamento JC 224283 (02/07/2025): 50 m = R$ 886,74'),
    ('bal-10x20-20', 'baldrame', null, '10x20', 10::numeric, 20, null, 18.9500::numeric, null::numeric, 'm', 'estimado', null),

    -- Sapatas (preço por unidade)
    ('sap-50x50', 'sapata', null, '50x50', null::numeric, null::integer, null, null::numeric, 47.51::numeric, 'un', 'print', 'Orçamento JC 207819 (fev/2025), leitura aproximada'),
    ('sap-60x60', 'sapata', null, '60x60', null::numeric, null::integer, null, null::numeric, 62.90::numeric, 'un', 'estimado', null),

    -- Vergalhão em barra de 12 m
    ('bar-4.2', 'barra', 'Vergalhão CA-60 4,2 mm (barra 12 m)', null, 4.2::numeric, null::integer, null, null::numeric, 12.90::numeric, 'barra', 'estimado', null),
    ('bar-8', 'barra', 'Vergalhão CA-50 8 mm 5/16" (barra 12 m)', null, 8::numeric, null::integer, null, null::numeric, 32.90::numeric, 'barra', 'estimado', null),
    ('bar-10', 'barra', 'Vergalhão CA-50 10 mm 3/8" (barra 12 m)', null, 10::numeric, null::integer, null, null::numeric, 48.90::numeric, 'barra', 'estimado', null),
    ('bar-12.5', 'barra', 'Vergalhão CA-50 12,5 mm 1/2" (barra 12 m)', null, 12.5::numeric, null::integer, null, null::numeric, 74.90::numeric, 'barra', 'estimado', null),

    -- Arame
    ('arame', 'arame', 'Arame recozido torcido', null, null::numeric, null::integer, null, null::numeric, 13.90::numeric, 'kg', 'estimado', null),

    -- Serralheria e diversos
    ('div-lambril', 'diverso', 'Lambril galvanizado 2000 × 1000', null, null::numeric, null::integer, 'lambri\w*', null::numeric, 86.25::numeric, 'un', 'print', 'Orçamento JC 120645 (2023)'),
    ('div-tubo-50x30', 'diverso', 'Tubo retangular galv. 50 × 30 (6 m)', null, null::numeric, null::integer, 'tubos?\s*(?:ret\w*\s*)?(?:galv\w*\s*)?50\s*x\s*30|metalons?\s*50\s*x\s*30', null::numeric, 93.67::numeric, 'barra', 'print', 'Orçamento JC 120645 (2023)'),
    ('div-tubo-80x80', 'diverso', 'Tubo quadrado galv. 80 × 80 (3 m)', null, null::numeric, null::integer, 'tubos?\s*(?:quad\w*\s*)?(?:galv\w*\s*)?80\s*x\s*80|metalons?\s*80\s*x\s*80', null::numeric, 98.00::numeric, 'barra', 'print', 'Orçamento JC 120645 (2023)'),
    ('div-metalon-30x20', 'diverso', 'Metalon 30 × 20 (6 m)', null, null::numeric, null::integer, '(?:metalons?|tubos?)\s*(?:30\s*x\s*20|20\s*x\s*30)', null::numeric, 45.90::numeric, 'barra', 'estimado', null),
    ('div-metalon-20x20', 'diverso', 'Metalon 20 × 20 (6 m)', null, null::numeric, null::integer, '(?:metalons?|tubos?)\s*20\s*x\s*20', null::numeric, 36.90::numeric, 'barra', 'estimado', null),
    ('div-cantoneira', 'diverso', 'Cantoneira 1" × 1/8" (6 m)', null, null::numeric, null::integer, 'cantoneiras?', null::numeric, 57.41::numeric, 'barra', 'print', 'Orçamento JC 120645 (2023)'),
    ('div-roldana', 'diverso', 'Roldana rolamento 2 1/2"', null, null::numeric, null::integer, 'roldanas?', null::numeric, 25.60::numeric, 'un', 'print', 'Orçamento JC 120645 (2023)'),
    ('div-fechadura', 'diverso', 'Fechadura Stam 940', null, null::numeric, null::integer, 'fechaduras?', null::numeric, 45.20::numeric, 'un', 'print', 'Orçamento JC 120645 (2023)'),
    ('div-batedor', 'diverso', 'Perfil batedor U 3/4 galvanizado', null, null::numeric, null::integer, '(?:perfil\s*)?batedor\w*', null::numeric, 29.40::numeric, 'barra', 'print', 'Orçamento JC 120645 (2023)'),
    ('div-trelica', 'diverso', 'Treliça H8 (6 m)', null, null::numeric, null::integer, 'trelicas?', null::numeric, 39.90::numeric, 'barra', 'estimado', null)
) as v(id, cat, nome, secao, bitola, esp, regex_apelidos, preco_metro, preco, unidade, fonte, obs)
on conflict (loja_id, id) do nothing;

-- Orçamentos históricos de exemplo (para o painel já abrir com base real)
with loja as (
  select id from public.lojas where slug = 'ferro-aco-jc' limit 1
)
insert into public.orcamentos (
  loja_id, numero, cliente, resumo, subtotal, desconto, total, status, tempo_resposta, historico, aprovado, created_at
)
select
  loja.id, v.numero, v.cliente, v.resumo, v.total, 0, v.total, v.status, v.tempo_resposta, true, true, v.created_at
from loja
cross join (
  values
    (207818, 'Cliente balcão (exemplo)', 'Sapatas, colunas 9x15 e baldrame', 5078.34::numeric, 'Fechado', 1440, '2025-02-24 08:46:00-03'::timestamptz),
    (209528, 'Cliente balcão (exemplo)', '15 sapatas 50x50 + 15 colunas 9x15', 1585.05::numeric, 'Fechado', 360, '2025-03-08 10:01:00-03'::timestamptz),
    (224283, 'Cliente balcão (exemplo)', '50 m de baldrame 10x20', 886.74::numeric, 'Perdido', 840, '2025-07-02 08:16:00-03'::timestamptz),
    (287306, 'Cliente balcão (exemplo)', '14 colunas 9x14 de 3,20 m', 831.74::numeric, 'Enviado', 600, '2026-12-18 11:45:00-03'::timestamptz)
) as v(numero, cliente, resumo, total, status, tempo_resposta, created_at)
on conflict (loja_id, numero) do nothing;
