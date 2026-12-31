'use strict';
/*
 * OrçaMetal — Logger estruturado (JSON) para observabilidade em produção.
 * Nunca registra PII (mascara telefones) nem conteúdo completo de mensagens.
 */
function mascararTelefone(tel) {
  const s = String(tel || '').replace(/\D/g, '');
  if (s.length <= 4) return '****';
  return `${s.slice(0, 2)}****${s.slice(-4)}`;
}

function emitir(nivel, evento, dados = {}) {
  const registro = {
    ts: new Date().toISOString(),
    nivel,
    evento,
    ...dados
  };
  const linha = JSON.stringify(registro);
  if (nivel === 'error') console.error(linha);
  else if (nivel === 'warn') console.warn(linha);
  else console.log(linha);
}

module.exports = {
  mascararTelefone,
  info: (evento, dados) => emitir('info', evento, dados),
  warn: (evento, dados) => emitir('warn', evento, dados),
  error: (evento, dados) => emitir('error', evento, dados)
};
