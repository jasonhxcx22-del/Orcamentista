'use strict';
/*
 * FerroFlow — Orquestrador server-side do atendimento via WhatsApp.
 *
 * Arquitetura consultiva:
 * 1. Gemini Flash/Flash-Lite atua como vendedor de balcão experiente,
 *    com memória das últimas 12 mensagens, catálogo real completo e
 *    controle de estado do carrinho (sem duplicar itens).
 * 2. O cálculo de orçamentos (subtotal, desconto e total) é 100%
 *    determinístico em prototipo/motor.js — o LLM nunca soma totais.
 * 3. Fallback regex (prototipo/bot.js) permanece ativo se o Gemini
 *    estiver indisponível ou sem chave configurada.
 */
const Motor = require('../prototipo/motor.js');
const Bot = require('../prototipo/bot.js');
const Gemini = require('./gemini.js');

function mapearProdutosParaMotor(rows) {
  return (rows || []).map((p) => ({
    id: p.id,
    cat: p.cat,
    categoria: p.categoria || undefined,
    familia: p.familia || undefined,
    nome: p.nome || undefined,
    especificacao: p.especificacao || undefined,
    marca: p.marca || undefined,
    secao: p.secao || undefined,
    bitola: p.bitola !== null && p.bitola !== undefined ? Number(p.bitola) : undefined,
    esp: p.esp !== null && p.esp !== undefined ? Number(p.esp) : undefined,
    re: p.regex_apelidos || undefined,
    sinonimos: p.sinonimos || undefined,
    aplicacaoDica: p.aplicacao_dica || undefined,
    alternativaSku: p.alternativa_sku || undefined,
    politicaFalta: p.politica_falta || undefined,
    complementaresSkus: p.complementares_skus || undefined,
    regrasVenda: p.regras_venda || undefined,
    precoMetro: p.preco_metro !== null && p.preco_metro !== undefined ? Number(p.preco_metro) : undefined,
    preco: p.preco !== null && p.preco !== undefined ? Number(p.preco) : undefined,
    unidade: p.unidade,
    fonte: p.fonte,
    obs: p.obs || undefined,
    ativo: p.ativo !== false
  }));
}

