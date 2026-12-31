'use strict';
/*
 * OrçaMetal — Intervenção humana pelo painel (multi-loja, fail-closed).
 * Envia resposta manual via whatsappService, assume conversa ou devolve para o agente.
 */
const DB = require('../lib/supabase.js');
const Auth = require('../lib/auth.js');
const WA = require('../lib/whatsappService.js');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ erro: 'Método não permitido.' });
  }
  if (!Auth.validarCsrf(req)) {
    return res.status(403).json({ erro: 'Origem da requisição não permitida.' });
  }
  const auth = await Auth.exigirAutenticacaoAsync(req, res, DB);
  if (auth.configErro || auth.servicoIndisponivel) {
    return res.status(503).json({ erro: 'Serviço de autenticação indisponível.' });
  }
  if (!auth.ok) {
    return res.status(401).json({ erro: 'Sessão expirada ou não autenticada.' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const acao = ['enviar', 'assumir', 'devolver'].includes(body.acao) ? body.acao : 'enviar';
    const lojaIdReq = body.loja_id && body.loja_id !== 'todas' ? body.loja_id : null;
    const escopo = Auth.resolverEscopoLoja(auth.usuario, lojaIdReq);
    if (escopo.bloqueado) {
      return res.status(403).json({ erro: 'Usuário sem loja vinculada.' });
    }
    const lojaId = escopo.lojaParam && escopo.lojaParam !== 'todas' ? escopo.lojaParam : null;
    // Nunca faz fallback para DB.obterLoja() sem filtro
    if (!lojaId) {
      return res.status(400).json({ erro: 'Informe a loja alvo.' });
    }

    const isUuid = /^[0-9a-f-]{36}$/i.test(String(lojaId));
    const loja = await DB.obterLoja(isUuid ? { id: lojaId } : { slug: lojaId });
    if (!loja) return res.status(404).json({ erro: 'Loja não encontrada.' });
    if (!Auth.usuarioPodeAcessarLoja(auth.usuario, loja)) {
      return res.status(403).json({ erro: 'Acesso não permitido a esta loja.' });
    }

    let telefone = body.telefone ? String(body.telefone).trim().slice(0, 40) : null;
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
      if (body.numeroOrcamento && comAtendente && Number.isInteger(Number(body.numeroOrcamento))) {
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
      return res.status(200).json({ ok: true, comAtendente });
    }

    const texto = String(body.texto || '').trim();
    if (!texto || texto.length > 2000) {
      return res.status(400).json({ erro: 'Mensagem inválida (1 a 2000 caracteres).' });
    }

    await WA.enviarTexto(telefone, texto, loja);
    await DB.registrarMensagem(loja.id, {
      telefone,
      autor: 'atendente',
      tipo: 'text',
      texto
    });
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('Erro em /api/responder:', err.message);
    return res.status(500).json({ erro: 'Erro interno ao enviar mensagem.' });
  }
};
