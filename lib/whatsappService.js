'use strict';
/*
 * FerroFlow — Camada de WhatsApp desacoplada por loja (whatsappService).
 *
 * Provedores suportados:
 * - 'evolution' (padrão principal na VPS Hostinger KVM 2 + EasyPanel/Docker, custo fixo sem taxa por msg)
 *               Suporta simulação de digitação ("composing" / typing) e envio natural em sequência.
 * - 'meta'      (WhatsApp Cloud API oficial — Graph API v21.0, pronto para plugar por loja)
 * - 'zapi'      (Z-API — alternativa rápida por instância)
 *
 * Credenciais são resolvidas primeiro pelos campos da loja no Supabase (multi-tenant)
 * e, caso vazios, caem automaticamente nas variáveis de ambiente.
 */
const crypto = require('crypto');

const GRAPH_VERSION = 'v21.0';

function dormir(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function getProvider(loja = null) {
  const porLoja = String(loja?.whatsapp_provider || loja?.whatsappProvider || '').trim().toLowerCase();
  if (porLoja === 'evolution' || porLoja === 'meta' || porLoja === 'zapi') return porLoja;

  const porEnv = String(process.env.WHATSAPP_PROVIDER || '').trim().toLowerCase();
  if (porEnv === 'evolution' || porEnv === 'meta' || porEnv === 'zapi') return porEnv;

  if (process.env.EVOLUTION_API_URL) return 'evolution';
  if (process.env.ZAPI_INSTANCE_ID && process.env.ZAPI_TOKEN) return 'zapi';
  return 'meta';
}

function getEvolutionConfig(loja = null) {
  const url = String(loja?.whatsapp_api_url || process.env.EVOLUTION_API_URL || '').trim().replace(/\/+$/, '');
  const apiKey = String(loja?.whatsapp_api_key || process.env.EVOLUTION_API_KEY || '').trim();
  const instance = String(loja?.whatsapp_instance || process.env.EVOLUTION_INSTANCE || 'MetalFlow').trim();
  if (!url || !apiKey) {
    throw new Error('Credenciais da Evolution API não configuradas (EVOLUTION_API_URL / EVOLUTION_API_KEY).');
  }
  return { url, apiKey, instance };
}

function getMetaConfig(loja = null) {
  const token = String(loja?.whatsapp_api_key || process.env.WHATSAPP_TOKEN || '').trim();
  const phoneNumberId = String(loja?.whatsapp_phone_number_id || process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  if (!token || !phoneNumberId) {
    throw new Error('Credenciais da Meta Cloud API não configuradas (WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID).');
  }
  return { token, phoneNumberId };
}

function getZapiConfig(loja = null) {
  const baseUrl = String(loja?.whatsapp_api_url || process.env.ZAPI_BASE_URL || 'https://api.z-api.io').trim().replace(/\/+$/, '');
  const instanceId = String(loja?.whatsapp_instance || process.env.ZAPI_INSTANCE_ID || '').trim();
  const token = String(loja?.whatsapp_api_key || process.env.ZAPI_TOKEN || '').trim();
  const clientToken = String(process.env.ZAPI_CLIENT_TOKEN || '').trim();
  if (!instanceId || !token) {
    throw new Error('Credenciais da Z-API não configuradas (ZAPI_INSTANCE_ID / ZAPI_TOKEN).');
  }
  return { baseUrl, instanceId, token, clientToken };
}

function normalizarDestinoEvolution(telefone) {
  const rawTel = String(telefone || '').trim();
  // Na Evolution v2.4.0, se só existir Linked ID (@lid), preserva o sufixo completo.
  if (rawTel.endsWith('@lid')) return rawTel;
  return rawTel.replace(/@.*/, '').replace(/\D/g, '');
}

function alternarNonoDigitoBR(telefone) {
  const digitos = String(telefone || '').replace(/\D/g, '');
  if (!digitos.startsWith('55')) return null;
  if (digitos.length === 12) return `${digitos.slice(0, 4)}9${digitos.slice(4)}`;
  if (digitos.length === 13 && digitos[4] === '9') return `${digitos.slice(0, 4)}${digitos.slice(5)}`;
  return null;
}

const MAX_AUDIO_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const MEDIA_TIMEOUT_MS = 12000;

function compararSeguro(a, b) {
  const ha = crypto.createHash('sha256').update(String(a ?? ''), 'utf8').digest();
  const hb = crypto.createHash('sha256').update(String(b ?? ''), 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

function erroMidiaGrande(limiteBytes) {
  const err = new Error(`Mídia excede o limite máximo permitido (${Math.round(limiteBytes / 1024 / 1024)} MB).`);
  err.codigo = 'MIDIA_MUITO_GRANDE';
  return err;
}

function limitePorMime(mimeType) {
  return String(mimeType || '').toLowerCase().startsWith('audio/') ? MAX_AUDIO_BYTES : MAX_IMAGE_BYTES;
}

function bytesDeBase64(b64) {
  const limpo = String(b64 || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  return Math.floor((limpo.length * 3) / 4);
}

function validarAssinatura(rawBody, signatureHeader, appSecret = process.env.WHATSAPP_APP_SECRET) {
  // Fail-closed: sem WHATSAPP_APP_SECRET configurado, nunca aceita webhook
  const secret = String(appSecret || '').trim();
  if (!secret) return false;
  if (!signatureHeader || typeof signatureHeader !== 'string' || !signatureHeader.startsWith('sha256=')) {
    return false;
  }

  const esperada = 'sha256=' + crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  return compararSeguro(signatureHeader, esperada);
}

function validarSegredoEvolution(req) {
  // Fail-closed: sem EVOLUTION_WEBHOOK_SECRET configurado, nunca aceita webhook
  const esperado = String(process.env.EVOLUTION_WEBHOOK_SECRET || '').trim();
  if (!esperado) return false;
  // Apenas via header (nunca query string, que vaza em logs de acesso)
  const recebido = String(
    req.headers?.['x-webhook-secret']
    || req.headers?.apikey
    || ''
  ).trim();
  if (!recebido) return false;
  return compararSeguro(recebido, esperado);
}

function validarSegredoZapi(req) {
  const esperado = String(process.env.ZAPI_WEBHOOK_SECRET || process.env.EVOLUTION_WEBHOOK_SECRET || '').trim();
  if (!esperado) return false;
  const recebido = String(
    req.headers?.['x-webhook-secret']
    || req.headers?.['client-token']
    || ''
  ).trim();
  if (!recebido) return false;
  return compararSeguro(recebido, esperado);
}

function detectarProvedorWebhook(payload) {
  if (payload && Array.isArray(payload.entry)) return 'meta';
  if (payload && (payload.event || (payload.instance && payload.data))) return 'evolution';
  if (payload && (payload.instanceId || payload.type === 'ReceivedCallback') && payload.phone) return 'zapi';
  return 'meta';
}

function extrairMensagemEvolution(payload) {
  const evento = String(payload?.event || '').trim().toLowerCase().replace(/_/g, '.');
  if (evento !== 'messages.upsert') {
    return { origem: 'evolution', tipo: 'ignorar', evento };
  }

  const data = Array.isArray(payload?.data) ? payload.data[0] : payload?.data;
  if (!data?.key) return { origem: 'evolution', tipo: 'ignorar' };

  if (data.key.fromMe === true) return { origem: 'evolution', tipo: 'fromMe' };

  const jidOriginal = String(data.key.remoteJid || '').trim();
  if (jidOriginal.endsWith('@g.us') || jidOriginal.endsWith('@broadcast') || jidOriginal.endsWith('@newsletter')) {
    return { origem: 'evolution', tipo: 'grupo_ou_status' };
  }

  // Prioriza sempre número real (@s.whatsapp.net / @c.us); se só existir @lid, preserva o sufixo.
  const candidatosJid = [data.key.remoteJid, data.key.remoteJidAlt, data.key.senderPn]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  const jidNumero = candidatosJid.find((j) => j.endsWith('@s.whatsapp.net') || j.endsWith('@c.us'));
  const jidLid = candidatosJid.find((j) => j.endsWith('@lid'));

  let telefone = '';
  if (jidNumero) {
    telefone = jidNumero.replace(/@.*/, '').replace(/\D/g, '');
  } else if (jidLid) {
    telefone = jidLid;
  } else {
    telefone = jidOriginal.replace(/@.*/, '').replace(/\D/g, '');
  }
  if (!telefone) return { origem: 'evolution', tipo: 'ignorar' };

  const msg = data.message || {};
  const texto =
    msg.conversation
    || msg.extendedTextMessage?.text
    || msg.imageMessage?.caption
    || '';

  const msgType = msg.audioMessage ? 'audio' : msg.imageMessage ? 'image' : 'text';

  return {
    origem: 'evolution',
    tipo: 'mensagem',
    instanceName: payload.instance || null,
    waMessageId: data.key.id || null,
    telefone,
    nomeCliente: data.pushName || `Cliente ${telefone.replace(/\D/g, '').slice(-4)}`,
    msgType,
    texto,
    rawEvolutionData: data
  };
}

function extrairMensagemMeta(payload) {
  const entry = payload?.entry?.[0];
  const change = entry?.changes?.[0];
  const value = change?.value;
  if (!value) return { origem: 'meta', tipo: 'ignorar' };
  if (value.statuses && !value.messages) return { origem: 'meta', tipo: 'status', statuses: value.statuses };

  const msg = value.messages?.[0];
  if (!msg) return { origem: 'meta', tipo: 'ignorar' };

  const contato = value.contacts?.[0];
  return {
    origem: 'meta',
    tipo: 'mensagem',
    phoneNumberId: value.metadata?.phone_number_id || null,
    waMessageId: msg.id,
    telefone: msg.from,
    nomeCliente: contato?.profile?.name || `Cliente ${String(msg.from || '').slice(-4)}`,
    msgType: msg.type,
    texto: msg.type === 'text' ? (msg.text?.body || '') : (msg.image?.caption || ''),
    mediaId: msg.type === 'audio' ? msg.audio?.id : msg.type === 'image' ? msg.image?.id : null
  };
}

function extrairMensagemZapi(payload) {
  if (!payload || payload.fromMe === true || payload.isGroup === true) {
    return { origem: 'zapi', tipo: payload?.fromMe ? 'fromMe' : 'ignorar' };
  }
  const telefone = String(payload.phone || '').replace(/\D/g, '');
  if (!telefone) return { origem: 'zapi', tipo: 'ignorar' };

  const msgType = payload.audio?.audioUrl ? 'audio' : payload.image?.imageUrl ? 'image' : 'text';
  const texto = payload.text?.message || payload.image?.caption || '';

  return {
    origem: 'zapi',
    tipo: 'mensagem',
    instanceName: payload.instanceId || null,
    waMessageId: payload.messageId || null,
    telefone,
    nomeCliente: payload.senderName || payload.chatName || `Cliente ${telefone.slice(-4)}`,
    msgType,
    texto,
    mediaUrl: payload.audio?.audioUrl || payload.image?.imageUrl || null,
    mediaMimeType: payload.audio?.mimeType || payload.image?.mimeType || null
  };
}

function extrairMensagemWebhook(payload) {
  const provedor = detectarProvedorWebhook(payload);
  if (provedor === 'evolution') return extrairMensagemEvolution(payload);
  if (provedor === 'zapi') return extrairMensagemZapi(payload);
  return extrairMensagemMeta(payload);
}

// ==============================================================================
// Presença ("digitando...") e Envios por provedor
// ==============================================================================
async function enviarPresencaEvolution(telefone, delayMs = 900, loja = null) {
  try {
    const { url, apiKey, instance } = getEvolutionConfig(loja);
    const numero = normalizarDestinoEvolution(telefone);
    await fetch(`${url}/chat/sendPresence/${encodeURIComponent(instance)}`, {
      method: 'POST',
      headers: {
        apikey: apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        number: numero,
        presence: 'composing',
        delay: Math.max(300, Math.min(2500, Math.round(delayMs)))
      })
    });
  } catch (_err) {
    // Falha no indicador de "digitando..." nunca deve bloquear o envio real.
  }
}

async function enviarTextoEvolution(telefone, texto, loja = null, { delayMs = 0 } = {}) {
  const { url, apiKey, instance } = getEvolutionConfig(loja);
  const numero = normalizarDestinoEvolution(telefone);
  const bodyStr = String(texto || '').slice(0, 4096);

  const payload = {
    number: numero,
    text: bodyStr
  };
  if (delayMs > 0) {
    payload.delay = Math.min(2000, Math.round(delayMs));
    payload.presence = 'composing';
  }

  const resp = await fetch(`${url}/message/sendText/${encodeURIComponent(instance)}`, {
    method: 'POST',
    headers: {
      apikey: apiKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(`Erro ao enviar WhatsApp via Evolution (${resp.status}): ${JSON.stringify(data).slice(0, 300)}`);
  }
  return data;
}

async function enviarTextoMetaRaw(telefone, texto, loja = null) {
  const { token, phoneNumberId } = getMetaConfig(loja);
  const bodyStr = String(texto || '').slice(0, 4096);
  const resp = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: String(telefone || '').replace(/\D/g, ''),
      type: 'text',
      text: { preview_url: false, body: bodyStr }
    })
  });
  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, data };
}

async function enviarTextoMeta(telefone, texto, loja = null) {
  let resultado = await enviarTextoMetaRaw(telefone, texto, loja);
  if (!resultado.ok && resultado.status === 400 && resultado.data?.error?.code === 131030) {
    const alt = alternarNonoDigitoBR(telefone);
    if (alt) resultado = await enviarTextoMetaRaw(alt, texto, loja);
  }
  if (!resultado.ok) {
    throw new Error(`Erro ao enviar WhatsApp via Meta (${resultado.status}): ${JSON.stringify(resultado.data).slice(0, 300)}`);
  }
  return resultado.data;
}

async function enviarTextoZapi(telefone, texto, loja = null) {
  const { baseUrl, instanceId, token, clientToken } = getZapiConfig(loja);
  const phone = String(telefone || '').replace(/\D/g, '');
  const message = String(texto || '').slice(0, 4096);
  const headers = { 'Content-Type': 'application/json' };
  if (clientToken) headers['Client-Token'] = clientToken;

  const resp = await fetch(`${baseUrl}/instances/${encodeURIComponent(instanceId)}/token/${encodeURIComponent(token)}/send-text`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ phone, message })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(`Erro ao enviar WhatsApp via Z-API (${resp.status}): ${JSON.stringify(data).slice(0, 300)}`);
  }
  return data;
}

