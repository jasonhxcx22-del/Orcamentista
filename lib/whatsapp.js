'use strict';
/*
 * Cliente oficial da WhatsApp Cloud API (Meta Graph API v21.0).
 * Responsável por validar assinatura do webhook, enviar texto, marcar leitura
 * e baixar mídias (áudio / foto de caderno) para enviar ao Gemini.
 */
const crypto = require('crypto');

const GRAPH_VERSION = 'v21.0';

function getWhatsAppEnv() {
  const token = process.env.WHATSAPP_TOKEN || '';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  if (!token || !phoneNumberId) {
    throw new Error('Variáveis WHATSAPP_TOKEN e WHATSAPP_PHONE_NUMBER_ID não configuradas.');
  }
  return { token, phoneNumberId };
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
    // 55 + DDD (2) + 8 dígitos -> adiciona o 9
    return `${digitos.slice(0, 4)}9${digitos.slice(4)}`;
  }
  if (digitos.length === 13 && digitos[4] === '9') {
    // 55 + DDD (2) + 9 + 8 dígitos -> remove o 9
    return `${digitos.slice(0, 4)}${digitos.slice(5)}`;
  }
  return null;
}

async function enviarTextoRaw(telefone, texto) {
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

async function enviarTexto(telefone, texto) {
  let resultado = await enviarTextoRaw(telefone, texto);

  // Erro #131030 em números brasileiros costuma ser divergência do 9º dígito na lista de testes da Meta.
  if (!resultado.ok && resultado.status === 400 && resultado.data?.error?.code === 131030) {
    const alt = alternarNonoDigitoBR(telefone);
    if (alt) {
      resultado = await enviarTextoRaw(alt, texto);
    }
  }

  if (!resultado.ok) {
    throw new Error(`Erro ao enviar WhatsApp (${resultado.status}): ${JSON.stringify(resultado.data).slice(0, 300)}`);
  }
  return resultado.data;
}

async function marcarComoLida(messageId) {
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

module.exports = {
  validarAssinatura,
  enviarTexto,
  marcarComoLida,
  baixarMidiaBase64
};
