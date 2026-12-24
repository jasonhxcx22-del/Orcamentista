'use strict';
/*
 * Orquestrador server-side do atendimento via WhatsApp.
 * Combina:
 * - Interpretação multimodal (Gemini 2.5 Flash) com fallback automático para regex (motor.js)
 * - Cálculo 100% determinístico usando prototipo/motor.js e preços reais do Supabase
 */
const Motor = require('../prototipo/motor.js');
const Bot = require('../prototipo/bot.js');
const Gemini = require('./gemini.js');

function mapearProdutosParaMotor(rows) {
  return (rows || []).map((p) => ({
    id: p.id,
    cat: p.cat,
    nome: p.nome || undefined,
    secao: p.secao || undefined,
    bitola: p.bitola !== null && p.bitola !== undefined ? Number(p.bitola) : undefined,
    esp: p.esp !== null && p.esp !== undefined ? Number(p.esp) : undefined,
    re: p.regex_apelidos || undefined,
    precoMetro: p.preco_metro !== null && p.preco_metro !== undefined ? Number(p.preco_metro) : undefined,
    preco: p.preco !== null && p.preco !== undefined ? Number(p.preco) : undefined,
    unidade: p.unidade,
    fonte: p.fonte,
    obs: p.obs || undefined
  }));
}

function mapearLojaParaConfig(loja) {
  return {
    loja: loja.nome,
    proximaEntrega: loja.proxima_entrega,
    descontoVista: Number(loja.desconto_vista || 0),
    validadeDias: Number(loja.validade_dias || 5),
    parcelamento: loja.parcelamento,
    horario: loja.horario,
    espPadrao: Number(loja.esp_padrao || 25),
    copiloto: Boolean(loja.copiloto)
  };
}

function resumirLinhas(calc) {
  if (!calc.linhas || !calc.linhas.length) {
    if (calc.semPreco && calc.semPreco.length) return `Sem preço: ${calc.semPreco.join(', ')}`;
    return 'Pedido em análise';
  }
  const partes = calc.linhas.slice(0, 2).map((l) => {
    const descCurta = l.descricao.split('·')[0].trim();
    return `${String(l.qtd).replace('.', ',')} ${l.unidade} ${descCurta}`;
  });
  if (calc.linhas.length > 2) partes.push(`+${calc.linhas.length - 2} item(ns)`);
  return partes.join(' · ');
}

function completarItensComGemini(pendentes, novosItens, ajuste) {
  const lista = JSON.parse(JSON.stringify(pendentes || []));
  for (const it of lista) {
    const f = Motor.faltando(it);
    if (!f.length) continue;

    // Tenta preencher com dados equivalentes enviados pelo cliente
    const matching = novosItens.find((n) => n.cat === it.cat) || novosItens[0];
    if (matching) {
      if (f.includes('secao') && matching.secao) it.secao = matching.secao;
      if (f.includes('comprimento') && matching.comprimento) it.comprimento = matching.comprimento;
      if (f.includes('qtd') && matching.qtd) it.qtd = matching.qtd;
      if (f.includes('bitola') && matching.bitola) it.bitola = matching.bitola;
      if (matching.esp && (it.cat === 'coluna' || it.cat === 'baldrame')) it.esp = matching.esp;
    }
    if (ajuste) {
      if (f.includes('comprimento') && ajuste.comprimento) it.comprimento = ajuste.comprimento;
      if (ajuste.esp && (it.cat === 'coluna' || it.cat === 'baldrame')) it.esp = ajuste.esp;
      if (ajuste.bitola && (it.cat === 'coluna' || it.cat === 'baldrame')) it.bitola = ajuste.bitola;
    }
    break;
  }
  return lista;
}

