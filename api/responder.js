'use strict';
/*
 * FerroFlow — Intervenção humana pelo painel (multi-loja).
 * Envia resposta manual via whatsappService, assume conversa ou devolve para a IA.
 */
const DB = require('../lib/supabase.js');
const Auth = require('../lib/auth.js');
const WA = require('../lib/whatsappService.js');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ erro: 'Método não permitido.' });
  }
  const auth = Auth.exigirAutenticacao(req);
  if (!auth.ok) {
    return res.status(401).json({ erro: 'Sessão expirada ou não autenticada.' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const acao = body.acao || 'enviar';
    const lojaIdReq = body.loja_id && body.loja_id !== 'todas' ? body.loja_id : null;
    const escopo = Auth.resolverEscopoLoja(auth.usuario, lojaIdReq);
    const lojaId = escopo.lojaParam && escopo.lojaParam !== 'todas' ? escopo.lojaParam : null;
    const isUuid = lojaId && /^[0-9a-f-]{36}$/i.test(String(lojaId));
    const loja = lojaId
      ? await DB.obterLoja(isUuid ? { id: lojaId } : { slug: lojaId })
      : await DB.obterLoja();
    if (!loja) return res.status(503).json({ erro: 'Loja não configurada.' });
    if (!Auth.usuarioPodeAcessarLoja(auth.usuario, loja)) {
      return res.status(403).json({ erro: 'Acesso não permitido a esta loja.' });
    }

    let telefone = body.telefone;
    if (!telefone) {
      const msgs = await DB.listarMensagensRecentes(loja.id, null, 1);
      telefone = msgs[0]?.telefone || null;
    }
    if (!telefone) {
      return res.status(400).json({ erro: 'Nenhuma conversa de WhatsApp ativa encontrada.' });
    }

    if (acao === 'assumir' || acao === 'devolver') {
      const sessao = await DB.obterSessao(loja.id, telefone);
      const comAtendente = acao === 'assumir';
      await DB.salvarSessao(loja.id, telefone, { ...sessao, com_atendente: comAtendente });
      if (body.numeroOrcamento && comAtendente) {
        await DB.atualizarOrcamento(loja.id, Number(body.numeroOrcamento), { status: 'Com atendente' }).catch(() => null);
      }
      await DB.registrarMensagem(loja.id, {
        telefone,
        autor: 'sistema',
        tipo: 'sistema',
        texto: comAtendente
          ? 'Um atendente assumiu esta conversa. O assistente automático está pausado.'
          : 'Conversa devolvida para o assistente automático.'
      });
      return res.status(200).json({ ok: true, comAtendente, telefone });
    }

    const texto = String(body.texto || '').trim();
    if (!texto) return res.status(400).json({ erro: 'Mensagem vazia.' });

    await WA.enviarTexto(telefone, texto, loja);
    await DB.registrarMensagem(loja.id, {
      telefone,
      autor: 'atendente',
      tipo: 'text',
      texto
    });
    return res.status(200).json({ ok: true, telefone });
  } catch (err) {
    console.error('Erro em /api/responder:', err);
    return res.status(500).json({ erro: err.message });
  }
};
