'use strict';
/*
 * FerroFlow — Núcleo compartilhado de estado (Multi-Loja + Híbrido Supabase / offline).
 *
 * Responsabilidades:
 * - Gerenciar multi-tenant por loja_id (ferro-aco-jc, faguifer e visão "todas").
 * - Integrar diretamente com catalogo.js, motor.js e bot.js no modo teste/offline.
 * - Sincronizar com /api/painel, /api/aprovar, /api/responder e /api/resumo-semanal na Vercel.
 * - Fornecer séries de atividade (7d/30d/90d), ranking de produtos e contadores mensais.
 */
const AppCore = (() => {
  const STORAGE_KEY = 'orcametal_state_v3';
  const PIN_STORAGE = 'orcamentista_jc_pin';

  const CENARIOS_RAPIDOS = [
    { label: '14 colunas 9x14 · 3,20 m', nota: 'Orçamento 287306', texto: '14 colunas 9x14 de 3,20 m' },
    { label: '50 m baldrame + entrega', nota: 'Orçamento 224283', texto: '50 metros de baldrame 10x20 e quando entrega?' },
    { label: 'Sapatas + colunas estribo 20', nota: 'Orçamento 209528', texto: '15 sapatas 50x50 e 15 colunas 9x15 de 3m estribo 20' },
    { label: 'Pedido incompleto (pergunta)', nota: 'Fluxo guiado', texto: 'Preciso de 10 colunas 9x14' },
    { label: 'Lista do caderno (portão)', nota: 'Serralheria', texto: '6 lambril, 6 tubo 50x30, 4 roldanas, 2 fechaduras, 2 cantoneiras' },
    { label: 'Parcela em quantas vezes?', nota: 'Dúvida comercial', texto: 'Parcela em quantas vezes?' }
  ];

  const STATUS_OPCOES = ['Aguardando aprovação', 'Com atendente', 'Enviado', 'Fechado', 'Perdido'];

  const CATEGORIAS_CATALOGO = [
    { key: 'coluna', label: 'Colunas Armadas (por metro)' },
    { key: 'baldrame', label: 'Baldrames / Vigas (por metro)' },
    { key: 'sapata', label: 'Sapatas (unidade)' },
    { key: 'barra', label: 'Vergalhões (barra 12 m)' },
    { key: 'arame', label: 'Arame' },
    { key: 'diverso', label: 'Serralheria e Diversos' }
  ];

  const LOJAS_OFFLINE = [
    { id: 'ferro-aco-jc', slug: 'ferro-aco-jc', nome: 'Loja Modelo 1', cidade: 'Demonstração · São Paulo - SP', plano: 'piloto', limiteOrcamentosMes: 300, isDemo: true, whatsappProvider: 'evolution', whatsappInstance: 'MetalFlow', donoWhatsapp: '' },
    { id: 'faguifer', slug: 'faguifer', nome: 'Loja Modelo 2', cidade: 'Demonstração · São Paulo - SP', plano: 'pro', limiteOrcamentosMes: 1000, isDemo: true, whatsappProvider: 'evolution', whatsappInstance: '', donoWhatsapp: '' }
  ];

  function horaAtual() {
    return new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }

  function dataHoraAtual() {
    const d = new Date();
    return `${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  }

  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function formatarWhatsApp(texto) {
    let s = escapeHtml(texto);
    s = s.replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>');
    s = s.replace(/_([^_\n]+)_/g, '<em>$1</em>');
    return s.replace(/\n/g, '<br>');
  }

  function formatarTempo(segundos) {
    const n = Number(segundos);
    if (!Number.isFinite(n) || n < 0) return '—';
    if (n < 60) return `${Math.round(n)} s`;
    const min = Math.round(n / 60);
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m ? `${h}h ${m}min` : `${h}h`;
  }

  function brl(valor) {
    return (Number(valor) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function normalizarOrcOffline(item, idx, lojaSlug, lojaNome) {
    const diasAtras = [0, 1, 2, 4, 6][idx % 5];
    const dt = new Date(Date.now() - diasAtras * 24 * 60 * 60 * 1000);
    return {
      numero: item.numero,
      lojaId: lojaSlug,
      lojaNome,
      telefone: item.telefone || '5511985211209',
      cliente: item.cliente || 'Cliente balcão (exemplo)',
      quando: item.quando || dataHoraAtual(),
      createdAt: item.createdAt || dt.toISOString(),
      resumo: item.resumo || '',
      subtotal: item.subtotal ?? item.total ?? 0,
      desconto: item.desconto ?? 0,
      total: item.total ?? 0,
      status: item.status || 'Enviado',
      tempoResposta: item.tempoResposta ?? 0,
      historico: Boolean(item.historico),
      linhas: Array.isArray(item.linhas) ? item.linhas : [],
      semPreco: Array.isArray(item.semPreco) ? item.semPreco : [],
      avisos: Array.isArray(item.avisos) ? item.avisos : [],
      texto: item.texto || '',
      aprovado: item.aprovado !== false
    };
  }

  function criarSeedFaguifer() {
    const base = Date.now();
    return [
      { numero: 104500, lojaId: 'faguifer', lojaNome: 'Loja Modelo 2', telefone: '5511994445566', cliente: 'Esquadrias Cumbica', quando: dataHoraAtual(), createdAt: new Date(base - 3600000).toISOString(), resumo: '10 perfis de alumínio anodizado', subtotal: 1180, desconto: 0, total: 1180, status: 'Com atendente', tempoResposta: 0, historico: false, aprovado: true, linhas: [{ descricao: 'Perfil de alumínio anodizado (6 m)', qtd: 10, unidade: 'barra', unit: 118, total: 1180 }], semPreco: [], avisos: [], texto: '' },
      { numero: 104499, lojaId: 'faguifer', lojaNome: 'Loja Modelo 2', telefone: '5511993334455', cliente: 'Obra Pimentas (Ricardo)', quando: dataHoraAtual(), createdAt: new Date(base - 14400000).toISOString(), resumo: '16 colunas 9x14 · 8 sapatas 50x50', subtotal: 1248, desconto: 62.4, total: 1185.6, status: 'Aguardando aprovação', tempoResposta: 0, historico: false, aprovado: false, linhas: [{ descricao: 'Coluna 9x14 · 3,00 m', qtd: 16, unidade: 'un', unit: 54.6, total: 873.6 }, { descricao: 'Sapata 50x50 armada', qtd: 8, unidade: 'un', unit: 46.8, total: 374.4 }], semPreco: [], avisos: [], texto: '*ORÇAMENTO Nº 104499*\nLoja Modelo 2\nTotal à vista: R$ 1.185,60' },
      { numero: 104498, lojaId: 'faguifer', lojaNome: 'Loja Modelo 2', telefone: '5511992223344', cliente: 'Serralheria Bonsucesso', quando: dataHoraAtual(), createdAt: new Date(base - 3 * 86400000).toISOString(), resumo: '18 metalons 50x30 · 6 chapas galv.', subtotal: 2666.4, desconto: 133.32, total: 2533.08, status: 'Enviado', tempoResposta: 3, historico: false, aprovado: true, linhas: [{ descricao: 'Metalon galvanizado 50×30 (6 m)', qtd: 18, unidade: 'barra', unit: 91.5, total: 1647 }, { descricao: 'Chapa galvanizada #22', qtd: 6, unidade: 'un', unit: 169.9, total: 1019.4 }], semPreco: [], avisos: [], texto: '' },
      { numero: 104497, lojaId: 'faguifer', lojaNome: 'Loja Modelo 2', telefone: '5511991112233', cliente: 'Construtora Vila Galvão', quando: dataHoraAtual(), createdAt: new Date(base - 6 * 86400000).toISOString(), resumo: '20 telas soldadas Q92 · 12 barras 10 mm', subtotal: 3334.8, desconto: 166.74, total: 3168.06, status: 'Fechado', tempoResposta: 2, historico: false, aprovado: true, linhas: [{ descricao: 'Tela soldada Q92 (2,45×6m)', qtd: 20, unidade: 'un', unit: 138, total: 2760 }, { descricao: 'Vergalhão CA-50 10mm (12m)', qtd: 12, unidade: 'barra', unit: 47.9, total: 574.8 }], semPreco: [], avisos: [], texto: '' }
    ];
  }

  function criarEstadoInicial() {
    const config = {
      ...clone(CONFIG_PADRAO),
      id: 'ferro-aco-jc',
      slug: 'ferro-aco-jc',
      cidade: 'Pimentas · Guarulhos - SP',
      plano: 'piloto',
      limiteOrcamentosMes: 300,
      whatsappProvider: 'evolution',
      whatsappInstance: 'MetalFlow',
      donoWhatsapp: ''
    };
    const catalogo = clone(CATALOGO_PADRAO).map((p) => ({ ...p, ativo: true }));
    const orcsJC = HISTORICO_EXEMPLO.slice().reverse().map((o, i) => normalizarOrcOffline(o, i, 'ferro-aco-jc', 'Loja Modelo 1'));
    return {
      lojas: clone(LOJAS_OFFLINE),
      lojaAtivaId: 'ferro-aco-jc',
      contadoresMes: { orcamentosMes: orcsJC.length, limiteMes: 300, sessoesMes: 18, mensagensMes: 64, plano: 'piloto' },
      catalogo,
      config,
      seq: 287306,
      orcamentos: orcsJC,
      orcamentosFaguiferCache: criarSeedFaguifer(),
      mensagens: [{ id: 'm-init', autor: 'bot', texto: Bot.boasVindas(config), hora: horaAtual() }],
      sessao: Bot.novaSessao(),
      ultimoOrcamentoSelecionado: orcsJC[0]?.numero ?? null,
      alertas: []
    };
  }

  function carregarEstado() {
    try {
      const bruto = localStorage.getItem(STORAGE_KEY);
      if (!bruto) return criarEstadoInicial();
      const parsed = JSON.parse(bruto);
      if (!parsed || !Array.isArray(parsed.catalogo) || !parsed.config) return criarEstadoInicial();
      if (!Array.isArray(parsed.lojas) || !parsed.lojas.length) parsed.lojas = clone(LOJAS_OFFLINE);
      if (!parsed.lojaAtivaId) parsed.lojaAtivaId = parsed.lojas[0].id;
      if (!parsed.sessao) parsed.sessao = Bot.novaSessao();
      if (!Array.isArray(parsed.mensagens)) parsed.mensagens = [];
      if (!Array.isArray(parsed.orcamentosFaguiferCache)) parsed.orcamentosFaguiferCache = criarSeedFaguifer();
      return parsed;
    } catch (_err) {
      return criarEstadoInicial();
    }
  }

  let estado = carregarEstado();
  let modoRemoto = false;
  let telefoneAtivo = null;
  let usuarioAtual = null;
  const ouvintes = new Set();

  function salvarEstado() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(estado)); } catch (_e) { /* ignora */ }
  }

  function emitir() {
    ouvintes.forEach((fn) => { try { fn(estado); } catch (e) { console.error(e); } });
  }

  function notificar() {
    salvarEstado();
    emitir();
  }

  function inscrever(fn) {
    ouvintes.add(fn);
    return () => ouvintes.delete(fn);
  }

  function headersApi() {
    const h = { 'Content-Type': 'application/json' };
    try {
      const pin = sessionStorage.getItem(PIN_STORAGE);
      if (pin) h['x-painel-pin'] = pin;
    } catch (_e) { /* ignora */ }
    return h;
  }

  async function apiCall(path, { method = 'GET', body } = {}) {
    const resp = await fetch(path, {
      method,
      headers: headersApi(),
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    if (resp.status === 401 && typeof window !== 'undefined' && /^https?:/.test(window.location.protocol)) {
      window.location.href = 'login.html';
      throw new Error('Sessão expirada. Redirecionando para o login.');
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data?.erro || `HTTP ${resp.status}`);
    return data;
  }

  function lojaParamAtiva() {
    return estado.lojaAtivaId || '';
  }

  async function fazerLogout() {
    try {
      await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao: 'logout' })
      });
    } catch (_e) { /* ignora */ }
    try { sessionStorage.removeItem(PIN_STORAGE); } catch (_e) { /* ignora */ }
    window.location.href = 'login.html';
  }

  async function sincronizarRemoto(lojaOverride = null) {
    if (typeof window === 'undefined' || !/^https?:/.test(window.location.protocol)) return false;
    try {
      const alvo = lojaOverride !== null ? lojaOverride : lojaParamAtiva();
      const qs = alvo ? `?loja_id=${encodeURIComponent(alvo)}` : '';
      const resp = await fetch(`/api/painel${qs}`, { headers: headersApi() });
      if (resp.status === 404 || resp.status === 405 || resp.status === 503) return false;
      if (resp.status === 401) {
        window.location.href = 'login.html';
        return false;
      }
      if (!resp.ok) return false;
      const data = await resp.json();
      if (!data || data.modo !== 'supabase') return false;

      modoRemoto = true;
      usuarioAtual = data.usuario || usuarioAtual;
      const conversasResp = Array.isArray(data.conversas) ? data.conversas : [];
      if (!telefoneAtivo || (conversasResp.length && !conversasResp.some((c) => c.telefone === telefoneAtivo))) {
        telefoneAtivo = data.sessao?.telefoneAtivo || conversasResp[0]?.telefone || null;
      }
      const lojaIdResp = data.lojaAtiva?.id || alvo || estado.lojaAtivaId;
      const convAtiva = conversasResp.find((c) => c.telefone === telefoneAtivo);

      estado = {
        ...estado,
        lojas: Array.isArray(data.lojas) && data.lojas.length ? data.lojas : estado.lojas,
        lojaAtivaId: lojaIdResp,
        contadoresMes: data.contadoresMes || estado.contadoresMes,
        catalogo: Array.isArray(data.catalogo) && data.catalogo.length ? data.catalogo : estado.catalogo,
        config: data.config || estado.config,
        orcamentos: Array.isArray(data.orcamentos) ? data.orcamentos : estado.orcamentos,
        conversas: conversasResp,
        demandaNaoAtendida: Array.isArray(data.demandaNaoAtendida) ? data.demandaNaoAtendida : [],
        mensagens: Array.isArray(data.mensagens) && data.mensagens.length
          ? data.mensagens
          : [{ id: 'm-init', telefone: telefoneAtivo || 'simulador', autor: 'bot', tipo: 'text', texto: Bot.boasVindas(data.config || estado.config), hora: horaAtual() }],
        sessao: {
          pendentes: data.sessao?.pendentes || null,
          numeroPendente: null,
          ultimo: data.sessao?.ultimo || null,
          comAtendente: convAtiva ? Boolean(convAtiva.comAtendente) : Boolean(data.sessao?.comAtendente),
          encerradaEm: data.sessao?.encerradaEm || null
        },
        ultimoOrcamentoSelecionado: estado.ultimoOrcamentoSelecionado || data.orcamentos?.[0]?.numero || null
      };
      emitir();
      return true;
    } catch (_err) {
      return false;
    }
  }

  function selecionarConversa(telefone) {
    if (!telefone) return;
    telefoneAtivo = telefone;
    const conv = (estado.conversas || []).find((c) => c.telefone === telefone);
    if (conv) estado.sessao.comAtendente = Boolean(conv.comAtendente);
    emitir();
  }

  if (typeof window !== 'undefined' && /^https?:/.test(window.location.protocol)) {
    setTimeout(() => {
      sincronizarRemoto('').then((conectado) => {
        if (conectado) {
          setInterval(() => {
            if (!document.hidden && !document.activeElement?.matches?.('input, textarea, select')) {
              sincronizarRemoto();
            }
          }, 7000);
        }
      });
    }, 150);
  }

  function selecionarLoja(lojaIdOuSlug) {
    estado.lojaAtivaId = lojaIdOuSlug;
    if (modoRemoto) {
      return sincronizarRemoto(lojaIdOuSlug);
    }
    // Modo offline: troca entre Loja Modelo 1, Loja Modelo 2 e visão consolidada
    if (lojaIdOuSlug === 'faguifer') {
      estado.config = { ...estado.config, id: 'faguifer', slug: 'faguifer', loja: 'Loja Modelo 2', cidade: 'Demonstração · São Paulo - SP', plano: 'pro', limiteOrcamentosMes: 1000 };
      estado.orcamentos = clone(estado.orcamentosFaguiferCache);
      estado.contadoresMes = { orcamentosMes: 29, limiteMes: 1000, sessoesMes: 24, mensagensMes: 112, plano: 'pro' };
    } else if (lojaIdOuSlug === 'todas') {
      const orcsJC = HISTORICO_EXEMPLO.slice().reverse().map((o, i) => normalizarOrcOffline(o, i, 'ferro-aco-jc', 'Loja Modelo 1'));
      estado.config = { ...estado.config, id: 'todas', slug: 'todas', loja: 'Todas as lojas modelo (2)', cidade: 'São Paulo - SP', plano: 'pro', limiteOrcamentosMes: 1300 };
      estado.orcamentos = [...clone(estado.orcamentosFaguiferCache), ...orcsJC];
      estado.contadoresMes = { orcamentosMes: 33, limiteMes: 1300, sessoesMes: 42, mensagensMes: 176, plano: 'pro' };
    } else {
      const orcsJC = HISTORICO_EXEMPLO.slice().reverse().map((o, i) => normalizarOrcOffline(o, i, 'ferro-aco-jc', 'Loja Modelo 1'));
      estado.config = { ...estado.config, id: 'ferro-aco-jc', slug: 'ferro-aco-jc', loja: 'Loja Modelo 1', cidade: 'Demonstração · São Paulo - SP', plano: 'piloto', limiteOrcamentosMes: 300 };
      estado.orcamentos = orcsJC;
      estado.contadoresMes = { orcamentosMes: orcsJC.length, limiteMes: 300, sessoesMes: 18, mensagensMes: 64, plano: 'piloto' };
    }
    notificar();
    return Promise.resolve(true);
  }

  function resumirLinhas(calc) {
    if (!calc.linhas || !calc.linhas.length) {
      if (calc.semPreco && calc.semPreco.length) return `Sem preço: ${calc.semPreco.join(', ')}`;
      return 'Pedido em análise';
    }
    const partes = calc.linhas.slice(0, 2).map((l) => `${String(l.qtd).replace('.', ',')} ${l.unidade} ${l.descricao.split('·')[0].trim()}`);
    if (calc.linhas.length > 2) partes.push(`+${calc.linhas.length - 2} item(ns)`);
    return partes.join(' · ');
  }

  function enviarMensagemCliente(texto) {
    const limpo = String(texto || '').trim();
    if (!limpo) return null;
    estado.mensagens.push({ id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6), autor: 'cliente', texto: limpo, hora: horaAtual() });

    const t0 = performance.now();
    const resultado = Bot.processar(estado, limpo);
    const tempoSimulado = Math.max(2, Math.min(4, Math.round((performance.now() - t0) / 1000) + 2));

    for (const resp of resultado.respostas) {
      estado.mensagens.push({ id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6), autor: 'bot', texto: resp, hora: horaAtual() });
    }

    for (const ev of resultado.eventos) {
      if (ev.tipo === 'orcamento') {
        const ehCopiloto = Boolean(estado.config.copiloto);
        const dadosOrc = {
          numero: ev.numero,
          lojaId: estado.lojaAtivaId,
          lojaNome: estado.config.loja,
          telefone: telefoneAtivo || '5511985211209',
          cliente: 'Cliente WhatsApp (teste)',
          quando: dataHoraAtual(),
          createdAt: new Date().toISOString(),
          resumo: resumirLinhas(ev.calc),
          subtotal: ev.calc.subtotal,
          desconto: ev.calc.desconto,
          total: estado.config.descontoVista > 0 ? ev.calc.totalVista : ev.calc.subtotal,
          status: ehCopiloto ? 'Aguardando aprovação' : 'Enviado',
          tempoResposta: ehCopiloto ? 0 : tempoSimulado,
          historico: false,
          linhas: clone(ev.calc.linhas),
          semPreco: clone(ev.calc.semPreco),
          avisos: clone(ev.calc.avisos),
          texto: ev.texto,
          aprovado: !ehCopiloto
        };
        const idx = estado.orcamentos.findIndex((o) => !o.historico && o.numero === ev.numero);
        if (idx !== -1) estado.orcamentos[idx] = dadosOrc;
        else estado.orcamentos.unshift(dadosOrc);
        estado.ultimoOrcamentoSelecionado = dadosOrc.numero;
      } else if (ev.tipo === 'fechar') {
        const alvo = estado.orcamentos.find((o) => o.numero === ev.numero);
        if (alvo) alvo.status = 'Fechado';
      } else if (ev.tipo === 'atendente' && ev.numero) {
        const alvo = estado.orcamentos.find((o) => o.numero === ev.numero);
        if (alvo) alvo.status = 'Com atendente';
      }
    }
    notificar();
    return resultado;
  }

  function enviarMensagemAtendente(texto, telefoneOverride = null) {
    const limpo = String(texto || '').trim();
    if (!limpo) return;
    const fone = telefoneOverride || telefoneAtivo;
    estado.mensagens.push({ id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6), telefone: fone, autor: 'atendente', tipo: 'text', texto: limpo, createdAt: new Date().toISOString(), hora: horaAtual() });
    notificar();
    if (modoRemoto && estado.lojaAtivaId !== 'todas') {
      apiCall('/api/responder', { method: 'POST', body: { acao: 'enviar', loja_id: estado.lojaAtivaId, telefone: fone, texto: limpo } })
        .catch((e) => console.error('Falha ao enviar resposta:', e));
    }
  }

  function assumirConversa(telefoneOverride = null, numeroOrc = null) {
    const fone = telefoneOverride || telefoneAtivo;
    if (fone) telefoneAtivo = fone;
    estado.sessao.comAtendente = true;
    const conv = (estado.conversas || []).find((c) => c.telefone === fone);
    if (conv) conv.comAtendente = true;
    if (numeroOrc) {
      const alvo = estado.orcamentos.find((o) => o.numero === Number(numeroOrc));
      if (alvo) alvo.status = 'Com atendente';
    }
    estado.mensagens.push({ id: 'm-' + Date.now(), telefone: fone, autor: 'sistema', tipo: 'sistema', texto: 'Um atendente assumiu esta conversa. O agente automático está pausado.', hora: horaAtual() });
    notificar();
    if (modoRemoto && estado.lojaAtivaId !== 'todas') {
      apiCall('/api/responder', { method: 'POST', body: { acao: 'assumir', loja_id: estado.lojaAtivaId, telefone: fone, numeroOrcamento: numeroOrc } })
        .catch((e) => console.error('Falha ao assumir:', e));
    }
  }

  function devolverParaAssistente(telefoneOverride = null) {
    const fone = telefoneOverride || telefoneAtivo;
    estado.sessao.comAtendente = false;
    const conv = (estado.conversas || []).find((c) => c.telefone === fone);
    if (conv) conv.comAtendente = false;
    estado.mensagens.push({ id: 'm-' + Date.now(), telefone: fone, autor: 'sistema', tipo: 'sistema', texto: 'Conversa devolvida para o agente automático.', hora: horaAtual() });
    notificar();
    if (modoRemoto && estado.lojaAtivaId !== 'todas') {
      apiCall('/api/responder', { method: 'POST', body: { acao: 'devolver', loja_id: estado.lojaAtivaId, telefone: fone } })
        .catch((e) => console.error('Falha ao devolver:', e));
    }
  }

  function aprovarOrcamentoCopiloto(numero) {
    const orc = estado.orcamentos.find((o) => o.numero === Number(numero));
    if (!orc) return false;
    if (orc.texto) {
      estado.mensagens.push({ id: 'm-' + Date.now(), autor: 'atendente', texto: orc.texto, hora: horaAtual() });
    }
    orc.status = 'Enviado';
    orc.aprovado = true;
    if (!orc.tempoResposta) orc.tempoResposta = 45;
    notificar();
    if (modoRemoto) {
      apiCall('/api/aprovar', { method: 'POST', body: { loja_id: orc.lojaId || estado.lojaAtivaId, numero: Number(numero) } })
        .then(() => sincronizarRemoto())
        .catch((e) => console.error('Falha ao aprovar:', e));
    }
    return true;
  }

  function atualizarStatusOrcamento(numero, novoStatus) {
    const orc = estado.orcamentos.find((o) => o.numero === Number(numero));
    if (!orc) return;
    orc.status = novoStatus;
    if (novoStatus === 'Enviado') orc.aprovado = true;
    notificar();
    if (modoRemoto) {
      apiCall('/api/painel', { method: 'PATCH', body: { acao: 'status', loja_id: orc.lojaId || estado.lojaAtivaId, numero: Number(numero), status: novoStatus } })
        .catch((e) => console.error('Falha ao atualizar status:', e));
    }
  }

  function atualizarPrecoProduto(id, novoValor) {
    const p = estado.catalogo.find((c) => c.id === id);
    if (!p) return;
    const val = Number(String(novoValor).replace(',', '.'));
    if (!Number.isFinite(val) || val < 0) return;
    if (p.cat === 'coluna' || p.cat === 'baldrame') p.precoMetro = val;
    else p.preco = val;
    p.fonte = 'editado';
    notificar();
    if (modoRemoto && estado.lojaAtivaId !== 'todas') {
      apiCall('/api/painel', { method: 'PATCH', body: { acao: 'preco', loja_id: estado.lojaAtivaId, id, valor: val } })
        .catch((e) => console.error('Falha ao salvar preço:', e));
    }
  }

  function alternarDisponibilidadeProduto(id) {
    const p = estado.catalogo.find((c) => c.id === id);
    if (!p) return;
    const novoAtivo = p.ativo === false;
    p.ativo = novoAtivo;
    notificar();
    if (modoRemoto && estado.lojaAtivaId !== 'todas') {
      apiCall('/api/painel', { method: 'PATCH', body: { acao: 'toggleAtivo', loja_id: estado.lojaAtivaId, id, ativo: novoAtivo } })
        .catch((e) => console.error('Falha ao alternar disponibilidade:', e));
    }
  }

  function salvarProdutoCompleto(prod, isEdicao = false) {
    const id = prod.id || `div-${Date.now()}`;
    const cat = prod.cat || 'diverso';
    const preco = Number(String(prod.preco ?? 0).replace(',', '.')) || 0;
    const novo = {
      id,
      cat,
      categoria: prod.categoria || undefined,
      familia: prod.familia || undefined,
      nome: prod.nome,
      especificacao: prod.especificacao || undefined,
      marca: prod.marca || undefined,
      sinonimos: prod.sinonimos || undefined,
      aplicacaoDica: prod.aplicacao_dica || prod.aplicacaoDica || undefined,
      alternativaSku: prod.alternativa_sku || prod.alternativaSku || undefined,
      politicaFalta: prod.politica_falta || prod.politicaFalta || 'informar_indisponivel',
      complementaresSkus: prod.complementares_skus || prod.complementaresSkus || undefined,
      regrasVenda: prod.regras_venda || prod.regrasVenda || undefined,
      unidade: prod.unidade || 'un',
      fonte: 'editado',
      ativo: prod.ativo !== false,
      ...(cat === 'coluna' || cat === 'baldrame' ? { precoMetro: preco } : { preco })
    };
    const idx = estado.catalogo.findIndex((c) => c.id === id);
    if (idx !== -1) estado.catalogo[idx] = { ...estado.catalogo[idx], ...novo };
    else estado.catalogo.unshift(novo);
    notificar();
    if (modoRemoto && estado.lojaAtivaId !== 'todas') {
      return apiCall('/api/painel', {
        method: 'PATCH',
        body: { acao: isEdicao ? 'editarProduto' : 'novoProduto', loja_id: estado.lojaAtivaId, produto: { ...prod, id } }
      }).then(() => sincronizarRemoto());
    }
    return Promise.resolve({ ok: true });
  }

  function criarProduto(prod) {
    return salvarProdutoCompleto(prod, false);
  }

  async function importarProdutosCsv(produtos) {
    if (!modoRemoto || estado.lojaAtivaId === 'todas') {
      (produtos || []).forEach((p) => salvarProdutoCompleto(p, false));
      return { ok: true, importados: (produtos || []).length, erros: [] };
    }
    const res = await apiCall('/api/painel', {
      method: 'PATCH',
      body: { acao: 'importarCsv', loja_id: estado.lojaAtivaId, produtos }
    });
    await sincronizarRemoto();
    return res;
  }

  function atualizarConfig(patch) {
    estado.config = { ...estado.config, ...patch };
    notificar();
    if (modoRemoto && estado.lojaAtivaId !== 'todas') {
      apiCall('/api/painel', { method: 'PATCH', body: { acao: 'config', loja_id: estado.lojaAtivaId, patch } })
        .then((res) => {
          if (res?.config) {
            estado.config = res.config;
            emitir();
          }
        })
        .catch((e) => console.error('Falha ao salvar config:', e));
    }
  }

  async function obterPreviewResumoSemanal() {
    if (modoRemoto && estado.lojaAtivaId !== 'todas') {
      return apiCall(`/api/resumo-semanal?preview=1&loja_id=${encodeURIComponent(estado.lojaAtivaId)}`);
    }
    const m = calcularMetricas();
    const top = calcularRankingProdutos(1)[0];
    const msg = [
      `📊 *Resumo Semanal — ${estado.config.loja}*`,
      `Período: últimos 7 dias (prévia offline)`,
      '',
      `• Orçamentos gerados: *${m.totalOrcs}*`,
      `• Prontos / enviados: *${estado.orcamentos.filter((o) => ['Enviado', 'Fechado'].includes(o.status)).length}*`,
      `• Fechados: *${m.fechadosQtd}*`,
      `• Handoff (atendente): *${estado.orcamentos.filter((o) => o.status === 'Com atendente').length}*`,
      `• Horas economizadas: *${((m.totalOrcs * 12) / 60).toFixed(1).replace('.', ',')} h*`,
      `• Volume cotado: *${brl(m.volumeCotado)}*`,
      `• Item mais cotado: *${top ? `${top.nome} (${top.qtd}x)` : 'Sem dados'}*`
    ].join('\n');
    return { ok: true, preview: true, mensagem: msg };
  }

  async function enviarResumoSemanalManual() {
    if (!modoRemoto) throw new Error('Conecte ao Supabase/Vercel para disparar o resumo no WhatsApp real.');
    return apiCall('/api/resumo-semanal', { method: 'POST', body: { loja_id: estado.lojaAtivaId === 'todas' ? undefined : estado.lojaAtivaId, forcar: true } });
  }

  function reiniciarConversa() {
    estado.sessao = Bot.novaSessao();
    estado.mensagens = [{ id: 'm-' + Date.now(), autor: 'bot', texto: Bot.boasVindas(estado.config), hora: horaAtual() }];
    notificar();
  }

  function calcularMetricas() {
    const orcs = estado.orcamentos || [];
    const totalOrcs = orcs.length;
    const volumeCotado = orcs.reduce((s, o) => s + (Number(o.total) || 0), 0);
    const fechados = orcs.filter((o) => o.status === 'Fechado');
    const volumeFechado = fechados.reduce((s, o) => s + (Number(o.total) || 0), 0);
    const aguardando = orcs.filter((o) => o.status === 'Aguardando aprovação').length;
    const comAtendente = orcs.filter((o) => o.status === 'Com atendente').length;
    const enviados = orcs.filter((o) => o.status === 'Enviado').length;
    const pendentes = aguardando + comAtendente;
    const conversao = totalOrcs ? Math.round((fechados.length / totalOrcs) * 100) : 0;

    const temposBot = orcs.filter((o) => !o.historico && o.tempoResposta > 0).map((o) => o.tempoResposta);
    const tempoMedioBot = temposBot.length ? Math.round(temposBot.reduce((a, b) => a + b, 0) / temposBot.length) : 2;
    const temposManuais = orcs.filter((o) => o.historico && o.tempoResposta > 0).map((o) => o.tempoResposta);
    const tempoMedioManual = temposManuais.length ? Math.round(temposManuais.reduce((a, b) => a + b, 0) / temposManuais.length) : 720;

    return { totalOrcs, volumeCotado, fechadosQtd: fechados.length, volumeFechado, aguardando, comAtendente, enviados, pendentes, conversao, tempoMedioBot, tempoMedioManual };
  }

  function calcularSerieAtividade(periodo = '7d') {
    const orcs = estado.orcamentos || [];
    const hoje = new Date();
    if (periodo === '30d') {
      const labels = ['Sem 1', 'Sem 2', 'Sem 3', 'Sem 4'];
      const vals = [0, 0, 0, 0];
      orcs.forEach((o) => {
        const d = o.createdAt ? new Date(o.createdAt) : hoje;
        const diff = Math.max(0, Math.floor((hoje - d) / 86400000));
        if (diff <= 30) {
          const b = Math.min(3, Math.max(0, 3 - Math.floor(diff / 7.5)));
          vals[b]++;
        }
      });
      return { labels, values: vals.some((v) => v > 0) ? vals : [0, 0, 0, orcs.length] };
    }
    if (periodo === '90d') {
      const meses = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
      const labels = [];
      const vals = [0, 0, 0];
      for (let i = 2; i >= 0; i--) {
        const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
        labels.push(meses[d.getMonth()]);
      }
      orcs.forEach((o) => {
        const d = o.createdAt ? new Date(o.createdAt) : hoje;
        const diffM = (hoje.getFullYear() - d.getFullYear()) * 12 + (hoje.getMonth() - d.getMonth());
        if (diffM >= 0 && diffM < 3) vals[2 - diffM]++;
      });
      return { labels, values: vals };
    }
    // 7d
    const labels = [];
    const vals = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(hoje.getTime() - i * 86400000);
      const key = d.toISOString().slice(0, 10);
      labels.push(`${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`);
      vals.push(orcs.filter((o) => String(o.createdAt || '').slice(0, 10) === key).length);
    }
    return { labels, values: vals };
  }

  function calcularRankingProdutos(limite = 5) {
    const mapa = new Map();
    let totalItens = 0;
    (estado.orcamentos || []).forEach((o) => {
      const linhas = Array.isArray(o.linhas) ? o.linhas : [];
      if (linhas.length) {
        linhas.forEach((l) => {
          const nome = String(l.descricao || '').split('·')[0].trim();
          if (nome) { mapa.set(nome, (mapa.get(nome) || 0) + 1); totalItens++; }
        });
      } else if (o.resumo) {
        const nome = String(o.resumo).split('·')[0].trim();
        if (nome) { mapa.set(nome, (mapa.get(nome) || 0) + 1); totalItens++; }
      }
    });
    return Array.from(mapa.entries())
      .map(([nome, qtd]) => ({ nome, qtd, pct: totalItens ? Math.round((qtd / totalItens) * 100) : 0 }))
      .sort((a, b) => b.qtd - a.qtd)
      .slice(0, limite);
  }

  function filtrarPorPeriodo(lista, periodoDias, campoData = 'createdAt') {
    if (!periodoDias || periodoDias === 'todos') return lista || [];
    const agora = Date.now();
    const limite = periodoDias === 'hoje'
      ? new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00-03:00').getTime()
      : agora - Number(periodoDias) * 24 * 60 * 60 * 1000;
    return (lista || []).filter((item) => {
      const dt = new Date(item[campoData] || 0).getTime();
      return Number.isFinite(dt) && dt >= limite;
    });
  }

  function calcularMetricasPeriodo(periodo = '30') {
    const todos = (estado.orcamentos || []).filter((o) => !o.historico);
    const filtrados = filtrarPorPeriodo(todos, periodo, 'createdAt');
    const base = filtrados.length ? filtrados : todos;
    const total = base.length;
    const fechados = base.filter((o) => o.status === 'Fechado').length;
    const valorTotal = base.reduce((s, o) => s + (Number(o.total) || 0), 0);
    const comTempo = base.filter((o) => Number(o.tempoResposta) > 0);
    const tempoMedio = comTempo.length ? Math.round(comTempo.reduce((s, o) => s + Number(o.tempoResposta), 0) / comTempo.length) : 11;
    const conversao = total ? Math.round((fechados / total) * 1000) / 10 : 0;
    const horasEconomizadas = Math.round(((total * 8) / 60) * 10) / 10;
    return {
      total,
      fechados,
      valorTotal,
      tempoMedio,
      conversao,
      horasEconomizadas,
      filtrandoExato: filtrados.length > 0
    };
  }

  function calcularCanaisEntrada(periodo = '30') {
    const msgsCliente = filtrarPorPeriodo(estado.mensagens || [], periodo, 'createdAt').filter((m) => m.autor === 'cliente');
    const base = msgsCliente.length ? msgsCliente : (estado.mensagens || []).filter((m) => m.autor === 'cliente');
    const image = base.filter((m) => m.tipo === 'image').length;
    const audio = base.filter((m) => m.tipo === 'audio').length;
    const text = Math.max(0, base.length - image - audio);
    const total = image + audio + text;
    if (!total) {
      return { total: 0, image: 0, audio: 0, text: 0, pctImage: 0, pctAudio: 0, pctText: 0 };
    }
    return {
      total,
      image,
      audio,
      text,
      pctImage: Math.round((image / total) * 100),
      pctAudio: Math.round((audio / total) * 100),
      pctText: Math.round((text / total) * 100)
    };
  }

  function calcularCategoriasFaturamento(periodo = '30', limite = 5) {
    const orcs = filtrarPorPeriodo((estado.orcamentos || []).filter((o) => !o.historico), periodo, 'createdAt');
    const base = orcs.length ? orcs : (estado.orcamentos || []);
    const mapaCat = new Map((estado.catalogo || []).map((p) => [p.id, p.categoria || p.cat || 'Outros']));
    const agg = new Map();
    base.forEach((o) => {
      const linhas = Array.isArray(o.linhas) ? o.linhas : [];
      if (linhas.length) {
        linhas.forEach((l) => {
          const cat = mapaCat.get(l.produtoId) || (l.descricao && /coluna|baldrame|sapata|vergalh/i.test(l.descricao) ? 'Ferro Estrutural' : 'Outros');
          const atual = agg.get(cat) || { categoria: cat, faturamento: 0, qtd: 0 };
          atual.faturamento += Number(l.total || 0);
          atual.qtd += 1;
          agg.set(cat, atual);
        });
      }
    });
    const lista = Array.from(agg.values()).sort((a, b) => b.faturamento - a.faturamento).slice(0, limite);
    const maxFat = lista[0]?.faturamento || 1;
    return lista.map((item) => ({ ...item, pctBarra: Math.max(8, Math.round((item.faturamento / maxFat) * 100)) }));
  }

  function calcularDemandaNaoAtendida(limite = 6) {
    const lista = estado.demandaNaoAtendida || [];
    const agg = new Map();
    lista.forEach((d) => {
      const chave = String(d.item || '').trim().toLowerCase();
      if (!chave) return;
      const atual = agg.get(chave) || { item: d.item, sku: d.sku || null, motivo: d.motivo || 'sem_estoque', qtd: 0 };
      atual.qtd += 1;
      agg.set(chave, atual);
    });
    return Array.from(agg.values()).sort((a, b) => b.qtd - a.qtd).slice(0, limite);
  }

  function calcularPerformanceAvancada() {
    const orcs = (estado.orcamentos || []).filter((o) => !o.historico);
    const totalOrcs = orcs.length;
    const foraHorario = orcs.filter((o) => {
      if (!o.createdAt) return false;
      const br = new Date(new Date(o.createdAt).getTime() - 3 * 3600000);
      const dia = br.getUTCDay();
      const min = br.getUTCHours() * 60 + br.getUTCMinutes();
      if (dia === 0) return true;
      if (dia === 6) return min < 450 || min >= 720;
      return min < 450 || min >= 1050;
    }).length;
    const comHumano = orcs.filter((o) => o.status === 'Com atendente').length;
    const fechados = orcs.filter((o) => o.status === 'Fechado').length;
    const conversasTotal = Math.max((estado.conversas || []).length, totalOrcs);
    const pctForaHorario = totalOrcs ? Math.round((foraHorario / totalOrcs) * 100) : 0;
    const pctAuto = totalOrcs ? Math.round(((totalOrcs - comHumano) / totalOrcs) * 100) : 100;
    const horasMes = Math.round(((totalOrcs * 8) / 60) * 10) / 10;
    return {
      totalOrcs,
      foraHorario,
      pctForaHorario,
      pctAuto,
      horasMes,
      conversasTotal,
      fechados
    };
  }

  function calcularScoreItem(p) {
    const preco = Number(precoProduto(p) || 0);
    const baseOk = [
      Boolean((p.nome && String(p.nome).trim()) || p.secao),
      Boolean((p.categoria && String(p.categoria).trim()) || p.cat),
      Boolean((p.especificacao && String(p.especificacao).trim()) || p.secao || p.bitola),
      Boolean(p.unidade),
      preco > 0
    ].filter(Boolean).length / 5;
    const consOk = [
      Boolean(p.familia && String(p.familia).trim()),
      Boolean((p.sinonimos && String(p.sinonimos).trim()) || (p.aplicacaoDica && String(p.aplicacaoDica).trim()) || (p.obs && String(p.obs).trim()))
    ].filter(Boolean).length / 2;
    const espOk = Boolean(
      (p.complementaresSkus && String(p.complementaresSkus).trim())
      || (p.regrasVenda && String(p.regrasVenda).trim())
      || (p.alternativaSku && String(p.alternativaSku).trim())
      || (p.politicaFalta && p.politicaFalta !== 'informar_indisponivel')
    ) ? 1 : 0;
    return Math.round((baseOk * 70) + (consOk * 20) + (espOk * 10));
  }

  function calcularQualidadeCatalogo(catalogo = estado.catalogo) {
    const relevantes = (catalogo || []).filter((p) => {
      const ehFF = String(p.id || '').startsWith('ff-');
      const ehDivLegadoInativo = String(p.id || '').startsWith('div-') && p.ativo === false;
      if (ehDivLegadoInativo) return false;
      return p.ativo !== false || ehFF;
    });
    if (!relevantes.length) {
      return { score: 0, nivel: 'Abaixo do ideal (<70%)', classe: 'bg-red-50 text-red-700 border-red-200', bar: 'bg-red-500', totalItens: 0, pctBase: 0, pctConsultivo: 0, pctEspecialista: 0 };
    }

    let somaBase = 0;
    let somaConsultivo = 0;
    let somaEspecialista = 0;

    relevantes.forEach((p) => {
      const temNome = Boolean((p.nome && String(p.nome).trim()) || p.secao);
      const temCat = Boolean((p.categoria && String(p.categoria).trim()) || p.cat);
      const temSpec = Boolean((p.especificacao && String(p.especificacao).trim()) || p.secao || p.bitola);
      const temUn = Boolean(p.unidade);
      const temPreco = Number(precoProduto(p) || 0) > 0;
      const baseOk = [temNome, temCat, temSpec, temUn, temPreco].filter(Boolean).length / 5;
      somaBase += baseOk;

      const temFamilia = Boolean(p.familia && String(p.familia).trim());
      const temIntel = Boolean((p.sinonimos && String(p.sinonimos).trim()) || (p.aplicacaoDica && String(p.aplicacaoDica).trim()) || (p.obs && String(p.obs).trim()));
      const consOk = [temFamilia, temIntel].filter(Boolean).length / 2;
      somaConsultivo += consOk;

      const temEsp = Boolean(
        (p.complementaresSkus && String(p.complementaresSkus).trim())
        || (p.regrasVenda && String(p.regrasVenda).trim())
        || (p.alternativaSku && String(p.alternativaSku).trim())
        || (p.politicaFalta && p.politicaFalta !== 'informar_indisponivel')
      );
      somaEspecialista += temEsp ? 1 : 0;
    });

    const pctBase = Math.round((somaBase / relevantes.length) * 100);
    const pctConsultivo = Math.round((somaConsultivo / relevantes.length) * 100);
    const pctEspecialista = Math.round((somaEspecialista / relevantes.length) * 100);
    const score = Math.round((pctBase * 0.70) + (pctConsultivo * 0.20) + (pctEspecialista * 0.10));

    let nivel = 'Abaixo do ideal (<70%)';
    let classe = 'bg-red-50 text-red-700 border-red-200';
    let bar = 'bg-red-500';
    if (score >= 95) {
      nivel = 'Especialista (100%)';
      classe = 'bg-emerald-50 text-[#16A34A] border-emerald-200';
      bar = 'bg-[#16A34A]';
    } else if (score >= 85) {
      nivel = 'Consultivo (90%)';
      classe = 'bg-blue-50 text-blue-700 border-blue-200';
      bar = 'bg-blue-600';
    } else if (score >= 70) {
      nivel = 'Essencial (70%)';
      classe = 'bg-amber-50 text-amber-800 border-amber-200';
      bar = 'bg-amber-500';
    }

    return { score, nivel, classe, bar, totalItens: relevantes.length, pctBase, pctConsultivo, pctEspecialista };
  }

  function nomeProduto(p) {
    if (p.nome) return p.nome;
    if (p.cat === 'coluna') return `Coluna ${p.secao} · ${p.bitola} mm · estribo c/${p.esp}`;
    if (p.cat === 'baldrame') return `Baldrame ${p.secao} · ${p.bitola} mm · estribo c/${p.esp}`;
    if (p.cat === 'sapata') return `Sapata ${p.secao} · 4 ferros 10 mm`;
    return p.id;
  }

  function precoProduto(p) {
    return (p.cat === 'coluna' || p.cat === 'baldrame') ? p.precoMetro : p.preco;
  }

  function labelUnidadePreco(p) {
    if (p.cat === 'coluna' || p.cat === 'baldrame') return 'R$ / m';
    const mapa = {
      barra: 'R$ / barra',
      kg: 'R$ / kg',
      chapa: 'R$ / chapa',
      rolo: 'R$ / rolo',
      painel: 'R$ / painel',
      par: 'R$ / par',
      pacote: 'R$ / pacote',
      conjunto: 'R$ / conj.',
      servico: 'R$ / serv.',
      m: 'R$ / m'
    };
    return mapa[p.unidade] || 'R$ / un';
  }

  function abrirImpressaoOrcamento(orc, config = estado.config) {
    if (!orc) return;
    const win = window.open('', '_blank', 'width=820,height=900');
    if (!win) { alert('Permita pop-ups para imprimir/salvar PDF.'); return; }
    const linhasHtml = (orc.linhas && orc.linhas.length)
      ? orc.linhas.map((l, idx) => `<tr><td style="text-align:center">${String(idx + 1).padStart(2, '0')}</td><td>${escapeHtml(l.descricao)}</td><td style="text-align:right">${escapeHtml(String(l.qtd).replace('.', ','))} ${escapeHtml(l.unidade)}</td><td style="text-align:right">${escapeHtml(brl(l.unit))}</td><td style="text-align:right;font-weight:700">${escapeHtml(brl(l.total))}</td></tr>`).join('')
      : `<tr><td style="text-align:center">01</td><td>${escapeHtml(orc.resumo)}</td><td style="text-align:right">1 un</td><td style="text-align:right">${escapeHtml(brl(orc.total))}</td><td style="text-align:right;font-weight:700">${escapeHtml(brl(orc.total))}</td></tr>`;
    win.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>Orçamento nº ${escapeHtml(orc.numero)} — ${escapeHtml(config.loja)}</title><style>body{font-family:system-ui,sans-serif;padding:32px;color:#0F172A;background:#F8FAFC}.sheet{max-width:740px;margin:0 auto;background:#fff;border:1px solid #CBD5E1;padding:32px;border-radius:12px}table{width:100%;border-collapse:collapse;margin:20px 0;font-size:13px}th{text-align:left;padding:8px;border-bottom:2px solid #0F172A;font-size:11px;text-transform:uppercase}td{padding:9px 8px;border-bottom:1px solid #E2E8F0}@media print{body{background:#fff;padding:0}.sheet{border:none}.no-print{display:none}}</style></head><body><div class="no-print" style="max-width:740px;margin:0 auto 12px;text-align:right"><button onclick="window.print()" style="padding:8px 16px;background:#0F172A;color:#fff;border:0;border-radius:8px;font-weight:700;cursor:pointer">Imprimir / Salvar PDF</button></div><div class="sheet"><div style="display:flex;justify-content:space-between;border-bottom:2px solid #0F172A;padding-bottom:12px"><div><h1 style="margin:0;font-size:22px">${escapeHtml(config.loja)}</h1><p style="margin:4px 0 0;font-size:12px;color:#475569">${escapeHtml(config.horario)}</p></div><div style="text-align:right"><strong>ORÇAMENTO Nº ${escapeHtml(orc.numero)}</strong><p style="margin:4px 0 0;font-size:12px;color:#475569">${escapeHtml(orc.quando || dataHoraAtual())}</p></div></div><p style="font-size:13px;margin:16px 0"><strong>Cliente:</strong> ${escapeHtml(orc.cliente)} · <strong>Status:</strong> ${escapeHtml(orc.status)}</p><table><thead><tr><th style="width:40px;text-align:center">#</th><th>Descrição</th><th style="text-align:right">Qtde</th><th style="text-align:right">Unit.</th><th style="text-align:right">Total</th></tr></thead><tbody>${linhasHtml}</tbody></table><div style="margin-left:auto;width:260px;font-size:14px"><div style="display:flex;justify-content:space-between;padding:4px 0"><span>Subtotal</span><span>${escapeHtml(brl(orc.subtotal || orc.total))}</span></div>${orc.desconto > 0 ? `<div style="display:flex;justify-content:space-between;padding:4px 0;color:#16A34A"><span>Desconto PIX</span><span>−${escapeHtml(brl(orc.desconto))}</span></div>` : ''}<div style="display:flex;justify-content:space-between;padding:8px 0;border-top:2px solid #0F172A;font-weight:800;font-size:17px"><span>Total à vista</span><span>${escapeHtml(brl(orc.total))}</span></div></div></div></body></html>`);
    win.document.close();
  }

  return {
    CENARIOS_RAPIDOS,
    STATUS_OPCOES,
    CATEGORIAS_CATALOGO,
    getEstado: () => estado,
    getUsuario: () => usuarioAtual,
    getTelefoneSelecionado: () => telefoneAtivo,
    getConversas: () => estado.conversas || [],
    getLojas: () => estado.lojas || [],
    getLojaAtiva: () => estado.lojas?.find((l) => l.id === estado.lojaAtivaId || l.slug === estado.lojaAtivaId) || { id: estado.lojaAtivaId, nome: estado.config.loja },
    getContadoresMes: () => estado.contadoresMes || { orcamentosMes: 0, limiteMes: 300, sessoesMes: 0, mensagensMes: 0, plano: 'essencial' },
    isModoRemoto: () => modoRemoto,
    fazerLogout,
    selecionarConversa,
    sincronizarRemoto,
    selecionarLoja,
    inscrever,
    enviarMensagemCliente,
    enviarMensagemAtendente,
    assumirConversa,
    devolverParaAssistente,
    aprovarOrcamentoCopiloto,
    atualizarStatusOrcamento,
    atualizarPrecoProduto,
    alternarDisponibilidadeProduto,
    criarProduto,
    salvarProdutoCompleto,
    importarProdutosCsv,
    atualizarConfig,
    obterPreviewResumoSemanal,
    enviarResumoSemanalManual,
    reiniciarConversa,
    calcularMetricas,
    calcularMetricasPeriodo,
    calcularCanaisEntrada,
    calcularCategoriasFaturamento,
    calcularDemandaNaoAtendida,
    calcularPerformanceAvancada,
    calcularSerieAtividade,
    calcularRankingProdutos,
    calcularQualidadeCatalogo,
    calcularScoreItem,
    nomeProduto,
    precoProduto,
    labelUnidadePreco,
    abrirImpressaoOrcamento,
    escapeHtml,
    formatarWhatsApp,
    formatarTempo,
    brl
  };
})();