async function processarMensagemEntrada({
  loja,
  produtosRows,
  sessaoDb,
  texto,
  midiaBase64,
  mimeType,
  reservarNumeroOrcamento
}) {
  const config = mapearLojaParaConfig(loja);
  const catalogo = mapearProdutosParaMotor(produtosRows);
  const sessao = {
    pendentes: sessaoDb.pendentes || null,
    numeroPendente: sessaoDb.numero_pendente || null,
    ultimo: sessaoDb.ultimo || null,
    comAtendente: Boolean(sessaoDb.com_atendente)
  };

  // Se humano assumiu, não responde automaticamente.
  if (sessao.comAtendente && !/^(novo orcamento|reiniciar)$/i.test(Motor.normalizar(texto || ''))) {
    return {
      respostas: [],
      eventos: [{ tipo: 'mensagemParaAtendente', texto: texto || '[mídia recebida]' }],
      sessaoAtualizada: sessao,
      transcricao: texto || '[mídia recebida]'
    };
  }

  // Tenta Gemini 2.5 Flash primeiro (indispensável para áudio e foto de caderno).
  const ia = await Gemini.interpretarMensagem({
    texto,
    midiaBase64,
    mimeType,
    catalogo,
    sessao
  });

  // Fallback para o motor local regex se não houver chave Gemini ou ocorrer erro de rede.
  if (!ia) {
    if (!texto && (midiaBase64 || mimeType)) {
      return {
        respostas: ['Recebi seu áudio/foto, mas não consegui transcrever agora. Pode mandar por texto ou digitar *3* para falar com um atendente?'],
        eventos: [{ tipo: 'naoEntendido', texto: '[mídia sem Gemini]' }],
        sessaoAtualizada: sessao,
        transcricao: '[mídia recebida]'
      };
    }
    const estadoFallback = {
      config,
      catalogo,
      sessao,
      seq: Number(loja.seq_orcamento || 287306)
    };
    const r = Bot.processar(estadoFallback, texto);
    // Se gerou orçamento novo no fallback, reserva número persistente real no banco.
    for (const ev of r.eventos) {
      if (ev.tipo === 'orcamento' && !ev.atualizado) {
        ev.numero = await reservarNumeroOrcamento();
        ev.texto = Motor.textoOrcamento(ev.numero, ev.calc, config, {});
        if (estadoFallback.sessao.ultimo) estadoFallback.sessao.ultimo.numero = ev.numero;
        if (!config.copiloto && r.respostas.length) {
          r.respostas[r.respostas.length - 1] = ev.texto;
        }
      }
    }
    return {
      respostas: r.respostas,
      eventos: r.eventos,
      sessaoAtualizada: estadoFallback.sessao,
      transcricao: texto
    };
  }

  // Helper para emitir orçamento com cálculo determinístico.
  async function emitirOrcamento(itens, numeroExistente) {
    const calc = Motor.calcular(itens, catalogo, config);
    sessao.pendentes = null;
    sessao.numeroPendente = null;

    if (!calc.linhas.length) {
      sessao.comAtendente = true;
      return {
        respostas: [`Esse item eu ainda não tenho cadastrado aqui: _${calc.semPreco.join('; ')}_.\nJá passei seu pedido para um atendente da equipe, que responde por aqui em instantes. 🙋`],
        eventos: [{ tipo: 'atendente', numero: numeroExistente ?? null, motivo: `Sem preço: ${calc.semPreco.join('; ')}` }],
        sessaoAtualizada: sessao,
        transcricao: ia.transcricao
      };
    }

    const numero = numeroExistente ?? await reservarNumeroOrcamento();
    const textoOrc = Motor.textoOrcamento(numero, calc, config, { pagamento: ia.querPagamento });
    sessao.ultimo = { numero, itens: JSON.parse(JSON.stringify(itens)) };

    const evento = {
      tipo: 'orcamento',
      numero,
      itens,
      calc,
      resumo: resumirLinhas(calc),
      texto: textoOrc,
      atualizado: Boolean(numeroExistente)
    };

    if (config.copiloto) {
      return {
        respostas: ['Recebi seu pedido! ✅ Seu orçamento está sendo conferido pela nossa equipe e chega em instantes.'],
        eventos: [evento],
        sessaoAtualizada: sessao,
        transcricao: ia.transcricao
      };
    }

    const respostas = [];
    if (numeroExistente) {
      respostas.push('Atualizei o seu orçamento. ✅ (Para um orçamento separado, diga *novo orçamento*.)');
    }
    respostas.push(textoOrc);
    return {
      respostas,
      eventos: [evento],
      sessaoAtualizada: sessao,
      transcricao: ia.transcricao
    };
  }

  // Fluxos baseados na intenção interpretada pelo Gemini
  if (ia.intencao === 'novo_orcamento') {
    const nova = Bot.novaSessao();
    return {
      respostas: ['Pronto, comecei um orçamento novo! O que você precisa?'],
      eventos: [],
      sessaoAtualizada: nova,
      transcricao: ia.transcricao
    };
  }

  if (ia.intencao === 'fechar' && sessao.ultimo && !sessao.pendentes) {
    const n = sessao.ultimo.numero;
    sessao.ultimo = null;
    return {
      respostas: [`Show! 🎉 Pedido do orçamento *nº ${n}* registrado.\nUm vendedor vai confirmar o *endereço de entrega* e a *forma de pagamento* com você em instantes.\n\n🚚 Previsão de entrega: *${config.proximaEntrega}*`],
      eventos: [{ tipo: 'fechar', numero: n }],
      sessaoAtualizada: sessao,
      transcricao: ia.transcricao
    };
  }

  if (ia.intencao === 'alterar' && sessao.ultimo) {
    return {
      respostas: ['Claro! Me diga o que quer mudar (ex.: _estribo 20_, _3,5 metros_, _ferro 5/16_) ou mande a lista atualizada.'],
      eventos: [],
      sessaoAtualizada: sessao,
      transcricao: ia.transcricao
    };
  }

  if (ia.intencao === 'atendente') {
    sessao.comAtendente = true;
    return {
      respostas: ['Certo! Já chamei um atendente da equipe. 🙋 Ele continua a conversa por aqui em instantes.'],
      eventos: [{ tipo: 'atendente', numero: sessao.ultimo?.numero ?? null, motivo: 'Cliente pediu atendente' }],
      sessaoAtualizada: sessao,
      transcricao: ia.transcricao
    };
  }

  if (sessao.pendentes && (ia.itens.length || ia.ajuste)) {
    const itensCompletados = completarItensComGemini(sessao.pendentes, ia.itens, ia.ajuste);
    const incompleto = itensCompletados.find((i) => Motor.faltando(i).length);
    if (incompleto) {
      sessao.pendentes = itensCompletados;
      return {
        respostas: [Motor.pergunta(incompleto, catalogo)],
        eventos: [],
        sessaoAtualizada: sessao,
        transcricao: ia.transcricao
      };
    }
    return await emitirOrcamento(itensCompletados, sessao.numeroPendente);
  }

  if (ia.itens.length) {
    const base = sessao.ultimo ? JSON.parse(JSON.stringify(sessao.ultimo.itens)) : [];
    const todos = base.concat(ia.itens);
    const numeroAberto = sessao.ultimo?.numero ?? null;
    const incompleto = todos.find((i) => Motor.faltando(i).length);
    if (incompleto) {
      sessao.pendentes = todos;
      sessao.numeroPendente = numeroAberto;
      return {
        respostas: [Motor.pergunta(incompleto, catalogo)],
        eventos: [],
        sessaoAtualizada: sessao,
        transcricao: ia.transcricao
      };
    }
    return await emitirOrcamento(todos, numeroAberto);
  }

  if (ia.intencao === 'ajuste' && sessao.ultimo && ia.ajuste) {
    const itens = JSON.parse(JSON.stringify(sessao.ultimo.itens));
    const armadas = itens.filter((i) => i.cat === 'coluna' || i.cat === 'baldrame');
    if (armadas.length) {
      for (const i of armadas) {
        if (ia.ajuste.esp) i.esp = ia.ajuste.esp;
        if (ia.ajuste.bitola) i.bitola = ia.ajuste.bitola;
        if (ia.ajuste.comprimento && armadas.length === 1) i.comprimento = ia.ajuste.comprimento;
      }
      return await emitirOrcamento(itens, sessao.ultimo.numero);
    }
  }

  if (ia.querEntrega || ia.querPagamento || ia.intencao === 'duvida') {
    const partes = [];
    if (ia.querEntrega) partes.push(`🚚 Fechando hoje, a próxima data de entrega disponível é *${config.proximaEntrega}* (horário comercial).`);
    if (ia.querPagamento) partes.push(`💳 ${config.parcelamento}\nÀ vista / PIX tem *${String(config.descontoVista).replace('.', ',')}% de desconto*.`);
    if (!partes.length) partes.push(`⏰ Nosso horário: ${config.horario}\n🚚 Próxima entrega: *${config.proximaEntrega}*`);
    return {
      respostas: [partes.join('\n\n')],
      eventos: [],
      sessaoAtualizada: sessao,
      transcricao: ia.transcricao
    };
  }

  if (ia.intencao === 'saudacao') {
    return {
      respostas: [Bot.boasVindas(config)],
      eventos: [],
      sessaoAtualizada: sessao,
      transcricao: ia.transcricao
    };
  }

  if (ia.intencao === 'agradecimento') {
    return {
      respostas: ['Por nada! Qualquer coisa é só chamar. 👍'],
      eventos: [],
      sessaoAtualizada: sessao,
      transcricao: ia.transcricao
    };
  }

  return {
    respostas: ['Não consegui entender esse pedido. 🤔\nVocê pode mandar texto, áudio ou foto da lista — ex.: _10 colunas 9x14 de 3 m_.\n\nSe preferir, digite *3* para falar com um atendente.'],
    eventos: [{ tipo: 'naoEntendido', texto: ia.transcricao || texto }],
    sessaoAtualizada: sessao,
    transcricao: ia.transcricao
  };
}

module.exports = {
  processarMensagemEntrada,
  mapearProdutosParaMotor,
  mapearLojaParaConfig
};
