'use strict';
/*
 * Camada unificada de envio/leitura de WhatsApp.
 * Suporta dois provedores (controlado por WHATSAPP_PROVIDER):
 * - 'evolution': Evolution API v2 (QR Code / VPS / EasyPanel)
 * - 'meta': WhatsApp Cloud API oficial (Meta Graph API v21.0)
 *
 * Se WHATSAPP_PROVIDER não for definido, usa 'evolution' quando EVOLUTION_API_URL
 * estiver preenchida; caso contrário, usa 'meta'.
 */
const crypto = require('crypto');

const GRAPH_VERSION = 'v21.0';

function getProvider() {
  const p = String(process.env.WHATSAPP_PROVIDER || '').trim().toLowerCase();
  if (p === 'evolution' || p === 'meta') return p;
  if (process.env.EVOLUTION_API_URL) return 'evolution';
  return 'meta';
}

function getWhatsAppEnv() {
  const token = process.env.WHATSAPP_TOKEN || '';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  if (!token || !phoneNumberId) {
    throw new Error('Variáveis WHATSAPP_TOKEN e WHATSAPP_PHONE_NUMBER_ID não configuradas.');
  }
  return { token, phoneNumberId };
}

function getEvolutionEnv() {
  const url = String(process.env.EVOLUTION_API_URL || '').trim().replace(/\/+$/, '');
  const apiKey = String(process.env.EVOLUTION_API_KEY || '').trim();
  const instance = String(process.env.EVOLUTION_INSTANCE || 'ferro-aco-jc').trim();
  if (!url || !apiKey) {
    throw new Error('Variáveis EVOLUTION_API_URL e EVOLUTION_API_KEY não configuradas.');
  }
  return { url, apiKey, instance };
}

function validarAssinatura(rawBody, signatureHeader, appSecret = process.env.WHATSAPP_APP_SECRET) {
  if (!appSecret) return true; // Opcional no teste inicial com número de teste da Meta.
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;

  const esperada = 'sha256=' + crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex');

  const a = Buffer.from(signatureHeader);
  const b = Buffer.from(esperada);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function alternarNonoDigitoBR(telefone) {
  const digitos = String(telefone || '').replace(/\D/g, '');
  if (!digitos.startsWith('55')) return null;
  if (digitos.length === 12) {
    return `${digitos.slice(0, 4)}9${digitos.slice(4)}`;
  }
  if (digitos.length === 13 && digitos[4] === '9') {
    return `${digitos.slice(0, 4)}${digitos.slice(5)}`;
  }
  return null;
}

async function enviarTextoMetaRaw(telefone, texto) {
  const { token, phoneNumberId } = getWhatsAppEnv();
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
      to: telefone,
      type: 'text',
      text: {
        preview_url: false,
        body: bodyStr
      }
    })
  });

  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, data };
}

async function enviarTextoEvolution(telefone, texto) {
  const { url, apiKey, instance } = getEvolutionEnv();
  const rawTel = String(telefone || '').trim();
  // Se o destinatário vier apenas como @lid (Linked ID), preserva o sufixo para a Evolution resolver corretamente.
  const numero = rawTel.endsWith('@lid')
    ? rawTel
    : rawTel.replace(/@.*/, '').replace(/\D/g, '');
  const bodyStr = String(texto || '').slice(0, 4096);

  const resp = await fetch(`${url}/message/sendText/${encodeURIComponent(instance)}`, {
    method: 'POST',
    headers: {
      apikey: apiKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      number: numero,
      text: bodyStr
    })
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(`Erro ao enviar WhatsApp via Evolution (${resp.status}): ${JSON.stringify(data).slice(0, 300)}`);
  }
  return data;
}

async function enviarTexto(telefone, texto) {
  if (getProvider() === 'evolution') {
    return enviarTextoEvolution(telefone, texto);
  }

  let resultado = await enviarTextoMetaRaw(telefone, texto);

  // Erro #131030 em números brasileiros costuma ser divergência do 9º dígito na lista de testes da Meta.
  if (!resultado.ok && resultado.status === 400 && resultado.data?.error?.code === 131030) {
    const alt = alternarNonoDigitoBR(telefone);
    if (alt) {
      resultado = await enviarTextoMetaRaw(alt, texto);
    }
  }

  if (!resultado.ok) {
    throw new Error(`Erro ao enviar WhatsApp (${resultado.status}): ${JSON.stringify(resultado.data).slice(0, 300)}`);
  }
  return resultado.data;
}

async function marcarComoLida(messageId) {
  if (getProvider() === 'evolution') return; // Evolution não precisa de read receipt manual neste fluxo.
  if (!messageId) return;
  try {
    const { token, phoneNumberId } = getWhatsAppEnv();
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
    // Falha no recibo de leitura não deve impedir o orçamento.
  }
}

async function baixarMidiaBase64(mediaId) {
  if (!mediaId) return null;
  const { token } = getWhatsAppEnv();

  const metaResp = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${mediaId}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!metaResp.ok) {
    throw new Error(`Falha ao obter metadados da mídia (${metaResp.status}).`);
  }
  const meta = await metaResp.json();
  if (!meta?.url) return null;

  const binResp = await fetch(meta.url, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!binResp.ok) {
    throw new Error(`Falha ao baixar binário da mídia (${binResp.status}).`);
  }

  const arrayBuffer = await binResp.arrayBuffer();
  return {
    base64: Buffer.from(arrayBuffer).toString('base64'),
    mimeType: meta.mime_type || binResp.headers.get('content-type') || 'application/octet-stream'
  };
}

async function baixarMidiaEvolution(dataObj) {
  if (!dataObj) return null;
  const mimePadrao =
    dataObj?.message?.audioMessage?.mimetype
    || dataObj?.message?.imageMessage?.mimetype
    || 'application/octet-stream';

  // Quando "Webhook Base64" estiver ligado na Evolution, a mídia já vem pronta no payload.
  if (dataObj?.message?.base64) {
    return {
      base64: dataObj.message.base64,
      mimeType: mimePadrao.split(';')[0].trim()
    };
  }

  const { url, apiKey, instance } = getEvolutionEnv();
  const resp = await fetch(`${url}/chat/getBase64FromMediaMessage/${encodeURIComponent(instance)}`, {
    method: 'POST',
    headers: {
      apikey: apiKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      message: {
        key: dataObj.key,
        message: dataObj.message
      },
      convertToMp4: false
    })
  });

  if (!resp.ok) {
    throw new Error(`Falha ao obter mídia na Evolution (${resp.status}).`);
  }
  const data = await resp.json().catch(() => ({}));
  if (!data?.base64) return null;

  const mime = data.mimetype || mimePadrao;
  return {
    base64: data.base64,
    mimeType: String(mime).split(';')[0].trim()
  };
}

module.exports = {
  getProvider,
  validarAssinatura,
  enviarTexto,
  marcarComoLida,
  baixarMidiaBase64,
  baixarMidiaEvolution
};
