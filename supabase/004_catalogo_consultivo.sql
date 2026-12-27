-- ==============================================================================
-- Migration 004 — Catálogo Consultivo FerroFlow (Nível 100%) + 80 SKUs de Teste
-- Compatível com Supabase / PostgreSQL (100% idempotente: pode rodar mais de 1x)
-- Execute no SQL Editor do Supabase após 001 e 002.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Evolução da tabela public.produtos (colunas de inteligência comercial)
-- ------------------------------------------------------------------------------
alter table public.produtos
  add column if not exists categoria text,
  add column if not exists familia text,
  add column if not exists especificacao text,
  add column if not exists marca text,
  add column if not exists sinonimos text,
  add column if not exists aplicacao_dica text,
  add column if not exists alternativa_sku text,
  add column if not exists politica_falta text not null default 'informar_indisponivel',
  add column if not exists complementares_skus text,
  add column if not exists regras_venda text;

-- Garante CHECK da coluna politica_falta de forma idempotente
do $$
begin
  if not exists (
    select 1
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'produtos'
      and c.conname = 'produtos_politica_falta_check'
  ) then
    alter table public.produtos
      add constraint produtos_politica_falta_check
      check (politica_falta in ('sugerir_alternativa', 'handoff_balcao', 'informar_indisponivel'));
  end if;
end $$;

-- Expande CHECK da coluna unidade com todas as unidades reais do setor
do $$
declare
  r record;
begin
  for r in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'produtos'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%unidade%'
  loop
    execute format('alter table public.produtos drop constraint if exists %I', r.conname);
  end loop;

  alter table public.produtos
    add constraint produtos_unidade_check
    check (unidade in ('m', 'un', 'barra', 'kg', 'chapa', 'rolo', 'painel', 'par', 'pacote', 'conjunto', 'servico'));
end $$;

-- Índices parciais multi-tenant para busca rápida e futura escala (500-2000 SKUs)
create index if not exists idx_produtos_loja_categoria
  on public.produtos (loja_id, categoria)
  where categoria is not null;

create index if not exists idx_produtos_loja_familia
  on public.produtos (loja_id, familia)
  where familia is not null;

-- ------------------------------------------------------------------------------
-- 2. Mantém itens legados div-* desativados na loja ferro-aco-jc (zero conflito)
-- ------------------------------------------------------------------------------
with loja as (
  select id from public.lojas where slug = 'ferro-aco-jc' limit 1
)
update public.produtos p
set ativo = false, updated_at = now()
from loja
where p.loja_id = loja.id
  and p.id like 'div-%';

-- ------------------------------------------------------------------------------
-- 3. Enriquece itens estruturais sob medida (col-*, bal-*, sap-*, bar-*)
-- ------------------------------------------------------------------------------
with loja as (
  select id from public.lojas where slug = 'ferro-aco-jc' limit 1
)
update public.produtos p
set
  categoria = case
    when p.cat in ('coluna', 'baldrame', 'sapata', 'barra') then 'Ferro Estrutural'
    when p.cat = 'arame' then 'Telas e Arames'
    else coalesce(p.categoria, 'Geral')
  end,
  familia = case
    when p.cat = 'coluna' then 'Coluna Armada Sob Medida'
    when p.cat = 'baldrame' then 'Baldrame / Viga Sob Medida'
    when p.cat = 'sapata' then 'Sapata Armada'
    when p.cat = 'barra' then 'Vergalhão'
    when p.cat = 'arame' then 'Arame Recozido'
    else coalesce(p.familia, 'Geral')
  end,
  especificacao = case
    when p.cat = 'coluna' then format('Seção %s · 4F %smm · estribo c/%scm (preço por metro)', p.secao, replace(p.bitola::text, '.', ','), p.esp)
    when p.cat = 'baldrame' then format('Seção %s · 4F %smm · estribo c/%scm (preço por metro)', p.secao, replace(p.bitola::text, '.', ','), p.esp)
    when p.cat = 'sapata' then format('Base %s · 4 ferros 10 mm', p.secao)
    else coalesce(p.especificacao, p.nome)
  end,
  aplicacao_dica = case
    when p.cat = 'coluna' then 'Estribo c/20cm reforça pilares e cargas maiores; c/25cm atende bem obras residenciais padrão.'
    when p.cat = 'baldrame' then 'Indicada para fundação e cintamento de alvenaria. Informe o comprimento em metros.'
    when p.cat = 'sapata' then 'Pronta para fundação. Combine com coluna 9x14 ou 9x15 conforme projeto.'
    else p.aplicacao_dica
  end,
  complementares_skus = case
    when p.cat in ('coluna', 'baldrame', 'sapata') then 'ff-005,ff-059'
    else p.complementares_skus
  end,
  updated_at = now()
from loja
where p.loja_id = loja.id
  and p.id not like 'ff-%'
  and p.id not like 'div-%';

-- ------------------------------------------------------------------------------
-- 4. Carga completa: 80 SKUs Nível 100% (ff-001 a ff-080) em ferro-aco-jc
-- ------------------------------------------------------------------------------
with loja as (
  select id from public.lojas where slug = 'ferro-aco-jc' limit 1
)
insert into public.produtos (
  loja_id, id, cat, categoria, familia, nome, especificacao, marca,
  preco, unidade, fonte, ativo, sinonimos, aplicacao_dica,
  alternativa_sku, politica_falta, complementares_skus, regras_venda, obs, updated_at
)
select
  loja.id,
  v.id,
  'diverso',
  v.categoria,
  v.familia,
  v.nome,
  v.especificacao,
  v.marca,
  v.preco,
  v.unidade,
  'editado',
  v.ativo,
  v.sinonimos,
  v.aplicacao_dica,
  v.alternativa_sku,
  v.politica_falta,
  v.complementares_skus,
  v.regras_venda,
  v.obs,
  now()
