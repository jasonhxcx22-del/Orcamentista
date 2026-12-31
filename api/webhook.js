'use strict';
/*
 * FerroFlow — Webhook unificado de WhatsApp na Vercel.
 * Usa lib/whatsappService.js (Evolution API como padrão com typing/delay e sequência natural;
 * abstração pronta para Meta Cloud API e Z-API por loja).
 */
const DB = require('../lib/supabase.js');
const WA = require('../lib/whatsappService.js');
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

module.exports = async function handler(req, res) {
  if (req.method === 'GET') {
    const mode = req.query?.['hub.mode'];
    const token = req.query?.['hub.verify_token'];
    const challenge = req.query?.['hub.challenge'];
    const verifyEsperado = process.env.WHATSAPP_VERIFY_TOKEN || '';

    if (mode === 'subscribe' && verifyEsperado && token === verifyEsperado) {
      return res.status(200).send(String(challenge || ''));
    }
    if (!mode) {
      return res.status(200).json({ ok: true, servico: 'OrçaMetal', provedorPadrao: WA.getProvider() });
    }
    return res.status(403).json({ erro: 'Token de verificação inválido.' });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ erro: 'Método não permitido.' });
  }

  try {
    const rawBody = await lerBodyBruto(req);
    const payload = rawBody ? JSON.parse(rawBody) : {};
    const provedorWebhook = WA.detectarProvedorWebhook(payload);

    if (provedorWebhook === 'evolution') {
      if (!WA.validarSegredoEvolution(req)) {
        return res.status(401).json({ erro: 'Segredo do webhook Evolution inválido.' });
      }
    } else if (provedorWebhook === 'meta') {
      if (!WA.validarAssinatura(rawBody, req.headers?.['x-hub-signature-256'])) {
        return res.status(401).json({ erro: 'Assinatura HMAC inválida.' });
      }
    }

    const extraido = WA.extrairMensagemWebhook(payload);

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
    const loja = await DB.obterLoja({
      slug: req.query?.loja || null,
      whatsappInstance: extraido.instanceName || null,
      phoneNumberId: extraido.phoneNumberId || null
    });
    if (!loja) {
      return res.status(500).json({ erro: 'Loja não encontrada no Supabase. Execute os scripts em supabase/.' });
    }

    const duplicada = await DB.mensagemJaProcessada(loja.id, extraido.waMessageId);
    if (duplicada) {
      return res.status(200).json({ ok: true, duplicada: true });
    }

    await WA.marcarComoLida(extraido.waMessageId, loja);

    const [produtosRows, sessaoDb, historicoMensagens] = await Promise.all([
      DB.listarProdutos(loja.id, { incluirInativos: true }),
      DB.obterSessao(loja.id, extraido.telefone),
      DB.listarMensagensRecentes(loja.id, extraido.telefone, 12).catch(() => [])
    ]);

    let midia = null;
    if (extraido.msgType === 'audio' || extraido.msgType === 'image') {
      try {
        midia = await WA.baixarMidia(extraido, loja);
      } catch (err) {
        console.error('Erro ao baixar mídia do WhatsApp:', err.message);
      }
    }

    const tipoDb = extraido.msgType === 'audio' ? 'audio' : extraido.msgType === 'image' ? 'image' : 'text';
    const resultado = await MotorServer.processarMensagemEntrada({
      loja,
      produtosRows,
      sessaoDb,
      historicoMensagens,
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

    await DB.salvarSessao(loja.id, extraido.telefone, {
      nome_cliente: extraido.nomeCliente,
      pendentes: resultado.sessaoAtualizada.pendentes || null,
      numero_pendente: resultado.sessaoAtualizada.numeroPendente || null,
      ultimo: resultado.sessaoAtualizada.ultimo || null,
      com_atendente: resultado.sessaoAtualizada.comAtendente,
      encerrada_em: resultado.sessaoAtualizada.encerradaEm || null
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
      } else if (ev.tipo === 'demandaNaoAtendida' && Array.isArray(ev.itens)) {
        for (const d of ev.itens) {
          await DB.registrarDemandaNaoAtendida(loja.id, {
            telefone: extraido.telefone,
            cliente: extraido.nomeCliente,
            item: d.item,
            sku: d.sku,
            motivo: d.motivo
          }).catch(() => null);
        }
      }
    }

    // Envio natural com simulação de "digitando..." e suporte a múltiplos balões curtos na Evolution API.
    const envios = await WA.enviarMensagensSequenciais(extraido.telefone, resultado.respostas, loja);
    for (const item of envios) {
      console.log('WhatsApp enviado:', JSON.stringify({ loja: loja.slug, provedor: WA.getProvider(loja), para: extraido.telefone, waResp: item.waResp }));
      await DB.registrarMensagem(loja.id, {
        telefone: extraido.telefone,
        autor: 'bot',
        tipo: 'text',
        texto: item.texto
      });
    }

    return res.status(200).json({
      ok: true,
      loja: loja.slug,
      provedor: WA.getProvider(loja),
      respostas: envios.length
    });
  } catch (err) {
    console.error('Erro no webhook WhatsApp:', err);
    return res.status(200).json({ ok: false, erro: err.message });
  }
};
