'use strict';
/*
 * FerroFlow — API Multi-Loja do Painel Central Comercial.
 * - GET ?loja_id=<uuid|slug|todas>&telefone=<tel>
 * - PATCH: preco | novoProduto | toggleAtivo | config | status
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

function mapearLojaResumo(l) {
  return {
    id: l.id,
    slug: l.slug,
    nome: l.nome,
    cidade: l.cidade || 'Guarulhos - SP',
    plano: l.plano || 'essencial',
    limiteOrcamentosMes: Number(l.limite_orcamentos_mes || 300),
    whatsappProvider: l.whatsapp_provider || process.env.WHATSAPP_PROVIDER || 'evolution',
    whatsappInstance: l.whatsapp_instance || process.env.EVOLUTION_INSTANCE || '',
    donoWhatsapp: l.dono_whatsapp || ''
  };
}

function mapearOrcamento(o, mapaLojas = null) {
  const lojaInfo = mapaLojas ? mapaLojas.get(o.loja_id) : null;
  return {
    numero: o.numero,
    lojaId: o.loja_id,
    lojaNome: lojaInfo ? lojaInfo.nome : undefined,
    telefone: o.telefone_cliente || null,
    cliente: o.cliente,
    quando: formatarDataBR(o.created_at),
    createdAt: o.created_at,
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
  };
}

module.exports = async function handler(req, res) {
  if (!DB.verificarPinPainel(req)) {
    return res.status(401).json({ erro: 'PIN do painel inválido ou ausente.' });
  }

  try {
    const body = req.method === 'PATCH'
      ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}))
      : {};

    const lojaParam = req.query?.loja_id || req.query?.loja || body.loja_id || null;
    const isTodas = req.method === 'GET' && String(lojaParam || '').toLowerCase() === 'todas';

    const todasLojas = await DB.listarLojas().catch(() => []);
    const mapaLojas = new Map(todasLojas.map((l) => [l.id, l]));

    if (isTodas) {
      const lojaRef = todasLojas[0] || await DB.obterLoja();
      if (!lojaRef) return res.status(503).json({ erro: 'Banco não inicializado.' });
      const [orcRows, contadores, produtosRef] = await Promise.all([
        DB.listarOrcamentosTodasLojas(250),
        DB.obterContadoresMensais(null),
        DB.listarProdutos(lojaRef.id, { incluirInativos: true })
      ]);
      const limiteSoma = todasLojas.reduce((s, l) => s + Number(l.limite_orcamentos_mes || 300), 0) || 1300;
      return res.status(200).json({
        modo: 'supabase',
        visaoTodas: true,
        lojas: todasLojas.map(mapearLojaResumo),
        lojaAtiva: { id: 'todas', slug: 'todas', nome: `Todas as lojas (${todasLojas.length})`, plano: 'pro', limiteOrcamentosMes: limiteSoma },
        contadoresMes: {
          ...contadores,
          limiteMes: limiteSoma,
          plano: 'pro'
        },
        config: MotorServer.mapearLojaParaConfig(lojaRef),
        catalogo: MotorServer.mapearProdutosParaMotor(produtosRef),
        orcamentos: orcRows.map((o) => mapearOrcamento(o, mapaLojas)),
        mensagens: [],
        sessao: { telefoneAtivo: null, comAtendente: false, pendentes: null, ultimo: null }
      });
    }

    const isUuid = lojaParam && /^[0-9a-f-]{36}$/i.test(String(lojaParam));
    const loja = lojaParam
      ? await DB.obterLoja(isUuid ? { id: lojaParam } : { slug: lojaParam })
      : await DB.obterLoja();

    if (!loja) {
      return res.status(503).json({ erro: 'Banco não inicializado. Execute os scripts SQL em supabase/.' });
    }

    if (req.method === 'GET') {
      const [produtosRows, orcRows, msgRows, contadores] = await Promise.all([
        DB.listarProdutos(loja.id, { incluirInativos: true }),
        DB.listarOrcamentos(loja.id, 200),
        DB.listarMensagensRecentes(loja.id, req.query?.telefone || null, 120),
        DB.obterContadoresMensais(loja.id)
      ]);

      const ultimoTelefone = msgRows.length
        ? msgRows[msgRows.length - 1].telefone
        : (orcRows.find((o) => o.telefone_cliente)?.telefone_cliente || null);
      const sessaoDb = ultimoTelefone ? await DB.obterSessao(loja.id, ultimoTelefone) : null;

      return res.status(200).json({
        modo: 'supabase',
        visaoTodas: false,
        lojas: (todasLojas.length ? todasLojas : [loja]).map(mapearLojaResumo),
        lojaAtiva: mapearLojaResumo(loja),
        contadoresMes: {
          ...contadores,
          limiteMes: Number(loja.limite_orcamentos_mes || 300),
          plano: loja.plano || 'essencial'
        },
        config: MotorServer.mapearLojaParaConfig(loja),
        catalogo: MotorServer.mapearProdutosParaMotor(produtosRows),
        orcamentos: orcRows.map((o) => mapearOrcamento(o, mapaLojas)),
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
          ultimo: sessaoDb?.ultimo || null,
          encerradaEm: sessaoDb?.encerrada_em || null
        }
      });
    }

    if (req.method === 'PATCH') {
      if (body.acao === 'preco') {
        const atualizado = await DB.atualizarPrecoProduto(loja.id, body.id, body.valor);
        if (!atualizado) return res.status(404).json({ erro: 'Produto não encontrado.' });
        return res.status(200).json({ ok: true, produto: atualizado });
      }

      if (body.acao === 'toggleAtivo') {
        const atualizado = await DB.alternarAtivoProduto(loja.id, body.id, body.ativo);
        if (!atualizado) return res.status(404).json({ erro: 'Produto não encontrado.' });
        return res.status(200).json({ ok: true, produto: atualizado });
      }

      if (body.acao === 'novoProduto') {
        const criado = await DB.criarProduto(loja.id, body.produto || {});
        return res.status(200).json({ ok: true, produto: criado });
      }

      if (body.acao === 'config') {
        const c = body.patch || {};
        const patchDb = {};
        if (c.loja !== undefined) patchDb.nome = String(c.loja).trim();
        if (c.cidade !== undefined) patchDb.cidade = String(c.cidade).trim();
        if (c.proximaEntrega !== undefined) patchDb.proxima_entrega = String(c.proximaEntrega).trim();
        if (c.descontoVista !== undefined) patchDb.desconto_vista = Math.max(0, Math.min(50, Number(c.descontoVista) || 0));
        if (c.validadeDias !== undefined) patchDb.validade_dias = Math.max(1, Math.min(60, Number(c.validadeDias) || 5));
        if (c.espPadrao !== undefined && [15, 20, 25].includes(Number(c.espPadrao))) patchDb.esp_padrao = Number(c.espPadrao);
        if (c.parcelamento !== undefined) patchDb.parcelamento = String(c.parcelamento).trim();
        if (c.horario !== undefined) patchDb.horario = String(c.horario).trim();
        if (c.copiloto !== undefined) patchDb.copiloto = Boolean(c.copiloto);
        if (c.donoWhatsapp !== undefined) patchDb.dono_whatsapp = String(c.donoWhatsapp).replace(/\D/g, '') || null;
        if (c.whatsappProvider !== undefined && ['evolution', 'meta', 'zapi'].includes(c.whatsappProvider)) {
          patchDb.whatsapp_provider = c.whatsappProvider;
        }
        if (c.whatsappInstance !== undefined) patchDb.whatsapp_instance = String(c.whatsappInstance).trim() || null;
        if (c.plano !== undefined && ['piloto', 'essencial', 'pro'].includes(c.plano)) {
          patchDb.plano = c.plano;
          if (c.limiteOrcamentosMes === undefined) {
            patchDb.limite_orcamentos_mes = c.plano === 'pro' ? 1000 : 300;
          }
        }
        if (c.limiteOrcamentosMes !== undefined) {
          patchDb.limite_orcamentos_mes = Math.max(1, Number(c.limiteOrcamentosMes) || 300);
        }

        const upd = await DB.atualizarLoja(loja.id, patchDb);
        return res.status(200).json({ ok: true, config: MotorServer.mapearLojaParaConfig(upd || loja) });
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