from loja
cross join (
  values
    -- ==================== FERRO ESTRUTURAL (ff-001..004, ff-053..059) ====================
    ('ff-001', 'Ferro Estrutural', 'Coluna Armada 6m', 'Coluna Armada 9x14', '4F 10mm (3/8") · CA-50 · Barra 6m', 'Gerdau', 118.00::numeric, 'barra', true,
      'coluna 9x14, pilar 9x14, coluna pronta 6m, coluna armada 10mm',
      'Padrão estrutural para pilares e vigas de residências e sobrados. Se precisar sob medida, informamos preço por metro.',
      'ff-053', 'sugerir_alternativa', 'ff-005,ff-057', 'Vendida em barra fechada de 6m; cortes sob consulta.', 'Padrão estrutural'),
    ('ff-002', 'Ferro Estrutural', 'Coluna Armada 6m', 'Coluna Armada 7x14', '4F 8mm (5/16") · CA-50 · Barra 6m', 'Gerdau', 89.00::numeric, 'barra', true,
      'coluna 7x14, pilar 7x14, coluna fina, coluna armada 8mm',
      'Mais econômica para muros, platibandas e pequenas estruturas sem carga elevada.',
      'ff-001', 'sugerir_alternativa', 'ff-005,ff-059', 'Vendida em barra fechada de 6m; pronta entrega.', 'Pronta entrega'),
    ('ff-003', 'Ferro Estrutural', 'Vergalhão', 'Vergalhão CA-50 10mm', '3/8" · Barra 12m · Certificado NBR', 'ArcelorMittal', 54.90::numeric, 'barra', true,
      'vergalhao 10mm, ferro 3/8, barra 10mm, aco 10mm, ferro de laje',
      'Muito usado em vigas, pilares e lajes com esforço estrutural médio. Certificado NBR.',
      'ff-004', 'sugerir_alternativa', 'ff-005,ff-030', 'Barra inteira de 12m; pode solicitar corte para transporte.', 'Certificado NBR'),
    ('ff-004', 'Ferro Estrutural', 'Vergalhão', 'Vergalhão CA-50 8mm', '5/16" · Barra 12m · Certificado NBR', 'ArcelorMittal', 38.50::numeric, 'barra', true,
      'vergalhao 8mm, ferro 5/16, barra 8mm, aco 8mm',
      'Indicado para amarrações leves, vergas, contravergas e lajes residenciais.',
      'ff-003', 'sugerir_alternativa', 'ff-005,ff-030', 'Barra inteira de 12m; corte sob medida opcional.', 'Certificado NBR'),

    -- ==================== TELAS E ARAMES (ff-005, ff-010, ff-011, ff-023, ff-024, ff-060..062) ====================
    ('ff-005', 'Telas e Arames', 'Arame Recozido', 'Arame Recozido BWG 18 Simples', 'Fio 1,24mm · Rolo 1kg', 'Belgo', 16.50::numeric, 'kg', true,
      'arame recozido, arame 18, arame amarrar, arame de obra, arame simples',
      'O mais usado na obra para amarração de ferragens, colunas e estribos. Macio e fácil de torcer.',
      'ff-060', 'sugerir_alternativa', 'ff-003,ff-001', 'Vendido por rolo de 1kg.', 'Amarrações de obra'),
    ('ff-010', 'Telas e Arames', 'Tela Soldada', 'Tela Soldada Pop Q-92', 'Painel 2x3m · Malha 15x15cm · Fio 4,2mm', 'Belgo', 112.00::numeric, 'painel', true,
      'tela pop, malha pop, tela q92, tela de piso, tela para laje',
      'Excelente para contrapiso armado, calçadas e lajes evitando fissuras.',
      null, 'handoff_balcao', 'ff-005,ff-020', 'Painel rígido 2x3m; confirmar veículo para retirada ou frete.', 'Piso e laje'),
    ('ff-011', 'Telas e Arames', 'Tela Alambrado', 'Tela Alambrado Galvanizada', 'Malha 2" · Fio 12 · Rolo 1,5x25m', 'Morlan', 465.00::numeric, 'rolo', true,
      'alambrado, tela de cerca, tela galvanizada 1.5m, cerca terreno',
      'Indicada para cercamento de terrenos, quadras e galpões com alta resistência à ferrugem.',
      'ff-023', 'sugerir_alternativa', 'ff-062,ff-020', 'Rolo fechado de 25 metros.', 'Cercamento'),
    ('ff-023', 'Telas e Arames', 'Arame Farpado', 'Arame Farpado 250m', 'Fio 16 · Carga média · Rolo 250m', 'Belgo', 169.00::numeric, 'rolo', true,
      'arame farpado, arame de cerca, farpado 250m',
      'Ideal para cercamento rural e divisa de terreno com ótima relação custo-benefício.',
      'ff-011', 'sugerir_alternativa', 'ff-062', 'Rolo fechado de 250 metros.', 'Divisa de terreno'),
    ('ff-024', 'Telas e Arames', 'Tela Hexagonal', 'Tela Hexagonal Pintada Verde', 'Malha 1" · Rolo 1,0x50m', 'Morlan', 215.00::numeric, 'rolo', true,
      'tela hexagonal, tela viveiro, tela galinheiro verde, tela protecao',
      'Revestimento verde em PVC para proteção contra corrosão em viveiros, hortas e áreas externas.',
      null, 'informar_indisponivel', 'ff-062', 'Rolo fechado de 50 metros.', 'Viveiros e proteção'),

    -- ==================== CHAPAS (ff-006, ff-007, ff-043..046) ====================
    ('ff-006', 'Chapas', 'Chapa Preta', 'Chapa Preta #18', '1,2mm · 1200x2000mm · Aço carbono', 'Usiminas', 245.00::numeric, 'chapa', true,
      'chapa 18, chapa preta 18, chapa 1.2mm, chapa fina quente',
      'Mais grossa e firme que a #20 (1,2mm vs 0,9mm) — indicada para portões reforçados, caixas e peças dobradas.',
      'ff-007', 'sugerir_alternativa', 'ff-018,ff-019', 'Chapa inteira 1,2x2,0m; corte e dobra sob consulta.', 'Corte e dobra sob consulta'),
    ('ff-007', 'Chapas', 'Chapa Preta', 'Chapa Preta #20', '0,9mm · 1200x2000mm · Aço carbono', 'Usiminas', 198.00::numeric, 'chapa', true,
      'chapa 20, chapa preta 20, chapa 0.9mm, chapa mais leve',
      'Mais leve e econômica que a #18 (0,9mm vs 1,2mm) — resolve bem fechamentos, forros e serviços leves.',
      'ff-006', 'sugerir_alternativa', 'ff-018,ff-019', 'Chapa inteira 1,2x2,0m; corte e dobra sob consulta.', 'Mais leve que a chapa 18'),

    -- ==================== METALON E TUBOS (ff-008, ff-009, ff-021, ff-022, ff-031..042, ff-047..052) ====================
    ('ff-008', 'Metalon e Tubos', 'Metalon', 'Metalon Quadrado 20x20 #18', 'Chapa #18 (1,2mm) · Barra 6m · Aço carbono', 'Aço Brasil', 49.90::numeric, 'barra', true,
      'metalon 20x20, metalon 20x20 18, tubo quadrado 20x20, metalon pequeno',
      'Chapa #18 (1,2mm) é mais firme e aceita melhor solda — ideal para grades, quadros e reforços pequenos.',
      'ff-031', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m; corte opcional sob medida.', 'Aço carbono'),
    ('ff-009', 'Metalon e Tubos', 'Metalon', 'Metalon Retangular 40x20 #18', 'Chapa #18 (1,2mm) · Barra 6m · Aço carbono', 'Aço Brasil', 76.00::numeric, 'barra', true,
      'metalon 40x20, metalon 20x40, metalon 40x20 18, tubo 40x20',
      'Um dos mais pedidos para portões e grades: chapa #18 (1,2mm) dá excelente rigidez estrutural.',
      'ff-036', 'sugerir_alternativa', 'ff-018,ff-019,ff-014', 'Barra inteira de 6m; corte opcional sob medida.', 'Ideal para portão e grade'),
    ('ff-021', 'Metalon e Tubos', 'Ferro Chato', 'Ferro Chato 3/4" x 1/8"', '19x3,2mm · Barra 6m · Aço carbono', 'Gerdau', 32.00::numeric, 'barra', true,
      'ferro chato 3/4, barra chata 3/4, barra chata 1/8',
      'Excelente para travamentos, mão-francesa, abraçadeiras e reforço de grades.',
      'ff-050', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Reforço e travamento'),
    ('ff-022', 'Metalon e Tubos', 'Tubo Redondo Galvanizado', 'Tubo Redondo Galv. 1.1/4"', 'Parede fina · Barra 6m · Galvanizado', 'Tupy', 88.00::numeric, 'barra', true,
      'tubo redondo 1 1/4, tubo galvanizado 1 1/4, cano galvanizado corrimao',
      'Muito usado em corrimãos, guarda-corpos e estruturas externas por resistir melhor à ferrugem.',
      'ff-048', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Corrimão e estruturas'),

    -- ==================== ALUMÍNIO E SERRALHERIA (ff-012, ff-013, ff-025, ff-026, ff-063..065) ====================
    ('ff-012', 'Alumínio e Serralheria', 'Perfil Alumínio', 'Perfil de Alumínio Lambrado', 'Branco/Preto · Barra 6m · Linha portão', 'Alcoa', 142.00::numeric, 'barra', true,
      'aluminio lambrado, perfil lambrado, lambril aluminio, portao aluminio',
      'Acabamento moderno e leve que não enferruja — excelente para portões residenciais e litorâneos.',
      'ff-063', 'sugerir_alternativa', 'ff-013,ff-074', 'Confirmar cor (branco ou preto) antes da separação.', 'Linha portão e serralheria'),
    ('ff-013', 'Alumínio e Serralheria', 'Perfil Alumínio', 'Perfil U Alumínio 1/2"', 'Natural fosco · Barra 6m', 'Alcoa', 48.00::numeric, 'barra', true,
      'perfil u aluminio, canaleta aluminio 1/2, arremate aluminio',
      'Usado para arremate lateral, encaixe de chapas, policarbonato e acabamentos de esquadria.',
      null, 'informar_indisponivel', 'ff-074,ff-025', 'Barra inteira de 6m.', 'Acabamento'),
    ('ff-025', 'Alumínio e Serralheria', 'Cantoneira Alumínio', 'Cantoneira Alumínio 1"', 'Abas iguais · Natural fosco · Barra 6m', 'Alcoa', 44.00::numeric, 'barra', true,
      'cantoneira aluminio 1, cantoneira abas iguais aluminio',
      'Protege cantos vivos e faz arremates limpos em portões, vitrines e esquadrias.',
      'ff-052', 'sugerir_alternativa', 'ff-074,ff-013', 'Barra inteira de 6m.', 'Cantos e arremates'),
    ('ff-026', 'Alumínio e Serralheria', 'Roldana', 'Roldana Dupla p/ Porta de Correr', 'Rolamento blindado · Par', 'Udinese', 29.90::numeric, 'par', true,
      'roldana dupla, roldana porta correr, roldana blindada, rodizio esquadria',
      'Rolamento blindado garante deslize suave e maior durabilidade contra poeira e umidade.',
      'ff-065', 'sugerir_alternativa', 'ff-014,ff-015', 'Vendido em par (2 rodas).', 'Linha esquadria'),

    -- ==================== FECHADURAS (ff-014, ff-015, ff-070..073) ====================
    ('ff-014', 'Fechaduras', 'Fechadura Bico de Papagaio', 'Fechadura Bico de Papagaio Embutir', 'Porta/portão de correr · 2 chaves', 'Stam', 78.00::numeric, 'un', true,
      'bico de papagaio embutir, fechadura portao correr embutir, fechadura gancho embutir',
      'Fica escondida dentro da folha/tubo do portão (só aparece o espelho e a chave por fora). Ideal para portão de metalon já com recorte.',
      'ff-015', 'sugerir_alternativa', 'ff-026,ff-016', 'Confirmar se o portão é de embutir ou sobrepor antes de fechar (pode pedir foto do portão).', 'Acompanha 2 chaves'),
    ('ff-015', 'Fechaduras', 'Fechadura Bico de Papagaio', 'Fechadura Bico de Papagaio Sobrepor', 'Portão de correr · Aço reforçado · 2 chaves', 'Stam', 84.00::numeric, 'un', true,
      'bico de papagaio sobrepor, fechadura portao correr sobrepor, fechadura externa correr',
      'A caixa fica parafusada pelo lado de fora/dentro sem precisar recortar o metalon. Ótima para reposição rápida.',
      'ff-014', 'sugerir_alternativa', 'ff-026,ff-073', 'Confirmar se o portão é de embutir ou sobrepor antes de fechar (pode pedir foto do portão).', 'Aço reforçado'),

    -- ==================== CADEADOS (ff-016, ff-017, ff-066..069) ====================
    ('ff-016', 'Cadeados', 'Cadeado Latão', 'Cadeado Latão 40mm', 'Corpo latão maciço · Segredo padrão · 2 chaves', 'Papaiz', 34.90::numeric, 'un', true,
      'cadeado 40, cadeado 40mm, cadeado latao 40, cadeado portao medio',
      'Tamanho versátil e resistente para portões residenciais, depósitos e caixas de ferramenta.',
      'ff-068', 'sugerir_alternativa', 'ff-078,ff-073', 'Acompanha 2 chaves padrão.', 'Em estoque'),
    ('ff-017', 'Cadeados', 'Cadeado Latão', 'Cadeado Latão 30mm', 'Corpo latão maciço · Segredo padrão · 2 chaves', 'Papaiz', 22.90::numeric, 'un', false,
      'cadeado 30, cadeado 30mm, cadeado latao 30, cadeado pequeno',
      'Tamanho compacto para portões leves, armários e maletas. Quando em falta, o 35mm ou 40mm substituem bem.',
      'ff-016', 'sugerir_alternativa', 'ff-078', 'Sem estoque no momento — oferecer alternativa 35mm (ff-067) ou 40mm (ff-016).', 'Sem estoque - testar sugestão alternativa (40mm)'),

    -- ==================== SOLDA, CORTE E SERVIÇOS (ff-018..020, ff-028, ff-030, ff-079, ff-080) ====================
    ('ff-018', 'Solda e Corte', 'Disco de Corte', 'Disco de Corte Inox/Ferro 4.1/2"', '115x1,0mm · Furo 22,2mm · Fino', 'Norton', 5.50::numeric, 'un', true,
      'disco corte, disco fino, disco 4 1/2, disco esmerilhadeira, disco inox',
      'Corte rápido, preciso e com pouca rebarba em metalon, barras e chapas finas.',
      'ff-079', 'sugerir_alternativa', 'ff-019,ff-028', 'Uso em esmerilhadeira angular de 4.1/2".', 'Uso esmerilhadeira'),
    ('ff-019', 'Solda e Corte', 'Eletrodo', 'Eletrodo E6013 2,5mm', 'Lata/caixa 1kg · Serralheria geral', 'ESAB', 24.00::numeric, 'kg', true,
      'eletrodo 2.5, eletrodo 6013, vareta solda, solda serralheria',
      'Mais fácil de abrir arco e ideal para metalon #18/#20 e chapas mais finas sem furar a peça.',
      'ff-080', 'sugerir_alternativa', 'ff-018,ff-028', 'Embalagem de 1kg.', 'Solda serralheria'),
    ('ff-020', 'Serviços', 'Entrega', 'Taxa de Entrega Local', 'Guarulhos (raio até 10km)', 'Próprio', 45.00::numeric, 'servico', true,
      'entrega, frete, taxa de entrega, frete guarulhos',
      'Retirada no balcão é gratuita. Para raios acima de 10km, confirmar valor exato com a equipe.',
      null, 'handoff_balcao', null, 'Validar CEP/endereço no fechamento antes de confirmar o frete final.', 'Retirada no balcão grátis'),
    ('ff-028', 'Solda e Corte', 'Disco de Desbaste', 'Disco de Desbaste 7"', '180x6,0mm · Aço carbono', 'Norton', 16.90::numeric, 'un', true,
      'disco desbaste, disco 7, desbaste solda, disco grosso',
      'Para remoção rápida de cordão de solda, rebarbas pesadas e preparação de superfícies metálicas.',
      'ff-018', 'sugerir_alternativa', 'ff-019', 'Uso em lixadeira/esmerilhadeira angular de 7".', 'Acabamento de solda'),
    ('ff-030', 'Serviços', 'Corte', 'Corte de Barra sob Medida', 'Serviço por lote de até 3 cortes', 'Próprio', 15.00::numeric, 'servico', true,
      'servico corte, cortar barra, corte sob medida, cortar metalon',
      'Facilita transporte de barras de 6m ou 12m em carro pequeno e agiliza a montagem na obra.',
      null, 'informar_indisponivel', null, 'Confirmar medidas exatas dos cortes no fechamento.', 'Aplicável a vergalhões e perfis'),

    -- ==================== FERRAGENS (ff-027, ff-029) ====================
    ('ff-027', 'Ferragens', 'Dobradiça', 'Dobradiça Reforçada 3.1/2" c/ Pino', 'Cartela 3 unidades · Latonada', 'Papaiz', 27.50::numeric, 'conjunto', true,
      'dobradica porta, dobradica 3 1/2, dobradica reforcada, dobradica latonada',
      'Padrão mais usado em portas residenciais e portas de metal leves/médias.',
      'ff-076', 'sugerir_alternativa', 'ff-072', 'Vendida em conjunto (cartela com 3 unidades).', 'Portas de madeira/metal'),
    ('ff-029', 'Ferragens', 'Dobradiça', 'Dobradiça de Pressão p/ Portão', 'Soldável · Par reforçado', 'Silvana', 19.50::numeric, 'par', false,
      'dobradica pressao, dobradica portao soldavel, dobradica mola portao',
      'Usada em portões metálicos que exigem fechamento automático por pressão.',
      null, 'handoff_balcao', 'ff-077', 'Sem estoque no momento — encaminhar para atendente do balcão verificar reposição ou equivalente.', 'Sem estoque - testar handoff balcão'),

    -- ==================== EXPANSÃO METALON #18 e #20 (ff-031..042) ====================
    ('ff-031', 'Metalon e Tubos', 'Metalon', 'Metalon Quadrado 20x20 #20', 'Chapa #20 (0,9mm) · Barra 6m · Aço carbono', 'Aço Brasil', 41.90::numeric, 'barra', true,
      'metalon 20x20 20, metalon 20x20 chapa 20, metalon 20x20 leve',
      'Chapa #20 (0,9mm) é mais leve e econômica que a #18 — indicada para artesanato, suportes e estruturas leves.',
      'ff-008', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m; chapa mais fina para solda.', 'Linha leve'),
    ('ff-032', 'Metalon e Tubos', 'Metalon', 'Metalon Retangular 30x20 #18', 'Chapa #18 (1,2mm) · Barra 6m · Aço carbono', 'Aço Brasil', 62.00::numeric, 'barra', true,
      'metalon 30x20, metalon 20x30, metalon 30x20 18, tubo 30x20',
      'Ótimo equilíbrio entre peso e resistência para grades, janelas e quadros de portão leve.',
      'ff-033', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Ideal para grades'),
    ('ff-033', 'Metalon e Tubos', 'Metalon', 'Metalon Retangular 30x20 #20', 'Chapa #20 (0,9mm) · Barra 6m · Aço carbono', 'Aço Brasil', 51.50::numeric, 'barra', true,
      'metalon 30x20 20, metalon 20x30 chapa 20',
      'Mais leve e econômica que a chapa #18; boa para estruturas internas, bancadas e acabamentos.',
      'ff-032', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Linha leve'),
    ('ff-034', 'Metalon e Tubos', 'Metalon', 'Metalon Quadrado 30x30 #18', 'Chapa #18 (1,2mm) · Barra 6m · Aço carbono', 'Aço Brasil', 74.00::numeric, 'barra', true,
      'metalon 30x30, metalon 30x30 18, tubo quadrado 30x30',
      'Muito procurado para móveis industriais, bancadas firmes, portões e grades externas.',
      'ff-035', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Móveis e portões'),
    ('ff-035', 'Metalon e Tubos', 'Metalon', 'Metalon Quadrado 30x30 #20', 'Chapa #20 (0,9mm) · Barra 6m · Aço carbono', 'Aço Brasil', 61.00::numeric, 'barra', true,
      'metalon 30x30 20, metalon 30x30 chapa 20',
      'Versão mais leve e econômica da linha 30x30 para estruturas internas sem grande carga.',
      'ff-034', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Linha leve'),
    ('ff-036', 'Metalon e Tubos', 'Metalon', 'Metalon Retangular 40x20 #20', 'Chapa #20 (0,9mm) · Barra 6m · Aço carbono', 'Aço Brasil', 62.90::numeric, 'barra', true,
      'metalon 40x20 20, metalon 20x40 chapa 20',
      'Economiza em relação à chapa #18 (1,2mm) sendo indicada para travessas leves e estruturas internas.',
      'ff-009', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Versão econômica'),
    ('ff-037', 'Metalon e Tubos', 'Metalon', 'Metalon Quadrado 40x40 #18', 'Chapa #18 (1,2mm) · Barra 6m · Aço carbono', 'Aço Brasil', 98.00::numeric, 'barra', true,
      'metalon 40x40, metalon 40x40 18, tubo quadrado 40x40',
      'Alta rigidez para colunas de pergolado, portões grandes, prateleiras industriais e coberturas leves.',
      'ff-038', 'sugerir_alternativa', 'ff-018,ff-019,ff-028', 'Barra inteira de 6m.', 'Uso estrutural leve'),
    ('ff-038', 'Metalon e Tubos', 'Metalon', 'Metalon Quadrado 40x40 #20', 'Chapa #20 (0,9mm) · Barra 6m · Aço carbono', 'Aço Brasil', 81.00::numeric, 'barra', true,
      'metalon 40x40 20, metalon 40x40 chapa 20',
      'Mais leve que a chapa #18 — indicada para painéis decorativos, quadros e bancadas leves.',
      'ff-037', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Versão econômica'),
    ('ff-039', 'Metalon e Tubos', 'Metalon', 'Metalon Retangular 50x30 #18', 'Chapa #18 (1,2mm) · Barra 6m · Aço carbono', 'Aço Brasil', 115.00::numeric, 'barra', true,
      'metalon 50x30, metalon 30x50, metalon 50x30 18, tubo 50x30',
      'A chapa #18 (1,2mm) é mais grossa e firme — ideal para quadro de portão basculante/correr e estrutura de cobertura.',
      'ff-040', 'sugerir_alternativa', 'ff-018,ff-019,ff-028', 'Barra inteira de 6m.', 'Padrão portão e cobertura'),
    ('ff-040', 'Metalon e Tubos', 'Metalon', 'Metalon Retangular 50x30 #20', 'Chapa #20 (0,9mm) · Barra 6m · Aço carbono', 'Aço Brasil', 92.00::numeric, 'barra', true,
      'metalon 50x30 20, metalon 30x50 chapa 20',
      'Mais leve e econômica que a #18 (0,9mm vs 1,2mm) — atende bem serviços leves e travamentos sem excesso de peso.',
      'ff-039', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Mais leve que a chapa 18'),
    ('ff-041', 'Metalon e Tubos', 'Metalon', 'Metalon Quadrado 50x50 #18', 'Chapa #18 (1,2mm) · Barra 6m · Aço carbono', 'Aço Brasil', 128.00::numeric, 'barra', true,
      'metalon 50x50, metalon 50x50 18, tubo quadrado 50x50',
      'Excelente resistência para pilares de toldos, garagens, portões grandes e estruturas metálicas.',
      'ff-042', 'sugerir_alternativa', 'ff-018,ff-019,ff-028', 'Barra inteira de 6m.', 'Alta rigidez'),
    ('ff-042', 'Metalon e Tubos', 'Metalon', 'Metalon Quadrado 50x50 #20', 'Chapa #20 (0,9mm) · Barra 6m · Aço carbono', 'Aço Brasil', 104.00::numeric, 'barra', true,
      'metalon 50x50 20, metalon 50x50 chapa 20',
      'Mais leve que a chapa #18; boa opção quando o foco é volume visual sem tanta carga estrutural.',
      'ff-041', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Versão econômica'),

    -- ==================== EXPANSÃO CHAPAS (ff-043..046) ====================
    ('ff-043', 'Chapas', 'Chapa Preta', 'Chapa Preta #14', '2,0mm · 1200x2000mm · Aço carbono', 'Usiminas', 385.00::numeric, 'chapa', true,
      'chapa 14, chapa preta 14, chapa 2mm, chapa grossa',
      'Mais pesada e resistente — indicada para carrocerias, bancadas industriais e peças de alto impacto.',
      'ff-044', 'sugerir_alternativa', 'ff-079,ff-080', 'Chapa inteira 1,2x2,0m; corte sob consulta.', 'Uso pesado'),
    ('ff-044', 'Chapas', 'Chapa Preta', 'Chapa Preta #16', '1,5mm · 1200x2000mm · Aço carbono', 'Usiminas', 310.00::numeric, 'chapa', true,
      'chapa 16, chapa preta 16, chapa 1.5mm',
      'Intermediária entre #14 e #18 — excelente firmeza para portões reforçados e dobrados.',
      'ff-006', 'sugerir_alternativa', 'ff-018,ff-019', 'Chapa inteira 1,2x2,0m; corte sob consulta.', 'Reforçada'),
    ('ff-045', 'Chapas', 'Chapa Galvanizada', 'Chapa Galvanizada #18', '1,2mm · 1200x2000mm · Zincada', 'CSN', 295.00::numeric, 'chapa', true,
      'chapa galvanizada 18, chapa galv 18, chapa zincada 18',
      'Proteção extra contra ferrugem para áreas externas, portões expostos à chuva e calhas pesadas.',
      'ff-046', 'sugerir_alternativa', 'ff-018,ff-074', 'Chapa inteira 1,2x2,0m.', 'Alta proteção anticorrosão'),
    ('ff-046', 'Chapas', 'Chapa Galvanizada', 'Chapa Galvanizada #20', '0,9mm · 1200x2000mm · Zincada', 'CSN', 242.00::numeric, 'chapa', true,
      'chapa galvanizada 20, chapa galv 20, chapa zincada 20, chapa calha',
      'Leve e resistente à corrosão — muito usada em rufos, calhas, dutos e fechamentos externos.',
      'ff-045', 'sugerir_alternativa', 'ff-018,ff-074', 'Chapa inteira 1,2x2,0m.', 'Fechamento externo'),

    -- ==================== TUBOS, FERRO CHATO E CANTONEIRAS (ff-047..052) ====================
    ('ff-047', 'Metalon e Tubos', 'Tubo Redondo Galvanizado', 'Tubo Redondo Galv. 1"', 'Parede fina · Barra 6m · Galvanizado', 'Tupy', 69.00::numeric, 'barra', true,
      'tubo redondo 1, cano galvanizado 1 polegada',
      'Indicado para corrimãos leves, cercas e suportes externos.',
      'ff-022', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Uso externo leve'),
    ('ff-048', 'Metalon e Tubos', 'Tubo Redondo Galvanizado', 'Tubo Redondo Galv. 1.1/2"', 'Parede fina · Barra 6m · Galvanizado', 'Tupy', 106.00::numeric, 'barra', true,
      'tubo redondo 1 1/2, cano galvanizado 1.5 polegada',
      'Boa pegada e rigidez para corrimãos públicos, postes leves e toldos.',
      'ff-049', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Corrimão e toldo'),
    ('ff-049', 'Metalon e Tubos', 'Tubo Redondo Galvanizado', 'Tubo Redondo Galv. 2"', 'Parede média · Barra 6m · Galvanizado', 'Tupy', 142.00::numeric, 'barra', true,
      'tubo redondo 2, cano galvanizado 2 polegadas, poste cerca',
      'Ideal para mourões de alambrado, colunas de toldo e estruturas externas robustas.',
      'ff-048', 'sugerir_alternativa', 'ff-079,ff-080', 'Barra inteira de 6m.', 'Mourão e estrutura'),
    ('ff-050', 'Metalon e Tubos', 'Ferro Chato', 'Ferro Chato 1" x 1/8"', '25,4x3,2mm · Barra 6m · Aço carbono', 'Gerdau', 44.00::numeric, 'barra', true,
      'ferro chato 1, barra chata 1 polegada',
      'Mais largo que o 3/4" para travamentos pesados, dobradiças artesanais e suportes.',
      'ff-021', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Reforço estrutural'),
    ('ff-051', 'Metalon e Tubos', 'Cantoneira Aço', 'Cantoneira Aço 3/4" x 1/8"', '19x3,2mm · Barra 6m · Aço carbono', 'Gerdau', 43.00::numeric, 'barra', true,
      'cantoneira ferro 3/4, cantoneira aco 3/4',
      'Ideal para molduras de grade, guias leves e suportes de prateleira.',
      'ff-052', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Serralheria geral'),
    ('ff-052', 'Metalon e Tubos', 'Cantoneira Aço', 'Cantoneira Aço 1" x 1/8"', '25,4x3,2mm · Barra 6m · Aço carbono', 'Gerdau', 58.00::numeric, 'barra', true,
      'cantoneira ferro 1, cantoneira aco 1 polegada, cantoneira trilho',
      'Muito usada como quadro de portão, suporte de carga e reforço de estrutura metálica.',
      'ff-051', 'sugerir_alternativa', 'ff-018,ff-019', 'Barra inteira de 6m.', 'Quadro e suporte'),

    -- ==================== EXPANSÃO FERRO ESTRUTURAL (ff-053..059) ====================
    ('ff-053', 'Ferro Estrutural', 'Coluna Armada 6m', 'Coluna Armada 9x15', '4F 10mm (3/8") · CA-50 · Barra 6m', 'Gerdau', 124.00::numeric, 'barra', true,
      'coluna 9x15, pilar 9x15, coluna armada 9x15 6m',
      'Um pouco mais robusta que a 9x14, indicada quando o projeto pede cobrimento ou largura extra.',
      'ff-001', 'sugerir_alternativa', 'ff-005,ff-058', 'Vendida em barra fechada de 6m.', 'Estrutural reforçada'),
    ('ff-054', 'Ferro Estrutural', 'Vergalhão', 'Vergalhão CA-60 4,2mm', 'Fio estribo · Barra 12m', 'ArcelorMittal', 12.90::numeric, 'barra', true,
      'vergalhao 4.2, ferro 4.2, estribo barra, ferro fino laje',
      'Utilizado principalmente para dobrar estribos e travamentos auxiliares de obra.',
      'ff-055', 'sugerir_alternativa', 'ff-005', 'Barra inteira de 12m.', 'Estribos'),
    ('ff-055', 'Ferro Estrutural', 'Vergalhão', 'Vergalhão CA-50 6,3mm', '1/4" · Barra 12m · Certificado NBR', 'ArcelorMittal', 24.50::numeric, 'barra', true,
      'vergalhao 6.3, ferro 1/4, barra 6.3mm',
      'Bom para pequenos cintamentos, amarrações de alvenaria e reforço de muros.',
      'ff-004', 'sugerir_alternativa', 'ff-005,ff-030', 'Barra inteira de 12m.', 'Alvenaria e cintas'),
    ('ff-056', 'Ferro Estrutural', 'Vergalhão', 'Vergalhão CA-50 12,5mm', '1/2" · Barra 12m · Certificado NBR', 'ArcelorMittal', 74.90::numeric, 'barra', true,
      'vergalhao 12.5, ferro 1/2, barra 1/2 polegada, ferro pesado',
      'Indicado para pilares principais, vigas de grande vão e fundações reforçadas.',
      'ff-003', 'sugerir_alternativa', 'ff-005,ff-030', 'Barra inteira de 12m.', 'Carga estrutural alta'),
    ('ff-057', 'Ferro Estrutural', 'Sapata Armada', 'Sapata Armada 50x50', 'Base 50x50cm · 4F 10mm · Pronta', 'Gerdau', 47.50::numeric, 'un', true,
      'sapata 50x50, radier sapata, fundacao pronta 50x50',
      'Pronta para concretagem de pilares residenciais em solo firme. Combine com coluna 9x14.',
      'ff-058', 'sugerir_alternativa', 'ff-001,ff-005', 'Unidade pronta para fundação.', 'Fundação padrão'),
    ('ff-058', 'Ferro Estrutural', 'Sapata Armada', 'Sapata Armada 60x60', 'Base 60x60cm · 4F 10mm · Pronta', 'Gerdau', 62.90::numeric, 'un', true,
      'sapata 60x60, fundacao 60x60',
      'Maior área de apoio para pilares com mais carga ou sobrados.',
      'ff-057', 'sugerir_alternativa', 'ff-053,ff-005', 'Unidade pronta para fundação.', 'Fundação reforçada'),
    ('ff-059', 'Ferro Estrutural', 'Treliça', 'Treliça H8', 'Altura 8cm · Barra 6m', 'Gerdau', 39.90::numeric, 'barra', true,
      'trelica h8, trelica laje, vigota trelica',
      'Base ideal para montagem de lajes treliçadas pré-moldadas e pequenos reforços de piso.',
      null, 'handoff_balcao', 'ff-005,ff-010', 'Barra inteira de 6m.', 'Lajes pré-moldadas'),

    -- ==================== EXPANSÃO ARAMES (ff-060..062) ====================
    ('ff-060', 'Telas e Arames', 'Arame Recozido', 'Arame Recozido BWG 18 Torcido', 'Fio duplo torcido · Rolo 1kg', 'Belgo', 18.90::numeric, 'kg', true,
      'arame torcido, arame recozido torcido, arame duplo 18',
      'Já vem torcido em fio duplo — acelera a amarração na obra e reduz a quebra na torção.',
      'ff-005', 'sugerir_alternativa', 'ff-003,ff-001', 'Vendido por rolo de 1kg.', 'Agilidade na obra'),
    ('ff-061', 'Telas e Arames', 'Arame Recozido', 'Arame Recozido BWG 16 Simples', 'Fio 1,65mm (mais grosso) · Rolo 1kg', 'Belgo', 17.50::numeric, 'kg', true,
      'arame recozido 16, arame 16, arame grosso obra',
      'Mais grosso que o BWG 18 — indicado para amarrações que exigem maior resistência mecânica.',
      'ff-005', 'sugerir_alternativa', 'ff-003', 'Vendido por rolo de 1kg.', 'Maior resistência'),
    ('ff-062', 'Telas e Arames', 'Arame Galvanizado', 'Arame Galvanizado BWG 16', 'Fio 1,65mm · Zincado · Rolo 1kg', 'Belgo', 26.50::numeric, 'kg', true,
      'arame galvanizado, arame zincado, arame cerca 16',
      'Não enferruja facilmente ao tempo — ideal para fixar telas, alambrados e áreas externas.',
      'ff-061', 'sugerir_alternativa', 'ff-011,ff-024', 'Vendido por rolo de 1kg.', 'Fixação de telas'),

    -- ==================== EXPANSÃO ALUMÍNIO & SERRALHERIA (ff-063..065) ====================
    ('ff-063', 'Alumínio e Serralheria', 'Lambril', 'Lambril Galvanizado', 'Chapa 2000x1000mm · Ondulado p/ portão', 'CSN', 86.50::numeric, 'chapa', true,
      'lambril, lambril galvanizado, chapa portao lambril',
      'Muito usado para fechamento de portões basculantes e de correr com excelente custo-benefício.',
      'ff-012', 'sugerir_alternativa', 'ff-009,ff-014,ff-015', 'Chapa 2,0x1,0m.', 'Fechamento de portão'),
    ('ff-064', 'Alumínio e Serralheria', 'Perfil Batedor', 'Perfil Batedor U 3/4" Galv.', 'Barra 6m · Galvanizado', 'Aço Brasil', 29.40::numeric, 'barra', true,
      'perfil batedor, batedor portao, guia u 3/4',
      'Serve como guia/encosto lateral para portões de correr e portas metálicas.',
      null, 'informar_indisponivel', 'ff-026,ff-014', 'Barra inteira de 6m.', 'Guia de portão'),
    ('ff-065', 'Alumínio e Serralheria', 'Roldana', 'Roldana Simples 2.1/2"', 'Rolamento aço · Com suporte', 'Udinese', 25.60::numeric, 'un', true,
      'roldana simples, roldana 2 1/2, roldana portao correr',
      'Opção econômica para portões residenciais leves e médios em trilho cantoneira ou redondo.',
      'ff-026', 'sugerir_alternativa', 'ff-064,ff-015', 'Vendida por unidade.', 'Portão leve/médio'),

    -- ==================== EXPANSÃO CADEADOS (ff-066..069) ====================
    ('ff-066', 'Cadeados', 'Cadeado Latão', 'Cadeado Latão 25mm', 'Corpo latão maciço · 2 chaves', 'Papaiz', 18.00::numeric, 'un', true,
      'cadeado 25, cadeado 25mm, cadeado pequeno armario',
      'Ideal para armários, caixas de correio, malas e trancas internas leves.',
      'ff-067', 'sugerir_alternativa', null, 'Acompanha 2 chaves padrão.', 'Uso interno leve'),
    ('ff-067', 'Cadeados', 'Cadeado Latão', 'Cadeado Latão 35mm', 'Corpo latão maciço · 2 chaves', 'Papaiz', 26.00::numeric, 'un', true,
      'cadeado 35, cadeado 35mm, cadeado medio',
      'Substituto mais próximo do 30mm (em falta) — bom para portões internos, portinholas e depósitos.',
      'ff-016', 'sugerir_alternativa', 'ff-078', 'Acompanha 2 chaves padrão.', 'Alternativa direta ao 30mm'),
    ('ff-068', 'Cadeados', 'Cadeado Latão', 'Cadeado Latão 45mm', 'Corpo latão maciço · Haste reforçada · 2 chaves', 'Pado', 39.90::numeric, 'un', true,
      'cadeado 45, cadeado 45mm, cadeado portao externo',
      'Haste mais grossa que o 40mm — ótima opção para portões externos e uso comercial diário.',
      'ff-069', 'sugerir_alternativa', 'ff-078,ff-073', 'Acompanha 2 chaves padrão.', 'Recomendado p/ portão'),
    ('ff-069', 'Cadeados', 'Cadeado Latão', 'Cadeado Latão 50mm', 'Corpo latão maciço · Alta segurança · 2 chaves', 'Pado', 48.00::numeric, 'un', true,
      'cadeado 50, cadeado 50mm, cadeado grande, cadeado reforçado',
      'O mais robusto da linha: indicado para portões de rua, galpões, garagens e áreas externas expostas.',
      'ff-068', 'sugerir_alternativa', 'ff-078,ff-073', 'Acompanha 2 chaves padrão.', 'Alta resistência externa'),

    -- ==================== EXPANSÃO FECHADURAS (ff-070..073) ====================
    ('ff-070', 'Fechaduras', 'Fechadura Portão', 'Fechadura Sobrepor p/ Portão de Abrir', 'Aço reforçado · Chave simples · 2 chaves', 'Stam', 92.00::numeric, 'un', true,
      'fechadura portao abrir, fechadura sobrepor portao, fechadura portao social',
      'Instalação rápida parafusada no portão de abrir/pivotante, ideal para portão social de rua.',
      'ff-071', 'sugerir_alternativa', 'ff-073,ff-077', 'Confirmar lado de abertura (direita ou esquerda) no fechamento.', 'Portão social'),
    ('ff-071', 'Fechaduras', 'Fechadura Portão', 'Fechadura Rolete p/ Portão Pivotante', 'De embutir · Trinco rolete · Aço inox', 'Pado', 98.00::numeric, 'un', true,
      'fechadura rolete, fechadura pivotante, fechadura porta pivotante',
      'Perfeita para portões e portas pivotantes com puxador externo — fecha suavemente sem maçaneta.',
      'ff-070', 'sugerir_alternativa', 'ff-073', 'Indicada para portas/portões com puxador fixo.', 'Linha pivotante'),
    ('ff-072', 'Fechaduras', 'Fechadura Porta', 'Fechadura Externa com Maçaneta', 'Máquina 40mm · Acabamento inox · 2 chaves', 'Stam', 68.00::numeric, 'un', true,
      'fechadura externa, fechadura macaneta, fechadura porta entrada',
      'Conjunto completo para portas externas de madeira ou metal leve.',
      'ff-070', 'sugerir_alternativa', 'ff-027', 'Confirmar se a porta é de abrir ou de correr.', 'Porta externa padrão'),
    ('ff-073', 'Fechaduras', 'Trava de Segurança', 'Trava Tetra Auxiliar Reforçada', 'Sobrepor/embutir · 4 chaves tetra', 'Stam', 54.00::numeric, 'un', true,
      'trava tetra, fechadura auxiliar tetra, tetra portao',
      'Excelente reforço extra para portões de garagem e portas externas, dificultando arrombamentos.',
      null, 'informar_indisponivel', 'ff-014,ff-015,ff-070', 'Acompanha 4 chaves tetra.', 'Segurança adicional'),

    -- ==================== REBITES, DOBRADIÇAS, FERROLHO & SOLDAGEM (ff-074..080) ====================
    ('ff-074', 'Ferragens', 'Rebite', 'Rebite de Repuxo Alumínio 3,2x10mm', 'Pacote com 100 unidades · Tipo pop', 'Vonder', 16.00::numeric, 'pacote', true,
      'rebite 3.2, arrebite 3.2, rebite pop 3.2x10, pacote rebite pequeno',
      'O mais comum para chapas finas, alumínio lambrado, rufos e calhas.',
      'ff-075', 'sugerir_alternativa', 'ff-013,ff-025', 'Vendido SOMENTE em pacote fechado com 100 unidades (não vendemos avulso).', 'Pacote 100 un.'),
    ('ff-075', 'Ferragens', 'Rebite', 'Rebite de Repuxo Alumínio 4,0x12mm', 'Pacote com 100 unidades · Tipo pop', 'Vonder', 22.00::numeric, 'pacote', true,
      'rebite 4.0, arrebite 4mm, rebite pop 4x12, pacote rebite medio',
      'Mais largo e firme que o 3,2mm — indicado para chapas mais espessas e fixações de portão.',
      'ff-074', 'sugerir_alternativa', 'ff-012,ff-063', 'Vendido SOMENTE em pacote fechado com 100 unidades (não vendemos avulso).', 'Pacote 100 un.'),
    ('ff-076', 'Ferragens', 'Dobradiça', 'Dobradiça p/ Porta 3" Galvanizada', 'Unidade avulsa · Pino fixo', 'Silvana', 7.90::numeric, 'un', true,
      'dobradica 3, dobradica porta simples, dobradica galvanizada 3 polegadas',
      'Econômica e resistente à ferrugem para portas leves de madeira ou metal.',
      'ff-027', 'sugerir_alternativa', 'ff-072', 'Recomendado usar 3 unidades por folha de porta.', 'Porta leve'),
    ('ff-077', 'Ferragens', 'Dobradiça', 'Gonzo Soldável p/ Portão 1/2"', 'Par · Aço carbono reforçado', 'Silvana', 18.50::numeric, 'par', true,
      'gonzo, dobradica soldavel, dobradica portao pesado, gonzo 1/2',
      'Ideal para soldar em portões de abrir metálicos pesados com alta durabilidade.',
      'ff-027', 'sugerir_alternativa', 'ff-019,ff-018', 'Vendido em par (2 gonzos).', 'Portão soldado'),
    ('ff-078', 'Ferragens', 'Ferrolho', 'Ferrolho Chato 15cm Galvanizado', 'Porta-cadeado · Aço zincado', 'Silvana', 14.90::numeric, 'un', true,
      'ferrolho, ferrolho 15cm, trinco cadeado, ferrolho portao',
      'Combina perfeitamente com cadeados de 35mm, 40mm ou 45mm em portões e depósitos.',
      null, 'informar_indisponivel', 'ff-016,ff-068', 'Acompanha base de encosto.', 'Uso com cadeado'),
    ('ff-079', 'Solda e Corte', 'Disco de Corte', 'Disco de Corte Inox/Ferro 7"', '180x1,6mm · Furo 22,2mm', 'Norton', 12.50::numeric, 'un', true,
      'disco corte 7, disco grande corte, disco 180mm',
      'Maior alcance de corte para tubos grossos, vigas, chapas #14/#16 e vergalhões pesados.',
      'ff-018', 'sugerir_alternativa', 'ff-028,ff-080', 'Uso em esmerilhadeira/lixadeira de 7".', 'Corte pesado'),
    ('ff-080', 'Solda e Corte', 'Eletrodo', 'Eletrodo E6013 3,25mm', 'Lata/caixa 1kg · Chapas e estruturas grossas', 'ESAB', 26.50::numeric, 'kg', true,
      'eletrodo 3.25, eletrodo grosso, solda chapa grossa',
      'Indicado para soldas mais pesadas em chapas #14/#16, cantoneiras grossas e tubos maiores.',
      'ff-019', 'sugerir_alternativa', 'ff-079,ff-028', 'Embalagem de 1kg.', 'Solda pesada')
) as v(
  id, categoria, familia, nome, especificacao, marca, preco, unidade, ativo,
  sinonimos, aplicacao_dica, alternativa_sku, politica_falta, complementares_skus, regras_venda, obs
)
on conflict (loja_id, id) do update set
  categoria = excluded.categoria,
  familia = excluded.familia,
  nome = excluded.nome,
  especificacao = excluded.especificacao,
  marca = excluded.marca,
  preco = excluded.preco,
  unidade = excluded.unidade,
  fonte = excluded.fonte,
  ativo = excluded.ativo,
  sinonimos = excluded.sinonimos,
  aplicacao_dica = excluded.aplicacao_dica,
  alternativa_sku = excluded.alternativa_sku,
  politica_falta = excluded.politica_falta,
  complementares_skus = excluded.complementares_skus,
  regras_venda = excluded.regras_venda,
  obs = excluded.obs,
  updated_at = now();
