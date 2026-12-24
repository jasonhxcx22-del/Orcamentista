'use strict';
/*
 * Webhook unificado de WhatsApp na Vercel.
 * Aceita automaticamente:
 * - Evolution API v2 (POST com event: "messages.upsert")
 * - Meta WhatsApp Cloud API (GET de verificação + POST com entry[].changes[])
 *
 * Fluxo comum: garante idempotência, interpreta texto/áudio/foto via Gemini 3.5 Flash-Lite
 * (com fallback regex), calcula preço determinístico via motor.js, grava no Supabase
 * e devolve a resposta no WhatsApp pelo provedor ativo (WHATSAPP_PROVIDER).
 */
const DB = require('../lib/supabase.js');
const WA = require('../lib/whatsapp.js');
const MotorServer = require('../lib/motor-server.js');

async function lerBodyBruto(req) {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  if (req.body && typeof req.body === 'object') return JSON.stringify(req.body);

  return await new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function ehPayloadEvolution(payload) {
  return Boolean(payload && (payload.event || (payload.instance && payload.data)));
}

function extrairMensagemEvolution(payload) {
  const evento = String(payload?.event || '').trim().toLowerCase().replace(/_/g, '.');
  if (evento !== 'messages.upsert') {
    return { tipo: 'ignorar', evento };
  }

  const data = Array.isArray(payload?.data) ? payload.data[0] : payload?.data;
  if (!data?.key) return { tipo: 'ignorar' };

  // Proteção contra loop: nunca responde às próprias mensagens enviadas pelo número.
  if (data.key.fromMe === true) return { tipo: 'fromMe' };

  const jidOriginal = String(data.key.remoteJid || '').trim();
  // Ignora grupos, transmissões e canais.
  if (jidOriginal.endsWith('@g.us') || jidOriginal.endsWith('@broadcast') || jidOriginal.endsWith('@newsletter')) {
    return { tipo: 'grupo_ou_status' };
  }

  // Na Evolution v2.4.0, remoteJid pode vir com o número real (@s.whatsapp.net) e remoteJidAlt com @lid (ou vice-versa).
  // Priorizamos sempre o número real (@s.whatsapp.net / @c.us); se só houver @lid, preservamos o sufixo para envio correto.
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
  if (!telefone) return { tipo: 'ignorar' };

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
  if (!value) return { tipo: 'ignorar' };
  if (value.statuses && !value.messages) return { tipo: 'status', statuses: value.statuses };

  const msg = value.messages?.[0];
  if (!msg) return { tipo: 'ignorar' };

  const contato = value.contacts?.[0];
  return {
    origem: 'meta',
    tipo: 'mensagem',
    waMessageId: msg.id,
    telefone: msg.from,
    nomeCliente: contato?.profile?.name || `Cliente ${String(msg.from || '').slice(-4)}`,
    msgType: msg.type,
    texto: msg.type === 'text' ? (msg.text?.body || '') : (msg.image?.caption || ''),
    mediaId: msg.type === 'audio' ? msg.audio?.id : msg.type === 'image' ? msg.image?.id : null
  };
}

function validarSegredoEvolution(req) {
  const esperado = String(process.env.EVOLUTION_WEBHOOK_SECRET || '').trim();
  if (!esperado) return true; // Opcional no teste inicial.
  const recebido = String(
    req.query?.secret
    || req.headers?.['x-webhook-secret']
    || req.headers?.apikey
    || ''
  ).trim();
  return recebido === esperado;
}

module.exports = async function handler(req, res) {
  // 1) Validação GET exigida pela Meta ao cadastrar o webhook (ou healthcheck simples).
  if (req.method === 'GET') {
    const mode = req.query?.['hub.mode'];
    const token = req.query?.['hub.verify_token'];
    const challenge = req.query?.['hub.challenge'];
    const verifyEsperado = process.env.WHATSAPP_VERIFY_TOKEN || '';

    if (mode === 'subscribe' && verifyEsperado && token === verifyEsperado) {
      return res.status(200).send(String(challenge || ''));
    }
    if (!mode) {
      return res.status(200).json({ ok: true, provedor: WA.getProvider() });
    }
    return res.status(403).json({ erro: 'Token de verificação inválido.' });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ erro: 'Método não permitido.' });
  }

  try {
    const rawBody = await lerBodyBruto(req);
    const payload = rawBody ? JSON.parse(rawBody) : {};
    const isEvolution = ehPayloadEvolution(payload);

    if (isEvolution) {
      if (!validarSegredoEvolution(req)) {
        return res.status(401).json({ erro: 'Segredo do webhook Evolution inválido.' });
      }
    } else if (!WA.validarAssinatura(rawBody, req.headers?.['x-hub-signature-256'])) {
      return res.status(401).json({ erro: 'Assinatura HMAC inválida.' });
    }

    const extraido = isEvolution
      ? extrairMensagemEvolution(payload)
      : extrairMensagemMeta(payload);

    if (extraido.tipo !== 'mensagem') {
      if (extraido.tipo === 'status' && Array.isArray(extraido.statuses)) {
        for (const st of extraido.statuses) {
          if (st.status === 'failed' || (Array.isArray(st.errors) && st.errors.length)) {
            console.error('WhatsApp entrega falhou:', JSON.stringify(st));
          } else {
            console.log('WhatsApp status:', JSON.stringify({ id: st.id, status: st.status, recipient_id: st.recipient_id }));
          }
        }
      }
      return res.status(200).json({ ok: true, ignorado: extraido.tipo });
    }

    const inicio = Date.now();
    const loja = await DB.obterLoja();
    if (!loja) {
      return res.status(500).json({ erro: 'Loja não encontrada no Supabase. Execute o script 001_schema_inicial.sql.' });
    }

    // Idempotência: evita responder duas vezes caso o provedor reenvie o webhook.
    const duplicada = await DB.mensagemJaProcessada(loja.id, extraido.waMessageId);
    if (duplicada) {
      return res.status(200).json({ ok: true, duplicada: true });
    }

    await WA.marcarComoLida(extraido.waMessageId);

    const [produtosRows, sessaoDb] = await Promise.all([
      DB.listarProdutos(loja.id),
      DB.obterSessao(loja.id, extraido.telefone)
    ]);

    // Se for áudio ou foto de caderno/planilha, baixa em base64 para enviar ao Gemini.
    let midia = null;
    if (extraido.msgType === 'audio' || extraido.msgType === 'image') {
      try {
        midia = isEvolution
          ? await WA.baixarMidiaEvolution(extraido.rawEvolutionData)
          : await WA.baixarMidiaBase64(extraido.mediaId);
      } catch (err) {
        console.error('Erro ao baixar mídia do WhatsApp:', err.message);
      }
    }

    const tipoDb = extraido.msgType === 'audio' ? 'audio' : extraido.msgType === 'image' ? 'image' : 'text';
    const resultado = await MotorServer.processarMensagemEntrada({
      loja,
      produtosRows,
      sessaoDb,
      texto: extraido.texto,
      midiaBase64: midia?.base64 || null,
      mimeType: midia?.mimeType || null,
      reservarNumeroOrcamento: () => DB.incrementarSeqOrcamento(loja.id)
    });

    const textoRegistrado = extraido.texto
      || (tipoDb === 'audio' ? `[Áudio] ${resultado.transcricao || ''}`.trim() : null)
      || (tipoDb === 'image' ? `[Foto] ${resultado.transcricao || ''}`.trim() : null)
      || '[Mensagem]';

    await DB.registrarMensagem(loja.id, {
      telefone: extraido.telefone,
      autor: 'cliente',
      tipo: tipoDb,
      texto: textoRegistrado,
      wa_message_id: extraido.waMessageId
    });

    // Atualiza estado da sessão do cliente.
    await DB.salvarSessao(loja.id, extraido.telefone, {
      nome_cliente: extraido.nomeCliente,
      pendentes: resultado.sessaoAtualizada.pendentes || null,
      numero_pendente: resultado.sessaoAtualizada.numeroPendente || null,
      ultimo: resultado.sessaoAtualizada.ultimo || null,
      com_atendente: resultado.sessaoAtualizada.comAtendente
    });

    const tempoSeg = Math.max(1, Math.round((Date.now() - inicio) / 1000));
    const ehCopiloto = Boolean(loja.copiloto);

    for (const ev of resultado.eventos) {
      if (ev.tipo === 'orcamento') {
        const resumo = ev.resumo || (ev.calc?.linhas || [])
          .slice(0, 2)
          .map((l) => `${String(l.qtd).replace('.', ',')} ${l.unidade} ${l.descricao.split('·')[0].trim()}`)
          .join(' · ') || 'Pedido em análise';
        const descontoCfg = Number(loja.desconto_vista || 0);
        await DB.salvarOrcamento(loja.id, {
          numero: ev.numero,
          telefone_cliente: extraido.telefone,
          cliente: extraido.nomeCliente,
          resumo,
          subtotal: ev.calc.subtotal,
          desconto: ev.calc.desconto,
          total: descontoCfg > 0 ? ev.calc.totalVista : ev.calc.subtotal,
          status: ehCopiloto ? 'Aguardando aprovação' : 'Enviado',
          tempo_resposta: ehCopiloto ? 0 : tempoSeg,
          historico: false,
          aprovado: !ehCopiloto,
          linhas: ev.calc.linhas,
          sem_preco: ev.calc.semPreco,
          avisos: ev.calc.avisos,
          texto_whatsapp: ev.texto
        });
      } else if (ev.tipo === 'fechar' && ev.numero) {
        await DB.atualizarOrcamento(loja.id, ev.numero, { status: 'Fechado' });
      } else if (ev.tipo === 'atendente' && ev.numero) {
        await DB.atualizarOrcamento(loja.id, ev.numero, { status: 'Com atendente' });
      }
    }

    for (const respTexto of resultado.respostas) {
      const waResp = await WA.enviarTexto(extraido.telefone, respTexto);
      console.log('WhatsApp enviado:', JSON.stringify({ provedor: WA.getProvider(), para: extraido.telefone, waResp }));
      await DB.registrarMensagem(loja.id, {
        telefone: extraido.telefone,
        autor: 'bot',
        tipo: 'text',
        texto: respTexto
      });
    }

    return res.status(200).json({ ok: true, provedor: WA.getProvider(), respostas: resultado.respostas.length });
  } catch (err) {
    console.error('Erro no webhook WhatsApp:', err);
    return res.status(200).json({ ok: false, erro: err.message });
  }
};
