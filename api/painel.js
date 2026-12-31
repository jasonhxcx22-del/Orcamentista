'use strict';
/*
 * OrçaMetal — API Multi-Loja do Painel Central Comercial (protegida por Auth Cookie HttpOnly).
 * - GET ?loja_id=<uuid|slug|todas>&telefone=<tel>
 * - PATCH: preco | novoProduto | editarProduto | importarCsv | toggleAtivo | config | status
 */
const DB = require('../lib/supabase.js');
const Auth = require('../lib/auth.js');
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
    isDemo: Auth.isLojaDemo(l),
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

function montarConversas(msgRows, sessoesRows, orcRows) {
  const mapaSessoes = new Map((sessoesRows || []).map((s) => [s.telefone, s]));
  const mapaOrc = new Map();
  for (const o of (orcRows || [])) {
    if (o.telefone_cliente && !mapaOrc.has(o.telefone_cliente)) {
      mapaOrc.set(o.telefone_cliente, o);
    }
  }

  const mapaConv = new Map();
  for (const m of (msgRows || [])) {
    const tel = m.telefone || 'sem-numero';
    const atual = mapaConv.get(tel);
    if (!atual) {
      const s = mapaSessoes.get(tel);
      const orc = mapaOrc.get(tel);
      mapaConv.set(tel, {
        telefone: tel,
        nomeCliente: s?.nome_cliente || orc?.cliente || `Cliente ${tel.slice(-4)}`,
        ultimaMensagem: String(m.texto || '').replace(/\s+/g, ' ').slice(0, 90),
        ultimaHora: formatarHoraBR(m.created_at),
        ultimaDataIso: m.created_at,
        comAtendente: Boolean(s?.com_atendente),
        totalMensagens: 1,
        ultimoOrcNumero: orc?.numero || null,
        ultimoOrcTotal: orc ? Number(orc.total || 0) : 0,
        statusOrcamento: orc?.status || null
      });
    } else {
      atual.totalMensagens += 1;
      atual.ultimaMensagem = String(m.texto || '').replace(/\s+/g, ' ').slice(0, 90);
      atual.ultimaHora = formatarHoraBR(m.created_at);
      atual.ultimaDataIso = m.created_at;
    }
  }

  return Array.from(mapaConv.values()).sort((a, b) => {
    const da = new Date(a.ultimaDataIso || 0).getTime();
    const db = new Date(b.ultimaDataIso || 0).getTime();
    return db - da;
  });
}

function mapearDemanda(demandaRows, orcRows) {
  const lista = (demandaRows || []).map((d) => ({
    id: d.id,
    item: d.item_solicitado,
    sku: d.sku_relacionado || null,
    motivo: d.motivo || 'sem_estoque',
    cliente: d.cliente || 'Cliente WhatsApp',
    telefone: d.telefone || null,
    createdAt: d.created_at
  }));

  // Complementa com sem_preco de orçamentos existentes caso a tabela ainda não tenha muitos registros
  for (const o of (orcRows || [])) {
    if (!Array.isArray(o.sem_preco)) continue;
    for (const sp of o.sem_preco) {
      const txt = String(sp || '').trim();
      if (!txt) continue;
      lista.push({
        id: `orc-${o.numero}-${txt.slice(0, 12)}`,
        item: txt.replace(/\s*\(sem estoque[^)]*\)/i, '').trim(),
        sku: null,
        motivo: /sem estoque/i.test(txt) ? 'sem_estoque' : 'sem_preco',
        cliente: o.cliente || 'Cliente WhatsApp',
        telefone: o.telefone_cliente || null,
        createdAt: o.created_at
      });
    }
  }
  return lista;
}

