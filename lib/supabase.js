'use strict';
/*
 * Cliente REST enxuto para o Supabase (sem dependências externas).
 * Multi-tenant por loja_id com fallback automático caso a migration
 * 002_ferroflow_multiloja.sql ainda não tenha sido executada.
 *
 * NUNCA importar este arquivo no frontend.
 */

const crypto = require('crypto');

const rateLimitMemoria = new Map();

function compararSeguroLocal(a, b) {
  const ha = crypto.createHash('sha256').update(String(a ?? ''), 'utf8').digest();
  const hb = crypto.createHash('sha256').update(String(b ?? ''), 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

function getEnv() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) {
    throw new Error('Variáveis SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY não configuradas.');
  }
  return { url, key };
}

async function sbFetch(path, { method = 'GET', body, prefer } = {}) {
  const { url, key } = getEnv();
  const headers = {
    apikey: key,
    'Content-Type': 'application/json'
  };
  if (!key.startsWith('sb_secret_') && !key.startsWith('sb_publishable_')) {
    headers.Authorization = `Bearer ${key}`;
  }
  if (prefer) headers.Prefer = prefer;

  const resp = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });

  const text = await resp.text();
  if (!resp.ok) {
    const err = new Error(`Erro Supabase (${resp.status}) em ${method} ${path}: ${text.slice(0, 300)}`);
    err.status = resp.status;
    err.raw = text;
    throw err;
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (_err) {
    return null;
  }
}

function enc(val) {
  return encodeURIComponent(String(val));
}

function erroColunaOuTabelaAusente(err) {
  const txt = String(err?.raw || err?.message || '');
  return err?.status === 400 || err?.status === 404 || /does not exist|schema cache|42703|42P01|PGRST204|PGRST205/i.test(txt);
}

function verificarPinPainel(req) {
  const pinEsperado = String(process.env.PAINEL_PIN || '').trim();
  // Fail-closed: sem PAINEL_PIN configurado, nunca libera acesso
  if (!pinEsperado) return false;
  const recebido = String(req.headers?.['x-painel-pin'] || '').trim();
  if (!recebido) return false;
  return compararSeguroLocal(recebido, pinEsperado);
}

async function listarLojas() {
  return (await sbFetch('lojas?order=created_at.asc')) || [];
}

async function obterLoja(filtro = null) {
  if (typeof filtro === 'string' && filtro.trim()) {
    const rows = await sbFetch(`lojas?slug=eq.${enc(filtro.trim())}&limit=1`);
    return rows && rows[0] ? rows[0] : null;
  }

  if (filtro && typeof filtro === 'object') {
    if (filtro.id) {
      const rows = await sbFetch(`lojas?id=eq.${enc(filtro.id)}&limit=1`);
      if (rows && rows[0]) return rows[0];
    }
    if (filtro.slug) {
      const rows = await sbFetch(`lojas?slug=eq.${enc(filtro.slug)}&limit=1`);
      if (rows && rows[0]) return rows[0];
    }
    if (filtro.whatsappInstance) {
      try {
        const rows = await sbFetch(`lojas?whatsapp_instance=eq.${enc(filtro.whatsappInstance)}&limit=1`);
        if (rows && rows[0]) return rows[0];
      } catch (err) {
        if (!erroColunaOuTabelaAusente(err)) throw err;
      }
    }
    if (filtro.phoneNumberId) {
      try {
        const rows = await sbFetch(`lojas?whatsapp_phone_number_id=eq.${enc(filtro.phoneNumberId)}&limit=1`);
        if (rows && rows[0]) return rows[0];
      } catch (err) {
        if (!erroColunaOuTabelaAusente(err)) throw err;
      }
    }
  }

  const slugPadrao = process.env.LOJA_SLUG || 'ferro-aco-jc';
  const rows = await sbFetch(`lojas?slug=eq.${enc(slugPadrao)}&limit=1`);
  if (rows && rows[0]) return rows[0];

  const todas = await sbFetch('lojas?order=created_at.asc&limit=1');
  return todas && todas[0] ? todas[0] : null;
}

