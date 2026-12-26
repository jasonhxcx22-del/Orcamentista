'use strict';
/*
 * FerroFlow — Precificador / Calculadora de ROI Editável (Reunião Presencial).
 * Reutilizável tanto dentro do painel (aba Precificador ROI) quanto na página standalone precificador.html.
 *
 * Alinhado com os planos oficiais da Landing Page:
 * - Essencial: R$ 490/mês (até 300 orçamentos/mês) | Implantação padrão R$ 2.800
 * - Pro:       R$ 690/mês (até 1.000 orçamentos/mês) | Implantação padrão R$ 4.200
 * - Piloto:    30% OFF padrão na implantação (editável na reunião; desconto na mensalidade também editável)
 */
const PrecificadorROI = (() => {
  const STORAGE_KEY = 'ferroflow_precificador_v1';

  const DEFAULTS = {
    // Operação & Equipe
    orcamentosMes: 300,
    minutosPorOrc: 10,
    salarioBruto: 2400,
    encargosMult: 1.68,
    jornadaHoras: 220,
    custoHoraManual: null, // null = automático: (salário * encargos) / jornada

    // Vendas & Conversão
    ticketMedio: 950,
    conversaoAtualPct: 20,
    conversaoAutoPct: 26,
    margemLucroPct: 30,

    // Planos FerroFlow
    planoSelecionado: 'essencial', // 'essencial' | 'pro'
    clientePiloto: true,
    mensalidadeEssencial: 490,
    mensalidadePro: 690,
    setupEssencial: 2800,
    setupPro: 4200,
    descontoPilotoSetupPct: 30,
    descontoPilotoMensalPct: 0,

    // Fórmula por Valor (estilo Luciana)
    recorrenciaValorPct: 15,
    setupValorMult: 2 // 1 | 2 | 3
  };

  function carregar() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULTS };
      const parsed = JSON.parse(raw);
      return { ...DEFAULTS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
    } catch (_err) {
      return { ...DEFAULTS };
    }
  }

  function salvar(estado) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(estado)); } catch (_err) { /* ignora */ }
  }

  function brl(v, decimais = 0) {
    return (Number(v) || 0).toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
      minimumFractionDigits: decimais,
      maximumFractionDigits: decimais
    });
  }

  function num(v, fallback = 0) {
    const n = Number(String(v ?? '').replace(',', '.'));
    return Number.isFinite(n) ? n : fallback;
  }

  function calcular(p) {
    const orcamentosMes = Math.max(0, num(p.orcamentosMes, 300));
    const minutosPorOrc = Math.max(0, num(p.minutosPorOrc, 10));
    const salarioBruto = Math.max(0, num(p.salarioBruto, 2400));
    const encargosMult = Math.max(1, num(p.encargosMult, 1.68));
    const jornadaHoras = Math.max(1, num(p.jornadaHoras, 220));

    const custoHoraAuto = (salarioBruto * encargosMult) / jornadaHoras;
    const custoHora = p.custoHoraManual !== null && p.custoHoraManual !== '' && Number.isFinite(Number(p.custoHoraManual))
      ? Math.max(0, Number(p.custoHoraManual))
      : custoHoraAuto;

    const horasMes = (orcamentosMes * minutosPorOrc) / 60;
    const economiaTempoMes = horasMes * custoHora;

    const ticketMedio = Math.max(0, num(p.ticketMedio, 950));
    const convAtual = Math.max(0, Math.min(100, num(p.conversaoAtualPct, 20)));
    const convAuto = Math.max(0, Math.min(100, num(p.conversaoAutoPct, 26)));
    const margemPct = Math.max(0, Math.min(100, num(p.margemLucroPct, 30)));

    const deltaConv = Math.max(0, convAuto - convAtual) / 100;
    const pedidosExtrasMes = orcamentosMes * deltaConv;
    const faturamentoExtraMes = pedidosExtrasMes * ticketMedio;
    const receitaExtraMes = faturamentoExtraMes * (margemPct / 100);

    const impactoMensal = economiaTempoMes + receitaExtraMes;

    // FerroFlow
    const isPro = p.planoSelecionado === 'pro';
    const acimaEssencial = orcamentosMes > 300 && !isPro;
    const mensalBase = isPro ? Math.max(0, num(p.mensalidadePro, 690)) : Math.max(0, num(p.mensalidadeEssencial, 490));
    const setupBase = isPro ? Math.max(0, num(p.setupPro, 4200)) : Math.max(0, num(p.setupEssencial, 2800));

    const descSetup = Math.max(0, Math.min(100, num(p.descontoPilotoSetupPct, 30))) / 100;
    const descMensal = Math.max(0, Math.min(100, num(p.descontoPilotoMensalPct, 0))) / 100;

    const mensalFF = p.clientePiloto ? mensalBase * (1 - descMensal) : mensalBase;
    const setupFF = p.clientePiloto ? setupBase * (1 - descSetup) : setupBase;

    const lucroLiquidoMes = impactoMensal - mensalFF;
    const custoAno1FF = (mensalFF * 12) + setupFF;
    const projecao12Meses = (impactoMensal * 12) - custoAno1FF;
    const roiMultiplo = mensalFF > 0 ? impactoMensal / mensalFF : 0;
    const paybackDias = impactoMensal > 0 ? Math.max(1, Math.round(((mensalFF + setupFF) / impactoMensal) * 30)) : 0;

    // Fórmula por Valor (estilo Luciana)
    const recPct = Math.max(0, Math.min(100, num(p.recorrenciaValorPct, 15)));
    const setupMult = [1, 2, 3].includes(Number(p.setupValorMult)) ? Number(p.setupValorMult) : 2;
    const recorrenciaValor = impactoMensal * (recPct / 100);
    const setupValor = recorrenciaValor * setupMult;
    const custoAno1Valor = (recorrenciaValor * 12) + setupValor;
    const economiaAnualFF = custoAno1Valor - custoAno1FF;

    return {
      custoHoraAuto,
      custoHora,
      horasMes,
      economiaTempoMes,
      pedidosExtrasMes,
      faturamentoExtraMes,
      receitaExtraMes,
      impactoMensal,
      isPro,
      acimaEssencial,
      mensalBase,
      setupBase,
      mensalFF,
      setupFF,
      lucroLiquidoMes,
      custoAno1FF,
      projecao12Meses,
      roiMultiplo,
      paybackDias,
      recPct,
      setupMult,
      recorrenciaValor,
      setupValor,
      custoAno1Valor,
      economiaAnualFF
    };
  }

  function gerarTextoProposta(p, r) {
    const planoNome = r.isPro ? 'FerroFlow Pro (até 1.000 orçamentos/mês)' : 'FerroFlow Essencial (até 300 orçamentos/mês)';
    return [
      `*Simulação de Retorno — FerroFlow*`,
      `Volume analisado: *${Math.round(p.orcamentosMes)} orçamentos/mês*`,
      '',
      `*Impacto Mensal Estimado:* *${brl(r.impactoMensal)}/mês*`,
      `• Tempo salvo (${r.horasMes.toFixed(1).replace('.', ',')} h × ${brl(r.custoHora, 2)}): ${brl(r.economiaTempoMes)}`,
      `• Ganho líquido extra (+${(p.conversaoAutoPct - p.conversaoAtualPct).toFixed(0)} p.p. conv.): ${brl(r.receitaExtraMes)}`,
      '',
      `*Investimento ${planoNome}${p.clientePiloto ? ' · Piloto' : ''}:*`,
      `• Mensalidade: *${brl(r.mensalFF)}/mês*`,
      `• Implantação: *${brl(r.setupFF)}*`,
      '',
      `*Lucro líquido estimado:* *${brl(r.lucroLiquidoMes)}/mês*`,
      `*Projeção 12 meses (líquido):* *${brl(r.projecao12Meses)}*`,
      `Payback estimado: ~${r.paybackDias} dias · ROI ${r.roiMultiplo.toFixed(1).replace('.', ',')}x`
    ].join('\n');
  }

  function renderHTML(p, r) {
    const inputCls = 'w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 text-sm font-semibold text-slate-900 outline-none tabular-nums transition-colors';
    const labelCls = 'block text-[11px] font-semibold text-slate-600 mb-1';
    const custoHoraEhManual = p.custoHoraManual !== null && p.custoHoraManual !== '';

    return `
      <div class="space-y-6 ff-precificador">
        <!-- Cabeçalho + Presets -->
        <div class="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 class="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">Precificador &amp; Calculadora de ROI</h2>
            <p class="text-xs sm:text-sm text-slate-500 mt-0.5">Ajuste qualquer premissa ao vivo durante a reunião presencial. Todos os valores atualizam na hora.</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">Orç./mês:</span>
            ${[300, 450, 600].map((val) => {
              const ativo = Number(p.orcamentosMes) === val;
              return `<button type="button" data-action="preset" data-val="${val}" class="px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all ${ativo ? 'bg-[#0F172A] text-white shadow-sm' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}">${val}</button>`;
            }).join('')}
            <button type="button" data-action="reset" class="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-600 transition-colors">
              Redefinir padrão
            </button>
            <button type="button" data-action="copiar" class="px-3.5 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold transition-colors">
              Copiar resumo WhatsApp
            </button>
          </div>
        </div>

        <!-- 3 Cartões de Destaque -->
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
            <p class="text-xs font-semibold text-slate-500">Impacto Mensal</p>
            <p class="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1 tabular-nums" data-out="impactoMensal">${brl(r.impactoMensal)}</p>
            <div class="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600 tabular-nums">
              <span>Tempo (${r.horasMes.toFixed(0)}h): <strong class="text-slate-900" data-out="economiaTempoMes">${brl(r.economiaTempoMes)}</strong></span>
              <span>Receita extra: <strong class="text-slate-900" data-out="receitaExtraMes">${brl(r.receitaExtraMes)}</strong></span>
            </div>
          </div>

          <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
            <p class="text-xs font-semibold text-slate-500">Lucro Líquido do Cliente / mês</p>
            <p class="text-2xl sm:text-3xl font-extrabold ${r.lucroLiquidoMes >= 0 ? 'text-[#16A34A]' : 'text-rose-600'} mt-1 tabular-nums" data-out="lucroLiquidoMes">${brl(r.lucroLiquidoMes)}</p>
            <div class="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600 tabular-nums">
              <span>ROI: <strong class="text-slate-900" data-out="roiMultiplo">${r.roiMultiplo.toFixed(1).replace('.', ',')}x</strong></span>
              <span>Payback: <strong class="text-slate-900" data-out="paybackDias">~${r.paybackDias} dias</strong></span>
            </div>
          </div>

          <div class="bg-[#0F172A] text-white rounded-2xl border border-slate-800 p-5 shadow-md">
            <p class="text-xs font-semibold text-slate-400">Projeção 12 meses (líquida)</p>
            <p class="text-2xl sm:text-3xl font-extrabold text-emerald-400 mt-1 tabular-nums" data-out="projecao12Meses">${brl(r.projecao12Meses)}</p>
            <div class="mt-3 pt-3 border-t border-slate-800 flex items-center justify-between text-xs text-slate-300 tabular-nums">
              <span>Já descontado ano 1: <strong class="text-white" data-out="custoAno1FF">${brl(r.custoAno1FF)}</strong></span>
            </div>
          </div>
        </div>

        <!-- Comparativo Lado a Lado -->
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <!-- Card FerroFlow -->
          <div class="bg-white rounded-2xl border-2 border-[#0F172A] p-5 sm:p-6 shadow-sm flex flex-col justify-between gap-5">
            <div class="space-y-4">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 class="text-base sm:text-lg font-extrabold text-slate-900">FerroFlow (Preço Fixo)</h3>
                  <p class="text-xs text-slate-500 mt-0.5">Sem surpresa na fatura conforme a loja vende mais.</p>
                </div>
                <label class="inline-flex items-center gap-2 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl cursor-pointer select-none">
                  <input type="checkbox" data-field="clientePiloto" ${p.clientePiloto ? 'checked' : ''} class="w-4 h-4 accent-[#16A34A]" />
                  <span class="text-xs font-bold text-emerald-900">Cliente Piloto</span>
                </label>
              </div>

              <!-- Toggle Plano -->
              <div class="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-xl">
                <button type="button" data-action="plano" data-val="essencial" class="py-2 px-3 rounded-lg text-xs font-bold transition-all ${!r.isPro ? 'bg-[#0F172A] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}">
                  Essencial · até 300 orç.
                </button>
                <button type="button" data-action="plano" data-val="pro" class="py-2 px-3 rounded-lg text-xs font-bold transition-all ${r.isPro ? 'bg-[#0F172A] text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}">
                  Pro · até 1.000 orç.
                </button>
              </div>

              ${r.acimaEssencial ? `
                <div class="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-3.5 py-2 text-xs font-medium flex items-center justify-between gap-2">
                  <span>Volume acima de 300 orç./mês — recomendamos o plano Pro.</span>
                  <button type="button" data-action="plano" data-val="pro" class="underline font-bold whitespace-nowrap">Trocar p/ Pro</button>
                </div>
              ` : ''}

              <div class="grid grid-cols-2 gap-3 pt-1">
                <div class="bg-slate-50 rounded-xl border border-slate-200 p-3.5">
                  <p class="text-[11px] font-semibold text-slate-500">Mensalidade</p>
                  <p class="text-xl font-extrabold text-slate-900 mt-0.5 tabular-nums">${brl(r.mensalFF)}<span class="text-xs font-medium text-slate-500">/mês</span></p>
                  ${p.clientePiloto && r.mensalFF < r.mensalBase ? `<p class="text-[11px] text-slate-400 line-through">${brl(r.mensalBase)}/mês</p>` : `<p class="text-[11px] text-slate-500">Cota: ${r.isPro ? '1.000' : '300'} sessões</p>`}
                </div>
                <div class="bg-slate-50 rounded-xl border border-slate-200 p-3.5">
                  <p class="text-[11px] font-semibold text-slate-500">Implantação ${p.clientePiloto ? '(Piloto)' : '(Padrão)'}</p>
                  <p class="text-xl font-extrabold text-slate-900 mt-0.5 tabular-nums">${brl(r.setupFF)}</p>
                  ${p.clientePiloto && r.setupFF < r.setupBase ? `<p class="text-[11px] text-[#16A34A] font-semibold"><span class="line-through text-slate-400 font-normal">${brl(r.setupBase)}</span> · ${p.descontoPilotoSetupPct}% OFF</p>` : `<p class="text-[11px] text-slate-500">Pagamento único</p>`}
                </div>
              </div>
            </div>

            <div class="pt-3 border-t border-slate-100 flex items-center justify-between text-xs sm:text-sm">
              <span class="text-slate-600 font-medium">Total ano 1 (12x + implantação)</span>
              <strong class="text-slate-900 font-extrabold tabular-nums">${brl(r.custoAno1FF)}</strong>
            </div>
          </div>

          <!-- Card Fórmula por Valor (estilo Luciana) -->
          <div class="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-sm flex flex-col justify-between gap-5">
            <div class="space-y-4">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 class="text-base sm:text-lg font-extrabold text-slate-900">Fórmula por Valor (estilo Luciana)</h3>
                  <p class="text-xs text-slate-500 mt-0.5">Cobrança percentual (${r.recPct}%) sobre o ganho mensal estimado.</p>
                </div>
                <div class="inline-flex bg-slate-100 p-1 rounded-xl gap-1" aria-label="Multiplicador de implantação">
                  ${[1, 2, 3].map((m) => `
                    <button type="button" data-action="mult" data-val="${m}" class="px-2.5 py-1 rounded-lg text-xs font-extrabold transition-all ${r.setupMult === m ? 'bg-[#0F172A] text-white' : 'text-slate-600 hover:text-slate-900'}">${m}x</button>
                  `).join('')}
                </div>
              </div>

              <div class="grid grid-cols-2 gap-3 pt-1">
                <div class="bg-slate-50 rounded-xl border border-slate-200 p-3.5">
                  <p class="text-[11px] font-semibold text-slate-500">Recorrência (${r.recPct}%)</p>
                  <p class="text-xl font-extrabold text-slate-900 mt-0.5 tabular-nums">${brl(r.recorrenciaValor)}<span class="text-xs font-medium text-slate-500">/mês</span></p>
                  <p class="text-[11px] text-slate-500">Sobe se o ganho subir</p>
                </div>
                <div class="bg-slate-50 rounded-xl border border-slate-200 p-3.5">
                  <p class="text-[11px] font-semibold text-slate-500">Implantação (${r.setupMult}x)</p>
                  <p class="text-xl font-extrabold text-slate-900 mt-0.5 tabular-nums">${brl(r.setupValor)}</p>
                  <p class="text-[11px] text-slate-500">${r.setupMult}x a mensalidade</p>
                </div>
              </div>

              <div class="rounded-xl px-3.5 py-2.5 text-xs font-semibold border ${r.economiaAnualFF >= 0 ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-slate-50 border-slate-200 text-slate-700'}">
                ${r.economiaAnualFF >= 0
                  ? `Fechando no <strong>FerroFlow</strong>, o cliente economiza <strong class="tabular-nums">${brl(r.economiaAnualFF)}</strong> no 1º ano.`
                  : `Neste cenário, a Fórmula por Valor sai <strong class="tabular-nums">${brl(Math.abs(r.economiaAnualFF))}</strong> abaixo no 1º ano.`
                }
              </div>
            </div>

            <div class="pt-3 border-t border-slate-100 flex items-center justify-between text-xs sm:text-sm">
              <span class="text-slate-600 font-medium">Total ano 1 (12x + implantação)</span>
              <strong class="text-slate-900 font-extrabold tabular-nums">${brl(r.custoAno1Valor)}</strong>
            </div>
          </div>
        </div>

        <!-- Premissas Editáveis -->
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <!-- Bloco 1: Operação e Equipe -->
          <div class="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5">
            <h3 class="text-sm font-extrabold text-slate-900">Operação &amp; Equipe</h3>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="${labelCls}">Orçamentos / mês</label>
                <input type="number" min="10" step="10" data-field="orcamentosMes" value="${p.orcamentosMes}" class="${inputCls}" />
              </div>
              <div>
                <label class="${labelCls}">Min. por orçamento</label>
                <input type="number" min="1" step="1" data-field="minutosPorOrc" value="${p.minutosPorOrc}" class="${inputCls}" />
              </div>
              <div>
                <label class="${labelCls}">Salário bruto (R$)</label>
                <input type="number" min="0" step="100" data-field="salarioBruto" value="${p.salarioBruto}" class="${inputCls}" />
              </div>
              <div>
                <label class="${labelCls}">Encargos (1,65–1,70x)</label>
                <input type="number" min="1" max="3" step="0.01" data-field="encargosMult" value="${p.encargosMult}" class="${inputCls}" />
              </div>
              <div>
                <label class="${labelCls}">Jornada (h/mês)</label>
                <input type="number" min="40" max="300" step="4" data-field="jornadaHoras" value="${p.jornadaHoras}" class="${inputCls}" />
              </div>
              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="text-[11px] font-semibold text-slate-600">Custo/hora (R$)</label>
                  ${custoHoraEhManual ? `<button type="button" data-action="custoHoraAuto" class="text-[10px] font-bold text-blue-600 hover:underline">Auto</button>` : ''}
                </div>
                <input type="number" min="0" step="0.50" data-field="custoHoraManual" value="${r.custoHora.toFixed(2)}" class="${inputCls}" />
              </div>
            </div>
          </div>

          <!-- Bloco 2: Vendas e Conversão -->
          <div class="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5">
            <h3 class="text-sm font-extrabold text-slate-900">Vendas &amp; Conversão</h3>
            <div class="grid grid-cols-2 gap-3">
              <div class="col-span-2">
                <label class="${labelCls}">Ticket médio por venda (R$)</label>
                <input type="number" min="0" step="50" data-field="ticketMedio" value="${p.ticketMedio}" class="${inputCls}" />
              </div>
              <div>
                <label class="${labelCls}">Conversão atual (%)</label>
                <input type="number" min="0" max="100" step="1" data-field="conversaoAtualPct" value="${p.conversaoAtualPct}" class="${inputCls}" />
              </div>
              <div>
                <label class="${labelCls}">Com automação (%)</label>
                <input type="number" min="0" max="100" step="1" data-field="conversaoAutoPct" value="${p.conversaoAutoPct}" class="${inputCls}" />
              </div>
              <div class="col-span-2">
                <label class="${labelCls}">Margem p/ ganho líquido (% — use 100 p/ faturamento bruto)</label>
                <input type="number" min="1" max="100" step="5" data-field="margemLucroPct" value="${p.margemLucroPct}" class="${inputCls}" />
              </div>
            </div>
            <p class="text-[11px] text-slate-500 pt-1">
              +${r.pedidosExtrasMes.toFixed(1).replace('.', ',')} pedido(s)/mês · Faturamento bruto extra: <strong class="text-slate-700 tabular-nums">${brl(r.faturamentoExtraMes)}/mês</strong>
            </p>
          </div>

          <!-- Bloco 3: Planos & Fórmula por Valor -->
          <div class="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5">
            <h3 class="text-sm font-extrabold text-slate-900">Mensalidades, Piloto &amp; Fórmula</h3>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="${labelCls}">Essencial (R$/mês)</label>
                <input type="number" min="0" step="10" data-field="mensalidadeEssencial" value="${p.mensalidadeEssencial}" class="${inputCls}" />
              </div>
              <div>
                <label class="${labelCls}">Pro (R$/mês)</label>
                <input type="number" min="0" step="10" data-field="mensalidadePro" value="${p.mensalidadePro}" class="${inputCls}" />
              </div>
              <div>
                <label class="${labelCls}">Setup Essencial (R$)</label>
                <input type="number" min="0" step="100" data-field="setupEssencial" value="${p.setupEssencial}" class="${inputCls}" />
              </div>
              <div>
                <label class="${labelCls}">Setup Pro (R$)</label>
                <input type="number" min="0" step="100" data-field="setupPro" value="${p.setupPro}" class="${inputCls}" />
              </div>
              <div>
                <label class="${labelCls}">Desc. Piloto setup (%)</label>
                <input type="number" min="0" max="100" step="5" data-field="descontoPilotoSetupPct" value="${p.descontoPilotoSetupPct}" class="${inputCls}" />
              </div>
              <div>
                <label class="${labelCls}">Desc. Piloto mensal (%)</label>
                <input type="number" min="0" max="100" step="5" data-field="descontoPilotoMensalPct" value="${p.descontoPilotoMensalPct}" class="${inputCls}" />
              </div>
              <div class="col-span-2">
                <label class="${labelCls}">% Recorrência Fórmula por Valor (estilo Luciana)</label>
                <input type="number" min="1" max="50" step="1" data-field="recorrenciaValorPct" value="${p.recorrenciaValorPct}" class="${inputCls}" />
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function montar(containerEl, { onToast } = {}) {
    if (!containerEl) return null;
    let estado = carregar();

    function notificarToast(msg) {
      if (typeof onToast === 'function') onToast(msg);
    }

    function redesenhar() {
      const ativo = document.activeElement;
      const focoField = ativo && containerEl.contains(ativo) ? ativo.getAttribute('data-field') : null;
      const selStart = focoField && typeof ativo.selectionStart === 'number' ? ativo.selectionStart : null;

      const r = calcular(estado);
      containerEl.innerHTML = renderHTML(estado, r);
      vincular();

      if (focoField) {
        const novoInput = containerEl.querySelector(`[data-field="${focoField}"]`);
        if (novoInput) {
          novoInput.focus();
          if (selStart !== null && typeof novoInput.setSelectionRange === 'function' && novoInput.type !== 'number' && novoInput.type !== 'checkbox') {
            try { novoInput.setSelectionRange(selStart, selStart); } catch (_e) { /* ignora */ }
          }
        }
      }
    }

    function vincular() {
      containerEl.querySelectorAll('[data-action]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const acao = btn.getAttribute('data-action');
          const val = btn.getAttribute('data-val');
          if (acao === 'preset') {
            const v = Number(val);
            estado.orcamentosMes = v;
            estado.planoSelecionado = v > 300 ? 'pro' : 'essencial';
            salvar(estado);
            redesenhar();
          } else if (acao === 'plano') {
            estado.planoSelecionado = val === 'pro' ? 'pro' : 'essencial';
            salvar(estado);
            redesenhar();
          } else if (acao === 'mult') {
            estado.setupValorMult = Number(val) || 2;
            salvar(estado);
            redesenhar();
          } else if (acao === 'custoHoraAuto') {
            estado.custoHoraManual = null;
            salvar(estado);
            redesenhar();
          } else if (acao === 'reset') {
            estado = { ...DEFAULTS };
            salvar(estado);
            redesenhar();
            notificarToast('Premissas restauradas para o padrão.');
          } else if (acao === 'copiar') {
            const texto = gerarTextoProposta(estado, calcular(estado));
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(texto)
                .then(() => notificarToast('Resumo da simulação copiado para colar no WhatsApp!'))
                .catch(() => notificarToast('Não foi possível copiar automaticamente.'));
            } else {
              window.prompt('Copie o resumo abaixo:', texto);
            }
          }
        });
      });

      containerEl.querySelectorAll('[data-field]').forEach((el) => {
        const field = el.getAttribute('data-field');
        const evt = el.type === 'checkbox' ? 'change' : 'change';
        el.addEventListener(evt, () => {
          if (el.type === 'checkbox') {
            estado[field] = el.checked;
          } else if (field === 'custoHoraManual') {
            const n = num(el.value, NaN);
            estado.custoHoraManual = Number.isFinite(n) && n >= 0 ? n : null;
          } else {
            estado[field] = num(el.value, DEFAULTS[field]);
          }
          salvar(estado);
          redesenhar();
        });
      });
    }

    redesenhar();
    return { redesenhar, getEstado: () => ({ ...estado }), calcular: () => calcular(estado) };
  }

  return { DEFAULTS, calcular, montar, gerarTextoProposta };
})();

if (typeof module !== 'undefined') module.exports = PrecificadorROI;
