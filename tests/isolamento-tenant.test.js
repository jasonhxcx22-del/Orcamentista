'use strict';
/*
 * OrçaMetal — Testes automatizados de isolamento multi-tenant e helpers de segurança.
 * Executar com: node tests/isolamento-tenant.test.js
 */
const assert = require('assert');

// Segredo de teste (>= 32 chars)
process.env.AUTH_SECRET = 'teste-local-auth-secret-com-mais-de-32-caracteres-123456';

const Auth = require('../lib/auth.js');

const lojaA = { id: '11111111-1111-1111-1111-111111111111', slug: 'loja-a', nome: 'Loja A', is_demo: false };
const lojaB = { id: '22222222-2222-2222-2222-222222222222', slug: 'loja-b', nome: 'Loja B', is_demo: false };
const lojaDemo = { id: '33333333-3333-3333-3333-333333333333', slug: 'loja-demo', nome: 'Loja Demo', is_demo: true };

const userLojaA = { id: 'u1', email: 'a@ex.com', role: 'loja', lojaId: lojaA.id };
const userLojaSemId = { id: 'u2', email: 'sem@ex.com', role: 'loja', lojaId: null };
const userDemo = { id: 'u3', email: 'demo@ex.com', role: 'demo', lojaId: null };
const userSuper = { id: 'u4', email: 'super@ex.com', role: 'superadmin', lojaId: null };

// 1. Isolamento role=loja
assert.strictEqual(Auth.usuarioPodeAcessarLoja(userLojaA, lojaA), true, 'Loja A deve acessar Loja A');
assert.strictEqual(Auth.usuarioPodeAcessarLoja(userLojaA, lojaB), false, 'Loja A NAO pode acessar Loja B');
assert.strictEqual(Auth.usuarioPodeAcessarLoja(userLojaA, lojaDemo), false, 'Loja A NAO pode acessar Loja Demo');

// 2. role=loja tentando forçar loja_id de outra loja
const escopoForcado = Auth.resolverEscopoLoja(userLojaA, lojaB.id);
assert.strictEqual(escopoForcado.bloqueado, false);
assert.strictEqual(escopoForcado.lojaParam, lojaA.id, 'Deve ignorar loja_id do request e forçar Loja A');
assert.strictEqual(escopoForcado.podeVerTodas, false);

// 3. role=loja sem loja_id deve ser bloqueado (nunca vira escopo total)
const escopoSemId = Auth.resolverEscopoLoja(userLojaSemId, null);
assert.strictEqual(escopoSemId.bloqueado, true, 'role=loja sem lojaId DEVE ser bloqueado');
assert.strictEqual(escopoSemId.podeVerTodas, false);

// 4. role=demo isolado apenas em lojas is_demo=true
assert.strictEqual(Auth.usuarioPodeAcessarLoja(userDemo, lojaDemo), true, 'Demo deve acessar Loja Demo');
assert.strictEqual(Auth.usuarioPodeAcessarLoja(userDemo, lojaA), false, 'Demo NAO pode acessar loja real');
const permitidasDemo = Auth.filtrarLojasPermitidas(userDemo, [lojaA, lojaB, lojaDemo]);
assert.strictEqual(permitidasDemo.length, 1);
assert.strictEqual(permitidasDemo[0].id, lojaDemo.id);

// 5. superadmin vê todas
assert.strictEqual(Auth.usuarioPodeAcessarLoja(userSuper, lojaA), true);
assert.strictEqual(Auth.usuarioPodeAcessarLoja(userSuper, lojaDemo), true);
assert.strictEqual(Auth.filtrarLojasPermitidas(userSuper, [lojaA, lojaB, lojaDemo]).length, 3);

// 6. compararSeguro (tempo constante e tamanhos diferentes)
assert.strictEqual(Auth.compararSeguro('abc123', 'abc123'), true);
assert.strictEqual(Auth.compararSeguro('abc123', 'abc124'), false);
assert.strictEqual(Auth.compararSeguro('curto', 'muito-mais-longo-123456'), false);

// 7. PBKDF2 600k + precisaRehash
const hash600k = Auth.hashSenha('SenhaTesteForte!123');
assert.ok(hash600k.startsWith('pbkdf2$600000$'));
assert.strictEqual(Auth.verificarSenha('SenhaTesteForte!123', hash600k), true);
assert.strictEqual(Auth.verificarSenha('errada', hash600k), false);
assert.strictEqual(Auth.precisaRehash(hash600k), false);
assert.strictEqual(Auth.precisaRehash('pbkdf2$100000$00$00'), true);

// 8. CSRF validation
assert.strictEqual(Auth.validarCsrf({ method: 'GET', headers: {} }), true);
assert.strictEqual(Auth.validarCsrf({ method: 'POST', headers: { host: 'orcamentistajc.vercel.app', origin: 'https://orcamentistajc.vercel.app' } }), true);
assert.strictEqual(Auth.validarCsrf({ method: 'POST', headers: { host: 'orcamentistajc.vercel.app', origin: 'https://evil.example' } }), false);
assert.strictEqual(Auth.validarCsrf({ method: 'POST', headers: { host: 'orcamentistajc.vercel.app' } }), false);

// 9. AUTH_SECRET ausente/curto deve lançar erro (sem fallback para service_role)
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-should-never-be-used-as-auth-secret';
process.env.AUTH_SECRET = 'curto';
assert.throws(() => Auth.criarTokenSessao(userLojaA), /AUTH_SECRET/);

console.log('OK: Todos os testes de isolamento multi-tenant e segurança passaram!');
