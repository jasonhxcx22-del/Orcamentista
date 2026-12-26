-- ==============================================================================
-- Migration 003 — Catálogo de Teste FerroFlow (30 SKUs: FF-001 a FF-030)
-- Carrega os 30 SKUs de teste na loja ferro-aco-jc (idempotente).
-- Inclui:
--   - FF-017 (Cadeado Latão 30mm) ativo=false -> testar sugestão alternativa (FF-016 40mm)
--   - FF-029 (Dobradiça de Pressão p/ Portão) ativo=false -> testar handoff balcão
-- ==============================================================================

with loja as (
  select id from public.lojas where slug = 'ferro-aco-jc' limit 1
)
insert into public.produtos (
  loja_id, id, cat, nome, regex_apelidos, preco, unidade, fonte, obs, ativo
)
select
  loja.id, v.id, 'diverso', v.nome, v.regex_apelidos, v.preco, v.unidade, 'editado', v.obs, v.ativo
from loja
cross join (
  values
    ('ff-001', 'Coluna Armada 9x14 · 4F 10mm - barra 6m (CA-50)', 'colunas?\s*(?:armadas?\s*)?9\s*x\s*14.*6\s*m|ff-?001', 118.00::numeric, 'barra', 'Padrão estrutural', true),
    ('ff-002', 'Coluna Armada 7x14 · 4F 8mm - barra 6m (CA-50)', 'colunas?\s*(?:armadas?\s*)?7\s*x\s*14|ff-?002', 89.00::numeric, 'barra', 'Pronta entrega', true),
    ('ff-003', 'Vergalhão CA-50 10mm · Barra 12m (3/8")', 'vergalh\w*.*10\s*mm|vergalh\w*.*3/8|ff-?003', 54.90::numeric, 'barra', 'Certificado NBR', true),
    ('ff-004', 'Vergalhão CA-50 8mm · Barra 12m (5/16")', 'vergalh\w*.*8\s*mm|vergalh\w*.*5/16|ff-?004', 38.50::numeric, 'barra', 'Certificado NBR', true),
    ('ff-005', 'Arame Recozido BWG 18 · Rolo 1kg', 'arame\s*(?:recozido\s*)?(?:bwg\s*18)?|ff-?005', 16.50::numeric, 'kg', 'Amarrações de obra', true),
    ('ff-006', 'Chapa Preta #18 · 1.2mm - 1200x2000mm (chapa)', 'chapas?\s*(?:preta\s*)?(?:#|chapa\s*|n\s*)?18|ff-?006', 245.00::numeric, 'un', 'Corte e dobra sob consulta', true),
    ('ff-007', 'Chapa Preta #20 · 0.9mm - 1200x2000mm (chapa)', 'chapas?\s*(?:preta\s*)?(?:#|chapa\s*|n\s*)?20|ff-?007', 198.00::numeric, 'un', 'Mais leve que a chapa 18', true),
    ('ff-008', 'Metalon Quadrado 20x20 · #18 (1.2mm) - barra 6m', 'metalons?\s*(?:quad\w*\s*)?20\s*x\s*20|ff-?008', 49.90::numeric, 'barra', 'Aço carbono', true),
    ('ff-009', 'Metalon Retangular 40x20 · #18 (1.2mm) - barra 6m', 'metalons?\s*(?:ret\w*\s*)?(?:40\s*x\s*20|20\s*x\s*40)|ff-?009', 76.00::numeric, 'barra', 'Ideal para portão e grade', true),
    ('ff-010', 'Tela Soldada Pop Q-92 · Painel 2x3m malha 15x15 (4.2mm)', 'telas?\s*(?:soldadas?\s*)?(?:pop\s*)?q-?92|malha\s*pop|ff-?010', 112.00::numeric, 'un', 'Piso e laje', true),
    ('ff-011', 'Tela Alambrado Galvanizada · Malha 2" fio 12 - rolo 1.5x25m', '(?:tela\s*)?alambrado\w*|ff-?011', 465.00::numeric, 'un', 'Cercamento', true),
    ('ff-012', 'Perfil de Alumínio Lambrado · Branco/Preto - barra 6m', 'perfil\s*(?:de\s*)?aluminio\s*lambrado|aluminio\s*lambrado|ff-?012', 142.00::numeric, 'barra', 'Linha portão e serralheria', true),
    ('ff-013', 'Perfil U Alumínio 1/2" · Natural fosco - barra 6m', 'perfil\s*u\s*(?:de\s*)?aluminio|ff-?013', 48.00::numeric, 'barra', 'Acabamento', true),
    ('ff-014', 'Fechadura Bico de Papagaio · De embutir p/ porta de correr', 'fechaduras?\s*(?:bico\s*(?:de\s*)?papagaio\s*)?.*embutir|ff-?014', 78.00::numeric, 'un', 'Acompanha 2 chaves', true),
    ('ff-015', 'Fechadura Bico de Papagaio · De sobrepor p/ portão/correr', 'fechaduras?\s*(?:bico\s*(?:de\s*)?papagaio\s*)?.*sobrepor|ff-?015', 84.00::numeric, 'un', 'Aço reforçado', true),
    ('ff-016', 'Cadeado Latão 40mm · Segredo padrão - 2 chaves', 'cadeados?\s*(?:latao\s*)?40\s*mm|ff-?016', 34.90::numeric, 'un', 'Em estoque', true),
    ('ff-017', 'Cadeado Latão 30mm · Segredo padrão - 2 chaves', 'cadeados?\s*(?:latao\s*)?30\s*mm|ff-?017', 22.90::numeric, 'un', 'Sem estoque - testar sugestão alternativa (40mm)', false),
    ('ff-018', 'Disco de Corte Inox/Ferro 4.1/2" · 115x1.0mm', 'discos?\s*(?:de\s*)?corte|ff-?018', 5.50::numeric, 'un', 'Uso esmerilhadeira', true),
    ('ff-019', 'Eletrodo E6013 2.5mm · Lata 1kg', 'eletrodos?\s*(?:e?6013)?|ff-?019', 24.00::numeric, 'kg', 'Solda serralheria', true),
    ('ff-020', 'Taxa de Entrega Local · Guarulhos (raio até 10km)', 'taxa\s*(?:de\s*)?entrega|frete\s*local|ff-?020', 45.00::numeric, 'un', 'Retirada no balcão grátis', true),
    ('ff-021', 'Ferro Chato 3/4" x 1/8" · Barra 6m - aço carbono', 'ferro\s*chato|ff-?021', 32.00::numeric, 'barra', 'Reforço e travamento', true),
    ('ff-022', 'Tubo Redondo Galvanizado 1.1/4" · Schedule/parede fina - barra 6m', 'tubos?\s*redondos?\s*(?:galv\w*)?|ff-?022', 88.00::numeric, 'barra', 'Corrimão e estruturas', true),
    ('ff-023', 'Arame Farpado 250m · Fio 16 - carga média (rolo)', 'arame\s*farpado|ff-?023', 169.00::numeric, 'un', 'Divisa de terreno', true),
    ('ff-024', 'Tela Hexagonal Pintada Verde · Malha 1" - rolo 1.0x50m', 'tela\s*hexagonal|ff-?024', 215.00::numeric, 'un', 'Viveiros e proteção', true),
    ('ff-025', 'Cantoneira Alumínio Abas Iguais 1" · Natural fosco - barra 6m', 'cantoneira\s*(?:de\s*)?aluminio|ff-?025', 44.00::numeric, 'barra', 'Cantos e arremates', true),
    ('ff-026', 'Roldana Dupla p/ Porta de Correr · Rolamento blindado (par)', 'roldana\s*dupla|ff-?026', 29.90::numeric, 'un', 'Linha esquadria', true),
    ('ff-027', 'Dobradiça Reforçada 3.1/2" c/ Pino · Cartela 3 un. latonada (conjunto)', 'dobradicas?\s*reforcad\w*|dobradicas?\s*3\.?1/?2|ff-?027', 27.50::numeric, 'un', 'Portas de madeira/metal', true),
    ('ff-028', 'Disco de Desbaste 7" · 180x6.0mm - aço carbono', 'discos?\s*(?:de\s*)?desbaste|ff-?028', 16.90::numeric, 'un', 'Acabamento de solda', true),
    ('ff-029', 'Dobradiça de Pressão p/ Portão · Soldável (par)', 'dobradicas?\s*(?:de\s*)?pressao|ff-?029', 19.50::numeric, 'un', 'Sem estoque - testar handoff balcão', false),
    ('ff-030', 'Corte de Barra sob Medida · Serviço por corte - até 3 cortes', 'corte\s*(?:de\s*)?barra|servico\s*(?:de\s*)?corte|ff-?030', 15.00::numeric, 'un', 'Aplicável a vergalhões e perfis', true)
) as v(id, nome, regex_apelidos, preco, unidade, obs, ativo)
on conflict (loja_id, id) do update set
  nome = excluded.nome,
  regex_apelidos = excluded.regex_apelidos,
  preco = excluded.preco,
  unidade = excluded.unidade,
  obs = excluded.obs,
  ativo = excluded.ativo,
  updated_at = now();

-- Alinha preços dos itens base correspondentes
with loja as (
  select id from public.lojas where slug = 'ferro-aco-jc' limit 1
)
update public.produtos p
set preco = v.preco, fonte = 'editado', updated_at = now()
from loja
join (
  values
    ('bar-10', 54.90::numeric),
    ('bar-8', 38.50::numeric),
    ('arame', 16.50::numeric)
) as v(id, preco) on true
where p.loja_id = loja.id and p.id = v.id;