module.exports = async function handler(req, res) {
  const auth = Auth.exigirAutenticacao(req);
  if (!auth.ok) {
    return res.status(401).json({ erro: 'Sessão expirada ou não autenticada.' });
  }
  const usuario = auth.usuario;

  try {
    const body = req.method === 'PATCH'
      ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}))
      : {};

    const lojaParamBruto = req.query?.loja_id || req.query?.loja || body.loja_id || null;
    const escopo = Auth.resolverEscopoLoja(usuario, lojaParamBruto);
    const lojaParam = escopo.lojaParam;
    const isTodas = req.method === 'GET' && escopo.podeVerTodas && String(lojaParam || '').toLowerCase() === 'todas';

    const todasLojas = await DB.listarLojas().catch(() => []);
    const lojasVisiveis = Auth.filtrarLojasPermitidas(usuario, todasLojas);
    const idsPermitidos = new Set(lojasVisiveis.map((l) => l.id));
    const mapaLojas = new Map(lojasVisiveis.map((l) => [l.id, l]));

    if (isTodas) {
      if (!lojasVisiveis.length) {
        return res.status(403).json({ erro: 'Nenhuma loja disponível para este perfil.' });
      }
      const lojaRef = lojasVisiveis[0];
      const isDemo = usuario.role === 'demo';
      const [orcRowsBruto, contadoresBruto, produtosRef, demandaRowsBruto] = await Promise.all([
        DB.listarOrcamentosTodasLojas(250),
        isDemo
          ? Promise.all(lojasVisiveis.map((l) => DB.obterContadoresMensais(l.id)))
          : DB.obterContadoresMensais(null),
        DB.listarProdutos(lojaRef.id, { incluirInativos: true }),
        DB.listarDemandaNaoAtendida(null, 120)
      ]);
      const orcRows = isDemo ? orcRowsBruto.filter((o) => idsPermitidos.has(o.loja_id)) : orcRowsBruto;
      const demandaRows = isDemo ? demandaRowsBruto.filter((d) => idsPermitidos.has(d.loja_id)) : demandaRowsBruto;
      const contadores = Array.isArray(contadoresBruto)
        ? contadoresBruto.reduce((acc, c) => ({
            orcamentosMes: acc.orcamentosMes + Number(c?.orcamentosMes || 0),
            sessoesMes: acc.sessoesMes + Number(c?.sessoesMes || 0),
            mensagensMes: acc.mensagensMes + Number(c?.mensagensMes || 0)
          }), { orcamentosMes: 0, sessoesMes: 0, mensagensMes: 0 })
        : contadoresBruto;
      const limiteSoma = lojasVisiveis.reduce((s, l) => s + Number(l.limite_orcamentos_mes || 300), 0) || 1300;
      const nomeConsolidado = isDemo
        ? `Todas as lojas modelo (${lojasVisiveis.length})`
        : `Todas as lojas (${lojasVisiveis.length})`;
      return res.status(200).json({
        modo: 'supabase',
        usuario,
        visaoTodas: true,
        lojas: lojasVisiveis.map(mapearLojaResumo),
        lojaAtiva: { id: 'todas', slug: 'todas', nome: nomeConsolidado, plano: 'pro', limiteOrcamentosMes: limiteSoma },
        contadoresMes: { ...contadores, limiteMes: limiteSoma, plano: 'pro' },
        config: MotorServer.mapearLojaParaConfig(lojaRef),
        catalogo: MotorServer.mapearProdutosParaMotor(produtosRef),
        orcamentos: orcRows.map((o) => mapearOrcamento(o, mapaLojas)),
        conversas: [],
        mensagens: [],
        demandaNaoAtendida: mapearDemanda(demandaRows, orcRows),
        sessao: { telefoneAtivo: null, comAtendente: false, pendentes: null, ultimo: null }
      });
    }

    const isUuid = lojaParam && /^[0-9a-f-]{36}$/i.test(String(lojaParam));
    const loja = lojaParam
      ? await DB.obterLoja(isUuid ? { id: lojaParam } : { slug: lojaParam })
      : (usuario.role === 'demo' && lojasVisiveis.length ? lojasVisiveis[0] : await DB.obterLoja());

    if (!loja) {
      return res.status(503).json({ erro: 'Banco não inicializado. Execute os scripts SQL em supabase/.' });
    }
    if (!Auth.usuarioPodeAcessarLoja(usuario, loja)) {
      return res.status(403).json({ erro: 'Acesso não permitido a esta loja.' });
    }

    if (req.method === 'GET') {
      const [produtosRows, orcRows, msgRows, sessoesRows, demandaRows, contadores] = await Promise.all([
        DB.listarProdutos(loja.id, { incluirInativos: true }),
        DB.listarOrcamentos(loja.id, 200),
        DB.listarMensagensRecentes(loja.id, req.query?.telefone || null, 300),
        DB.listarSessoesLoja(loja.id, 100),
        DB.listarDemandaNaoAtendida(loja.id, 120),
        DB.obterContadoresMensais(loja.id)
      ]);

      const conversas = montarConversas(msgRows, sessoesRows, orcRows);
      const ultimoTelefone = req.query?.telefone
        || conversas[0]?.telefone
        || (orcRows.find((o) => o.telefone_cliente)?.telefone_cliente || null);
      const sessaoDb = ultimoTelefone ? (sessoesRows.find((s) => s.telefone === ultimoTelefone) || await DB.obterSessao(loja.id, ultimoTelefone)) : null;

      return res.status(200).json({
        modo: 'supabase',
        usuario,
        visaoTodas: false,
        lojas: (lojasVisiveis.length ? lojasVisiveis : [loja]).map(mapearLojaResumo),
        lojaAtiva: mapearLojaResumo(loja),
        contadoresMes: {
          ...contadores,
          limiteMes: Number(loja.limite_orcamentos_mes || 300),
          plano: loja.plano || 'essencial'
        },
        config: MotorServer.mapearLojaParaConfig(loja),
        catalogo: MotorServer.mapearProdutosParaMotor(produtosRows),
        orcamentos: orcRows.map((o) => mapearOrcamento(o, mapaLojas)),
        conversas,
        mensagens: msgRows.map((m) => ({
          id: m.id,
          telefone: m.telefone,
          autor: m.autor,
          tipo: m.tipo,
          texto: m.texto,
          createdAt: m.created_at,
          hora: formatarHoraBR(m.created_at)
        })),
        demandaNaoAtendida: mapearDemanda(demandaRows, orcRows),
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

      if (body.acao === 'novoProduto' || body.acao === 'editarProduto') {
        const criado = await DB.criarProduto(loja.id, body.produto || {});
        return res.status(200).json({ ok: true, produto: criado });
      }

      if (body.acao === 'importarCsv') {
        const lista = Array.isArray(body.produtos) ? body.produtos.slice(0, 500) : [];
        if (!lista.length) return res.status(400).json({ erro: 'Nenhum produto válido encontrado no CSV.' });
        let importados = 0;
        const erros = [];
        for (const item of lista) {
          try {
            await DB.criarProduto(loja.id, item);
            importados++;
          } catch (e) {
            erros.push({ id: item.id || item.nome, erro: e.message });
          }
        }
        return res.status(200).json({ ok: true, importados, erros });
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
