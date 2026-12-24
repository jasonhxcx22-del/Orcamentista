'use strict';
/*
 * Cliente REST enxuto para o Supabase (sem dependências externas).
 * Usa exclusivamente SUPABASE_SERVICE_ROLE_KEY no servidor (Vercel Serverless).
 * NUNCA importar este arquivo no frontend.
 */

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
  // Chaves novas (sb_secret_ / sb_publishable_) não são JWT e devem ir apenas no header apikey.
  // Chaves legadas (eyJ...) continuam recebendo Authorization: Bearer.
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
    throw new Error(`Erro Supabase (${resp.status}) em ${method} ${path}: ${text.slice(0, 300)}`);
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

function verificarPinPainel(req) {
  const pinEsperado = (process.env.PAINEL_PIN || '').trim();
  if (!pinEsperado) return true;
  const recebido = String(req.headers?.['x-painel-pin'] || '').trim();
  return recebido === pinEsperado;
}

async function obterLoja(slug = process.env.LOJA_SLUG || 'ferro-aco-jc') {
  const rows = await sbFetch(`lojas?slug=eq.${enc(slug)}&limit=1`);
  return rows && rows[0] ? rows[0] : null;
}

async function atualizarLoja(lojaId, patch) {
  const dados = { ...patch, updated_at: new Date().toISOString() };
  const rows = await sbFetch(`lojas?id=eq.${enc(lojaId)}`, {
    method: 'PATCH',
    body: dados,
    prefer: 'return=representation'
  });
  return rows && rows[0] ? rows[0] : null;
}

async function incrementarSeqOrcamento(lojaId) {
  // Busca o valor atual e tenta incremento otimista (para MVP de loja única é seguro e simples).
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

async function listarProdutos(lojaId) {
  return (await sbFetch(`produtos?loja_id=eq.${enc(lojaId)}&ativo=eq.true&order=cat.asc,id.asc`)) || [];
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

async function listarOrcamentos(lojaId, limit = 100) {
  return (await sbFetch(`orcamentos?loja_id=eq.${enc(lojaId)}&order=created_at.desc&limit=${limit}`)) || [];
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
    com_atendente: false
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
    updated_at: new Date().toISOString()
  };
  const rows = await sbFetch('sessoes_whatsapp?on_conflict=loja_id,telefone', {
    method: 'POST',
    body: payload,
    prefer: 'resolution=merge-duplicates,return=representation'
  });
  return rows && rows[0] ? rows[0] : null;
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

async function listarMensagensRecentes(lojaId, telefone = null, limit = 80) {
  const filtroTel = telefone ? `&telefone=eq.${enc(telefone)}` : '';
  const rows = (await sbFetch(`mensagens?loja_id=eq.${enc(lojaId)}${filtroTel}&order=created_at.desc&limit=${limit}`)) || [];
  return rows.reverse();
}

module.exports = {
  verificarPinPainel,
  obterLoja,
  atualizarLoja,
  incrementarSeqOrcamento,
  listarProdutos,
  atualizarPrecoProduto,
  listarOrcamentos,
  obterOrcamentoPorNumero,
  salvarOrcamento,
  atualizarOrcamento,
  obterSessao,
  salvarSessao,
  mensagemJaProcessada,
  registrarMensagem,
  listarMensagensRecentes
};