const COLUNAS_LOJA_BASE = new Set([
  'nome', 'proxima_entrega', 'desconto_vista', 'validade_dias',
  'parcelamento', 'horario', 'esp_padrao', 'copiloto',
  'seq_orcamento', 'whatsapp_phone_number_id'
]);

async function atualizarLoja(lojaId, patch) {
  const dados = { ...patch, updated_at: new Date().toISOString() };
  try {
    const rows = await sbFetch(`lojas?id=eq.${enc(lojaId)}`, {
      method: 'PATCH',
      body: dados,
      prefer: 'return=representation'
    });
    return rows && rows[0] ? rows[0] : null;
  } catch (err) {
    if (!erroColunaOuTabelaAusente(err)) throw err;
    const seguro = { updated_at: new Date().toISOString() };
    for (const [k, v] of Object.entries(patch)) {
      if (COLUNAS_LOJA_BASE.has(k)) seguro[k] = v;
    }
    const rows = await sbFetch(`lojas?id=eq.${enc(lojaId)}`, {
      method: 'PATCH',
      body: seguro,
      prefer: 'return=representation'
    });
    return rows && rows[0] ? rows[0] : null;
  }
}

async function incrementarSeqOrcamento(lojaId) {
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const rows = await sbFetch(`lojas?id=eq.${enc(lojaId)}&select=seq_orcamento&limit=1`);
    const atual = Number(rows?.[0]?.seq_orcamento || 287306);
    const proximo = atual + 1;
    const upd = await sbFetch(`lojas?id=eq.${enc(lojaId)}&seq_orcamento=eq.${atual}`, {
      method: 'PATCH',
      body: { seq_orcamento: proximo, updated_at: new Date().toISOString() },
      prefer: 'return=representation'
    });
    if (upd && upd[0]) return proximo;
  }
  throw new Error('Não foi possível reservar o próximo número de orçamento.');
}

async function listarProdutos(lojaId, { incluirInativos = false } = {}) {
  const filtroAtivo = incluirInativos ? '' : '&ativo=eq.true';
  return (await sbFetch(`produtos?loja_id=eq.${enc(lojaId)}${filtroAtivo}&order=cat.asc,id.asc`)) || [];
}

async function atualizarPrecoProduto(lojaId, prodId, novoValor) {
  const rows = await sbFetch(`produtos?loja_id=eq.${enc(lojaId)}&id=eq.${enc(prodId)}&select=id,cat&limit=1`);
  const prod = rows?.[0];
  if (!prod) return null;

  const val = Number(String(novoValor).replace(',', '.'));
  if (!Number.isFinite(val) || val < 0) {
    throw new Error('Valor de preço inválido.');
  }

  const patch = (prod.cat === 'coluna' || prod.cat === 'baldrame')
    ? { preco_metro: val, fonte: 'editado', updated_at: new Date().toISOString() }
    : { preco: val, fonte: 'editado', updated_at: new Date().toISOString() };

  const upd = await sbFetch(`produtos?loja_id=eq.${enc(lojaId)}&id=eq.${enc(prodId)}`, {
    method: 'PATCH',
    body: patch,
    prefer: 'return=representation'
  });
  return upd && upd[0] ? upd[0] : null;
}

async function alternarAtivoProduto(lojaId, prodId, ativo) {
  const upd = await sbFetch(`produtos?loja_id=eq.${enc(lojaId)}&id=eq.${enc(prodId)}`, {
    method: 'PATCH',
    body: { ativo: Boolean(ativo), updated_at: new Date().toISOString() },
    prefer: 'return=representation'
  });
  return upd && upd[0] ? upd[0] : null;
}

