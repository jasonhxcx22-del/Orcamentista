'use strict';
/*
 * OrçaMetal — Autenticação Multi-Tenant do Painel (Cookie HttpOnly + HMAC-SHA256).
 *
 * Controles aplicados:
 * - AUTH_SECRET obrigatório e independente (mínimo 32 caracteres, sem fallback).
 * - Senhas com PBKDF2-SHA256 (600.000 iterações) e migração automática no login.
 * - Comparação de segredos em tempo constante via SHA-256 + timingSafeEqual.
 * - Sessão de 12h com renovação deslizante (após 6h) e revogação por session_version.
 * - Cookie HttpOnly + SameSite=Strict (+ Secure em HTTPS/Vercel).
 * - Proteção CSRF via validação de Origin/Referer vs Host em métodos mutáveis.
 */
const crypto = require('crypto');

const COOKIE_NAME = 'orcametal_session';
const TTL_MS = 12 * 60 * 60 * 1000; // 12 horas
const RENEW_AFTER_MS = 6 * 60 * 60 * 1000; // Renova se já passou mais de 6h
const PBKDF2_ITERATIONS = 600000;
const DEMO_SLUGS_FALLBACK = ['ferro-aco-jc', 'faguifer'];

function compararSeguro(a, b) {
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  const ha = crypto.createHash('sha256').update(sa, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(sb, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

function getSecret() {
  const s = String(process.env.AUTH_SECRET || '').trim();
  if (!s || s.length < 32) {
    const err = new Error('AUTH_SECRET não configurado ou curto demais (mínimo 32 caracteres).');
    err.codigo = 'AUTH_SECRET_AUSENTE';
    throw err;
  }
  return s;
}

function normalizarRole(r) {
  const val = String(r || '').toLowerCase();
  if (val === 'superadmin') return 'superadmin';
  if (val === 'demo') return 'demo';
  return 'loja';
}

function isLojaDemo(loja) {
  if (!loja) return false;
  if (typeof loja.is_demo === 'boolean') return loja.is_demo;
  if (typeof loja.isDemo === 'boolean') return loja.isDemo;
  return DEMO_SLUGS_FALLBACK.includes(String(loja.slug || loja.id || '').toLowerCase());
}

function filtrarLojasPermitidas(usuario, lojas) {
  const lista = Array.isArray(lojas) ? lojas : [];
  if (!usuario) return [];
  if (usuario.role === 'superadmin') return lista;
  if (usuario.role === 'demo') return lista.filter(isLojaDemo);
  if (usuario.role === 'loja' && usuario.lojaId) {
    return lista.filter((l) => l.id === usuario.lojaId || l.slug === usuario.lojaId);
  }
  return [];
}

function usuarioPodeAcessarLoja(usuario, loja) {
  if (!usuario || !loja) return false;
  if (usuario.role === 'superadmin') return true;
  if (usuario.role === 'demo') return isLojaDemo(loja);
  if (usuario.role === 'loja' && usuario.lojaId) {
    return loja.id === usuario.lojaId || loja.slug === usuario.lojaId;
  }
  return false;
}

function hashSenha(senha, iterations = PBKDF2_ITERATIONS) {
  const iter = Number.isFinite(Number(iterations)) && Number(iterations) >= 100000
    ? Math.floor(Number(iterations))
    : PBKDF2_ITERATIONS;
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(String(senha), salt, iter, 32, 'sha256');
  return `pbkdf2$${iter}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function precisaRehash(hashArmazenado) {
  if (!hashArmazenado || typeof hashArmazenado !== 'string') return false;
  const partes = hashArmazenado.split('$');
  if (partes.length !== 4 || partes[0] !== 'pbkdf2') return false;
  const iter = Number(partes[1]);
  return !Number.isFinite(iter) || iter < PBKDF2_ITERATIONS;
}

function verificarSenha(senha, hashArmazenado) {
  if (!hashArmazenado || typeof hashArmazenado !== 'string') return false;
  const partes = hashArmazenado.split('$');
  if (partes.length !== 4 || partes[0] !== 'pbkdf2') return false;
  const iter = Number(partes[1]);
  const saltHex = partes[2];
  const hashHex = partes[3];
  if (!Number.isFinite(iter) || iter < 10000 || iter > 2000000 || !saltHex || !hashHex) return false;

  const salt = Buffer.from(saltHex, 'hex');
  const esperado = Buffer.from(hashHex, 'hex');
  const calculado = crypto.pbkdf2Sync(String(senha || ''), salt, iter, esperado.length, 'sha256');
  if (calculado.length !== esperado.length) return false;
  return crypto.timingSafeEqual(calculado, esperado);
}

function b64urlEncode(str) {
  return Buffer.from(str, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function b64urlDecode(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(b64, 'base64').toString('utf8');
}

function assinar(payloadB64) {
  return crypto
    .createHmac('sha256', getSecret())
    .update(payloadB64)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function criarTokenSessao(usuario) {
  const now = Date.now();
  const payload = {
    id: usuario.id,
    email: usuario.email,
    nome: usuario.nome,
    role: normalizarRole(usuario.role),
    lojaId: usuario.loja_id || usuario.lojaId || null,
    sv: Number(usuario.session_version ?? usuario.sv ?? 1) || 1,
    iat: now,
    exp: now + TTL_MS
  };
  const payloadB64 = b64urlEncode(JSON.stringify(payload));
  const sig = assinar(payloadB64);
  return `${payloadB64}.${sig}`;
}

function parseCookies(headerCookie) {
  const out = {};
  if (!headerCookie) return out;
  for (const par of String(headerCookie).split(';')) {
    const idx = par.indexOf('=');
    if (idx === -1) continue;
    const k = par.slice(0, idx).trim();
    const v = par.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch (_e) {
      out[k] = v;
    }
  }
  return out;
}

function lerSessaoRequest(req) {
  // Garante propagação de erro de configuração se AUTH_SECRET faltar
  getSecret();
  try {
    const cookies = parseCookies(req.headers?.cookie || '');
    const token = cookies[COOKIE_NAME];
    if (!token || !token.includes('.')) return null;
    const partes = token.split('.');
    if (partes.length !== 2) return null;
    const [payloadB64, sigRecebida] = partes;
    if (!payloadB64 || !sigRecebida) return null;

    const sigEsperada = assinar(payloadB64);
    if (!compararSeguro(sigRecebida, sigEsperada)) return null;

    const payload = JSON.parse(b64urlDecode(payloadB64));
    if (!payload || !payload.exp || Date.now() > Number(payload.exp)) return null;
    return {
      id: payload.id,
      email: String(payload.email || '').trim().toLowerCase(),
      nome: payload.nome,
      role: normalizarRole(payload.role),
      lojaId: payload.lojaId || null,
      sv: Number(payload.sv || 1) || 1,
      iat: Number(payload.iat || 0) || 0,
      exp: Number(payload.exp)
    };
  } catch (_err) {
    return null;
  }
}

function isHttpsReq(req) {
  const proto = String(req.headers?.['x-forwarded-proto'] || '').toLowerCase();
  if (proto.includes('https')) return true;
  if (process.env.VERCEL === '1') return true;
  return false;
}

function montarCookieSessao(token, req) {
  const secure = isHttpsReq(req) ? '; Secure' : '';
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${Math.floor(TTL_MS / 1000)}${secure}`;
}

function montarCookieLogout(req) {
  const secure = isHttpsReq(req) ? '; Secure' : '';
  return `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0${secure}`;
}

function exigirAutenticacao(req) {
  const cookies = parseCookies(req.headers?.cookie || '');
  if (!cookies[COOKIE_NAME]) {
    return { ok: false, usuario: null };
  }
  try {
    const sessao = lerSessaoRequest(req);
    if (sessao) return { ok: true, usuario: sessao };
    return { ok: false, usuario: null };
  } catch (err) {
    if (err?.codigo === 'AUTH_SECRET_AUSENTE') {
      return { ok: false, usuario: null, configErro: true };
    }
    return { ok: false, usuario: null };
  }
}

async function exigirAutenticacaoAsync(req, res, DB) {
  const base = exigirAutenticacao(req);
  if (!base.ok) return base;

  const sessao = base.usuario;
  if (!DB || typeof DB.obterUsuarioPainelPorEmail !== 'function') {
    return base;
  }

  try {
    const usuarioDb = await DB.obterUsuarioPainelPorEmail(sessao.email);
    const versaoAtual = Number(usuarioDb?.session_version ?? 1) || 1;
    if (!usuarioDb || usuarioDb.ativo === false || versaoAtual !== sessao.sv) {
      if (res && typeof res.setHeader === 'function') {
        res.setHeader('Set-Cookie', montarCookieLogout(req));
      }
      return { ok: false, usuario: null };
    }

    const usuarioAtual = {
      id: usuarioDb.id,
      email: usuarioDb.email,
      nome: usuarioDb.nome,
      role: normalizarRole(usuarioDb.role),
      lojaId: usuarioDb.loja_id || null,
      sv: versaoAtual
    };

    // Renovação deslizante: emite novo cookie se já passou mais de 6h desde emissão
    if (res && typeof res.setHeader === 'function' && (!sessao.iat || (Date.now() - sessao.iat) > RENEW_AFTER_MS)) {
      const novoToken = criarTokenSessao(usuarioAtual);
      res.setHeader('Set-Cookie', montarCookieSessao(novoToken, req));
    }

    return { ok: true, usuario: usuarioAtual };
  } catch (err) {
    if (err?.tabelaAusente) {
      return { ok: false, usuario: null, servicoIndisponivel: true };
    }
    console.error('Erro ao validar sessão no banco:', err.message);
    return { ok: false, usuario: null, servicoIndisponivel: true };
  }
}

function resolverEscopoLoja(usuario, lojaParam) {
  if (!usuario) {
    return { bloqueado: true, lojaParam: null, podeVerTodas: false };
  }
  const role = normalizarRole(usuario.role);
  if (role === 'loja') {
    if (!usuario.lojaId) {
      return { bloqueado: true, lojaParam: null, podeVerTodas: false };
    }
    // Para role='loja', ignora qualquer loja_id vindo do request
    return { bloqueado: false, lojaParam: usuario.lojaId, podeVerTodas: false };
  }
  return {
    bloqueado: false,
    lojaParam: lojaParam || null,
    podeVerTodas: role === 'superadmin' || role === 'demo'
  };
}

function extrairHost(urlStr) {
  if (!urlStr) return '';
  try {
    return new URL(String(urlStr)).host.toLowerCase();
  } catch (_err) {
    return '';
  }
}

function validarCsrf(req) {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  const hostHeader = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!hostHeader) return false;

  const originHost = extrairHost(req.headers?.origin);
  const refererHost = extrairHost(req.headers?.referer);
  const fonteHost = originHost || refererHost;
  if (!fonteHost) return false;

  return compararSeguro(fonteHost, hostHeader);
}

module.exports = {
  COOKIE_NAME,
  PBKDF2_ITERATIONS,
  TTL_MS,
  compararSeguro,
  normalizarRole,
  isLojaDemo,
  filtrarLojasPermitidas,
  usuarioPodeAcessarLoja,
  hashSenha,
  precisaRehash,
  verificarSenha,
  criarTokenSessao,
  lerSessaoRequest,
  montarCookieSessao,
  montarCookieLogout,
  exigirAutenticacao,
  exigirAutenticacaoAsync,
  resolverEscopoLoja,
  validarCsrf
};