function mapearLojaParaConfig(loja) {
  return {
    id: loja.id,
    slug: loja.slug,
    loja: loja.nome,
    cidade: loja.cidade || 'Guarulhos / SP',
    plano: loja.plano || 'essencial',
    limiteOrcamentosMes: Number(loja.limite_orcamentos_mes || 300),
    proximaEntrega: loja.proxima_entrega,
    descontoVista: Number(loja.desconto_vista || 0),
    validadeDias: Number(loja.validade_dias || 5),
    parcelamento: loja.parcelamento,
    horario: loja.horario,
    espPadrao: Number(loja.esp_padrao || 25),
    copiloto: Boolean(loja.copiloto),
    whatsappProvider: loja.whatsapp_provider || process.env.WHATSAPP_PROVIDER || 'evolution',
    whatsappInstance: loja.whatsapp_instance || process.env.EVOLUTION_INSTANCE || 'MetalFlow',
    donoWhatsapp: loja.dono_whatsapp || process.env.DONO_WHATSAPP || ''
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

const PALAVRAS_QTD = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10
};

// Reconhece respostas curtas de quantidade (ex.: "1", "um", "preciso 1", "quero 2 barras", "1 kg").
function extrairQuantidadeCurta(texto) {
  const t = Motor.normalizar(texto || '').replace(/[.!?,;]+$/g, '').trim();
  if (!t || t.length > 40) return null;

  const limpo = t
    .replace(/^(?:eu\s+)?(?:preciso|precisava|quero|queria|manda|pode\s+mandar|coloca|poe|separ[ae]|sao|so)\s+(?:de\s+)?/, '')
    .trim();

  const mNum = limpo.match(/^(\d+(?:\.\d+)?)(?:\s*(?:un|unid\w*|pc\w*|pecas?|barras?|br|kg|kgs|kilos?|quilos?|rolos?|pares?|par|chapas?|conjuntos?|unidades?))?$/);
  if (mNum) {
    const v = parseFloat(mNum[1]);
    return Number.isFinite(v) && v > 0 ? v : null;
  }

  const mPalavra = limpo.match(/^(um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)(?:\s*(?:un|unid\w*|pc\w*|pecas?|barras?|br|kg|kgs|kilos?|quilos?|rolos?|pares?|par|chapas?|conjuntos?|unidades?))?$/);
  if (mPalavra && PALAVRAS_QTD[mPalavra[1]]) {
    return PALAVRAS_QTD[mPalavra[1]];
  }

  return null;
}

function atualizarOuAdicionarItemFoco(itensAtuais, itemEmFoco, qtd) {
  const lista = Array.isArray(itensAtuais) ? JSON.parse(JSON.stringify(itensAtuais)) : [];
  if (itemEmFoco.cat === 'diverso' && itemEmFoco.produtoId) {
    const existente = lista.find((i) => i.cat === 'diverso' && i.produtoId === itemEmFoco.produtoId);
    if (existente) {
      existente.qtd = qtd;
    } else {
      lista.push({ cat: 'diverso', produtoId: itemEmFoco.produtoId, qtd });
    }
    return lista;
  }
  if (itemEmFoco.cat === 'arame') {
    const existente = lista.find((i) => i.cat === 'arame');
    if (existente) {
      existente.qtd = qtd;
    } else {
      lista.push({ cat: 'arame', qtd });
    }
    return lista;
  }
  return null;
}

async function processarMensagemEntrada({
  loja,
  produtosRows,
  sessaoDb,
  historicoMensagens = [],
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
    comAtendente: Boolean(sessaoDb.com_atendente),
    encerradaEm: sessaoDb.encerrada_em || null
  };

  const normTexto = Motor.normalizar(texto || '');
  const querResetDireto = /^(reiniciar|novo orcamento|recomecar|limpar|zerar|novo cliente)$/.test(normTexto);

  // Se humano assumiu, não responde automaticamente (exceto se reiniciar explicitamente).
  if (sessao.comAtendente && !querResetDireto) {
    return {
      respostas: [],
      eventos: [{ tipo: 'mensagemParaAtendente', texto: texto || '[mídia recebida]' }],
      sessaoAtualizada: sessao,
      transcricao: texto || '[mídia recebida]'
    };
  }

  const ia = await Gemini.interpretarMensagem({
    loja,
    config,
    texto,
    midiaBase64,
    mimeType,
    catalogo,
    sessao,
    historicoMensagens
  });

  // Fallback inteligente se o Gemini estiver indisponível momentaneamente.
  if (!ia) {
    // Se veio mídia (áudio/foto) sem texto e o modelo não conseguiu interpretar
    if (midiaBase64 && !String(texto || '').trim()) {
      const ehAudio = String(mimeType || '').toLowerCase().startsWith('audio/');
      return {
        respostas: [
          ehAudio
            ? 'Não consegui entender esse áudio direitinho agora. Pode mandar novamente mais perto do microfone ou escrever sua lista em texto?'
            : 'Não consegui ler essa imagem direitinho agora. Pode enviar uma foto mais nítida ou digitar os itens em texto?'
        ],
        eventos: [{ tipo: 'naoEntendido', texto: '[mídia ilegível]' }],
        sessaoAtualizada: sessao,
        transcricao: ehAudio ? '[Áudio ilegível]' : '[Foto ilegível]'
      };
    }

    // Protege respostas numéricas curtas ("1", "um", "preciso 1") usando itemEmFoco salvo na sessão.
    const foco = sessao.ultimo?.itemEmFoco || null;
    const qtdCurta = foco ? extrairQuantidadeCurta(texto) : null;
    if (foco && qtdCurta) {
      const itensAtualizados = atualizarOuAdicionarItemFoco(sessao.ultimo?.itens, foco, qtdCurta);
      if (itensAtualizados && itensAtualizados.length) {
        const calc = Motor.calcular(itensAtualizados, catalogo, config);
        if (calc.linhas.length > 0) {
          const numeroExistente = sessao.ultimo?.numero || null;
          const numero = numeroExistente ?? await reservarNumeroOrcamento();
          const textoOrc = Motor.textoOrcamento(numero, calc, config, {});
          sessao.pendentes = null;
          sessao.numeroPendente = null;
          sessao.encerradaEm = null;
          sessao.ultimo = {
            numero,
            itens: itensAtualizados,
            saudacaoEnviada: true,
            statusSessao: 'ORCAMENTO_PRONTO',
            pendencias: [],
            itemEmFoco: null
          };
          const evento = {
            tipo: 'orcamento',
            numero,
            itens: itensAtualizados,
            calc,
            resumo: resumirLinhas(calc),
            texto: textoOrc,
            atualizado: Boolean(numeroExistente)
          };
          if (config.copiloto) {
            return {
              respostas: ['Recebi seu pedido! Nossa equipe está conferindo rapidinho e já te mando o orçamento por aqui.'],
              eventos: [evento],
              sessaoAtualizada: sessao,
              transcricao: texto
            };
          }
          const intro = numeroExistente ? 'Perfeito! Atualizei seu orçamento aqui:' : 'Perfeito! Preparei seu orçamento aqui:';
          return {
            respostas: [intro, textoOrc],
            eventos: [evento],
            sessaoAtualizada: sessao,
            transcricao: texto
          };
        }
      }
    }

    if (!texto && (midiaBase64 || mimeType)) {
      return {
        respostas: [
          'Recebi seu áudio/foto, mas não consegui transcrever agora.',
          'Pode me informar por texto ou digitar *3* para falar com uma atendente?'
        ],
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
    if (estadoFallback.sessao.ultimo) {
      estadoFallback.sessao.ultimo.saudacaoEnviada = true;
    }
    return {
      respostas: r.respostas,
      eventos: r.eventos,
      sessaoAtualizada: estadoFallback.sessao,
      transcricao: texto
    };
  }

  const eventoDemanda = Array.isArray(ia.itensNaoAtendidos) && ia.itensNaoAtendidos.length
    ? [{ tipo: 'demandaNaoAtendida', itens: ia.itensNaoAtendidos }]
    : [];

  // 1) Novo orçamento / zerar sessão para novo cliente.
  if (ia.statusSessao === 'NOVO_ORCAMENTO') {
    const nova = Bot.novaSessao();
    return {
      respostas: [ia.resposta || 'Pronto, comecei um orçamento novo! Como posso ajudar você hoje?'],
      eventos: [],
      sessaoAtualizada: nova,
      transcricao: ia.transcricao
    };
  }

  // 2) Handoff para atendente humano (ou item sem estoque sem alternativa, ex.: ff-029).
  if (ia.statusSessao === 'HANDOFF') {
    sessao.comAtendente = true;
    sessao.encerradaEm = null;
    sessao.pendentes = null;
    sessao.numeroPendente = null;
    sessao.ultimo = {
      numero: sessao.ultimo?.numero || null,
      itens: ia.carrinhoConfirmado.length ? ia.carrinhoConfirmado : (sessao.ultimo?.itens || []),
      saudacaoEnviada: true,
      statusSessao: 'HANDOFF',
      pendencias: ia.pendencias || [],
      itemEmFoco: null
    };
    return {
      respostas: Bot.respostaHandoff(ia.resposta || null),
      eventos: [{
        tipo: 'atendente',
        numero: sessao.ultimo?.numero ?? null,
        motivo: ia.transcricao || 'Encaminhado para atendente'
      }, ...eventoDemanda],
      sessaoAtualizada: sessao,
      transcricao: ia.transcricao
    };
  }

  // 3) Fechamento do pedido (somente se não houver pendências).
  if (ia.statusSessao === 'FECHADO') {
    if (ia.pendencias && ia.pendencias.length > 0) {
      // Guarda de segurança: impede fechamento com pendências abertas.
      sessao.encerradaEm = null;
      sessao.pendentes = null;
      sessao.ultimo = {
        numero: sessao.ultimo?.numero || null,
        itens: ia.carrinhoConfirmado.length ? ia.carrinhoConfirmado : (sessao.ultimo?.itens || []),
        saudacaoEnviada: true,
        statusSessao: 'AGUARDANDO_DADOS',
        pendencias: ia.pendencias,
        itemEmFoco: ia.itemEmFoco || null
      };
      return {
        respostas: [ia.resposta || 'Antes de fechar, só preciso confirmar alguns detalhes dos itens.'],
        eventos: [],
        sessaoAtualizada: sessao,
        transcricao: ia.transcricao
      };
    }

    const eventos = [];
    let numero = sessao.ultimo?.numero || null;
    const itensParaFechar = ia.carrinhoConfirmado.length
      ? ia.carrinhoConfirmado
      : (sessao.ultimo?.itens || []);

    if (!numero && itensParaFechar.length > 0) {
      const calc = Motor.calcular(itensParaFechar, catalogo, config);
      if (calc.linhas.length > 0) {
        numero = await reservarNumeroOrcamento();
        const textoOrc = Motor.textoOrcamento(numero, calc, config, { pagamento: ia.querPagamento });
        eventos.push({
          tipo: 'orcamento',
          numero,
          itens: itensParaFechar,
          calc,
          resumo: resumirLinhas(calc),
          texto: textoOrc,
          atualizado: false
        });
      }
    }

    if (numero) {
      eventos.push({ tipo: 'fechar', numero });
    }

    sessao.pendentes = null;
    sessao.numeroPendente = null;
    sessao.ultimo = null;
    sessao.encerradaEm = new Date().toISOString();

    return {
      respostas: Bot.respostaFechamento(numero, config, ia.querEntrega),
      eventos,
      sessaoAtualizada: sessao,
      transcricao: ia.transcricao
    };
  }

  // 4) Emissão ou atualização de orçamento com cálculo 100% determinístico.
  if (ia.emitirOrcamento && ia.carrinhoConfirmado.length > 0) {
    const calc = Motor.calcular(ia.carrinhoConfirmado, catalogo, config);
    sessao.pendentes = null;
    sessao.numeroPendente = null;
    sessao.encerradaEm = null;

    if (!calc.linhas.length) {
      sessao.comAtendente = true;
      sessao.ultimo = {
        numero: sessao.ultimo?.numero || null,
        itens: [],
        saudacaoEnviada: true,
        statusSessao: 'HANDOFF',
        pendencias: [],
        itemEmFoco: null
      };
      return {
        respostas: Bot.respostaHandoff(
          ia.resposta || `Não encontrei disponibilidade imediata para: _${calc.semPreco.join('; ')}_.`
        ),
        eventos: [{
          tipo: 'atendente',
          numero: sessao.ultimo?.numero ?? null,
          motivo: `Sem preço/estoque: ${calc.semPreco.join('; ')}`
        }],
        sessaoAtualizada: sessao,
        transcricao: ia.transcricao
      };
    }

    const numeroExistente = sessao.ultimo?.numero || null;
    const numero = numeroExistente ?? await reservarNumeroOrcamento();
    const textoOrc = Motor.textoOrcamento(numero, calc, config, {
      pagamento: ia.querPagamento,
      rodapeCustom: ia.mensagemPosOrcamento
    });

    sessao.ultimo = {
      numero,
      itens: JSON.parse(JSON.stringify(ia.carrinhoConfirmado)),
      saudacaoEnviada: true,
      statusSessao: 'ORCAMENTO_PRONTO',
      pendencias: ia.pendencias || [],
      itemEmFoco: null
    };

    const evento = {
      tipo: 'orcamento',
      numero,
      itens: ia.carrinhoConfirmado,
      calc,
      resumo: resumirLinhas(calc),
      texto: textoOrc,
      atualizado: Boolean(numeroExistente)
    };

    if (config.copiloto) {
      return {
        respostas: ['Recebi seu pedido! Nossa equipe está conferindo rapidinho e já te mando o orçamento por aqui.'],
        eventos: [evento],
        sessaoAtualizada: sessao,
        transcricao: ia.transcricao
      };
    }

    const intro = ia.resposta
      ? ia.resposta
      : (numeroExistente ? 'Perfeito! Atualizei seu orçamento aqui:' : 'Perfeito! Preparei seu orçamento aqui:');

    return {
      respostas: [intro, textoOrc],
      eventos: [evento, ...eventoDemanda],
      sessaoAtualizada: sessao,
      transcricao: ia.transcricao
    };
  }

  // 5) Turno consultivo (dúvida, comparação, coleta de medidas/variações, falta de estoque com alternativa, agradecimento).
  const itensPreservados = ia.carrinhoConfirmado.length
    ? ia.carrinhoConfirmado
    : (Array.isArray(sessao.ultimo?.itens) ? sessao.ultimo.itens : []);

  sessao.encerradaEm = null;
  sessao.pendentes = null;
  sessao.numeroPendente = null;
  sessao.ultimo = {
    numero: sessao.ultimo?.numero || null,
    itens: JSON.parse(JSON.stringify(itensPreservados)),
    saudacaoEnviada: true,
    statusSessao: ia.statusSessao || 'ABERTA',
    pendencias: ia.pendencias || [],
    itemEmFoco: ia.itemEmFoco || null
  };

  let respostaFinal = ia.resposta;
  if (!respostaFinal) {
    if (ia.querEntrega) {
      respostaFinal = `Entregamos sim! Fechando hoje, a próxima data disponível é *${config.proximaEntrega}* (horário comercial).`;
    } else if (ia.querPagamento) {
      respostaFinal = `${config.parcelamento}\nÀ vista / PIX tem *${String(config.descontoVista).replace('.', ',')}% de desconto*.`;
    } else {
      respostaFinal = 'Como posso ajudar você hoje? Pode me informar o material e a quantidade que já verifico os valores certinhos.';
    }
  }

  return {
    respostas: [respostaFinal],
    eventos: [...eventoDemanda],
    sessaoAtualizada: sessao,
    transcricao: ia.transcricao
  };
}

module.exports = {
  processarMensagemEntrada,
  mapearProdutosParaMotor,
  mapearLojaParaConfig
};
