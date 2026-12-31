'use strict';
/*
 * OrçaMetal — Aprovação do Modo Copiloto (multi-loja, fail-closed).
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
    const numero = Number(body.numero);
    if (!Number.isInteger(numero) || numero <= 0) {
      return res.status(400).json({ erro: 'Informe um número de orçamento válido.' });
    }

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

    const orc = await DB.obterOrcamentoPorNumero(loja.id, numero);
    if (!orc) return res.status(404).json({ erro: 'Orçamento não encontrado.' });

    if (orc.telefone_cliente && orc.texto_whatsapp) {
      await WA.enviarTexto(orc.telefone_cliente, orc.texto_whatsapp, loja);
      await DB.registrarMensagem(loja.id, {
        telefone: orc.telefone_cliente,
        autor: 'atendente',
        tipo: 'text',
        texto: orc.texto_whatsapp
      });
    }

    const tempoAprovacao = Math.max(
      10,
      Math.round((Date.now() - new Date(orc.created_at).getTime()) / 1000)
    );

    await DB.atualizarOrcamento(loja.id, numero, {
      status: 'Enviado',
      aprovado: true,
      tempo_resposta: orc.tempo_resposta > 0 ? orc.tempo_resposta : tempoAprovacao
    });

    return res.status(200).json({ ok: true, numero, loja: loja.slug });
  } catch (err) {
    console.error('Erro em /api/aprovar:', err.message);
    return res.status(500).json({ erro: 'Erro interno ao aprovar orçamento.' });
  }
};
