'use strict';
/*
 * OrçaMetal — Utilitário CLI para gerar SQL seguro de criação/rotação de usuário.
 * Gera hash PBKDF2-SHA256 com 600.000 iterações e salt aleatório de 16 bytes.
 * NUNCA salva senhas em disco ou no repositório.
 *
 * Uso:
 *   NOVA_SENHA='SuaSenhaForteAqui!' node scripts/criar-usuario.js \
 *     --email dono@sualoja.com.br \
 *     --nome "Dono da Loja" \
 *     --role loja \
 *     --loja-slug slug-da-loja
 *
 * Roles aceitas: superadmin | demo | loja
 * Também aceita incremento de session_version automático para revogar sessões antigas.
 */
const crypto = require('crypto');

const ITERACOES = 600000;

function lerArg(nome) {
  const idx = process.argv.indexOf(`--${nome}`);
  if (idx === -1 || idx + 1 >= process.argv.length) return '';
  return String(process.argv[idx + 1] || '').trim();
}

function escaparSql(str) {
  return String(str).replace(/'/g, "''");
}

function main() {
  const email = lerArg('email').toLowerCase();
  const nome = lerArg('nome') || email;
  const role = (lerArg('role') || 'loja').toLowerCase();
  const lojaSlug = lerArg('loja-slug');
  const senha = String(process.env.NOVA_SENHA || lerArg('senha') || '');

  if (!email || !email.includes('@')) {
    console.error('Erro: informe --email valido.');
    process.exit(1);
  }
  if (!['superadmin', 'demo', 'loja'].includes(role)) {
    console.error('Erro: --role deve ser superadmin, demo ou loja.');
    process.exit(1);
  }
  if (role === 'loja' && !lojaSlug) {
    console.error('Erro: para --role loja, informe --loja-slug.');
    process.exit(1);
  }
  if (senha.length < 10) {
    console.error('Erro: informe NOVA_SENHA (minimo 10 caracteres).');
    process.exit(1);
  }

  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(senha, salt, ITERACOES, 32, 'sha256');
  const hash = `pbkdf2$${ITERACOES}$${salt.toString('hex')}$${derived.toString('hex')}`;

  const emailSql = escaparSql(email);
  const nomeSql = escaparSql(nome);
  const hashSql = escaparSql(hash);

  console.log('-- Execute no SQL Editor do Supabase (revoga sessoes antigas ao atualizar):');
  if (role === 'loja') {
    const slugSql = escaparSql(lojaSlug);
    console.log(`with loja_alvo as (
  select id from public.lojas where slug = '${slugSql}' limit 1
)
insert into public.usuarios_painel (email, nome, senha_hash, role, loja_id, session_version, ativo)
select '${emailSql}', '${nomeSql}', '${hashSql}', 'loja', loja_alvo.id, 1, true
from loja_alvo
on conflict (email) do update
set nome = excluded.nome,
    senha_hash = excluded.senha_hash,
    role = 'loja',
    loja_id = excluded.loja_id,
    session_version = public.usuarios_painel.session_version + 1,
    ativo = true,
    updated_at = now();`);
  } else {
    console.log(`insert into public.usuarios_painel (email, nome, senha_hash, role, loja_id, session_version, ativo)
values ('${emailSql}', '${nomeSql}', '${hashSql}', '${role}', null, 1, true)
on conflict (email) do update
set nome = excluded.nome,
    senha_hash = excluded.senha_hash,
    role = '${role}',
    loja_id = null,
    session_version = public.usuarios_painel.session_version + 1,
    ativo = true,
    updated_at = now();`);
  }
}

main();
