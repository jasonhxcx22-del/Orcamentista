'use strict';
/*
 * Núcleo compartilhado entre os 3 layouts do protótipo (Ferro e Aço JC) e o hub index.html.
 *
 * Responsabilidades:
 * - Persistir estado em localStorage para que os 3 layouts compartilhem orçamentos, preços,
 *   configurações e conversa simulada do WhatsApp.
 * - Integrar diretamente com catalogo.js, motor.js e bot.js sem alterar suas APIs.
 * - Fornecer utilitários de formatação, ícones SVG uniformes, barra de troca de layout
 *   e geração de visualização limpa para imprimir / salvar em PDF.
 */

const AppCore = (() => {
  const STORAGE_KEY = 'orcamentista_jc_v1';

  // Biblioteca de ícones SVG inline em estilo consistente (stroke 1.75, round caps/joins).
  const ICONS = {
    inbox: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>',
    layout: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></svg>',
    message: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>',
    fileText: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>',
    tag: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/></svg>',
    sliders: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/></svg>',
    kanban: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="6" height="14" x="3" y="5" rx="1"/><rect width="6" height="9" x="15" y="5" rx="1"/><path d="M12 5v14"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
    send: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>',
    printer: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
    checkCircle: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>',
    alert: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
    clock: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
    truck: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>',
    user: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
    bot: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>',
    x: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
    menu: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/></svg>',
    arrowRight: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
    arrowLeft: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>',
    sparkles: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/></svg>',
    percent: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="19" x2="5" y1="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/></svg>',
    shield: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></svg>',
    dollar: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="12" x2="12" y1="2" y2="22"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>',
    grid: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>'
  };

  // Cenários de teste rápido baseados nos prints reais da Ferro e Aço JC.
  const CENARIOS_RAPIDOS = [
    {
      label: '14 colunas 9x14 · 3,20 m',
      nota: 'Orçamento 287306',
      texto: '14 colunas 9x14 de 3,20 m'
    },
    {
      label: '50 m baldrame + entrega',
      nota: 'Orçamento 224283',
      texto: '50 metros de baldrame 10x20 e quando entrega?'
    },
    {
      label: 'Sapatas + colunas estribo 20',
      nota: 'Orçamento 209528',
      texto: '15 sapatas 50x50 e 15 colunas 9x15 de 3m estribo 20'
    },
    {
      label: 'Pedido incompleto (pergunta)',
      nota: 'Fluxo guiado',
      texto: 'Preciso de 10 colunas 9x14'
    },
    {
      label: 'Lista do caderno (portão)',
      nota: 'Serralheria',
      texto: '6 lambril, 6 tubo 50x30, 4 roldanas, 2 fechaduras, 2 cantoneiras'
    },
    {
      label: 'Parcela em quantas vezes?',
      nota: 'Dúvida comercial',
      texto: 'Parcela em quantas vezes?'
    }
  ];

  const STATUS_OPCOES = [
    'Aguardando aprovação',
    'Com atendente',
    'Enviado',
    'Fechado',
    'Perdido'
  ];

  const CATEGORIAS_CATALOGO = [
    { key: 'coluna', label: 'Colunas Armadas (por metro)' },
    { key: 'baldrame', label: 'Baldrames / Vigas (por metro)' },
    { key: 'sapata', label: 'Sapatas (unidade)' },
    { key: 'barra', label: 'Vergalhões (barra 12 m)' },
    { key: 'arame', label: 'Arame' },
    { key: 'diverso', label: 'Serralheria e Diversos' }
  ];

  // Utilitários de tempo e formatação.
  function horaAtual() {
    const d = new Date();
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }

  function dataHoraAtual() {
    const d = new Date();
    const data = d.toLocaleDateString('pt-BR');
    const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return `${data} ${hora}`;
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatarWhatsApp(texto) {
    // Escapa HTML primeiro para evitar injeção e depois aplica *negrito*, _itálico_ e quebras.
    let s = escapeHtml(texto);
    s = s.replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>');
    s = s.replace(/_([^_\n]+)_/g, '<em>$1</em>');
    s = s.replace(/\n/g, '<br>');
    return s;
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
    const v = Number(valor) || 0;
    return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function normalizarHistorico(item) {
    return {
      numero: item.numero,
      cliente: item.cliente || 'Cliente balcão (exemplo)',
      quando: item.quando || '',
      resumo: item.resumo || '',
      subtotal: item.subtotal ?? item.total ?? 0,
      desconto: item.desconto ?? 0,
      total: item.total ?? 0,
      status: item.status || 'Enviado',
      tempoResposta: item.tempoResposta ?? 0,
      historico: true,
      linhas: Array.isArray(item.linhas) ? item.linhas : [],
      semPreco: Array.isArray(item.semPreco) ? item.semPreco : [],
      avisos: Array.isArray(item.avisos) ? item.avisos : [],
      texto: item.texto || '',
      aprovado: true
    };
  }

  function criarEstadoInicial() {
    const config = clone(CONFIG_PADRAO);
    const catalogo = clone(CATALOGO_PADRAO);
    const orcamentos = HISTORICO_EXEMPLO.slice().reverse().map(normalizarHistorico);
    return {
      catalogo,
      config,
      seq: 287306,
      orcamentos,
      mensagens: [
        {
          id: 'm-init',
          autor: 'bot',
          texto: Bot.boasVindas(config),
          hora: horaAtual()
        }
      ],
      sessao: Bot.novaSessao(),
      ultimoOrcamentoSelecionado: orcamentos[0]?.numero ?? null,
      alertas: []
    };
  }

  function carregarEstado() {
    try {
      const bruto = localStorage.getItem(STORAGE_KEY);
      if (!bruto) return criarEstadoInicial();
      const parsed = JSON.parse(bruto);
      if (!parsed || !Array.isArray(parsed.catalogo) || !parsed.config || !Array.isArray(parsed.orcamentos)) {
        return criarEstadoInicial();
      }
      if (!parsed.sessao) parsed.sessao = Bot.novaSessao();
      if (!Array.isArray(parsed.mensagens)) parsed.mensagens = [];
      if (!Array.isArray(parsed.alertas)) parsed.alertas = [];
      if (!parsed.seq) parsed.seq = 287306;
      return parsed;
    } catch (_err) {
      return criarEstadoInicial();
    }
  }

  let estado = carregarEstado();
  const ouvintes = new Set();

  function salvarEstado() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(estado));
    } catch (_err) {
      // Se o navegador bloquear localStorage, mantém funcionando em memória.
    }
  }

  function notificar() {
    salvarEstado();
    ouvintes.forEach((fn) => {
      try { fn(estado); } catch (e) { console.error(e); }
    });
  }

  function inscrever(fn) {
    ouvintes.add(fn);
    return () => ouvintes.delete(fn);
  }

  // Sincronização quando o usuário abre dois layouts em abas diferentes.
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) {
      estado = carregarEstado();
      ouvintes.forEach((fn) => {
        try { fn(estado); } catch (err) { console.error(err); }
      });
    }
  });

  function resumirLinhas(calc) {
    if (!calc.linhas || !calc.linhas.length) {
      if (calc.semPreco && calc.semPreco.length) return `Sem preço: ${calc.semPreco.join(', ')}`;
      return 'Pedido em análise';
    }
    const partes = calc.linhas.slice(0, 2).map((l) => {
      const descCurta = l.descricao.split('·')[0].trim();
      return `${String(l.qtd).replace('.', ',')} ${l.unidade} ${descCurta}`;
    });
    if (calc.linhas.length > 2) {
      partes.push(`+${calc.linhas.length - 2} item(ns)`);
    }
    return partes.join(' · ');
  }

  function enviarMensagemCliente(texto) {
    const limpo = String(texto || '').trim();
    if (!limpo) return null;

    estado.mensagens.push({
      id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      autor: 'cliente',
      texto: limpo,
      hora: horaAtual()
    });

    const t0 = performance.now();
    const resultado = Bot.processar(estado, limpo);
    const ms = performance.now() - t0;
    // Simula resposta instantânea realista (entre 2 e 4 segundos) no WhatsApp.
    const tempoSimulado = Math.max(2, Math.min(4, Math.round(ms / 1000) + 2));

    for (const resp of resultado.respostas) {
      estado.mensagens.push({
        id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        autor: 'bot',
        texto: resp,
        hora: horaAtual()
      });
    }

    for (const ev of resultado.eventos) {
      if (ev.tipo === 'orcamento') {
        const ehCopiloto = Boolean(estado.config.copiloto);
        const dadosOrc = {
          numero: ev.numero,
          cliente: 'Cliente WhatsApp (teste)',
          quando: dataHoraAtual(),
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
        const idxExistente = estado.orcamentos.findIndex((o) => !o.historico && o.numero === ev.numero);
        if (ev.atualizado && idxExistente !== -1) {
          estado.orcamentos[idxExistente] = dadosOrc;
        } else if (idxExistente !== -1) {
          estado.orcamentos[idxExistente] = dadosOrc;
        } else {
          estado.orcamentos.unshift(dadosOrc);
        }
        estado.ultimoOrcamentoSelecionado = dadosOrc.numero;
        if (ehCopiloto) {
          estado.alertas.unshift({
            id: 'a-' + Date.now(),
            tipo: 'copiloto',
            texto: `Orçamento nº ${ev.numero} aguardando conferência para envio.`,
            hora: horaAtual()
          });
        }
      } else if (ev.tipo === 'fechar') {
        const alvo = estado.orcamentos.find((o) => o.numero === ev.numero);
        if (alvo) alvo.status = 'Fechado';
        estado.alertas.unshift({
          id: 'a-' + Date.now(),
          tipo: 'fechado',
          texto: `Cliente confirmou fechamento do orçamento nº ${ev.numero}.`,
          hora: horaAtual()
        });
      } else if (ev.tipo === 'atendente') {
        if (ev.numero) {
          const alvo = estado.orcamentos.find((o) => o.numero === ev.numero);
          if (alvo) alvo.status = 'Com atendente';
        }
        estado.alertas.unshift({
          id: 'a-' + Date.now(),
          tipo: 'atendente',
          texto: ev.numero ? `Cliente pediu atendente no orçamento nº ${ev.numero}.` : 'Cliente pediu atendimento humano.',
          hora: horaAtual()
        });
      } else if (ev.tipo === 'mensagemParaAtendente') {
        estado.alertas.unshift({
          id: 'a-' + Date.now(),
          tipo: 'atendente',
          texto: `Mensagem aguardando atendente: "${ev.texto.slice(0, 60)}"`,
          hora: horaAtual()
        });
      } else if (ev.tipo === 'naoEntendido') {
        estado.alertas.unshift({
          id: 'a-' + Date.now(),
          tipo: 'aviso',
          texto: `Assistente não entendeu: "${ev.texto.slice(0, 60)}"`,
          hora: horaAtual()
        });
      }
    }

    estado.alertas = estado.alertas.slice(0, 20);
    notificar();
    return resultado;
  }

  // --- Modo híbrido automático: Supabase (Vercel /api/*) ou localStorage (file://) ---
  let modoRemoto = false;
  let telefoneAtivo = null;
  const PIN_STORAGE = 'orcamentista_jc_pin';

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
    if (resp.status === 401 && typeof window !== 'undefined') {
      const pin = window.prompt('Digite o PIN de acesso ao painel:');
      if (pin) {
        try { sessionStorage.setItem(PIN_STORAGE, pin.trim()); } catch (_e) { /* ignora */ }
        return apiCall(path, { method, body });
      }
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  }

  async function sincronizarRemoto() {
    if (typeof window === 'undefined' || !/^https?:/.test(window.location.protocol)) return false;
    try {
      const resp = await fetch('/api/painel', { headers: headersApi() });
      if (resp.status === 404 || resp.status === 405 || resp.status === 503) return false;
      if (resp.status === 401) {
        const pin = window.prompt('Digite o PIN de acesso ao painel:');
        if (!pin) return false;
        try { sessionStorage.setItem(PIN_STORAGE, pin.trim()); } catch (_e) { /* ignora */ }
        return sincronizarRemoto();
      }
      if (!resp.ok) return false;
      const data = await resp.json();
      if (!data || data.modo !== 'supabase') return false;

      modoRemoto = true;
      telefoneAtivo = data.sessao?.telefoneAtivo || null;
      estado = {
        ...estado,
        catalogo: Array.isArray(data.catalogo) && data.catalogo.length ? data.catalogo : estado.catalogo,
        config: data.config || estado.config,
        orcamentos: Array.isArray(data.orcamentos) ? data.orcamentos : estado.orcamentos,
        mensagens: Array.isArray(data.mensagens) && data.mensagens.length
          ? data.mensagens
          : [{ id: 'm-init', autor: 'bot', texto: Bot.boasVindas(data.config || estado.config), hora: horaAtual() }],
        sessao: {
          pendentes: data.sessao?.pendentes || null,
          numeroPendente: null,
          ultimo: data.sessao?.ultimo || null,
          comAtendente: Boolean(data.sessao?.comAtendente)
        },
        ultimoOrcamentoSelecionado: estado.ultimoOrcamentoSelecionado || data.orcamentos?.[0]?.numero || null
      };
      ouvintes.forEach((fn) => {
        try { fn(estado); } catch (e) { console.error(e); }
      });
      return true;
    } catch (_err) {
      return false;
    }
  }

  // Tenta conectar ao Supabase automaticamente quando hospedado via HTTP/HTTPS.
  if (typeof window !== 'undefined' && /^https?:/.test(window.location.protocol)) {
    setTimeout(() => {
      sincronizarRemoto().then((conectado) => {
        if (conectado) {
          setInterval(() => {
            if (!document.hidden && !document.activeElement?.matches?.('input, textarea, select')) {
              sincronizarRemoto();
            }
          }, 6000);
        }
      });
    }, 150);
  }

  function enviarMensagemAtendente(texto) {
    const limpo = String(texto || '').trim();
    if (!limpo) return;
    estado.mensagens.push({
      id: 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      autor: 'atendente',
      texto: limpo,
      hora: horaAtual()
    });
    notificar();
    if (modoRemoto) {
      apiCall('/api/responder', { method: 'POST', body: { acao: 'enviar', telefone: telefoneAtivo, texto: limpo } })
        .catch((e) => console.error('Falha ao enviar resposta no WhatsApp:', e));
    }
  }

  function assumirConversa() {
    estado.sessao.comAtendente = true;
    estado.mensagens.push({
      id: 'm-' + Date.now(),
      autor: 'sistema',
      texto: 'Um atendente assumiu esta conversa. O assistente automático está pausado.',
      hora: horaAtual()
    });
    notificar();
    if (modoRemoto) {
      apiCall('/api/responder', { method: 'POST', body: { acao: 'assumir', telefone: telefoneAtivo } })
        .catch((e) => console.error('Falha ao assumir conversa:', e));
    }
  }

  function devolverParaAssistente() {
    estado.sessao.comAtendente = false;
    estado.mensagens.push({
      id: 'm-' + Date.now(),
      autor: 'sistema',
      texto: 'Conversa devolvida para o assistente automático.',
      hora: horaAtual()
    });
    notificar();
    if (modoRemoto) {
      apiCall('/api/responder', { method: 'POST', body: { acao: 'devolver', telefone: telefoneAtivo } })
        .catch((e) => console.error('Falha ao devolver conversa:', e));
    }
  }

  function aprovarOrcamentoCopiloto(numero) {
    const orc = estado.orcamentos.find((o) => o.numero === Number(numero));
    if (!orc) return false;
    if (orc.texto) {
      estado.mensagens.push({
        id: 'm-' + Date.now(),
        autor: 'atendente',
        texto: orc.texto,
        hora: horaAtual()
      });
    }
    orc.status = 'Enviado';
    orc.aprovado = true;
    if (!orc.tempoResposta) orc.tempoResposta = 45;
    notificar();
    if (modoRemoto) {
      apiCall('/api/aprovar', { method: 'POST', body: { numero: Number(numero) } })
        .then(() => sincronizarRemoto())
        .catch((e) => console.error('Falha ao aprovar orçamento:', e));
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
      apiCall('/api/painel', { method: 'PATCH', body: { acao: 'status', numero: Number(numero), status: novoStatus } })
        .catch((e) => console.error('Falha ao atualizar status:', e));
    }
  }

  function selecionarOrcamento(numero) {
    estado.ultimoOrcamentoSelecionado = numero === null ? null : Number(numero);
    notificar();
  }

  function atualizarPrecoProduto(id, novoValor) {
    const p = estado.catalogo.find((c) => c.id === id);
    if (!p) return;
    const val = Number(String(novoValor).replace(',', '.'));
    if (!Number.isFinite(val) || val < 0) return;
    if (p.cat === 'coluna' || p.cat === 'baldrame') {
      p.precoMetro = val;
    } else {
      p.preco = val;
    }
    p.fonte = 'editado';
    notificar();
    if (modoRemoto) {
      apiCall('/api/painel', { method: 'PATCH', body: { acao: 'preco', id, valor: val } })
        .catch((e) => console.error('Falha ao salvar preço:', e));
    }
  }

  function atualizarConfig(patch) {
    estado.config = { ...estado.config, ...patch };
    notificar();
    if (modoRemoto) {
      apiCall('/api/painel', { method: 'PATCH', body: { acao: 'config', patch } })
        .catch((e) => console.error('Falha ao salvar configurações:', e));
    }
  }

  function reiniciarConversa() {
    estado.sessao = Bot.novaSessao();
    estado.mensagens = [
      {
        id: 'm-' + Date.now(),
        autor: 'bot',
        texto: Bot.boasVindas(estado.config),
        hora: horaAtual()
      }
    ];
    notificar();
  }

  function resetarDemoCompleta() {
    estado = criarEstadoInicial();
    notificar();
  }

  function calcularMetricas() {
    const orcs = estado.orcamentos;
    const totalOrcs = orcs.length;
    const volumeCotado = orcs.reduce((s, o) => s + (Number(o.total) || 0), 0);
    const fechados = orcs.filter((o) => o.status === 'Fechado');
    const volumeFechado = fechados.reduce((s, o) => s + (Number(o.total) || 0), 0);
    const pendentes = orcs.filter((o) => o.status === 'Aguardando aprovação' || o.status === 'Com atendente').length;

    const temposBot = orcs.filter((o) => !o.historico && o.tempoResposta > 0).map((o) => o.tempoResposta);
    const tempoMedioBot = temposBot.length
      ? Math.round(temposBot.reduce((a, b) => a + b, 0) / temposBot.length)
      : 2;

    const temposManuais = orcs.filter((o) => o.historico && o.tempoResposta > 0).map((o) => o.tempoResposta);
    const tempoMedioManual = temposManuais.length
      ? Math.round(temposManuais.reduce((a, b) => a + b, 0) / temposManuais.length)
      : 810;

    return {
      totalOrcs,
      volumeCotado,
      fechadosQtd: fechados.length,
      volumeFechado,
      pendentes,
      tempoMedioBot,
      tempoMedioManual
    };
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
    if (p.unidade === 'barra') return 'R$ / barra';
    if (p.unidade === 'kg') return 'R$ / kg';
    return 'R$ / un';
  }

  function abrirImpressaoOrcamento(orc, config = estado.config) {
    if (!orc) return;
    const win = window.open('', '_blank', 'width=820,height=900');
    if (!win) {
      alert('Permita janelas pop-up no navegador para abrir a visualização de impressão/PDF.');
      return;
    }

    const linhasHtml = orc.linhas && orc.linhas.length
      ? orc.linhas.map((l, idx) => `
          <tr>
            <td style="text-align:center;">${String(idx + 1).padStart(2, '0')}</td>
            <td>${escapeHtml(l.descricao)}</td>
            <td style="text-align:right;font-variant-numeric:tabular-nums;">${escapeHtml(String(l.qtd).replace('.', ','))} ${escapeHtml(l.unidade)}</td>
            <td style="text-align:right;font-variant-numeric:tabular-nums;">${escapeHtml(brl(l.unit))}</td>
            <td style="text-align:right;font-variant-numeric:tabular-nums;font-weight:600;">${escapeHtml(brl(l.total))}</td>
          </tr>`).join('')
      : `<tr>
           <td style="text-align:center;">01</td>
           <td>${escapeHtml(orc.resumo)} (registro histórico do exemplo)</td>
           <td style="text-align:right;">1 un</td>
           <td style="text-align:right;font-variant-numeric:tabular-nums;">${escapeHtml(brl(orc.total))}</td>
           <td style="text-align:right;font-variant-numeric:tabular-nums;font-weight:600;">${escapeHtml(brl(orc.total))}</td>
         </tr>`;

    const avisosHtml = (orc.avisos && orc.avisos.length)
      ? `<div class="box-note"><strong>Observações técnicas:</strong> ${escapeHtml(orc.avisos.join('; '))}.</div>`
      : '';
    const semPrecoHtml = (orc.semPreco && orc.semPreco.length)
      ? `<div class="box-warn"><strong>Itens pendentes de cotação manual:</strong> ${escapeHtml(orc.semPreco.join('; '))}.</div>`
      : '';

    const subtotal = orc.subtotal || orc.total;
    const desconto = orc.desconto || 0;
    const totalFinal = orc.total;

    win.document.write(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <title>Orçamento nº ${escapeHtml(orc.numero)} — ${escapeHtml(config.loja)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #111827;
      margin: 0;
      padding: 32px;
      background: #f3f4f6;
    }
    .sheet {
      max-width: 760px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #d1d5db;
      padding: 36px;
    }
    .topo {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #111827;
      padding-bottom: 18px;
      margin-bottom: 22px;
      gap: 24px;
    }
    .marca h1 { margin: 0 0 6px; font-size: 22px; letter-spacing: -0.02em; }
    .marca p { margin: 2px 0; font-size: 13px; color: #4b5563; }
    .meta { text-align: right; font-variant-numeric: tabular-nums; }
    .meta .num { font-size: 18px; font-weight: 700; }
    .meta p { margin: 3px 0; font-size: 12px; color: #4b5563; }
    .dados-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 12px;
      background: #f9fafb;
      border: 1px solid #e5e7eb;
      padding: 12px 14px;
      margin-bottom: 22px;
      font-size: 12px;
    }
    .dados-grid span { display: block; color: #6b7280; margin-bottom: 2px; }
    .dados-grid strong { font-size: 13px; color: #111827; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 13px; }
    th {
      text-align: left;
      padding: 10px 8px;
      border-bottom: 1px solid #111827;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #374151;
    }
    td { padding: 10px 8px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
    .totais {
      margin-left: auto;
      width: 280px;
      font-size: 13px;
      font-variant-numeric: tabular-nums;
    }
    .totais .row { display: flex; justify-content: space-between; padding: 5px 0; }
    .totais .row.final {
      border-top: 2px solid #111827;
      margin-top: 6px;
      padding-top: 10px;
      font-size: 17px;
      font-weight: 700;
    }
    .box-note, .box-warn {
      margin-top: 18px;
      padding: 10px 12px;
      font-size: 12px;
      border: 1px solid #d1d5db;
      background: #f9fafb;
    }
    .box-warn { border-color: #d97706; background: #fffbeb; }
    .rodape {
      margin-top: 28px;
      padding-top: 14px;
      border-top: 1px solid #e5e7eb;
      font-size: 11px;
      color: #6b7280;
      display: flex;
      justify-content: space-between;
      gap: 16px;
    }
    .acoes {
      max-width: 760px;
      margin: 0 auto 16px;
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .btn {
      padding: 8px 14px;
      border: 1px solid #d1d5db;
      background: #fff;
      color: #111827;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      border-radius: 6px;
    }
    .btn.primary { background: #111827; color: #fff; border-color: #111827; }
    @media print {
      body { background: #fff; padding: 0; }
      .sheet { border: none; padding: 12px; }
      .acoes { display: none; }
    }
  </style>
</head>
<body>
  <div class="acoes">
    <button class="btn" onclick="window.close()">Fechar</button>
    <button class="btn primary" onclick="window.print()">Imprimir / Salvar PDF</button>
  </div>
  <div class="sheet">
    <div class="topo">
      <div class="marca">
        <h1>${escapeHtml(config.loja)}</h1>
        <p>Orçamento prévio gerado pelo protótipo de atendimento</p>
        <p>${escapeHtml(config.horario)}</p>
      </div>
      <div class="meta">
        <div class="num">ORÇAMENTO Nº ${escapeHtml(orc.numero)}</div>
        <p>Emissão: ${escapeHtml(orc.quando || dataHoraAtual())}</p>
        <p>Validade: ${escapeHtml(config.validadeDias)} dia(s)</p>
      </div>
    </div>

    <div class="dados-grid">
      <div><span>Cliente</span><strong>${escapeHtml(orc.cliente)}</strong></div>
      <div><span>Previsão de entrega</span><strong>${escapeHtml(config.proximaEntrega)}</strong></div>
      <div><span>Status</span><strong>${escapeHtml(orc.status)}</strong></div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:42px;text-align:center;">Item</th>
          <th>Descrição</th>
          <th style="width:100px;text-align:right;">Qtde</th>
          <th style="width:105px;text-align:right;">Unitário</th>
          <th style="width:110px;text-align:right;">Total</th>
        </tr>
      </thead>
      <tbody>${linhasHtml}</tbody>
    </table>

    <div class="totais">
      <div class="row"><span>Subtotal</span><span>${escapeHtml(brl(subtotal))}</span></div>
      ${desconto > 0 ? `<div class="row"><span>Desconto PIX / à vista (${escapeHtml(String(config.descontoVista).replace('.', ','))}%)</span><span>−${escapeHtml(brl(desconto))}</span></div>` : ''}
      <div class="row final"><span>Total à vista</span><span>${escapeHtml(brl(totalFinal))}</span></div>
    </div>

    ${avisosHtml}
    ${semPrecoHtml}

    <div class="rodape">
      <span>Condições: ${escapeHtml(config.parcelamento)}</span>
      <span>Sujeito à confirmação de estoque e frete.</span>
    </div>
  </div>
</body>
</html>`);
    win.document.close();
  }

  function renderLayoutSwitcher(ativo, tema = 'claro') {
    const links = [
      { id: 'index', href: 'index.html', label: 'Comparar', short: 'Comparar' },
      { id: 'l1', href: 'layout-1-balcao.html', label: '1 · Balcão Ágil', short: 'L1 Balcão' },
      { id: 'l2', href: 'layout-2-gestao.html', label: '2 · Gestão', short: 'L2 Gestão' },
      { id: 'l3', href: 'layout-3-copiloto.html', label: '3 · Mesa de Pedidos', short: 'L3 Mesa' }
    ];
    const escuro = tema === 'escuro';
    const items = links.map((l) => {
      const isAtivo = l.id === ativo;
      return `<a href="${l.href}" class="jc-sw-link${isAtivo ? ' is-active' : ''}"${isAtivo ? ' aria-current="page"' : ''}>
        <span class="jc-sw-full">${l.label}</span>
        <span class="jc-sw-short">${l.short}</span>
      </a>`;
    }).join('');

    return `<nav class="jc-sw-nav${escuro ? ' is-dark' : ''}" aria-label="Alternar layout do protótipo">
      ${items}
    </nav>`;
  }

  return {
    ICONS,
    CENARIOS_RAPIDOS,
    STATUS_OPCOES,
    CATEGORIAS_CATALOGO,
    getEstado: () => estado,
    isModoRemoto: () => modoRemoto,
    sincronizarRemoto,
    inscrever,
    enviarMensagemCliente,
    enviarMensagemAtendente,
    assumirConversa,
    devolverParaAssistente,
    aprovarOrcamentoCopiloto,
    atualizarStatusOrcamento,
    selecionarOrcamento,
    atualizarPrecoProduto,
    atualizarConfig,
    reiniciarConversa,
    resetarDemoCompleta,
    calcularMetricas,
    nomeProduto,
    precoProduto,
    labelUnidadePreco,
    abrirImpressaoOrcamento,
    renderLayoutSwitcher,
    escapeHtml,
    formatarWhatsApp,
    formatarTempo,
    brl
  };
})();