async function enviarTexto(telefone, texto, loja = null, opcoes = {}) {
  const provider = getProvider(loja);
  if (provider === 'evolution') return enviarTextoEvolution(telefone, texto, loja, opcoes);
  if (provider === 'zapi') return enviarTextoZapi(telefone, texto, loja);
  return enviarTextoMeta(telefone, texto, loja);
}

/*
 * Envio natural e humanizado em sequência (pensado para Evolution API sem custo por msg).
 * Limita o atraso total para respeitar com folga o timeout serverless da Vercel (30s).
 */
async function enviarMensagensSequenciais(telefone, mensagens, loja = null) {
  const lista = (mensagens || [])
    .map((m) => String(m || '').trim())
    .filter(Boolean)
    .slice(0, 3);
  if (!lista.length) return [];

  const provider = getProvider(loja);
  const resultados = [];

  if (provider === 'evolution') {
    for (let i = 0; i < lista.length; i++) {
      const txt = lista[i];
      const delayMs = Math.min(1300, Math.max(600, txt.length * 12));
      await enviarPresencaEvolution(telefone, delayMs, loja);
      const waResp = await enviarTextoEvolution(telefone, txt, loja, { delayMs });
      resultados.push({ texto: txt, waResp });
      if (i < lista.length - 1) {
        await dormir(350);
      }
    }
    return resultados;
  }

  // Meta / Z-API: também entrega normalmente; na Meta evita múltiplos balões se houver >1
  // juntando somente quando o provedor cobra por mensagem (opcional no futuro).
  const paraEnviar = provider === 'meta' && lista.length > 1 ? [lista.join('\n\n')] : lista;
  for (const txt of paraEnviar) {
    const waResp = await enviarTexto(telefone, txt, loja);
    resultados.push({ texto: txt, waResp });
  }
  return resultados;
}

