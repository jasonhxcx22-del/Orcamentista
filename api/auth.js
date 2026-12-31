'use strict';
/*
 * OrçaMetal — Endpoint de Autenticação do Painel (/api/auth).
 * - GET  -> verifica sessão ativa via cookie HttpOnly
 * - POST -> { acao: 'login', email, senha } | { acao: 'logout' }
 */
const DB = require('../lib/supabase.js');
const Auth = require('../lib/auth.js');

module.exports = async function handler(req, res) {
  if (req.method === 'GET') {
    const sessao = Auth.lerSessaoRequest(req);
    if (!sessao) {
      return res.status(200).json({ autenticado: false, usuario: null });
    }
    return res.status(200).json({ autenticado: true, usuario: sessao });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ erro: 'Método não permitido.' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const acao = String(body.acao || 'login').toLowerCase();

    if (acao === 'logout') {
      res.setHeader('Set-Cookie', Auth.montarCookieLogout(req));
      return res.status(200).json({ ok: true });
    }

    const email = String(body.email || body.usuario || '').trim().toLowerCase();
    const senha = String(body.senha || '');

    if (!email || !senha) {
      return res.status(400).json({ erro: 'Informe usuário/e-mail e senha.' });
    }

    let usuarioDb = null;
    let tabelaAusente = false;
    try {
      usuarioDb = await DB.obterUsuarioPainelPorEmail(email);
    } catch (err) {
      if (err?.tabelaAusente) {
        tabelaAusente = true;
      } else {
        throw err;
      }
    }

    let usuarioAutenticado = null;

    if (usuarioDb) {
      if (usuarioDb.ativo === false) {
        return res.status(403).json({ erro: 'Usuário desativado. Fale com o administrador.' });
      }
      if (!Auth.verificarSenha(senha, usuarioDb.senha_hash)) {
        return res.status(401).json({ erro: 'E-mail ou senha inválidos.' });
      }
      usuarioAutenticado = {
        id: usuarioDb.id,
        email: usuarioDb.email,
        nome: usuarioDb.nome,
        role: usuarioDb.role === 'superadmin' ? 'superadmin' : 'loja',
        lojaId: usuarioDb.loja_id || null
      };
    } else if (tabelaAusente) {
      // Fallback seguro apenas antes da migration 005 ser executada no Supabase
      const senhaFallback = (process.env.PAINEL_ADMIN_PASSWORD || 'orcametal2026').trim();
      if (email === 'admin@orcametal.com.br' && senha === senhaFallback) {
        usuarioAutenticado = {
          id: 'superadmin-fallback',
          email: 'admin@orcametal.com.br',
          nome: 'Administrador OrçaMetal',
          role: 'superadmin',
          lojaId: null
        };
      } else {
        return res.status(401).json({ erro: 'E-mail ou senha inválidos. (Execute o SQL 005 para ativar contas por loja.)' });
      }
    } else {
      return res.status(401).json({ erro: 'E-mail ou senha inválidos.' });
    }

    const token = Auth.criarTokenSessao(usuarioAutenticado);
    res.setHeader('Set-Cookie', Auth.montarCookieSessao(token, req));
    return res.status(200).json({ ok: true, usuario: usuarioAutenticado });
  } catch (err) {
    console.error('Erro em /api/auth:', err);
    return res.status(500).json({ erro: err.message });
  }
};
