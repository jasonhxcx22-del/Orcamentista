'use strict';
/*
 * OrçaMetal — Testes automatizados de intenções do robô (motor.js + bot.js).
 * Executar com: node tests/robo-intencoes.test.js
 */
const assert = require('assert');
const Motor = require('../prototipo/motor.js');
const Bot = require('../prototipo/bot.js');

const catalogoBase = [
  { id: 'col-9x14-25', cat: 'coluna', secao: '9x14', bitola: 10, esp: 25, precoMetro: 20, unidade: 'm' },
  { id: 'div-metalon-20x20', cat: 'diverso', nome: 'Metalon 20x20 (6 m)', re: 'metalons?\\s*20\\s*x\\s*20', preco: 40, unidade: 'barra' }
];

const configBase = {
  loja: 'Ferragens Exemplo',
  proximaEntrega: 'Em até 2 dias úteis',
  descontoVista: 3,
  validadeDias: 5,
  parcelamento: 'Cartão em até 3x sem juros',
  horario: 'Seg a sex, 8h às 17h',
  espPadrao: 25,
  copiloto: false
};

function criarEstado() {
  return {
    catalogo: JSON.parse(JSON.stringify(catalogoBase)),
    config: { ...configBase },
    sessao: Bot.novaSessao(),
    seq: 100
  };
}

// 1. "Qual valor e quando entrega?" sem orçamento prévio -> não vira item "sem preço"
const e1 = criarEstado();
const itensInterprete = Motor.interpretar(Motor.normalizar('Qual valor e quando entrega?'), catalogoBase);
assert.strictEqual(itensInterprete.length, 0, 'entrega/frete NAO pode virar item desconhecido');
const r1 = Bot.processar(e1, 'Qual valor e quando entrega?');
assert.ok(r1.respostas.some((t) => t.includes('Em até 2 dias úteis')), 'Deve informar prazo de entrega');
assert.ok(!r1.eventos.some((ev) => ev.tipo === 'atendente'), 'Nao deve acionar handoff por falta de preco');

// 2. "Qual valor e quando entrega?" COM orçamento prévio -> responde valor + prazo
const e2 = criarEstado();
Bot.processar(e2, '2 barras de metalon 20x20');
const r2 = Bot.processar(e2, 'Qual valor e quando entrega?');
assert.ok(r2.respostas.some((t) => t.includes('80,00') || t.includes('77,60')), 'Deve informar valor do orçamento atual');
assert.ok(r2.respostas.some((t) => t.includes('Em até 2 dias úteis')), 'Deve informar prazo de entrega');

// 3. "Bom dia" -> responde "Bom dia" (nunca "Boa noite" ou "Boa tarde")
const e3 = criarEstado();
const r3 = Bot.processar(e3, 'Bom dia');
assert.ok(r3.respostas[0].startsWith('Bom dia!'), 'Deve respeitar saudacao explicita Bom dia');
assert.ok(!r3.respostas[0].includes('Boa noite'), 'Nao deve misturar Boa noite');

// 4. "boa noite" -> responde "Boa noite"
const e4 = criarEstado();
const r4 = Bot.processar(e4, 'boa noite');
assert.ok(r4.respostas[0].startsWith('Boa noite!'), 'Deve respeitar saudacao explicita Boa noite');

// 5. Mensagem vazia -> nenhuma resposta
const e5 = criarEstado();
const r5 = Bot.processar(e5, '   ');
assert.strictEqual(r5.respostas.length, 0, 'Mensagem vazia nao deve gerar resposta');

// 6. Áudio ilegível -> pede para repetir em texto/áudio mais claro
const e6 = criarEstado();
const r6 = Bot.processar(e6, '[Áudio ilegível]');
assert.ok(r6.respostas[0].toLowerCase().includes('áudio'), 'Deve responder orientando reenvio de audio');

console.log('OK: Todos os testes de intenções do robô passaram!');