async function marcarComoLida(messageId, loja = null) {
  if (getProvider(loja) !== 'meta' || !messageId) return;
  try {
    const { token, phoneNumberId } = getMetaConfig(loja);
    await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: messageId
      })
    });
  } catch (_err) {
    // Recibo de leitura nunca deve bloquear o atendimento.
  }
}

// ==============================================================================
// Download de mídia (áudio e foto de caderno/planilha)
// ==============================================================================
async function fetchComTimeout(url, options = {}, timeoutMs = MEDIA_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function baixarMidiaEvolution(dataObj, loja = null) {
  if (!dataObj) return null;
  const mimePadrao =
    dataObj?.message?.audioMessage?.mimetype
    || dataObj?.message?.imageMessage?.mimetype
    || 'application/octet-stream';
  const mimeLimpo = String(mimePadrao).split(';')[0].trim();
  const limiteBytes = limitePorMime(mimeLimpo);

  if (dataObj?.message?.base64) {
    if (bytesDeBase64(dataObj.message.base64) > limiteBytes) {
      throw erroMidiaGrande(limiteBytes);
    }
    return {
      base64: dataObj.message.base64,
      mimeType: mimeLimpo
    };
  }

  const { url, apiKey, instance } = getEvolutionConfig(loja);
  const resp = await fetchComTimeout(`${url}/chat/getBase64FromMediaMessage/${encodeURIComponent(instance)}`, {
    method: 'POST',
    headers: {
      apikey: apiKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      message: { key: dataObj.key, message: dataObj.message },
      convertToMp4: false
    })
  });
  if (!resp.ok) {
    throw new Error(`Falha ao obter mídia na Evolution (${resp.status}).`);
  }
  const data = await resp.json().catch(() => ({}));
  if (!data?.base64) return null;
  const mimeFinal = String(data.mimetype || mimeLimpo).split(';')[0].trim();
  const limiteFinal = limitePorMime(mimeFinal);
  if (bytesDeBase64(data.base64) > limiteFinal) {
    throw erroMidiaGrande(limiteFinal);
  }
  return {
    base64: data.base64,
    mimeType: mimeFinal
  };
}

