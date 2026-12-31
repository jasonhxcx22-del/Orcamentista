'use strict';
/*
 * OrçaMetal — Webhook unificado de WhatsApp na Vercel.
 *
 * Controles de segurança (P0/P1):
 * - Fail-closed: exige segredo válido em TODOS os provedores (Evolution, Meta, Z-API).
 * - GET sem hub.mode retorna 404 sem revelar serviço ou provedor.
 * - Rate limit por telefone (20 msgs/min) e por loja (120 msgs/min).
 * - Aplica limite_orcamentos_mes real antes de acionar o LLM.
 * - Logs sem dados pessoais (telefone mascarado).
 * - Erros reais retornam HTTP 500 para reenvio seguro (com idempotência por waMessageId).
 */
const DB = require('../lib/supabase.js');
const Auth = require('../lib/auth.js');
const WA = require('../lib/whatsappService.js');
const MotorServer = require('../lib/motor-server.js');

function mascararTelefone(tel) {
  const s = String(tel || '').replace(/\D/g, '');
  if (s.length <= 4) return '****';
  return `${s.slice(0, 2)}****${s.slice(-4)}`;
}

async function lerBodyBruto(req) {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  if (req.body && typeof req.body === 'object') return JSON.stringify(req.body);

  return await new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    const MAX_BODY = 8 * 1024 * 1024; // 8 MB (suporta foto/áudio em base64 com folga)
    req.on('data', (c) => {
      total += c.length;
      if (total > MAX_BODY) {
        req.destroy(new Error('Corpo da requisição excede limite permitido.'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

module.exports = async function handler(req, res) {
  if (req.method === 'GET') {
    const mode = req.query?.['hub.mode'];
    const token = req.query?.['hub.verify_token'];
    const challenge = req.query?.['hub.challenge'];
    const verifyEsperado = String(process.env.WHATSAPP_VERIFY_TOKEN || '').trim();

    if (!mode) {
      // Não expõe nome do serviço nem provedor em probes sem parâmetros
      return res.status(404).end();
    }
    if (mode === 'subscribe' && verifyEsperado && token && Auth.compararSeguro(String(token), verifyEsperado)) {
      return res.status(200).send(String(challenge || ''));
    }
    return res.status(403).json({ erro: 'Token de verificação inválido.' });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ erro: 'Método não permitido.' });
  }

  try {
    const rawBody = await lerBodyBruto(req);
    let payload = {};
    try {
      payload = rawBody ? JSON.parse(rawBody) : {};
    } catch (_parseErr) {
      return res.status(400).json({ erro: 'JSON inválido.' });
    }

    const provedorWebhook = WA.detectarProvedorWebhook(payload);

    if (provedorWebhook === 'evolution') {
      if (!WA.validarSegredoEvolution(req)) {
        return res.status(401).json({ erro: 'Não autorizado.' });
      }
    } else if (provedorWebhook === 'meta') {
      if (!WA.validarAssinatura(rawBody, req.headers?.['x-hub-signature-256'])) {
        return res.status(401).json({ erro: 'Não autorizado.' });
      }
    } else if (provedorWebhook === 'zapi') {
      if (!WA.validarSegredoZapi(req)) {
        return res.status(401).json({ erro: 'Não autorizado.' });
      }
    } else {
      return res.status(401).json({ erro: 'Não autorizado.' });
    }

    const extraido = WA.extrairMensagemWebhook(payload);

    if (extraido.tipo !== 'mensagem') {
      if (extraido.tipo === 'status' && Array.isArray(extraido.statuses)) {
        for (const st of extraido.statuses) {
          if (st.status === 'failed' || (Array.isArray(st.errors) && st.errors.length)) {
            console.error('WhatsApp entrega falhou:', JSON.stringify({
              id: st.id,
              status: st.status,
              destinatario: mascararTelefone(st.recipient_id),
              codigo: st.errors?.[0]?.code || null
            }));
          } else {
            console.log('WhatsApp status:', JSON.stringify({
              id: st.id,
              status: st.status,
              destinatario: mascararTelefone(st.recipient_id)
            }));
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
      return res.status(503).json({ erro: 'Serviço indisponível.' });
    }

    // Rate limit por telefone (20 msgs/min) e por loja (120 msgs/min)
    const [rlTel, rlLoja] = await Promise.all([
      DB.verificarRateLimit(`wh:tel:${loja.id}:${extraido.telefone}`, 60, 20),
      DB.verificarRateLimit(`wh:loja:${loja.id}`, 60, 120)
    ]);
    if (!rlTel.permitido || !rlLoja.permitido) {
      return res.status(429).json({ erro: 'Limite temporário de mensagens excedido.' });
    }

    const duplicada = await DB.mensagemJaProcessada(loja.id, extraido.waMessageId);
    if (duplicada) {
      return res.status(200).json({ ok: true, duplicada: true });
    }

    await WA.marcarComoLida(extraido.waMessageId, loja);

    // Enforcement real do limite mensal da loja antes de acionar LLM
    const [produtosRows, sessaoDb, historicoMensagens, contadoresMes] = await Promise.all([
      DB.listarProdutos(loja.id, { incluirInativos: true }),
      DB.obterSessao(loja.id, extraido.telefone),
      DB.listarMensagensRecentes(loja.id, extraido.telefone, 12).catch(() => []),
      DB.obterContadoresMensais(loja.id).catch(() => ({ orcamentosMes: 0 }))
    ]);

    const limiteMes = Number(loja.limite_orcamentos_mes || 300);
    if (!sessaoDb?.com_atendente && Number(contadoresMes?.orcamentosMes || 0) >= limiteMes) {
      const avisoLimite = 'Olá! Já registramos seu contato. Nossa equipe do balcão vai continuar seu atendimento por aqui em instantes.';
      await DB.registrarMensagem(loja.id, {
        telefone: extraido.telefone,
        autor: 'cliente',
        tipo: extraido.msgType === 'audio' ? 'audio' : extraido.msgType === 'image' ? 'image' : 'text',
        texto: extraido.texto || '[Mídia recebida]',
        wa_message_id: extraido.waMessageId
      });
      await DB.salvarSessao(loja.id, extraido.telefone, {
        ...sessaoDb,
        nome_cliente: extraido.nomeCliente,
        com_atendente: true
      });
      await WA.enviarTexto(extraido.telefone, avisoLimite, loja);
      return res.status(200).json({ ok: true, limiteMensalAtingido: true });
    }

    let midia = null;
    if (extraido.msgType === 'audio' || extraido.msgType === 'image') {
      try {
        midia = await WA.baixarMidia(extraido, loja);
      } catch (err) {
        if (err?.codigo === 'MIDIA_MUITO_GRANDE') {
          const msgGrande = 'Esse arquivo ficou um pouco grande para abrir por aqui. Pode mandar uma foto/áudio menor ou digitar sua lista em texto?';
          await WA.enviarTexto(extraido.telefone, msgGrande, loja);
          await DB.registrarMensagem(loja.id, {
            telefone: extraido.telefone,
            autor: 'cliente',
            tipo: extraido.msgType,
            texto: '[Mídia acima do limite]',
            wa_message_id: extraido.waMessageId
          });
          return res.status(200).json({ ok: true, midiaExcedeuLimite: true });
        }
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

    const envios = await WA.enviarMensagensSequenciais(extraido.telefone, resultado.respostas, loja);
    for (const item of envios) {
      console.log('WhatsApp enviado:', JSON.stringify({
        loja: loja.slug,
        provedor: WA.getProvider(loja),
        para: mascararTelefone(extraido.telefone),
        ok: true
      }));
      await DB.registrarMensagem(loja.id, {
        telefone: extraido.telefone,
        autor: 'bot',
        tipo: 'text',
        texto: item.texto
      });
    }

    return res.status(200).json({
      ok: true,
      respostas: envios.length
    });
  } catch (err) {
    console.error('Erro no webhook WhatsApp:', err.message);
    return res.status(500).json({ erro: 'Erro interno no processamento.' });
  }
};
