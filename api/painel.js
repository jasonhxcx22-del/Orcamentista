'use strict';
/*
 * API do Painel Web (Supabase como fonte da verdade).
 * - GET: carrega loja, catálogo, orçamentos e mensagens recentes.
 * - PATCH: atualiza preço de produto, configurações da loja ou status de orçamento.
 */
const DB = require('../lib/supabase.js');
const MotorServer = require('../lib/motor-server.js');

function formatarDataBR(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).replace(',', '');
}

function formatarHoraBR(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit'
  });
}

module.exports = async function handler(req, res) {
  if (!DB.verificarPinPainel(req)) {
    return res.status(401).json({ erro: 'PIN do painel inválido ou ausente.' });
  }

  try {
    const loja = await DB.obterLoja();
    if (!loja) {
      return res.status(503).json({ erro: 'Banco não inicializado. Execute supabase/001_schema_inicial.sql.' });
    }

    if (req.method === 'GET') {
      const [produtosRows, orcRows, msgRows] = await Promise.all([
        DB.listarProdutos(loja.id),
        DB.listarOrcamentos(loja.id, 100),
        DB.listarMensagensRecentes(loja.id, req.query?.telefone || null, 120)
      ]);

      const ultimoTelefone = msgRows.length
        ? msgRows[msgRows.length - 1].telefone
        : (orcRows.find((o) => o.telefone_cliente)?.telefone_cliente || null);
      const sessaoDb = ultimoTelefone ? await DB.obterSessao(loja.id, ultimoTelefone) : null;

      return res.status(200).json({
        modo: 'supabase',
        config: MotorServer.mapearLojaParaConfig(loja),
        catalogo: MotorServer.mapearProdutosParaMotor(produtosRows),
        orcamentos: orcRows.map((o) => ({
          numero: o.numero,
          telefone: o.telefone_cliente || null,
          cliente: o.cliente,
          quando: formatarDataBR(o.created_at),
          resumo: o.resumo,
          subtotal: Number(o.subtotal || 0),
          desconto: Number(o.desconto || 0),
          total: Number(o.total || 0),
          status: o.status,
          tempoResposta: Number(o.tempo_resposta || 0),
          historico: Boolean(o.historico),
          aprovado: Boolean(o.aprovado),
          linhas: Array.isArray(o.linhas) ? o.linhas : [],
          semPreco: Array.isArray(o.sem_preco) ? o.sem_preco : [],
          avisos: Array.isArray(o.avisos) ? o.avisos : [],
          texto: o.texto_whatsapp || ''
        })),
        mensagens: msgRows.map((m) => ({
          id: m.id,
          telefone: m.telefone,
          autor: m.autor,
          tipo: m.tipo,
          texto: m.texto,
          hora: formatarHoraBR(m.created_at)
        })),
        sessao: {
          telefoneAtivo: ultimoTelefone,
          comAtendente: Boolean(sessaoDb?.com_atendente),
          pendentes: sessaoDb?.pendentes || null,
          ultimo: sessaoDb?.ultimo || null
        }
      });
    }

    if (req.method === 'PATCH') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});

      if (body.acao === 'preco') {
        const atualizado = await DB.atualizarPrecoProduto(loja.id, body.id, body.valor);
        if (!atualizado) return res.status(404).json({ erro: 'Produto não encontrado.' });
        return res.status(200).json({ ok: true, produto: atualizado });
      }

      if (body.acao === 'config') {
        const c = body.patch || {};
        const patchDb = {};
        if (c.loja !== undefined) patchDb.nome = String(c.loja).trim();
        if (c.proximaEntrega !== undefined) patchDb.proxima_entrega = String(c.proximaEntrega).trim();
        if (c.descontoVista !== undefined) patchDb.desconto_vista = Math.max(0, Math.min(50, Number(c.descontoVista) || 0));
        if (c.validadeDias !== undefined) patchDb.validade_dias = Math.max(1, Math.min(60, Number(c.validadeDias) || 5));
        if (c.espPadrao !== undefined && [15, 20, 25].includes(Number(c.espPadrao))) patchDb.esp_padrao = Number(c.espPadrao);
        if (c.parcelamento !== undefined) patchDb.parcelamento = String(c.parcelamento).trim();
        if (c.horario !== undefined) patchDb.horario = String(c.horario).trim();
        if (c.copiloto !== undefined) patchDb.copiloto = Boolean(c.copiloto);

        const upd = await DB.atualizarLoja(loja.id, patchDb);
        return res.status(200).json({ ok: true, config: MotorServer.mapearLojaParaConfig(upd) });
      }

      if (body.acao === 'status') {
        const permitidos = ['Aguardando aprovação', 'Com atendente', 'Enviado', 'Fechado', 'Perdido'];
        if (!permitidos.includes(body.status)) {
          return res.status(400).json({ erro: 'Status inválido.' });
        }
        const upd = await DB.atualizarOrcamento(loja.id, Number(body.numero), {
          status: body.status,
          aprovado: body.status === 'Enviado' ? true : undefined
        });
        if (!upd) return res.status(404).json({ erro: 'Orçamento não encontrado.' });
        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ erro: 'Ação inválida.' });
    }

    return res.status(405).json({ erro: 'Método não permitido.' });
  } catch (err) {
    console.error('Erro em /api/painel:', err);
    return res.status(500).json({ erro: err.message });
  }
};
