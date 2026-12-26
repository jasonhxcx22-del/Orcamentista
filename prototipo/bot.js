'use strict';
/*
 * Robô de atendimento (cliente e fallback server-side).
 * Tom natural e humanizado (Evolution API sem custo por mensagem):
 * pode enviar balões curtos sequenciais e responde "ok/obrigado" com cordialidade.
 */
const Bot = (() => {
  const M = (typeof Motor !== 'undefined') ? Motor : require('./motor.js');

  const RE = {
    reset: /^(reiniciar|novo orcamento|recomecar|limpar)$/,
    fechar: /^(1|fechar|fecha|fechado|quero fechar|pode fechar|confirmo|confirmar|fechar pedido)$|^(quero fechar|pode fechar|fechar pedido)\b/,
    alterar: /^(2|alterar|mudar|trocar|quero alterar|quero mudar)$/,
    atendente: /^3$|atendente|humano|vendedor|pessoa|falar com alguem/,
    entrega: /entreg|quando chega|prazo|retir/,
    pagamento: /parcel|cartao|\bpix\b|pagamento|vezes|a vista|boleto|desconto/,
    saudacao: /^(oi+|ola|bom dia|boa tarde|boa noite|opa|eai|e ai|salve|tudo bem)\b/,
    jaRespondido: /^(ok+|okay|obrigad\w*|obg|valeu|vlw|blz|beleza|show|certo|ta bom|perfeito|fechou|combinado|maravilha|top|tranquilo)\b/
  };

  function novaSessao() {
    return { pendentes: null, numeroPendente: null, ultimo: null, comAtendente: false, encerradaEm: null };
  }

  function boasVindas(config) {
    return `Olá! Seja bem-vindo à *${config.loja}*.\nSou o assistente virtual e faço seu orçamento *na hora*.\n\nMe diga o que precisa, por exemplo:\n• _14 colunas 9x14 de 3,20 m_\n• _50 metros de baldrame 10x20_\n• _10 sapatas 50x50 e 5 kg de arame_\n\nPode mandar tudo numa mensagem só.`;
  }

  function gerarOrcamento(estado, itens, extras, numeroExistente) {
    const calc = M.calcular(itens, estado.catalogo, estado.config);
    estado.sessao.pendentes = null;
    estado.sessao.numeroPendente = null;
    estado.sessao.encerradaEm = null;

    if (!calc.linhas.length) {
      estado.sessao.comAtendente = true;
      return {
        respostas: [
          `Esse item eu ainda não tenho cadastrado aqui: _${calc.semPreco.join('; ')}_.`,
          'Já passei seu pedido para um atendente da equipe, que responde por aqui em instantes.'
        ],
        eventos: [{ tipo: 'atendente', numero: numeroExistente ?? null, motivo: 'Sem preço: ' + calc.semPreco.join('; ') }]
      };
    }

    const numero = numeroExistente ?? ++estado.seq;
    const texto = M.textoOrcamento(numero, calc, estado.config, extras);
    estado.sessao.ultimo = { numero, itens: JSON.parse(JSON.stringify(itens)) };
    const evento = { tipo: 'orcamento', numero, itens, calc, texto, atualizado: !!numeroExistente };
    if (estado.config.copiloto) {
      return { respostas: ['Recebi seu pedido! Nossa equipe está conferindo rapidinho e já te mando o orçamento por aqui.'], eventos: [evento] };
    }
    const respostas = [];
    if (numeroExistente) {
      respostas.push('Atualizei seu orçamento aqui. (Se quiser começar um separado, é só mandar *novo orçamento*.)');
    }
    respostas.push(texto);
    return { respostas, eventos: [evento] };
  }

  function processar(estado, textoOriginal) {
    const { config, catalogo, sessao } = estado;
    const t = M.normalizar(textoOriginal);
    if (!t) return { respostas: [], eventos: [] };

    if (RE.reset.test(t)) {
      estado.sessao = novaSessao();
      return { respostas: ['Pronto, comecei um orçamento novo! O que você precisa?'], eventos: [] };
    }
    if (sessao.comAtendente) {
      return { respostas: [], eventos: [{ tipo: 'mensagemParaAtendente', texto: textoOriginal }] };
    }

    const querEntrega = RE.entrega.test(t);
    const querPagamento = RE.pagamento.test(t);

    if (sessao.ultimo && !sessao.pendentes) {
      if (RE.fechar.test(t)) {
        const n = sessao.ultimo.numero;
        sessao.ultimo = null;
        sessao.encerradaEm = new Date().toISOString();
        return {
          respostas: [
            `Show! Pedido do orçamento *nº ${n}* registrado.`,
            `Um vendedor vai confirmar o *endereço de entrega* e a *forma de pagamento* com você.\nPrevisão de entrega: *${config.proximaEntrega}*`
          ],
          eventos: [{ tipo: 'fechar', numero: n }]
        };
      }
      if (RE.alterar.test(t)) {
        sessao.encerradaEm = null;
        return { respostas: ['Claro! Me diga o que quer mudar. Exemplos:\n• _estribo 20_\n• _3,5 metros_\n• _ferro 5/16_\n\nOu mande o pedido completo de novo.'], eventos: [] };
      }
    }
    if (RE.atendente.test(t)) {
      sessao.comAtendente = true;
      sessao.encerradaEm = null;
      return { respostas: ['Certo! Já chamei um atendente da equipe. Ele continua a conversa por aqui em instantes.'], eventos: [{ tipo: 'atendente', numero: sessao.ultimo?.numero ?? null, motivo: 'Cliente pediu atendente' }] };
    }

    const novos = M.interpretar(t, catalogo);

    if (sessao.pendentes) {
      let itens = M.completar(sessao.pendentes, t);
      if (novos.length) itens = itens.concat(novos);
      const incompleto = itens.find((i) => M.faltando(i).length);
      if (incompleto) { sessao.pendentes = itens; return { respostas: [M.pergunta(incompleto, catalogo)], eventos: [] }; }
      return gerarOrcamento(estado, itens, { pagamento: querPagamento }, sessao.numeroPendente);
    }

    if (novos.length) {
      const base = sessao.ultimo ? JSON.parse(JSON.stringify(sessao.ultimo.itens)) : [];
      const itens = base.concat(novos);
      const numeroAberto = sessao.ultimo?.numero;
      const incompleto = itens.find((i) => M.faltando(i).length);
      if (incompleto) {
        sessao.pendentes = itens;
        sessao.numeroPendente = numeroAberto;
        sessao.encerradaEm = null;
        return { respostas: [M.pergunta(incompleto, catalogo)], eventos: [] };
      }
      return gerarOrcamento(estado, itens, { pagamento: querPagamento }, numeroAberto);
    }

    if (sessao.ultimo) {
      const esp = M.extEsp(t), bitola = M.extBitola(t, true), comp = M.extComprimento(t);
      const armadas = sessao.ultimo.itens.filter((i) => i.cat === 'coluna' || i.cat === 'baldrame');
      if (armadas.length && (esp || bitola || (comp && armadas.length === 1))) {
        const itens = JSON.parse(JSON.stringify(sessao.ultimo.itens));
        for (const i of itens) {
          if (i.cat !== 'coluna' && i.cat !== 'baldrame') continue;
          if (esp) i.esp = esp;
          if (bitola) i.bitola = bitola;
          if (comp && armadas.length === 1) i.comprimento = comp;
        }
        return gerarOrcamento(estado, itens, { pagamento: querPagamento }, sessao.ultimo.numero);
      }
    }

    if (querEntrega || querPagamento) {
      sessao.encerradaEm = null;
      const respostas = [];
      if (querEntrega) respostas.push(`Fechando hoje, a próxima data de entrega disponível é *${config.proximaEntrega}* (horário comercial).`);
      if (querPagamento) respostas.push(`${config.parcelamento}\nÀ vista / PIX tem *${String(config.descontoVista).replace('.', ',')}% de desconto*.`);
      return { respostas, eventos: [] };
    }

    if (RE.saudacao.test(t)) {
      sessao.encerradaEm = null;
      return { respostas: [boasVindas(config)], eventos: [] };
    }

    if (RE.jaRespondido.test(t)) {
      return { respostas: ['Por nada! Qualquer ajuste de medida ou novo item que precisar, é só chamar por aqui.'], eventos: [] };
    }

    return {
      respostas: [
        'Não consegui entender esse pedido direito.',
        'Tente assim: _10 colunas 9x14 de 3 m_ ou _2 sapatas 50x50_. Se preferir, digite *3* para falar com um atendente.'
      ],
      eventos: [{ tipo: 'naoEntendido', texto: textoOriginal }]
    };
  }

  return { processar, novaSessao, boasVindas };
})();

if (typeof module !== 'undefined') module.exports = Bot;
