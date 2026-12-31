'use strict';
/*
 * OrçaMetal — Job agendado de retenção e descarte de dados (LGPD).
 * Executa todo domingo às 03h BRT (06h UTC) via Vercel Cron.
 *
 * Autorização (fail-closed):
 * - Authorization: Bearer <CRON_SECRET> (timingSafeEqual), OU
 * - Sessão autenticada com role='superadmin'.
 */
const DB = require('../lib/supabase.js');
const Auth = require('../lib/auth.js');
const Logger = require('../lib/logger.js');

async function autorizar(req, res) {
  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  const authHeader = String(req.headers?.authorization || '').trim();

  if (cronSecret && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token && Auth.compararSeguro(token, cronSecret)) {
      return { ok: true, via: 'cron' };
    }
  }

  const check = await Auth.exigirAutenticacaoAsync(req, res, DB);
  if (check.configErro || check.servicoIndisponivel) {
    return { ok: false, status: 503, erro: 'Serviço de autenticação indisponível.' };
  }
  if (!check.ok || check.usuario?.role !== 'superadmin') {
    return { ok: false, status: 401, erro: 'Não autorizado.' };
  }
  return { ok: true, via: 'sessao' };
}

module.exports = async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) {
    return res.status(405).json({ erro: 'Método não permitido.' });
  }

  const auth = await autorizar(req, res);
  if (!auth.ok) {
    return res.status(auth.status || 401).json({ erro: auth.erro || 'Não autorizado.' });
  }

  const inicio = Date.now();
  try {
    const retencaoDias = Number(process.env.RETENCAO_DIAS || 180);
    const [resMsgs, resRl] = await Promise.all([
      DB.expurgarMensagensAntigas(retencaoDias),
      DB.expurgarRateLimitsAntigos(24)
    ]);

    Logger.info('retencao_dados_concluida', {
      via: auth.via,
      duracaoMs: Date.now() - inicio,
      mensagensRemovidas: resMsgs.removidas,
      rateLimitsRemovidos: resRl.removidas,
      retencaoDias: resMsgs.dias
    });

    return res.status(200).json({
      ok: true,
      mensagensRemovidas: resMsgs.removidas,
      rateLimitsRemovidos: resRl.removidas,
      retencaoDias: resMsgs.dias
    });
  } catch (err) {
    Logger.error('retencao_dados_erro', { duracaoMs: Date.now() - inicio, status: 500, erro: err.message });
    return res.status(500).json({ erro: 'Erro interno na rotina de retenção.' });
  }
};
