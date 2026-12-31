'use strict';
/*
 * FerroFlow — Aprovação do Modo Copiloto (multi-loja).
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
    const numero = Number(body.numero);
    if (!numero) return res.status(400).json({ erro: 'Informe o número do orçamento.' });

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
    console.error('Erro em /api/aprovar:', err);
    return res.status(500).json({ erro: err.message });
  }
};