async function criarProduto(lojaId, prod) {
  const idLimpo = String(prod.id || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-|-$/g, '') || `div-${Date.now()}`;
  const catValida = ['coluna', 'baldrame', 'sapata', 'barra', 'arame', 'diverso'].includes(prod.cat)
    ? prod.cat
    : 'diverso';
  const unidadesValidas = ['m', 'un', 'barra', 'kg', 'chapa', 'rolo', 'painel', 'par', 'pacote', 'conjunto', 'servico'];
  const unValida = unidadesValidas.includes(prod.unidade) ? prod.unidade : 'un';
  const politicasValidas = ['sugerir_alternativa', 'handoff_balcao', 'informar_indisponivel'];
  const politicaValida = politicasValidas.includes(prod.politica_falta || prod.politicaFalta)
    ? (prod.politica_falta || prod.politicaFalta)
    : 'informar_indisponivel';
  const val = Math.max(0, Number(String(prod.preco ?? 0).replace(',', '.')) || 0);
  const nome = String(prod.nome || idLimpo).trim();

  const payloadBase = {
    loja_id: lojaId,
    id: idLimpo,
    cat: catValida,
    nome,
    secao: prod.secao || null,
    bitola: prod.bitola ? Number(prod.bitola) : null,
    esp: prod.esp ? Number(prod.esp) : null,
    regex_apelidos: prod.re || null,
    preco_metro: (catValida === 'coluna' || catValida === 'baldrame') ? val : null,
    preco: (catValida === 'coluna' || catValida === 'baldrame') ? null : val,
    unidade: ['m', 'un', 'barra', 'kg'].includes(unValida) ? unValida : 'un',
    fonte: 'editado',
    obs: prod.obs || 'Cadastrado pelo painel FerroFlow',
    ativo: prod.ativo !== false,
    updated_at: new Date().toISOString()
  };

  const payloadCompleto = {
    ...payloadBase,
    unidade: unValida,
    categoria: prod.categoria ? String(prod.categoria).trim() : null,
    familia: prod.familia ? String(prod.familia).trim() : null,
    especificacao: prod.especificacao ? String(prod.especificacao).trim() : null,
    marca: prod.marca ? String(prod.marca).trim() : null,
    sinonimos: prod.sinonimos ? String(prod.sinonimos).trim() : null,
    aplicacao_dica: (prod.aplicacao_dica || prod.aplicacaoDica) ? String(prod.aplicacao_dica || prod.aplicacaoDica).trim() : null,
    alternativa_sku: (prod.alternativa_sku || prod.alternativaSku) ? String(prod.alternativa_sku || prod.alternativaSku).trim().toLowerCase() : null,
    politica_falta: politicaValida,
    complementares_skus: (prod.complementares_skus || prod.complementaresSkus) ? String(prod.complementares_skus || prod.complementaresSkus).trim().toLowerCase() : null,
    regras_venda: (prod.regras_venda || prod.regrasVenda) ? String(prod.regras_venda || prod.regrasVenda).trim() : null
  };

  try {
    const rows = await sbFetch('produtos?on_conflict=loja_id,id', {
      method: 'POST',
      body: payloadCompleto,
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    return rows && rows[0] ? rows[0] : null;
  } catch (err) {
    if (!erroColunaOuTabelaAusente(err)) throw err;
    const rows = await sbFetch('produtos?on_conflict=loja_id,id', {
      method: 'POST',
      body: payloadBase,
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    return rows && rows[0] ? rows[0] : null;
  }
}

async function listarOrcamentos(lojaId, limit = 200) {
  return (await sbFetch(`orcamentos?loja_id=eq.${enc(lojaId)}&order=created_at.desc&limit=${limit}`)) || [];
}

async function listarOrcamentosTodasLojas(limit = 200) {
  return (await sbFetch(`orcamentos?order=created_at.desc&limit=${limit}`)) || [];
}

async function obterOrcamentoPorNumero(lojaId, numero) {
  const rows = await sbFetch(`orcamentos?loja_id=eq.${enc(lojaId)}&numero=eq.${enc(numero)}&limit=1`);
  return rows && rows[0] ? rows[0] : null;
}

async function salvarOrcamento(lojaId, orc) {
  const payload = {
    loja_id: lojaId,
    numero: orc.numero,
    telefone_cliente: orc.telefone_cliente || null,
    cliente: orc.cliente || 'Cliente WhatsApp',
    resumo: orc.resumo,
    subtotal: orc.subtotal || 0,
    desconto: orc.desconto || 0,
    total: orc.total || 0,
    status: orc.status || 'Enviado',
    tempo_resposta: orc.tempo_resposta || 0,
    historico: Boolean(orc.historico),
    aprovado: Boolean(orc.aprovado),
    linhas: orc.linhas || [],
    sem_preco: orc.sem_preco || [],
    avisos: orc.avisos || [],
    texto_whatsapp: orc.texto_whatsapp || null,
    updated_at: new Date().toISOString()
  };

  const rows = await sbFetch('orcamentos?on_conflict=loja_id,numero', {
    method: 'POST',
    body: payload,
    prefer: 'resolution=merge-duplicates,return=representation'
  });
  return rows && rows[0] ? rows[0] : null;
}

async function atualizarOrcamento(lojaId, numero, patch) {
  const dados = { ...patch, updated_at: new Date().toISOString() };
  const rows = await sbFetch(`orcamentos?loja_id=eq.${enc(lojaId)}&numero=eq.${enc(numero)}`, {
    method: 'PATCH',
    body: dados,
    prefer: 'return=representation'
  });
  return rows && rows[0] ? rows[0] : null;
}

async function obterSessao(lojaId, telefone) {
  const rows = await sbFetch(`sessoes_whatsapp?loja_id=eq.${enc(lojaId)}&telefone=eq.${enc(telefone)}&limit=1`);
  if (rows && rows[0]) return rows[0];
  return {
    loja_id: lojaId,
    telefone,
    nome_cliente: null,
    pendentes: null,
    numero_pendente: null,
    ultimo: null,
    com_atendente: false,
    encerrada_em: null
  };
}

async function salvarSessao(lojaId, telefone, dados) {
  const payload = {
    loja_id: lojaId,
    telefone,
    nome_cliente: dados.nome_cliente || null,
    pendentes: dados.pendentes ?? null,
    numero_pendente: dados.numero_pendente ?? null,
    ultimo: dados.ultimo ?? null,
    com_atendente: Boolean(dados.com_atendente),
    encerrada_em: dados.encerrada_em ?? null,
    updated_at: new Date().toISOString()
  };
  try {
    const rows = await sbFetch('sessoes_whatsapp?on_conflict=loja_id,telefone', {
      method: 'POST',
      body: payload,
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    return rows && rows[0] ? rows[0] : null;
  } catch (err) {
    if (!erroColunaOuTabelaAusente(err)) throw err;
    delete payload.encerrada_em;
    const rows = await sbFetch('sessoes_whatsapp?on_conflict=loja_id,telefone', {
      method: 'POST',
      body: payload,
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    return rows && rows[0] ? rows[0] : null;
  }
}

async function mensagemJaProcessada(lojaId, waMessageId) {
  if (!waMessageId) return false;
  const rows = await sbFetch(`mensagens?loja_id=eq.${enc(lojaId)}&wa_message_id=eq.${enc(waMessageId)}&select=id&limit=1`);
  return Boolean(rows && rows.length > 0);
}

async function registrarMensagem(lojaId, msg) {
  const payload = {
    loja_id: lojaId,
    telefone: msg.telefone,
    autor: msg.autor,
    tipo: msg.tipo || 'text',
    texto: msg.texto,
    wa_message_id: msg.wa_message_id || null
  };
  const rows = await sbFetch('mensagens', {
    method: 'POST',
    body: payload,
    prefer: 'return=representation'
  });
  return rows && rows[0] ? rows[0] : null;
}

async function listarMensagensRecentes(lojaId, telefone = null, limit = 120) {
  const filtroTel = telefone ? `&telefone=eq.${enc(telefone)}` : '';
  const rows = (await sbFetch(`mensagens?loja_id=eq.${enc(lojaId)}${filtroTel}&order=created_at.desc&limit=${limit}`)) || [];
  return rows.reverse();
}

function inicioMesBRTISO() {
  const agoraBR = new Date(Date.now() - 3 * 60 * 60 * 1000);
  const ano = agoraBR.getUTCFullYear();
  const mes = String(agoraBR.getUTCMonth() + 1).padStart(2, '0');
  return `${ano}-${mes}-01T00:00:00-03:00`;
}

async function obterContadoresMensais(lojaId = null) {
  const inicio = enc(inicioMesBRTISO());
  const filtroLoja = lojaId ? `&loja_id=eq.${enc(lojaId)}` : '';
  const [orcs, msgs] = await Promise.all([
    sbFetch(`orcamentos?created_at=gte.${inicio}${filtroLoja}&select=id,historico`).catch(() => []),
    sbFetch(`mensagens?created_at=gte.${inicio}${filtroLoja}&select=id,telefone`).catch(() => [])
  ]);

  const listaOrcs = (orcs || []).filter((o) => !o.historico);
  const listaMsgs = msgs || [];
  const sessoesSet = new Set(listaMsgs.map((m) => m.telefone).filter(Boolean));

  return {
    orcamentosMes: listaOrcs.length,
    sessoesMes: sessoesSet.size,
    mensagensMes: listaMsgs.length
  };
}

function formatarDataCurtaBR(d) {
  return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
}

async function obterMetricasSemanais(lojaId, dias = 7) {
  const agora = new Date();
  const inicio = new Date(agora.getTime() - dias * 24 * 60 * 60 * 1000);
  const inicioIso = enc(inicio.toISOString());

  const rows = (await sbFetch(
    `orcamentos?loja_id=eq.${enc(lojaId)}&historico=eq.false&created_at=gte.${inicioIso}&order=created_at.desc&limit=500`
  ).catch(() => [])) || [];

  const orcamentosGerados = rows.length;
  const orcamentosProntos = rows.filter((o) => ['Enviado', 'Fechado'].includes(o.status)).length;
  const fechados = rows.filter((o) => o.status === 'Fechado').length;
  const handoffs = rows.filter((o) => o.status === 'Com atendente').length;
  const volumeCotado = rows.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const horasEconomizadas = Number(((orcamentosGerados * 12) / 60).toFixed(1));

  const contagem = new Map();
  for (const o of rows) {
    const linhas = Array.isArray(o.linhas) ? o.linhas : [];
    if (linhas.length) {
      for (const l of linhas) {
        const nome = String(l.descricao || '').split('·')[0].trim() || 'Item';
        contagem.set(nome, (contagem.get(nome) || 0) + 1);
      }
    } else if (o.resumo) {
      const nome = String(o.resumo).split('·')[0].trim();
      if (nome) contagem.set(nome, (contagem.get(nome) || 0) + 1);
    }
  }

  const rankingProdutos = Array.from(contagem.entries())
    .map(([nome, qtd]) => ({ nome, qtd }))
    .sort((a, b) => b.qtd - a.qtd)
    .slice(0, 5);

  return {
    periodoInicio: formatarDataCurtaBR(inicio),
    periodoFim: formatarDataCurtaBR(agora),
    orcamentosGerados,
    orcamentosProntos,
    fechados,
    handoffs,
    volumeCotado,
    horasEconomizadas,
    itemMaisCotado: rankingProdutos[0] || null,
    rankingProdutos
  };
}

async function jaEnviouResumoSemana(lojaId, semanaRef) {
  try {
    const rows = await sbFetch(
      `resumos_semanais?loja_id=eq.${enc(lojaId)}&semana_ref=eq.${enc(semanaRef)}&status=eq.enviado&select=id&limit=1`
    );
    return Boolean(rows && rows.length > 0);
  } catch (err) {
    if (erroColunaOuTabelaAusente(err)) return false;
    throw err;
  }
}

async function registrarResumoSemanal(lojaId, registro) {
  try {
    const payload = {
      loja_id: lojaId,
      semana_ref: registro.semana_ref,
      destinatario: registro.destinatario,
      metricas: registro.metricas || {},
      status: registro.status || 'enviado',
      erro: registro.erro || null
    };
    const rows = await sbFetch('resumos_semanais?on_conflict=loja_id,semana_ref', {
      method: 'POST',
      body: payload,
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    return rows && rows[0] ? rows[0] : null;
  } catch (err) {
    if (erroColunaOuTabelaAusente(err)) return null;
    console.error('Erro ao registrar resumo semanal:', err.message);
    return null;
  }
}

async function obterUsuarioPainelPorEmail(email) {
  try {
    const e = String(email || '').trim().toLowerCase();
    if (!e) return null;
    const rows = await sbFetch(`usuarios_painel?email=eq.${enc(e)}&limit=1`);
    return rows && rows[0] ? rows[0] : null;
  } catch (err) {
    if (erroColunaOuTabelaAusente(err)) {
      const e = new Error('Tabela usuarios_painel ainda não criada.');
      e.tabelaAusente = true;
      throw e;
    }
    throw err;
  }
}

async function atualizarHashUsuarioPainel(usuarioId, novoHash) {
  try {
    if (!usuarioId || !novoHash) return false;
    await sbFetch(`usuarios_painel?id=eq.${enc(usuarioId)}`, {
      method: 'PATCH',
      body: { senha_hash: String(novoHash), updated_at: new Date().toISOString() }
    });
    return true;
  } catch (err) {
    console.error('Erro ao atualizar hash do usuário:', err.message);
    return false;
  }
}

function verificarRateLimitMemoria(chave, janelaSeg, limite) {
  const agora = Date.now();
  const janelaMs = janelaSeg * 1000;
  const atual = rateLimitMemoria.get(chave);
  if (!atual || (agora - atual.inicio) >= janelaMs) {
    rateLimitMemoria.set(chave, { contagem: 1, inicio: agora });
    if (rateLimitMemoria.size > 5000) {
      for (const [k, v] of rateLimitMemoria.entries()) {
        if ((agora - v.inicio) >= janelaMs) rateLimitMemoria.delete(k);
      }
    }
    return { permitido: true, restante: Math.max(0, limite - 1), retryAfterSeg: janelaSeg };
  }
  const novaContagem = atual.contagem + 1;
  atual.contagem = novaContagem;
  const restanteSeg = Math.max(1, Math.ceil((janelaMs - (agora - atual.inicio)) / 1000));
  return {
    permitido: novaContagem <= limite,
    restante: Math.max(0, limite - novaContagem),
    retryAfterSeg: restanteSeg
  };
}

async function verificarRateLimit(chave, janelaSeg = 900, limite = 5) {
  const keyClean = String(chave || '').slice(0, 200);
  if (!keyClean) return { permitido: false, restante: 0, retryAfterSeg: janelaSeg };
  try {
    const agoraMs = Date.now();
    const janelaMs = janelaSeg * 1000;
    const rows = await sbFetch(`rate_limits?chave=eq.${enc(keyClean)}&limit=1`);
    const reg = rows && rows[0] ? rows[0] : null;

    if (!reg || (agoraMs - new Date(reg.janela_inicio).getTime()) >= janelaMs) {
      await sbFetch('rate_limits?on_conflict=chave', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates',
        body: {
          chave: keyClean,
          contagem: 1,
          janela_inicio: new Date(agoraMs).toISOString(),
          updated_at: new Date(agoraMs).toISOString()
        }
      });
      return { permitido: true, restante: Math.max(0, limite - 1), retryAfterSeg: janelaSeg };
    }

    const novaContagem = Number(reg.contagem || 0) + 1;
    await sbFetch(`rate_limits?chave=eq.${enc(keyClean)}`, {
      method: 'PATCH',
      body: {
        contagem: novaContagem,
        updated_at: new Date(agoraMs).toISOString()
      }
    });
    const inicioMs = new Date(reg.janela_inicio).getTime();
    const retryAfterSeg = Math.max(1, Math.ceil((janelaMs - (agoraMs - inicioMs)) / 1000));
    return {
      permitido: novaContagem <= limite,
      restante: Math.max(0, limite - novaContagem),
      retryAfterSeg
    };
  } catch (err) {
    if (erroColunaOuTabelaAusente(err)) {
      return verificarRateLimitMemoria(keyClean, janelaSeg, limite);
    }
    console.error('Erro em verificarRateLimit:', err.message);
    return verificarRateLimitMemoria(keyClean, janelaSeg, limite);
  }
}

async function limparRateLimit(chave) {
  const keyClean = String(chave || '').slice(0, 200);
  rateLimitMemoria.delete(keyClean);
  try {
    await sbFetch(`rate_limits?chave=eq.${enc(keyClean)}`, { method: 'DELETE' });
  } catch (_err) {
    // Ignora caso a tabela ainda não exista
  }
}

async function expurgarMensagensAntigas(dias = 180) {
  const d = Math.max(30, Math.min(3650, Math.floor(Number(dias) || 180)));
  const corte = new Date(Date.now() - d * 24 * 60 * 60 * 1000).toISOString();
  try {
    const rows = await sbFetch(`mensagens?created_at=lt.${enc(corte)}`, {
      method: 'DELETE',
      prefer: 'return=representation'
    });
    return { dias: d, corte, removidas: Array.isArray(rows) ? rows.length : 0 };
  } catch (err) {
    if (erroColunaOuTabelaAusente(err)) return { dias: d, corte, removidas: 0 };
    throw err;
  }
}

async function expurgarRateLimitsAntigos(horas = 24) {
  const h = Math.max(1, Math.min(720, Math.floor(Number(horas) || 24)));
  const corte = new Date(Date.now() - h * 60 * 60 * 1000).toISOString();
  try {
    const rows = await sbFetch(`rate_limits?updated_at=lt.${enc(corte)}`, {
      method: 'DELETE',
      prefer: 'return=representation'
    });
    return { horas: h, corte, removidas: Array.isArray(rows) ? rows.length : 0 };
  } catch (err) {
    if (erroColunaOuTabelaAusente(err)) return { horas: h, corte, removidas: 0 };
    throw err;
  }
}

async function listarSessoesLoja(lojaId, limit = 100) {
  try {
    return (await sbFetch(`sessoes_whatsapp?loja_id=eq.${enc(lojaId)}&order=updated_at.desc&limit=${limit}`)) || [];
  } catch (err) {
    if (erroColunaOuTabelaAusente(err)) return [];
    throw err;
  }
}

async function registrarDemandaNaoAtendida(lojaId, item) {
  try {
    const nomeItem = String(item?.item || item?.item_solicitado || '').trim().slice(0, 140);
    if (!nomeItem) return null;
    const motivosValidos = new Set(['sem_estoque', 'fora_catalogo', 'sem_preco']);
    const motivo = motivosValidos.has(item?.motivo) ? item.motivo : 'sem_estoque';
    const payload = {
      loja_id: lojaId,
      telefone: item?.telefone || null,
      cliente: item?.cliente || 'Cliente WhatsApp',
      item_solicitado: nomeItem,
      sku_relacionado: item?.sku || item?.sku_relacionado || null,
      motivo
    };
    const rows = await sbFetch('demanda_nao_atendida', {
      method: 'POST',
      body: payload,
      prefer: 'return=representation'
    });
    return rows && rows[0] ? rows[0] : null;
  } catch (err) {
    if (erroColunaOuTabelaAusente(err)) return null;
    console.error('Erro ao registrar demanda não atendida:', err.message);
    return null;
  }
}

async function listarDemandaNaoAtendida(lojaId, limit = 120) {
  try {
    const filtroLoja = lojaId ? `loja_id=eq.${enc(lojaId)}&` : '';
    return (await sbFetch(`demanda_nao_atendida?${filtroLoja}order=created_at.desc&limit=${limit}`)) || [];
  } catch (err) {
    if (erroColunaOuTabelaAusente(err)) return [];
    return [];
  }
}

module.exports = {
  verificarPinPainel,
  listarLojas,
  obterLoja,
  atualizarLoja,
  incrementarSeqOrcamento,
  listarProdutos,
  atualizarPrecoProduto,
  alternarAtivoProduto,
  criarProduto,
  listarOrcamentos,
  listarOrcamentosTodasLojas,
  obterOrcamentoPorNumero,
  salvarOrcamento,
  atualizarOrcamento,
  obterSessao,
  salvarSessao,
  listarSessoesLoja,
  mensagemJaProcessada,
  registrarMensagem,
  listarMensagensRecentes,
  obterContadoresMensais,
  obterMetricasSemanais,
  jaEnviouResumoSemana,
  registrarResumoSemanal,
  obterUsuarioPainelPorEmail,
  atualizarHashUsuarioPainel,
  verificarRateLimit,
  limparRateLimit,
  expurgarMensagensAntigas,
  expurgarRateLimitsAntigos,
  registrarDemandaNaoAtendida,
  listarDemandaNaoAtendida
};