async function baixarMidiaBase64(mediaId, loja = null) {
  if (!mediaId) return null;
  const { token } = getMetaConfig(loja);
  const metaResp = await fetchComTimeout(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(mediaId)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!metaResp.ok) throw new Error(`Falha ao obter metadados da mídia (${metaResp.status}).`);
  const meta = await metaResp.json();
  if (!meta?.url) return null;

  const mimeMeta = String(meta.mime_type || 'application/octet-stream').split(';')[0].trim();
  const limiteBytes = limitePorMime(mimeMeta);
  if (Number(meta.file_size || 0) > limiteBytes) {
    throw erroMidiaGrande(limiteBytes);
  }

  const binResp = await fetchComTimeout(meta.url, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!binResp.ok) throw new Error(`Falha ao baixar binário da mídia (${binResp.status}).`);
  const contentLength = Number(binResp.headers.get('content-length') || 0);
  if (contentLength > limiteBytes) {
    throw erroMidiaGrande(limiteBytes);
  }
  const arrayBuffer = await binResp.arrayBuffer();
  if (arrayBuffer.byteLength > limiteBytes) {
    throw erroMidiaGrande(limiteBytes);
  }
  return {
    base64: Buffer.from(arrayBuffer).toString('base64'),
    mimeType: String(meta.mime_type || binResp.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim()
  };
}

async function baixarMidiaUrl(mediaUrl, mimeFallback = 'application/octet-stream') {
  if (!mediaUrl) return null;
  const limiteFallback = limitePorMime(mimeFallback);
  const resp = await fetchComTimeout(mediaUrl);
  if (!resp.ok) throw new Error(`Falha ao baixar mídia externa (${resp.status}).`);
  const mimeFinal = String(resp.headers.get('content-type') || mimeFallback).split(';')[0].trim();
  const limiteBytes = Math.min(limiteFallback, limitePorMime(mimeFinal));
  const contentLength = Number(resp.headers.get('content-length') || 0);
  if (contentLength > limiteBytes) {
    throw erroMidiaGrande(limiteBytes);
  }
  const buf = await resp.arrayBuffer();
  if (buf.byteLength > limiteBytes) {
    throw erroMidiaGrande(limiteBytes);
  }
  return {
    base64: Buffer.from(buf).toString('base64'),
    mimeType: mimeFinal
  };
}

async function baixarMidia(extraido, loja = null) {
  if (!extraido) return null;
  if (extraido.origem === 'evolution') return baixarMidiaEvolution(extraido.rawEvolutionData, loja);
  if (extraido.origem === 'zapi') return baixarMidiaUrl(extraido.mediaUrl, extraido.mediaMimeType || 'application/octet-stream');
  return baixarMidiaBase64(extraido.mediaId, loja);
}

module.exports = {
  getProvider,
  validarAssinatura,
  validarSegredoEvolution,
  validarSegredoZapi,
  detectarProvedorWebhook,
  extrairMensagemWebhook,
  extrairMensagemEvolution,
  extrairMensagemMeta,
  extrairMensagemZapi,
  enviarPresencaEvolution,
  enviarTexto,
  enviarTextoEvolution,
  enviarTextoMeta,
  enviarTextoZapi,
  enviarMensagensSequenciais,
  marcarComoLida,
  baixarMidia,
  baixarMidiaBase64,
  baixarMidiaEvolution
};
