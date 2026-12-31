'use strict';
/*
 * Catálogo 100% FICTÍCIO para demonstração local (Ferragens Exemplo).
 * Em produção, o catálogo real de cada loja vem EXCLUSIVAMENTE da API
 * autenticada (/api/painel) — nenhum preço ou dado de cliente fica público.
 */
const CATALOGO_PADRAO = [
  // ---------- Colunas (valores ilustrativos por metro) ----------
  { id: 'col-9x14-25', cat: 'coluna', secao: '9x14', bitola: 10, esp: 25, precoMetro: 20.0, unidade: 'm', fonte: 'exemplo' },
  { id: 'col-9x14-20', cat: 'coluna', secao: '9x14', bitola: 10, esp: 20, precoMetro: 22.0, unidade: 'm', fonte: 'exemplo' },
  { id: 'col-9x15-25', cat: 'coluna', secao: '9x15', bitola: 10, esp: 25, precoMetro: 21.0, unidade: 'm', fonte: 'exemplo' },
  { id: 'col-9x15-20', cat: 'coluna', secao: '9x15', bitola: 10, esp: 20, precoMetro: 23.0, unidade: 'm', fonte: 'exemplo' },

  // ---------- Baldrames / vigas (valores ilustrativos por metro) ----------
  { id: 'bal-10x20-25', cat: 'baldrame', secao: '10x20', bitola: 10, esp: 25, precoMetro: 19.0, unidade: 'm', fonte: 'exemplo' },
  { id: 'bal-10x20-20', cat: 'baldrame', secao: '10x20', bitola: 10, esp: 20, precoMetro: 21.0, unidade: 'm', fonte: 'exemplo' },

  // ---------- Sapatas (valores ilustrativos por unidade) ----------
  { id: 'sap-50x50', cat: 'sapata', secao: '50x50', preco: 50.0, unidade: 'un', fonte: 'exemplo' },
  { id: 'sap-60x60', cat: 'sapata', secao: '60x60', preco: 65.0, unidade: 'un', fonte: 'exemplo' },

  // ---------- Vergalhão em barra de 12 m ----------
  { id: 'bar-4.2', cat: 'barra', bitola: 4.2, nome: 'Vergalhão CA-60 4,2 mm (barra 12 m)', preco: 14.0, unidade: 'barra', fonte: 'exemplo' },
  { id: 'bar-8', cat: 'barra', bitola: 8, nome: 'Vergalhão CA-50 8 mm 5/16" (barra 12 m)', preco: 35.0, unidade: 'barra', fonte: 'exemplo' },
  { id: 'bar-10', cat: 'barra', bitola: 10, nome: 'Vergalhão CA-50 10 mm 3/8" (barra 12 m)', preco: 50.0, unidade: 'barra', fonte: 'exemplo' },
  { id: 'bar-12.5', cat: 'barra', bitola: 12.5, nome: 'Vergalhão CA-50 12,5 mm 1/2" (barra 12 m)', preco: 75.0, unidade: 'barra', fonte: 'exemplo' },

  // ---------- Arame ----------
  { id: 'arame', cat: 'arame', nome: 'Arame recozido (kg)', preco: 15.0, unidade: 'kg', fonte: 'exemplo' },

  // ---------- Serralheria (valores ilustrativos) ----------
  { id: 'div-lambril', cat: 'diverso', nome: 'Lambril galvanizado 2000 × 1000', re: 'lambri\\w*', preco: 90.0, unidade: 'un', fonte: 'exemplo' },
  { id: 'div-tubo-50x30', cat: 'diverso', nome: 'Tubo retangular galv. 50 × 30 (6 m)', re: 'tubos?\\s*(?:ret\\w*\\s*)?(?:galv\\w*\\s*)?50\\s*x\\s*30|metalons?\\s*50\\s*x\\s*30', preco: 95.0, unidade: 'barra', fonte: 'exemplo' },
  { id: 'div-tubo-80x80', cat: 'diverso', nome: 'Tubo quadrado galv. 80 × 80 (3 m)', re: 'tubos?\\s*(?:quad\\w*\\s*)?(?:galv\\w*\\s*)?80\\s*x\\s*80|metalons?\\s*80\\s*x\\s*80', preco: 100.0, unidade: 'barra', fonte: 'exemplo' },
  { id: 'div-metalon-30x20', cat: 'diverso', nome: 'Metalon 30 × 20 (6 m)', re: '(?:metalons?|tubos?)\\s*(?:30\\s*x\\s*20|20\\s*x\\s*30)', preco: 48.0, unidade: 'barra', fonte: 'exemplo' },
  { id: 'div-metalon-20x20', cat: 'diverso', nome: 'Metalon 20 × 20 (6 m)', re: '(?:metalons?|tubos?)\\s*20\\s*x\\s*20', preco: 38.0, unidade: 'barra', fonte: 'exemplo' },
  { id: 'div-cantoneira', cat: 'diverso', nome: 'Cantoneira 1" × 1/8" (6 m)', re: 'cantoneiras?', preco: 58.0, unidade: 'barra', fonte: 'exemplo' },
  { id: 'div-roldana', cat: 'diverso', nome: 'Roldana rolamento 2 1/2"', re: 'roldanas?', preco: 26.0, unidade: 'un', fonte: 'exemplo' },
  { id: 'div-fechadura', cat: 'diverso', nome: 'Fechadura para portão (exemplo)', re: 'fechaduras?', preco: 55.0, unidade: 'un', fonte: 'exemplo' },
  { id: 'div-batedor', cat: 'diverso', nome: 'Perfil batedor U 3/4 galvanizado', re: '(?:perfil\\s*)?batedor\\w*', preco: 30.0, unidade: 'barra', fonte: 'exemplo' },
  { id: 'div-trelica', cat: 'diverso', nome: 'Treliça H8 (6 m)', re: 'trelicas?', preco: 42.0, unidade: 'barra', fonte: 'exemplo' }
];

const CONFIG_PADRAO = {
  loja: 'Ferragens Exemplo',
  proximaEntrega: 'Em até 2 dias úteis',
  descontoVista: 3,
  validadeDias: 5,
  parcelamento: 'Cartão em até 3x sem juros (exemplo)',
  horario: 'Seg a sex, 8h às 17h · Sáb, 8h às 12h',
  espPadrao: 25,
  copiloto: false
};

// Orçamentos 100% fictícios para demonstração offline.
const HISTORICO_EXEMPLO = [
  { numero: 1001, cliente: 'Cliente Exemplo A', quando: '10/01/2026 09:00', resumo: 'Sapatas, colunas e baldrame (exemplo)', total: 2450.0, status: 'Fechado', tempoResposta: 18 * 60, historico: true },
  { numero: 1002, cliente: 'Cliente Exemplo B', quando: '12/01/2026 10:30', resumo: '10 sapatas 50x50 + 10 colunas (exemplo)', total: 1120.0, status: 'Fechado', tempoResposta: 6 * 60, historico: true },
  { numero: 1003, cliente: 'Cliente Exemplo C', quando: '14/01/2026 14:15', resumo: '30 m de baldrame 10x20 (exemplo)', total: 570.0, status: 'Perdido', tempoResposta: 12 * 60, historico: true },
  { numero: 1004, cliente: 'Cliente Exemplo D', quando: '16/01/2026 11:45', resumo: '8 colunas 9x14 de 3,00 m (exemplo)', total: 480.0, status: 'Enviado', tempoResposta: 8 * 60, historico: true }
];
