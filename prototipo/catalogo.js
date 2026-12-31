'use strict';
/*
 * Catálogo de EXEMPLO da Loja Modelo 1 (OrçaMetal).
 * Os preços marcados como "print" foram tirados de orçamentos reais enviados pelo WhatsApp.
 * Os marcados como "estimado" são apenas para a demonstração e DEVEM ser trocados
 * pela tabela oficial exportada do Sistema Horus.
 *
 * Peças armadas: preço por metro × comprimento (regra descoberta nos orçamentos reais).
 * Padrão da casa: 4 ferros de 10 mm (3/8") + estribo 4,2 mm.
 */
const CATALOGO_PADRAO = [
  // ---------- Colunas (preço por metro) ----------
  { id: 'col-9x14-25', cat: 'coluna', secao: '9x14', bitola: 10, esp: 25, precoMetro: 18.566, unidade: 'm', fonte: 'print', obs: 'Orçamento JC 287306 (18/12/2026): 14 × R$ 59,41' },
  { id: 'col-9x14-20', cat: 'coluna', secao: '9x14', bitola: 10, esp: 20, precoMetro: 19.85, unidade: 'm', fonte: 'estimado' },
  { id: 'col-9x15-25', cat: 'coluna', secao: '9x15', bitola: 10, esp: 25, precoMetro: 18.904, unidade: 'm', fonte: 'estimado', obs: 'Referência de mercado (mai/2025)' },
  { id: 'col-9x15-20', cat: 'coluna', secao: '9x15', bitola: 10, esp: 20, precoMetro: 20.15, unidade: 'm', fonte: 'estimado' },

  // ---------- Baldrames / vigas (preço por metro) ----------
  { id: 'bal-10x20-25', cat: 'baldrame', secao: '10x20', bitola: 10, esp: 25, precoMetro: 17.7348, unidade: 'm', fonte: 'print', obs: 'Orçamento JC 224283 (02/07/2025): 50 m = R$ 886,74' },
  { id: 'bal-10x20-20', cat: 'baldrame', secao: '10x20', bitola: 10, esp: 20, precoMetro: 18.95, unidade: 'm', fonte: 'estimado' },

  // ---------- Sapatas (preço por unidade) ----------
  { id: 'sap-50x50', cat: 'sapata', secao: '50x50', preco: 47.51, unidade: 'un', fonte: 'print', obs: 'Orçamento JC 207819 (fev/2025), leitura aproximada' },
  { id: 'sap-60x60', cat: 'sapata', secao: '60x60', preco: 62.9, unidade: 'un', fonte: 'estimado' },

  // ---------- Vergalhão em barra de 12 m ----------
  { id: 'bar-4.2', cat: 'barra', bitola: 4.2, nome: 'Vergalhão CA-60 4,2 mm (barra 12 m)', preco: 12.9, unidade: 'barra', fonte: 'estimado' },
  { id: 'bar-8', cat: 'barra', bitola: 8, nome: 'Vergalhão CA-50 8 mm 5/16" (barra 12 m)', preco: 32.9, unidade: 'barra', fonte: 'estimado' },
  { id: 'bar-10', cat: 'barra', bitola: 10, nome: 'Vergalhão CA-50 10 mm 3/8" (barra 12 m)', preco: 48.9, unidade: 'barra', fonte: 'estimado' },
  { id: 'bar-12.5', cat: 'barra', bitola: 12.5, nome: 'Vergalhão CA-50 12,5 mm 1/2" (barra 12 m)', preco: 74.9, unidade: 'barra', fonte: 'estimado' },

  // ---------- Arame ----------
  { id: 'arame', cat: 'arame', nome: 'Arame recozido torcido', preco: 13.9, unidade: 'kg', fonte: 'estimado' },

  // ---------- Serralheria (preços de um orçamento JC de 2023, só para exemplo) ----------
  { id: 'div-lambril', cat: 'diverso', nome: 'Lambril galvanizado 2000 × 1000', re: 'lambri\\w*', preco: 86.25, unidade: 'un', fonte: 'print', obs: 'Orçamento JC 120645 (2023)' },
  { id: 'div-tubo-50x30', cat: 'diverso', nome: 'Tubo retangular galv. 50 × 30 (6 m)', re: 'tubos?\\s*(?:ret\\w*\\s*)?(?:galv\\w*\\s*)?50\\s*x\\s*30|metalons?\\s*50\\s*x\\s*30', preco: 93.67, unidade: 'barra', fonte: 'print', obs: 'Orçamento JC 120645 (2023)' },
  { id: 'div-tubo-80x80', cat: 'diverso', nome: 'Tubo quadrado galv. 80 × 80 (3 m)', re: 'tubos?\\s*(?:quad\\w*\\s*)?(?:galv\\w*\\s*)?80\\s*x\\s*80|metalons?\\s*80\\s*x\\s*80', preco: 98.0, unidade: 'barra', fonte: 'print', obs: 'Orçamento JC 120645 (2023)' },
  { id: 'div-metalon-30x20', cat: 'diverso', nome: 'Metalon 30 × 20 (6 m)', re: '(?:metalons?|tubos?)\\s*(?:30\\s*x\\s*20|20\\s*x\\s*30)', preco: 45.9, unidade: 'barra', fonte: 'estimado' },
  { id: 'div-metalon-20x20', cat: 'diverso', nome: 'Metalon 20 × 20 (6 m)', re: '(?:metalons?|tubos?)\\s*20\\s*x\\s*20', preco: 36.9, unidade: 'barra', fonte: 'estimado' },
  { id: 'div-cantoneira', cat: 'diverso', nome: 'Cantoneira 1" × 1/8" (6 m)', re: 'cantoneiras?', preco: 57.41, unidade: 'barra', fonte: 'print', obs: 'Orçamento JC 120645 (2023)' },
  { id: 'div-roldana', cat: 'diverso', nome: 'Roldana rolamento 2 1/2"', re: 'roldanas?', preco: 25.6, unidade: 'un', fonte: 'print', obs: 'Orçamento JC 120645 (2023)' },
  { id: 'div-fechadura', cat: 'diverso', nome: 'Fechadura Stam 940', re: 'fechaduras?', preco: 45.2, unidade: 'un', fonte: 'print', obs: 'Orçamento JC 120645 (2023)' },
  { id: 'div-batedor', cat: 'diverso', nome: 'Perfil batedor U 3/4 galvanizado', re: '(?:perfil\\s*)?batedor\\w*', preco: 29.4, unidade: 'barra', fonte: 'print', obs: 'Orçamento JC 120645 (2023)' },
  { id: 'div-trelica', cat: 'diverso', nome: 'Treliça H8 (6 m)', re: 'trelicas?', preco: 39.9, unidade: 'barra', fonte: 'estimado' }
];

