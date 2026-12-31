'use strict';
/*
 * OrçaMetal — Autenticação Multi-Tenant do Painel (Cookie HttpOnly + HMAC-SHA256).
 * Senhas armazenadas em PBKDF2-SHA256 (100.000 iterações) com comparação em tempo constante.
 */
const crypto = require('crypto');

const COOKIE_NAME = 'orcametal_session';
const TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias

function getSecret() {
  const s = (process.env.AUTH_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!s) {
    throw new Error('Defina AUTH_SECRET ou SUPABASE_SERVICE_ROLE_KEY para habilitar login.');
  }
  return s;
}

function hashSenha(senha) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(String(senha), salt, 100000, 32, 'sha256');
  return `pbkdf2$100000$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function verificarSenha(senha, hashArmazenado) {
  if (!hashArmazenado || typeof hashArmazenado !== 'string') return false;
  const partes = hashArmazenado.split('$');
  if (partes.length !== 4 || partes[0] !== 'pbkdf2') return false;
  const iter = Number(partes[1]);
  const saltHex = partes[2];
  const hashHex = partes[3];
  if (!Number.isFinite(iter) || iter < 1000 || !saltHex || !hashHex) return false;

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

const DEMO_SLUGS_FALLBACK = ['ferro-aco-jc', 'faguifer'];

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

function criarTokenSessao(usuario) {
  const exp = Date.now() + TTL_MS;
  const payload = {
    id: usuario.id,
    email: usuario.email,
    nome: usuario.nome,
    role: normalizarRole(usuario.role),
    lojaId: usuario.loja_id || usuario.lojaId || null,
    exp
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
  try {
    const cookies = parseCookies(req.headers?.cookie || '');
    const token = cookies[COOKIE_NAME];
    if (!token || !token.includes('.')) return null;
    const [payloadB64, sigRecebida] = token.split('.');
    if (!payloadB64 || !sigRecebida) return null;

    const sigEsperada = assinar(payloadB64);
    const a = Buffer.from(sigRecebida, 'utf8');
    const b = Buffer.from(sigEsperada, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const payload = JSON.parse(b64urlDecode(payloadB64));
    if (!payload || !payload.exp || Date.now() > Number(payload.exp)) return null;
    return {
      id: payload.id,
      email: payload.email,
      nome: payload.nome,
      role: normalizarRole(payload.role),
      lojaId: payload.lojaId || null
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
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(TTL_MS / 1000)}${secure}`;
}

function montarCookieLogout(req) {
  const secure = isHttpsReq(req) ? '; Secure' : '';
  return `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`;
}

function exigirAutenticacao(req) {
  const sessao = lerSessaoRequest(req);
  if (sessao) return { ok: true, usuario: sessao };

  // Suporte opcional a automação/CLI via header x-painel-pin quando PAINEL_PIN estiver definido
  const pinEsperado = (process.env.PAINEL_PIN || '').trim();
  const pinRecebido = String(req.headers?.['x-painel-pin'] || '').trim();
  if (pinEsperado && pinRecebido && pinRecebido === pinEsperado) {
    return {
      ok: true,
      usuario: {
        id: 'pin-admin',
        email: 'admin@orcametal.com.br',
        nome: 'Acesso via PIN',
        role: 'superadmin',
        lojaId: null
      }
    };
  }

  return { ok: false, usuario: null };
}

function resolverEscopoLoja(usuario, lojaParam) {
  if (usuario && usuario.role === 'loja' && usuario.lojaId) {
    return {
      lojaParam: usuario.lojaId,
      podeVerTodas: false
    };
  }
  return {
    lojaParam: lojaParam || null,
    podeVerTodas: usuario ? (usuario.role === 'superadmin' || usuario.role === 'demo') : false
  };
}

module.exports = {
  COOKIE_NAME,
  normalizarRole,
  isLojaDemo,
  filtrarLojasPermitidas,
  usuarioPodeAcessarLoja,
  hashSenha,
  verificarSenha,
  criarTokenSessao,
  lerSessaoRequest,
  montarCookieSessao,
  montarCookieLogout,
  exigirAutenticacao,
  resolverEscopoLoja
};
