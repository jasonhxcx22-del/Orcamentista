'use strict';
/*
 * Atendimento de balcão (cliente e fallback server-side).
 * Persona 100% humana (sem dizer "assistente virtual" ou "robô").
 * Orçamentos funcionam 24/7; o aviso de retorno do expediente comercial
 * aparece SOMENTE no fechamento ou handoff fora do horário da loja física.
 */
const Bot = (() => {
  const M = (typeof Motor !== 'undefined') ? Motor : require('./motor.js');

  const RE = {
    reset: /^(reiniciar|novo orcamento|recomecar|limpar)$/,
    fechar: /^(1|fechar|fecha|fechado|quero fechar|pode fechar|confirmo|confirmar|fechar pedido)$|^(quero fechar|pode fechar|fechar pedido)\b/,
    alterar: /^(2|alterar|mudar|trocar|quero alterar|quero mudar)$/,
    atendente: /^3$|atendente|humano|vendedor|pessoa|falar com alguem/,
    entrega: /entreg|quando chega|prazo|retir|frete/,
    pagamento: /parcel|cartao|\bpix\b|pagamento|vezes|a vista|boleto|desconto/,
    horario: /\b(horario|que horas|esta aberto|esta aberta|abre que horas|fecha que horas|funciona)\b/,
    endereco: /\b(enderec\w*|onde fica|localizacao|como chegar)\b/,
    perguntaValor: /\b(qual\s+(?:o\s+)?valor|quanto\s+(?:fica|custa|sai)|preco|total)\b/,
    audioIlegivel: /\[audio\s+ilegivel\]|audio\s+ilegivel/,
    saudacao: /^(oi+|ola|bom dia|boa tarde|boa noite|opa|eai|e ai|salve|tudo bem)\b/,
    jaRespondido: /^(ok+|okay|obrigad\w*|obg|valeu|vlw|blz|beleza|show|certo|ta bom|perfeito|fechou|combinado|maravilha|top|tranquilo)\b/
  };

  function novaSessao() {
    return { pendentes: null, numeroPendente: null, ultimo: null, comAtendente: false, encerradaEm: null };
  }

  // Calcula se o balcão físico está aberto no horário de Brasília (UTC-3).
  function infoExpedienteBR(agora = new Date()) {
    const br = new Date(agora.getTime() - 3 * 60 * 60 * 1000);
    const dia = br.getUTCDay(); // 0=dom, 1=seg..5=sex, 6=sab
    const min = br.getUTCHours() * 60 + br.getUTCMinutes();

    if (dia >= 1 && dia <= 5) {
      if (min >= 450 && min < 1050) return { aberto: true, quandoVolta: '' };
      if (min < 450) return { aberto: false, quandoVolta: 'hoje logo que a loja abrir (a partir das 07h30)' };
      if (dia === 5) return { aberto: false, quandoVolta: 'amanhã (sábado) logo que a loja abrir (a partir das 07h30)' };
      return { aberto: false, quandoVolta: 'amanhã cedo logo que a loja abrir (a partir das 07h30)' };
    }
    if (dia === 6) {
      if (min >= 450 && min < 720) return { aberto: true, quandoVolta: '' };
      if (min < 450) return { aberto: false, quandoVolta: 'hoje logo que a loja abrir (a partir das 07h30)' };
      return { aberto: false, quandoVolta: 'na segunda-feira logo que a loja abrir (a partir das 07h30)' };
    }
    return { aberto: false, quandoVolta: 'na segunda-feira logo que a loja abrir (a partir das 07h30)' };
  }

  // Saudação educada conforme horário de Brasília (UTC-3).
  function saudacaoHorarioBR(agora = new Date()) {
    const br = new Date(agora.getTime() - 3 * 60 * 60 * 1000);
    const hora = br.getUTCHours();
    if (hora >= 5 && hora < 12) return 'Bom dia';
    if (hora >= 12 && hora < 18) return 'Boa tarde';
    return 'Boa noite';
  }

  function extrairSaudacaoExplicita(t) {
    if (/\bbom dia\b/.test(t)) return 'Bom dia';
    if (/\bboa tarde\b/.test(t)) return 'Boa tarde';
    if (/\bboa noite\b/.test(t)) return 'Boa noite';
    return null;
  }

  function boasVindas(config, saudacaoExplicita = null) {
    const saud = saudacaoExplicita || saudacaoHorarioBR();
    return `${saud}! Tudo bem? Aqui é da *${config.loja}*.\nComo posso ajudar você hoje? Pode mandar texto, áudio ou foto da lista que eu já verifico e passo os valores certinhos.`;
  }

  function respostaFechamento(numero, config, querEntrega = false) {
    const exp = infoExpedienteBR();
    const refOrc = numero ? ` do orçamento *nº ${numero}*` : '';
    const txtEntrega = querEntrega
      ? `Entregamos sim! Só me informe o *endereço (ou CEP)* e a *forma de pagamento* que prefere (Pix, cartão ou dinheiro). `
      : `Só me informe o *endereço (ou CEP)* e a *forma de pagamento* que prefere (Pix, cartão ou dinheiro). `;

    if (exp.aberto) {
      return [
        `Perfeito! Registrei seu pedido${refOrc} aqui.`,
        `${txtEntrega}Nossa atendente já vai confirmar ${querEntrega ? 'a taxa de entrega, o prazo' : 'entrega/retirada'} e finalizar com você por aqui.`
      ];
    }
    return [
      `Perfeito! Deixei seu pedido${refOrc} registrado aqui.`,
      `${txtEntrega}Como agora o balcão já encerrou o expediente, nossa atendente retorna o contato com você *${exp.quandoVolta}* para confirmar ${querEntrega ? 'a taxa de entrega, o prazo' : 'todos os detalhes'} e finalizar com você.`
    ];
  }

  function respostaHandoff(mensagemBase) {
    const exp = infoExpedienteBR();
    if (mensagemBase) {
      if (exp.aberto) return [mensagemBase];
      return [`${mensagemBase}\n\nComo agora o balcão já encerrou, nossa atendente retorna o contato com você *${exp.quandoVolta}*. Enquanto isso, se quiser ir cotando outros itens, pode mandar por aqui!`];
    }
    if (exp.aberto) {
      return ['Claro! Já estou chamando uma atendente aqui do balcão para continuar com você em instantes.'];
    }
    return [`Anotei tudo aqui! Como agora o balcão já encerrou, nossa atendente retorna o contato com você *${exp.quandoVolta}* para resolver isso direitinho. Enquanto isso, se quiser ir cotando outros itens, pode mandar por aqui!`];
  }

  function gerarOrcamento(estado, itens, extras, numeroExistente) {
    const calc = M.calcular(itens, estado.catalogo, estado.config);
    estado.sessao.pendentes = null;
    estado.sessao.numeroPendente = null;
    estado.sessao.encerradaEm = null;

    if (!calc.linhas.length) {
      estado.sessao.comAtendente = true;
      return {
        respostas: respostaHandoff(`Esse item eu não encontrei pronto aqui na tabela: _${calc.semPreco.join('; ')}_.`),
        eventos: [{ tipo: 'atendente', numero: numeroExistente ?? null, motivo: 'Sem preço: ' + calc.semPreco.join('; ') }]
      };
    }

    const numero = numeroExistente ?? ++estado.seq;
    const texto = M.textoOrcamento(numero, calc, estado.config, extras);
    estado.sessao.ultimo = { numero, itens: JSON.parse(JSON.stringify(itens)) };
    const evento = { tipo: 'orcamento', numero, itens, calc, texto, atualizado: !!numeroExistente };
    if (estado.config.copiloto) {
      return { respostas: ['Recebi seu pedido! Já estou conferindo certinho com a equipe e te mando o orçamento aqui em instantes.'], eventos: [evento] };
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

    if (RE.audioIlegivel.test(t)) {
      return {
        respostas: ['Não consegui entender o áudio direitinho por aqui. Pode mandar um áudio mais curto ou escrever os itens em texto que eu já calculo para você?'],
        eventos: [{ tipo: 'naoEntendido', texto: textoOriginal }]
      };
    }

    const querEntrega = RE.entrega.test(t);
    const querPagamento = RE.pagamento.test(t);
    const querHorario = RE.horario.test(t);
    const querEndereco = RE.endereco.test(t);
    const perguntaValor = RE.perguntaValor.test(t);

    if (sessao.ultimo && sessao.ultimo.numero && !sessao.pendentes) {
      if (RE.fechar.test(t)) {
        const n = sessao.ultimo.numero;
        sessao.ultimo = null;
        sessao.encerradaEm = new Date().toISOString();
        return {
          respostas: respostaFechamento(n, config, querEntrega),
          eventos: [{ tipo: 'fechar', numero: n }]
        };
      }
      if (RE.alterar.test(t)) {
        sessao.encerradaEm = null;
        return { respostas: ['Claro! Me diga o que prefere alterar (medida, quantidade ou produto) ou mande a lista atualizada.'], eventos: [] };
      }
    }
    if (RE.atendente.test(t)) {
      sessao.comAtendente = true;
      sessao.encerradaEm = null;
      return {
        respostas: respostaHandoff(null),
        eventos: [{ tipo: 'atendente', numero: sessao.ultimo?.numero ?? null, motivo: 'Cliente pediu atendente' }]
      };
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

    if (sessao.ultimo && sessao.ultimo.numero && Array.isArray(sessao.ultimo.itens)) {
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

    if (querEntrega || querPagamento || querHorario || querEndereco) {
      sessao.encerradaEm = null;
      const respostas = [];
      if (perguntaValor && sessao.ultimo && sessao.ultimo.numero && Array.isArray(sessao.ultimo.itens)) {
        const calcAtual = M.calcular(sessao.ultimo.itens, catalogo, config);
        if (calcAtual.linhas.length) {
          respostas.push(`Seu orçamento *nº ${sessao.ultimo.numero}* está em *${M.brl(calcAtual.subtotal)}* (à vista / PIX: *${M.brl(calcAtual.totalVista)}*).`);
        }
      } else if (perguntaValor) {
        respostas.push('Para eu te passar o valor exato, me diga os itens e quantidades que você precisa (ex.: _2 barras de metalon 30x20_).');
      }
      if (querEntrega) respostas.push(`Fechando hoje, a próxima data de entrega disponível é *${config.proximaEntrega}* (horário comercial).`);
      if (querPagamento) respostas.push(`${config.parcelamento}\nÀ vista / PIX tem *${String(config.descontoVista).replace('.', ',')}% de desconto*.`);
      if (querHorario) respostas.push(`O balcão físico atende em: ${config.horario}.\nMas pode ficar à vontade: *faço seu orçamento por aqui a qualquer hora!*`);
      if (querEndereco && config.endereco) respostas.push(`Nosso endereço: ${config.endereco}.`);
      return { respostas, eventos: [] };
    }

    if (RE.saudacao.test(t)) {
      sessao.encerradaEm = null;
      return { respostas: [boasVindas(config, extrairSaudacaoExplicita(t))], eventos: [] };
    }

    if (RE.jaRespondido.test(t)) {
      return { respostas: ['Por nada! Qualquer ajuste de medida ou novo item que precisar, é só chamar por aqui.'], eventos: [] };
    }

    return {
      respostas: [
        'Desculpe, não consegui identificar esse item certinho.',
        'Pode me informar em texto, áudio ou foto da lista (ex.: _2 barras de metalon 40x20_ ou _2 fechaduras bico de papagaio_)? Se preferir, posso chamar alguém do balcão para ajudar.'
      ],
      eventos: [{ tipo: 'naoEntendido', texto: textoOriginal }]
    };
  }

  return { processar, novaSessao, boasVindas, saudacaoHorarioBR, infoExpedienteBR, respostaFechamento, respostaHandoff };
})();

if (typeof module !== 'undefined') module.exports = Bot;
