'use strict';
/*
 * OrçaMetal — Endpoint de Autenticação do Painel (/api/auth).
 * - GET  -> verifica sessão ativa (cookie HttpOnly + session_version no banco)
 * - POST -> { acao: 'login', email, senha } | { acao: 'logout' }
 *
 * Controles: fail-closed sem AUTH_SECRET/tabela, rate limit por e-mail (5/15m)
 * e por IP (10/15m), erro genérico, rehash automático PBKDF2 600k e CSRF check.
 */
const DB = require('../lib/supabase.js');
const Auth = require('../lib/auth.js');

function obterIpCliente(req) {
  const fwd = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || String(req.socket?.remoteAddress || 'desconhecido').trim();
}

module.exports = async function handler(req, res) {
  if (req.method === 'GET') {
    const check = await Auth.exigirAutenticacaoAsync(req, res, DB);
    if (check.configErro || check.servicoIndisponivel) {
      return res.status(503).json({ autenticado: false, erro: 'Serviço de autenticação indisponível.' });
    }
    if (!check.ok) {
      return res.status(200).json({ autenticado: false, usuario: null });
    }
    return res.status(200).json({ autenticado: true, usuario: check.usuario });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ erro: 'Método não permitido.' });
  }

  if (!Auth.validarCsrf(req)) {
    return res.status(403).json({ erro: 'Origem da requisição não permitida.' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const acao = String(body.acao || 'login').toLowerCase();

    if (acao === 'logout') {
      res.setHeader('Set-Cookie', Auth.montarCookieLogout(req));
      return res.status(200).json({ ok: true });
    }

    const email = String(body.email || body.usuario || '').trim().toLowerCase().slice(0, 160);
    const senha = String(body.senha || '').slice(0, 256);

    if (!email || !senha) {
      return res.status(400).json({ erro: 'Informe usuário/e-mail e senha.' });
    }

    // Rate limit por IP (10/15min) e por e-mail (5/15min)
    const ip = obterIpCliente(req);
    const [rlEmail, rlIp] = await Promise.all([
      DB.verificarRateLimit(`login:email:${email}`, 900, 5),
      DB.verificarRateLimit(`login:ip:${ip}`, 900, 10)
    ]);
    if (!rlEmail.permitido || !rlIp.permitido) {
      const retry = Math.max(rlEmail.retryAfterSeg || 60, rlIp.retryAfterSeg || 60);
      res.setHeader('Retry-After', String(retry));
      return res.status(429).json({ erro: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' });
    }

    let usuarioDb = null;
    try {
      usuarioDb = await DB.obterUsuarioPainelPorEmail(email);
    } catch (err) {
      if (err?.tabelaAusente) {
        return res.status(503).json({ erro: 'Serviço de autenticação indisponível no momento.' });
      }
      throw err;
    }

    // Erro genérico para não vazar se o e-mail existe ou está inativo
    if (!usuarioDb || usuarioDb.ativo === false || !Auth.verificarSenha(senha, usuarioDb.senha_hash)) {
      return res.status(401).json({ erro: 'Credenciais inválidas.' });
    }

    // Migração silenciosa de hash antigo (< 600.000 iterações) para PBKDF2 600k
    if (Auth.precisaRehash(usuarioDb.senha_hash)) {
      try {
        const novoHash = Auth.hashSenha(senha);
        await DB.atualizarHashUsuarioPainel(usuarioDb.id, novoHash);
      } catch (_rehashErr) {
        // Falha no rehash não deve impedir o login legítimo
      }
    }

    await Promise.all([
      DB.limparRateLimit(`login:email:${email}`),
      DB.limparRateLimit(`login:ip:${ip}`)
    ]);

    const usuarioAutenticado = {
      id: usuarioDb.id,
      email: usuarioDb.email,
      nome: usuarioDb.nome,
      role: Auth.normalizarRole(usuarioDb.role),
      lojaId: usuarioDb.loja_id || null,
      sv: Number(usuarioDb.session_version ?? 1) || 1
    };

    const token = Auth.criarTokenSessao(usuarioAutenticado);
    res.setHeader('Set-Cookie', Auth.montarCookieSessao(token, req));
    return res.status(200).json({ ok: true, usuario: usuarioAutenticado });
  } catch (err) {
    if (err?.codigo === 'AUTH_SECRET_AUSENTE') {
      console.error('Erro de configuração em /api/auth: AUTH_SECRET ausente ou inválido.');
      return res.status(503).json({ erro: 'Serviço de autenticação indisponível.' });
    }
    console.error('Erro em /api/auth:', err.message);
    return res.status(500).json({ erro: 'Erro interno ao processar autenticação.' });
  }
};