const CONFIG_PADRAO = {
  loja: 'Loja Modelo 1',
  proximaEntrega: '06/01',
  descontoVista: 3,
  validadeDias: 5,
  parcelamento: 'Cartão em até 3x sem juros (a confirmar com a loja)',
  horario: 'Seg a sex, 8h às 17h · Sáb, 8h às 12h (a confirmar)',
  espPadrao: 25,
  copiloto: false
};

// Orçamentos históricos (dos prints) para o painel não abrir vazio na demonstração.
const HISTORICO_EXEMPLO = [
  { numero: 207818, cliente: 'Cliente balcão (exemplo)', quando: '24/02/2025 08:46', resumo: 'Sapatas, colunas 9x15 e baldrame', total: 5078.34, status: 'Fechado', tempoResposta: 24 * 60, historico: true },
  { numero: 209528, cliente: 'Cliente balcão (exemplo)', quando: '08/03/2025 10:01', resumo: '15 sapatas 50x50 + 15 colunas 9x15', total: 1585.05, status: 'Fechado', tempoResposta: 6 * 60, historico: true },
  { numero: 224283, cliente: 'Cliente balcão (exemplo)', quando: '02/07/2025 08:16', resumo: '50 m de baldrame 10x20', total: 886.74, status: 'Perdido', tempoResposta: 14 * 60, historico: true },
  { numero: 287306, cliente: 'Cliente balcão (exemplo)', quando: '18/12/2026 11:45', resumo: '14 colunas 9x14 de 3,20 m', total: 831.74, status: 'Enviado', tempoResposta: 10 * 60, historico: true }
];
